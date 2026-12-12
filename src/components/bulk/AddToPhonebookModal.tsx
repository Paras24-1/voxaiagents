'use client'

import { useState, useEffect, useMemo } from 'react'
import { X, BookOpen, Plus, Loader2, CheckCircle2, Users } from 'lucide-react'
import { fetchWithAuth } from '@/lib/supabaseClient'

export interface PhonebookContactInput {
  phone_number?: string | null
  phone?: string | null
  name?: string | null
  customer_name?: string | null
  stage?: string | null
  lead_quality?: string | null
  city?: string | null
  state?: string | null
  source?: string | null
  crop?: string | null
}

interface AddToPhonebookModalProps {
  isOpen: boolean
  onClose: () => void
  contacts: PhonebookContactInput[]
  onSuccess?: (result: { phonebookId: string; phonebookName: string; count: number }) => void
}

function normalizePhoneDigits(raw: string | null | undefined): string {
  let digits = String(raw || '').replace(/\D/g, '')
  if (digits.length === 10 && /^[6789]/.test(digits)) {
    digits = '91' + digits
  }
  return digits
}

export default function AddToPhonebookModal({
  isOpen,
  onClose,
  contacts,
  onSuccess,
}: AddToPhonebookModalProps) {
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [phonebooks, setPhonebooks] = useState<any[]>([])
  const [loadingPhonebooks, setLoadingPhonebooks] = useState(false)
  const [selectedPhonebookId, setSelectedPhonebookId] = useState('')
  const [newPhonebookName, setNewPhonebookName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // Deduplicate & validate contacts by normalized phone number
  const { validContacts, skippedCount } = useMemo(() => {
    const map = new Map<string, { phone: string; name: string; variables: Record<string, string> }>()
    let skipped = 0

    for (const c of contacts) {
      const phone = normalizePhoneDigits(c.phone_number ?? c.phone)
      if (phone.length < 10) {
        skipped++
        continue
      }
      if (!map.has(phone)) {
        const variables: Record<string, string> = {}
        if (c.stage) variables.stage = String(c.stage)
        if (c.lead_quality) variables.quality = String(c.lead_quality)
        if (c.city) variables.city = String(c.city)
        if (c.state) variables.state = String(c.state)
        if (c.source) variables.source = String(c.source)
        if (c.crop) variables.crop = String(c.crop)

        map.set(phone, {
          phone,
          name: (c.name || c.customer_name || '').trim(),
          variables,
        })
      }
    }

    return { validContacts: Array.from(map.values()), skippedCount: skipped }
  }, [contacts])

  useEffect(() => {
    if (!isOpen) return
    setErrorMsg('')
    setNewPhonebookName('')
    setLoadingPhonebooks(true)

    fetchWithAuth('/api/phonebooks')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load phonebooks')
        const data = await res.json()
        const list = Array.isArray(data) ? data : []
        setPhonebooks(list)
        if (list.length > 0) {
          setMode('existing')
          setSelectedPhonebookId((prev) => (prev && list.some((p: any) => p.id === prev) ? prev : list[0].id))
        } else {
          setMode('new')
          setSelectedPhonebookId('')
        }
      })
      .catch((err) => {
        console.error('Error loading phonebooks:', err)
        setErrorMsg('Failed to load existing phonebooks.')
      })
      .finally(() => setLoadingPhonebooks(false))
  }, [isOpen])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')

    if (validContacts.length === 0) {
      setErrorMsg('None of the selected contacts have a valid phone number.')
      return
    }
    if (mode === 'existing' && !selectedPhonebookId) {
      setErrorMsg('Please select a phonebook.')
      return
    }
    if (mode === 'new' && !newPhonebookName.trim()) {
      setErrorMsg('Please enter a name for the new phonebook.')
      return
    }

    setSubmitting(true)
    try {
      let pbId = selectedPhonebookId
      let pbName = phonebooks.find((p) => p.id === selectedPhonebookId)?.name || ''

      if (mode === 'new') {
        const createRes = await fetchWithAuth('/api/phonebooks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: newPhonebookName.trim() }),
        })
        if (!createRes.ok) {
          const d = await createRes.json().catch(() => ({}))
          throw new Error(d.error || 'Failed to create phonebook')
        }
        const created = await createRes.json()
        pbId = created.id
        pbName = created.name || newPhonebookName.trim()
      }

      const addRes = await fetchWithAuth(`/api/phonebooks/${pbId}/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contacts: validContacts }),
      })
      if (!addRes.ok) {
        const d = await addRes.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to add contacts to phonebook')
      }

      onSuccess?.({ phonebookId: pbId, phonebookName: pbName, count: validContacts.length })
      onClose()
    } catch (err: any) {
      setErrorMsg(err.message || 'Something went wrong')
    } finally {
      setSubmitting(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="absolute inset-0" onClick={() => !submitting && onClose()} />

      <div className="relative bg-white dark:bg-gray-950 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-2xl w-full max-w-md overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-800/60 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">
                Add to Phonebook
              </h3>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Save selected contact{validContacts.length === 1 ? '' : 's'} for bulk campaigns
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-xl text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Contact summary */}
          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-800/50">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              <Users className="w-4 h-4" />
              <span>
                {validContacts.length} valid contact{validContacts.length === 1 ? '' : 's'} selected
              </span>
            </div>
            {skippedCount > 0 && (
              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                {skippedCount} invalid skipped
              </span>
            )}
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-gray-100 dark:bg-gray-900 border border-gray-200/70 dark:border-gray-800">
            <button
              type="button"
              onClick={() => {
                setMode('existing')
                setErrorMsg('')
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                mode === 'existing'
                  ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-sm'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Existing Phonebook
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('new')
                setErrorMsg('')
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                mode === 'new'
                  ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-sm'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              New Phonebook
            </button>
          </div>

          {/* Target Selection */}
          {mode === 'existing' ? (
            <div>
              <label className="block text-[11px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1.5">
                Select Phonebook
              </label>
              {loadingPhonebooks ? (
                <div className="flex items-center gap-2 py-3 px-3 rounded-xl border border-gray-200 dark:border-gray-800 text-xs text-gray-500">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
                  Loading phonebooks...
                </div>
              ) : phonebooks.length === 0 ? (
                <div className="p-3 rounded-xl border border-dashed border-gray-300 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400 text-center">
                  No phonebooks found yet. Switch to <strong>New Phonebook</strong> to create one.
                </div>
              ) : (
                <select
                  value={selectedPhonebookId}
                  onChange={(e) => setSelectedPhonebookId(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs font-semibold rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {phonebooks.map((pb) => (
                    <option key={pb.id} value={pb.id}>
                      {pb.name} ({pb.contact_count ?? pb.contacts_count ?? 0} contacts)
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1.5">
                New Phonebook Name *
              </label>
              <input
                type="text"
                value={newPhonebookName}
                onChange={(e) => setNewPhonebookName(e.target.value)}
                placeholder="e.g. Hot Leads - December"
                autoFocus
                className="w-full px-3.5 py-2.5 text-xs font-medium rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}

          {errorMsg && (
            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 px-3 py-2 rounded-xl">
              {errorMsg}
            </p>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-bold text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                validContacts.length === 0 ||
                (mode === 'existing' && !selectedPhonebookId) ||
                (mode === 'new' && !newPhonebookName.trim())
              }
              className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl shadow-md shadow-emerald-600/20 disabled:opacity-50 flex items-center gap-1.5 transition-all cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {mode === 'new' ? 'Create & Add Contacts' : 'Add to Phonebook'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
