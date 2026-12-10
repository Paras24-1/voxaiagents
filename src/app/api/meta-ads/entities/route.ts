import { NextRequest, NextResponse } from 'next/server'
import { getUserProfile } from '@/lib/supabase'
import { getMetaAdsConfig, metaGraphFetch, parseMetaError } from '@/lib/metaAds'

export async function PATCH(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (profile.role !== 'admin' && profile.role !== 'owner') {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }

    const config = await getMetaAdsConfig(profile.orgId)
    if (!config.accessToken) {
      return NextResponse.json({ error: 'Meta Ads is not connected' }, { status: 400 })
    }

    const body = await req.json()
    const { entityId, status, dailyBudget, lifetimeBudget } = body

    if (!entityId) {
      return NextResponse.json({ error: 'entityId is required' }, { status: 400 })
    }

    const params = new URLSearchParams()
    if (status === 'ACTIVE' || status === 'PAUSED') {
      params.set('status', status)
    }
    if (dailyBudget !== undefined && dailyBudget !== null && Number(dailyBudget) > 0) {
      params.set('daily_budget', String(Math.round(Number(dailyBudget) * 100)))
    }
    if (lifetimeBudget !== undefined && lifetimeBudget !== null && Number(lifetimeBudget) > 0) {
      params.set('lifetime_budget', String(Math.round(Number(lifetimeBudget) * 100)))
    }

    if (Array.from(params.keys()).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
    }

    const res = await metaGraphFetch<{ success?: boolean }>(
      `/${encodeURIComponent(entityId)}`,
      config.accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      }
    )

    if (!res.ok) {
      return NextResponse.json(
        { error: parseMetaError(res.data, 'Failed to update Meta Ads entity') },
        { status: res.status || 400 }
      )
    }

    return NextResponse.json({ success: true, data: res.data })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
