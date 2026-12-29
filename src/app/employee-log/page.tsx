'use client'

import React, { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ClipboardList, Search, RefreshCw, MapPin, ExternalLink, Copy, Check,
  Users, UserPlus, Calendar, X, Image as ImageIcon, ArrowRight, Loader2,
  AlertTriangle, Filter
} from 'lucide-react'
import Sidebar from '@/components/Sidebar'
import { useOrg } from '@/contexts/OrgContext'
import { supabase } from '@/lib/supabaseClient'
import { isOsmoRo2Org } from '@/lib/osmoPhonebooks'
import { EMPLOYEE_REPORT_SCENARIOS, getScenarioConfig } from '@/lib/employeeReportConfig'

interface VisitReport {
  id: string
  lead_id: string | null
  conversation_id: string | null
  employee_name: string
  employee_phone: string | null
  phone_number: string
  phone_last10: string
  contact_name: string | null
  category: string
  previous_category: string | null
  is_new_lead: boolean
  photo_url: string | null
  latitude: number | null
  longitude: number | null
  location_accuracy: number | null
  location_address: string | null
  maps_url: string | null
  details: Record<string, any> | null
  notes: string | null
  created_at: string
  lead?: {
    id: string
    name?: string | null
    customer_name?: string | null
    phone_number?: string | null
    stage?: string | null
    osmo_category?: string | null
    serial_number?: number | string | null
  } | null
}

function formatIST(dateStr: string) {
  try {
    return new Date(dateStr).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  } catch {
    return dateStr
  }
}

