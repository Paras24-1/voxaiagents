import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { isOsmoOrg, syncOsmoPhonebooks, invalidateUnifiedCache, cleanPhone } from '@/lib/osmoPhonebooks'
import { recalcCampaign } from '@/lib/campaigns'
import { isSnehaBinduOrg, parseAssignmentMode, BRIDAL_TASSEL_ORG_ID } from '@/lib/constants'
import { sendPushToOrg } from '@/lib/fcm'

// In-memory caching layer to eliminate repeated database queries during webhook traffic bursts
interface CacheEntry<T> {
  value: T
  expiresAt: number
}

const orgLookupCache = new Map<string, CacheEntry<string | null>>()
const orgSettingsCache = new Map<string, CacheEntry<any>>()
const employeesCache = new Map<string, CacheEntry<string[]>>()

const CACHE_TTL_MS = 600_000 // 10 minutes
const SMB_ECHO_SILENCE_MS = 12 * 60 * 60 * 1000 // 12 hours human takeover silence after WhatsApp Business App echo

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const item = map.get(key)
  if (!item) return undefined
  if (Date.now() > item.expiresAt) {
    map.delete(key)
    return undefined
  }
  return item.value
}

function setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttl = CACHE_TTL_MS) {
  if (map.size > 2000) {
    const firstKey = map.keys().next().value
    if (firstKey) map.delete(firstKey)
  }
  map.set(key, { value, expiresAt: Date.now() + ttl })
}

// Orgs where incoming conversations should stay unassigned until n8n assigns by product category
const SKIP_ROUND_ROBIN_ORGS = new Set<string>([
  '4645560a-6215-4d92-bbad-a966dbae8ed6', // Bridal Tassel
])

// Secondary WhatsApp phone_number_id / waba_id -> org_id mappings for tenants running multiple WABAs/numbers
const SECONDARY_WHATSAPP_ORG_MAP: Record<string, string> = {
  '235529944907615': '4eb73b27-8a05-425c-bd85-965ddd7b2979', // Li-Mat Coexistence phone_number_id
  '1435260136834056': '4eb73b27-8a05-425c-bd85-965ddd7b2979', // Li-Mat Coexistence waba_id
  '101082856186853': '15796123-1287-4e29-a364-2b0ae6c7a1f2', // Thyrocare secondary phone_number_id (919099844406)
  '103554972601949': '15796123-1287-4e29-a364-2b0ae6c7a1f2', // Thyrocare secondary waba_id
}

async function resolveOrgId(orgSlug: string, phoneId?: string, wabaId?: string): Promise<string | null> {
  // Prefer phone_number_id / waba_id so a single master Meta webhook URL routes every tenant accurately
  if (phoneId) {
    const cached = getCached(orgLookupCache, `phoneId:${phoneId}`)
    if (cached !== undefined) return cached

    const { data: settings } = await supabaseAdmin
      .from('organization_settings')
      .select('org_id')
      .eq('whatsapp_phone_id', phoneId)
      .maybeSingle()
    if (settings?.org_id) {
      setCached(orgLookupCache, `phoneId:${phoneId}`, settings.org_id)
      return settings.org_id
    }
  }

  if (wabaId) {
    const cached = getCached(orgLookupCache, `wabaId:${wabaId}`)
    if (cached !== undefined) return cached

    const { data: settings } = await supabaseAdmin
      .from('organization_settings')
      .select('org_id')
      .eq('whatsapp_waba_id', wabaId)
      .maybeSingle()
    if (settings?.org_id) {
      setCached(orgLookupCache, `wabaId:${wabaId}`, settings.org_id)
      return settings.org_id
    }
  }

  const secondaryOrgId =
    (phoneId && SECONDARY_WHATSAPP_ORG_MAP[phoneId]) ||
    (wabaId && SECONDARY_WHATSAPP_ORG_MAP[wabaId])
  if (secondaryOrgId) {
    if (phoneId) setCached(orgLookupCache, `phoneId:${phoneId}`, secondaryOrgId)
    if (wabaId) setCached(orgLookupCache, `wabaId:${wabaId}`, secondaryOrgId)
    return secondaryOrgId
  }

  if (orgSlug) {
    const cached = getCached(orgLookupCache, `slug:${orgSlug}`)
    if (cached !== undefined) return cached

    const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(orgSlug)
    const { data: org } = await (isUuid
      ? supabaseAdmin.from('organizations').select('id').eq('id', orgSlug).maybeSingle()
      : supabaseAdmin.from('organizations').select('id').eq('slug', orgSlug).maybeSingle())
    const id = org?.id || null
    setCached(orgLookupCache, `slug:${orgSlug}`, id)
    return id
  }

  return null
}

async function getOrgSettingsCached(orgId: string) {
  const cached = getCached(orgSettingsCache, orgId)
  if (cached !== undefined) return cached

  const { data: orgSettings } = await supabaseAdmin
    .from('organization_settings')
    .select('whatsapp_token, n8n_inbound_webhook_url, ai_system_prompt, ai_knowledge_base_sheet_id, ai_knowledge_base_range, gemini_api_key, openai_api_key')
    .eq('org_id', orgId)
    .maybeSingle()

  setCached(orgSettingsCache, orgId, orgSettings)
  return orgSettings
}

