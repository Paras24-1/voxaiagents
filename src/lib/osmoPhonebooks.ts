import { supabaseAdmin } from '@/lib/supabase'

export type OsmoCategoryKey = 'osmo_dealer' | 'dealer' | 'customer' | 'technician' | 'unfiltered' | 'dead_lead'

export const OSMO_PHONEBOOK_DEFINITIONS: Record<OsmoCategoryKey, { name: string; label: string; description: string }> = {
  osmo_dealer: {
    name: 'Osmo Dealers',
    label: 'Osmo Dealers',
    description: 'Auto-segregated authorized Osmo RO dealers & distributors'
  },
  dealer: {
    name: 'Dealers',
    label: 'Dealers',
    description: 'Auto-segregated general RO dealers, retailers, traders & distributors'
  },
  customer: {
    name: 'Customers',
    label: 'Customers',
    description: 'Auto-segregated inbound customer leads, buyers & residential inquiries'
  },
  technician: {
    name: 'Technicians',
    label: 'Technicians',
    description: 'Auto-segregated RO technicians, mechanics, service engineers & fitters'
  },
  unfiltered: {
    name: 'Unfiltered Leads',
    label: 'Unfiltered',
    description: 'Auto-segregated undefined leads pending role identification'
  },
  dead_lead: {
    name: 'Dead Leads',
    label: 'Dead Lead',
    description: 'Auto-segregated dead, inactive or unresponsive leads'
  }
}

export function cleanPhone(raw: any): string {
  if (!raw) return ''
  let cleaned = String(raw).replace(/\D/g, '')
  if (cleaned.length === 10 && /^[6789]/.test(cleaned)) {
    cleaned = '91' + cleaned
  }
  return cleaned
}

const DEAD_LEAD_FAST_KEYS = new Set(['dead_lead', 'dead lead', 'dead', 'deadlead', 'dead_leads', 'dead leads'])
const OSMO_DEALER_FAST_KEYS = new Set(['osmo_dealer', 'osmo dealer', 'osmo_deler'])
const DEALER_FAST_KEYS = new Set(['dealer', 'deler', 'distributor', 'retailer'])
const CUSTOMER_FAST_KEYS = new Set(['customer', 'consumer', 'client', 'end_user'])
const TECHNICIAN_FAST_KEYS = new Set(['technician', 'technisian', 'technitian', 'mechanic', 'fitter', 'service_engineer', 'service engineer'])

const TECHNICIAN_KEYWORDS = [
  'technician', 'technisian', 'technitian', 'mechanic', 'fitter',
  'service engineer', 'service technician', 'repairman', 'installer',
  'fitting boy', 'ro technician', 'technician hai', 'technician hu'
]

const DEALER_KEYWORDS = [
  'dealer', 'deler', 'delar', 'dealers', 'dealership', 'distributor', 'distributer', 'distributorship',
  'wholesaler', 'wholesale', 'retailer', 'reseller',
  'trader', 'traders', 'trading', 'enterprise', 'enterprises', 'agency', 'agencies',
  'ro care', 'aqua care', 'water solution', 'water solutions', 'water tech', 'water purifier shop',
  'spare parts', 'spares', 'bulk order', 'dealer price', 'dealer rate', 'wholesale price', 'wholesale rate',
  'visiting card', 'business card', 'gstin', 'b2b', 'dukaan', 'shop name', 'outlet'
]

const CUSTOMER_KEYWORDS = [
  'customer', 'consumer', 'client', 'end user', 'enduser', 'buyer', 'direct buyer',
  'residential', 'domestic', 'household',
  'ghar ke liye', 'ghar k liye', 'ghar me', 'ghar pe', 'home use', 'for home', 'for house', 'for kitchen', 'personal use', 'flat',
  'installation', 'fitting', 'service', 'repair', 'filter change', 'membrane change', 'water purifier buy', 'buy ro',
  'lagwana hai', 'kharidna hai', 'ro chahiye', 'purifier chahiye', 'price of ro', 'ro price', 'kitne ka hai', 'rate kya hai'
]

