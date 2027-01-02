import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => ({}))
    const token = typeof body?.token === 'string' ? body.token.trim() : ''
    const platform = typeof body?.platform === 'string' ? body.platform.trim() : 'android'

    if (!token || token.length < 20) {
      return NextResponse.json({ error: 'Valid push token is required' }, { status: 400 })
    }

    const { error } = await supabaseAdmin
      .from('push_tokens')
      .upsert(
        {
          user_id: profile.userId,
          org_id: profile.orgId,
          token,
          platform,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'token' }
      )

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to register token' }, { status: 500 })
  }
}