async function getNextEmployee(orgId: string): Promise<string | null> {
  let employeeIds = getCached(employeesCache, orgId)
  if (!employeeIds) {
    const { data: employees } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('org_id', orgId)
      .eq('role', 'employee')
      .eq('is_active', true)
      .order('created_at', { ascending: true })

    employeeIds = (employees || []).map(e => e.id)
    setCached(employeesCache, orgId, employeeIds, 60_000) // 1 minute cache
  }

  if (!employeeIds || employeeIds.length === 0) return null

  // Get the last assigned conversation to find who was assigned last
  const { data: lastAssigned } = await supabaseAdmin
    .from('conversations')
    .select('assigned_to')
    .eq('org_id', orgId)
    .not('assigned_to', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const lastEmployeeId = lastAssigned?.assigned_to
  const lastIndex = employeeIds.findIndex(id => id === lastEmployeeId)
  const nextIndex = (lastIndex + 1) % employeeIds.length

  return employeeIds[nextIndex]
}

// Handle Meta Webhook Verification
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const mode = searchParams.get('hub.mode')
  const token = searchParams.get('hub.verify_token')
  const challenge = searchParams.get('hub.challenge')

  // You can set a strict NEXT_PUBLIC_META_VERIFY_TOKEN in env if needed, 
  // but usually it's fine to just reflect the challenge if mode is subscribe
  if (mode === 'subscribe' && challenge) {
    return new NextResponse(challenge, { status: 200 })
  }
  return NextResponse.json({ error: 'Invalid verification' }, { status: 403 })
}

