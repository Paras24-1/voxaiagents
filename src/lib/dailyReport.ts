import { supabaseAdmin, resolveVoiceOrgId } from '@/lib/supabase'

const GEMINI_API_KEY = process.env.GEMINI_API_KEY

export interface DailyReportConfig {
  enabled: boolean
  phone: string
  time: string
  timezone: string
  template_name: string
  last_sent_at: string | null
}

/**
 * Returns the UTC ISO timestamp for the start of "today" in the given IANA timezone (e.g. Asia/Kolkata).
 */
export function getLocalDayBounds(timezone = 'Asia/Kolkata'): {
  dateLabel: string
  localDateKey: string
  localTimeHHMM: string
  dayStartUtcIso: string
} {
  const now = new Date()

  // Format parts in target timezone
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

  const parts = formatter.formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00'
  const year = get('year')
  const month = get('month')
  const day = get('day')
  const hour = get('hour') === '24' ? '00' : get('hour')
  const minute = get('minute')

  const localDateKey = `${year}-${month}-${day}`
  const localTimeHHMM = `${hour}:${minute}`

  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(now)

  // Compute exact UTC start of local midnight by comparing timezone offset
  const utcDate = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }))
  const tzDate = new Date(now.toLocaleString('en-US', { timeZone: timezone }))
  const offsetMs = tzDate.getTime() - utcDate.getTime()

  const localMidnightAsUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), 0, 0, 0, 0)
  const dayStartUtcIso = new Date(localMidnightAsUtc - offsetMs).toISOString()

  return { dateLabel, localDateKey, localTimeHHMM, dayStartUtcIso }
}

function countBy(rows: any[], field: string): Record<string, number> {
  const map: Record<string, number> = {}
  for (const r of rows) {
    const val = r?.[field]
    const key = val === null || val === undefined || val === '' ? 'other' : String(val)
    map[key] = (map[key] || 0) + 1
  }
  return map
}

function formatBreakdown(map: Record<string, number>, maxItems = 5): string {
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, maxItems)
  if (entries.length === 0) return 'None'
  return entries.map(([k, v]) => `${k}: ${v}`).join(' | ')
}

async function summarizeChatDemand(messages: any[], orgGeminiKey?: string | null): Promise<string | null> {
  const apiKey = orgGeminiKey || GEMINI_API_KEY
  if (!apiKey || messages.length === 0) return null

  const incoming = messages
    .filter((m) => m.direction === 'incoming' && m.message && m.message.trim().length > 2)
    .slice(0, 50)
    .map((m) => `- ${m.message.trim().slice(0, 180)}`)
    .join('\n')

  if (!incoming) return null

  const prompt = `You are summarizing today's incoming customer WhatsApp/Instagram messages for a business owner's 7 PM daily report.
Based ONLY on these customer messages from today, write 2 to 4 ultra-concise bullet points (max 15 words each, plain text with "• ") covering:
- What products/services customers are asking about most (trending demand)
- Common questions, price inquiries, or complaints/issues if any.
Do not invent anything.

Messages:
${incoming}`

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest']
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 220 },
          }),
        }
      )
      if (!res.ok) continue
      const data = await res.json()
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
      if (text) return text
    } catch {
      // try next model
    }
  }
  return null
}

/**
 * Generates a comprehensive daily business report for the given organization.
 */
