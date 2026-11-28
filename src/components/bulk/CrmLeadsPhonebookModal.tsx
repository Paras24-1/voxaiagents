'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { X, Search, Users, Check, Loader2, Filter } from 'lucide-react'
import { fetchWithAuth } from '@/lib/supabaseClient'
import { useLeadStages } from '@/hooks/useLeadStages'

interface CrmLeadsPhonebookModalProps {
  isOpen: boolean
  onClose: () => void
  mode: 'create' | 'add'
  initialPhonebookName?: string
  targetPhonebook?: { id: string; name: string } | null
  isOsmoRo?: boolean
  onSuccess: (phonebookId: string) => void
}

function normalizePhoneDigits(raw: string | null | undefined): string {
  let digits = String(raw || '').replace(/\D/g, '')
  if (digits.length === 10 && /^[6789]/.test(digits)) {
    digits = '91' + digits
  }
  return digits
}

const QUALITY_BADGE: Record<string, string> = {
  hot: 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
  warm: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  cold: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
}

export default function CrmLeadsPhonebookModal({
  isOpen,
  onClose,
  mode,
  initialPhonebookName = '',
  targetPhonebook = null,
  isOsmoRo = false,
  onSuccess,
}: CrmLeadsPhonebookModalProps) {
  const { stages } = useLeadStages()

  const [phonebookName, setPhonebookName] = useState(initialPhonebookName)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const [qualityFilter, setQualityFilter] = useState('')
  const [leadTypeFilter, setLeadTypeFilter] = useState('')

  const [leads, setLeads] = useState<any[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // Map keyed by normalized phone digits so selections persist across filters/pages without duplicates
  const [selectedMap, setSelectedMap] = useState<Map<string, any>>(new Map())

  // Reset modal state whenever it opens
  useEffect(() => {
    if (isOpen) {
      setPhonebookName(initialPhonebookName)
      setSearchInput('')
      setDebouncedSearch('')
      setStageFilter('')
      setQualityFilter('')
      setLeadTypeFilter('')
      setSelectedMap(new Map())
      setErrorMsg('')
      setPage(1)
    }
  }, [isOpen, initialPhonebookName])

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const fetchLeads = useCallback(
    async (pageNum: number, append: boolean) => {
      if (append) {
        setLoadingMore(true)
      } else {
        setLoading(true)
      }
      setErrorMsg('')

      try {
        const params = new URLSearchParams()
        params.set('page', String(pageNum))
        params.set('limit', '50')
        if (debouncedSearch) params.set('search', debouncedSearch)
        if (stageFilter) params.set('stage', stageFilter)
        if (qualityFilter) params.set('quality', qualityFilter)
        if (leadTypeFilter) params.set('lead_type', leadTypeFilter)

        const res = await fetchWithAuth(`/api/leads/list?${params.toString()}`, {
          cache: 'no-store',
        })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          throw new Error(d.error || 'Failed to load CRM leads')
        }
        const json = await res.json()
        const rows = Array.isArray(json.data) ? json.data : []
        setHasMore(Boolean(json.hasMore))
        setPage(pageNum)
        setLeads((prev) => (append ? [...prev, ...rows] : rows))
      } catch (err: any) {
        setErrorMsg(err.message || 'Failed to load CRM leads')
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [debouncedSearch, stageFilter, qualityFilter, leadTypeFilter]
  )

  useEffect(() => {
    if (isOpen) {
      fetchLeads(1, false)
    }
  }, [isOpen, fetchLeads])

  const validLoadedLeads = useMemo(
    () => leads.filter((l) => normalizePhoneDigits(l.phone_number).length >= 10),
    [leads]
  )

  const allLoadedSelected = useMemo(() => {
    if (validLoadedLeads.length === 0) return false
    return validLoadedLeads.every((l) => selectedMap.has(normalizePhoneDigits(l.phone_number)))
  }, [validLoadedLeads, selectedMap])

  const toggleLead = (lead: any) => {
    const key = normalizePhoneDigits(lead.phone_number)
    if (key.length < 10) return
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.set(key, lead)
      }
      return next
    })
  }

  const toggleSelectAllLoaded = () => {
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (allLoadedSelected) {
        validLoadedLeads.forEach((l) => {
          next.delete(normalizePhoneDigits(l.phone_number))
        })
      } else {
        validLoadedLeads.forEach((l) => {
          const key = normalizePhoneDigits(l.phone_number)
          if (key.length >= 10) next.set(key, l)
        })
      }
      return next
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')

    if (mode === 'create' && !phonebookName.trim()) {
      setErrorMsg('Please enter a phonebook name.')
      return
    }
    if (mode === 'add' && (!targetPhonebook?.id || selectedMap.size === 0)) {
      setErrorMsg('Please select at least one CRM lead to add.')
      return
    }

    setSubmitting(true)
    try {
      let pbId = targetPhonebook?.id || ''

      if (mode === 'create') {
        const createRes = await fetchWithAuth('/api/phonebooks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: phonebookName.trim() }),
        })
        if (!createRes.ok) {
          const d = await createRes.json().catch(() => ({}))
          throw new Error(d.error || 'Failed to create phonebook')
        }
        const created = await createRes.json()
        pbId = created.id
      }

      if (selectedMap.size > 0 && pbId) {
        const contacts = Array.from(selectedMap.values()).map((lead) => {
          const variables: Record<string, string> = {}
          if (lead.stage) variables.stage = String(lead.stage)
          if (lead.lead_quality) variables.quality = String(lead.lead_quality)
          if (lead.city) variables.city = String(lead.city)
          if (lead.state) variables.state = String(lead.state)
          if (lead.source) variables.source = String(lead.source)
          if (lead.crop) variables.crop = String(lead.crop)

          return {
            phone: normalizePhoneDigits(lead.phone_number),
            name: lead.name || lead.customer_name || '',
            variables,
          }
        })

        const addRes = await fetchWithAuth(`/api/phonebooks/${pbId}/contacts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contacts }),
        })
        if (!addRes.ok) {
          const d = await addRes.json().catch(() => ({}))
          throw new Error(d.error || 'Failed to add selected CRM leads to phonebook')
        }
      }

      onSuccess(pbId)
      onClose()
    } catch (err: any) {
      setErrorMsg(err.message || 'Something went wrong')
    } finally {
      setSubmitting(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white dark:bg-gray-950 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">
                {mode === 'create'
                  ? 'Create Phonebook from CRM Leads'
                  : `Add CRM Leads to "${targetPhonebook?.name || 'Phonebook'}"`}
              </h3>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                {mode === 'create'
                  ? 'Name your phonebook and select the CRM leads you want to include.'
                  : 'Search, filter, and select CRM leads to add to this phonebook.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          {/* Phonebook Name (only in create mode) */}
          {mode === 'create' && (
            <div className="px-5 py-3.5 bg-gray-50/70 dark:bg-gray-900/50 border-b border-gray-100 dark:border-gray-800">
              <label className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1.5">
                Phonebook Name *
              </label>
              <input
                type="text"
                value={phonebookName}
                onChange={(e) => setPhonebookName(e.target.value)}
                placeholder="e.g. Hot Leads - November"
                required
                autoFocus
                className="w-full px-3.5 py-2 text-xs rounded-xl bg-white dark:bg-gray-950 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-800 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          )}

          {/* Filters Bar */}
          <div className="px-5 py-3 border-b border-gray-100 dark:border-gray-800 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search CRM leads by name, phone, city..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl bg-gray-100 dark:bg-gray-900 text-gray-900 dark:text-white border border-transparent focus:border-emerald-500 focus:bg-white dark:focus:bg-gray-950 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <Filter className="w-3.5 h-3.5 text-gray-400 hidden sm:block" />
                <select
                  value={stageFilter}
                  onChange={(e) => setStageFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-xl bg-gray-100 dark:bg-gray-900 text-gray-700 dark:text-gray-300 border border-transparent focus:border-emerald-500 focus:outline-none cursor-pointer"
                >
                  <option value="">All Stages</option>
                  {stages.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.label}
                    </option>
                  ))}
                </select>

                <select
                  value={qualityFilter}
                  onChange={(e) => setQualityFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-xl bg-gray-100 dark:bg-gray-900 text-gray-700 dark:text-gray-300 border border-transparent focus:border-emerald-500 focus:outline-none cursor-pointer"
                >
                  <option value="">All Qualities</option>
                  <option value="hot">Hot</option>
                  <option value="warm">Warm</option>
                  <option value="cold">Cold</option>
                </select>

                {isOsmoRo && (
                  <select
                    value={leadTypeFilter}
                    onChange={(e) => setLeadTypeFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-xl bg-gray-100 dark:bg-gray-900 text-gray-700 dark:text-gray-300 border border-transparent focus:border-emerald-500 focus:outline-none cursor-pointer"
                  >
                    <option value="">All Categories</option>
                    <option value="osmo">Osmo</option>
                    <option value="dealer">Dealer</option>
                    <option value="customer">Customer</option>
                    <option value="technician">Technician</option>
                    <option value="unfiltered">Unfiltered</option>
                    <option value="dead_lead">Dead Lead</option>
                  </select>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={toggleSelectAllLoaded}
                  disabled={validLoadedLeads.length === 0}
                  className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline disabled:opacity-40 cursor-pointer"
                >
                  {allLoadedSelected
                    ? `Deselect Loaded (${validLoadedLeads.length})`
                    : `Select All Loaded (${validLoadedLeads.length})`}
                </button>
                {selectedMap.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMap(new Map())}
                    className="text-gray-500 hover:text-red-500 font-medium cursor-pointer"
                  >
                    Clear Selection
                  </button>
                )}
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold">
                {selectedMap.size} selected
              </span>
            </div>
          </div>

          {/* Leads List */}
          <div className="flex-1 overflow-y-auto min-h-[240px]">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-14 text-gray-400 gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-500" />
                <span className="text-xs">Loading CRM leads...</span>
              </div>
            ) : leads.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center px-4">
                <Users className="w-8 h-8 text-gray-300 dark:text-gray-700 mb-2" />
                <p className="text-xs font-bold text-gray-600 dark:text-gray-300">No CRM leads found</p>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Try adjusting your search or filter criteria.
                </p>
              </div>
            ) : (
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-gray-50 dark:bg-gray-900 sticky top-0 z-10 border-b border-gray-100 dark:border-gray-800">
                  <tr>
                    <th className="w-10 px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={allLoadedSelected}
                        onChange={toggleSelectAllLoaded}
                        className="rounded border-gray-300 text-emerald-500 focus:ring-emerald-500 cursor-pointer"
                      />
                    </th>
                    <th className="px-3 py-2.5 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                      Lead
                    </th>
                    <th className="px-3 py-2.5 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                      Phone
                    </th>
                    <th className="px-3 py-2.5 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                      Stage
                    </th>
                    <th className="px-3 py-2.5 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                      Quality
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800/70">
                  {leads.map((lead) => {
                    const phoneDigits = normalizePhoneDigits(lead.phone_number)
                    const isValidPhone = phoneDigits.length >= 10
                    const isChecked = isValidPhone && selectedMap.has(phoneDigits)
                    const stageObj = stages.find((s) => s.name === lead.stage)
                    const qualityKey = String(lead.lead_quality || '').toLowerCase()

                    return (
                      <tr
                        key={lead.id}
                        onClick={() => isValidPhone && toggleLead(lead)}
                        className={`transition-colors ${
                          isValidPhone ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                        } ${
                          isChecked
                            ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                            : 'hover:bg-gray-50 dark:hover:bg-gray-900/40'
                        }`}
                      >
                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            disabled={!isValidPhone}
                            checked={isChecked}
                            onChange={() => toggleLead(lead)}
                            className="rounded border-gray-300 text-emerald-500 focus:ring-emerald-500 cursor-pointer disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-gray-900 dark:text-white truncate max-w-[180px]">
                            {lead.name || lead.customer_name || 'Unknown'}
                          </div>
                          {(lead.city || lead.state) && (
                            <div className="text-[10px] text-gray-400 truncate max-w-[180px]">
                              {[lead.city, lead.state].filter(Boolean).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-gray-600 dark:text-gray-400">
                          {lead.phone_number || <span className="text-red-400">No phone</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              stageObj?.color || 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
                            }`}
                          >
                            {stageObj?.label || lead.stage || 'New'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          {qualityKey ? (
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                QUALITY_BADGE[qualityKey] || 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {qualityKey}
                            </span>
                          ) : (
                            <span className="text-gray-400">--</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}

            {hasMore && !loading && (
              <div className="py-3 flex justify-center border-t border-gray-100 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => fetchLeads(page + 1, true)}
                  disabled={loadingMore}
                  className="px-4 py-1.5 text-xs font-bold rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {loadingMore ? 'Loading more...' : 'Load More Leads'}
                </button>
              </div>
            )}
          </div>

          {/* Error & Footer */}
          {errorMsg && (
            <div className="px-5 py-2 bg-red-50 dark:bg-red-950/30 border-t border-red-200 dark:border-red-900 text-xs text-red-600 dark:text-red-400 font-medium">
              {errorMsg}
            </div>
          )}

          <div className="px-5 py-3.5 border-t border-gray-100 dark:border-gray-800 flex items-center justify-end gap-2.5 bg-gray-50/50 dark:bg-gray-900/30">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-bold rounded-xl border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                (mode === 'create' && !phonebookName.trim()) ||
                (mode === 'add' && selectedMap.size === 0)
              }
              className="px-4 py-2 text-xs font-bold rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  {mode === 'create'
                    ? selectedMap.size > 0
                      ? `Create & Add ${selectedMap.size} Lead${selectedMap.size === 1 ? '' : 's'}`
                      : 'Create Empty Phonebook'
                    : `Add ${selectedMap.size} Lead${selectedMap.size === 1 ? '' : 's'}`}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
