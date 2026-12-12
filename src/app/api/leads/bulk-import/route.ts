import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId } from '@/lib/supabase'
import { cleanPhone, isOsmoOrg, syncOsmoPhonebooks, invalidateUnifiedCache } from '@/lib/osmoPhonebooks'
import { handleApiError } from '@/lib/apiErrors'

export const dynamic = 'force-dynamic'
export const revalidate = 0

interface BulkLeadItem {
  phone_number: string
  name?: string
  customer_name?: string
  osmo_category?: string
  category?: string
  lead_type?: string
  stage?: string
  lead_temperature?: string
  lead_quality?: string
  lead_score?: number | string
  followup_date?: string
  followup_notes?: string
  state?: string
  location?: string
  source?: string
  notes?: string
  [key: string]: any
}

export async function POST(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { leads, assignment_mode = 'unassigned', assigned_employee_id = null } = body as {
      leads: BulkLeadItem[]
      assignment_mode?: 'unassigned' | 'round_robin' | 'employee'
      assigned_employee_id?: string
    }

    if (!leads || !Array.isArray(leads) || leads.length === 0) {
      return NextResponse.json({ error: 'No leads provided for import' }, { status: 400 })
    }

    if (leads.length > 200) {
      return NextResponse.json({ error: 'Batch size exceeds maximum limit of 200 leads per request' }, { status: 400 })
    }

    // Fetch active employees if round-robin assignment is selected
    let activeEmployeeIds: string[] = []
    if (assignment_mode === 'round_robin') {
      const { data: empList } = await supabaseAdmin
        .from('users')
        .select('id')
        .eq('org_id', orgId)
        .eq('role', 'employee')
        .eq('is_active', true)
        .order('created_at', { ascending: true })

      if (empList && empList.length > 0) {
        activeEmployeeIds = empList.map(e => e.id)
      }
    }

    const validColumns = [
      'id', 'conversation_id', 'phone_number', 'customer_name', 'name',
      'created_at', 'org_id', 'metadata', 'followup_date', 'followup_notes',
      'followup_notified', 'lead_temperature', 'osmo_category'
    ]

    let insertedCount = 0
    let updatedCount = 0
    const errors: { row: number; phone: string; error: string }[] = []

    // 1. Clean and validate numbers in batch
    const sanitizedLeads: { rawIndex: number; phone: string; item: BulkLeadItem }[] = []
    
    leads.forEach((item, index) => {
      const rawPhone = item.phone_number || item.phone || item.mobile || item.contact || item['Phone Number'] || item['Mobile'] || item['Contact']
      const phone = cleanPhone(rawPhone)

      if (!phone || phone.length < 10) {
        errors.push({
          row: index + 1,
          phone: String(rawPhone || ''),
          error: 'Invalid or missing phone number'
        })
        return
      }

      sanitizedLeads.push({ rawIndex: index + 1, phone, item })
    })

    if (sanitizedLeads.length === 0) {
      return NextResponse.json({
        success: false,
        summary: { total: leads.length, inserted: 0, updated: 0, failed: errors.length },
        errors
      })
    }

    // Deduplicate by phone within batch (last row wins) to prevent duplicate inserts
    const dedupedMap = new Map<string, { rawIndex: number; phone: string; item: BulkLeadItem }>()
    for (const entry of sanitizedLeads) {
      dedupedMap.set(entry.phone, entry)
    }
    const uniqueSanitizedLeads = Array.from(dedupedMap.values())

    // Extract all batch phone numbers
    const batchPhones = Array.from(new Set(uniqueSanitizedLeads.map(s => s.phone)))

    // 2. Fetch existing conversations for these phone numbers to link conversation_id
    const { data: existingConvs } = await supabaseAdmin
      .from('conversations')
      .select('id, phone_number, assigned_to')
      .eq('org_id', orgId)
      .in('phone_number', batchPhones)

    const convMap = new Map<string, string>()
    if (existingConvs) {
      existingConvs.forEach(c => {
        convMap.set(c.phone_number, c.id)
      })
    }

    // 3. For phones missing conversations, auto-create conversation records
    const missingConvPhones = batchPhones.filter(p => !convMap.has(p))
    if (missingConvPhones.length > 0) {
      const newConvsPayload = missingConvPhones.map((phone, idx) => {
        const leadObj = sanitizedLeads.find(s => s.phone === phone)
        const name = leadObj?.item.name || leadObj?.item.customer_name || phone
        const category = leadObj?.item.osmo_category || leadObj?.item.category || leadObj?.item.lead_type || 'unfiltered'
        const stage = leadObj?.item.stage || 'new'

        let assignedTo: string | null = null
        if (assignment_mode === 'employee' && assigned_employee_id) {
          assignedTo = assigned_employee_id
        } else if (assignment_mode === 'round_robin' && activeEmployeeIds.length > 0) {
          assignedTo = activeEmployeeIds[idx % activeEmployeeIds.length]
        }

        return {
          org_id: orgId,
          phone_number: phone,
          name,
          unread_count: 0,
          ai_mode: false,
          stage,
          assigned_to: assignedTo,
          assignment_status: assignedTo ? 'assigned' : 'unassigned',
          updated_at: new Date().toISOString(),
          metadata: { category, lead_type: category, source: leadObj?.item.source || 'bulk_import', crm_only: true }
        }
      })

      const { data: createdConvs, error: createConvErr } = await supabaseAdmin
        .from('conversations')
        .upsert(newConvsPayload, { onConflict: 'phone_number,org_id' })
        .select('id, phone_number')

      if (!createConvErr && createdConvs) {
        createdConvs.forEach(c => convMap.set(c.phone_number, c.id))
      }
    }

    // If assignment_mode is explicitly specified for existing conversations as well
    if (assignment_mode !== 'unassigned') {
      for (let i = 0; i < batchPhones.length; i++) {
        const phone = batchPhones[i]
        const cId = convMap.get(phone)
        if (!cId) continue

        let targetAssignedTo: string | null = null
        if (assignment_mode === 'employee' && assigned_employee_id) {
          targetAssignedTo = assigned_employee_id
        } else if (assignment_mode === 'round_robin' && activeEmployeeIds.length > 0) {
          targetAssignedTo = activeEmployeeIds[i % activeEmployeeIds.length]
        }

        if (targetAssignedTo) {
          await supabaseAdmin
            .from('conversations')
            .update({
              assigned_to: targetAssignedTo,
              assignment_status: 'assigned'
            })
            .eq('id', cId)
            .eq('org_id', orgId)
        }
      }
    }

    // 4. Check existing leads to count inserted vs updated correctly
    const { data: existingLeads } = await supabaseAdmin
      .from('leads')
      .select('id, phone_number, metadata, created_at, name')
      .eq('org_id', orgId)
      .in('phone_number', batchPhones)

    const existingLeadMap = new Map<string, any>()
    if (existingLeads) {
      existingLeads.forEach(l => existingLeadMap.set(l.phone_number, l))
    }

    // 5. Prepare batch payloads for leads table (split insert vs update by PK id)
    const leadsToInsert: any[] = []
    const leadsToUpdate: any[] = []

    uniqueSanitizedLeads.forEach(({ phone, item }) => {
      const existingLead = existingLeadMap.get(phone)
      const isNew = !existingLead

      if (isNew) insertedCount++
      else updatedCount++

      let existingMeta = existingLead?.metadata || {}
      if (typeof existingMeta === 'string') {
        try { existingMeta = JSON.parse(existingMeta) } catch {}
      }

      const category = item.osmo_category || item.category || item.lead_type || existingMeta.category || 'unfiltered'
      
      let temp = item.lead_temperature || existingMeta.lead_temperature || 'COLD'
      if (item.lead_score !== undefined) {
        const numericScore = Number(item.lead_score)
        if (!isNaN(numericScore)) {
          if (numericScore > 50) temp = 'HOT'
          else if (numericScore >= 25) temp = 'WARM'
          else temp = 'COLD'
        }
      } else if (item.lead_quality) {
        const q = String(item.lead_quality).toUpperCase()
        if (['HOT', 'WARM', 'COLD'].includes(q)) temp = q
      }

      const name = item.name || item.customer_name || existingLead?.name || phone
      const convId = convMap.get(phone) || null

      const mergedMeta = {
        ...existingMeta,
        osmo_category: category,
        lead_type: category,
        category,
        source: item.source || 'bulk_import',
        ...(item.state ? { state: item.state } : {}),
        ...(item.location ? { location: item.location } : {}),
        ...(item.notes ? { notes: item.notes } : {}),
      }

      // Collect custom fields into metadata
      for (const [key, val] of Object.entries(item)) {
        if (!validColumns.includes(key) && !['phone_number', 'phone', 'mobile', 'contact', 'category', 'lead_type', 'stage', 'lead_quality', 'lead_score', 'location', 'state', 'source', 'notes'].includes(key)) {
          mergedMeta[key] = val
        }
      }

      const rowPayload = {
        org_id: orgId,
        phone_number: phone,
        name,
        customer_name: name,
        osmo_category: category,
        lead_temperature: temp,
        ...(convId ? { conversation_id: convId } : {}),
        ...(item.followup_date ? { followup_date: item.followup_date } : {}),
        ...(item.followup_notes ? { followup_notes: item.followup_notes } : {}),
        metadata: mergedMeta,
        created_at: existingLead?.created_at || new Date().toISOString()
      }

      if (isNew) {
        leadsToInsert.push(rowPayload)
      } else {
        leadsToUpdate.push({ id: existingLead.id, ...rowPayload })
      }
    })

    if (leadsToInsert.length > 0) {
      const { error: insertErr } = await supabaseAdmin
        .from('leads')
        .insert(leadsToInsert)

      if (insertErr) {
        console.error('[POST /api/leads/bulk-import] Insert Error:', insertErr)
        throw insertErr
      }
    }

    if (leadsToUpdate.length > 0) {
      const { error: updateErr } = await supabaseAdmin
        .from('leads')
        .upsert(leadsToUpdate, { onConflict: 'id' })

      if (updateErr) {
        console.error('[POST /api/leads/bulk-import] Update Error:', updateErr)
        throw updateErr
      }
    }

    // Invalidate server cache so stats and pill counts update immediately
    invalidateUnifiedCache(orgId)

    // For Osmo tenant, trigger phonebook sync in background
    isOsmoOrg(orgId).then((isOsmo) => {
      if (isOsmo) syncOsmoPhonebooks(orgId).catch(console.error)
    }).catch(() => {})

    return NextResponse.json({
      success: true,
      summary: {
        total: leads.length,
        inserted: insertedCount,
        updated: updatedCount,
        failed: errors.length
      },
      errors
    })
  } catch (err: unknown) {
    return handleApiError('POST /api/leads/bulk-import', err)
  }
}