export async function generateDailyReport(
  orgId: string,
  timezone = 'Asia/Kolkata'
): Promise<{ reportText: string; stats: Record<string, any> }> {
  const { dateLabel, dayStartUtcIso } = getLocalDayBounds(timezone)
  const next24hIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  const nowIso = new Date().toISOString()
  const voiceOrgId = await resolveVoiceOrgId(orgId)

  const [
    orgRes,
    settingsRes,
    leadsRes,
    convsTodayRes,
    unreadConvsRes,
    ordersRes,
    messagesRes,
    followupsTodayRes,
    overdueFollowupsRes,
    callsRes,
    campaignsRes,
  ] = await Promise.all([
    supabaseAdmin.from('organizations').select('name').eq('id', orgId).maybeSingle(),
    supabaseAdmin.from('organization_settings').select('gemini_api_key').eq('org_id', orgId).maybeSingle(),
    supabaseAdmin
      .from('leads')
      .select('id, name, customer_name, phone_number, lead_type, lead_temperature, city, course_interest, machine_interest')
      .eq('org_id', orgId)
      .or('is_deleted.is.null,is_deleted.eq.false')
      .gte('created_at', dayStartUtcIso)
      .order('created_at', { ascending: false })
      .limit(300),
    supabaseAdmin
      .from('conversations')
      .select('id, stage, platform, ai_mode')
      .eq('org_id', orgId)
      .gte('updated_at', dayStartUtcIso)
      .limit(500),
    supabaseAdmin
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .gt('unread_count', 0),
    supabaseAdmin
      .from('orders')
      .select('id, total_amount, status, items, customer_name')
      .eq('org_id', orgId)
      .gte('created_at', dayStartUtcIso)
      .limit(300),
    supabaseAdmin
      .from('messages')
      .select('message, direction, platform')
      .eq('org_id', orgId)
      .gte('created_at', dayStartUtcIso)
      .order('created_at', { ascending: false })
      .limit(100),
    supabaseAdmin
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .or('is_deleted.is.null,is_deleted.eq.false')
      .gte('followup_date', dayStartUtcIso)
      .lte('followup_date', next24hIso),
    supabaseAdmin
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .or('is_deleted.is.null,is_deleted.eq.false')
      .lt('followup_date', nowIso),
    supabaseAdmin
      .from('call_logs')
      .select('id, status, duration_seconds')
      .eq('organization_id', voiceOrgId)
      .gte('created_at', dayStartUtcIso)
      .limit(300),
    supabaseAdmin
      .from('campaigns')
      .select('id, name, status, sent_count, delivered_count, read_count, failed_count')
      .eq('org_id', orgId)
      .gte('created_at', dayStartUtcIso)
      .limit(20),
  ])

  const orgName = orgRes.data?.name || 'Your Business'
  const leads = leadsRes.data || []
  const convs = convsTodayRes.data || []
  const unreadCount = unreadConvsRes.count || 0
  const orders = ordersRes.data || []
  const messages = messagesRes.data || []
  const followupsDue = followupsTodayRes.count || 0
  const overdueFollowups = overdueFollowupsRes.count || 0
  const calls = callsRes.data || []
  const campaigns = campaignsRes.data || []

  // Leads breakdown
  const leadsByType = countBy(leads, 'lead_type')
  const leadsByTemp = countBy(leads, 'lead_temperature')
  const hotLeads = leads
    .filter((l: any) => String(l.lead_temperature || '').toLowerCase() === 'hot' || String(l.lead_type || '').toLowerCase() === 'hot_customer')
    .slice(0, 5)

  // Orders & trending items
  const totalRevenue = orders.reduce((sum: number, o: any) => sum + (Number(o.total_amount) || 0), 0)
  const orderStatusMap = countBy(orders, 'status')
  const itemCounts: Record<string, number> = {}
  for (const o of orders) {
    const raw = String(o.items || '').trim()
    if (!raw) continue
    let list: string[] = []
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          list = parsed.map((x: any) => (typeof x === 'string' ? x : x?.name || x?.title || 'Item'))
        }
      } catch {
        list = [raw]
      }
    } else {
      list = raw.split(',').map((s) => s.trim()).filter(Boolean)
    }
    for (const item of list) {
      itemCounts[item] = (itemCounts[item] || 0) + 1
    }
  }
  const topItems = Object.entries(itemCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)

  // Messages stats & AI summary
  const incomingMsgs = messages.filter((m: any) => m.direction === 'incoming').length
  const outgoingMsgs = messages.filter((m: any) => m.direction === 'outgoing').length
  const aiDemandSummary = await summarizeChatDemand(messages, settingsRes.data?.gemini_api_key)

  // Voice calls stats
  const totalCallSeconds = calls.reduce((s: number, c: any) => s + (Number(c.duration_seconds) || 0), 0)
  const totalCallMins = Math.round((totalCallSeconds / 60) * 10) / 10
  const callStatusMap = countBy(calls, 'status')

  // Build crisp WhatsApp report
  const lines: string[] = [
    `📊 *Daily Business Report — ${orgName}*`,
    `📅 ${dateLabel}`,
    ``,
    `🎯 *Leads Today:* ${leads.length}`,
  ]

  if (leads.length > 0) {
    lines.push(`• Stages: ${formatBreakdown(leadsByType)}`)
    const hasTemp = Object.keys(leadsByTemp).some((k) => k !== 'other')
    if (hasTemp) lines.push(`• Temperature: ${formatBreakdown(leadsByTemp)}`)
    if (hotLeads.length > 0) {
      lines.push(`• Hot Leads:`)
      for (const hl of hotLeads) {
        const lName = hl.customer_name || hl.name || 'Lead'
        const interest = hl.course_interest || hl.machine_interest || ''
        lines.push(`  - ${lName} (${hl.phone_number})${interest ? ` — ${interest}` : ''}`)
      }
    }
  }

  lines.push(``)
  lines.push(`💬 *Chats & Messages Today:*`)
  lines.push(`• Active Conversations: ${convs.length} | Unread: ${unreadCount}`)
  lines.push(`• Messages: ${incomingMsgs} incoming / ${outgoingMsgs} outgoing`)
  if (convs.length > 0) {
    lines.push(`• Stages: ${formatBreakdown(countBy(convs, 'stage'))}`)
  }

  lines.push(``)
  lines.push(`🛒 *Orders & Revenue Today:*`)
  lines.push(`• Orders: ${orders.length} | Revenue: ₹${totalRevenue.toLocaleString('en-IN')}`)
  if (orders.length > 0) {
    lines.push(`• Status: ${formatBreakdown(orderStatusMap)}`)
  }
  if (topItems.length > 0) {
    lines.push(`• Top Ordered: ${topItems.map(([name, cnt]) => `${name} (${cnt})`).join(', ')}`)
  }

  if (aiDemandSummary) {
    lines.push(``)
    lines.push(`🔥 *Customer Demand & Chat Insights:*`)
    lines.push(aiDemandSummary)
  }

  lines.push(``)
  lines.push(`⏰ *Follow-ups:* ${followupsDue} due next 24h | ${overdueFollowups} overdue`)

  if (calls.length > 0) {
    lines.push(``)
    lines.push(`📞 *AI Voice Calls Today:* ${calls.length} (${totalCallMins} mins)`)
    lines.push(`• Status: ${formatBreakdown(callStatusMap)}`)
  }

  if (campaigns.length > 0) {
    lines.push(``)
    lines.push(`📣 *Campaigns Today:* ${campaigns.length}`)
    for (const c of campaigns.slice(0, 3)) {
      lines.push(`• ${c.name}: ${c.sent_count || 0} sent, ${c.read_count || 0} read`)
    }
  }

  lines.push(``)
  lines.push(`_Sent automatically by Vox AI Dashboard_`)

  let reportText = lines.join('\n')
  if (reportText.length > 3950) {
    reportText = reportText.slice(0, 3920) + '\n\n...(truncated)'
  }

  return {
    reportText,
    stats: {
      leadsCount: leads.length,
      activeConversations: convs.length,
      unreadCount,
      ordersCount: orders.length,
      totalRevenue,
      incomingMessages: incomingMsgs,
      outgoingMessages: outgoingMsgs,
      followupsDue,
      overdueFollowups,
      callsCount: calls.length,
      campaignsCount: campaigns.length,
    },
  }
}

