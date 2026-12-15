import { NextRequest, NextResponse } from 'next/server'
import { getOrgId, getUserProfile } from '@/lib/supabase'
import { getMetaAdsConfig, metaGraphFetch, parseMetaError } from '@/lib/metaAds'

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const config = await getMetaAdsConfig(orgId)
    if (!config.accessToken) {
      return NextResponse.json({ error: 'Meta is not connected' }, { status: 400 })
    }

    const { searchParams } = new URL(req.url)
    const pageId = (searchParams.get('pageId') || '').trim()
    const igId = (searchParams.get('instagramAccountId') || '').trim()
    const userToken = config.accessToken

    let facebookPosts: any[] = []
    let instagramPosts: any[] = []
    let fbError: string | null = null
    let igError: string | null = null

    const tasks: Promise<void>[] = []

    if (pageId) {
      tasks.push(
        (async () => {
          const pageTokenRes = await metaGraphFetch<{ access_token?: string }>(
            `/${encodeURIComponent(pageId)}?fields=access_token`,
            userToken
          )
          const pageToken = pageTokenRes.data?.access_token || userToken

          const fbFields =
            'id,message,created_time,full_picture,permalink_url,shares,likes.summary(true),comments.summary(true)'
          const fbRes = await metaGraphFetch<{ data?: any[] }>(
            `/${encodeURIComponent(pageId)}/posts?fields=${encodeURIComponent(fbFields)}&limit=25`,
            pageToken
          )

          if (!fbRes.ok) {
            fbError = parseMetaError(fbRes.data, 'Failed to fetch Facebook Page posts')
          } else {
            facebookPosts = (fbRes.data?.data || []).map((p) => ({
              id: p.id,
              platform: 'facebook',
              caption: p.message || '',
              mediaUrl: p.full_picture || null,
              mediaType: p.full_picture ? 'IMAGE' : 'TEXT',
              permalink: p.permalink_url || null,
              createdAt: p.created_time,
              likes: p.likes?.summary?.total_count ?? 0,
              comments: p.comments?.summary?.total_count ?? 0,
              shares: p.shares?.count ?? 0,
            }))
          }
        })()
      )
    }

    if (igId) {
      tasks.push(
        (async () => {
          const igFields =
            'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count'
          const igRes = await metaGraphFetch<{ data?: any[] }>(
            `/${encodeURIComponent(igId)}/media?fields=${encodeURIComponent(igFields)}&limit=25`,
            userToken
          )

          if (!igRes.ok) {
            igError = parseMetaError(igRes.data, 'Failed to fetch Instagram posts')
          } else {
            instagramPosts = (igRes.data?.data || []).map((m) => ({
              id: m.id,
              platform: 'instagram',
              caption: m.caption || '',
              mediaUrl: m.media_type === 'VIDEO' ? m.thumbnail_url || m.media_url : m.media_url,
              videoUrl: m.media_type === 'VIDEO' ? m.media_url : null,
              mediaType: m.media_type || 'IMAGE',
              permalink: m.permalink || null,
              createdAt: m.timestamp,
              likes: m.like_count ?? 0,
              comments: m.comments_count ?? 0,
              shares: 0,
            }))
          }
        })()
      )
    }

    await Promise.all(tasks)

    return NextResponse.json({
      facebookPosts,
      instagramPosts,
      fbError,
      igError,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (profile.role !== 'admin' && profile.role !== 'owner') {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }

    const config = await getMetaAdsConfig(profile.orgId)
    if (!config.accessToken) {
      return NextResponse.json({ error: 'Meta is not connected' }, { status: 400 })
    }

    const { searchParams } = new URL(req.url)
    const postId = (searchParams.get('postId') || '').trim()
    const pageId = (searchParams.get('pageId') || '').trim()

    if (!postId) {
      return NextResponse.json({ error: 'postId is required' }, { status: 400 })
    }

    let token = config.accessToken
    if (pageId) {
      const pageTokenRes = await metaGraphFetch<{ access_token?: string }>(
        `/${encodeURIComponent(pageId)}?fields=access_token`,
        config.accessToken
      )
      if (pageTokenRes.data?.access_token) {
        token = pageTokenRes.data.access_token
      }
    }

    const delRes = await metaGraphFetch<{ success?: boolean }>(
      `/${encodeURIComponent(postId)}`,
      token,
      { method: 'DELETE' }
    )

    if (!delRes.ok) {
      return NextResponse.json(
        { error: parseMetaError(delRes.data, 'Failed to delete post') },
        { status: delRes.status || 400 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
