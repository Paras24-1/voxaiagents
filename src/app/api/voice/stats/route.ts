import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId, resolveVoiceOrgId } from '@/lib/supabase'
import { getEffectiveCallDuration, VOICE_RATE_PER_MINUTE, VOICE_DURATION_BUFFER_SECONDS } from '@/lib/constants'

export async function GET(req: NextRequest) {
  console.log('[API/Voice/Stats] GET request received');
  try {
    const orgId = await getOrgId(req)
    console.log('[API/Voice/Stats] Resolved primary orgId:', orgId);
    if (!orgId) {
      console.warn('[API/Voice/Stats] Unauthorized: Failed to resolve orgId from request');
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const voiceOrgId = await resolveVoiceOrgId(orgId)

    // Retrieve the wallet balance from voice_organizations
    let voiceWalletCredits = 0.00
    const { data: voiceOrgData, error: voiceOrgError } = await supabaseAdmin
      .from('voice_organizations')
      .select('wallet_balance')
      .eq('id', voiceOrgId)
      .maybeSingle()

    if (voiceOrgError) {
      console.warn('[API/Voice/Stats] Failed to fetch wallet balance from voice_organizations:', voiceOrgError.message)
    } else {
      voiceWalletCredits = voiceOrgData?.wallet_balance ? Number(voiceOrgData.wallet_balance) : 0.00
    }

    console.log('[API/Voice/Stats] Successfully resolved voiceOrgId:', voiceOrgId, 'voice wallet balance:', voiceWalletCredits)

    const { searchParams } = new URL(req.url)
    const timeRange = searchParams.get('timeRange') || '7d'

    // Determine time filter
    const now = new Date()
    const daysBack = timeRange === '24h' ? 1 : timeRange === '7d' ? 7 : 30
    const since = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000).toISOString()

    // 1. Get EXACT total call count
    const { count: exactTotalCalls, error: countError } = await supabaseAdmin
      .from('call_logs')
      .select('*', { count: 'exact', head: true })
      .eq('organization_id', voiceOrgId)
      .gte('created_at', since)

    if (countError) {
      console.error('[API/Voice/Stats] Error querying exact call logs count:', countError)
      throw countError
    }

    console.log(`[API/Voice/Stats] Exact total calls count: ${exactTotalCalls} for voiceOrgId: ${voiceOrgId}`)

    // 2. Fetch all logs for duration and cost totals (AI + Human + 15s buffer per call)
    const { data: allBilling, error: billingError } = await supabaseAdmin
      .from('call_logs')
      .select('duration_seconds, cost, lead_details')
      .eq('organization_id', voiceOrgId)

    if (billingError) throw billingError

    const billingArr = allBilling || []
    let totalDurationSeconds = 0
    let totalAiSeconds = 0
    let totalHumanSeconds = 0
    let answeredCount = 0

    for (const l of billingArr) {
      const dur = getEffectiveCallDuration(l.duration_seconds, l.lead_details)
      totalDurationSeconds += dur.bufferedTotalSeconds
      totalAiSeconds += dur.aiSeconds
      totalHumanSeconds += dur.humanSeconds
      if (dur.rawTotalSeconds > 0) answeredCount++
    }

    const totalMinutes = totalDurationSeconds / 60
    const avgDuration = answeredCount > 0
      ? Math.round(totalDurationSeconds / answeredCount)
      : (billingArr.length > 0 ? Math.round(totalDurationSeconds / billingArr.length) : 0)

    // Wallet calculations: 100 free calling minutes, overage at ₹3.5/min
    const freeMinutesLimit = 100
    const freeMinutesUsed = Math.min(totalMinutes, freeMinutesLimit)
    const overageMinutes = Math.max(0, totalMinutes - freeMinutesLimit)
    const overageRate = VOICE_RATE_PER_MINUTE
    const creditsConsumed = overageMinutes * overageRate
    const remainingBalance = voiceWalletCredits - creditsConsumed

    return NextResponse.json({
      totalCalls: exactTotalCalls || 0,
      totalMinutes: Number(totalMinutes.toFixed(2)),
      totalAiMinutes: Number((totalAiSeconds / 60).toFixed(2)),
      totalHumanMinutes: Number((totalHumanSeconds / 60).toFixed(2)),
      bufferSecondsPerCall: VOICE_DURATION_BUFFER_SECONDS,
      minutesLimit: freeMinutesLimit,
      avgDuration,
      totalCost: Number(creditsConsumed.toFixed(2)),
      wallet: {
        voice_wallet_credits: Number(voiceWalletCredits.toFixed(2)),
        free_minutes_allowance: freeMinutesLimit,
        free_minutes_used: Number(freeMinutesUsed.toFixed(2)),
        overage_minutes: Number(overageMinutes.toFixed(2)),
        overage_rate: overageRate,
        credits_consumed: Number(creditsConsumed.toFixed(2)),
        remaining_balance: Number(remainingBalance.toFixed(2))
      }
    })
  } catch (err: any) {
    const error = err?.message || err?.details || String(err) || 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
