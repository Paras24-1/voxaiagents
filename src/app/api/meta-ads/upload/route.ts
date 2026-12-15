import { NextRequest, NextResponse } from 'next/server'
import { getUserProfile } from '@/lib/supabase'
import {
  getMetaAdsConfig,
  META_GRAPH_BASE,
  normalizeAccountId,
  parseMetaError,
} from '@/lib/metaAds'

export async function POST(req: NextRequest) {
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

    const formData = await req.formData()
    const file = formData.get('file') as File | null
    const mediaType = (formData.get('mediaType') as string | null) || ''
    const rawAccountId = (formData.get('accountId') as string | null) || config.accountId

    if (!file) {
      return NextResponse.json({ error: 'Media file is required' }, { status: 400 })
    }
    if (!rawAccountId) {
      return NextResponse.json({ error: 'No Ad Account selected' }, { status: 400 })
    }

    const accountId = normalizeAccountId(rawAccountId)
    const isVideo = mediaType === 'video' || file.type?.startsWith('video/')

    if (isVideo) {
      const metaForm = new FormData()
      metaForm.append('access_token', config.accessToken)
      metaForm.append('title', file.name || 'ad-video.mp4')
      metaForm.append('source', file, file.name || 'ad-video.mp4')

      const res = await fetch(`${META_GRAPH_BASE}/${accountId}/advideos`, {
        method: 'POST',
        body: metaForm,
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.error || !data.id) {
        return NextResponse.json(
          { error: parseMetaError(data, 'Failed to upload video to Meta Ads') },
          { status: res.status || 400 }
        )
      }

      return NextResponse.json({
        type: 'video',
        videoId: data.id,
        name: file.name,
      })
    }

    const metaForm = new FormData()
    metaForm.append('access_token', config.accessToken)
    metaForm.append('filename', file, file.name || 'ad-image.jpg')

    const res = await fetch(`${META_GRAPH_BASE}/${accountId}/adimages`, {
      method: 'POST',
      body: metaForm,
    })

    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.error) {
      return NextResponse.json(
        { error: parseMetaError(data, 'Failed to upload image to Meta Ads') },
        { status: res.status || 400 }
      )
    }

    const imagesObj = data.images || {}
    const firstKey = Object.keys(imagesObj)[0]
    const imageInfo = firstKey ? imagesObj[firstKey] : null

    if (!imageInfo?.hash) {
      return NextResponse.json(
        { error: 'Meta did not return an image hash' },
        { status: 400 }
      )
    }

    return NextResponse.json({
      type: 'image',
      hash: imageInfo.hash,
      url: imageInfo.url || null,
      name: firstKey,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
