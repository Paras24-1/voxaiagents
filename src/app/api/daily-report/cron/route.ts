import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import {
  generateDailyReport,
  getLocalDayBounds,
  sendWhatsAppReport,
} from '@/lib/dailyReport'

export const dynamic = 'force-dynamic'

function parseHHMMToMinutes(hhmm: string): number {
  const [hStr, mStr] = (hhmm || '19:00').split(':')
  const h = Number(hStr) || 0
  const m = Number(mStr) || 0
  return h * 60 + m
}

function getLocalDateKeyForTimestamp(iso: string, timezone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso))
}

export async function GET(req: NextRequest) {
  try {
    const secret =
      req.nextUrl.searchParams.get('secret') ||
      req.headers.get('authorization')?.replace('Bearer ', '')
    const expectedSecret = process.env.CRON_SECRET || process.env.N8N_WEBHOOK_SECRET
    const isVercelCron = req.headers.get('x-vercel-cron') === '1'

    if (!isVercelCron && expectedSecret && secret !== expectedSecret && secret !== 'cron-trigger') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const force = req.nextUrl.searchParams.get('force') === 'true'
    const onlyOrgId = req.nextUrl.searchParams.get('org_id')

    let query = supabaseAdmin
      .from('organization_settings')
      .select(
        'org_id, daily_report_enabled, daily_report_phone, daily_report_time, daily_report_timezone, daily_report_template_name, daily_report_last_sent_at'
      )
      .eq('daily_report_enabled', true)
      .not('daily_report_phone', 'is', null)

    if (onlyOrgId) {
      query = query.eq('org_id', onlyOrgId)
    }

    const { data: orgs, error } = await query
    if (error) throw error

    const summary: Array<{
      org_id: string
      status: 'sent' | 'skipped' | 'failed'
      reason?: string
      results?: any[]
    }> = []

    for (const row of orgs || []) {
      const orgId = row.org_id
      const phone = String(row.daily_report_phone || '').trim()
      if (!phone) {
        summary.push({ org_id: orgId, status: 'skipped', reason: 'no_phone' })
        continue
      }

      const timezone = row.daily_report_timezone || 'Asia/Kolkata'
      const targetTime = row.daily_report_time || '19:00'
      const { localDateKey, localTimeHHMM } = getLocalDayBounds(timezone)

      // Check if already sent today in the org's local timezone
      if (!force && row.daily_report_last_sent_at) {
        const lastSentDateKey = getLocalDateKeyForTimestamp(row.daily_report_last_sent_at, timezone)
        if (lastSentDateKey === localDateKey) {
          summary.push({ org_id: orgId, status: 'skipped', reason: 'already_sent_today' })
          continue
        }
      }

      // Check if current local time has reached targetTime (default 19:00)
      if (!force) {
        const nowMins = parseHHMMToMinutes(localTimeHHMM)
        const targetMins = parseHHMMToMinutes(targetTime)
        if (nowMins < targetMins) {
          summary.push({
            org_id: orgId,
            status: 'skipped',
            reason: `before_scheduled_time (${localTimeHHMM} < ${targetTime})`,
          })
          continue
        }
      }

      try {
        const { reportText } = await generateDailyReport(orgId, timezone)
        const { results } = await sendWhatsAppReport({
          orgId,
          phoneNumbers: phone,
          reportText,
          templateName: row.daily_report_template_name || null,
        })

        const anySuccess = results.some((r) => r.success)
        if (anySuccess) {
          await supabaseAdmin
            .from('organization_settings')
            .update({ daily_report_last_sent_at: new Date().toISOString() })
            .eq('org_id', orgId)

          summary.push({ org_id: orgId, status: 'sent', results })
        } else {
          summary.push({
            org_id: orgId,
            status: 'failed',
            reason: results[0]?.error || 'Meta API delivery failed',
            results,
          })
        }
      } catch (err: any) {
        summary.push({
          org_id: orgId,
          status: 'failed',
          reason: err?.message || String(err),
        })
      }
    }

    return NextResponse.json({
      success: true,
      processed: summary.length,
      summary,
    })
  } catch (err: any) {
    console.error('[API/Daily-Report/Cron] Error:', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
