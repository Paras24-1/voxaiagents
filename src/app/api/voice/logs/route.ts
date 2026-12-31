import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId, resolveVoiceOrgId } from '@/lib/supabase'

export async function GET(req: NextRequest) {
  console.log('[API/Voice/Logs] GET request received')
  try {
    const orgId = await getOrgId(req)
    if (!orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const voiceOrgId = await resolveVoiceOrgId(orgId)
    const { searchParams } = new URL(req.url)
    const limit = parseInt(searchParams.get('limit') || '50')

    const { data, error } = await supabaseAdmin
      .from('call_logs')
      .select('*, agents(name)')
      .eq('organization_id', voiceOrgId)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) {
      console.error('[API/Voice/Logs] Error querying call logs:', error)
      throw error
    }

    const logs = data || []

    // On-demand backfill for any Plivo calls missing recording_url
    const plivoId = process.env.PLIVO_AUTH_ID
    const plivoToken = process.env.PLIVO_AUTH_TOKEN
    if (plivoId && plivoToken) {
      const missing = logs.filter((l: any) => l.call_sid && !l.recording_url && (l.duration_seconds || 0) > 0).slice(0, 5)
      if (missing.length > 0) {
        const authHeader = 'Basic ' + Buffer.from(`${plivoId}:${plivoToken}`).toString('base64')
        await Promise.all(
          missing.map(async (row: any) => {
            try {
              const r = await fetch(`https://api.plivo.com/v1/Account/${plivoId}/Recording/?call_uuid=${encodeURIComponent(row.call_sid)}`, {
                headers: { Authorization: authHeader },
              })
              if (r.ok) {
                const json = await r.json()
                const recUrl = json?.objects?.[0]?.recording_url
                if (recUrl) {
                  row.recording_url = recUrl
                  await supabaseAdmin.from('call_logs').update({ recording_url: recUrl }).eq('id', row.id)
                }
              }
            } catch {}
          })
        )
      }
    }

    return NextResponse.json(logs)
  } catch (err: any) {
    const error = err?.message || err?.details || String(err) || 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}

// PATCH: Update callback_resolved on a call log's lead_details (and matching lead in public.leads)
export async function PATCH(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id, callback_resolved } = await req.json()
    if (!id) return NextResponse.json({ error: 'Missing call log id' }, { status: 400 })

    const voiceOrgId = await resolveVoiceOrgId(orgId)
    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('call_logs')
      .select('id, from_phone_number, lead_details')
      .eq('id', id)
      .eq('organization_id', voiceOrgId)
      .maybeSingle()

    if (fetchErr || !existing) {
      return NextResponse.json({ error: 'Call log not found' }, { status: 404 })
    }

    const updatedDetails = {
      ...(existing.lead_details || {}),
      callback_resolved: Boolean(callback_resolved),
    }

    const { error: updErr } = await supabaseAdmin
      .from('call_logs')
      .update({ lead_details: updatedDetails })
      .eq('id', id)

    if (updErr) throw updErr

    // Also sync callback_resolved to matching lead in public.leads if present
    const digits = String(existing.from_phone_number || '').replace(/\D/g, '').slice(-10)
    if (digits.length >= 7) {
      const { data: leadRow } = await supabaseAdmin
        .from('leads')
        .select('id, metadata')
        .eq('org_id', orgId)
        .ilike('phone_number', `%${digits}`)
        .limit(1)
        .maybeSingle()
      if (leadRow) {
        const meta = typeof leadRow.metadata === 'object' && leadRow.metadata ? leadRow.metadata : {}
        await supabaseAdmin
          .from('leads')
          .update({ metadata: { ...meta, callback_resolved: Boolean(callback_resolved) } })
          .eq('id', leadRow.id)
      }
    }

    return NextResponse.json({ success: true, lead_details: updatedDetails })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