export function classifyOsmoContact(item: any): OsmoCategoryKey {
  if (!item) return 'unfiltered'

  // Fast check directly on item.lead_type
  if (item.lead_type) {
    const lt = String(item.lead_type).trim().toLowerCase()
    if (DEAD_LEAD_FAST_KEYS.has(lt)) return 'dead_lead'
    if (OSMO_DEALER_FAST_KEYS.has(lt)) return 'osmo_dealer'
    if (TECHNICIAN_FAST_KEYS.has(lt)) return 'technician'
    if (DEALER_FAST_KEYS.has(lt)) return 'dealer'
    if (CUSTOMER_FAST_KEYS.has(lt)) return 'customer'
    if (lt === 'unfiltered') return 'unfiltered'
  }

  const leadObj = item.lead ? (Array.isArray(item.lead) ? item.lead[0] : item.lead) : item
  const leadMeta = typeof leadObj?.metadata === 'string'
    ? (() => { try { return JSON.parse(leadObj.metadata) } catch { return {} } })()
    : (leadObj?.metadata || {})

  const convMeta = typeof item.metadata === 'string'
    ? (() => { try { return JSON.parse(item.metadata) } catch { return {} } })()
    : (item.metadata || {})

  // 0. Explicit Manual Override Check First (Highest Priority)
  const explicitType = (
    item.lead_type ||
    item.Lead_Type ||
    convMeta.lead_type ||
    convMeta.Lead_Type ||
    convMeta.category ||
    convMeta.user_type ||
    leadObj?.lead_type ||
    leadObj?.Lead_Type ||
    leadMeta?.lead_type ||
    leadMeta?.Lead_Type ||
    leadMeta?.category ||
    leadMeta?.user_type
  )?.toString().trim().toLowerCase()

  if (explicitType) {
    if (DEAD_LEAD_FAST_KEYS.has(explicitType)) return 'dead_lead'
    if (OSMO_DEALER_FAST_KEYS.has(explicitType)) return 'osmo_dealer'
    if (TECHNICIAN_FAST_KEYS.has(explicitType)) return 'technician'
    if (DEALER_FAST_KEYS.has(explicitType)) return 'dealer'
    if (CUSTOMER_FAST_KEYS.has(explicitType)) return 'customer'
    if (explicitType === 'unfiltered') return 'unfiltered'
  }

  const typeFields = [
    item.lead_type,
    item.Lead_Type,
    convMeta.lead_type,
    convMeta.Lead_Type,
    convMeta.type,
    convMeta.user_type,
    convMeta.customer_type,
    convMeta.category,
    convMeta.role,
    convMeta.business_type,
    leadObj?.lead_type,
    leadObj?.Lead_Type,
    leadMeta?.lead_type,
    leadMeta?.Lead_Type,
    leadMeta?.type,
    leadMeta?.user_type,
    leadMeta?.customer_type,
    leadMeta?.category,
    leadMeta?.role,
    leadMeta?.business_type,
  ].filter(Boolean).map(v => String(v).trim().toLowerCase())

  const nameFields = [
    item.name,
    item.customer_name,
    leadObj?.name,
    leadObj?.customer_name,
    leadMeta?.name,
    leadMeta?.contact_person,
    leadMeta?.dealer_name,
    leadMeta?.business_name,
    leadMeta?.shop_name,
    leadMeta?.company,
  ].filter(Boolean).map(v => String(v).trim().toLowerCase())

  const notesAndMessages = [
    item.notes,
    item.last_message,
    leadObj?.notes,
    leadObj?.followup_notes,
    leadObj?.machine_interest,
    leadMeta?.notes,
    leadMeta?.followup_notes,
    leadMeta?.remarks,
    leadMeta?.tags,
    leadMeta?.conversation_summary,
    leadMeta?.machine_interest,
    leadMeta?.city,
    convMeta?.notes,
    convMeta?.last_message,
    convMeta?.summary,
  ].filter(Boolean).map(v => String(v).trim().toLowerCase())

  const allText = [
    ...typeFields,
    ...nameFields,
    ...notesAndMessages,
    ...Object.values(leadMeta).filter(v => typeof v === 'string').map(v => String(v).toLowerCase()),
    ...Object.values(convMeta).filter(v => typeof v === 'string').map(v => String(v).toLowerCase())
  ].join(' ')

  // 1. Osmo Dealer match (Authorized Osmo Dealers & Distributors)
  const isOsmoDealer = 
    typeFields.some(t => t.includes('osmo') && (t.includes('deal') || t.includes('deler') || t.includes('distribut') || t.includes('partner') || t.includes('retail') || t.includes('franchis'))) ||
    allText.includes('osmo dealer') ||
    allText.includes('osmodealer') ||
    allText.includes('osmo deler') ||
    allText.includes('osmo distributor') ||
    allText.includes('osmo partner') ||
    (allText.includes('osmo') && (allText.includes('dealer') || allText.includes('deler') || allText.includes('distributor') || allText.includes('dealership')))

  if (isOsmoDealer) return 'osmo_dealer'

  // 2. Technician / Mechanic / Fitter match
  const isTechnician =
    typeFields.some(t => TECHNICIAN_KEYWORDS.some(k => t.includes(k))) ||
    nameFields.some(n => TECHNICIAN_KEYWORDS.some(k => n.includes(k))) ||
    notesAndMessages.some(m => TECHNICIAN_KEYWORDS.some(k => m.includes(k))) ||
    TECHNICIAN_KEYWORDS.some(k => allText.includes(k))

  if (isTechnician) return 'technician'

  // 3. Dealer / Retailer / B2B match
  const isDealer =
    typeFields.some(t => DEALER_KEYWORDS.some(k => t.includes(k))) ||
    nameFields.some(n => DEALER_KEYWORDS.some(k => n.includes(k))) ||
    notesAndMessages.some(m => DEALER_KEYWORDS.some(k => m.includes(k))) ||
    DEALER_KEYWORDS.some(k => allText.includes(k))

  if (isDealer) return 'dealer'

  // 3. Customer of RO (Domestic/Residential/Inbound Buyer/Service inquiries)
  const isCustomer =
    typeFields.some(t => CUSTOMER_KEYWORDS.some(k => t.includes(k))) ||
    nameFields.some(n => CUSTOMER_KEYWORDS.some(k => n.includes(k))) ||
    notesAndMessages.some(m => CUSTOMER_KEYWORDS.some(k => m.includes(k))) ||
    CUSTOMER_KEYWORDS.some(k => allText.includes(k))

  if (isCustomer) return 'customer'

  // 4. Default fallback: undefined leads that did not define what they are
  return 'unfiltered'
}

