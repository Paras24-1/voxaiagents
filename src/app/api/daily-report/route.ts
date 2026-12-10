import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import { generateDailyReport, sendWhatsAppReport } from '@/lib/dailyReport'

export const dynamic = 'force-dynamic'

function isMissingColumnError(err: any): boolean {
  const msg = String(err?.message || err?.details || '')
  return (
    err?.code === '42703' ||
    err?.code === 'PGRST204' ||
    msg.includes('daily_report_') ||
    msg.includes('column')
  )
}

export async function GET(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile || !profile.orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const preview = req.nextUrl.searchParams.get('preview') === '1'

    const { data, error } = await supabaseAdmin
      .from('organization_settings')
      .select(
        'daily_report_enabled, daily_report_phone, daily_report_time, daily_report_timezone, daily_report_template_name, daily_report_last_sent_at'
      )
      .eq('org_id', profile.orgId)
      .maybeSingle()

    if (error) {
      if (isMissingColumnError(error)) {
        const previewData = preview ? await generateDailyReport(profile.orgId, 'Asia/Kolkata') : null
        return NextResponse.json({
          config: {
            enabled: false,
            phone: '',
            time: '19:00',
            timezone: 'Asia/Kolkata',
            template_name: '',
            last_sent_at: null,
          },
          migrationRequired: true,
          ...(previewData ? { preview: previewData.reportText, stats: previewData.stats } : {}),
        })
      }
      throw error
    }

    const config = {
      enabled: Boolean(data?.daily_report_enabled),
      phone: data?.daily_report_phone || '',
      time: data?.daily_report_time || '19:00',
      timezone: data?.daily_report_timezone || 'Asia/Kolkata',
      template_name: data?.daily_report_template_name || '',
      last_sent_at: data?.daily_report_last_sent_at || null,
    }

    const previewData = preview
      ? await generateDailyReport(profile.orgId, config.timezone)
      : null

    return NextResponse.json({
      config,
      migrationRequired: false,
      ...(previewData ? { preview: previewData.reportText, stats: previewData.stats } : {}),
    })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile || !profile.orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (profile.role !== 'admin' && profile.role !== 'owner') {
      return NextResponse.json({ error: 'Only admins or owners can update report settings' }, { status: 403 })
    }

    const body = await req.json()
    const payload: Record<string, any> = {
      daily_report_enabled: Boolean(body.enabled),
      daily_report_phone: body.phone ? String(body.phone).trim() : null,
      daily_report_time: body.time ? String(body.time).trim() : '19:00',
      daily_report_timezone: body.timezone ? String(body.timezone).trim() : 'Asia/Kolkata',
      daily_report_template_name: body.template_name ? String(body.template_name).trim() : null,
      updated_at: new Date().toISOString(),
    }

    const { data: existing } = await supabaseAdmin
      .from('organization_settings')
      .select('id')
      .eq('org_id', profile.orgId)
      .maybeSingle()

    const { error } = existing
      ? await supabaseAdmin.from('organization_settings').update(payload).eq('org_id', profile.orgId)
      : await supabaseAdmin.from('organization_settings').insert({ org_id: profile.orgId, ...payload })

    if (error) {
      if (isMissingColumnError(error)) {
        return NextResponse.json(
          {
            error:
              'Database migration required: please run supabase/migration_daily_whatsapp_report.sql in your Supabase SQL Editor.',
            migrationRequired: true,
          },
          { status: 400 }
        )
      }
      throw error
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile || !profile.orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (profile.role !== 'admin' && profile.role !== 'owner') {
      return NextResponse.json({ error: 'Only admins or owners can send reports' }, { status: 403 })
    }

    const body = await req.json().catch(() => ({}))

    let targetPhone = body.phone ? String(body.phone).trim() : ''
    let timezone = body.timezone ? String(body.timezone).trim() : 'Asia/Kolkata'
    let templateName = body.template_name ? String(body.template_name).trim() : ''

    if (!targetPhone) {
      const { data } = await supabaseAdmin
        .from('organization_settings')
        .select('daily_report_phone, daily_report_timezone, daily_report_template_name')
        .eq('org_id', profile.orgId)
        .maybeSingle()
      targetPhone = data?.daily_report_phone || ''
      timezone = data?.daily_report_timezone || timezone
      templateName = templateName || data?.daily_report_template_name || ''
    }

    if (!targetPhone) {
      return NextResponse.json(
        { error: 'Please provide a WhatsApp phone number to send the report to.' },
        { status: 400 }
      )
    }

    const { reportText, stats } = await generateDailyReport(profile.orgId, timezone)
    const { results } = await sendWhatsAppReport({
      orgId: profile.orgId,
      phoneNumbers: targetPhone,
      reportText,
      templateName: templateName || null,
    })

    const anySuccess = results.some((r) => r.success)
    if (!anySuccess) {
      return NextResponse.json(
        {
          error: results[0]?.error || 'Failed to send WhatsApp report',
          results,
          reportText,
        },
        { status: 400 }
      )
    }

    return NextResponse.json({
      success: true,
      results,
      stats,
      reportText,
    })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
