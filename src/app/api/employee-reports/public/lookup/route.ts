import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { classifyOsmoContact } from '@/lib/osmoPhonebooks'
import { formatLeadSerialNumber } from '@/lib/leadUtils'
import {
  resolveOsmoRo2OrgId,
  getPhoneLast10,
  getNormalizedPhone,
  getPhoneVariants,
  normalizeReportCategory,
  checkRateLimit,
  getClientIp,
  parseJsonSafe,
} from '@/lib/employeeReports'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    if (!checkRateLimit(`emp-lookup:${ip}`, 40, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many lookups. Please wait a moment.' }, { status: 429 })
    }

    const { searchParams } = new URL(req.url)
    const rawPhone = searchParams.get('phone') || ''
    const last10 = getPhoneLast10(rawPhone)
    if (last10.length < 10) {
      return NextResponse.json({ error: 'Please enter a valid 10-digit phone number.' }, { status: 400 })
    }

    const orgId = await resolveOsmoRo2OrgId()
    if (!orgId) {
      return NextResponse.json({ error: 'Organization not configured.' }, { status: 500 })
    }

    const baseVariants = getPhoneVariants(rawPhone)
    const variants = Array.from(new Set([
      ...baseVariants,
      `${last10.slice(0, 5)} ${last10.slice(5)}`,
      `+91 ${last10.slice(0, 5)} ${last10.slice(5)}`,
    ]))

    // 1. Indexed lookup on leads table (strictly scoped to OSMO RO 2)
    const { data: leadMatches, error: leadErr } = await supabaseAdmin
      .from('leads')
      .select('id, conversation_id, phone_number, name, customer_name, stage, osmo_category, lead_temperature, serial_number, metadata, followup_date, followup_notes, is_deleted, created_at')
      .eq('org_id', orgId)
      .in('phone_number', variants)
      .order('created_at', { ascending: false })
      .limit(5)

    if (leadErr) {
      console.error('[public/lookup] leads error:', leadErr)
      return NextResponse.json({ error: 'Lookup failed. Please try again.' }, { status: 500 })
    }

    // Prefer active (non-deleted) lead first
    const matchedLead = (leadMatches || []).find(l => !l.is_deleted) || (leadMatches || [])[0] || null

    // 2. Indexed lookup on conversations table for linked info / chat-only contacts
    let matchedConv: any = null
    if (matchedLead?.conversation_id) {
      const { data: conv } = await supabaseAdmin
        .from('conversations')
        .select('id, phone_number, name, stage, notes, metadata, updated_at')
        .eq('id', matchedLead.conversation_id)
        .eq('org_id', orgId)
        .maybeSingle()
      matchedConv = conv || null
    }

    if (!matchedConv) {
      const { data: convByPhone } = await supabaseAdmin
        .from('conversations')
        .select('id, phone_number, name, stage, notes, metadata, updated_at')
        .eq('org_id', orgId)
        .in('phone_number', variants)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      matchedConv = convByPhone || null
    }

    if (!matchedLead && !matchedConv) {
      return NextResponse.json({
        found: false,
        source: null,
        phone_number: getNormalizedPhone(rawPhone),
        phone_last10: last10,
      })
    }

    const leadMeta = parseJsonSafe(matchedLead?.metadata)
    const convMeta = parseJsonSafe(matchedConv?.metadata)

    // Determine category cleanly using existing OSMO classifier rules
    const rawExplicitCat =
      matchedLead?.osmo_category ||
      leadMeta.osmo_category ||
      leadMeta.lead_type ||
      leadMeta.category ||
      convMeta.lead_type ||
      convMeta.category

    const category = rawExplicitCat
      ? normalizeReportCategory(rawExplicitCat)
      : classifyOsmoContact({
          ...(matchedLead || matchedConv),
          metadata: { ...convMeta, ...leadMeta },
          notes: matchedConv?.notes || leadMeta.notes || matchedLead?.followup_notes,
        })

    // Pick readable existing details (only non-sensitive CRM fields)
    const state = leadMeta.state || leadMeta.State || convMeta.state || convMeta.State || ''
    const district = leadMeta.district || leadMeta.District || convMeta.district || convMeta.District || ''
    const city = leadMeta.city || leadMeta.City || convMeta.city || convMeta.City || ''
    const pincode = leadMeta.pincode || leadMeta.Pincode || leadMeta.pin_code || convMeta.pincode || ''
    const notes = matchedConv?.notes || leadMeta.notes || matchedLead?.followup_notes || ''
    const shopName = leadMeta.shop_name || leadMeta.business_name || leadMeta.dealer_name || ''
    const machineInterest = leadMeta.machine_interest || convMeta.machine_interest || ''
    const name = matchedLead?.name || matchedLead?.customer_name || matchedConv?.name || leadMeta.contact_person || ''
    const stage = matchedConv?.stage || matchedLead?.stage || leadMeta.stage || 'new'

    // Also fetch last visit summary (single row, indexed)
    let lastVisit: any = null
    if (matchedLead?.id) {
      const { data: lv } = await supabaseAdmin
        .from('employee_visit_reports')
        .select('id, employee_name, category, created_at, location_address')
        .eq('org_id', orgId)
        .eq('lead_id', matchedLead.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      lastVisit = lv || null
    }

    return NextResponse.json({
      found: true,
      source: matchedLead ? 'lead' : 'conversation',
      phone_number: matchedLead?.phone_number || matchedConv?.phone_number || getNormalizedPhone(rawPhone),
      phone_last10: last10,
      lead: {
        id: matchedLead?.id || null,
        conversation_id: matchedLead?.conversation_id || matchedConv?.id || null,
        serial_number: matchedLead ? formatLeadSerialNumber(matchedLead) : null,
        name,
        category,
        stage,
        lead_temperature: matchedLead?.lead_temperature || leadMeta.lead_quality || '',
        state,
        district,
        city,
        pincode,
        shop_name: shopName,
        machine_interest: machineInterest,
        notes,
        followup_date: matchedLead?.followup_date || null,
        is_deleted: Boolean(matchedLead?.is_deleted),
        created_at: matchedLead?.created_at || matchedConv?.updated_at || null,
        last_visit: lastVisit,
      },
    })
  } catch (err: any) {
    console.error('[GET /api/employee-reports/public/lookup] error:', err)
    return NextResponse.json({ error: 'Unable to lookup phone number right now.' }, { status: 500 })
  }
}
