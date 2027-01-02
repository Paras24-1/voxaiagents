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

// DELETE: Clear all follow-up reminders visible to the current user (org-scoped & role-scoped)
export async function DELETE(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { userId, orgId, role } = profile
    const isAdmin = role === 'admin' || role === 'owner'

    let idsToClear: string[] = []
    if (isAdmin) {
      const { data: rows, error: findErr } = await supabaseAdmin
        .from('leads')
        .select('id')
        .eq('org_id', orgId)
        .not('followup_date', 'is', null)
      if (findErr) throw findErr
      idsToClear = (rows || []).map((r: any) => r.id)
    } else {
      const { data: rows, error: findErr } = await supabaseAdmin
        .from('leads')
        .select('id, conversations:conversation_id!inner(assigned_to)')
        .eq('org_id', orgId)
        .not('followup_date', 'is', null)
        .eq('conversations.assigned_to', userId)
      if (findErr) throw findErr
      idsToClear = (rows || []).map((r: any) => r.id)
    }

    if (idsToClear.length === 0) {
      return NextResponse.json({ success: true, cleared: 0 })
    }

    const CHUNK = 500
    for (let i = 0; i < idsToClear.length; i += CHUNK) {
      const chunk = idsToClear.slice(i, i + CHUNK)
      const { error: updErr } = await supabaseAdmin
        .from('leads')
        .update({
          followup_date: null,
          followup_notes: null,
          followup_notified: false,
        })
        .eq('org_id', orgId)
        .in('id', chunk)
      if (updErr) throw updErr
    }

    return NextResponse.json({ success: true, cleared: idsToClear.length })
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
