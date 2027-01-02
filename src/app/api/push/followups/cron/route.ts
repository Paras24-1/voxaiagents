import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { sendPushToOrg } from '@/lib/fcm'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const nowIso = new Date().toISOString()

    // Find due follow-up reminders that haven't been pushed yet
    const { data: dueLeads, error } = await supabaseAdmin
      .from('leads')
      .select('id, org_id, name, phone_number, followup_notes, followup_date, conversation_id, conversations(assigned_to)')
      .not('followup_date', 'is', null)
      .lte('followup_date', nowIso)
      .or('followup_notified.is.null,followup_notified.eq.false')
      .or('is_deleted.is.null,is_deleted.eq.false')
      .limit(50)

    if (error) {
      console.error('[push:followups] Query error:', error.message)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    if (!dueLeads || dueLeads.length === 0) {
      return NextResponse.json({ processed: 0, sent: 0 })
    }

    let totalSent = 0
    for (const lead of dueLeads as any[]) {
      const convObj = Array.isArray(lead.conversations) ? lead.conversations[0] : lead.conversations
      const assignedTo = convObj?.assigned_to || null
      const displayName = lead.name || lead.phone_number || 'Lead'
      const body = lead.followup_notes
        ? `${displayName}: ${String(lead.followup_notes).slice(0, 120)}`
        : `Follow-up due now for ${displayName}`

      const result = await sendPushToOrg(
        lead.org_id,
        {
          title: 'Follow-up Reminder',
          body,
          data: {
            type: 'followup',
            lead_id: String(lead.id),
            url: '/followups',
          },
        },
        assignedTo
      )
      totalSent += result.sent

      await supabaseAdmin
        .from('leads')
        .update({ followup_notified: true })
        .eq('id', lead.id)
    }

    return NextResponse.json({ processed: dueLeads.length, sent: totalSent })
  } catch (err: any) {
    console.error('[push:followups]', err?.message || err)
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 })
  }
}
