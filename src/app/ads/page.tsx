'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { useOrg } from '@/contexts/OrgContext'
import Sidebar from '@/components/Sidebar'
import AdsLauncherModal from '@/components/ads/AdsLauncherModal'
import SocialPostModal from '@/components/ads/SocialPostModal'
import {
  Megaphone,
  RefreshCw,
  DollarSign,
  MousePointerClick,
  Eye,
  TrendingUp,
  Users,
  Pause,
  Play,
  Search,
  Check,
  X,
  Pencil,
  Unplug,
  AlertTriangle,
  Key,
  ExternalLink,
  Rocket,
  Send,
} from 'lucide-react'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts'

export const dynamic = 'force-dynamic'

type Level = 'campaign' | 'adset' | 'ad'

interface AdAccount {
  id: string
  name: string
  currency: string
  account_status: number
  amount_spent: number
}

interface EntityItem {
  id: string
  name: string
  status: string
  effective_status: string
  objective: string | null
  optimization_goal: string | null
  daily_budget: number | null
  lifetime_budget: number | null
  thumbnail_url: string | null
  metrics: {
    spend: number
    impressions: number
    clicks: number
    ctr: number
    cpc: number
    reach: number
    leads: number
    cpl: number
  }
}

interface Summary {
  spend: number
  impressions: number
  clicks: number
  ctr: number
  cpc: number
  reach: number
  leads: number
}

interface TimelinePoint {
  date: string
  spend: number
  impressions: number
  clicks: number
  leads: number
}

const DATE_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7d', label: 'Last 7 Days' },
  { value: 'last_14d', label: 'Last 14 Days' },
  { value: 'last_30d', label: 'Last 30 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
]

function formatCurrency(amount: number, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount || 0)
  } catch {
    return `${currency} ${(amount || 0).toFixed(2)}`
  }
}

