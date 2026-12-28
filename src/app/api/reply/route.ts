import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId } from '@/lib/supabase'
import { getWhatsAppWindowStatus, parseWindowTimestampMs } from '@/lib/whatsappWindow'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    let orgId = await getOrgId(req)
    
    // Allow internal webhook routing to bypass cookie auth
    const isInternalAuth = req.headers.get('x-internal-secret') === (process.env.N8N_WEBHOOK_SECRET || 'internal-ai-reply')
    if (!orgId && isInternalAuth) {
      orgId = body.org_id
    }

    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { 
      conversation_id, 
      phone_number, 
      message, 
      media_url, 
      media_type, 
      type, 
      template_name, 
      template_language, 
      template_components,
      filename,
      location_data,
      is_manual,
      source,
      auto_takeover
    } = body

    if (!conversation_id || !phone_number) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    const timestamp = new Date().toISOString()
    const isTemplate = type === 'template' || !!template_name

    // Detect if this message is from an automated AI agent vs manual human agent
    const isInternalAi = isInternalAuth || source === 'ai' || source === 'n8n' || body.is_ai === true
    const isManual = is_manual === true || source === 'dashboard' || (!isInternalAi && !body.is_ai)

    // Fetch conversation platform, last incoming message time, provider phone ID, and ai_mode
    const { data: conv } = await supabaseAdmin
      .from('conversations')
      .select('platform, last_incoming_message_at, provider_phone_id, ai_mode')
      .eq('id', conversation_id)
      .eq('org_id', orgId)
      .maybeSingle()

    // 🛑 GATEKEEPER: If Human Takeover is active, suppress automated AI/bot replies
    if (conv && conv.ai_mode === false && !isManual) {
      console.log(`[reply:gatekeeper] 🛑 Automated AI reply suppressed for ${phone_number} (conv ${conversation_id}) because human takeover is active.`)
      return NextResponse.json({
        success: true,
        suppressed: true,
        reason: 'human_takeover_active',
        message: 'Automated AI reply was suppressed because human takeover is active for this conversation.'
      })
    }

    const platform = conv?.platform || 'whatsapp'
    const providerPhoneId = conv?.provider_phone_id
    
    // Calculate 24-hour messaging window status accurately
    let effectiveLastIncomingMs = parseWindowTimestampMs(conv?.last_incoming_message_at)
    let resolvedLastIncomingIso: string | null = conv?.last_incoming_message_at || null

    // If conversation row is missing last_incoming_message_at, check messages table
    // so valid active chats are never falsely blocked
    if (effectiveLastIncomingMs === null && platform === 'whatsapp' && !isTemplate) {
      const { data: latestIncoming } = await supabaseAdmin
        .from('messages')
        .select('timestamp, created_at')
        .eq('conversation_id', conversation_id)
        .eq('org_id', orgId)
        .eq('direction', 'incoming')
        .order('timestamp', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (latestIncoming) {
        const fallbackTs = latestIncoming.timestamp || latestIncoming.created_at
        const parsedMs = parseWindowTimestampMs(fallbackTs)
        if (parsedMs !== null) {
          effectiveLastIncomingMs = parsedMs
          resolvedLastIncomingIso = new Date(parsedMs).toISOString()
          // Best-effort backfill so future checks stay single-query
          supabaseAdmin
            .from('conversations')
            .update({ last_incoming_message_at: resolvedLastIncomingIso })
            .eq('id', conversation_id)
            .eq('org_id', orgId)
            .then(() => {}, () => {})
        }
      }
    }

    const windowStatus = getWhatsAppWindowStatus(effectiveLastIncomingMs)
    const is24hExpired = windowStatus.isExpired

    // Strictly enforce Meta 24-hour customer service window for non-template WhatsApp messages
    if (platform === 'whatsapp' && !isTemplate && is24hExpired) {
      return NextResponse.json(
        {
          error: windowStatus.hasEverReceivedIncoming
            ? '24-hour messaging window has expired. Only approved template messages can be sent to re-open the conversation.'
            : '24-hour messaging window is closed because this contact has not replied yet. Please send an approved template message first.',
          code: 'WINDOW_24H_EXPIRED',
        },
        { status: 400 }
      )
    }

    const isAudioMsg = media_type?.startsWith('audio') || media_type?.includes('audio') || media_url?.endsWith('.mp3') || media_url?.endsWith('.webm') || media_url?.endsWith('.ogg')
    const finalMediaType = isAudioMsg ? 'audio/mpeg' : (media_type || null)

    // 1. Save outgoing message to DB
    const { data: msg, error: msgError } = await supabaseAdmin
      .from('messages')
      .insert({
        conversation_id,
        org_id: orgId,
        phone_number,
        message: message || '',
        direction: 'outgoing',
        timestamp,
        media_url: media_url || null,
        media_type: finalMediaType,
        platform,
        status: 'pending'
      })
      .select()
      .single()

    if (msgError) throw msgError

    // 2. Update conversation snippet & timestamp (and auto-switch to manual mode if a human rep replies)
    let newAiMode = conv?.ai_mode
    if (isManual && conv && conv.ai_mode === true && auto_takeover !== false) {
      newAiMode = false
      console.log(`[reply:auto-takeover] Switched conversation ${conversation_id} to Manual (Human Takeover) mode upon human staff reply.`)
    }

    await supabaseAdmin
      .from('conversations')
      .update({ 
        last_message: message || (media_type?.startsWith('image') ? '📸 Image' : media_type?.startsWith('audio') ? '🎵 Voice note' : '📎 Attachment'), 
        updated_at: timestamp,
        ...(newAiMode !== undefined ? { ai_mode: newAiMode } : {})
      })
      .eq('id', conversation_id)
      .eq('org_id', orgId)

    // 3. Fetch Organization Credentials for Direct Meta Cloud API Dispatch
    const { data: settings } = await supabaseAdmin
      .from('organization_settings')
      .select('whatsapp_token, whatsapp_phone_id, n8n_reply_webhook_url, n8n_webhook_url, n8n_inbound_webhook_url')
      .eq('org_id', orgId)
      .single()

    const metaToken = settings?.whatsapp_token
    const metaPhoneId = providerPhoneId || settings?.whatsapp_phone_id

    // Direct Meta Graph API Dispatch Mode (bypasses n8n for manual dashboard replies)
    if (metaToken && metaPhoneId) {
      console.log(`[reply:direct-meta] Dispatching message directly via Meta API for org: ${orgId}, phone: ${phone_number}...`)
      
      let cleanPhone = String(phone_number).replace(/\D/g, '')
      if (cleanPhone.length === 10 && /^[6789]/.test(cleanPhone)) {
        cleanPhone = '91' + cleanPhone
      }

      let metaPayload: any = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
      }

      if (isTemplate) {
        // Sanitize components: ensure type is lowercase ('body', 'header')
        // and ensure text parameter values are non-empty strings so Meta doesn't reject
        let sanitizedComponents = template_components
        if (Array.isArray(template_components)) {
          sanitizedComponents = template_components.map((comp: any) => {
            const cType = (comp.type || 'body').toLowerCase()
            const params = Array.isArray(comp.parameters) ? comp.parameters.map((p: any) => {
              if (p.type === 'text') {
                const val = p.text !== undefined && p.text !== null ? String(p.text).trim() : ''
                return { ...p, text: val.length > 0 ? val : ' ' }
              }
              return p
            }) : []
            return {
              ...comp,
              type: cType,
              parameters: params
            }
          })
        }

        metaPayload.type = 'template'
        metaPayload.template = {
          name: template_name,
          language: { code: template_language || 'en' },
          ...(sanitizedComponents && Array.isArray(sanitizedComponents) && sanitizedComponents.length > 0 ? { components: sanitizedComponents } : {})
        }
      } else if (media_url) {
        const isAudio = media_type?.startsWith('audio') || media_type?.includes('audio')
        const isImage = media_type?.startsWith('image') || media_type?.includes('image')

        if (isAudio) {
          // Meta API strict rule: audio object MUST ONLY contain link (no caption allowed)
          metaPayload.type = 'audio'
          metaPayload.audio = { link: media_url }
        } else if (isImage) {
          metaPayload.type = 'image'
          metaPayload.image = {
            link: media_url,
            ...(message ? { caption: message } : {})
          }
        } else {
          metaPayload.type = 'document'
          metaPayload.document = {
            link: media_url,
            ...(message || filename ? { caption: message || filename } : {}),
            ...(filename ? { filename } : {})
          }
        }
      } else {
        metaPayload.type = 'text'
        metaPayload.text = { body: message || '' }
      }

      const metaRes = await fetch(`https://graph.facebook.com/v19.0/${metaPhoneId}/messages`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${metaToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(metaPayload)
      })

      const metaData = await metaRes.json()

      if (metaRes.ok && metaData.messages && metaData.messages[0]?.id) {
        const wamid = metaData.messages[0].id
        // Link Meta WhatsApp Message ID (wamid) to enable real-time delivery status ticks (sent, delivered, read)
        await supabaseAdmin
          .from('messages')
          .update({ provider_message_id: wamid, status: 'sent' })
          .eq('id', msg.id)

        console.log(`[reply:direct-meta] Successfully sent message via Meta API & linked wamid: ${wamid}`)
        return NextResponse.json({
          success: true,
          message: { ...msg, provider_message_id: wamid, status: 'sent' },
          meta_id: wamid,
          ai_mode: newAiMode
        })
      } else {
        console.error(`[reply:direct-meta] Meta API error (${metaRes.status}):`, JSON.stringify(metaData))
        // Rollback pending message and return Meta's exact error
        await supabaseAdmin.from('messages').delete().eq('id', msg.id)
        return NextResponse.json({ 
          error: metaData.error?.message || `Meta API error (${metaRes.status})`
        }, { status: 400 })
      }
    }

    // Fallback: Webhook Routing only if direct Meta credentials are not configured
    // Strictly guard against ever calling the inbound chatbot webhook
    const validReplyWebhook = (
      settings?.n8n_reply_webhook_url && 
      settings.n8n_reply_webhook_url !== settings.n8n_inbound_webhook_url && 
      !settings.n8n_reply_webhook_url.startsWith('has_calendar:')
    ) ? settings.n8n_reply_webhook_url : null

    const primaryWebhookUrl = validReplyWebhook
    const fallbackWebhookUrl = settings?.n8n_webhook_url || process.env.N8N_BULK_WEBHOOK_URL || 'https://resplendent-rejoicing-production-4b92.up.railway.app/webhook/bulk-sendMulti'

    const payload = {
      conversation_id,
      org_id: orgId,
      phone_number,
      phone: phone_number,
      to: phone_number.replace('+', ''),
      recipient: phone_number,
      message: message || '',
      text: message || '',
      body: message || '',
      media_url: media_url || null,
      url: media_url || null,
      audio_url: media_type?.startsWith('audio') ? media_url : null,
      image_url: media_type?.startsWith('image') ? media_url : null,
      image: media_type?.startsWith('image') ? media_url : null,
      photo: media_type?.startsWith('image') ? media_url : null,
      media: media_url || null,
      attachment: media_url || null,
      file_url: media_url || null,
      link: media_url || null,
      document_url: media_type?.includes('pdf') || media_type?.includes('document') ? media_url : null,
      media_type: media_type || null,
      type: type || (media_url ? (media_type?.includes('pdf') || media_type?.includes('document') ? 'document' : media_type?.split('/')[0]) : 'text'),
      template_name: template_name || null,
      template_language: template_language || null,
      template_components: template_components || null,
      filename: filename || null,
      location_data: location_data || null,
      direction: 'outgoing',
      timestamp,
      platform,
      is_24h_expired: is24hExpired,
      last_incoming_message_at: resolvedLastIncomingIso
    }

    let targetUrl = primaryWebhookUrl || fallbackWebhookUrl
    console.log(`[reply] Sending via Hybrid n8n Flow to ${targetUrl} for org: ${orgId}`)

    let n8nRes = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!n8nRes.ok && n8nRes.status === 404 && primaryWebhookUrl && primaryWebhookUrl !== fallbackWebhookUrl) {
      console.warn(`[reply] Primary webhook ${primaryWebhookUrl} returned 404. Falling back to ${fallbackWebhookUrl}...`)
      n8nRes = await fetch(fallbackWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }

    if (!n8nRes.ok) {
      const errText = await n8nRes.text()
      console.error(`[reply] n8n Webhook Error (${n8nRes.status}): ${errText}`)
      await supabaseAdmin.from('messages').delete().eq('id', msg.id)
      throw new Error(`n8n webhook error (${n8nRes.status}): ${errText}`)
    }

    return NextResponse.json({ success: true, message: msg, ai_mode: newAiMode })
  } catch (err: any) {
    const error = err?.message || String(err || 'Unknown error')
    return NextResponse.json({ error }, { status: 500 })
  }
}