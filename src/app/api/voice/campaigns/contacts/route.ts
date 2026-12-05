import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId, resolveVoiceOrgId } from '@/lib/supabase'

export async function GET(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { searchParams } = new URL(req.url)
    const campaignId = searchParams.get('campaignId')
    if (!campaignId) {
      return NextResponse.json({ error: 'Missing query parameter: campaignId' }, { status: 400 })
    }

    const voiceOrgId = await resolveVoiceOrgId(orgId)

    // 1. Verify that the campaign belongs to this organization
    const { data: campaign, error: campError } = await supabaseAdmin
      .from('voice_campaigns')
      .select('id')
      .eq('id', campaignId)
      .eq('organization_id', voiceOrgId)
      .single()

    if (campError || !campaign) {
      return NextResponse.json({ error: 'Campaign not found or unauthorized' }, { status: 404 })
    }

    // 2. Fetch contacts associated with this campaign
    const { data: contacts, error: contactsError } = await supabaseAdmin
      .from('campaign_contacts')
      .select('*')
      .eq('campaign_id', campaignId)
      .order('created_at', { ascending: true })

    if (contactsError) throw contactsError

    return NextResponse.json(contacts || [])
  } catch (err: any) {
    const error = err?.message || err?.details || String(err) || 'Unknown error'
    return NextResponse.json({ error }, { status: 500 })
  }
}
