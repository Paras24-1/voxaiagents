import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile, resolveVoiceOrgId } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

const GEMINI_API_KEY = process.env.GEMINI_API_KEY

const CANDIDATE_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-flash-latest',
]

// Helper to resolve ISO date boundaries
function getTodayStartISO(): string {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  return start.toISOString()
}

function normalizeDateBound(dateStr: string | undefined, endOfDay = false): string | undefined {
  if (!dateStr) return undefined
  // If already full ISO timestamp
  if (dateStr.includes('T')) return dateStr
  // YYYY-MM-DD
  return endOfDay ? `${dateStr}T23:59:59.999Z` : `${dateStr}T00:00:00.000Z`
}

// Gemini Function Declarations for open-ended dashboard querying
const TOOL_DECLARATIONS = [
  {
    name: 'get_dashboard_overview',
    description:
      'Get a high-level real-time snapshot of the organization today and overall: total conversations, stage breakdown, today new leads count, today orders count & revenue, pending follow-ups, and recent voice calls.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'query_leads',
    description:
      'Query CRM leads for this organization. Supports filtering by date range, stage/lead_type, temperature (hot/warm/cold), city, or keyword search across name, phone, intent, course_interest, machine_interest, and summary. Can also group_by a field to get counts.',
    parameters: {
      type: 'OBJECT',
      properties: {
        date_from: { type: 'STRING', description: 'Start date (YYYY-MM-DD or ISO string)' },
        date_to: { type: 'STRING', description: 'End date (YYYY-MM-DD or ISO string)' },
        lead_type: { type: 'STRING', description: 'Filter by lead_type / stage (e.g. interested, new, booking, confirmed, hot_customer)' },
        lead_temperature: { type: 'STRING', description: 'Filter by temperature (e.g. hot, warm, cold)' },
        city: { type: 'STRING', description: 'Filter by city (case-insensitive substring)' },
        search: { type: 'STRING', description: 'Search keyword across name, customer_name, phone_number, intent, course_interest, machine_interest, summary' },
        group_by: { type: 'STRING', description: 'Optional field to group and count by: lead_type, lead_temperature, city, lead_quality, course_interest, machine_interest' },
        limit: { type: 'INTEGER', description: 'Max rows to return (default 25, max 100)' },
      },
    },
  },
  {
    name: 'query_conversations',
    description:
      'Query WhatsApp/Instagram conversations for this organization. Supports filtering by stage, platform, ai_mode, unread_only, date range, search, or grouping by stage/platform.',
    parameters: {
      type: 'OBJECT',
      properties: {
        stage: { type: 'STRING', description: 'Conversation stage (e.g. new, interested, booking, confirmed, followup, cancelled)' },
        platform: { type: 'STRING', description: 'Platform (e.g. whatsapp, instagram)' },
        ai_mode: { type: 'BOOLEAN', description: 'Filter by AI auto-reply mode (true/false)' },
        unread_only: { type: 'BOOLEAN', description: 'Only return conversations with unread_count > 0' },
        date_from: { type: 'STRING', description: 'Start date (YYYY-MM-DD or ISO string) on updated_at' },
        date_to: { type: 'STRING', description: 'End date (YYYY-MM-DD or ISO string) on updated_at' },
        search: { type: 'STRING', description: 'Search name, phone_number, or last_message' },
        group_by: { type: 'STRING', description: 'Optional field to group by: stage, platform, ai_mode' },
        limit: { type: 'INTEGER', description: 'Max rows to return (default 25, max 100)' },
      },
    },
  },
  {
    name: 'query_orders',
    description:
      'Query orders for this organization. Returns matching orders, total revenue, status breakdown, and top/trending ordered items. Great for questions about sales, revenue, or trending/in-demand products.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'Order status (e.g. placed, confirmed, shipped, delivered, cancelled)' },
        date_from: { type: 'STRING', description: 'Start date (YYYY-MM-DD or ISO string)' },
        date_to: { type: 'STRING', description: 'End date (YYYY-MM-DD or ISO string)' },
        search: { type: 'STRING', description: 'Search in items, customer_name, customer_phone, or reference_number' },
        limit: { type: 'INTEGER', description: 'Max order rows to include in detail list (default 30, max 100)' },
      },
    },
  },
  {
    name: 'query_products',
    description:
      'List or search the organization product catalog (names, models, prices, descriptions).',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Search product name, model_name, or description' },
        limit: { type: 'INTEGER', description: 'Max products to return (default 50, max 100)' },
      },
    },
  },
  {
    name: 'search_messages',
    description:
      'Search or read recent customer/AI chat messages. Useful for understanding what customers are asking about, trending product inquiries in chats, objections, or complaints.',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Keyword to search inside message text (optional)' },
        direction: { type: 'STRING', description: 'incoming or outgoing' },
        platform: { type: 'STRING', description: 'whatsapp or instagram' },
        date_from: { type: 'STRING', description: 'Start date (YYYY-MM-DD or ISO string)' },
        date_to: { type: 'STRING', description: 'End date (YYYY-MM-DD or ISO string)' },
        limit: { type: 'INTEGER', description: 'Max messages to return (default 40, max 100)' },
      },
    },
  },
  {
    name: 'query_campaigns',
    description:
      'Query bulk WhatsApp marketing campaigns and their delivery/read stats.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'Campaign status filter (optional)' },
        limit: { type: 'INTEGER', description: 'Max campaigns to return (default 20, max 50)' },
      },
    },
  },
  {
    name: 'query_followups',
    description:
      'Query scheduled lead follow-ups (due today, overdue, or upcoming).',
    parameters: {
      type: 'OBJECT',
      properties: {
        filter: { type: 'STRING', description: 'today, overdue, upcoming, or all (default all)' },
        limit: { type: 'INTEGER', description: 'Max follow-ups to return (default 30, max 100)' },
      },
    },
  },
  {
    name: 'query_voice_calls',
    description:
      'Query AI voice call logs for this organization (status, duration, caller/callee, summaries/transcripts).',
    parameters: {
      type: 'OBJECT',
      properties: {
        date_from: { type: 'STRING', description: 'Start date (YYYY-MM-DD or ISO string)' },
        date_to: { type: 'STRING', description: 'End date (YYYY-MM-DD or ISO string)' },
        status: { type: 'STRING', description: 'Call status filter (optional)' },
        limit: { type: 'INTEGER', description: 'Max call logs to return (default 30, max 100)' },
      },
    },
  },
]

