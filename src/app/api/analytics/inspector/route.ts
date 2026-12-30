import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const dateStr = searchParams.get('date') || new Date().toISOString().split('T')[0]
    const startParam = searchParams.get('start')
    const endParam = searchParams.get('end')

    let startDate: string
    let endDate: string

    if (startParam && endParam) {
      startDate = startParam
      endDate = endParam
    } else {
      startDate = `${dateStr}T00:00:00.000Z`
      endDate = `${dateStr}T23:59:59.999Z`
    }

    const { count, error: countErr } = await supabaseAdmin
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .gte('created_at', startDate)
      .lte('created_at', endDate)

    if (countErr) throw countErr
    const total = count || 0
    let conversations: any[] = []

    if (total > 0) {
      const PAGE_SIZE = 1000
      const totalPages = Math.ceil(total / PAGE_SIZE)
      const BATCH = 6
      for (let start = 0; start < totalPages; start += BATCH) {
        const idxs = Array.from({ length: Math.min(BATCH, totalPages - start) }, (_, i) => start + i)
        const results = await Promise.all(
          idxs.map(p => {
            const from = p * PAGE_SIZE
            return supabaseAdmin
              .from('conversations')
              .select('id, name, phone_number, created_at, stage, assigned_to')
              .eq('org_id', orgId)
              .gte('created_at', startDate)
              .lte('created_at', endDate)
              .order('created_at', { ascending: false })
              .range(from, from + PAGE_SIZE - 1)
          })
        )
        for (const r of results) {
          if (r.error) throw r.error
          if (r.data && r.data.length > 0) conversations.push(...r.data)
        }
      }
    }

    // Resolve assigned agent names in a single query
    const assignedIds = Array.from(
      new Set(conversations.map(c => c.assigned_to).filter(Boolean))
    )
    let userMap: Record<string, string> = {}
    if (assignedIds.length > 0) {
      const { data: users } = await supabaseAdmin
        .from('users')
        .select('id, name, email')
        .eq('org_id', orgId)
        .in('id', assignedIds)
      if (users) {
        for (const u of users) {
          userMap[u.id] = u.name || u.email || 'Agent'
        }
      }
    }

    const enriched = conversations.map(c => ({
      ...c,
      assigned_name: c.assigned_to ? (userMap[c.assigned_to] || null) : null
    }))

    return NextResponse.json({
      date: dateStr,
      count: enriched.length,
      leads: enriched
    })
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