export function normalizeWhatsAppPhone(raw: string): string {
  let clean = String(raw || '').replace(/\D/g, '')
  if (clean.length === 10 && /^[6789]/.test(clean)) {
    clean = '91' + clean
  }
  return clean
}

/**
 * Dispatches the report text to one or more comma-separated WhatsApp numbers via Meta Cloud API.
 */
export async function sendWhatsAppReport({
  orgId,
  phoneNumbers,
  reportText,
  templateName,
}: {
  orgId: string
  phoneNumbers: string
  reportText: string
  templateName?: string | null
}): Promise<{
  results: Array<{ phone: string; success: boolean; metaId?: string; error?: string }>
}> {
  const { data: settings, error: settingsErr } = await supabaseAdmin
    .from('organization_settings')
    .select('whatsapp_token, whatsapp_phone_id')
    .eq('org_id', orgId)
    .maybeSingle()

  if (settingsErr) throw settingsErr
  if (!settings?.whatsapp_token || !settings?.whatsapp_phone_id) {
    throw new Error('WhatsApp Cloud API credentials (whatsapp_token / whatsapp_phone_id) are not configured for this organization.')
  }

  const recipients = phoneNumbers
    .split(',')
    .map((p) => normalizeWhatsAppPhone(p))
    .filter((p) => p.length >= 10)

  if (recipients.length === 0) {
    throw new Error('No valid recipient WhatsApp phone number provided.')
  }

  const results: Array<{ phone: string; success: boolean; metaId?: string; error?: string }> = []

  for (const cleanPhone of recipients) {
    const payload: any = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: cleanPhone,
    }

    if (templateName && templateName.trim()) {
      // Meta template parameters cannot contain newlines/tabs or >1024 chars in a single var
      const compactSummary = reportText.replace(/[\r\n\t]+/g, ' | ').slice(0, 1000)
      payload.type = 'template'
      payload.template = {
        name: templateName.trim(),
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [{ type: 'text', text: compactSummary }],
          },
        ],
      }
    } else {
      payload.type = 'text'
      payload.text = { body: reportText }
    }

    try {
      const res = await fetch(
        `https://graph.facebook.com/v19.0/${settings.whatsapp_phone_id}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${settings.whatsapp_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      )

      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.messages?.[0]?.id) {
        results.push({ phone: cleanPhone, success: true, metaId: data.messages[0].id })
      } else {
        results.push({
          phone: cleanPhone,
          success: false,
          error: data?.error?.message || `Meta API error (${res.status})`,
        })
      }
    } catch (err: any) {
      results.push({
        phone: cleanPhone,
        success: false,
        error: err?.message || String(err),
      })
    }
  }

  return { results }
}
