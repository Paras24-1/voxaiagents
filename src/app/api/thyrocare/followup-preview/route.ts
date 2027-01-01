import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import {
  isThyrocareOrgId,
  getDefaultBotSettings,
  normalizePlanCatalog,
} from '@/lib/thyrocareConfig'

export const dynamic = 'force-dynamic'

const BOOKED_STAGES = new Set(['BOOKED', 'CONFIRMED', 'COMPLETED', 'CLOSED', 'LOST', 'CANCELLED'])
const BOOKED_STATES = new Set(['BOOKED', 'CONFIRMED', 'PICK_DATE', 'PICK_SLOT', 'CONFIRM_SUMMARY', 'COLLECT'])
const FORM_SENT_STATES = new Set(['FORM_SENT'])
const WINDOW_MS = 23.5 * 3600 * 1000

function istDay(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

function parseMeta(raw: any): Record<string, any> {
  if (!raw) return {}
  if (typeof raw === 'string') {
    try {
      const p = JSON.parse(raw)
      return p && typeof p === 'object' ? p : {}
    } catch {
      return {}
    }
  }
  return typeof raw === 'object' ? raw : {}
}

export async function GET(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const now = new Date()
    const nowMs = now.getTime()
    const todayIst = istDay(now)
    const sinceIso = new Date(nowMs - 7 * 86400000).toISOString()

    const [settingsRes, leadsRows, convsRows] = await Promise.all([
      supabaseAdmin
        .from('thyrocare_bot_settings')
        .select('*')
        .eq('org_id', profile.orgId)
        .maybeSingle(),
      (async () => {
        const all: any[] = []
        const PAGE = 1000
        for (let from = 0; from < 20000; from += PAGE) {
          const { data, error } = await supabaseAdmin
            .from('leads')
            .select('phone_number, name, stage, metadata, created_at')
            .eq('org_id', profile.orgId)
            .gte('created_at', sinceIso)
            .order('created_at', { ascending: false })
            .range(from, from + PAGE - 1)
          if (error) throw error
          if (!data || data.length === 0) break
          all.push(...data)
          if (data.length < PAGE) break
        }
        return all
      })(),
      (async () => {
        const all: any[] = []
        const PAGE = 1000
        for (let from = 0; from < 30000; from += PAGE) {
          const { data, error } = await supabaseAdmin
            .from('conversations')
            .select('phone_number, ai_mode, is_blocked, stage, last_incoming_message_at, updated_at')
            .eq('org_id', profile.orgId)
            .order('updated_at', { ascending: false })
            .range(from, from + PAGE - 1)
          if (error) throw error
          if (!data || data.length === 0) break
          all.push(...data)
          if (data.length < PAGE) break
        }
        return all
      })(),
    ])

    const defaults = getDefaultBotSettings(profile.orgId)
    const settings = settingsRes.data && !settingsRes.error
      ? { ...defaults, ...settingsRes.data, plan_catalog: normalizePlanCatalog(settingsRes.data.plan_catalog) }
      : defaults

    const convByPhone = new Map<string, any>()
    for (const c of convsRows) {
      const p = String(c.phone_number || '').replace(/\D/g, '')
      if (p) {
        if (!convByPhone.has(p)) convByPhone.set(p, c)
        const l10 = p.slice(-10)
        if (l10.length === 10 && !convByPhone.has(l10)) convByPhone.set(l10, c)
      }
    }

    const counts: Record<string, number> = {
      eligible_unbooked: 0,
      eligible_form_sent: 0,
      skipped_booked: 0,
      skipped_optout: 0,
      skipped_blocked: 0,
      skipped_human_mode: 0,
      skipped_outside_24h: 0,
      skipped_active_buffer: 0,
      skipped_already_sent_today: 0,
      skipped_max_cap: 0,
      skipped_unserviceable: 0,
    }

    const sampleEligible: Array<{
      phone: string
      name: string
      kind: 'unbooked' | 'form_sent'
      st: string
      plan: number
      daily_count: number
      last_user_age_h: number
    }> = []

    const minGapMs = (settings.followup_min_gap_minutes || 0) * 60000

    for (const row of leadsRows) {
      const phone = String(row.phone_number || '').replace(/\D/g, '')
      if (!phone) continue
      const md = parseMeta(row.metadata)
      const fs = md.fs && typeof md.fs === 'object' ? md.fs : {}
      const conv = convByPhone.get(phone) || convByPhone.get(phone.slice(-10)) || null

      const stageUpper = String(row.stage || conv?.stage || '').trim().toUpperCase()
      const st = String(fs.st || '').trim().toUpperCase()

      if (fs.optout || md.opt_out === 'yes') {
        counts.skipped_optout++
        continue
      }
      if (conv?.is_blocked) {
        counts.skipped_blocked++
        continue
      }
      if (BOOKED_STAGES.has(stageUpper) || BOOKED_STATES.has(st) || fs.booked === true || md.booking_confirmed === 'yes') {
        counts.skipped_booked++
        continue
      }
      if (fs.serviceable === 'no') {
        counts.skipped_unserviceable++
        continue
      }
      // Fail-closed: if skipping human mode, require an explicit conversation row with ai_mode === true
      if (settings.followup_skip_human_mode && (!conv || conv.ai_mode !== true)) {
        counts.skipped_human_mode++
        continue
      }
      if (md.handoff_required === 'yes' && md.handoff_type === 'hard') {
        counts.skipped_human_mode++
        continue
      }

      const lastCustStr = md.last_message_at || conv?.last_incoming_message_at || row.created_at
      const lastCustMs = Date.parse(lastCustStr || '')
      if (!Number.isFinite(lastCustMs)) {
        counts.skipped_outside_24h++
        continue
      }
      const ageMs = nowMs - lastCustMs
      if (settings.followup_mode === 'free_form' && ageMs > WINDOW_MS) {
        counts.skipped_outside_24h++
        continue
      }
      if (minGapMs > 0 && ageMs < minGapMs) {
        counts.skipped_active_buffer++
        continue
      }

      const dailyCount = parseInt(String(md.daily_fu_count ?? 0), 10) || 0
      const lastFuDate = String(md.daily_fu_last_date || '')
      if (lastFuDate === todayIst) {
        counts.skipped_already_sent_today++
        continue
      }
      if (dailyCount >= settings.followup_max_per_lead) {
        counts.skipped_max_cap++
        continue
      }

      const isFormSent = FORM_SENT_STATES.has(st) || Boolean(fs.formSent)
      if (isFormSent) counts.eligible_form_sent++
      else counts.eligible_unbooked++

      if (sampleEligible.length < 25) {
        sampleEligible.push({
          phone,
          name: row.name || md.name || '',
          kind: isFormSent ? 'form_sent' : 'unbooked',
          st: st || 'NEW',
          plan: Number(fs.plan) || 0,
          daily_count: dailyCount,
          last_user_age_h: Math.round((ageMs / 3600000) * 10) / 10,
        })
      }
    }

    return NextResponse.json({
      todayIst,
      followup_enabled: settings.followup_enabled,
      followup_mode: settings.followup_mode,
      followup_time_ist: settings.followup_time_ist,
      followup_max_per_lead: settings.followup_max_per_lead,
      totalScanned: leadsRows.length,
      conversationsLoaded: convsRows.length,
      counts,
      sampleEligible,
    })
  } catch (err: any) {
    console.error('[thyrocare/followup-preview GET]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
