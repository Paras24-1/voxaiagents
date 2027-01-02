import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

const ALLOWED_CATEGORIES = new Set([
  'unfiltered',
  'osmo_dealer',
  'dealer',
  'customer',
  'technician',
  'dead_lead',
])

export async function POST(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => ({}))
    const rawIds: string[] = Array.isArray(body?.conversation_ids)
      ? Array.from(new Set(body.conversation_ids.filter((id: any) => typeof id === 'string' && id.trim())))
      : []
    const category = typeof body?.category === 'string' ? body.category.trim().toLowerCase() : ''

    if (rawIds.length === 0) {
      return NextResponse.json({ error: 'No conversations selected' }, { status: 400 })
    }
    if (!ALLOWED_CATEGORIES.has(category)) {
      return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
    }

    const { orgId, userId, role, showAllLeads } = profile
    const isStaffEmployee = role !== 'owner' && role !== 'admin' && !showAllLeads

    // Verify which conversations belong to this org (and user if restricted employee)
    let convQuery = supabaseAdmin
      .from('conversations')
      .select('id, phone_number, name')
      .eq('org_id', orgId)
      .in('id', rawIds)

    if (isStaffEmployee) {
      convQuery = convQuery.eq('assigned_to', userId)
    }

    const { data: validConvs, error: convErr } = await convQuery
    if (convErr) throw convErr
    if (!validConvs || validConvs.length === 0) {
      return NextResponse.json({ error: 'No matching conversations found' }, { status: 404 })
    }

    const validIds = validConvs.map((c: any) => c.id)

    // Fetch existing leads for these conversations so we preserve all metadata fields
    const { data: existingLeads, error: leadsErr } = await supabaseAdmin
      .from('leads')
      .select('id, conversation_id, metadata')
      .eq('org_id', orgId)
      .in('conversation_id', validIds)

    if (leadsErr) throw leadsErr

    const existingByConv = new Map<string, any>()
    for (const l of existingLeads || []) {
      existingByConv.set(l.conversation_id, l)
    }

    // Update existing leads in parallel batches of 20
    const toUpdate = existingLeads || []
    let updated = 0
    const BATCH = 20
    for (let i = 0; i < toUpdate.length; i += BATCH) {
      const chunk = toUpdate.slice(i, i + BATCH)
      const results = await Promise.all(
        chunk.map((lead: any) => {
          let meta: Record<string, any> = {}
          if (lead.metadata && typeof lead.metadata === 'object') {
            meta = { ...lead.metadata }
          } else if (typeof lead.metadata === 'string') {
            try { meta = JSON.parse(lead.metadata) } catch {}
          }
          meta.osmo_category = category
          meta.category = category
          meta.lead_type = category
          return supabaseAdmin
            .from('leads')
            .update({
              osmo_category: category,
              metadata: meta,
            })
            .eq('id', lead.id)
            .eq('org_id', orgId)
        })
      )
      for (const r of results) {
        if (!r.error) updated++
      }
    }

    // Create minimal lead rows for selected conversations that don't have a lead row yet
    const missingConvs = validConvs.filter((c: any) => !existingByConv.has(c.id))
    let created = 0
    if (missingConvs.length > 0) {
      const insertRows = missingConvs.map((c: any) => ({
        org_id: orgId,
        conversation_id: c.id,
        phone_number: c.phone_number,
        name: c.name || c.phone_number,
        osmo_category: category,
        metadata: {
          osmo_category: category,
          category,
          lead_type: category,
        },
      }))
      const { error: insErr } = await supabaseAdmin
        .from('leads')
        .upsert(insertRows, { onConflict: 'conversation_id' })
      if (!insErr) created = insertRows.length
    }

    return NextResponse.json({
      success: true,
      category,
      updated,
      created,
      total: updated + created,
    })
  } catch (err: any) {
    console.error('[bulk-category]', err?.message || err)
    return NextResponse.json({ error: err?.message || 'Failed to assign category' }, { status: 500 })
  }
}