function groupByCount(rows: any[], field: string): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const row of rows) {
    const raw = row?.[field]
    const key = raw === null || raw === undefined || raw === '' ? '(unspecified)' : String(raw)
    counts[key] = (counts[key] || 0) + 1
  }
  return Object.fromEntries(
    Object.entries(counts).sort((a, b) => b[1] - a[1])
  )
}

async function executeTool(
  name: string,
  args: Record<string, any>,
  orgId: string
): Promise<any> {
  const todayStart = getTodayStartISO()

  switch (name) {
    case 'get_dashboard_overview': {
      const voiceOrgId = await resolveVoiceOrgId(orgId)
      const [analyticsRes, todayLeadsRes, todayOrdersRes, followupsRes, todayCallsRes] =
        await Promise.all([
          supabaseAdmin.rpc('get_org_analytics', { p_org_id: orgId }),
          supabaseAdmin
            .from('leads')
            .select('id, lead_type, lead_temperature', { count: 'exact' })
            .eq('org_id', orgId)
            .or('is_deleted.is.null,is_deleted.eq.false')
            .gte('created_at', todayStart),
          supabaseAdmin
            .from('orders')
            .select('id, total_amount, status, items')
            .eq('org_id', orgId)
            .gte('created_at', todayStart),
          supabaseAdmin
            .from('leads')
            .select('id', { count: 'exact', head: true })
            .eq('org_id', orgId)
            .or('is_deleted.is.null,is_deleted.eq.false')
            .gte('followup_date', todayStart)
            .lte('followup_date', new Date(Date.now() + 86400000).toISOString()),
          supabaseAdmin
            .from('call_logs')
            .select('id, status, duration_seconds', { count: 'exact' })
            .eq('organization_id', voiceOrgId)
            .gte('created_at', todayStart),
        ])

      const todayOrders = todayOrdersRes.data || []
      const todayRevenue = todayOrders.reduce(
        (sum: number, o: any) => sum + (Number(o.total_amount) || 0),
        0
      )

      return {
        today_start_utc: todayStart,
        analytics: analyticsRes.data || null,
        today_new_leads_count: todayLeadsRes.count ?? (todayLeadsRes.data?.length || 0),
        today_leads_by_type: groupByCount(todayLeadsRes.data || [], 'lead_type'),
        today_orders_count: todayOrders.length,
        today_revenue: todayRevenue,
        followups_due_next_24h: followupsRes.count || 0,
        today_voice_calls_count: todayCallsRes.count ?? (todayCallsRes.data?.length || 0),
      }
    }

    case 'query_leads': {
      const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100)
      let query = supabaseAdmin
        .from('leads')
        .select(
          'id, customer_name, name, phone_number, lead_type, intent, city, location, course_interest, machine_interest, lead_quality, lead_temperature, lead_score, summary, followup_date, created_at',
          { count: 'exact' }
        )
        .eq('org_id', orgId)
        .or('is_deleted.is.null,is_deleted.eq.false')

      const df = normalizeDateBound(args.date_from, false)
      const dt = normalizeDateBound(args.date_to, true)
      if (df) query = query.gte('created_at', df)
      if (dt) query = query.lte('created_at', dt)
      if (args.lead_type) query = query.ilike('lead_type', `%${args.lead_type}%`)
      if (args.lead_temperature) query = query.ilike('lead_temperature', `%${args.lead_temperature}%`)
      if (args.city) query = query.ilike('city', `%${args.city}%`)
      if (args.search) {
        const s = String(args.search).replace(/[%(),]/g, '')
        query = query.or(
          `name.ilike.%${s}%,customer_name.ilike.%${s}%,phone_number.ilike.%${s}%,intent.ilike.%${s}%,course_interest.ilike.%${s}%,machine_interest.ilike.%${s}%,summary.ilike.%${s}%`
        )
      }

      const fetchLimit = args.group_by ? 500 : limit
      const { data, count, error } = await query
        .order('created_at', { ascending: false })
        .limit(fetchLimit)

      if (error) return { error: error.message }

      const rows = data || []
      const result: any = {
        total_matching_count: count ?? rows.length,
        returned_rows: rows.slice(0, limit),
      }
      if (args.group_by) {
        result.grouped_counts = groupByCount(rows, String(args.group_by))
      }
      return result
    }

    case 'query_conversations': {
      const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100)
      let query = supabaseAdmin
        .from('conversations')
        .select(
          'id, name, phone_number, stage, platform, ai_mode, unread_count, last_message, assigned_to, created_at, updated_at',
          { count: 'exact' }
        )
        .eq('org_id', orgId)

      const df = normalizeDateBound(args.date_from, false)
      const dt = normalizeDateBound(args.date_to, true)
      if (df) query = query.gte('updated_at', df)
      if (dt) query = query.lte('updated_at', dt)
      if (args.stage) query = query.ilike('stage', `%${args.stage}%`)
      if (args.platform) query = query.ilike('platform', `%${args.platform}%`)
      if (typeof args.ai_mode === 'boolean') query = query.eq('ai_mode', args.ai_mode)
      if (args.unread_only) query = query.gt('unread_count', 0)
      if (args.search) {
        const s = String(args.search).replace(/[%(),]/g, '')
        query = query.or(
          `name.ilike.%${s}%,phone_number.ilike.%${s}%,last_message.ilike.%${s}%`
        )
      }

      const fetchLimit = args.group_by ? 500 : limit
      const { data, count, error } = await query
        .order('updated_at', { ascending: false })
        .limit(fetchLimit)

      if (error) return { error: error.message }

      const rows = data || []
      const result: any = {
        total_matching_count: count ?? rows.length,
        returned_rows: rows.slice(0, limit),
      }
      if (args.group_by) {
        result.grouped_counts = groupByCount(rows, String(args.group_by))
      }
      return result
    }

    case 'query_orders': {
      const limit = Math.min(Math.max(Number(args.limit) || 30, 1), 100)
      let query = supabaseAdmin
        .from('orders')
        .select(
          'id, reference_number, customer_name, customer_phone, items, total_amount, status, created_at',
          { count: 'exact' }
        )
        .eq('org_id', orgId)

      const df = normalizeDateBound(args.date_from, false)
      const dt = normalizeDateBound(args.date_to, true)
      if (df) query = query.gte('created_at', df)
      if (dt) query = query.lte('created_at', dt)
      if (args.status) query = query.ilike('status', `%${args.status}%`)
      if (args.search) {
        const s = String(args.search).replace(/[%(),]/g, '')
        query = query.or(
          `items.ilike.%${s}%,customer_name.ilike.%${s}%,customer_phone.ilike.%${s}%,reference_number.ilike.%${s}%`
        )
      }

      const { data, count, error } = await query
        .order('created_at', { ascending: false })
        .limit(300)

      if (error) return { error: error.message }

      const rows = data || []
      const totalRevenue = rows.reduce((s: number, r: any) => s + (Number(r.total_amount) || 0), 0)
      const statusBreakdown = groupByCount(rows, 'status')

      // Aggregate item mentions for trending product insights
      const itemCounts: Record<string, number> = {}
      for (const r of rows) {
        const rawItems = String(r.items || '').trim()
        if (!rawItems) continue
        // Items may be comma-separated or JSON array
        let parsedList: string[] = []
        if (rawItems.startsWith('[')) {
          try {
            const arr = JSON.parse(rawItems)
            if (Array.isArray(arr)) {
              parsedList = arr.map((x: any) => (typeof x === 'string' ? x : x?.name || x?.title || JSON.stringify(x)))
            }
          } catch {
            parsedList = [rawItems]
          }
        } else {
          parsedList = rawItems.split(',').map((s) => s.trim()).filter(Boolean)
        }
        for (const item of parsedList) {
          itemCounts[item] = (itemCounts[item] || 0) + 1
        }
      }
      const topItems = Object.entries(itemCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([item, orders_count]) => ({ item, orders_count }))

      return {
        total_matching_count: count ?? rows.length,
        total_revenue: totalRevenue,
        status_breakdown: statusBreakdown,
        top_ordered_items: topItems,
        recent_orders: rows.slice(0, limit),
      }
    }

    case 'query_products': {
      const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 100)
      let query = supabaseAdmin
        .from('products')
        .select('id, name, model_name, price, description, created_at', { count: 'exact' })
        .eq('org_id', orgId)

      if (args.search) {
        const s = String(args.search).replace(/[%(),]/g, '')
        query = query.or(`name.ilike.%${s}%,model_name.ilike.%${s}%,description.ilike.%${s}%`)
      }

      const { data, count, error } = await query.order('created_at', { ascending: false }).limit(limit)
      if (error) return { error: error.message }
      return { total_count: count ?? (data?.length || 0), products: data || [] }
    }

    case 'search_messages': {
      const limit = Math.min(Math.max(Number(args.limit) || 40, 1), 100)
      let query = supabaseAdmin
        .from('messages')
        .select('id, phone_number, message, direction, platform, timestamp, created_at', { count: 'exact' })
        .eq('org_id', orgId)

      const df = normalizeDateBound(args.date_from, false)
      const dt = normalizeDateBound(args.date_to, true)
      if (df) query = query.gte('created_at', df)
      if (dt) query = query.lte('created_at', dt)
      if (args.direction) query = query.eq('direction', args.direction)
      if (args.platform) query = query.ilike('platform', `%${args.platform}%`)
      if (args.search) {
        const s = String(args.search).replace(/[%(),]/g, '')
        query = query.ilike('message', `%${s}%`)
      }

      const { data, count, error } = await query
        .order('created_at', { ascending: false })
        .limit(limit)

      if (error) return { error: error.message }
      return {
        total_matching_count: count ?? (data?.length || 0),
        messages: data || [],
      }
    }

    case 'query_campaigns': {
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50)
      let query = supabaseAdmin
        .from('campaigns')
        .select('id, name, status, total_recipients, sent_count, delivered_count, read_count, failed_count, created_at', { count: 'exact' })
        .eq('org_id', orgId)

      if (args.status) query = query.ilike('status', `%${args.status}%`)

      const { data, count, error } = await query.order('created_at', { ascending: false }).limit(limit)
      if (error) return { error: error.message }
      return { total_count: count ?? (data?.length || 0), campaigns: data || [] }
    }

    case 'query_followups': {
      const limit = Math.min(Math.max(Number(args.limit) || 30, 1), 100)
      const nowIso = new Date().toISOString()
      const endOfToday = new Date()
      endOfToday.setHours(23, 59, 59, 999)
      const endOfTodayIso = endOfToday.toISOString()

      let query = supabaseAdmin
        .from('leads')
        .select('id, name, customer_name, phone_number, lead_type, followup_date, followup_notes', { count: 'exact' })
        .eq('org_id', orgId)
        .or('is_deleted.is.null,is_deleted.eq.false')
        .not('followup_date', 'is', null)

      if (args.filter === 'today') {
        query = query.gte('followup_date', todayStart).lte('followup_date', endOfTodayIso)
      } else if (args.filter === 'overdue') {
        query = query.lt('followup_date', nowIso)
      } else if (args.filter === 'upcoming') {
        query = query.gte('followup_date', nowIso)
      }

      const { data, count, error } = await query.order('followup_date', { ascending: true }).limit(limit)
      if (error) return { error: error.message }
      return { total_matching_count: count ?? (data?.length || 0), followups: data || [] }
    }

    case 'query_voice_calls': {
      const limit = Math.min(Math.max(Number(args.limit) || 30, 1), 100)
      const voiceOrgId = await resolveVoiceOrgId(orgId)
      let query = supabaseAdmin
        .from('call_logs')
        .select('id, phone_number, direction, status, duration_seconds, summary, created_at, agents(name)', { count: 'exact' })
        .eq('organization_id', voiceOrgId)

      const df = normalizeDateBound(args.date_from, false)
      const dt = normalizeDateBound(args.date_to, true)
      if (df) query = query.gte('created_at', df)
      if (dt) query = query.lte('created_at', dt)
      if (args.status) query = query.ilike('status', `%${args.status}%`)

      const { data, count, error } = await query.order('created_at', { ascending: false }).limit(limit)
      if (error) return { error: error.message }
      return { total_matching_count: count ?? (data?.length || 0), calls: data || [] }
    }

    default:
      return { error: `Unknown tool: ${name}` }
  }
}

