import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId, resolveVoiceOrgId } from '@/lib/supabase'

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

    console.log(`[API/Voice/Logs] Successfully fetched ${data?.length || 0} call logs for voiceOrgId: ${voiceOrgId}`);
    return NextResponse.json(data || [])
  } catch (err: any) {
    const error = err?.message || err?.details || String(err) || 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
