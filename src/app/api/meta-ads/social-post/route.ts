import { NextRequest, NextResponse } from 'next/server'
import { getUserProfile } from '@/lib/supabase'
import { getMetaAdsConfig, metaGraphFetch, parseMetaError } from '@/lib/metaAds'

interface SocialPostPayload {
  pageId: string
  instagramAccountId?: string
  platforms: Array<'facebook' | 'instagram'>
  mediaType: 'text' | 'image' | 'video'
  message: string
  mediaUrl?: string
  link?: string
}

async function waitForIgContainer(creationId: string, token: string): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const statusRes = await metaGraphFetch<{ status_code?: string; status?: string }>(
      `/${encodeURIComponent(creationId)}?fields=status_code,status`,
      token
    )
    const code = statusRes.data?.status_code
    if (code === 'FINISHED') return
    if (code === 'ERROR' || code === 'EXPIRED') {
      throw new Error(`Instagram media processing failed (${statusRes.data?.status || code})`)
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
}

export async function POST(req: NextRequest) {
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

    const body: SocialPostPayload = await req.json()
    const platforms = Array.isArray(body.platforms) ? body.platforms : []
    if (platforms.length === 0) {
      return NextResponse.json({ error: 'Select at least one platform (Facebook or Instagram)' }, { status: 400 })
    }

    if (platforms.includes('facebook') && !body.pageId?.trim()) {
      return NextResponse.json({ error: 'Facebook Page is required' }, { status: 400 })
    }
    if (platforms.includes('instagram')) {
      if (!body.instagramAccountId?.trim()) {
        return NextResponse.json(
          { error: 'Linked Instagram Business Account is required for Instagram posting' },
          { status: 400 }
        )
      }
      if (!body.mediaUrl?.trim()) {
        return NextResponse.json(
          { error: 'Instagram requires an image or video (text-only posts are not supported)' },
          { status: 400 }
        )
      }
    }

    const results: Record<string, { success: boolean; id?: string; error?: string }> = {}
    const userToken = config.accessToken

    // 1. Publish to Facebook Page
    if (platforms.includes('facebook')) {
      try {
        const pageId = body.pageId.trim()
        // Exchange/fetch Page Access Token for reliable Page publishing
        const pageTokenRes = await metaGraphFetch<{ access_token?: string }>(
          `/${encodeURIComponent(pageId)}?fields=access_token`,
          userToken
        )
        const pageToken = pageTokenRes.data?.access_token || userToken

        let fbRes: { ok: boolean; data: any }
        if (body.mediaType === 'image' && body.mediaUrl?.trim()) {
          const params = new URLSearchParams({
            url: body.mediaUrl.trim(),
            caption: body.message?.trim() || '',
          })
          fbRes = await metaGraphFetch(`/${encodeURIComponent(pageId)}/photos`, pageToken, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
          })
        } else if (body.mediaType === 'video' && body.mediaUrl?.trim()) {
          const params = new URLSearchParams({
            file_url: body.mediaUrl.trim(),
            description: body.message?.trim() || '',
          })
          fbRes = await metaGraphFetch(`/${encodeURIComponent(pageId)}/videos`, pageToken, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
          })
        } else {
          const params = new URLSearchParams({
            message: body.message?.trim() || '',
          })
          if (body.link?.trim()) params.set('link', body.link.trim())
          fbRes = await metaGraphFetch(`/${encodeURIComponent(pageId)}/feed`, pageToken, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
          })
        }

        if (!fbRes.ok || !fbRes.data?.id) {
          results.facebook = {
            success: false,
            error: parseMetaError(fbRes.data, 'Failed to publish to Facebook Page'),
          }
        } else {
          results.facebook = { success: true, id: fbRes.data.post_id || fbRes.data.id }
        }
      } catch (err: any) {
        results.facebook = { success: false, error: err.message || 'Facebook post failed' }
      }
    }

    // 2. Publish to Instagram Business Account
    if (platforms.includes('instagram')) {
      try {
        const igId = body.instagramAccountId!.trim()
        const containerParams = new URLSearchParams({
          caption: body.message?.trim() || '',
        })

        if (body.mediaType === 'video') {
          containerParams.set('media_type', 'REELS')
          containerParams.set('video_url', body.mediaUrl!.trim())
        } else {
          containerParams.set('image_url', body.mediaUrl!.trim())
        }

        const containerRes = await metaGraphFetch<{ id?: string }>(
          `/${encodeURIComponent(igId)}/media`,
          userToken,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: containerParams.toString(),
          }
        )

        if (!containerRes.ok || !containerRes.data?.id) {
          results.instagram = {
            success: false,
            error: parseMetaError(containerRes.data, 'Failed to create Instagram media container'),
          }
        } else {
          const creationId = containerRes.data.id
          if (body.mediaType === 'video') {
            await waitForIgContainer(creationId, userToken)
          }

          const publishParams = new URLSearchParams({ creation_id: creationId })
          const publishRes = await metaGraphFetch<{ id?: string }>(
            `/${encodeURIComponent(igId)}/media_publish`,
            userToken,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: publishParams.toString(),
            }
          )

          if (!publishRes.ok || !publishRes.data?.id) {
            results.instagram = {
              success: false,
              error: parseMetaError(publishRes.data, 'Failed to publish Instagram media'),
            }
          } else {
            results.instagram = { success: true, id: publishRes.data.id }
          }
        }
      } catch (err: any) {
        results.instagram = { success: false, error: err.message || 'Instagram post failed' }
      }
    }

    const anySuccess = Object.values(results).some((r) => r.success)
    return NextResponse.json({ success: anySuccess, results }, { status: anySuccess ? 200 : 400 })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
