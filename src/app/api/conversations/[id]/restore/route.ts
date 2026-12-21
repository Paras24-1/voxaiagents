import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import { invalidateUnifiedCache } from '@/lib/osmoPhonebooks'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id } = params
    if (!id) {
      return NextResponse.json({ error: 'ID required' }, { status: 400 })
    }

    const isStaffEmployee = profile.role !== 'owner' && profile.role !== 'admin'

    const { data: conv } = await supabaseAdmin
      .from('conversations')
      .select('id, assigned_to, platform')
      .eq('id', id)
      .eq('org_id', profile.orgId)
      .maybeSingle()

    if (!conv) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    if (isStaffEmployee && conv.assigned_to !== profile.userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const currentPlatform = conv.platform || 'whatsapp'
    const restoredPlatform = currentPlatform.startsWith('deleted:')
      ? currentPlatform.replace(/^deleted:/, '') || 'whatsapp'
      : currentPlatform

    const { data: restored, error } = await supabaseAdmin
      .from('conversations')
      .update({
        platform: restoredPlatform,
        updated_at: new Date().toISOString()
      })
      .eq('id', id)
      .eq('org_id', profile.orgId)
      .select()
      .single()

    if (error) throw error

    invalidateUnifiedCache(profile.orgId)
    return NextResponse.json({ success: true, conversation: restored })
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}