async function callGemini(contents: any[], systemInstruction: string) {
  let lastError: any = null

  for (const model of CANDIDATE_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
            tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
            generationConfig: {
              temperature: 0.2,
            },
          }),
        }
      )

      if (!res.ok) {
        lastError = await res.json().catch(() => ({ status: res.status }))
        continue
      }

      const data = await res.json()
      if (data?.candidates?.[0]) {
        return data.candidates[0]
      }
    } catch (err) {
      lastError = err
    }
  }

  throw new Error(
    typeof lastError === 'object' ? JSON.stringify(lastError) : String(lastError || 'Gemini API failed')
  )
}

export async function POST(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile || !profile.orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!GEMINI_API_KEY) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY is not configured on the server.' },
        { status: 500 }
      )
    }

    const { message, history } = await req.json()
    if (!message || typeof message !== 'string') {
      return NextResponse.json({ error: 'Message is required' }, { status: 400 })
    }

    // Fetch org name for context
    const { data: orgData } = await supabaseAdmin
      .from('organizations')
      .select('name')
      .eq('id', profile.orgId)
      .maybeSingle()

    const now = new Date()
    const todayIso = now.toISOString().split('T')[0]

    const systemInstruction = `You are the AI Business Analyst & Dashboard Copilot for "${orgData?.name || 'this workspace'}".
You help the logged-in user (${profile.email}, role: ${profile.role}) answer ANY question about their business data: leads, conversations, trending/in-demand products, orders, revenue, WhatsApp messages, campaigns, follow-ups, and AI voice calls.

Current UTC Date: ${todayIso}
Current Timestamp: ${now.toISOString()}

Rules:
1. ALWAYS use the provided tools to fetch real, live data before answering data questions. Never guess or fabricate numbers.
2. When asked about "today", pass date_from="${todayIso}" (or call get_dashboard_overview).
3. When asked about "trending" or "in demand" products/services, check BOTH query_orders (top_ordered_items) AND query_leads (group_by="course_interest" or "machine_interest") AND search_messages (recent incoming messages) so you give a complete picture of both orders and customer inquiries!
4. Keep answers clear, concise, and actionable—use bullet points or short summary lines for metrics.
5. If the user asks in Hindi or Hinglish, reply naturally in the same language.
6. If a tool returns 0 rows or empty data, state that honestly and suggest what to check next.`

    const contents: any[] = []
    if (Array.isArray(history)) {
      for (const item of history.slice(-10)) {
        if ((item.role === 'user' || item.role === 'assistant') && item.content) {
          contents.push({
            role: item.role === 'user' ? 'user' : 'model',
            parts: [{ text: String(item.content) }],
          })
        }
      }
    }

    contents.push({
      role: 'user',
      parts: [{ text: message }],
    })

    const toolsUsed: string[] = []
    let finalReply = ''

    // Multi-step tool-calling loop (max 5 rounds)
    for (let round = 0; round < 5; round++) {
      const candidate = await callGemini(contents, systemInstruction)
      const parts = candidate?.content?.parts || []

      const functionCalls = parts.filter((p: any) => p.functionCall)
      if (functionCalls.length > 0) {
        // Append model's tool call message
        contents.push({
          role: 'model',
          parts,
        })

        // Execute all requested tools in parallel
        const functionResponses = await Promise.all(
          functionCalls.map(async (fc: any) => {
            const fnName = fc.functionCall.name
            const fnArgs = fc.functionCall.args || {}
            if (!toolsUsed.includes(fnName)) toolsUsed.push(fnName)
            const result = await executeTool(fnName, fnArgs, profile.orgId)
            return {
              functionResponse: {
                name: fnName,
                response: { result },
              },
            }
          })
        )

        contents.push({
          role: 'user',
          parts: functionResponses,
        })
        continue
      }

      const textPart = parts.find((p: any) => p.text)
      if (textPart?.text) {
        finalReply = textPart.text
        break
      }
    }

    if (!finalReply) {
      finalReply = 'I queried your dashboard data but could not generate a summary. Please try rephrasing your question.'
    }

    return NextResponse.json({
      reply: finalReply,
      toolsUsed,
      timestamp: new Date().toISOString(),
    })
  } catch (err: any) {
    console.error('[API/Dashboard-AI] Error:', err)
    return NextResponse.json(
      { error: err?.message || 'Failed to process AI request' },
      { status: 500 }
    )
  }
}