export function isOsmoRo2Org(org: { id?: string; name?: string; slug?: string } | null | undefined, email?: string | null): boolean {
  if (org?.id === 'e7c673e9-818e-4dd3-818e-7dfb51a1007b') return true
  const slug = org?.slug?.toLowerCase() || ''
  if (slug === 'osmo-ro-2' || slug.includes('osmo-ro-2') || slug.includes('osmo_ro_2')) return true
  const name = org?.name?.toLowerCase() || ''
  if (name.includes('osmo ro 2') || name.includes('osmo ro - 2') || name.includes('osmo 2')) return true
  if (email && email.toLowerCase() === 'paanifilter9@gmail.com') return true
  return false
}

export async function isOsmoRo2OrgId(orgId: string): Promise<boolean> {
  try {
    if (orgId === 'e7c673e9-818e-4dd3-818e-7dfb51a1007b') {
      return true
    }
    const { data: org } = await supabaseAdmin
      .from('organizations')
      .select('name, slug')
      .eq('id', orgId)
      .maybeSingle()

    const name = org?.name?.toLowerCase() || ''
    const slug = org?.slug?.toLowerCase() || ''
    if (slug === 'osmo-ro-2' || slug.includes('osmo-ro-2') || name.includes('osmo ro 2') || name.includes('osmo 2')) {
      return true
    }

    const { data: users } = await supabaseAdmin
      .from('users')
      .select('email')
      .eq('org_id', orgId)

    return (users || []).some(u => u.email?.toLowerCase() === 'paanifilter9@gmail.com')
  } catch {
    return false
  }
}

