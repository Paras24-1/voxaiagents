import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId, resolveVoiceOrgId } from '@/lib/supabase'
import { getEffectiveCallDuration } from '@/lib/constants'

export async function GET(req: NextRequest) {
  console.log('[API/Voice/Logs] GET request received');
  try {
    const orgId = await getOrgId(req)
    console.log('[API/Voice/Logs] Resolved primary orgId:', orgId);
    if (!orgId) {
      console.warn('[API/Voice/Logs] Unauthorized: Failed to resolve orgId from request');
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const voiceOrgId = await resolveVoiceOrgId(orgId)
    console.log('[API/Voice/Logs] Resolved voiceOrgId:', voiceOrgId);

    const { searchParams } = new URL(req.url)
    const limit = parseInt(searchParams.get('limit') || '50')

    const { data, error } = await supabaseAdmin
      .from('call_logs')
      .select('*, agents(name)')
      .eq('organization_id', voiceOrgId)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) {
      console.error('[API/Voice/Logs] Error querying call logs:', error);
      throw error
    }

    const enriched = (data || []).map((log: any) => {
      const dur = getEffectiveCallDuration(log.duration_seconds, log.lead_details)
      return {
        ...log,
        raw_duration_seconds: dur.rawTotalSeconds,
        ai_duration_seconds: dur.aiSeconds,
        human_duration_seconds: dur.humanSeconds,
        duration_seconds: dur.bufferedTotalSeconds,
      }
    })

    console.log(`[API/Voice/Logs] Successfully fetched ${enriched.length} call logs for voiceOrgId: ${voiceOrgId}`);
    return NextResponse.json(enriched)
  } catch (err: any) {
    const error = err?.message || err?.details || String(err) || 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
