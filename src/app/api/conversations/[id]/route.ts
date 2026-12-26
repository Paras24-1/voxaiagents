import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import { isOsmoOrg, syncOsmoPhonebooks, invalidateUnifiedCache } from '@/lib/osmoPhonebooks'
import { canMarkConversationRead, BRIDAL_TASSEL_ORG_ID } from '@/lib/constants'

export const dynamic = 'force-dynamic'

export async function DELETE(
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

    // Verify ownership of conversation first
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
      return NextResponse.json({ error: 'Forbidden: You can only delete conversations assigned to you' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const isPermanent = searchParams.get('permanent') === 'true'

    // IMPORTANT: Never delete CRM Lead records (`leads` / `lead_activities`) when deleting a chat!
    if (!isPermanent) {
      // Soft-delete into Trash Can so chat & messages can be recovered later
      const currentPlatform = conv.platform || 'whatsapp'
      const trashedPlatform = currentPlatform.startsWith('deleted:')
        ? currentPlatform
        : `deleted:${currentPlatform}`

      const { error } = await supabaseAdmin
        .from('conversations')
        .update({
          platform: trashedPlatform,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .eq('org_id', profile.orgId)

      if (error) throw error

      invalidateUnifiedCache(profile.orgId)
      return NextResponse.json({ success: true, soft_deleted: true })
    }

    // Permanent delete (from Trash Can): NEVER delete CRM leads or lead_activities.
    // Detach conversation_id on the lead if possible so the CRM record survives intact.
    await supabaseAdmin
      .from('leads')
      .update({ conversation_id: null })
      .eq('conversation_id', id)
      .eq('org_id', profile.orgId)

    // 1. Delete assignment logs associated with this conversation
    await supabaseAdmin.from('assignment_logs').delete().eq('conversation_id', id)

    // 2. Delete conversation assignments associated with this conversation
    await supabaseAdmin.from('conversation_assignments').delete().eq('conversation_id', id)

    // 3. Delete messages
    await supabaseAdmin.from('messages').delete().eq('conversation_id', id)

    const { error } = await supabaseAdmin
      .from('conversations')
      .delete()
      .eq('id', id)
      .eq('org_id', profile.orgId)

    if (error) throw error

    invalidateUnifiedCache(profile.orgId)
    return NextResponse.json({ success: true, soft_deleted: false })
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id } = params
    const body = await req.json()
    const isStaffEmployee = profile.role !== 'owner' && profile.role !== 'admin'

    let { data: conv } = await supabaseAdmin
      .from('conversations')
      .select('id, assigned_to, phone_number, name')
      .eq('id', id)
      .eq('org_id', profile.orgId)
      .maybeSingle()

    // Fallback: If not found by conversation id, search if id is a lead id or phone number
    if (!conv) {
      const { data: lead } = await supabaseAdmin
        .from('leads')
        .select('id, conversation_id, phone_number')
        .eq('id', id)
        .eq('org_id', profile.orgId)
        .maybeSingle()

      if (lead) {
        if (lead.conversation_id) {
          const { data: c } = await supabaseAdmin
            .from('conversations')
            .select('id, assigned_to, phone_number, name')
            .eq('id', lead.conversation_id)
            .eq('org_id', profile.orgId)
            .maybeSingle()
          conv = c
        }
        if (!conv && lead.phone_number) {
          const cleanP = lead.phone_number.replace(/\D/g, '').slice(-10)
          if (cleanP.length >= 10) {
            const { data: c } = await supabaseAdmin
              .from('conversations')
              .select('id, assigned_to, phone_number, name')
              .ilike('phone_number', `%${cleanP}`)
              .eq('org_id', profile.orgId)
              .maybeSingle()
            conv = c
          }
        }
      }
    }

    if (!conv) {
      console.error(`[PATCH DIAGNOSTICS] Conv not found! ID: ${id}, User Org: ${profile.orgId}`);
      return NextResponse.json({ error: `Conversation not found (Diagnostics Check)` }, { status: 400 })
    }

    // Only restrict reassigning assigned_to to other team members for staff employees
    if (isStaffEmployee && body.assigned_to !== undefined && body.assigned_to !== profile.userId) {
      return NextResponse.json({ error: 'Forbidden: Only admins can reassign conversations to other team members' }, { status: 403 })
    }

    const allowMarkRead = canMarkConversationRead({
      orgId: profile.orgId,
      role: profile.role,
      userId: profile.userId,
      assignedTo: conv.assigned_to,
    })

    // Only allow updating safe direct DB columns on conversations table
    const directDbColumns = isStaffEmployee 
      ? ['stage', 'notes', 'is_blocked', 'unread_count', 'name'] 
      : ['stage', 'notes', 'assigned_to', 'assignment_status', 'is_blocked', 'unread_count', 'name']
    
    const filteredBody: Record<string, any> = {}
    for (const key of directDbColumns) {
      if (key in body) {
        if (key === 'unread_count' && body[key] === 0 && !allowMarkRead) {
          continue
        }
        filteredBody[key] = body[key]
      }
    }

    // For Bridal Tassel: assigning a lead switches it to manual mode (ai_mode = false)
    const bridalAssigning = profile.orgId === BRIDAL_TASSEL_ORG_ID && Boolean(body.assigned_to)
    if (bridalAssigning) {
      filteredBody.ai_mode = false
    }

    // Handle explicit lead_type update
    if (body.lead_type !== undefined) {
      let linkedLead: any = null
      const { data: leadByConv } = await supabaseAdmin
        .from('leads')
        .select('id, metadata, phone_number, conversation_id')
        .eq('conversation_id', conv.id)
        .eq('org_id', profile.orgId)
        .limit(1)

      if (leadByConv && leadByConv.length > 0) {
        linkedLead = leadByConv[0]
      }

      if (!linkedLead && conv.phone_number) {
        const phone = conv.phone_number.replace(/\D/g, '').slice(-10)
        if (phone.length >= 10) {
          const { data: leadByPhone } = await supabaseAdmin
            .from('leads')
            .select('id, metadata, phone_number, conversation_id')
            .ilike('phone_number', `%${phone}`)
            .eq('org_id', profile.orgId)
            .order('created_at', { ascending: false })
            .limit(1)
          if (leadByPhone && leadByPhone.length > 0) {
            linkedLead = leadByPhone[0]
          }
        }
      }

      let leadMeta = linkedLead?.metadata || {}
      if (typeof leadMeta === 'string') {
        try { leadMeta = JSON.parse(leadMeta) } catch {}
      }

      // User manually set the category — respect it always, no downgrade protection
      const targetLeadType = body.lead_type

      leadMeta = { 
        ...leadMeta, 
        lead_type: targetLeadType,
        category: targetLeadType,
        user_type: targetLeadType,
        Lead_Type: targetLeadType
      }

      console.log(`[DIAG PATCH /api/conversations/${id}] Setting lead_type='${targetLeadType}' on conversation and lead metadata`)

      if (linkedLead) {
        const updateData: any = { metadata: leadMeta }
        if (!linkedLead.conversation_id || linkedLead.conversation_id === conv.id) {
          updateData.conversation_id = conv.id
        }
        await supabaseAdmin
          .from('leads')
          .update(updateData)
          .eq('id', linkedLead.id)
      } else {
        // Create new lead if it doesn't exist
        await supabaseAdmin
          .from('leads')
          .insert({
            conversation_id: conv.id,
            org_id: profile.orgId,
            phone_number: conv.phone_number || '',
            name: conv.name || '',
            metadata: leadMeta
          })
      }
    }

    if (Object.keys(filteredBody).length > 0) {
      const { error } = await supabaseAdmin
        .from('conversations')
        .update(filteredBody)
        .eq('id', conv.id)
        .eq('org_id', profile.orgId)

      if (error) throw error

      // Also sync name to linked lead in leads table if name was updated
      if (body.name !== undefined) {
        const newName = String(body.name).trim()
        const { data: linkedLeads } = await supabaseAdmin
          .from('leads')
          .select('id, metadata')
          .eq('conversation_id', conv.id)
          .eq('org_id', profile.orgId)

        let leadsToUpdate = [...(linkedLeads || [])]

        if (leadsToUpdate.length === 0 && conv.phone_number) {
          const cleanP = conv.phone_number.replace(/\D/g, '').slice(-10)
          if (cleanP.length >= 10) {
            const { data: phoneLeads } = await supabaseAdmin
              .from('leads')
              .select('id, metadata')
              .ilike('phone_number', `%${cleanP}`)
              .eq('org_id', profile.orgId)
            if (phoneLeads && phoneLeads.length > 0) {
              leadsToUpdate.push(...phoneLeads)
            }
          }
        }

        for (const l of leadsToUpdate) {
          let meta = l.metadata || {}
          if (typeof meta === 'string') {
            try { meta = JSON.parse(meta) } catch {}
          }
          meta = { ...meta, name: newName, customer_name: newName, Name: newName }
          const { error: leadErr } = await supabaseAdmin
            .from('leads')
            .update({ 
              name: newName,
              customer_name: newName,
              metadata: meta,
              conversation_id: conv.id 
            })
            .eq('id', l.id)
            .eq('org_id', profile.orgId)

          if (leadErr) {
            // Fallback: update without customer_name column in case it doesn't exist in schema
            await supabaseAdmin
              .from('leads')
              .update({ 
                name: newName,
                metadata: meta,
                conversation_id: conv.id 
              })
              .eq('id', l.id)
              .eq('org_id', profile.orgId)
          }
        }
      }

      // Also sync stage to linked lead in leads table if stage was updated
      if (body.stage !== undefined) {
        const { data: linkedLeads } = await supabaseAdmin
          .from('leads')
          .select('id, metadata')
          .eq('conversation_id', conv.id)
          .eq('org_id', profile.orgId)

        let leadsToUpdate = [...(linkedLeads || [])]

        if (leadsToUpdate.length === 0 && conv.phone_number) {
          const cleanP = conv.phone_number.replace(/\D/g, '').slice(-10)
          if (cleanP.length >= 10) {
            const { data: phoneLeads } = await supabaseAdmin
              .from('leads')
              .select('id, metadata')
              .ilike('phone_number', `%${cleanP}`)
              .eq('org_id', profile.orgId)
            if (phoneLeads && phoneLeads.length > 0) {
              leadsToUpdate.push(...phoneLeads)
            }
          }
        }

        for (const l of leadsToUpdate) {
          let meta = l.metadata || {}
          if (typeof meta === 'string') {
            try { meta = JSON.parse(meta) } catch {}
          }
          meta = { ...meta, stage: body.stage }
          await supabaseAdmin
            .from('leads')
            .update({ 
              metadata: meta,
              conversation_id: conv.id 
            })
            .eq('id', l.id)
            .eq('org_id', profile.orgId)
        }
      }

      // Also sync notes to linked lead in leads table if notes was updated
      if (body.notes !== undefined) {
        const newNotes = body.notes ? String(body.notes).trim() : null
        const { data: linkedLeads } = await supabaseAdmin
          .from('leads')
          .select('id, metadata')
          .eq('conversation_id', conv.id)
          .eq('org_id', profile.orgId)

        let leadsToUpdate = [...(linkedLeads || [])]

        if (leadsToUpdate.length === 0 && conv.phone_number) {
          const cleanP = conv.phone_number.replace(/\D/g, '').slice(-10)
          if (cleanP.length >= 10) {
            const { data: phoneLeads } = await supabaseAdmin
              .from('leads')
              .select('id, metadata')
              .ilike('phone_number', `%${cleanP}`)
              .eq('org_id', profile.orgId)
            if (phoneLeads && phoneLeads.length > 0) {
              leadsToUpdate.push(...phoneLeads)
            }
          }
        }

        for (const l of leadsToUpdate) {
          let meta = l.metadata || {}
          if (typeof meta === 'string') {
            try { meta = JSON.parse(meta) } catch {}
          }
          meta = { ...meta, notes: newNotes }
          const { error: leadErr } = await supabaseAdmin
            .from('leads')
            .update({ 
              notes: newNotes,
              metadata: meta,
              conversation_id: conv.id 
            })
            .eq('id', l.id)
            .eq('org_id', profile.orgId)

          if (leadErr) {
            // Fallback: update metadata only if notes column doesn't exist directly on leads table
            await supabaseAdmin
              .from('leads')
              .update({ 
                metadata: meta,
                conversation_id: conv.id 
              })
              .eq('id', l.id)
              .eq('org_id', profile.orgId)
          }
        }
      }
    }

    if (bridalAssigning) {
      await supabaseAdmin
        .from('conversation_assignments')
        .upsert({
          conversation_id: conv.id,
          org_id: profile.orgId,
          assigned_to: body.assigned_to,
          assigned_by: profile.userId,
          status: 'active',
          assigned_at: new Date().toISOString()
        }, { onConflict: 'conversation_id' })
    }

    if (body.unread_count === 0 && allowMarkRead && conv.phone_number) {
      const cleanP = conv.phone_number.replace(/\D/g, '').slice(-10)
      if (cleanP.length >= 10) {
        await supabaseAdmin
          .from('conversations')
          .update({ unread_count: 0 })
          .ilike('phone_number', `%${cleanP}`)
          .eq('org_id', profile.orgId)
      }
    }

    // Invalidate server cache & sync Osmo Phonebooks in background if lead_type was updated
    if (body.lead_type !== undefined) {
      invalidateUnifiedCache(profile.orgId)
      isOsmoOrg(profile.orgId).then((isOsmo) => {
        if (isOsmo) syncOsmoPhonebooks(profile.orgId).catch(console.error)
      }).catch(() => {})
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}

