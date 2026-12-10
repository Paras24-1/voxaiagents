import { NextRequest, NextResponse } from 'next/server'
import { getOrgId } from '@/lib/supabase'
import { getMetaAdsConfig, metaGraphFetch, normalizeAccountId, parseMetaError } from '@/lib/metaAds'

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const config = await getMetaAdsConfig(orgId)
    if (!config.accessToken) {
      return NextResponse.json({ error: 'Meta Ads is not connected' }, { status: 400 })
    }

    const { searchParams } = new URL(req.url)
    const type = searchParams.get('type') || 'pages'
    const q = (searchParams.get('q') || '').trim()
    const rawAccountId = searchParams.get('accountId') || config.accountId

    if (type === 'pages') {
      const res = await metaGraphFetch<{ data?: any[] }>(
        '/me/accounts?fields=id,name,picture{url}&limit=50',
        config.accessToken
      )
      if (!res.ok) {
        return NextResponse.json(
          { error: parseMetaError(res.data, 'Failed to fetch Facebook Pages') },
          { status: res.status || 400 }
        )
      }
      return NextResponse.json({
        pages: (res.data?.data || []).map((p) => ({
          id: p.id,
          name: p.name,
          picture: p.picture?.data?.url || null,
        })),
      })
    }

    if (type === 'pixels') {
      if (!rawAccountId) {
        return NextResponse.json({ error: 'accountId is required' }, { status: 400 })
      }
      const accountId = normalizeAccountId(rawAccountId)
      const res = await metaGraphFetch<{ data?: any[] }>(
        `/${accountId}/adspixels?fields=id,name&limit=25`,
        config.accessToken
      )
      if (!res.ok) {
        return NextResponse.json(
          { error: parseMetaError(res.data, 'Failed to fetch Ad Pixels') },
          { status: res.status || 400 }
        )
      }
      return NextResponse.json({ pixels: res.data?.data || [] })
    }

    if (type === 'interests') {
      if (!q) return NextResponse.json({ interests: [] })
      const res = await metaGraphFetch<{ data?: any[] }>(
        `/search?type=adinterest&q=${encodeURIComponent(q)}&limit=15`,
        config.accessToken
      )
      if (!res.ok) {
        return NextResponse.json(
          { error: parseMetaError(res.data, 'Failed to search interests') },
          { status: res.status || 400 }
        )
      }
      return NextResponse.json({
        interests: (res.data?.data || []).map((i) => ({
          id: i.id,
          name: i.name,
          audience_size_lower_bound: i.audience_size_lower_bound,
          audience_size_upper_bound: i.audience_size_upper_bound,
        })),
      })
    }

    return NextResponse.json({ error: 'Unsupported asset type' }, { status: 400 })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
