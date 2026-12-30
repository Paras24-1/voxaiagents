import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import { 
  CANONICAL_CROP_LIST, 
  getCropDbFilterClauses, 
  isCropMatch, 
  normalizeCrop, 
  PRIMARY_CROP_KEYS, 
  extractLeadCrop 
} from '@/lib/cropUtils'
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

    const searchParams = new URL(req.url).searchParams
    const stage = searchParams.get('stage') || ''
    const quality = searchParams.get('quality') || ''
    const search = searchParams.get('search') || ''
    const startDate = searchParams.get('start_date') || ''
    const endDate = searchParams.get('end_date') || ''
    const leadType = searchParams.get('lead_type') || ''
    const geographicState = searchParams.get('state') || ''
    const assignedToday = searchParams.get('assigned_today') === 'true'
    const customField = searchParams.get('custom_field') || ''
    const customValue = searchParams.get('custom_value') || ''
    const distinctField = searchParams.get('distinct_field') || ''
    const isDeleted = searchParams.get('deleted') === 'true'

    // Return distinct values for a custom metadata key across recent leads
    if (distinctField) {
      const cleanField = distinctField.trim().toLowerCase().replace(/[^a-zA-Z0-9_-]/g, '')
      if (cleanField) {
        // For agricultural crops, return canonical taxonomy values immediately
        if (cleanField.includes('crop')) {
          return NextResponse.json({ values: CANONICAL_CROP_LIST })
        }

        try {
          const { data } = await supabaseAdmin
            .from('leads')
            .select('*')
            .eq('org_id', orgId)
            .order('created_at', { ascending: false })
            .limit(1000)

          const valSet = new Set<string>()
          const targetNorm = cleanField.replace(/[^a-z0-9]/g, '')

          data?.forEach((r: any) => {
            // Check top-level column on lead first (e.g. state, city, source, etc.)
            if (r[cleanField] !== null && r[cleanField] !== undefined) {
              const str = String(r[cleanField]).trim()
              if (str && str.length < 60 && str !== 'null' && str !== 'undefined') {
                valSet.add(str)
              }
            }

            let m = r.metadata
            if (typeof m === 'string') {
              try { m = JSON.parse(m) } catch {}
            }
            if (m && typeof m === 'object') {
              for (const [k, v] of Object.entries(m)) {
                const normK = k.toLowerCase().replace(/[^a-z0-9]/g, '')
                if (normK === targetNorm || normK.includes(targetNorm) || targetNorm.includes(normK)) {
                  if (v !== null && v !== undefined) {
                    const str = String(v).trim()
                    if (str && str.length < 60 && str !== 'null' && str !== 'undefined') {
                      valSet.add(str)
                    }
                  }
                }
              }
            }
          })
          return NextResponse.json({ values: Array.from(valSet).sort((a, b) => a.localeCompare(b)) })
        } catch {
          return NextResponse.json({ values: [] })
        }
      }
    }

    // Pagination — DB-side, strictly 50 items per page
    const page = parseInt(searchParams.get('page') || '1', 10)
    const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10), 100)
    const from = (page - 1) * limit
    // Fetch one extra to determine hasMore without an extra count query
    const fetchLimit = limit + 1

    // ----------------------------------------------------------------
    // Safely query leads using '*' so missing schema columns never crash.
    // Join conversations. For staff employees, use !inner join to filter
    // directly by conversations.assigned_to without overflowing URL length.
    // ----------------------------------------------------------------
    const convJoin = isStaffEmployee
      ? 'conversations!inner(id, stage, name, assigned_to, notes, updated_at)'
      : 'conversations(id, stage, name, assigned_to, notes, updated_at)'

    let query = supabaseAdmin
      .from('leads')
      .select(`*, ${convJoin}`)
      .eq('org_id', orgId)
      .order('created_at', { ascending: false })
      .range(from, from + fetchLimit - 1)

    // Filter by deletion state using indexed is_deleted column
    if (isDeleted) {
      query = query.eq('is_deleted', true) as any
    } else {
      query = query.or('is_deleted.is.null,is_deleted.eq.false') as any
    }

    // Staff employees only see leads belonging to their assigned conversations
    if (isStaffEmployee) {
      query = query.eq('conversations.assigned_to', userId) as any
    }

    // Push lead_type / osmo_category filter to DB
    if (leadType && leadType !== 'all') {
      if (leadType === 'unfiltered') {
        query = query.or('osmo_category.eq.unfiltered,osmo_category.is.null') as any
      } else if (leadType === 'dead_lead' || leadType === 'dead lead') {
        query = query.or('osmo_category.eq.dead_lead,osmo_category.eq.dead lead') as any
      } else {
        query = query.eq('osmo_category', leadType) as any
      }
    }

    // Push date range filters to DB
    if (startDate) query = query.gte('created_at', startDate) as any
    if (endDate) query = query.lte('created_at', `${endDate}T23:59:59.999Z`) as any

    // If assignedToday filter is active, filter by created_at of today
    if (assignedToday) {
      const startOfTodayIso = new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
      query = query.gte('created_at', startOfTodayIso) as any
    }

    // Push text search to DB (name, phone_number, customer_name, and metadata fields)
    if (search) {
      // Sanitize input to prevent PostgREST syntax errors from special characters
      const s = search.replace(/[,()"]/g, ' ').trim()
      const sClean = s.replace(/^#/, '').trim()
      if (s) {
        const searchClauses = [
          `name.ilike.%${s}%`,
          `phone_number.ilike.%${s}%`,
          `customer_name.ilike.%${s}%`,
          `metadata->>serial_number.ilike.%${sClean}%`,
          `metadata->>serial_no.ilike.%${sClean}%`,
          `metadata->>crop.ilike.%${s}%`,
          `metadata->>Crop.ilike.%${s}%`,
          `metadata->>crop_choice.ilike.%${s}%`,
          `metadata->>Crop_Choice.ilike.%${s}%`,
          `metadata->>Crop_Requirement.ilike.%${s}%`,
          `metadata->>crop_requirement.ilike.%${s}%`,
          `metadata->>crops.ilike.%${s}%`,
          `metadata->>Crops.ilike.%${s}%`,
          `metadata->>crop_name.ilike.%${s}%`,
          `metadata->>Crop_Name.ilike.%${s}%`,
          `metadata->>farm_crop.ilike.%${s}%`,
          `metadata->>city.ilike.%${s}%`,
          `metadata->>City.ilike.%${s}%`,
          `metadata->>district.ilike.%${s}%`,
          `metadata->>District.ilike.%${s}%`,
          `metadata->>tehsil.ilike.%${s}%`,
          `metadata->>Tehsil.ilike.%${s}%`,
          `metadata->>state.ilike.%${s}%`,
          `metadata->>State.ilike.%${s}%`,
          `metadata->>business_name.ilike.%${s}%`,
          `metadata->>notes.ilike.%${s}%`,
          `metadata->>lead_type.ilike.%${s}%`,
          `metadata->>source.ilike.%${s}%`
        ]

        try {
          query = query.or(searchClauses.join(',')) as any
        } catch (e) {
          console.warn('[leads-list search query error]:', e)
        }
      }
    }

    // Custom tenant metadata filter (e.g. crop, city, district, budget, etc.)
    if (customField && customValue) {
      const isCropField = /crop/i.test(customField)
      const valTrim = customValue.trim()

      if (isCropField) {
        const orClauses = getCropDbFilterClauses(valTrim)
        if (orClauses.length > 0) {
          try {
            query = query.or(orClauses.join(',')) as any
          } catch (e) {
            console.warn('[leads-list] crop or query fallback', e)
          }
        }
      } else {
        const cleanField = customField.trim().replace(/[^a-zA-Z0-9_-]/g, '')
        if (cleanField) {
          const lower = cleanField.toLowerCase()
          const capitalized = cleanField.charAt(0).toUpperCase() + cleanField.slice(1)
          const upper = cleanField.toUpperCase()
          const withSpace = cleanField.replace(/_/g, ' ')
          const withUnderscore = cleanField.replace(/\s+/g, '_')
          const keys = Array.from(new Set([cleanField, lower, capitalized, upper, withSpace, withUnderscore]))
          const orClauses = keys.map(k => `metadata->>${k}.ilike.%${valTrim}%`)
          
          // Also check direct column on leads table if applicable (e.g. state)
          if (cleanField === 'state') {
            orClauses.push(`state.ilike.%${valTrim}%`)
          }

          try {
            query = query.or(orClauses.join(',')) as any
          } catch {
            query = query.filter(`metadata->>${cleanField}`, 'ilike', `%${valTrim}%`) as any
          }
        }
      }
    }

    const { data, error } = await query
    if (error) {
      console.error('[leads-list query error]:', error)
      throw error
    }

    let rows = data || []

    // Universal Fallback: If DB query with PostgREST metadata->> returned 0 rows for customField,
    // fallback to broader query to fetch tenant leads and match case-insensitively in memory.
    if (customField && customValue && rows.length === 0) {
      try {
        let fallbackQuery = supabaseAdmin
          .from('leads')
          .select(`*, ${convJoin}`)
          .eq('org_id', orgId)
          .order('created_at', { ascending: false })

        if (stage) fallbackQuery = fallbackQuery.eq('stage', stage)
        if (startDate) fallbackQuery = fallbackQuery.gte('created_at', startDate)
        if (endDate) fallbackQuery = fallbackQuery.lte('created_at', `${endDate}T23:59:59.999Z`)
        if (isStaffEmployee) fallbackQuery = fallbackQuery.eq('conversations.assigned_to', userId)
        if (isDeleted) {
          fallbackQuery = fallbackQuery.eq('is_deleted', true)
        } else {
          fallbackQuery = fallbackQuery.or('is_deleted.is.null,is_deleted.eq.false')
        }

        const { data: fallbackData } = await fallbackQuery.limit(1000)
        if (fallbackData && fallbackData.length > 0) {
          const valLower = customValue.trim().toLowerCase()
          const fieldNorm = customField.trim().toLowerCase().replace(/[^a-z0-9]/g, '')

          const matchedFallback = fallbackData.filter((l: any) => {
            let m = l.metadata
            if (typeof m === 'string') {
              try { m = JSON.parse(m) } catch {}
            }
            if (/crop/i.test(customField)) {
              return isCropMatch(m, customValue) || isCropMatch(l, customValue)
            }
            // Check top-level column on lead first
            if (l[customField] && String(l[customField]).toLowerCase().includes(valLower)) return true
            if (m && typeof m === 'object') {
              for (const [k, v] of Object.entries(m)) {
                const kNorm = k.toLowerCase().replace(/[^a-z0-9]/g, '')
                if (kNorm === fieldNorm || kNorm.includes(fieldNorm) || fieldNorm.includes(kNorm)) {
                  if (v !== null && v !== undefined && String(v).toLowerCase().includes(valLower)) {
                    return true
                  }
                }
              }
            }
            return false
          })
          if (matchedFallback.length > 0) {
            rows = matchedFallback.slice(from, from + fetchLimit)
          }
        }
      } catch (fbErr) {
        console.warn('[leads-list] custom field fallback scan error', fbErr)
      }
    }

    const hasMore = rows.length > limit
    const slicedRows = hasMore ? rows.slice(0, limit) : rows

    // Lightweight enrichment
    const enrichedLeads = slicedRows.map((l: any) => {
      const c = Array.isArray(l.conversations) ? l.conversations[0] || {} : l.conversations || {}
      const p = l.phone_number || c.phone_number

      let parsedMetadata: Record<string, any> = {}
      try {
        if (typeof l.metadata === 'string' && l.metadata.trim()) {
          parsedMetadata = JSON.parse(l.metadata)
        } else if (l.metadata && typeof l.metadata === 'object' && !Array.isArray(l.metadata)) {
          parsedMetadata = l.metadata
        }
        if (typeof parsedMetadata !== 'object' || Array.isArray(parsedMetadata) || parsedMetadata === null) {
          parsedMetadata = {}
        }
      } catch {
        parsedMetadata = {}
      }

      // Quality derived from score (0-25: COLD, 25-50: WARM, >50: HOT)
      const score = Number(l.lead_score ?? parsedMetadata.lead_score ?? 0)
      let q = (l.lead_quality || parsedMetadata.lead_quality || parsedMetadata.lead_temperature || l.lead_temperature || 'cold').toLowerCase()
      if (score > 50) q = 'hot'
      else if (score >= 25) q = 'warm'
      else q = 'cold'

      // Apply quality filter
      if (quality && q !== quality.toLowerCase()) return null

      // Apply geographic state filter
      if (geographicState) {
        const leadState = (parsedMetadata.state || l.state || '').trim()
        if (leadState.toLowerCase() !== geographicState.toLowerCase()) return null
      }

      // Apply dynamic custom tenant filter (e.g. crop, city, etc.)
      if (customField && customValue) {
        const targetK = customField.toLowerCase().replace(/[^a-z0-9]/g, '')
        const isCropFilter = targetK.includes('crop')
        let matched = false

        if (isCropFilter) {
          matched = isCropMatch(parsedMetadata, customValue) || isCropMatch(l, customValue)
        } else {
          for (const [k, v] of Object.entries(parsedMetadata)) {
            const normK = k.toLowerCase().replace(/[^a-z0-9]/g, '')
            if (normK === targetK || normK.includes(targetK) || targetK.includes(normK)) {
              const vStr = String(v).toLowerCase()
              const targetV = customValue.toLowerCase().trim()
              if (vStr.includes(targetV) || targetV.includes(vStr)) {
                matched = true
                break
              }
            }
          }
          if (!matched && l[customField]) {
            if (String(l[customField]).toLowerCase().includes(customValue.toLowerCase().trim())) {
              matched = true
            }
          }
        }
        if (!matched) return null
      }

      // Extract and normalize crop if present
      const leadCrop = extractLeadCrop(parsedMetadata, l)

      const stg = c.stage || l.stage || parsedMetadata.stage || 'new'
      if (stage && stg !== stage) return null

      const displayName = c.name || l.name || l.customer_name || parsedMetadata.Name || parsedMetadata.name || parsedMetadata.contact_person || 'Unknown'
      const assignedAt = c.updated_at || l.created_at
      const serialNo = formatLeadSerialNumber({ ...l, metadata: parsedMetadata })

      return {
        ...l,
        ...parsedMetadata,
        id: l.id,
        serial_number: serialNo,
        serial_no: serialNo,
        conversation_id: l.conversation_id || c.id || null,
        phone_number: p,
        name: displayName,
        customer_name: l.customer_name || c.name || displayName,
        created_at: l.created_at,
        updated_at: c.updated_at || l.created_at,
        assigned_at: assignedAt,
        stage: stg,
        lead_quality: q,
        lead_temperature: q.toUpperCase(),
        lead_score: score,
        lead_type: l.osmo_category || 'unfiltered',
        osmo_category: l.osmo_category,
        notes: parsedMetadata.notes || c.notes || l.notes || null,
        followup_date: l.followup_date || null,
        followup_notes: l.followup_notes || null,
        followup_notified: l.followup_notified || false,
        org_id: l.org_id,
        metadata: { ...parsedMetadata, lead_type: l.osmo_category || 'unfiltered', category: l.osmo_category || 'unfiltered', notes: parsedMetadata.notes || c.notes || l.notes || null },
        state: parsedMetadata.state,
        city: parsedMetadata.city,
        crop: leadCrop || parsedMetadata.crop || null,
        source: parsedMetadata.source || l.source || 'Direct',
        is_deleted: Boolean(parsedMetadata.is_deleted === true || parsedMetadata.is_deleted === 'true'),
        deleted_at: parsedMetadata.deleted_at || null
      }
    }).filter(Boolean)

    // Merge duplicate Voice & WhatsApp leads sharing the same phone number (last 10 digits)
    const mergedByPhone = new Map<string, any>()
    const dedupedLeads: any[] = []

    for (const lead of enrichedLeads as any[]) {
      const digits = String(lead.phone_number || '').replace(/\D/g, '').slice(-10)
      if (digits.length < 10) {
        dedupedLeads.push(lead)
        continue
      }

      const existing = mergedByPhone.get(digits)
      if (!existing) {
        const entry = {
          ...lead,
          merged_ids: [lead.id],
          merged_sources: lead.source ? [lead.source] : [],
        }
        mergedByPhone.set(digits, entry)
        dedupedLeads.push(entry)
        continue
      }

      // Merge metadata & key fields (prefer non-empty name, higher score, richer category, existing conversation_id)
      const mergedMeta = { ...(lead.metadata || {}), ...(existing.metadata || {}) }
      const mergedSources = Array.from(
        new Set([...(existing.merged_sources || []), ...(lead.source ? [lead.source] : [])].filter(Boolean))
      )
      const hasGenericName = (n?: string) => !n || n === 'Unknown' || /^\+?\d+$/.test(n.replace(/[\s-]/g, ''))
      const bestName = !hasGenericName(existing.name) ? existing.name : (!hasGenericName(lead.name) ? lead.name : existing.name)
      const bestCategory = (existing.osmo_category && existing.osmo_category !== 'unfiltered')
        ? existing.osmo_category
        : (lead.osmo_category || existing.osmo_category)
      const bestScore = Math.max(Number(existing.lead_score || 0), Number(lead.lead_score || 0))
      const bestQuality = bestScore > 50 ? 'hot' : (bestScore >= 25 ? 'warm' : 'cold')
      const combinedNotes = [existing.notes, lead.notes]
        .filter((n, i, arr) => n && arr.indexOf(n) === i)
        .join('\n---\n') || null

      existing.name = bestName
      existing.customer_name = bestName
      existing.osmo_category = bestCategory
      existing.lead_type = bestCategory || 'unfiltered'
      existing.lead_score = bestScore
      existing.lead_quality = bestQuality
      existing.lead_temperature = bestQuality.toUpperCase()
      existing.conversation_id = existing.conversation_id || lead.conversation_id || null
      existing.notes = combinedNotes
      existing.followup_date = existing.followup_date || lead.followup_date || null
      existing.followup_notes = existing.followup_notes || lead.followup_notes || null
      existing.metadata = {
        ...mergedMeta,
        lead_type: bestCategory || 'unfiltered',
        category: bestCategory || 'unfiltered',
        notes: combinedNotes,
      }
      existing.merged_ids = Array.from(new Set([...(existing.merged_ids || [existing.id]), lead.id]))
      existing.merged_sources = mergedSources
      existing.source = mergedSources.length > 1 ? mergedSources.join(' + ') : (existing.source || lead.source)
    }

    return NextResponse.json({ data: dedupedLeads, hasMore })
  } catch (err: unknown) {
    console.error('[leads-list]', err)
    const error = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
