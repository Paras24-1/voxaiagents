import { NextRequest, NextResponse } from 'next/server'
import { getOrgId, getUserProfile, supabaseAdmin } from '@/lib/supabase'
import {
  getMetaAdsConfig,
  metaGraphFetch,
  META_GRAPH_BASE,
  normalizeAccountId,
  parseMetaError,
} from '@/lib/metaAds'

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const config = await getMetaAdsConfig(orgId)
    if (config.missingColumns) {
      return NextResponse.json({
        connected: false,
        migrationRequired: true,
        error: 'Run supabase/migration_add_meta_ads.sql in Supabase SQL Editor to enable Meta Ads columns.',
      })
    }

    const token = config.accessToken
    const maskedToken = token
      ? `${token.slice(0, 6)}...${token.slice(-4)}`
      : null

    return NextResponse.json({
      connected: Boolean(token),
      maskedToken,
      accountId: config.accountId,
      accountName: config.accountName,
      currency: config.currency,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (profile.role !== 'admin' && profile.role !== 'owner') {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }

    const body = await req.json()
    const { access_token, code, redirect_uri, account_id, account_name, currency } = body

    const existingConfig = await getMetaAdsConfig(profile.orgId)
    if (existingConfig.missingColumns) {
      return NextResponse.json(
        { error: 'Database columns missing. Please run supabase/migration_add_meta_ads.sql first.' },
        { status: 400 }
      )
    }

    let finalToken = access_token?.trim() || existingConfig.accessToken || ''

    // Support OAuth code exchange when using Facebook Login for Business
    if (code) {
      const appId = process.env.NEXT_PUBLIC_META_APP_ID
      const appSecret = process.env.META_APP_SECRET
      if (!appId || !appSecret) {
        return NextResponse.json(
          { error: 'NEXT_PUBLIC_META_APP_ID and META_APP_SECRET must be configured for OAuth login.' },
          { status: 400 }
        )
      }

      const params = new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        code,
        ...(redirect_uri ? { redirect_uri } : {}),
      })
      const tokenRes = await fetch(`${META_GRAPH_BASE}/oauth/access_token?${params.toString()}`, {
        cache: 'no-store',
      })
      const tokenData = await tokenRes.json()
      if (!tokenRes.ok || !tokenData.access_token) {
        return NextResponse.json(
          { error: parseMetaError(tokenData, 'Failed to exchange OAuth code for Meta access token') },
          { status: 400 }
        )
      }
      finalToken = tokenData.access_token
    }

    if (!finalToken) {
      return NextResponse.json({ error: 'Access token is required' }, { status: 400 })
    }

    // Attempt to upgrade short-lived User tokens to 60-day long-lived tokens automatically.
    // Permanent System User tokens are kept as-is if exchange is not applicable.
    if ((access_token || code) && process.env.NEXT_PUBLIC_META_APP_ID && process.env.META_APP_SECRET) {
      try {
        const exchangeParams = new URLSearchParams({
          grant_type: 'fb_exchange_token',
          client_id: process.env.NEXT_PUBLIC_META_APP_ID,
          client_secret: process.env.META_APP_SECRET,
          fb_exchange_token: finalToken,
        })
        const exRes = await fetch(
          `${META_GRAPH_BASE}/oauth/access_token?${exchangeParams.toString()}`,
          { cache: 'no-store' }
        )
        const exData = await exRes.json().catch(() => ({}))
        if (exRes.ok && exData.access_token) {
          finalToken = exData.access_token
        }
      } catch {
        // Keep original token (e.g. permanent System User token)
      }
    }

    // Validate token & auto-select first ad account if none chosen yet
    let resolvedAccountId = account_id ? normalizeAccountId(account_id) : existingConfig.accountId
    let resolvedAccountName = account_name || existingConfig.accountName
    let resolvedCurrency = currency || existingConfig.currency || 'USD'

    if (access_token || code || !resolvedAccountId) {
      const accountsRes = await metaGraphFetch<{ data?: any[] }>(
        '/me/adaccounts?fields=id,name,currency,account_status&limit=25',
        finalToken
      )
      if (!accountsRes.ok) {
        return NextResponse.json(
          { error: parseMetaError(accountsRes.data, 'Invalid Meta access token or missing ads_read permission') },
          { status: 400 }
        )
      }
      const accounts = accountsRes.data?.data || []
      if (resolvedAccountId) {
        const matched = accounts.find((a) => a.id === resolvedAccountId)
        if (matched) {
          resolvedAccountName = matched.name
          resolvedCurrency = matched.currency || resolvedCurrency
        }
      } else if (accounts.length > 0) {
        resolvedAccountId = accounts[0].id
        resolvedAccountName = accounts[0].name
        resolvedCurrency = accounts[0].currency || 'USD'
      }
    }

    const updatePayload = {
      meta_ads_access_token: finalToken,
      meta_ads_account_id: resolvedAccountId || null,
      meta_ads_account_name: resolvedAccountName || null,
      meta_ads_currency: resolvedCurrency,
    }

    const { data: existingRow } = await supabaseAdmin
      .from('organization_settings')
      .select('id')
      .eq('org_id', profile.orgId)
      .maybeSingle()

    if (existingRow) {
      const { error } = await supabaseAdmin
        .from('organization_settings')
        .update(updatePayload)
        .eq('org_id', profile.orgId)
      if (error) throw error
    } else {
      const { error } = await supabaseAdmin
        .from('organization_settings')
        .insert({ org_id: profile.orgId, ...updatePayload })
      if (error) throw error
    }

    return NextResponse.json({
      connected: true,
      accountId: resolvedAccountId,
      accountName: resolvedAccountName,
      currency: resolvedCurrency,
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

    const { error } = await supabaseAdmin
      .from('organization_settings')
      .update({
        meta_ads_access_token: null,
        meta_ads_account_id: null,
        meta_ads_account_name: null,
      })
      .eq('org_id', profile.orgId)

    if (error) throw error
    return NextResponse.json({ connected: false })
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message || err) }, { status: 500 })
  }
}
