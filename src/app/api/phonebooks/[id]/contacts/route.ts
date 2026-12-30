import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getOrgId } from '@/lib/supabase'

// GET: Fetch all contacts for a specific phonebook
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const phonebookId = params.id

    // Verify phonebook belongs to this organization
    const { data: verifyData, error: verifyError } = await supabaseAdmin
      .from('phonebooks')
      .select('id')
      .eq('id', phonebookId)
      .eq('org_id', orgId)
      .maybeSingle()

    if (verifyError || !verifyData) {
      return NextResponse.json({ error: 'Phonebook not found or unauthorized' }, { status: 404 })
    }

    const { count, error: countError } = await supabaseAdmin
      .from('phonebook_contacts')
      .select('id', { count: 'exact', head: true })
      .eq('phonebook_id', phonebookId)

    if (countError) throw countError
    const total = count || 0
    if (total === 0) return NextResponse.json([])

    // PostgREST caps each response at 1,000 rows — fetch pages in parallel (batches of 6)
    // and select only the columns the UI actually needs.
    const PAGE_SIZE = 1000
    const totalPages = Math.ceil(total / PAGE_SIZE)
    const allContacts: any[] = []

    const BATCH = 6
    for (let start = 0; start < totalPages; start += BATCH) {
      const pageIndexes = Array.from(
        { length: Math.min(BATCH, totalPages - start) },
        (_, i) => start + i
      )
      const results = await Promise.all(
        pageIndexes.map((p) => {
          const from = p * PAGE_SIZE
          return supabaseAdmin
            .from('phonebook_contacts')
            .select('phone, name, variables')
            .eq('phonebook_id', phonebookId)
            .order('created_at', { ascending: false })
            .range(from, from + PAGE_SIZE - 1)
        })
      )
      for (const r of results) {
        if (r.error) throw r.error
        if (r.data && r.data.length > 0) {
          allContacts.push(...r.data)
        }
      }
    }

    return NextResponse.json(allContacts)
  } catch (err: any) {
    return NextResponse.json({ error: err.message || String(err) }, { status: 500 })
  }
}

// POST: Add or bulk upload contacts to a phonebook
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const phonebookId = params.id
    const { contacts } = await req.json()

    if (!contacts || !Array.isArray(contacts)) {
      return NextResponse.json({ error: 'Missing parameter: contacts (must be an array)' }, { status: 400 })
    }

    // Verify phonebook belongs to this organization
    const { data: verifyData, error: verifyError } = await supabaseAdmin
      .from('phonebooks')
      .select('id')
      .eq('id', phonebookId)
      .eq('org_id', orgId)
      .maybeSingle()

    if (verifyError || !verifyData) {
      return NextResponse.json({ error: 'Phonebook not found or unauthorized' }, { status: 404 })
    }

    // Deduplicate and clean phone numbers within payload
    const dedupedMap = new Map<string, { phonebook_id: string; phone: string; name: string; variables: any }>()
    for (const c of contacts) {
      let cleanPhone = String(c.phone || '').replace(/\D/g, '')
      if (cleanPhone.length === 10 && /^[6789]/.test(cleanPhone)) {
        cleanPhone = '91' + cleanPhone
      }
      if (cleanPhone.length >= 10 && !dedupedMap.has(cleanPhone)) {
        dedupedMap.set(cleanPhone, {
          phonebook_id: phonebookId,
          phone: cleanPhone,
          name: c.name || '',
          variables: c.variables || {}
        })
      }
    }
    const contactRows = Array.from(dedupedMap.values())

    if (contactRows.length === 0) {
      return NextResponse.json({ error: 'No valid contacts provided' }, { status: 400 })
    }

    // Fetch existing phone numbers in this phonebook to prevent duplicates
    const existingPhones = new Set<string>()
    const incomingPhones = contactRows.map((c) => c.phone)
    const LOOKUP_CHUNK = 500
    for (let i = 0; i < incomingPhones.length; i += LOOKUP_CHUNK) {
      const phoneChunk = incomingPhones.slice(i, i + LOOKUP_CHUNK)
      const { data: existingRows, error: lookupErr } = await supabaseAdmin
        .from('phonebook_contacts')
        .select('phone')
        .eq('phonebook_id', phonebookId)
        .in('phone', phoneChunk)

      if (lookupErr) throw lookupErr
      existingRows?.forEach((r: any) => {
        if (r.phone) existingPhones.add(String(r.phone))
      })
    }

    const newRows = contactRows.filter((c) => !existingPhones.has(c.phone))
    const skippedDuplicates = contactRows.length - newRows.length

    // Batch insert in chunks of 500 to prevent statement timeouts and payload size limits
    const CHUNK_SIZE = 500
    for (let i = 0; i < newRows.length; i += CHUNK_SIZE) {
      const chunk = newRows.slice(i, i + CHUNK_SIZE)
      const { error } = await supabaseAdmin
        .from('phonebook_contacts')
        .insert(chunk)

      if (error) throw error
    }

    return NextResponse.json({ success: true, count: newRows.length, skippedDuplicates })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || String(err) }, { status: 500 })
  }
}

// DELETE: Delete a contact from a phonebook
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const phonebookId = params.id
    const { searchParams } = new URL(req.url)
    const contactId = searchParams.get('contactId')

    if (!contactId) return NextResponse.json({ error: 'Missing query parameter: contactId' }, { status: 400 })

    // Verify phonebook belongs to this organization
    const { data: verifyData, error: verifyError } = await supabaseAdmin
      .from('phonebooks')
      .select('id')
      .eq('id', phonebookId)
      .eq('org_id', orgId)
      .maybeSingle()

    if (verifyError || !verifyData) {
      return NextResponse.json({ error: 'Phonebook not found or unauthorized' }, { status: 404 })
    }

    const { error: deleteError } = await supabaseAdmin
      .from('phonebook_contacts')
      .delete()
      .eq('id', contactId)
      .eq('phonebook_id', phonebookId)

    if (deleteError) throw deleteError

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || String(err) }, { status: 500 })
  }
}
