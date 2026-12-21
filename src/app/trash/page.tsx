'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import {
  Trash2,
  RotateCcw,
  Search,
  MessageSquare,
  Users,
  RefreshCw,
  Loader2,
  X,
  AlertCircle,
  Clock
} from 'lucide-react'
import Sidebar from '@/components/Sidebar'
import { useOrg } from '@/contexts/OrgContext'
import { fetchWithAuth } from '@/lib/supabaseClient'
import { formatDistanceToNow } from 'date-fns'

export const dynamic = 'force-dynamic'

type TrashTab = 'all' | 'chats' | 'leads'

interface TrashItem {
  id: string
  kind: 'chat' | 'lead'
  name: string
  phone: string
  preview: string
  deletedAt: string | null
  platform?: string
}

export default function TrashPage() {
  const { profile, loading: authLoading } = useOrg()
  const router = useRouter()

  useEffect(() => {
    if (!authLoading && !profile) router.push('/login')
  }, [profile, authLoading, router])

  if (authLoading || !profile) {
    return (
      <div className="h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
        <div className="w-10 h-10 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  return <TrashContent />
}

function TrashContent() {
  const { org } = useOrg()
  const [tab, setTab] = useState<TrashTab>('all')
  const [search, setSearch] = useState('')
  const [chats, setChats] = useState<TrashItem[]>([])
  const [leads, setLeads] = useState<TrashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const fetchTrash = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)

      const [chatsRes, leadsRes] = await Promise.all([
        fetchWithAuth(`/api/conversations?deleted=true&limit=200&_t=${Date.now()}`, { cache: 'no-store' }),
        fetchWithAuth(`/api/leads/list?deleted=true&limit=200&_t=${Date.now()}`, { cache: 'no-store' })
      ])

      const chatsJson = chatsRes.ok ? await chatsRes.json() : []
      const leadsJson = leadsRes.ok ? await leadsRes.json() : []

      const rawChats = Array.isArray(chatsJson) ? chatsJson : (chatsJson.conversations || chatsJson.data || [])
      const rawLeads = Array.isArray(leadsJson) ? leadsJson : (leadsJson.leads || leadsJson.data || [])

      setChats(
        rawChats.map((c: any) => ({
          id: c.id,
          kind: 'chat' as const,
          name: c.name || c.phone_number || 'Unnamed Chat',
          phone: c.phone_number || '',
          preview: c.last_message || 'No messages',
          deletedAt: c.updated_at || c.created_at || null,
          platform: (c.platform || 'whatsapp').replace(/^deleted:/, '')
        }))
      )

      setLeads(
        rawLeads.map((l: any) => ({
          id: l.id,
          kind: 'lead' as const,
          name: l.name || l.customer_name || l.phone_number || 'Unnamed Lead',
          phone: l.phone_number || '',
          preview: l.summary || l.conversation_summary || l.last_message || l.intent || 'CRM Lead record',
          deletedAt: l.deleted_at || l.updated || l.created_at || null
        }))
      )
    } catch (err: any) {
      setError(err.message || 'Failed to load Trash items')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (org?.id) fetchTrash()
  }, [org?.id, fetchTrash])

  const allItems = useMemo(() => {
    const merged = [...chats, ...leads]
    return merged.sort((a, b) => {
      const ta = a.deletedAt ? new Date(a.deletedAt).getTime() : 0
      const tb = b.deletedAt ? new Date(b.deletedAt).getTime() : 0
      return tb - ta
    })
  }, [chats, leads])

  const visibleItems = useMemo(() => {
    const base = tab === 'chats' ? chats : tab === 'leads' ? leads : allItems
    if (!search.trim()) return base
    const q = search.toLowerCase()
    return base.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.phone.toLowerCase().includes(q) ||
        i.preview.toLowerCase().includes(q)
    )
  }, [tab, chats, leads, allItems, search])

  const handleRestore = async (item: TrashItem) => {
    setBusyId(`${item.kind}:${item.id}`)
    try {
      if (item.kind === 'chat') {
        const res = await fetchWithAuth(`/api/conversations/${item.id}/restore`, { method: 'POST' })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Failed to restore chat')
        setChats((prev) => prev.filter((c) => c.id !== item.id))
      } else {
        const res = await fetchWithAuth('/api/leads/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: item.id })
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Failed to restore lead')
        setLeads((prev) => prev.filter((l) => l.id !== item.id))
      }
    } catch (err: any) {
      alert(err.message || 'Restore failed')
    } finally {
      setBusyId(null)
    }
  }

  const handlePermanentDelete = async (item: TrashItem) => {
    if (item.kind !== 'chat') return
    if (!window.confirm('Permanently delete this chat and its messages? The CRM Lead record will stay safe.')) return

    setBusyId(`${item.kind}:${item.id}`)
    try {
      const res = await fetchWithAuth(`/api/conversations/${item.id}?permanent=true`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to delete permanently')
      setChats((prev) => prev.filter((c) => c.id !== item.id))
    } catch (err: any) {
      alert(err.message || 'Delete failed')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="h-[100dvh] pb-safe flex flex-col overflow-hidden bg-gray-50 dark:bg-gray-950">
      {/* Header */}
      <header className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 pt-safe px-3 md:px-6 py-3 md:py-4 shrink-0 shadow-sm z-10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 md:gap-4 min-w-0">
          <Sidebar />
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4 text-red-500" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm md:text-base font-extrabold text-gray-900 dark:text-white tracking-tight truncate">
                  Trash
                </h1>
                {!loading && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 shrink-0">
                    {allItems.length}
                  </span>
                )}
              </div>
              <p className="hidden sm:block text-[11px] text-gray-500 dark:text-gray-400 truncate">
                All deleted chats and CRM leads in one place — recover anything anytime
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchTrash}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-3 md:p-6 pb-24 md:pb-8 space-y-4">
        {/* Tabs & Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-sm self-start">
            {(
              [
                { id: 'all', label: `All (${allItems.length})` },
                { id: 'chats', label: `Chats (${chats.length})` },
                { id: 'leads', label: `CRM Leads (${leads.length})` }
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="w-full sm:max-w-xs relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search deleted items..."
              className="w-full pl-9 pr-8 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="font-semibold">{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-gray-400">
            <Loader2 className="w-7 h-7 animate-spin text-emerald-500 mb-2" />
            <span className="text-xs font-medium">Loading Trash...</span>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center bg-white dark:bg-gray-900/50 border border-dashed border-gray-200 dark:border-gray-800 rounded-3xl">
            <div className="w-16 h-16 rounded-2xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex items-center justify-center mb-4 text-gray-400">
              <Trash2 className="w-8 h-8 opacity-40" />
            </div>
            <h3 className="text-sm font-extrabold text-gray-900 dark:text-white">Trash is empty</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-xs">
              {search
                ? 'No deleted items match your search.'
                : 'Anything deleted from Chats or Lead CRM will appear here so you can restore it anytime.'}
            </p>
          </div>
        ) : (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden shadow-sm divide-y divide-gray-100 dark:divide-gray-800">
            {visibleItems.map((item) => {
              const isBusy = busyId === `${item.kind}:${item.id}`
              return (
                <div
                  key={`${item.kind}-${item.id}`}
                  className="p-3.5 md:p-4 flex items-center gap-3 md:gap-4 hover:bg-gray-50/70 dark:hover:bg-gray-800/40 transition-colors"
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      item.kind === 'chat'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-800/50'
                        : 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200/60 dark:border-blue-800/50'
                    }`}
                  >
                    {item.kind === 'chat' ? (
                      <MessageSquare className="w-4 h-4" />
                    ) : (
                      <Users className="w-4 h-4" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                        {item.name}
                      </h3>
                      <span
                        className={`text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-md ${
                          item.kind === 'chat'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {item.kind === 'chat' ? `Chat${item.platform ? ` · ${item.platform}` : ''}` : 'CRM Lead'}
                      </span>
                      {item.phone && (
                        <span className="text-[11px] font-mono text-gray-500 dark:text-gray-400">
                          {item.phone}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                      {item.preview}
                    </p>
                    {item.deletedAt && (
                      <p className="text-[10px] text-gray-400 flex items-center gap-1 mt-1">
                        <Clock className="w-3 h-3" />
                        <span>{formatDistanceToNow(new Date(item.deletedAt), { addSuffix: true })}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRestore(item)}
                      disabled={isBusy}
                      className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>Restore</span>
                    </button>
                    {item.kind === 'chat' && (
                      <button
                        type="button"
                        onClick={() => handlePermanentDelete(item)}
                        disabled={isBusy}
                        className="p-2 rounded-xl bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/50 text-red-500 border border-red-200/50 dark:border-red-900/50 disabled:opacity-50 transition-colors cursor-pointer"
                        title="Delete chat forever (CRM Lead stays safe)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}
