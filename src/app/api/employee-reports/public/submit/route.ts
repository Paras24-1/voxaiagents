import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import {
  resolveOsmoRo2OrgId,
  getPhoneLast10,
  getNormalizedPhone,
  getPhoneVariants,
  normalizeReportCategory,
  getScenarioConfig,
  checkRateLimit,
  getClientIp,
  parseJsonSafe,
} from '@/lib/employeeReports'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    if (!checkRateLimit(`emp-submit:${ip}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many submissions. Please wait a minute.' }, { status: 429 })
    }

    const orgId = await resolveOsmoRo2OrgId()
    if (!orgId) {
      return NextResponse.json({ error: 'Organization not configured.' }, { status: 500 })
    }

    const body = await req.json()
    const rawPhone = String(body.phone_number || '').trim()
    const last10 = getPhoneLast10(rawPhone)
    if (last10.length < 10) {
      return NextResponse.json({ error: 'Valid 10-digit phone number is required.' }, { status: 400 })
    }

    const employeeName = String(body.employee_name || '').trim().slice(0, 120)
    if (!employeeName) {
      return NextResponse.json({ error: 'Employee name is required.' }, { status: 400 })
    }

    const employeePhone = String(body.employee_phone || '').trim().slice(0, 20) || null
    const contactName = String(body.contact_name || '').trim().slice(0, 160)
    const category = normalizeReportCategory(body.category)
    const scenario = getScenarioConfig(category)
    const photoUrl = typeof body.photo_url === 'string' && body.photo_url.startsWith('http')
      ? body.photo_url.slice(0, 1000)
      : null
    const latitude = typeof body.latitude === 'number' && isFinite(body.latitude) ? body.latitude : null
    const longitude = typeof body.longitude === 'number' && isFinite(body.longitude) ? body.longitude : null
    const locationAccuracy = typeof body.location_accuracy === 'number' && isFinite(body.location_accuracy) ? body.location_accuracy : null
    const locationAddress = String(body.location_address || '').trim().slice(0, 500) || null
    const mapsUrl = latitude !== null && longitude !== null
      ? `https://www.google.com/maps?q=${latitude},${longitude}`
      : null
    const notes = String(body.notes || '').trim().slice(0, 2000) || null

    // Sanitize dynamic scenario details (only keep flat scalar values)
    const rawDetails = body.details && typeof body.details === 'object' ? body.details : {}
    const details: Record<string, string | number> = {}
    for (const [k, v] of Object.entries(rawDetails)) {
      if (v === null || v === undefined || v === '') continue
      const safeKey = String(k).trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 50)
      if (!safeKey) continue
      if (typeof v === 'number' && isFinite(v)) {
        details[safeKey] = v
      } else {
        details[safeKey] = String(v).trim().slice(0, 500)
      }
    }

    const normalizedPhone = getNormalizedPhone(rawPhone)
    const baseVariants = getPhoneVariants(rawPhone)
    const variants = Array.from(new Set([
      ...baseVariants,
      `${last10.slice(0, 5)} ${last10.slice(5)}`,
      `+91 ${last10.slice(0, 5)} ${last10.slice(5)}`,
    ]))

    // 1. Check existing lead via indexed exact-variant lookup
    const { data: leadMatches } = await supabaseAdmin
      .from('leads')
      .select('id, conversation_id, phone_number, name, customer_name, osmo_category, metadata, is_deleted, followup_date')
      .eq('org_id', orgId)
      .in('phone_number', variants)
      .order('created_at', { ascending: false })
      .limit(5)

    let existingLead: any = (leadMatches || []).find(l => !l.is_deleted) || (leadMatches || [])[0] || null

    // 2. Check existing conversation (for linking or chat-only records)
    let linkedConv: any = null
    if (existingLead?.conversation_id) {
      const { data: c } = await supabaseAdmin
        .from('conversations')
        .select('id, name, metadata')
        .eq('id', existingLead.conversation_id)
        .eq('org_id', orgId)
        .maybeSingle()
      linkedConv = c || null
    }
    if (!linkedConv) {
      const { data: c } = await supabaseAdmin
        .from('conversations')
        .select('id, name, metadata')
        .eq('org_id', orgId)
        .in('phone_number', variants)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      linkedConv = c || null
    }

    const nowIso = new Date().toISOString()
    const nextFollowup = typeof details.next_followup_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(details.next_followup_date)
      ? `${details.next_followup_date}T10:00:00+05:30`
      : null

    let leadId: string | null = existingLead?.id || null
    let conversationId: string | null = existingLead?.conversation_id || linkedConv?.id || null
    let previousCategory: string | null = null
    let isNewLead = false

    const resolvedName = contactName || existingLead?.name || existingLead?.customer_name || linkedConv?.name || `Lead ${last10.slice(-4)}`

    if (existingLead) {
      // Existing lead found -> UPDATE category in dashboard (per user requirement) & attach last visit info
      const existingMeta = parseJsonSafe(existingLead.metadata)
      previousCategory = normalizeReportCategory(
        existingLead.osmo_category || existingMeta.osmo_category || existingMeta.lead_type || existingMeta.category
      )

      const updatedMeta: Record<string, any> = {
        ...existingMeta,
        osmo_category: category,
        lead_type: category,
        category,
        user_type: category,
        Lead_Type: category,
        last_employee_visit_at: nowIso,
        last_employee_visit_by: employeeName,
      }
      if (details.shop_name && !updatedMeta.shop_name) updatedMeta.shop_name = details.shop_name
      if (details.machine_model && !updatedMeta.machine_interest) updatedMeta.machine_interest = details.machine_model

      const leadUpdate: Record<string, any> = {
        osmo_category: category,
        metadata: updatedMeta,
      }
      if (!existingLead.name && contactName) leadUpdate.name = contactName
      if (!existingLead.customer_name && contactName) leadUpdate.customer_name = contactName
      if (!existingLead.conversation_id && linkedConv?.id) leadUpdate.conversation_id = linkedConv.id
      if (nextFollowup) leadUpdate.followup_date = nextFollowup

      const { error: updateErr } = await supabaseAdmin
        .from('leads')
        .update(leadUpdate)
        .eq('id', existingLead.id)
        .eq('org_id', orgId)

      if (updateErr) {
        console.error('[public/submit] lead update error:', updateErr)
        throw updateErr
      }

      // Sync linked conversation category metadata so Chats/LeadPanel stay consistent
      if (conversationId) {
        const convMeta = parseJsonSafe(linkedConv?.metadata)
        await supabaseAdmin
          .from('conversations')
          .update({
            metadata: {
              ...convMeta,
              category,
              lead_type: category,
              osmo_category: category,
            },
          })
          .eq('id', conversationId)
          .eq('org_id', orgId)
      }
    } else {
      // No existing lead -> CREATE new lead under selected category
      isNewLead = true
      const newMeta: Record<string, any> = {
        source: 'employee_report',
        osmo_category: category,
        lead_type: category,
        category,
        user_type: category,
        Lead_Type: category,
        created_by_employee: employeeName,
        last_employee_visit_at: nowIso,
        last_employee_visit_by: employeeName,
      }
      if (details.shop_name) newMeta.shop_name = details.shop_name
      if (details.machine_model) newMeta.machine_interest = details.machine_model
      if (locationAddress) newMeta.address = locationAddress
      if (notes) newMeta.notes = notes

      const insertPayload: Record<string, any> = {
        org_id: orgId,
        phone_number: normalizedPhone,
        name: resolvedName,
        customer_name: resolvedName,
        osmo_category: category,
        metadata: newMeta,
      }
      if (conversationId) insertPayload.conversation_id = conversationId
      if (nextFollowup) insertPayload.followup_date = nextFollowup

      const { data: createdLead, error: createErr } = await supabaseAdmin
        .from('leads')
        .insert(insertPayload)
        .select('id')
        .single()

      if (createErr) {
        console.error('[public/submit] lead insert error:', createErr)
        throw createErr
      }
      leadId = createdLead?.id || null

      if (conversationId) {
        const convMeta = parseJsonSafe(linkedConv?.metadata)
        await supabaseAdmin
          .from('conversations')
          .update({
            metadata: {
              ...convMeta,
              category,
              lead_type: category,
              osmo_category: category,
            },
          })
          .eq('id', conversationId)
          .eq('org_id', orgId)
      }
    }

    // 3. Insert employee visit report row
    const { data: report, error: reportErr } = await supabaseAdmin
      .from('employee_visit_reports')
      .insert({
        org_id: orgId,
        lead_id: leadId,
        conversation_id: conversationId,
        employee_name: employeeName,
        employee_phone: employeePhone,
        phone_number: normalizedPhone,
        phone_last10: last10,
        contact_name: resolvedName,
        category,
        previous_category: previousCategory,
        is_new_lead: isNewLead,
        photo_url: photoUrl,
        latitude,
        longitude,
        location_accuracy: locationAccuracy,
        location_address: locationAddress,
        maps_url: mapsUrl,
        details,
        notes,
      })
      .select()
      .single()

    if (reportErr) {
      console.error('[public/submit] report insert error:', reportErr)
      return NextResponse.json({
        error: reportErr.code === '42P01'
          ? 'Employee report table is not set up yet. Please run migration_add_employee_visit_reports.sql in Supabase.'
          : 'Failed to save report. Please try again.',
      }, { status: 500 })
    }

    // 4. Compact activity entry so it also shows in Chat LeadPanel (best-effort, non-blocking)
    if (leadId) {
      const detailSummary = Object.entries(details)
        .filter(([k]) => k !== 'next_followup_date')
        .slice(0, 4)
        .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
        .join(' | ')

      const activityNotes = [
        detailSummary,
        notes ? `Notes: ${notes}` : '',
        locationAddress ? `Location: ${locationAddress}` : '',
        mapsUrl ? `Map: ${mapsUrl}` : '',
        photoUrl ? `Photo: ${photoUrl}` : '',
      ].filter(Boolean).join('\n')

      supabaseAdmin
        .from('lead_activities')
        .insert({
          lead_id: leadId,
          activity_type: 'employee_visit',
          description: `${scenario.shortLabel} visit logged by ${employeeName}${isNewLead ? ' (New lead created)' : ''}`,
          notes: activityNotes || null,
        })
        .then(({ error: actErr }) => {
          if (actErr) console.warn('[public/submit] lead_activities insert warning:', actErr.message)
        })
    }

    return NextResponse.json({
      success: true,
      report_id: report.id,
      lead_id: leadId,
      is_new_lead: isNewLead,
      category,
      previous_category: previousCategory,
      contact_name: resolvedName,
      category_updated: Boolean(previousCategory && previousCategory !== category),
    })
  } catch (err: any) {
    console.error('[POST /api/employee-reports/public/submit] error:', err)
    return NextResponse.json({ error: err?.message || 'Failed to submit report.' }, { status: 500 })
  }
}