export async function isOsmoOrg(orgId: string): Promise<boolean> {
  try {
    const { data: org } = await supabaseAdmin
      .from('organizations')
      .select('name, slug')
      .eq('id', orgId)
      .maybeSingle()

    if (org?.name?.toLowerCase().includes('osmo') || org?.slug?.toLowerCase().includes('osmo')) {
      return true
    }

    const { data: users } = await supabaseAdmin
      .from('users')
      .select('email')
      .eq('org_id', orgId)

    return (users || []).some(u => u.email?.toLowerCase() === 'paanifilter9@gmail.com')
  } catch {
    return false
  }
}

export function invalidateUnifiedCache(orgId: string) {
  // no-op
}

export async function fetchUnifiedOsmoContacts(orgId: string) {

  // 1. Fetch all conversations and leads for this org in parallel batches
  const [{ count: convCount }, { count: leadCount }] = await Promise.all([
    supabaseAdmin
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId),
    supabaseAdmin
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId),
  ])

  const fetchPagedParallel = async (table: 'conversations' | 'leads', total: number, orderCol: string) => {
    const out: any[] = []
    if (total <= 0) return out
    const PAGE_SIZE = 1000
    const totalPages = Math.ceil(total / PAGE_SIZE)
    const BATCH = 6
    for (let start = 0; start < totalPages; start += BATCH) {
      const idxs = Array.from({ length: Math.min(BATCH, totalPages - start) }, (_, i) => start + i)
      const results = await Promise.all(
        idxs.map(p => {
          const from = p * PAGE_SIZE
          return supabaseAdmin
            .from(table)
            .select('*')
            .eq('org_id', orgId)
            .order(orderCol, { ascending: false })
            .range(from, from + PAGE_SIZE - 1)
        })
      )
      for (const r of results) {
        if (!r.error && r.data && r.data.length > 0) out.push(...r.data)
      }
    }
    return out
  }

  const [conversations, leads] = await Promise.all([
    fetchPagedParallel('conversations', convCount || 0, 'updated_at'),
    fetchPagedParallel('leads', leadCount || 0, 'created_at'),
  ])

  // 2. Map them
  const convsById = new Map<string, any>()
  const convsByPhone = new Map<string, any>()
  conversations.forEach(c => {
    if (c.id) convsById.set(c.id, c)
    const p = (c.phone_number || '').replace(/\D/g, '').slice(-10)
    if (p && !convsByPhone.has(p)) {
      convsByPhone.set(p, c)
    }
  })

  // 3. Merge into unified map
  const unifiedMap = new Map<string, any>()

  // Process leads first
  leads.forEach(l => {
    const p = (l.phone_number || '').replace(/\D/g, '').slice(-10)
    if (!p || p.length < 10) return
    let matchedConv = l.conversation_id ? convsById.get(l.conversation_id) : null
    const phoneConv = convsByPhone.get(p)
    if (!matchedConv || (phoneConv && new Date(phoneConv.updated_at).getTime() > new Date(matchedConv.updated_at).getTime())) {
      matchedConv = phoneConv || matchedConv
    }
    
    let leadMeta: any = {}
    if (typeof l.metadata === 'string') { try { leadMeta = JSON.parse(l.metadata) } catch {} } 
    else if (l.metadata) leadMeta = l.metadata

    let convMeta: any = {}
    if (matchedConv?.metadata) {
      if (typeof matchedConv.metadata === 'string') { try { convMeta = JSON.parse(matchedConv.metadata) } catch {} } 
      else convMeta = matchedConv.metadata
    }

    const explicitCat = (
      leadMeta.lead_type ||
      leadMeta.category ||
      leadMeta.Lead_Type ||
      leadMeta.user_type ||
      convMeta.lead_type ||
      convMeta.category ||
      l.lead_type
    )?.toString().trim().toLowerCase()

    let category: string
    if (explicitCat === 'osmo_dealer' || explicitCat === 'osmo dealer') {
      category = 'osmo_dealer'
    } else if (explicitCat === 'dealer') {
      category = 'dealer'
    } else if (explicitCat === 'technician') {
      category = 'technician'
    } else if (explicitCat === 'customer') {
      category = 'customer'
    } else if (explicitCat === 'dead_lead' || explicitCat === 'dead lead' || explicitCat === 'dead') {
      category = 'dead_lead'
    } else if (explicitCat === 'unfiltered') {
      category = 'unfiltered'
    } else {
      const combinedForClassification = {
        ...l,
        lead_type: explicitCat,
        lead: { ...l, metadata: leadMeta, lead_type: explicitCat },
        metadata: convMeta,
        notes: matchedConv?.notes || l.notes || l.followup_notes,
        last_message: matchedConv?.last_message
      }
      category = classifyOsmoContact(combinedForClassification)
    }
    
    unifiedMap.set(p, {
      phone: p,
      lead: { ...l, metadata: leadMeta, lead_type: category, category },
      conversation: matchedConv ? { ...matchedConv, metadata: convMeta } : null,
      category,
      lead_type: category
    })
  })

  // Process conversations that might not have a lead yet
  conversations.forEach(c => {
    const p = (c.phone_number || '').replace(/\D/g, '').slice(-10)
    if (!p || p.length < 10) return
    if (unifiedMap.has(p)) return // already processed

    let convMeta: any = {}
    if (typeof c.metadata === 'string') { try { convMeta = JSON.parse(c.metadata) } catch {} } 
    else if (c.metadata) convMeta = c.metadata

    const explicitCat = (
      convMeta.lead_type ||
      convMeta.category ||
      convMeta.Lead_Type ||
      convMeta.user_type ||
      c.lead_type
    )?.toString().trim().toLowerCase()

    let category: string
    if (explicitCat === 'osmo_dealer' || explicitCat === 'osmo dealer') {
      category = 'osmo_dealer'
    } else if (explicitCat === 'dealer') {
      category = 'dealer'
    } else if (explicitCat === 'technician') {
      category = 'technician'
    } else if (explicitCat === 'customer') {
      category = 'customer'
    } else if (explicitCat === 'dead_lead' || explicitCat === 'dead lead' || explicitCat === 'dead') {
      category = 'dead_lead'
    } else if (explicitCat === 'unfiltered') {
      category = 'unfiltered'
    } else {
      const combinedForClassification = {
        ...c,
        lead_type: explicitCat,
        lead: null,
        metadata: convMeta
      }
      category = classifyOsmoContact(combinedForClassification)
    }
    
    unifiedMap.set(p, {
      phone: p,
      lead: null,
      conversation: { ...c, metadata: convMeta },
      category,
      lead_type: category
    })
  })

  const result = Array.from(unifiedMap.values())
  result.sort((a, b) => {
    const timeA = Math.max(
      new Date(a.lead?.created_at || 0).getTime(),
      new Date(a.conversation?.created_at || 0).getTime(),
      new Date(a.conversation?.updated_at || 0).getTime()
    )
    const timeB = Math.max(
      new Date(b.lead?.created_at || 0).getTime(),
      new Date(b.conversation?.created_at || 0).getTime(),
      new Date(b.conversation?.updated_at || 0).getTime()
    )
    return timeB - timeA
  })
  return result
}

