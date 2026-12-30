import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import { isOsmoRo2OrgId } from '@/lib/osmoPhonebooks'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Strict org guard: only OSMO RO 2 may access employee visit reports
    const isRo2 = await isOsmoRo2OrgId(profile.orgId)
    if (!isRo2) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const leadId = searchParams.get('lead_id') || ''
    const phone = searchParams.get('phone') || ''
    const category = searchParams.get('category') || ''
    const employee = searchParams.get('employee') || ''
    const search = searchParams.get('search') || ''
    const recordType = searchParams.get('record_type') || '' // 'new' | 'matched'
    const startDate = searchParams.get('start_date') || ''
    const endDate = searchParams.get('end_date') || ''
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const limit = Math.min(50, Math.max(1, parseInt(searchParams.get('limit') || '25', 10)))
    const from = (page - 1) * limit

    let query = supabaseAdmin
      .from('employee_visit_reports')
      .select('*, lead:leads(id, name, customer_name, phone_number, stage, osmo_category, serial_number)')
      .eq('org_id', profile.orgId)
      .order('created_at', { ascending: false })
      .range(from, from + limit)

    const last10 = phone ? phone.replace(/\D/g, '').slice(-10) : ''
    if (leadId && last10.length >= 10) {
      query = query.or(`lead_id.eq.${leadId},phone_last10.eq.${last10}`)
    } else if (leadId) {
      query = query.eq('lead_id', leadId)
    } else if (last10.length >= 10) {
      query = query.eq('phone_last10', last10)
    }

    if (category && category !== 'all') {
      query = query.eq('category', category)
    }
    if (employee && employee.trim()) {
      query = query.ilike('employee_name', `%${employee.trim()}%`)
    }
    if (recordType === 'new') {
      query = query.eq('is_new_lead', true)
    } else if (recordType === 'matched') {
      query = query.eq('is_new_lead', false)
    }
    if (startDate) {
      query = query.gte('created_at', `${startDate}T00:00:00+05:30`)
    }
    if (endDate) {
      query = query.lte('created_at', `${endDate}T23:59:59.999+05:30`)
    }
    if (search && search.trim()) {
      const s = search.replace(/[,()"]/g, ' ').trim()
      if (s) {
        query = query.or(
          `contact_name.ilike.%${s}%,phone_number.ilike.%${s}%,phone_last10.ilike.%${s}%,employee_name.ilike.%${s}%,location_address.ilike.%${s}%`
        )
      }
    }

    const { data, error } = await query

    if (error) {
      if (error.code === '42P01') {
        return NextResponse.json({
          reports: [],
          hasMore: false,
          page,
          setupRequired: true,
          stats: { total: 0, today: 0, newLeads: 0, matchedLeads: 0 },
        })
      }
      throw error
    }

    const rows = data || []
    const hasMore = rows.length > limit
    const reports = hasMore ? rows.slice(0, limit) : rows

    // Only compute lightweight HEAD stats for the main dashboard (not per-lead drawer lookups)
    let stats = undefined
    if (!leadId && !phone && page === 1 && searchParams.get('with_stats') === '1') {
      const startOfToday = new Date()
      startOfToday.setHours(0, 0, 0, 0)
      const [totalRes, todayRes, newRes] = await Promise.all([
        supabaseAdmin
          .from('employee_visit_reports')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', profile.orgId),
        supabaseAdmin
          .from('employee_visit_reports')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', profile.orgId)
          .gte('created_at', startOfToday.toISOString()),
        supabaseAdmin
          .from('employee_visit_reports')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', profile.orgId)
          .eq('is_new_lead', true),
      ])
      const total = totalRes.count || 0
      const newLeads = newRes.count || 0
      stats = {
        total,
        today: todayRes.count || 0,
        newLeads,
        matchedLeads: Math.max(0, total - newLeads),
      }
    }

    return NextResponse.json({
      reports,
      hasMore,
      page,
      ...(stats ? { stats } : {}),
    })
  } catch (err: any) {
    console.error('[GET /api/employee-reports] error:', err)
    return NextResponse.json({ error: err?.message || 'Failed to load employee reports.' }, { status: 500 })
  }
}