export async function POST(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const orgSlug = searchParams.get('org') || searchParams.get('org_id') || ''
    let orgId: string | null = null
    const body = await req.json()

    // Resolve orgId efficiently using in-memory cache
    const phoneId = body.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id
    const wabaId = body.entry?.[0]?.id

    orgId = await resolveOrgId(orgSlug, phoneId, wabaId)

    if (!orgId) {
      const displayPhone = body.entry?.[0]?.changes?.[0]?.value?.metadata?.display_phone_number
      console.warn('[webhook] Could not resolve orgId from request URL or payload phone_number_id', {
        wabaId: wabaId ?? null,
        phoneId: phoneId ?? null,
        displayPhone: displayPhone ?? null,
        orgSlug: orgSlug || null,
      })
      return NextResponse.json({ error: 'Invalid org' }, { status: 400 })
    }

    const orgSettings = await getOrgSettingsCached(orgId)
    
    // Check if this is a native Meta WhatsApp Webhook Payload
    let parsedPhone = body.phone_number || body.phone || body.from || body.sender
    let parsedMessage = body.message || body.text || body.body
    let parsedDirection = body.direction
    let parsedName = body.name || body.profile_name || body.contact_name
    let parsedMediaUrl = 
      body.media_url || 
      body.mediaUrl || 
      body.image_url || 
      body.imageUrl || 
      body.url || 
      body.link || 
      body.media || 
      body.file_url || 
      body.attachment ||
      null
    let parsedMediaType = body.media_type || body.mediaType || body.type || null
    let parsedReceiverPhone = body.receiver_phone_number || null
    let parsedProviderPhoneId = null
    let isSmbEcho = false
    let smbEchoMessageId: string | null = null
    let parsedTimestamp: Date | null = null
    const parsedPlatform = body.platform || 'whatsapp'

    // Extract potential Meta tokens from payload/headers/query params
    const tokenFromReq = 
      body.whatsapp_token || 
      body.token || 
      body.meta_token || 
      body.access_token || 
      searchParams.get('token') || 
      searchParams.get('access_token') || 
      req.headers.get('x-meta-token') || 
      req.headers.get('x-whatsapp-token') || 
      null

    if (body.object === 'whatsapp_business_account') {
      const entry = body.entry?.[0]
      const change = entry?.changes?.[0]?.value
      if (change?.message_echoes && change.message_echoes.length > 0) {
        // WhatsApp Business App Coexistence Echo (smb_message_echoes)
        // `from` is the business number, `to` is the customer.
        const echo = change.message_echoes[0]
        isSmbEcho = true
        smbEchoMessageId = echo.id ? `smb_echo:${echo.id}` : `smb_echo:${Date.now()}`
        parsedPhone = echo.to
        parsedDirection = 'outgoing'
        parsedReceiverPhone = echo.from || change.metadata?.display_phone_number || null
        parsedProviderPhoneId = change.metadata?.phone_number_id || null
        parsedName = change.contacts?.[0]?.profile?.name || echo.to
        if (echo.timestamp) {
          const tsNum = Number(echo.timestamp)
          if (!Number.isNaN(tsNum) && tsNum > 0) {
            parsedTimestamp = new Date(tsNum * 1000)
          }
        }

        if (echo.type === 'text') {
          parsedMessage = echo.text?.body
        } else if (echo.type === 'image' || echo.type === 'document' || echo.type === 'audio' || echo.type === 'video' || echo.type === 'sticker') {
          parsedMediaType = echo.type === 'sticker' ? 'sticker' : echo.type
          const mediaObj = echo[echo.type]
          parsedMessage = mediaObj?.caption || (echo.type === 'document' && mediaObj?.filename ? `[Document: ${mediaObj.filename}]` : `[Sent ${echo.type}]`)
          const directMediaUrl = mediaObj?.url || mediaObj?.link || mediaObj?.media_url
          if (directMediaUrl) parsedMediaUrl = directMediaUrl

          // Persist outgoing echo media permanently into chat-media so lookaside URLs never expire!
          const echoMediaId = mediaObj?.id || null
          const echoTokens = Array.from(new Set([
            tokenFromReq,
            orgSettings?.whatsapp_token,
            process.env.WHATSAPP_TOKEN,
            process.env.WHATSAPP_API_TOKEN,
            process.env.META_ACCESS_TOKEN,
            process.env.SYSTEM_META_TOKEN,
          ].filter((t): t is string => typeof t === 'string' && t.trim().length > 20 && /^[\x20-\x7E]+$/.test(t))))

          if (echoMediaId || (parsedMediaUrl && (parsedMediaUrl.includes('lookaside') || parsedMediaUrl.includes('fbsbx')))) {
            let savedEcho = false
            const isLookaside = (u: string) => u.includes('lookaside') || u.includes('fbsbx')
            const UA_HEADER = { 'User-Agent': 'Mozilla/5.0 (compatible; VoxAI-Webhook/1.0)' }
            for (const token of echoTokens) {
              try {
                const candidateUrls: string[] = []
                let mimeType = 'application/octet-stream'
                if (echoMediaId) {
                  try {
                    const metaRes = await fetch(`https://graph.facebook.com/v20.0/${echoMediaId}`, {
                      headers: { 'Authorization': `Bearer ${token}`, ...UA_HEADER }
                    })
                    if (metaRes.ok) {
                      const metaData = await metaRes.json()
                      if (metaData.url) candidateUrls.push(metaData.url)
                      if (metaData.mime_type) mimeType = metaData.mime_type
                    }
                  } catch {}
                }
                if (parsedMediaUrl && isLookaside(parsedMediaUrl) && !candidateUrls.includes(parsedMediaUrl)) {
                  candidateUrls.push(parsedMediaUrl)
                }
                for (const downloadTargetUrl of candidateUrls) {
                  let mediaRes = await fetch(downloadTargetUrl, {
                    headers: { 'Authorization': `Bearer ${token}`, ...UA_HEADER },
                    redirect: 'follow'
                  })
                  if (!mediaRes.ok && isLookaside(downloadTargetUrl)) {
                    const paramUrl = downloadTargetUrl.includes('?')
                      ? `${downloadTargetUrl}&access_token=${token}`
                      : `${downloadTargetUrl}?access_token=${token}`
                    mediaRes = await fetch(paramUrl, { headers: UA_HEADER, redirect: 'follow' })
                  }
                  if (mediaRes.ok) {
                    const buffer = await mediaRes.arrayBuffer()
                    if (buffer.byteLength === 0) continue
                    const ext = echo.type === 'audio' ? 'ogg' : echo.type === 'image' ? 'jpg' : echo.type === 'video' ? 'mp4' : echo.type === 'sticker' ? 'webp' : 'pdf'
                    const fileName = `${orgId}/${Date.now()}-${echoMediaId || 'echo'}.${ext}`
                    const { data: uploadData, error: uploadError } = await supabaseAdmin.storage
                      .from('chat-media')
                      .upload(fileName, buffer, {
                        contentType: mediaRes.headers.get('content-type') || mimeType,
                        upsert: true
                      })
                    if (!uploadError && uploadData) {
                      const { data: publicUrlData } = supabaseAdmin.storage
                        .from('chat-media')
                        .getPublicUrl(fileName)
                      parsedMediaUrl = publicUrlData.publicUrl
                      savedEcho = true
                      break
                    }
                  }
                }
                if (savedEcho) break
              } catch (echoErr) {
                console.error('[webhook:smb_echo] Media Download Error:', echoErr)
              }
            }
            if (!savedEcho) {
              console.warn(`[webhook:smb_echo] Failed to persist outgoing media | org=${orgId} | type=${echo.type} | mediaId=${echoMediaId || 'none'}`)
            }
          }
        } else if (echo.type === 'location') {
          const loc = echo.location
          const locDetails = loc?.name || loc?.address || (loc?.latitude && loc?.longitude ? `${loc.latitude}, ${loc.longitude}` : '')
          parsedMessage = locDetails ? `[Location: ${locDetails}]` : '[Location Shared]'
        } else {
          parsedMessage = echo.text?.body || echo.button?.text || `[${echo.type || 'Sent Message'}]`
        }

        console.log(`[webhook:smb_echo] Business app reply detected from ${parsedReceiverPhone} -> customer ${parsedPhone} (id=${smbEchoMessageId}). Marking human takeover for 12h.`)
      } else if (change?.messages && change.messages.length > 0) {
        const msg = change.messages[0]
        parsedPhone = msg.from
        parsedDirection = 'incoming'
        parsedReceiverPhone = change.metadata?.display_phone_number || null
        parsedProviderPhoneId = change.metadata?.phone_number_id || null
        parsedName = change.contacts?.[0]?.profile?.name || msg.from
        
        if (msg.referral) {
          const headline = msg.referral.headline || msg.referral.body || msg.referral.source_url
          const referralText = headline ? `[Ad Referral: ${headline}]` : '[Ad Lead]'
          if (msg.type === 'text' && msg.text?.body) {
            parsedMessage = `${msg.text.body}\n${referralText}`
          } else {
            parsedMessage = referralText
          }
        } else if (msg.type === 'text') {
          parsedMessage = msg.text?.body
        } else if (msg.type === 'interactive') {
          const interactive = msg.interactive
          if (interactive?.type === 'button_reply') {
            parsedMessage = interactive.button_reply?.title || interactive.button_reply?.id || '[Button Response]'
          } else if (interactive?.type === 'list_reply') {
            parsedMessage = interactive.list_reply?.title || interactive.list_reply?.description || '[List Selection]'
          } else {
            parsedMessage = '[Interactive Response]'
          }
        } else if (msg.type === 'button') {
          parsedMessage = msg.button?.text || msg.button?.payload || '[Button Response]'
        } else if (msg.type === 'location') {
          const loc = msg.location
          const locDetails = loc?.name || loc?.address || (loc?.latitude && loc?.longitude ? `${loc.latitude}, ${loc.longitude}` : '')
          parsedMessage = locDetails ? `[Location: ${locDetails}]` : '[Location Shared]'
        } else if (msg.type === 'contacts') {
          const cName = msg.contacts?.[0]?.name?.formatted_name
          const cPhone = msg.contacts?.[0]?.phones?.[0]?.phone
          parsedMessage = `[Contact: ${cName || cPhone || 'Shared Contact'}]`
        } else if (msg.type === 'reaction') {
          parsedMessage = `[Reaction: ${msg.reaction?.emoji || '👍'}]`
        } else if (msg.type === 'sticker') {
          parsedMediaType = 'sticker'
          parsedMessage = '[Sticker]'
        } else if (msg.type === 'image' || msg.type === 'document' || msg.type === 'audio' || msg.type === 'video') {
          parsedMediaType = msg.type
          parsedMessage = msg.type === 'document' && msg.document?.filename ? `[Document: ${msg.document.filename}]` : `[Received ${msg.type}]`

          // Extract direct URL from payload if forwarded by n8n
          const directMediaUrl = msg[msg.type]?.url || msg[msg.type]?.link || msg[msg.type]?.media_url
          if (directMediaUrl) {
            parsedMediaUrl = directMediaUrl
          }

          const tokensToTry = Array.from(new Set([
            tokenFromReq,
            orgSettings?.whatsapp_token,
            process.env.WHATSAPP_TOKEN,
            process.env.WHATSAPP_API_TOKEN,
            process.env.META_ACCESS_TOKEN,
            process.env.SYSTEM_META_TOKEN
          ].filter(Boolean))) as string[]

          const mediaId = msg[msg.type]?.id

          // If we have a lookaside URL or mediaId, convert to permanent Supabase Storage URL
          if (mediaId || (parsedMediaUrl && (parsedMediaUrl.includes('lookaside') || parsedMediaUrl.includes('fbsbx')))) {
            let savedToStorage = false
            const isLookaside = (u: string) => u.includes('lookaside') || u.includes('fbsbx')
            const UA_HEADER = { 'User-Agent': 'Mozilla/5.0 (compatible; VoxAI-Webhook/1.0)' }

            for (const token of tokensToTry) {
              try {
                const candidateUrls: string[] = []
                let mimeType = 'application/octet-stream'

                // Prefer fresh authenticated download URL from Graph API when mediaId is present
                if (mediaId) {
                  try {
                    const metaRes = await fetch(`https://graph.facebook.com/v20.0/${mediaId}`, {
                      headers: { 'Authorization': `Bearer ${token}`, ...UA_HEADER }
                    })
                    if (metaRes.ok) {
                      const metaData = await metaRes.json()
                      if (metaData.url) candidateUrls.push(metaData.url)
                      if (metaData.mime_type) mimeType = metaData.mime_type
                    }
                  } catch (metaErr) {
                    console.warn('[webhook] Graph mediaId lookup error:', metaErr)
                  }
                }

                // Fallback to direct lookaside URL from payload if present and not already queued
                if (parsedMediaUrl && isLookaside(parsedMediaUrl) && !candidateUrls.includes(parsedMediaUrl)) {
                  candidateUrls.push(parsedMediaUrl)
                }

                for (const downloadTargetUrl of candidateUrls) {
                  let mediaRes = await fetch(downloadTargetUrl, {
                    headers: { 'Authorization': `Bearer ${token}`, ...UA_HEADER },
                    redirect: 'follow'
                  })
                  if (!mediaRes.ok && isLookaside(downloadTargetUrl)) {
                    const paramUrl = downloadTargetUrl.includes('?')
                      ? `${downloadTargetUrl}&access_token=${token}`
                      : `${downloadTargetUrl}?access_token=${token}`
                    mediaRes = await fetch(paramUrl, {
                      headers: UA_HEADER,
                      redirect: 'follow'
                    })
                  }
                  if (mediaRes.ok) {
                    const buffer = await mediaRes.arrayBuffer()
                    if (buffer.byteLength === 0) continue
                    const ext = msg.type === 'audio' ? 'ogg' : msg.type === 'image' ? 'jpg' : msg.type === 'video' ? 'mp4' : 'pdf'
                    const fileName = `${orgId}/${Date.now()}-${mediaId || 'media'}.${ext}`

                    let { data: uploadData, error: uploadError } = await supabaseAdmin.storage
                      .from('chat-media')
                      .upload(fileName, buffer, {
                        contentType: mediaRes.headers.get('content-type') || mimeType,
                        upsert: true
                      })

                    if (uploadError && (uploadError.message?.includes('Bucket not found') || String(uploadError).includes('not found'))) {
                      await supabaseAdmin.storage.createBucket('chat-media', { public: true })
                      const retryUpload = await supabaseAdmin.storage
                        .from('chat-media')
                        .upload(fileName, buffer, {
                          contentType: mediaRes.headers.get('content-type') || mimeType,
                          upsert: true
                        })
                      uploadData = retryUpload.data
                      uploadError = retryUpload.error
                    }

                    if (!uploadError && uploadData) {
                      const { data: publicUrlData } = supabaseAdmin.storage
                        .from('chat-media')
                        .getPublicUrl(fileName)
                      parsedMediaUrl = publicUrlData.publicUrl
                      savedToStorage = true
                      break
                    }
                  } else {
                    console.warn(`[webhook] Media fetch HTTP ${mediaRes.status} | org=${orgId} | type=${msg.type} | mediaId=${mediaId || 'none'}`)
                  }
                }

                if (savedToStorage) break
              } catch (mediaErr) {
                console.error('[webhook] Media Download Attempt Error:', mediaErr)
              }
            }

            if (!savedToStorage) {
              console.warn(`[webhook] Failed to persist media to chat-media | org=${orgId} | type=${msg.type} | mediaId=${mediaId || 'none'} | tokens=${tokensToTry.length}`)
            }
          }
        } else {
          parsedMessage = msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title || `[${msg.type || 'Message'}]`
        }
      } else if (change?.statuses && change.statuses.length > 0) {
        // Message delivery status update (sent, delivered, read)
        const statusObj = change.statuses[0]
        const messageId = statusObj.id
        const newStatus = statusObj.status // 'sent', 'delivered', 'read', 'failed'

        if (messageId && newStatus) {
          // Never downgrade a status that is already delivered/read to failed
          // This happens when n8n sends a duplicate message that Meta rejects
          if (newStatus === 'failed') {
            const { data: existingMsg } = await supabaseAdmin
              .from('messages')
              .select('status')
              .eq('provider_message_id', messageId)
              .eq('org_id', orgId)
              .maybeSingle()
            
            if (existingMsg && (existingMsg.status === 'delivered' || existingMsg.status === 'read')) {
              console.log(`[webhook] Ignoring 'failed' status for message ${messageId} — already ${existingMsg.status}`)
              return NextResponse.json({ success: true, status: 'ignored_downgrade' })
            }

            if (statusObj.errors) {
              console.error('[webhook] Meta Message Failed:', JSON.stringify(statusObj.errors))
            }
          }

          const updatePayload: any = { status: newStatus }

          // Safely update message status by provider_message_id (wamid) without UUID syntax errors
          let { data: updatedMsgs } = await supabaseAdmin
            .from('messages')
            .update(updatePayload)
            .eq('provider_message_id', messageId)
            .eq('org_id', orgId)
            .select('id')

          // Fallback match by id only if messageId is a valid UUID
          const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(messageId)
          if ((!updatedMsgs || updatedMsgs.length === 0) && isUuid) {
            await supabaseAdmin
              .from('messages')
              .update(updatePayload)
              .eq('id', messageId)
              .eq('org_id', orgId)
          }

          // Update bulk campaign contact by wamid and recalculate campaign stats
          const { data: updatedContact } = await supabaseAdmin
            .from('campaign_contacts')
            .update({
              status: newStatus,
              ...(newStatus === 'failed' && statusObj.errors ? { error: JSON.stringify(statusObj.errors) } : {})
            })
            .eq('wamid', messageId)
            .select('campaign_id')

          if (updatedContact && updatedContact.length > 0) {
            const campaignId = updatedContact[0].campaign_id
            if (campaignId) {
              await recalcCampaign(campaignId)
            }
          }
        }
        
        return NextResponse.json({ success: true, status: 'processed_status' })
      }
    }

    // Support unofficial Baileys / Evolution API payloads (body.data.message / body.data.from)
    if (!parsedPhone && body.data?.from) {
      parsedPhone = body.data.from.split('@')[0]
      parsedDirection = parsedDirection || 'incoming'
    }
    if (!parsedMessage && body.data?.message) {
      const rawMsg = body.data.message
      if (typeof rawMsg === 'string') {
        parsedMessage = rawMsg
      } else {
        parsedMessage = rawMsg.conversation || rawMsg.extendedTextMessage?.text || rawMsg.text || ''
      }
    }
    if (typeof parsedMessage === 'object' && parsedMessage !== null) {
      parsedMessage = (parsedMessage as any).conversation || (parsedMessage as any).extendedTextMessage?.text || (parsedMessage as any).text || ''
    }

    if (!parsedPhone || !parsedDirection) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    const contactName = parsedName || parsedPhone
    const timestamp   = parsedTimestamp || new Date()
    const msgText     = (parsedMessage && parsedMessage.trim()) ? parsedMessage : (parsedMediaType ? `[Received ${parsedMediaType}]` : '[Message]')
    
    // Remap for the rest of the function (normalize WhatsApp phone numbers so +91 / 91 / 10-digit never create duplicates)
    const platform = parsedPlatform
    const phone_number = platform === 'instagram' ? parsedPhone : (cleanPhone(parsedPhone) || parsedPhone)
    const direction = parsedDirection
    const media_url = parsedMediaUrl
    const media_type = parsedMediaType

    // 1. Check if conversation already exists
    let { data: existing } = await supabaseAdmin
      .from('conversations')
      .select('id, phone_number, assigned_to, unread_count, is_blocked, ai_mode')
      .eq('phone_number', phone_number)
      .eq('org_id', orgId)
      .maybeSingle()

    if (!existing && platform !== 'instagram') {
      const digitsOnly = phone_number.replace(/\D/g, '')
      const last10 = digitsOnly.slice(-10)
      if (last10.length === 10) {
        const candidates = Array.from(new Set([
          last10,
          `+${last10}`,
          `91${last10}`,
          `+91${last10}`,
          digitsOnly,
          `+${digitsOnly}`,
        ].filter(c => c && c !== phone_number)))

        const { data: exactVariants } = await supabaseAdmin
          .from('conversations')
          .select('id, phone_number, assigned_to, unread_count, is_blocked, ai_mode')
          .eq('org_id', orgId)
          .neq('platform', 'instagram')
          .in('phone_number', candidates)
          .order('updated_at', { ascending: false })
          .limit(1)
        if (exactVariants && exactVariants.length > 0) {
          existing = exactVariants[0]
        }
      }
    }

    if (existing?.is_blocked) {
      console.log(`[webhook] Ignored message from blocked number ${phone_number}`)
      return NextResponse.json({ success: true, status: 'ignored_blocked' })
    }

    // Resolve tenant default AI mode for newly created conversations
    let defaultAiMode = true
    if (orgSettings?.ai_system_prompt && orgSettings.ai_system_prompt.startsWith('{')) {
      try {
        const parsed = JSON.parse(orgSettings.ai_system_prompt)
        if (parsed.default_ai_mode !== undefined) defaultAiMode = !!parsed.default_ai_mode
      } catch (e) {}
    }

    // 2. Get next employee only for NEW conversations
    let assignedTo = existing?.assigned_to || null

    if (direction === 'incoming' && !assignedTo && !SKIP_ROUND_ROBIN_ORGS.has(orgId)) {
      let shouldAutoAssign = true
      if (isSnehaBinduOrg(orgId)) {
        const { data: sbSettings } = await supabaseAdmin
          .from('organization_settings')
          .select('ai_system_prompt')
          .eq('org_id', orgId)
          .maybeSingle()
        shouldAutoAssign = parseAssignmentMode(sbSettings?.ai_system_prompt) === 'round_robin'
      }
      if (shouldAutoAssign) {
        assignedTo = await getNextEmployee(orgId)
      }
    }

    // If this is an incoming message on a conversation paused by an earlier smb_message_echoes reply,
    // auto-resume AI once 12 hours have elapsed since the latest echo (unless a human took over manually afterwards).
    let effectiveAiMode: boolean | undefined = undefined
    if (isSmbEcho) {
      effectiveAiMode = false
    } else if (direction === 'incoming' && existing?.ai_mode === false) {
      const { data: latestEcho } = await supabaseAdmin
        .from('messages')
        .select('timestamp, created_at')
        .eq('conversation_id', existing.id)
        .eq('org_id', orgId)
        .ilike('provider_message_id', 'smb_echo:%')
        .order('timestamp', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (latestEcho) {
        const echoMs = new Date(latestEcho.timestamp || latestEcho.created_at).getTime()
        if (Date.now() - echoMs >= SMB_ECHO_SILENCE_MS) {
          // Make sure no newer non-echo outgoing message (manual dashboard reply) occurred after the echo
          const { data: newerManual } = await supabaseAdmin
            .from('messages')
            .select('id, provider_message_id')
            .eq('conversation_id', existing.id)
            .eq('org_id', orgId)
            .eq('direction', 'outgoing')
            .gt('timestamp', latestEcho.timestamp || latestEcho.created_at)
            .order('timestamp', { ascending: false })
            .limit(1)
            .maybeSingle()

          const isNewerManualTakeover = newerManual && !(newerManual.provider_message_id || '').startsWith('smb_echo:')
          if (!isNewerManualTakeover) {
            effectiveAiMode = true
            existing.ai_mode = true
            console.log(`[webhook:smb_echo] 12h human takeover expired for ${phone_number} (conv ${existing.id}). Auto-resuming AI mode.`)
          }
        } else {
          const remainingMins = Math.ceil((SMB_ECHO_SILENCE_MS - (Date.now() - echoMs)) / 60000)
          console.log(`[webhook:smb_echo] Human handling active for ${phone_number} (${remainingMins}m remaining). Bot stays silent.`)
        }
      }

      // For Bridal Tassel: if lead was switched to manual on assignment and 24h have elapsed since assignment,
      // automatically turn AI mode back ON so the bot can respond again (unless an active echo pause is still running).
      const echoStillActive = latestEcho && (Date.now() - new Date(latestEcho.timestamp || latestEcho.created_at).getTime() < SMB_ECHO_SILENCE_MS)
      if (effectiveAiMode === undefined && !echoStillActive && orgId === BRIDAL_TASSEL_ORG_ID) {
        const { data: assignRow } = await supabaseAdmin
          .from('conversation_assignments')
          .select('assigned_at')
          .eq('conversation_id', existing.id)
          .eq('org_id', orgId)
          .maybeSingle()

        if (assignRow?.assigned_at) {
          const assignedMs = new Date(assignRow.assigned_at).getTime()
          const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000
          if (!isNaN(assignedMs) && Date.now() - assignedMs >= TWENTY_FOUR_HOURS_MS) {
            effectiveAiMode = true
            existing.ai_mode = true
            console.log(`[webhook:bridal-tassel] 24h post-assignment elapsed for ${phone_number} (conv ${existing.id}). Auto-resuming AI mode.`)
          }
        }
      }
    }

    // 3. Upsert conversation with org_id
    const { data: conversation, error: convError } = await supabaseAdmin
      .from('conversations')
      .upsert(
        {
          phone_number: existing?.phone_number || phone_number,
          name: contactName,
          last_message: msgText,
          org_id: orgId,
          updated_at: new Date().toISOString(),
          platform: platform || 'whatsapp',
          ...(effectiveAiMode !== undefined
            ? { ai_mode: effectiveAiMode }
            : (!existing ? { ai_mode: defaultAiMode } : {})),
          ...(direction === 'incoming' 
            ? { unread_count: (existing?.unread_count || 0) + 1, last_incoming_message_at: new Date().toISOString() } 
            : {}),
          ...(assignedTo
            ? { assigned_to: assignedTo, assignment_status: 'assigned' }
            : {}),
          ...(parsedReceiverPhone
            ? { receiver_phone_number: parsedReceiverPhone }
            : {}),
          ...(parsedProviderPhoneId
            ? { provider_phone_id: parsedProviderPhoneId }
            : {})
        },
        { onConflict: 'phone_number,org_id' }
      )
      .select()
      .single()

    if (convError) throw convError

    // Invalidate server-side cache so next API fetch returns fresh data immediately
    invalidateUnifiedCache(orgId)

    // 4. Insert message with org_id (deduplicate repeated smb_message_echoes deliveries)
    if (isSmbEcho && smbEchoMessageId) {
      const { data: dupEcho } = await supabaseAdmin
        .from('messages')
        .select('id')
        .eq('org_id', orgId)
        .eq('provider_message_id', smbEchoMessageId)
        .limit(1)
        .maybeSingle()

      if (dupEcho) {
        return NextResponse.json({ success: true, status: 'duplicate_smb_echo', conversation_id: conversation.id, ai_mode: false })
      }
    }

    const { data: msg, error: msgError } = await supabaseAdmin
      .from('messages')
      .insert({
        conversation_id: conversation.id,
        org_id: orgId,
        phone_number,
        message: msgText,
        direction,
        timestamp: timestamp.toISOString(),
        media_url:  media_url  || null,
        media_type: media_type || null,
        platform: platform || 'whatsapp',
        ...(isSmbEcho ? { provider_message_id: smbEchoMessageId, status: 'sent' } : {})
      })
      .select()
      .single()

    if (msgError) throw msgError

    // 5. Upsert lead with org_id
    await supabaseAdmin
      .from('leads')
      .upsert(
        { conversation_id: conversation.id, org_id: orgId, phone_number, name: contactName },
        { onConflict: 'conversation_id' }
      )

    // 6. Log assignment if new conversation was assigned
    if (!existing && assignedTo) {
      await supabaseAdmin
        .from('conversation_assignments')
        .insert({
          conversation_id: conversation.id,
          org_id: orgId,
          assigned_to: assignedTo,
          assigned_by: null,
          status: 'active'
        })

      await supabaseAdmin
        .from('assignment_logs')
        .insert({
          conversation_id: conversation.id,
          org_id: orgId,
          user_id: assignedTo,
          action: 'auto_assigned',
          details: 'Round-robin auto assignment'
        })
    }

    // Fetch employee details if assigned
    let assignedEmployeeName = null
    let assignedEmployeePhone = null
    if (assignedTo) {
      const { data: empData } = await supabaseAdmin
        .from('users')
        .select('name, email, avatar, role')
        .eq('id', assignedTo)
        .eq('org_id', orgId)
        .maybeSingle()
      if (empData) {
        assignedEmployeeName = empData.name || empData.email
        assignedEmployeePhone = (empData as any).phone_number || (empData.avatar && empData.avatar.startsWith('phone:') ? empData.avatar.replace('phone:', '').trim() : null)
      }
    }

    // If unassigned or assigned employee has no phone, fallback to org team member with phone
    if (!assignedEmployeePhone && orgId) {
      const { data: orgUsers } = await supabaseAdmin
        .from('users')
        .select('name, email, avatar, role')
        .eq('org_id', orgId)
        .limit(20)
      if (orgUsers && orgUsers.length > 0) {
        const userWithPhone = orgUsers.find(u => (u as any).phone_number || (u.avatar && typeof u.avatar === 'string' && u.avatar.startsWith('phone:')))
        if (userWithPhone) {
          assignedEmployeePhone = (userWithPhone as any).phone_number || (userWithPhone.avatar && userWithPhone.avatar.startsWith('phone:') ? userWithPhone.avatar.replace('phone:', '').trim() : null)
          if (!assignedEmployeeName) {
            assignedEmployeeName = userWithPhone.name || userWithPhone.email
          }
        }
      }
    }

    // 7. [BOT BRAIN & HYBRID ROUTING] Check tenant AI Engine mode and settings
    let isHybridN8n = false
    if (direction === 'incoming') {
      try {
        const activeOrgSettings = orgSettings || await getOrgSettingsCached(orgId)

        console.log(`[webhook:routing] OrgID=${orgId} | hasPrompt=${!!activeOrgSettings?.ai_system_prompt} | hasGeminiKey=${!!activeOrgSettings?.gemini_api_key} | hasN8nUrl=${!!activeOrgSettings?.n8n_inbound_webhook_url}`)

        let parsedPromptObj: any = {}
        if (activeOrgSettings?.ai_system_prompt) {
          try {
            if (activeOrgSettings.ai_system_prompt.startsWith('{')) {
              parsedPromptObj = JSON.parse(activeOrgSettings.ai_system_prompt)
            }
          } catch (e) {
            parsedPromptObj = { system_prompt: activeOrgSettings.ai_system_prompt }
          }
        }

        const engineMode = parsedPromptObj.engine_mode || (activeOrgSettings?.n8n_inbound_webhook_url ? 'hybrid_n8n' : 'native')

        // 🛑 AUTOMATIC GATEKEEPING: Check conversation Human Takeover & tenant global AI status
        const isHumanTakeover = conversation?.ai_mode === false || existing?.ai_mode === false
        const isGlobalAiDisabled = parsedPromptObj.global_ai_enabled === false || engineMode === 'disabled' || engineMode === 'disabled_n8n'

        if (isHumanTakeover) {
          console.log(`[webhook:routing] 🛑 Human takeover is ACTIVE for ${phone_number} (conv ${conversation?.id}, ai_mode=false). Bypassing AI/n8n trigger.`)
          isHybridN8n = false
        } else if (isGlobalAiDisabled) {
          console.log(`[webhook:routing] 🛑 AI is GLOBALLY PAUSED for org ${orgId}. Bypassing AI/n8n trigger.`)
          isHybridN8n = false
        } else {
          // If organization has an n8n webhook URL set and AI is active, prioritize forwarding to n8n
          isHybridN8n = !!activeOrgSettings?.n8n_inbound_webhook_url
        }

        console.log(`[webhook:routing] engineMode=${engineMode} | isHybridN8n=${isHybridN8n} | isHumanTakeover=${isHumanTakeover} | url=${activeOrgSettings?.n8n_inbound_webhook_url}`)

        if (isHybridN8n && activeOrgSettings?.n8n_inbound_webhook_url) {
          console.log(`[webhook] Forwarding Enriched Bot Brain Payload to tenant n8n: ${activeOrgSettings.n8n_inbound_webhook_url}`)

          const rawSystemPrompt = parsedPromptObj.system_prompt || 'You are a helpful AI assistant.'
          const geminiApiKey = activeOrgSettings.gemini_api_key || process.env.GEMINI_API_KEY || ''
          const openaiApiKey = activeOrgSettings.openai_api_key || process.env.OPENAI_API_KEY || ''

          // Replace prompt template variables so n8n receives the fully rendered system prompt!
          const processedSystemPrompt = rawSystemPrompt
            .replace(/\{\{lead_name\}\}/g, contactName || 'Customer')
            .replace(/\{\{phone_number\}\}/g, phone_number || '')
            .replace(/\{\{assigned_employee\}\}/g, assignedEmployeeName || 'Unassigned')
            .replace(/\{\{assigned_employee_name\}\}/g, assignedEmployeeName || 'Unassigned')
            .replace(/\{\{assigned_employee_phone\}\}/g, assignedEmployeePhone || '')
            .replace(/\{\{stage\}\}/g, 'COLD')

          // Enriched Hybrid Payload with explicit ai_mode
          const enrichedPayload = {
            ...body,
            org_id: orgId,
            conversation_id: conversation?.id,
            ai_mode: true,
            is_ai_mode: true,
            gemini_api_key: geminiApiKey,
            openai_api_key: openaiApiKey,
            lead: {
              phone_number,
              name: contactName,
              assigned_to: assignedTo,
              assigned_employee_name: assignedEmployeeName,
              assigned_employee_phone: assignedEmployeePhone,
              ai_mode: true
            },
            bot_brain: {
              engine_mode: 'hybrid_n8n',
              system_prompt: processedSystemPrompt,
              raw_system_prompt: rawSystemPrompt,
              assigned_employee_name: assignedEmployeeName,
              assigned_employee_phone: assignedEmployeePhone,
              gemini_api_key: geminiApiKey,
              openai_api_key: openaiApiKey,
              ai_mode: true
            }
          }

          // Fire and forget to n8n
          fetch(orgSettings.n8n_inbound_webhook_url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(enrichedPayload)
          }).catch(err => console.error(`[webhook] Failed to forward to n8n:`, err))
        }
      } catch (forwardErr) {
        console.error('[webhook] Error checking/forwarding to n8n:', forwardErr)
      }
    }

    // 8. [iWebMagics State Machine] STOP DRIP Reply Interceptor
    // If we receive an incoming message, pause any active workflows waiting for a delay
    if (direction === 'incoming') {
      try {
        const cleanPhone = String(phone_number).replace(/\D/g, '')
        await supabaseAdmin
          .from('scheduled_drips')
          .update({ status: 'paused', updated_at: new Date().toISOString() })
          .eq('phone_number', phone_number)
          .eq('status', 'pending')

        await supabaseAdmin
          .from('workflow_instances')
          .update({ status: 'paused' })
          .eq('contact_phone', cleanPhone)
          .in('status', ['pending', 'active'])
      } catch (stopDripErr) {
        console.warn('[webhook] Error pausing active workflows on reply:', stopDripErr)
      }

        // Trigger Async Native WhatsApp AI Chatbot
        // ONLY if n8n is NOT handling this org's inbound messages (to prevent duplicate replies)
        // DISABLED BY USER: "i want to stop the native ai thing only n8n flows"
        /*
        if (!isHybridN8n) {
          const origin = req.nextUrl.origin || process.env.NEXT_PUBLIC_APP_URL || 'https://voxaiagents.com'
          console.log(`[webhook:native-ai] Non-blocking dispatch to async-ai-reply | orgId=${orgId} | phone=${phone_number} | conv=${conversation.id}`)
          fetch(`${origin}/api/webhook/async-ai-reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
              orgId, 
              phone_number, 
              message: msgText, 
              conversation_id: conversation.id 
            })
          }).then(res => {
            console.log(`[webhook:native-ai] async-ai-reply HTTP status: ${res.status}`)
          }).catch(err => {
            console.error('[webhook:native-ai] Failed to trigger async AI reply:', err)
          })
        }
        */
      }

    // Non-blocking Android push notification for incoming messages / new leads
    if (direction === 'incoming') {
      const isNewLead = !existing
      const senderLabel = parsedName || phone_number
      const preview = String(msgText || 'New message').slice(0, 120)
      sendPushToOrg(
        orgId,
        {
          title: isNewLead ? `New Lead: ${senderLabel}` : `${senderLabel}`,
          body: preview,
          data: {
            type: isNewLead ? 'new_lead' : 'new_message',
            conversation_id: String(conversation.id),
            url: '/chats',
          },
        },
        assignedTo || null
      ).catch(() => {})
    }

    // For Osmo RO tenant, trigger auto phonebook sync in background
    isOsmoOrg(orgId).then((isOsmo) => {
      if (isOsmo) syncOsmoPhonebooks(orgId).catch(console.error)
    }).catch(() => {})

    return NextResponse.json({ 
      success: true, 
      conversation_id: conversation.id, 
      message_id: msg.id,
      assigned_to: assignedTo,
      assigned_employee_name: assignedEmployeeName,
      assigned_employee_phone: assignedEmployeePhone
    })

  } catch (err: any) {
    console.error('[webhook]', err)
    const errMsg = err?.message || String(err)
    return NextResponse.json({ error: errMsg }, { status: 500 })
  }
}