/**
 * Ensures the auto-segregated phonebooks exist for Osmo RO,
 * synchronizes all current conversations & CRM leads into their respective phonebooks,
 * and returns the phonebook records with updated live contact counts.
 */
export async function syncOsmoPhonebooks(orgId: string) {
  try {
    // 1. Ensure the phonebook records exist in DB
    const { data: existingPhonebooks, error: pbFetchErr } = await supabaseAdmin
      .from('phonebooks')
      .select('*')
      .eq('org_id', orgId)

    if (pbFetchErr) throw pbFetchErr

    const isRo2 = await isOsmoRo2OrgId(orgId)

    const categoriesToSync: OsmoCategoryKey[] = isRo2
      ? ['osmo_dealer', 'dealer', 'customer', 'technician', 'unfiltered', 'dead_lead']
      : ['osmo_dealer', 'dealer', 'customer', 'technician', 'unfiltered']

    const pbMap: Partial<Record<OsmoCategoryKey, any>> = {
      osmo_dealer: null,
      dealer: null,
      customer: null,
      technician: null,
      unfiltered: null
    }
    if (isRo2) {
      pbMap.dead_lead = null
    }

    for (const key of categoriesToSync) {
      const def = OSMO_PHONEBOOK_DEFINITIONS[key]
      let found = (existingPhonebooks || []).find((p: any) => 
        p.name.toLowerCase() === def.name.toLowerCase() ||
        p.name.toLowerCase() === `[auto] ${def.name}`.toLowerCase() ||
        p.name.toLowerCase() === `osmo ro - ${def.name}`.toLowerCase()
      )

      if (!found) {
        const { data: createdPb, error: createErr } = await supabaseAdmin
          .from('phonebooks')
          .insert({
            org_id: orgId,
            name: def.name
          })
          .select()
          .single()

        if (createErr) {
          console.error(`Error creating auto phonebook ${def.name}:`, createErr)
        } else {
          found = createdPb
        }
      }

      pbMap[key] = found
    }

    const unifiedContacts = await fetchUnifiedOsmoContacts(orgId)

    const categorizedContacts: Record<OsmoCategoryKey, Map<string, any>> = {
      osmo_dealer: new Map(),
      dealer: new Map(),
      customer: new Map(),
      technician: new Map(),
      unfiltered: new Map(),
      dead_lead: new Map()
    };

    unifiedContacts.forEach((uc) => {
      const p = cleanPhone(uc.phone)
      if (p.length < 10) return

      const category = uc.category as OsmoCategoryKey
      const l = uc.lead
      const c = uc.conversation
      
      const leadMeta = l?.metadata || {}
      const convMeta = c?.metadata || {}

      const name = c?.name || l?.name || l?.customer_name || convMeta.name || leadMeta.name || leadMeta.contact_person || `Contact ${p.slice(-4)}`
      const stage = c?.stage || l?.stage || 'new'
      const quality = l?.lead_quality || l?.lead_temperature || leadMeta.lead_quality || 'cold'
      const score = l?.lead_score || leadMeta.lead_score || 0
      const city = leadMeta.city || convMeta.city || ''
      const machineInterest = leadMeta.machine_interest || convMeta.machine_interest || ''
      const has_been_bulk_messaged = leadMeta.has_been_bulk_messaged || convMeta.has_been_bulk_messaged || false;

      categorizedContacts[category].set(p, {
        phone: p,
        name,
        variables: {
          name,
          phone: p,
          category: OSMO_PHONEBOOK_DEFINITIONS[category].label,
          stage,
          quality: String(quality).toUpperCase(),
          score: String(score),
          city,
          machine_interest: machineInterest,
          has_been_bulk_messaged: String(has_been_bulk_messaged)
        }
      })
    })

    // 3. Upsert contacts for each of the 3 phonebooks
    for (const [key, pb] of Object.entries(pbMap) as [OsmoCategoryKey, any][]) {
      if (!pb?.id) continue

      const contactsList = Array.from(categorizedContacts[key].values())
      
      // Delete existing contacts for this phonebook to refresh cleanly
      await supabaseAdmin
        .from('phonebook_contacts')
        .delete()
        .eq('phonebook_id', pb.id)

      if (contactsList.length > 0) {
        const rows = contactsList.map(c => ({
          phonebook_id: pb.id,
          phone: c.phone,
          name: c.name,
          variables: c.variables
        }))

        // Insert in chunks of 500
        for (let i = 0; i < rows.length; i += 500) {
          const chunk = rows.slice(i, i + 500)
          await supabaseAdmin
            .from('phonebook_contacts')
            .insert(chunk)
        }
      }
    }

    return { success: true }
  } catch (err) {
    console.error('[syncOsmoPhonebooks] error:', err)
    return { success: false, error: err }
  }
}
