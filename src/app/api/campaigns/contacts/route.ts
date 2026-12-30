import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId } from '@/lib/supabase'

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { searchParams } = new URL(req.url)
    const campaignId = searchParams.get('campaign_id')
    if (!campaignId) return NextResponse.json({ error: 'campaign_id required' }, { status: 400 })

    const { count, error: countErr } = await supabaseAdmin
      .from('campaign_contacts')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .eq('org_id', orgId)

    if (countErr) throw countErr
    const total = count || 0
    if (total === 0) return NextResponse.json([])

    const PAGE_SIZE = 1000
    const totalPages = Math.ceil(total / PAGE_SIZE)
    const allContacts: any[] = []

    const BATCH = 6
    for (let start = 0; start < totalPages; start += BATCH) {
      const idxs = Array.from({ length: Math.min(BATCH, totalPages - start) }, (_, i) => start + i)
      const results = await Promise.all(
        idxs.map(p => {
          const from = p * PAGE_SIZE
          return supabaseAdmin
            .from('campaign_contacts')
            .select('*')
            .eq('campaign_id', campaignId)
            .eq('org_id', orgId)
            .order('created_at', { ascending: true })
            .range(from, from + PAGE_SIZE - 1)
        })
      )
      for (const r of results) {
        if (r.error) throw r.error
        if (r.data && r.data.length > 0) allContacts.push(...r.data)
      }
    }

    return NextResponse.json(allContacts)
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}