function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toUpperCase()
  const styles =
    s === 'ACTIVE'
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 border-emerald-200 dark:border-emerald-700/50'
      : s === 'PAUSED'
      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 border-amber-200 dark:border-amber-700/50'
      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-200 dark:border-slate-700'

  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${styles}`}>
      {s || 'UNKNOWN'}
    </span>
  )
}

export default function MetaAdsManagerPage() {
  const { profile, loading: authLoading } = useOrg()
  const router = useRouter()

  const [connLoading, setConnLoading] = useState(true)
  const initializedOrgRef = useRef<string | null>(null)
  const [connected, setConnected] = useState(false)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [accountId, setAccountId] = useState<string>('')
  const [currency, setCurrency] = useState<string>('USD')
  const [accounts, setAccounts] = useState<AdAccount[]>([])

  // Connect form
  const [tokenInput, setTokenInput] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')

  // Manager state
  const [datePreset, setDatePreset] = useState('last_7d')
  const [level, setLevel] = useState<Level>('campaign')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PAUSED'>('ALL')
  const [dataLoading, setDataLoading] = useState(false)
  const [summary, setSummary] = useState<Summary>({
    spend: 0,
    impressions: 0,
    clicks: 0,
    ctr: 0,
    cpc: 0,
    reach: 0,
    leads: 0,
  })
  const [timeline, setTimeline] = useState<TimelinePoint[]>([])
  const [entities, setEntities] = useState<EntityItem[]>([])

  // Inline edits
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null)
  const [budgetInput, setBudgetInput] = useState('')
  const [savingBudget, setSavingBudget] = useState(false)
  const [launcherOpen, setLauncherOpen] = useState(false)
  const [socialPostOpen, setSocialPostOpen] = useState(false)

  useEffect(() => {
    if (!authLoading && !profile) router.push('/login')
    if (!authLoading && profile?.role === 'employee') router.push('/chats')
  }, [authLoading, profile, router])

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const { data: { session } } = await supabase.auth.getSession()
    return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}
  }, [])

  const fetchAccounts = useCallback(async () => {
    const headers = await getAuthHeaders()
    const res = await fetch('/api/meta-ads/accounts', { headers })
    const data = await res.json()
    if (res.ok && Array.isArray(data.accounts)) {
      setAccounts(data.accounts)
    }
  }, [getAuthHeaders])

  const checkConnection = useCallback(async (silent = false) => {
    if (!silent) setConnLoading(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const res = await fetch('/api/meta-ads/connection', { headers })
      const data = await res.json()
      if (data.migrationRequired) {
        setMigrationRequired(true)
        setConnected(false)
        return
      }
      setMigrationRequired(false)
      setConnected(Boolean(data.connected))
      setAccountId(data.accountId || '')
      setCurrency(data.currency || 'USD')
      if (data.connected) {
        await fetchAccounts()
      }
    } catch (err: any) {
      setError(err.message || 'Failed to check Meta Ads connection')
    } finally {
      setConnLoading(false)
    }
  }, [getAuthHeaders, fetchAccounts])

  const fetchInsights = useCallback(async () => {
    if (!connected || !accountId) return
    setDataLoading(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const params = new URLSearchParams({
        accountId,
        datePreset,
        level,
      })
      const res = await fetch(`/api/meta-ads/insights?${params.toString()}`, { headers })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load insights')
      }
      setSummary(data.summary)
      setTimeline(data.timeline || [])
      setEntities(data.entities || [])
      if (data.currency) setCurrency(data.currency)
    } catch (err: any) {
      setError(err.message || 'Failed to load Meta Ads data')
    } finally {
      setDataLoading(false)
    }
  }, [connected, accountId, datePreset, level, getAuthHeaders])

  // Handle Facebook OAuth ?code= callback if redirected back from Meta Login
  useEffect(() => {
    const orgId = profile?.org_id
    if (!orgId) return
    if (initializedOrgRef.current === orgId) return
    initializedOrgRef.current = orgId

    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    if (!code) {
      checkConnection()
      return
    }

    const completeOAuth = async () => {
      setConnecting(true)
      setError('')
      try {
        const headers = await getAuthHeaders()
        const res = await fetch('/api/meta-ads/connection', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            redirect_uri: `${window.location.origin}/ads`,
          }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Facebook OAuth failed')
        window.history.replaceState({}, '', '/ads')
        await checkConnection()
      } catch (err: any) {
        setError(err.message || 'Failed to complete Facebook login')
        setConnLoading(false)
      } finally {
        setConnecting(false)
      }
    }
    completeOAuth()
  }, [profile?.org_id, checkConnection, getAuthHeaders])

  useEffect(() => {
    if (connected && accountId) {
      fetchInsights()
    }
  }, [connected, accountId, datePreset, level, fetchInsights])

  const handleTokenConnect = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!tokenInput.trim()) return
    setConnecting(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const res = await fetch('/api/meta-ads/connection', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: tokenInput.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to connect Meta Ads')
      setTokenInput('')
      await checkConnection()
    } catch (err: any) {
      setError(err.message || 'Connection failed')
    } finally {
      setConnecting(false)
    }
  }

  const handleFacebookOAuth = () => {
    const appId = process.env.NEXT_PUBLIC_META_APP_ID
    if (!appId) {
      setError('NEXT_PUBLIC_META_APP_ID is not configured. Use an Access Token below instead.')
      return
    }
    const redirectUri = `${window.location.origin}/ads`
    const scopes = 'ads_read,ads_management,business_management,pages_read_engagement'
    window.location.href = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${appId}&redirect_uri=${encodeURIComponent(
      redirectUri
    )}&scope=${encodeURIComponent(scopes)}&response_type=code`
  }

  const handleAccountChange = async (newAccountId: string) => {
    const matched = accounts.find((a) => a.id === newAccountId)
    setAccountId(newAccountId)
    if (matched?.currency) setCurrency(matched.currency)

    const headers = await getAuthHeaders()
    await fetch('/api/meta-ads/connection', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        account_id: newAccountId,
        account_name: matched?.name || newAccountId,
        currency: matched?.currency || 'USD',
      }),
    })
  }

  const handleDisconnect = async () => {
    if (!confirm('Disconnect Meta from this organization? Both Meta Ads and Social Posts will require reconnecting a token.')) {
      return
    }
    const headers = await getAuthHeaders()
    await fetch('/api/meta-ads/connection', { method: 'DELETE', headers })
    setConnected(false)
    setAccountId('')
    setAccounts([])
    setEntities([])
    setTimeline([])
  }

  const handleToggleStatus = async (entity: EntityItem) => {
    const nextStatus = entity.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE'
    setTogglingId(entity.id)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const res = await fetch('/api/meta-ads/entities', {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityId: entity.id, status: nextStatus }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to update status')

      setEntities((prev) =>
        prev.map((item) =>
          item.id === entity.id
            ? { ...item, status: nextStatus, effective_status: nextStatus }
            : item
        )
      )
    } catch (err: any) {
      setError(err.message || 'Status update failed')
    } finally {
      setTogglingId(null)
    }
  }

  const handleSaveBudget = async (entity: EntityItem) => {
    const val = Number(budgetInput)
    if (!val || val <= 0) return
    setSavingBudget(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const res = await fetch('/api/meta-ads/entities', {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityId: entity.id, dailyBudget: val }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to update budget')

      setEntities((prev) =>
        prev.map((item) => (item.id === entity.id ? { ...item, daily_budget: val } : item))
      )
      setEditingBudgetId(null)
    } catch (err: any) {
      setError(err.message || 'Budget update failed')
    } finally {
      setSavingBudget(false)
    }
  }

  const filteredEntities = useMemo(() => {
    return entities.filter((e) => {
      const matchesSearch = !search.trim() || e.name.toLowerCase().includes(search.toLowerCase())
      const matchesStatus = statusFilter === 'ALL' || e.status === statusFilter
      return matchesSearch && matchesStatus
    })
  }, [entities, search, statusFilter])

  if (authLoading || connLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300">
          <RefreshCw className="w-5 h-5 animate-spin text-emerald-500" />
          <span className="text-sm font-medium">Loading Meta Ads Manager...</span>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-white/80 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Sidebar />
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-blue-600 text-white shadow-sm">
                <Megaphone className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base sm:text-lg font-bold tracking-tight">Meta Ads Manager</h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Monitor performance, toggle status &amp; manage budgets
                </p>
              </div>
            </div>
          </div>

          {connected && (
            <div className="flex flex-wrap items-center gap-2">
              {accounts.length > 0 && (
                <select
                  value={accountId}
                  onChange={(e) => handleAccountChange(e.target.value)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.currency})
                    </option>
                  ))}
                </select>
              )}

              <select
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {DATE_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>

              <button
                onClick={fetchInsights}
                disabled={dataLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <button
                onClick={() => setSocialPostOpen(true)}
                disabled={!accountId}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-colors disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                FB / IG Post
              </button>

              <button
                onClick={() => setLauncherOpen(true)}
                disabled={!accountId}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-sm transition-colors disabled:opacity-50"
              >
                <Rocket className="w-3.5 h-3.5" />
                Launch Ad
              </button>

              <button
                onClick={handleDisconnect}
                title="Disconnect Meta Ads"
                className="p-1.5 rounded-xl text-slate-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 border border-transparent hover:border-red-200 dark:hover:border-red-800/50 transition-colors"
              >
                <Unplug className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {error && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300 text-xs sm:text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {migrationRequired ? (
          <div className="max-w-xl mx-auto mt-10 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700/60 shadow-sm space-y-3">
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-sm">
              <AlertTriangle className="w-5 h-5" />
              Database Migration Required
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              Run <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-xs">supabase/migration_add_meta_ads.sql</code> in your Supabase SQL Editor, then refresh this page.
            </p>
          </div>
        ) : !connected ? (
          /* Connect Meta Ads Onboarding Card */
          <div className="max-w-xl mx-auto mt-8 p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg space-y-6">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
                <Megaphone className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold">Connect Meta Ads Account</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Link your Meta Business / Ad Account to view live campaign metrics and manage ads.
                </p>
              </div>
            </div>

            {process.env.NEXT_PUBLIC_META_APP_ID && (
              <div className="space-y-3">
                <button
                  onClick={handleFacebookOAuth}
                  disabled={connecting}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white font-semibold text-sm transition-colors shadow-sm disabled:opacity-50"
                >
                  <ExternalLink className="w-4 h-4" />
                  Continue with Facebook
                </button>
                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  <span className="shrink mx-3 text-[11px] uppercase font-semibold text-slate-400">
                    or paste access token
                  </span>
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                </div>
              </div>
            )}

            <form onSubmit={handleTokenConnect} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Meta Marketing API Access Token
                </label>
                <div className="relative">
                  <Key className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="EAAG..."
                    required
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Requires <code className="font-mono">ads_read</code> and <code className="font-mono">ads_management</code> permissions. Stored securely on the server per organization.
                </p>
              </div>

              <button
                type="submit"
                disabled={connecting || !tokenInput.trim()}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition-colors disabled:opacity-50"
              >
                {connecting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Verifying Token...
                  </>
                ) : (
                  'Connect Ad Account'
                )}
              </button>
            </form>
          </div>
        ) : (
          <>
            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
              {[
                {
                  label: 'Total Spend',
                  value: formatCurrency(summary.spend, currency),
                  icon: DollarSign,
                  color: 'text-blue-600 dark:text-blue-400 bg-blue-500/10',
                },
                {
                  label: 'Impressions',
                  value: summary.impressions.toLocaleString(),
                  icon: Eye,
                  color: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10',
                },
                {
                  label: 'Clicks',
                  value: summary.clicks.toLocaleString(),
                  icon: MousePointerClick,
                  color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
                },
                {
                  label: 'CTR',
                  value: `${summary.ctr.toFixed(2)}%`,
                  icon: TrendingUp,
                  color: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
                },
                {
                  label: 'Avg CPC',
                  value: formatCurrency(summary.cpc, currency),
                  icon: DollarSign,
                  color: 'text-purple-600 dark:text-purple-400 bg-purple-500/10',
                },
                {
                  label: 'Leads / Results',
                  value: summary.leads.toLocaleString(),
                  icon: Users,
                  color: 'text-pink-600 dark:text-pink-400 bg-pink-500/10',
                },
              ].map((card) => {
                const Icon = card.icon
                return (
                  <div
                    key={card.label}
                    className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {card.label}
                      </span>
                      <div className={`p-1.5 rounded-lg ${card.color}`}>
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                    </div>
                    <div className="text-lg sm:text-xl font-bold tracking-tight">
                      {dataLoading ? '—' : card.value}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Daily Spend & Clicks Chart */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-bold">Daily Performance</h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Spend ({currency}) &amp; Clicks across the selected period
                  </p>
                </div>
              </div>
              <div className="h-64 w-full">
                {timeline.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    {dataLoading ? 'Loading chart...' : 'No daily insights data for this period'}
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={timeline}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
                      <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#334155',
                          borderRadius: '12px',
                          fontSize: '12px',
                          color: '#f8fafc',
                        }}
                      />
                      <Bar yAxisId="left" dataKey="spend" name={`Spend (${currency})`} fill="#3b82f6" radius={[4, 4, 0, 0]} />
                      <Bar yAxisId="right" dataKey="clicks" name="Clicks" fill="#10b981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Campaigns / Ad Sets / Ads Table */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                {/* Level Tabs */}
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                  {(['campaign', 'adset', 'ad'] as Level[]).map((tab) => (
                    <button
                      key={tab}
                      onClick={() => setLevel(tab)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-all ${
                        level === tab
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab === 'adset' ? 'Ad Sets' : `${tab}s`}
                    </button>
                  ))}
                </div>

                {/* Search & Status Filter */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={`Search ${level}s...`}
                      className="pl-8 pr-3 py-1.5 rounded-xl text-xs bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="ACTIVE">Active</option>
                    <option value="PAUSED">Paused</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-semibold">Toggle</th>
                      <th className="py-3 px-4 font-semibold">Name</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      {level !== 'ad' && <th className="py-3 px-4 font-semibold">Daily Budget</th>}
                      <th className="py-3 px-4 font-semibold text-right">Spend</th>
                      <th className="py-3 px-4 font-semibold text-right">Impr.</th>
                      <th className="py-3 px-4 font-semibold text-right">Clicks</th>
                      <th className="py-3 px-4 font-semibold text-right">CTR</th>
                      <th className="py-3 px-4 font-semibold text-right">CPC</th>
                      <th className="py-3 px-4 font-semibold text-right">Leads</th>
                      <th className="py-3 px-4 font-semibold text-right">CPL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {filteredEntities.length === 0 ? (
                      <tr>
                        <td colSpan={level !== 'ad' ? 11 : 10} className="py-10 text-center text-slate-400">
                          {dataLoading ? 'Loading...' : `No ${level}s found`}
                        </td>
                      </tr>
                    ) : (
                      filteredEntities.map((item) => {
                        const isActive = item.status === 'ACTIVE'
                        return (
                          <tr
                            key={item.id}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-3 px-4">
                              <button
                                onClick={() => handleToggleStatus(item)}
                                disabled={togglingId === item.id || (item.status !== 'ACTIVE' && item.status !== 'PAUSED')}
                                title={isActive ? 'Pause' : 'Resume'}
                                className={`p-1.5 rounded-lg border transition-colors disabled:opacity-40 ${
                                  isActive
                                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700 hover:text-emerald-500'
                                }`}
                              >
                                {togglingId === item.id ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : isActive ? (
                                  <Pause className="w-3.5 h-3.5" />
                                ) : (
                                  <Play className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </td>

                            <td className="py-3 px-4 max-w-[240px]">
                              <div className="flex items-center gap-2.5">
                                {item.thumbnail_url && (
                                  <img
                                    src={item.thumbnail_url}
                                    alt={item.name}
                                    className="w-8 h-8 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                                  />
                                )}
                                <div className="min-w-0">
                                  <div className="font-semibold truncate">{item.name}</div>
                                  {(item.objective || item.optimization_goal) && (
                                    <div className="text-[10px] text-slate-400 truncate">
                                      {item.objective || item.optimization_goal}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <StatusBadge status={item.effective_status || item.status} />
                            </td>

                            {level !== 'ad' && (
                              <td className="py-3 px-4">
                                {editingBudgetId === item.id ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min="1"
                                      step="0.01"
                                      value={budgetInput}
                                      onChange={(e) => setBudgetInput(e.target.value)}
                                      className="w-20 px-2 py-1 rounded-lg text-xs bg-slate-100 dark:bg-slate-800 border border-blue-500 focus:outline-none"
                                    />
                                    <button
                                      onClick={() => handleSaveBudget(item)}
                                      disabled={savingBudget}
                                      className="p-1 text-emerald-500 hover:bg-emerald-500/10 rounded"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() => setEditingBudgetId(null)}
                                      className="p-1 text-slate-400 hover:bg-slate-500/10 rounded"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : item.daily_budget ? (
                                  <button
                                    onClick={() => {
                                      setEditingBudgetId(item.id)
                                      setBudgetInput(String(item.daily_budget))
                                    }}
                                    className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 hover:text-blue-500 group"
                                  >
                                    <span>{formatCurrency(item.daily_budget, currency)}/d</span>
                                    <Pencil className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                                  </button>
                                ) : item.lifetime_budget ? (
                                  <span className="text-slate-500">
                                    {formatCurrency(item.lifetime_budget, currency)} (Lifetime)
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            )}

                            <td className="py-3 px-4 text-right font-semibold">
                              {formatCurrency(item.metrics.spend, currency)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {item.metrics.impressions.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {item.metrics.clicks.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {item.metrics.ctr.toFixed(2)}%
                            </td>
                            <td className="py-3 px-4 text-right">
                              {formatCurrency(item.metrics.cpc, currency)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                              {item.metrics.leads}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {item.metrics.leads > 0
                                ? formatCurrency(item.metrics.cpl, currency)
                                : '—'}
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </main>

      <AdsLauncherModal
        open={launcherOpen}
        accountId={accountId}
        currency={currency}
        onClose={() => setLauncherOpen(false)}
        onLaunched={() => fetchInsights()}
      />

      <SocialPostModal
        open={socialPostOpen}
        accountId={accountId}
        onClose={() => setSocialPostOpen(false)}
      />
    </div>
  )
}
