import { NextRequest, NextResponse } from 'next/server'
import { getOrgId } from '@/lib/supabase'
import { getMetaAdsConfig, metaGraphFetch, parseMetaError } from '@/lib/metaAds'

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const config = await getMetaAdsConfig(orgId)
    if (!config.accessToken) {
      return NextResponse.json({ error: 'Meta Ads is not connected' }, { status: 400 })
    }

    const res = await metaGraphFetch<{ data?: any[] }>(
      '/me/adaccounts?fields=id,name,currency,account_status,amount_spent,timezone_name&limit=50',
      config.accessToken
    )

    if (!res.ok) {
      return NextResponse.json(
        { error: parseMetaError(res.data, 'Failed to fetch Meta Ad Accounts') },
        { status: res.status || 400 }
      )
    }

    return NextResponse.json({
      accounts: (res.data?.data || []).map((acc) => ({
        id: acc.id,
        name: acc.name || acc.id,
        currency: acc.currency || 'USD',
        account_status: acc.account_status,
        timezone_name: acc.timezone_name,
        amount_spent: acc.amount_spent ? Number(acc.amount_spent) / 100 : 0,
      })),
      selectedAccountId: config.accountId,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
