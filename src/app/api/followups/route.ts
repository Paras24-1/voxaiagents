import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'

export async function GET(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { userId, orgId, role } = profile
    const isAdmin = role === 'admin' || role === 'owner'

    // Fetch followups for the organization
    let query = supabaseAdmin
      .from('leads')
      .select('*, conversations:conversation_id!inner(id, name, phone_number, assigned_to)')
      .eq('org_id', orgId)
      .not('followup_date', 'is', null)

    if (!isAdmin) {
      query = query.eq('conversations.assigned_to', userId)
    }

    const { data, error } = await query.order('followup_date', { ascending: true })

    if (error) throw error

    return NextResponse.json(data || [])
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
