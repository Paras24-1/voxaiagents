import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import { isThyrocareOrgId } from '@/lib/thyrocareConfig'

export const dynamic = 'force-dynamic'

const VALID_STATUS = new Set(['pending', 'mapped', 'ignored'])

export async function PATCH(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const body = await req.json()
    const id = String(body.id || '').trim()
    const status = String(body.status || '').trim()
    if (!id || !VALID_STATUS.has(status)) {
      return NextResponse.json({ error: 'Valid id and status (pending|mapped|ignored) required.' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('thyrocare_unmapped_ads')
      .update({ status })
      .eq('id', id)
      .eq('org_id', profile.orgId)
      .select()
      .single()

    if (error) throw error
    return NextResponse.json({ unmappedAd: data })
  } catch (err: any) {
    console.error('[thyrocare/unmapped-ads PATCH]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const id = String(searchParams.get('id') || '').trim()
    if (!id) return NextResponse.json({ error: 'id is required.' }, { status: 400 })

    const { error } = await supabaseAdmin
      .from('thyrocare_unmapped_ads')
      .delete()
      .eq('id', id)
      .eq('org_id', profile.orgId)

    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    console.error('[thyrocare/unmapped-ads DELETE]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