export default function EmployeeLogPage() {
  const { profile, org, loading: authLoading } = useOrg()
  const router = useRouter()

  const allowed = isOsmoRo2Org(org, profile?.email)

  const [reports, setReports] = useState<VisitReport[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [setupRequired, setSetupRequired] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState({ total: 0, today: 0, newLeads: 0, matchedLeads: 0 })

  // Filters
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [recordTypeFilter, setRecordTypeFilter] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')

  // UI state
  const [copiedLink, setCopiedLink] = useState(false)
  const [activeReport, setActiveReport] = useState<VisitReport | null>(null)
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null)

  useEffect(() => {
    if (!authLoading && !profile) {
      router.push('/login')
    }
  }, [authLoading, profile, router])

  const fetchReports = useCallback(async (targetPage = 1, append = false) => {
    if (!profile || !allowed) {
      setLoading(false)
      return
    }

    if (append) setLoadingMore(true)
    else setLoading(true)
    setError(null)

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const params = new URLSearchParams({
        page: String(targetPage),
        limit: '25',
      })
      if (targetPage === 1 && !append) params.set('with_stats', '1')
      if (search.trim()) params.set('search', search.trim())
      if (categoryFilter && categoryFilter !== 'all') params.set('category', categoryFilter)
      if (recordTypeFilter) params.set('record_type', recordTypeFilter)
      if (startDate) params.set('start_date', startDate)
      if (endDate) params.set('end_date', endDate)

      const res = await fetch(`/api/employee-reports?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        cache: 'no-store',
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load employee logs')
      }

      if (data.setupRequired) {
        setSetupRequired(true)
      } else {
        setSetupRequired(false)
      }

      if (append) {
        setReports(prev => [...prev, ...(data.reports || [])])
      } else {
        setReports(data.reports || [])
      }
      setPage(targetPage)
      setHasMore(Boolean(data.hasMore))
      if (data.stats) setStats(data.stats)
    } catch (err: any) {
      setError(err.message || 'Could not load reports')
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }, [profile, allowed, search, categoryFilter, recordTypeFilter, startDate, endDate])

  useEffect(() => {
    if (!authLoading && profile && allowed) {
      const t = setTimeout(() => fetchReports(1, false), 150)
      return () => clearTimeout(t)
    }
  }, [authLoading, profile, allowed, fetchReports])

  const copyFormLink = () => {
    if (typeof window === 'undefined') return
    const url = `${window.location.origin}/employee-report`
    navigator.clipboard?.writeText(url).catch(() => {})
    setCopiedLink(true)
    setTimeout(() => setCopiedLink(false), 2000)
  }

  if (authLoading || !profile) {
    return (
      <div className="h-screen flex items-center justify-center bg-gray-50 dark:bg-slate-950">
        <Loader2 className="w-8 h-8 text-emerald-500 animate-spin" />
      </div>
    )
  }

  if (!allowed) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-slate-950 p-6">
        <div className="flex items-center gap-3 mb-8">
          <Sidebar />
          <h1 className="text-xl font-black text-slate-900 dark:text-white">Employee Log</h1>
        </div>
        <div className="max-w-md mx-auto mt-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 text-center">
          <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Not Enabled</h2>
          <p className="text-sm text-slate-500 mt-1">
            Employee Visit Logging is only enabled for OSMO RO 2.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Sidebar />
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-black tracking-tight flex items-center gap-2 truncate">
                <ClipboardList className="w-5 h-5 text-emerald-500 shrink-0" />
                Employee Log
              </h1>
              <p className="text-[11px] text-slate-500 truncate">
                OSMO RO 2 • Field visit submissions mapped to Lead CRM
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyFormLink}
              className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 transition-all"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedLink ? 'Link Copied!' : 'Copy Form Link'}
            </button>
            <Link
              href="/employee-report"
              target="_blank"
              className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
            >
              Open Form
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
            <button
              type="button"
              onClick={() => fetchReports(1, false)}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-all"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        {setupRequired && (
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              Database table <code className="font-mono font-bold">employee_visit_reports</code> is not created yet. Run{' '}
              <code className="font-mono font-bold">supabase/migration_add_employee_visit_reports.sql</code> in your Supabase SQL Editor.
            </div>
          </div>
        )}

        {/* Stats Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
              <ClipboardList className="w-3.5 h-3.5 text-emerald-500" />
              Total Reports
            </div>
            <div className="text-2xl font-black mt-1">{stats.total}</div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-blue-500" />
              Today
            </div>
            <div className="text-2xl font-black mt-1">{stats.today}</div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-indigo-500" />
              New Leads Created
            </div>
            <div className="text-2xl font-black mt-1 text-indigo-600 dark:text-indigo-400">{stats.newLeads}</div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-500" />
              Matched Existing
            </div>
            <div className="text-2xl font-black mt-1 text-emerald-600 dark:text-emerald-400">{stats.matchedLeads}</div>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee, phone, visitor name, location..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="all">All Categories</option>
            {EMPLOYEE_REPORT_SCENARIOS.map(s => (
              <option key={s.key} value={s.key}>{s.shortLabel}</option>
            ))}
          </select>

          <select
            value={recordTypeFilter}
            onChange={(e) => setRecordTypeFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="">All Records</option>
            <option value="new">New Lead Created</option>
            <option value="matched">Matched Existing</option>
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
            title="Start Date"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
            title="End Date"
          />

          {(search || categoryFilter !== 'all' || recordTypeFilter || startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setSearch('')
                setCategoryFilter('all')
                setRecordTypeFilter('')
                setStartDate('')
                setEndDate('')
              }}
              className="px-2.5 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1"
            >
              <Filter className="w-3.5 h-3.5" />
              Reset
            </button>
          )}
        </div>

        {error && (
          <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Table / Cards */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          {loading ? (
            <div className="p-16 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
              Loading employee visit logs...
            </div>
          ) : reports.length === 0 ? (
            <div className="p-16 text-center space-y-2">
              <ClipboardList className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="text-sm font-bold text-slate-700 dark:text-slate-300">
                No employee visit logs yet
              </div>
              <p className="text-xs text-slate-500">
                Share the form link with your employees to start logging field visits.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">Date &amp; Time</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Visitor / Lead</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Record Status</th>
                    <th className="px-4 py-3">Photo</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {reports.map((r) => {
                    const sc = getScenarioConfig(r.category)
                    const prevSc = r.previous_category ? getScenarioConfig(r.previous_category) : null
                    const catChanged = Boolean(r.previous_category && r.previous_category !== r.category)
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap font-medium text-slate-600 dark:text-slate-300">
                          {formatIST(r.created_at)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap font-bold text-slate-900 dark:text-white">
                          {r.employee_name}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {r.contact_name || r.lead?.name || 'Unnamed'}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {r.phone_number}
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-extrabold border ${sc.badgeClass}`}>
                            {sc.shortLabel}
                          </span>
                          {catChanged && prevSc && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5 flex items-center gap-0.5">
                              {prevSc.shortLabel} <ArrowRight className="w-2.5 h-2.5" /> {sc.shortLabel}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                            r.is_new_lead
                              ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                              : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}>
                            {r.is_new_lead ? 'New Lead' : 'Matched'}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {r.photo_url ? (
                            <button
                              type="button"
                              onClick={() => setZoomPhoto(r.photo_url)}
                              className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:ring-2 hover:ring-emerald-500 transition-all"
                              title="View photo"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={r.photo_url} alt="Visit" className="w-full h-full object-cover" />
                            </button>
                          ) : (
                            <span className="text-slate-400 inline-flex items-center gap-1 text-[11px]">
                              <ImageIcon className="w-3.5 h-3.5" /> —
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-[180px]">
                          {r.maps_url ? (
                            <a
                              href={r.maps_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-bold hover:underline"
                            >
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              Open Map
                            </a>
                          ) : null}
                          {r.location_address && (
                            <div className="text-[11px] text-slate-500 truncate" title={r.location_address}>
                              {r.location_address}
                            </div>
                          )}
                          {!r.maps_url && !r.location_address && <span className="text-slate-400">—</span>}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => setActiveReport(r)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-[11px]"
                          >
                            View
                          </button>
                          <Link
                            href={`/leads?search=${encodeURIComponent(r.phone_last10)}&open=1`}
                            className="inline-flex px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 font-bold text-[11px]"
                          >
                            Lead CRM
                          </Link>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {hasMore && (
            <div className="p-4 border-t border-slate-100 dark:border-slate-800 text-center">
              <button
                type="button"
                onClick={() => fetchReports(page + 1, true)}
                disabled={loadingMore}
                className="px-5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Load More Reports
              </button>
            </div>
          )}
        </div>
      </main>

      {/* Details Drawer */}
      {activeReport && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end" onClick={() => setActiveReport(null)}>
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 h-full overflow-y-auto shadow-2xl border-l border-slate-200 dark:border-slate-800 p-5 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-extrabold border mb-1.5 ${getScenarioConfig(activeReport.category).badgeClass}`}>
                  {getScenarioConfig(activeReport.category).label}
                </span>
                <h2 className="text-lg font-black">{activeReport.contact_name || activeReport.phone_number}</h2>
                <p className="text-xs font-mono text-slate-500">{activeReport.phone_number}</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveReport(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {activeReport.photo_url && (
              <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 cursor-zoom-in" onClick={() => setZoomPhoto(activeReport.photo_url)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={activeReport.photo_url} alt="Visit photo" className="w-full max-h-64 object-cover" />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Employee</span>
                <span className="font-bold">{activeReport.employee_name}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Submitted</span>
                <span className="font-bold">{formatIST(activeReport.created_at)}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Record Status</span>
                <span className="font-bold">{activeReport.is_new_lead ? 'New Lead Created' : 'Matched Existing'}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Previous Category</span>
                <span className="font-bold capitalize">{activeReport.previous_category ? getScenarioConfig(activeReport.previous_category).shortLabel : '—'}</span>
              </div>
            </div>

            {(activeReport.maps_url || activeReport.location_address) && (
              <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-1.5 text-xs">
                <div className="text-[10px] font-extrabold uppercase text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" /> Location
                </div>
                {activeReport.location_address && <p className="font-semibold">{activeReport.location_address}</p>}
                {activeReport.maps_url && (
                  <a
                    href={activeReport.maps_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold hover:underline"
                  >
                    Open in Google Maps <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            {/* Submitted Form Details */}
            {activeReport.details && Object.keys(activeReport.details).length > 0 && (
              <div className="space-y-2">
                <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  Filled Form Details
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  {Object.entries(activeReport.details).map(([k, v]) => (
                    <div key={k} className="px-3.5 py-2.5 flex justify-between gap-3 text-xs bg-slate-50/50 dark:bg-slate-900">
                      <span className="text-slate-500 font-semibold capitalize">{k.replace(/_/g, ' ')}</span>
                      <span className="font-bold text-right">{String(v)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeReport.notes && (
              <div className="space-y-1.5">
                <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Remarks</h3>
                <p className="text-xs bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl whitespace-pre-line">{activeReport.notes}</p>
              </div>
            )}

            <Link
              href={`/leads?search=${encodeURIComponent(activeReport.phone_last10)}&open=1`}
              className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md"
            >
              Open Lead in CRM <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* Fullscreen Photo Modal */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <button
            type="button"
            onClick={() => setZoomPhoto(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white"
          >
            <X className="w-6 h-6" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomPhoto}
            alt="Visit photo full view"
            className="max-w-full max-h-[90vh] rounded-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  )
}
