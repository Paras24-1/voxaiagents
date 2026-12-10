import { NextRequest, NextResponse } from 'next/server'
import { getOrgId } from '@/lib/supabase'
import {
  extractLeadsCount,
  getMetaAdsConfig,
  metaGraphFetch,
  normalizeAccountId,
  parseMetaError,
} from '@/lib/metaAds'

const ALLOWED_DATE_PRESETS = new Set([
  'today',
  'yesterday',
  'last_7d',
  'last_14d',
  'last_30d',
  'this_month',
  'last_month',
  'maximum',
])

const LEVEL_CONFIG: Record<string, { edge: string; fields: string }> = {
  campaign: {
    edge: 'campaigns',
    fields: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget,created_time',
  },
  adset: {
    edge: 'adsets',
    fields: 'id,name,status,effective_status,campaign_id,daily_budget,lifetime_budget,optimization_goal,created_time',
  },
  ad: {
    edge: 'ads',
    fields: 'id,name,status,effective_status,adset_id,campaign_id,creative{id,thumbnail_url,title,body},created_time',
  },
}

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const config = await getMetaAdsConfig(orgId)
    if (!config.accessToken) {
      return NextResponse.json({ error: 'Meta Ads is not connected' }, { status: 400 })
    }

    const { searchParams } = new URL(req.url)
    const rawAccountId = searchParams.get('accountId') || config.accountId
    if (!rawAccountId) {
      return NextResponse.json({ error: 'No Ad Account selected' }, { status: 400 })
    }

    const accountId = normalizeAccountId(rawAccountId)
    const datePresetParam = searchParams.get('datePreset') || 'last_7d'
    const datePreset = ALLOWED_DATE_PRESETS.has(datePresetParam) ? datePresetParam : 'last_7d'
    const levelParam = searchParams.get('level') || 'campaign'
    const levelCfg = LEVEL_CONFIG[levelParam] || LEVEL_CONFIG.campaign

    const insightFields = 'spend,impressions,clicks,ctr,cpc,reach,actions'

    // Fetch account summary, daily timeline, and level entities in parallel
    const [summaryRes, timelineRes, entitiesRes] = await Promise.all([
      metaGraphFetch<{ data?: any[] }>(
        `/${accountId}/insights?fields=${insightFields}&date_preset=${datePreset}`,
        config.accessToken
      ),
      metaGraphFetch<{ data?: any[] }>(
        `/${accountId}/insights?fields=spend,impressions,clicks,actions&date_preset=${datePreset}&time_increment=1&limit=90`,
        config.accessToken
      ),
      metaGraphFetch<{ data?: any[] }>(
        `/${accountId}/${levelCfg.edge}?fields=${encodeURIComponent(
          `${levelCfg.fields},insights.date_preset(${datePreset}){${insightFields}}`
        )}&limit=100`,
        config.accessToken
      ),
    ])

    if (!summaryRes.ok) {
      return NextResponse.json(
        { error: parseMetaError(summaryRes.data, 'Failed to load Meta Ads insights') },
        { status: summaryRes.status || 400 }
      )
    }

    if (!entitiesRes.ok) {
      return NextResponse.json(
        { error: parseMetaError(entitiesRes.data, `Failed to load ${levelParam}s`) },
        { status: entitiesRes.status || 400 }
      )
    }

    const summaryRow = summaryRes.data?.data?.[0] || {}
    const summary = {
      spend: Number(summaryRow.spend || 0),
      impressions: Number(summaryRow.impressions || 0),
      clicks: Number(summaryRow.clicks || 0),
      ctr: Number(summaryRow.ctr || 0),
      cpc: Number(summaryRow.cpc || 0),
      reach: Number(summaryRow.reach || 0),
      leads: extractLeadsCount(summaryRow.actions),
    }

    const timeline = (timelineRes.data?.data || []).map((row) => ({
      date: row.date_start,
      spend: Number(row.spend || 0),
      impressions: Number(row.impressions || 0),
      clicks: Number(row.clicks || 0),
      leads: extractLeadsCount(row.actions),
    }))

    const entities = (entitiesRes.data?.data || []).map((item) => {
      const ins = item.insights?.data?.[0] || {}
      const leads = extractLeadsCount(ins.actions)
      const spend = Number(ins.spend || 0)
      return {
        id: item.id,
        name: item.name,
        status: item.status,
        effective_status: item.effective_status,
        objective: item.objective || null,
        optimization_goal: item.optimization_goal || null,
        campaign_id: item.campaign_id || null,
        adset_id: item.adset_id || null,
        daily_budget: item.daily_budget ? Number(item.daily_budget) / 100 : null,
        lifetime_budget: item.lifetime_budget ? Number(item.lifetime_budget) / 100 : null,
        thumbnail_url: item.creative?.thumbnail_url || null,
        created_time: item.created_time || null,
        metrics: {
          spend,
          impressions: Number(ins.impressions || 0),
          clicks: Number(ins.clicks || 0),
          ctr: Number(ins.ctr || 0),
          cpc: Number(ins.cpc || 0),
          reach: Number(ins.reach || 0),
          leads,
          cpl: leads > 0 ? spend / leads : 0,
        },
      }
    })

    return NextResponse.json({
      accountId,
      currency: config.currency,
      datePreset,
      level: levelParam,
      summary,
      timeline,
      entities,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
