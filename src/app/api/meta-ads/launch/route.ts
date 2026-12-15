import { NextRequest, NextResponse } from 'next/server'
import { getUserProfile } from '@/lib/supabase'
import {
  getMetaAdsConfig,
  metaGraphFetch,
  normalizeAccountId,
  parseMetaError,
} from '@/lib/metaAds'

interface LaunchPayload {
  accountId?: string
  campaignName: string
  objective: 'OUTCOME_TRAFFIC' | 'OUTCOME_LEADS' | 'OUTCOME_AWARENESS' | 'OUTCOME_ENGAGEMENT'
  isClickToWhatsApp?: boolean
  specialAdCategories?: string[]
  status: 'ACTIVE' | 'PAUSED'
  dailyBudget: number
  countries: string[]
  ageMin: number
  ageMax: number
  gender?: 'ALL' | 'MEN' | 'WOMEN'
  placements?: 'ALL' | 'FACEBOOK' | 'INSTAGRAM'
  interests?: Array<{ id: string; name: string }>
  pageId: string
  pixelId?: string
  videoId?: string
  imageHash?: string
  imageUrl?: string
  primaryText: string
  headline: string
  description?: string
  destinationUrl?: string
  whatsappNumber?: string
  ctaType: string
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
      return NextResponse.json({ error: 'Meta Ads is not connected' }, { status: 400 })
    }

    const body: LaunchPayload = await req.json()
    const rawAccountId = body.accountId || config.accountId
    if (!rawAccountId) {
      return NextResponse.json({ error: 'No Ad Account selected' }, { status: 400 })
    }

    if (!body.campaignName?.trim()) {
      return NextResponse.json({ error: 'Campaign name is required' }, { status: 400 })
    }
    if (!body.pageId?.trim()) {
      return NextResponse.json({ error: 'Facebook Page ID is required' }, { status: 400 })
    }
    if (!body.dailyBudget || Number(body.dailyBudget) <= 0) {
      return NextResponse.json({ error: 'Valid daily budget is required' }, { status: 400 })
    }
    if (!body.videoId && !body.imageHash && !body.imageUrl?.trim()) {
      return NextResponse.json(
        { error: 'Ad media (image or video) is required' },
        { status: 400 }
      )
    }

    const accountId = normalizeAccountId(rawAccountId)
    const token = config.accessToken
    const launchStatus = body.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED'

    // 1. Create Campaign
    const campaignParams = new URLSearchParams({
      name: body.campaignName.trim(),
      objective: body.objective || 'OUTCOME_TRAFFIC',
      status: launchStatus,
      special_ad_categories: JSON.stringify(body.specialAdCategories || []),
      is_adset_budget_sharing_enabled: 'false',
    })

    const campRes = await metaGraphFetch<{ id?: string }>(
      `/${accountId}/campaigns`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: campaignParams.toString(),
      }
    )

    if (!campRes.ok || !campRes.data?.id) {
      return NextResponse.json(
        {
          step: 'campaign',
          error: parseMetaError(campRes.data, 'Failed to create Meta Campaign'),
        },
        { status: campRes.status || 400 }
      )
    }
    const campaignId = campRes.data.id

    // 2. Create Ad Set
    const targeting: Record<string, any> = {
      geo_locations: {
        countries: body.countries?.length ? body.countries : ['IN'],
      },
      age_min: Math.max(18, Number(body.ageMin) || 18),
      age_max: Math.min(65, Number(body.ageMax) || 65),
    }

    if (body.gender === 'MEN') targeting.genders = [1]
    if (body.gender === 'WOMEN') targeting.genders = [2]
    if (body.placements === 'FACEBOOK') {
      targeting.publisher_platforms = ['facebook']
    } else if (body.placements === 'INSTAGRAM') {
      targeting.publisher_platforms = ['instagram']
    }
    if (body.interests && body.interests.length > 0) {
      targeting.flexible_spec = [
        {
          interests: body.interests.map((i) => ({ id: i.id, name: i.name })),
        },
      ]
    }

    let optimizationGoal = 'LINK_CLICKS'
    if (body.isClickToWhatsApp) {
      optimizationGoal = 'CONVERSATIONS'
    } else if (body.objective === 'OUTCOME_AWARENESS') {
      optimizationGoal = 'REACH'
    } else if (body.objective === 'OUTCOME_ENGAGEMENT') {
      optimizationGoal = 'POST_ENGAGEMENT'
    } else if (body.objective === 'OUTCOME_LEADS' && body.pixelId) {
      optimizationGoal = 'OFFSITE_CONVERSIONS'
    }

    const adsetParams = new URLSearchParams({
      name: `${body.campaignName.trim()} - Ad Set`,
      campaign_id: campaignId,
      daily_budget: String(Math.round(Number(body.dailyBudget) * 100)),
      billing_event: 'IMPRESSIONS',
      optimization_goal: optimizationGoal,
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
      targeting: JSON.stringify(targeting),
      status: launchStatus,
    })

    if (body.isClickToWhatsApp) {
      adsetParams.set('destination_type', 'WHATSAPP')
      adsetParams.set('promoted_object', JSON.stringify({ page_id: body.pageId.trim() }))
    } else if (body.objective === 'OUTCOME_LEADS' && body.pixelId) {
      adsetParams.set(
        'promoted_object',
        JSON.stringify({ pixel_id: body.pixelId.trim(), custom_event_type: 'LEAD' })
      )
    }

    const adsetRes = await metaGraphFetch<{ id?: string }>(
      `/${accountId}/adsets`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: adsetParams.toString(),
      }
    )

    if (!adsetRes.ok || !adsetRes.data?.id) {
      return NextResponse.json(
        {
          step: 'adset',
          campaignId,
          error: parseMetaError(adsetRes.data, 'Campaign created, but failed to create Ad Set'),
        },
        { status: adsetRes.status || 400 }
      )
    }
    const adsetId = adsetRes.data.id

    // 3. Create Ad Creative (Video or Image)
    const cleanPhone = (body.whatsappNumber || '').replace(/[^0-9]/g, '')
    const resolvedLink =
      body.destinationUrl?.trim() ||
      (cleanPhone ? `https://wa.me/${cleanPhone}` : 'https://facebook.com')

    const callToAction = body.isClickToWhatsApp
      ? {
          type: 'WHATSAPP_MESSAGE',
          value: { app_destination: 'WHATSAPP' },
        }
      : {
          type: body.ctaType || 'LEARN_MORE',
          value: { link: resolvedLink },
        }

    const objectStorySpec: Record<string, any> = {
      page_id: body.pageId.trim(),
    }

    if (body.videoId) {
      let thumbUrl = body.imageUrl?.trim() || ''
      if (!body.imageHash && !thumbUrl) {
        // Auto-fetch generated thumbnail from the uploaded Meta video
        const vidRes = await metaGraphFetch<{ picture?: string }>(
          `/${encodeURIComponent(body.videoId)}?fields=picture`,
          token
        )
        if (vidRes.ok && vidRes.data?.picture) {
          thumbUrl = vidRes.data.picture
        }
      }

      const videoData: Record<string, any> = {
        video_id: body.videoId,
        message: body.primaryText?.trim() || '',
        title: body.headline?.trim() || body.campaignName.trim(),
        call_to_action: callToAction,
      }
      if (body.description?.trim()) {
        videoData.link_description = body.description.trim()
      }
      if (body.imageHash) {
        videoData.image_hash = body.imageHash
      } else if (thumbUrl) {
        videoData.image_url = thumbUrl
      }

      objectStorySpec.video_data = videoData
    } else {
      const linkData: Record<string, any> = {
        message: body.primaryText?.trim() || '',
        name: body.headline?.trim() || body.campaignName.trim(),
        link: resolvedLink,
        call_to_action: callToAction,
      }

      if (body.description?.trim()) {
        linkData.description = body.description.trim()
      }
      if (body.imageHash) {
        linkData.image_hash = body.imageHash
      } else if (body.imageUrl?.trim()) {
        linkData.picture = body.imageUrl.trim()
      }

      objectStorySpec.link_data = linkData
    }

    const creativeParams = new URLSearchParams({
      name: `${body.campaignName.trim()} - Creative`,
      object_story_spec: JSON.stringify(objectStorySpec),
    })

    const creativeRes = await metaGraphFetch<{ id?: string }>(
      `/${accountId}/adcreatives`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: creativeParams.toString(),
      }
    )

    if (!creativeRes.ok || !creativeRes.data?.id) {
      return NextResponse.json(
        {
          step: 'creative',
          campaignId,
          adsetId,
          error: parseMetaError(
            creativeRes.data,
            'Campaign & Ad Set created, but failed to create Ad Creative'
          ),
        },
        { status: creativeRes.status || 400 }
      )
    }
    const creativeId = creativeRes.data.id

    // 4. Create Ad
    const adParams = new URLSearchParams({
      name: `${body.campaignName.trim()} - Ad`,
      adset_id: adsetId,
      creative: JSON.stringify({ creative_id: creativeId }),
      status: launchStatus,
    })

    const adRes = await metaGraphFetch<{ id?: string }>(
      `/${accountId}/ads`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: adParams.toString(),
      }
    )

    if (!adRes.ok || !adRes.data?.id) {
      return NextResponse.json(
        {
          step: 'ad',
          campaignId,
          adsetId,
          creativeId,
          error: parseMetaError(adRes.data, 'Creative created, but failed to publish Ad'),
        },
        { status: adRes.status || 400 }
      )
    }

    return NextResponse.json({
      success: true,
      campaignId,
      adsetId,
      creativeId,
      adId: adRes.data.id,
      status: launchStatus,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
