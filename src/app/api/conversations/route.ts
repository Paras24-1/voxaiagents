import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import { fetchUnifiedOsmoContacts, cleanPhone } from '@/lib/osmoPhonebooks'
import { formatLeadSerialNumber } from '@/lib/leadUtils'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

export async function GET(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { userId, orgId, role, showAllLeads } = profile
    const isStaffEmployee = role !== 'owner' && role !== 'admin' && !showAllLeads

    const { searchParams } = new URL(req.url)
    const search       = searchParams.get('search')        || ''
    const stage        = searchParams.get('stage')         || ''
    const unread       = searchParams.get('unread')        === 'true'
    const assignedTo   = searchParams.get('assigned_to')   || ''
    const assignFilter = searchParams.get('assign_filter') || ''
    const categoryFilter = (searchParams.get('category')  || searchParams.get('osmo_category') || '').toLowerCase().trim()
    const onlyDeleted    = searchParams.get('deleted') === 'true'

    const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10), 1000)
    const offset = parseInt(searchParams.get('offset') || '0', 10)

    let query: any

    if (categoryFilter === 'unfiltered') {
      query = supabaseAdmin
        .from('conversations')
        .select('*, leads!inner(*)', { count: 'exact' })
        .or('osmo_category.eq.unfiltered,osmo_category.is.null', { foreignTable: 'leads' })
    } else if (categoryFilter === 'dead_lead' || categoryFilter === 'dead lead') {
      query = supabaseAdmin
        .from('conversations')
        .select('*, leads!inner(*)', { count: 'exact' })
        .or('osmo_category.eq.dead_lead,osmo_category.eq.dead lead', { foreignTable: 'leads' })
    } else if (categoryFilter && categoryFilter !== 'all') {
      query = supabaseAdmin
        .from('conversations')
        .select('*, leads!inner(*)', { count: 'exact' })
        .eq('leads.osmo_category', categoryFilter)
    } else {
      query = supabaseAdmin
        .from('conversations')
        .select('*, leads(*)', { count: 'exact' })
    }

    if (onlyDeleted) {
      query = query
        .eq('org_id', orgId)
        .like('platform', 'deleted:%')
    } else {
      query = query
        .eq('org_id', orgId)
        .or('platform.is.null,platform.not.like.deleted:%')
        .or('platform.is.null,platform.neq.crm_import,last_message.not.is.null')
    }

    if (isStaffEmployee) {
      query = query.eq('assigned_to', userId)
    } else {
      if (assignedTo) {
        query = query.eq('assigned_to', assignedTo)
      } else if (assignFilter === 'unassigned') {
        query = query.is('assigned_to', null)
      } else if (assignFilter === 'assigned') {
        query = query.not('assigned_to', 'is', null)
      } else if (assignFilter && assignFilter !== 'all') {
        query = query.eq('assigned_to', assignFilter)
      }
    }

    if (stage) {
      query = query.eq('stage', stage)
    }

    if (unread) {
      query = query.gt('unread_count', 0)
    }

    if (search && search.trim()) {
      const cleanSrch = search.trim()
      const safeSrch = cleanSrch.replace(/[,()"]/g, ' ').trim()
      const digitsOnly = cleanSrch.replace(/\D/g, '')

      let orConditions = [
        `name.ilike."%${safeSrch}%"`,
        `phone_number.ilike."%${safeSrch}%"`,
        `last_message.ilike."%${safeSrch}%"`
      ]
      if (digitsOnly.length >= 3) {
        orConditions.push(`phone_number.ilike."%${digitsOnly}%"`)
      }

      // Also search matching leads in leads table by name or phone
      try {
        let leadQuery = supabaseAdmin
          .from('leads')
          .select('phone_number')
          .eq('org_id', orgId)
          .limit(100)

        if (digitsOnly.length >= 3) {
          leadQuery = leadQuery.or(`name.ilike."%${safeSrch}%",phone_number.ilike."%${safeSrch}%",phone_number.ilike."%${digitsOnly}%"`)
        } else {
          leadQuery = leadQuery.or(`name.ilike."%${safeSrch}%",phone_number.ilike."%${safeSrch}%"`)
        }

        const { data: leadMatches } = await leadQuery
        if (leadMatches && leadMatches.length > 0) {
          const seenPhones = new Set<string>()
          leadMatches.forEach(l => {
            if (l.phone_number && !seenPhones.has(l.phone_number)) {
              seenPhones.add(l.phone_number)
              const safePhone = l.phone_number.replace(/"/g, '')
              orConditions.push(`phone_number.eq."${safePhone}"`)
            }
          })
        }
      } catch (e) {
        console.error('[GET /api/conversations] Lead search error:', e)
      }

      query = query.or(orConditions.join(','))
    }

    query = query
      .order('updated_at', { ascending: false })
      .range(offset, offset + limit - 1)

    const { data: convs, count, error } = await query

    if (error) {
      console.error('[GET /api/conversations] Error:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    const allConvs: any[] = (convs as any[]) || []

    let enrichedData = allConvs.map((conv: any) => {
      const { leads: rawLeads, ...rest } = conv
      const leadObj = Array.isArray(rawLeads) ? rawLeads[0] : rawLeads
      return {
        ...rest,
        lead: leadObj || null
      }
    })

    // Deduplicate conversations that share the same normalized phone (e.g. legacy +91... vs 91...)
    {
      const seenKeys = new Set<string>()
      enrichedData = enrichedData.filter((conv: any) => {
        if (conv.platform === 'instagram' || !conv.phone_number) return true
        const key = cleanPhone(conv.phone_number) || conv.phone_number.replace(/\D/g, '')
        if (!key) return true
        if (seenKeys.has(key)) return false
        seenKeys.add(key)
        return true
      })
    }

    // Fallback: for conversations missing a joined lead, check if a lead exists by phone number (in chunks of 50 to prevent URI length limits)
    try {
      const unlinkedConvs = enrichedData.filter((c: any) => !c.lead && c.phone_number)
      if (unlinkedConvs.length > 0) {
        const phoneNumbers = Array.from(new Set(unlinkedConvs.map((c: any) => c.phone_number)))
        const CHUNK_SIZE = 100
        const chunks: string[][] = []
        for (let i = 0; i < phoneNumbers.length; i += CHUNK_SIZE) {
          chunks.push(phoneNumbers.slice(i, i + CHUNK_SIZE))
        }

        const chunkResults = await Promise.all(
          chunks.map(chunk =>
            supabaseAdmin
              .from('leads')
              .select('*')
              .eq('org_id', orgId)
              .in('phone_number', chunk)
          )
        )
        const fallbackLeads = chunkResults.flatMap(r => r.data || [])

        if (fallbackLeads.length > 0) {
          const leadByPhone = new Map<string, any>()
          fallbackLeads.forEach((l: any) => {
            const p = (l.phone_number || '').replace(/\D/g, '').slice(-10)
            if (p && !leadByPhone.has(p)) leadByPhone.set(p, l)
          })

          enrichedData.forEach((c: any) => {
            if (!c.lead && c.phone_number) {
              const p = c.phone_number.replace(/\D/g, '').slice(-10)
              if (leadByPhone.has(p)) {
                c.lead = leadByPhone.get(p)
              }
            }
          })
        }
      }
    } catch (e) {
      console.error('[GET /api/conversations] Fallback lead lookup error:', e)
    }

    // Attach serial numbers to linked leads
    enrichedData.forEach((c: any) => {
      const leadObj = c.lead || (Array.isArray(c.leads) ? c.leads[0] : c.leads)
      if (leadObj) {
        const serialNo = formatLeadSerialNumber(leadObj)
        leadObj.serial_number = serialNo
        leadObj.serial_no = serialNo
        c.serial_number = serialNo
        c.serial_no = serialNo
      }
    })

    // Filter by category if requested
    if (categoryFilter && categoryFilter !== 'all') {
      enrichedData = enrichedData.filter((c: any) => {
        const leadObj = c.lead || (Array.isArray(c.leads) ? c.leads[0] : c.leads) || {}
        const meta = typeof leadObj?.metadata === 'object' ? leadObj.metadata : (typeof c.metadata === 'object' ? c.metadata : {})
        const cat = String(
          leadObj?.osmo_category || 
          leadObj?.category || 
          leadObj?.lead_type || 
          meta?.osmo_category || 
          meta?.category || 
          meta?.lead_type || 
          c.osmo_category || 
          c.category || 
          c.lead_type || 
          'unfiltered'
        ).toLowerCase().trim()
        if (categoryFilter === 'dead_lead' || categoryFilter === 'dead lead') {
          return cat === 'dead_lead' || cat === 'dead lead'
        }
        return cat === categoryFilter
      })
    }

    // Apply search filter if present
    if (search) {
      const srch = search.toLowerCase().trim()
      const cleanSrch = srch.startsWith('#') ? srch.slice(1).trim() : srch
      enrichedData = enrichedData.filter((conv: any) => {
        const leadObj = conv.lead || (Array.isArray(conv.leads) ? conv.leads[0] : conv.leads) || {}
        const serial = String(conv.serial_number || leadObj.serial_number || formatLeadSerialNumber(leadObj.id ? leadObj : null) || '').toLowerCase()
        const p = (conv.phone_number || '').toLowerCase()
        const n = (conv.name || conv.lead?.name || '').toLowerCase()
        const msg = (conv.last_message || '').toLowerCase()
        return (
          p.includes(srch) ||
          n.includes(srch) ||
          msg.includes(srch) ||
          (serial && (serial.includes(cleanSrch) || `#${serial}`.includes(srch)))
        )
      })
    }

    return NextResponse.json(enrichedData, {
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
        'X-Total-Count': String(count ?? enrichedData.length)
      }
    })
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}