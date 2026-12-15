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
      const pageMap = new Map<
        string,
        {
          id: string
          name: string
          picture: string | null
          instagram_account: { id: string; username: string; profile_picture_url?: string | null } | null
        }
      >()
      const addPages = (list?: any[]) => {
        if (!Array.isArray(list)) return
        for (const p of list) {
          if (p?.id) {
            const existing = pageMap.get(p.id)
            const ig = p.instagram_business_account
              ? {
                  id: p.instagram_business_account.id,
                  username: p.instagram_business_account.username || p.instagram_business_account.id,
                  profile_picture_url: p.instagram_business_account.profile_picture_url || null,
                }
              : existing?.instagram_account || null

            pageMap.set(p.id, {
              id: p.id,
              name: p.name || existing?.name || p.id,
              picture: p.picture?.data?.url || existing?.picture || null,
              instagram_account: ig,
            })
          }
        }
      }

      const pageFields = 'id,name,picture{url},instagram_business_account{id,username,profile_picture_url}'
      const errors: string[] = []

      // 1. Try Ad Account promote_pages (works with ads_read/ads_management & System Users)
      // 2. Try /me/accounts (works for User tokens with pages_show_list)
      const requests: Promise<void>[] = [
        metaGraphFetch<{ data?: any[] }>(
          `/me/accounts?fields=${encodeURIComponent(pageFields)}&limit=50`,
          config.accessToken
        ).then((res) => {
          if (res.ok) addPages(res.data?.data)
          else errors.push(parseMetaError(res.data, 'me/accounts failed'))
        }),
      ]

      if (rawAccountId) {
        const accountId = normalizeAccountId(rawAccountId)
        requests.push(
          metaGraphFetch<{ data?: any[] }>(
            `/${accountId}/promote_pages?fields=${encodeURIComponent(pageFields)}&limit=50`,
            config.accessToken
          ).then((res) => {
            if (res.ok) addPages(res.data?.data)
            else errors.push(parseMetaError(res.data, 'promote_pages failed'))
          })
        )
      }

      await Promise.all(requests)

      // 3. Fallback: check Business Portfolio owned_pages / client_pages if still empty
      if (pageMap.size === 0) {
        const bizRes = await metaGraphFetch<{ data?: any[] }>(
          '/me/businesses?fields=id,name&limit=10',
          config.accessToken
        )
        if (bizRes.ok && Array.isArray(bizRes.data?.data)) {
          await Promise.all(
            bizRes.data.data.slice(0, 5).map(async (biz) => {
              const [owned, client] = await Promise.all([
                metaGraphFetch<{ data?: any[] }>(
                  `/${biz.id}/owned_pages?fields=${encodeURIComponent(pageFields)}&limit=25`,
                  config.accessToken!
                ),
                metaGraphFetch<{ data?: any[] }>(
                  `/${biz.id}/client_pages?fields=${encodeURIComponent(pageFields)}&limit=25`,
                  config.accessToken!
                ),
              ])
              if (owned.ok) addPages(owned.data?.data)
              if (client.ok) addPages(client.data?.data)
            })
          )
        }
      }

      return NextResponse.json({
        pages: Array.from(pageMap.values()),
        ...(pageMap.size === 0 && errors.length > 0 ? { warning: errors[0] } : {}),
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
