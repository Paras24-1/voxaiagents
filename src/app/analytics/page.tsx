'use client'

import { useState, useEffect, useRef } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { 
  Users, 
  MessageSquare, 
  Clock, 
  UserPlus, 
  MessageCircle, 
  Calendar, 
  CheckCircle, 
  AlertTriangle, 
  Award,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  User
} from 'lucide-react'
import Link from 'next/link'
import Sidebar from '@/components/Sidebar'
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer, 
  PieChart, 
  Pie, 
  Cell 
} from 'recharts'
import { useOrg } from '@/contexts/OrgContext'
import { useRouter } from 'next/navigation'

interface EmployeeStats {
  id: string
  name: string
  email: string
  total_assigned: number
  active: number
  completed: number
}

interface TimelineItem {
  date: string
  dateKey?: string
  count: number
}

function getTodayDateKey() {
  return new Date().toISOString().split('T')[0]
}

function shiftDateKey(dateKey: string, deltaDays: number) {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().split('T')[0]
}

function formatDisplayDate(dateKey: string) {
  if (!dateKey) return ''
  const [y, m, d] = dateKey.split('-').map(Number)
  if (!y || !m || !d) return dateKey
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

interface Stats {
  stage_counts: {
    new: number
    interested: number
    booking: number
    confirmed: number
    completed: number
    cancelled: number
    followup: number
    not_interested: number
    call_done: number
    low_budget: number
    hot_customer: number
  }
  total_conversations: number
  total_assigned: number
  total_unassigned: number
  total_active: number
  total_completed: number
  employees: EmployeeStats[]
  timeline: TimelineItem[]
}

const COLORS = ['#6366f1', '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4']

const STAGE_COLORS: Record<string, string> = {
  new: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  interested: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  booking: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  confirmed: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  completed: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  followup: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300',
  not_interested: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
  call_done: 'bg-lime-100 text-lime-700 dark:bg-lime-900/40 dark:text-lime-300',
  low_budget: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  hot_customer: 'bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300',
  not_connected: 'bg-slate-100 text-slate-700 dark:bg-slate-900/40 dark:text-slate-300',
  joined: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  not_joined: 'bg-zinc-150 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  unknown: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
}

export const dynamic = 'force-dynamic'

export default function AnalyticsPage() {
  const { profile, loading: authLoading } = useOrg()
  const router = useRouter()

  useEffect(() => {
    if (!authLoading && !profile) router.push('/login')
    if (!authLoading && profile?.role === 'employee') router.push('/chats')
  }, [profile, authLoading, router])

  if (authLoading || !profile) return (
    <div className="h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
      <div className="w-10 h-10 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
    </div>
  )

  return <AnalyticsContent />
}

function AnalyticsContent() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const { org } = useOrg()

  // Daily Leads Inspector states
  const todayKey = getTodayDateKey()
  const [inspectorDate, setInspectorDate] = useState(todayKey)
  const [inspectorLeads, setInspectorLeads] = useState<any[]>([])
  const [inspectorLoading, setInspectorLoading] = useState(false)
  const [inspectorSearch, setInspectorSearch] = useState('')
  const [inspectorStage, setInspectorStage] = useState('all')
  const inspectorDateRef = useRef(inspectorDate)
  inspectorDateRef.current = inspectorDate

  const fetchInspectorLeads = async (targetDate = inspectorDate) => {
    if (!org?.id || !targetDate) return
    setInspectorLoading(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      const res = await fetch(
        `/api/analytics/inspector?date=${encodeURIComponent(targetDate)}`,
        { headers, cache: 'no-store' }
      )
      if (!res.ok) throw new Error('Failed to fetch inspector leads')
      const json = await res.json()
      setInspectorLeads(json.leads || [])
    } catch (err) {
      console.error('Failed to inspect daily leads:', err)
      setInspectorLeads([])
    } finally {
      setInspectorLoading(false)
    }
  }

  useEffect(() => {
    setInspectorStage('all')
    fetchInspectorLeads(inspectorDate)
  }, [inspectorDate, org?.id])

  const inspectorStageCounts = inspectorLeads.reduce((acc: Record<string, number>, lead) => {
    const stageKey = lead.stage || 'new'
    acc[stageKey] = (acc[stageKey] || 0) + 1
    return acc
  }, {})

  const filteredInspectorLeads = inspectorLeads.filter(lead => {
    if (inspectorStage !== 'all' && (lead.stage || 'new') !== inspectorStage) return false
    const searchStr = inspectorSearch.trim().toLowerCase()
    if (!searchStr) return true
    const nameStr = (lead.name || '').toLowerCase()
    const phoneStr = (lead.phone_number || '').toLowerCase()
    const stageStr = (lead.stage || 'new').toLowerCase()
    const assignedStr = (lead.assigned_name || '').toLowerCase()
    return nameStr.includes(searchStr) || phoneStr.includes(searchStr) || stageStr.includes(searchStr) || assignedStr.includes(searchStr)
  })

  const fetchStats = async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      const res = await fetch('/api/analytics', { headers, cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to fetch analytics')
      const data = await res.json()
      setStats(data)
    } catch (err) {
      console.error('Failed to fetch stats:', err)
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    fetchStats()
    const handleRefresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      fetchStats(true)
      fetchInspectorLeads(inspectorDateRef.current)
    }
    const interval = setInterval(handleRefresh, 60000)
    window.addEventListener('focus', handleRefresh)
    document.addEventListener('visibilitychange', handleRefresh)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', handleRefresh)
      document.removeEventListener('visibilitychange', handleRefresh)
    }
  }, [org?.id])

  if (loading) return (
    <div className="h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
      <div className="text-center">
        <div className="w-12 h-12 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <p className="text-gray-500 dark:text-gray-400">Loading analytics...</p>
      </div>
    </div>
  )

  if (!stats) return (
    <div className="h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
      <p className="text-gray-500 dark:text-gray-400">Failed to load analytics</p>
    </div>
  )

  const chartData = stats.employees.map(emp => ({
    name: emp.name.split(' ')[0],
    assigned: emp.total_assigned,
    active: emp.active,
    completed: emp.completed,
  }))

  const pieData = [
    { name: 'Unassigned', value: stats.total_unassigned },
    ...stats.employees.map(emp => ({ name: emp.name.split(' ')[0], value: emp.total_assigned }))
  ].filter(d => d.value > 0)

  // Stage calculations
  const stageCounts = (stats.stage_counts || {}) as Record<string, number>
  const getCount = (stage: string) => stageCounts[stage] || 0

  const newLeads = getCount('new')
  const engaged = getCount('interested') + getCount('followup') + getCount('hot_customer')
  const booked = getCount('booking') + getCount('call_done')
  const converted = getCount('confirmed') + getCount('completed')

  const cancelled = getCount('cancelled')
  const lowBudget = getCount('low_budget')
  const notInterested = getCount('not_interested')
  const lostCount = cancelled + lowBudget + notInterested

  const baseCount = newLeads || stats.total_conversations || 1
  const engagedRate = Math.round((engaged / baseCount) * 100)
  const bookedRate = Math.round((booked / baseCount) * 100)
  const convertedRate = Math.round((converted / baseCount) * 100)

  const calculateDropOff = (prev: number, curr: number) => {
    if (prev <= 0) return 0
    const diff = prev - curr
    if (diff <= 0) return 0
    return Math.round((diff / prev) * 100)
  }

  const dropoff1 = calculateDropOff(newLeads, engaged)
  const dropoff2 = calculateDropOff(engaged, booked)
  const dropoff3 = calculateDropOff(booked, converted)

  const conversionRate = stats.total_conversations > 0
    ? Math.round((converted / stats.total_conversations) * 100)
    : 0

  const sortedEmployees = [...stats.employees].sort((a, b) => {
    const rateA = a.total_assigned > 0 ? (a.completed / a.total_assigned) : 0
    const rateB = b.total_assigned > 0 ? (b.completed / b.total_assigned) : 0
    if (rateA === rateB) return b.completed - a.completed
    return rateB - rateA
  })

  const getRankBadge = (index: number) => {
    if (index === 0) return <span className="flex items-center justify-center w-6 h-6 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/30 text-xs font-bold">🥇</span>
    if (index === 1) return <span className="flex items-center justify-center w-6 h-6 rounded-full bg-slate-400/10 text-slate-400 border border-slate-400/30 text-xs font-bold">🥈</span>
    if (index === 2) return <span className="flex items-center justify-center w-6 h-6 rounded-full bg-amber-700/10 text-amber-700 border border-amber-700/30 text-xs font-bold">🥉</span>
    return <span className="flex items-center justify-center w-6 h-6 rounded-full bg-gray-150 dark:bg-gray-800 text-gray-500 text-xs font-semibold">{index + 1}</span>
  }

  return (
    <div className="h-[100dvh] pb-safe flex flex-col overflow-hidden bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      <header className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 pt-safe px-3 md:px-6 py-3 md:py-4 shrink-0 shadow-sm">
        <div className="flex items-center gap-2.5 md:gap-4 min-w-0">
          <Sidebar />
          <div className="min-w-0">
            <h1 className="text-base md:text-xl font-extrabold text-gray-900 dark:text-white tracking-tight truncate">Analytics Dashboard</h1>
            <p className="hidden md:block text-sm text-gray-500 dark:text-gray-400">{org?.name} — Pipeline efficiency & agent performance</p>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-3 md:p-6 pb-24 md:pb-8 space-y-4 md:space-y-8">
        {/* Row 1: Quick Metric Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <StatCard 
            icon={<MessageSquare className="w-5 h-5 animate-pulse text-indigo-500" />} 
            label="Total Conversations" 
            value={stats.total_conversations} 
            description="Total database records sync"
            color="indigo" 
          />
          <StatCard 
            icon={<Users className="w-5 h-5 text-emerald-500" />} 
            label="Assigned Chats" 
            value={stats.total_assigned} 
            description="Managed by active operators"
            color="emerald" 
          />
          <StatCard 
            icon={<Clock className="w-5 h-5 text-amber-500" />} 
            label="Unassigned Queue" 
            value={stats.total_unassigned ?? Math.max(0, (stats.total_conversations || 0) - (stats.total_assigned || 0))} 
            description="Awaiting assignment response"
            color="amber" 
          />
        </div>

        {/* Daily Lead Trend Chart + Interactive Day-wise Leads Breakdown */}
        <div className="bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 p-6 shadow-sm">
          <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-emerald-500" />
                Daily Lead Generation Trend
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">Click any day bar to see the specific leads that came in that day</p>
            </div>
            <div className="px-3 py-1 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold rounded-full uppercase tracking-wider w-fit">
              Last 30 Days
            </div>
          </div>

          {/* Interactive Bar Chart */}
          <div className="h-48 flex items-end justify-between gap-1 sm:gap-1.5 pt-6 border-b border-gray-200 dark:border-gray-800">
            {stats.timeline?.map((day, idx) => {
              const maxVal = Math.max(...(stats.timeline?.map(d => d.count) || []), 5)
              const heightPercent = (day.count / maxVal) * 100
              const isSelected = Boolean(day.dateKey && day.dateKey === inspectorDate)
              return (
                <button
                  type="button"
                  key={day.dateKey || idx}
                  onClick={() => day.dateKey && setInspectorDate(day.dateKey)}
                  title={`${day.count} ${day.count === 1 ? 'lead' : 'leads'} on ${day.date} — click to inspect`}
                  aria-label={`View ${day.count} leads for ${day.date}`}
                  aria-pressed={isSelected}
                  className="flex-1 h-full flex flex-col justify-end items-center group relative focus:outline-none cursor-pointer"
                >
                  {/* Selected count pill or hover tooltip */}
                  <div className={`absolute bottom-full mb-1.5 flex flex-col items-center z-10 pointer-events-none transition-opacity ${isSelected ? 'flex opacity-100' : 'hidden group-hover:flex'}`}>
                    <div className={`text-[9px] font-bold px-2 py-1 rounded-lg shadow-md whitespace-nowrap ${
                      isSelected
                        ? 'bg-emerald-600 text-white'
                        : 'bg-gray-950 dark:bg-white text-white dark:text-gray-900'
                    }`}>
                      {day.count} {day.count === 1 ? 'lead' : 'leads'} ({day.date})
                    </div>
                    <div className={`w-1.5 h-1.5 rotate-45 -mt-1 ${
                      isSelected ? 'bg-emerald-600' : 'bg-gray-950 dark:bg-white'
                    }`} />
                  </div>
                  {/* Vertical Bar */}
                  <div
                    style={{ height: `${Math.max(heightPercent, day.count > 0 ? 6 : 2)}%` }}
                    className={`w-full rounded-t transition-all ${
                      isSelected
                        ? 'bg-gradient-to-t from-emerald-600 to-teal-400 ring-2 ring-emerald-400/70 shadow-md shadow-emerald-500/20'
                        : day.count > 0
                          ? 'bg-gradient-to-t from-emerald-500/25 to-emerald-500 group-hover:from-emerald-400 group-hover:to-teal-400 shadow-inner'
                          : 'bg-gray-200 dark:bg-gray-800 group-hover:bg-gray-300 dark:group-hover:bg-gray-700'
                    }`}
                  />
                </button>
              )
            })}
          </div>
          {/* Legend Labels */}
          <div className="flex justify-between text-[9px] font-bold text-gray-400 mt-2 px-1">
            <span>{stats.timeline?.[0]?.date}</span>
            <span>{stats.timeline?.[14]?.date}</span>
            <span>{stats.timeline?.[29]?.date}</span>
          </div>

          {/* Day-wise Leads Breakdown Panel */}
          <div className="mt-6 pt-5 border-t border-gray-200 dark:border-gray-800">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
              <div>
                <h4 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
                  <span>Leads on {formatDisplayDate(inspectorDate)}</span>
                  {!inspectorLoading && (
                    <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-900/40">
                      {inspectorLeads.length} {inspectorLeads.length === 1 ? 'lead' : 'leads'}
                    </span>
                  )}
                </h4>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                  Showing specific leads received on this date (UTC day window, matching the chart bars above)
                </p>
              </div>

              {/* Date Navigation Controls */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setInspectorDate(prev => shiftDateKey(prev, -1))}
                  className="p-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 transition-colors"
                  title="Previous day"
                  aria-label="Previous day"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <input
                  type="date"
                  value={inspectorDate}
                  onChange={e => e.target.value && setInspectorDate(e.target.value)}
                  className="px-3 py-1.5 text-xs text-gray-900 dark:text-white bg-gray-50 dark:bg-gray-950 rounded-xl border border-gray-200 dark:border-gray-800 focus:outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => setInspectorDate(prev => shiftDateKey(prev, 1))}
                  disabled={inspectorDate >= todayKey}
                  className="p-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  title="Next day"
                  aria-label="Next day"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                {inspectorDate !== todayKey && (
                  <button
                    type="button"
                    onClick={() => setInspectorDate(todayKey)}
                    className="px-3 py-1.5 text-[11px] font-bold rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 transition-colors"
                  >
                    Today
                  </button>
                )}
              </div>
            </div>

            {/* Search & Stage Filter Chips */}
            {inspectorLeads.length > 0 && (
              <div className="space-y-3 mb-4">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Filter by name, phone, stage, or assigned agent..."
                    value={inspectorSearch}
                    onChange={e => setInspectorSearch(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 text-xs text-gray-900 dark:text-white bg-gray-50 dark:bg-gray-950 rounded-xl border border-gray-200 dark:border-gray-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                {Object.keys(inspectorStageCounts).length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setInspectorStage('all')}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-colors ${
                        inspectorStage === 'all'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                      }`}
                    >
                      All ({inspectorLeads.length})
                    </button>
                    {Object.entries(inspectorStageCounts).map(([stage, count]) => (
                      <button
                        type="button"
                        key={stage}
                        onClick={() => setInspectorStage(stage)}
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase transition-colors ${
                          inspectorStage === stage
                            ? 'bg-emerald-600 text-white'
                            : STAGE_COLORS[stage] || 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'
                        }`}
                      >
                        {stage.replace(/_/g, ' ')} ({count})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Day-wise Leads List */}
            {inspectorLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-gray-400">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
                Loading leads for {formatDisplayDate(inspectorDate)}...
              </div>
            ) : filteredInspectorLeads.length === 0 ? (
              <div className="py-10 text-center text-xs text-gray-400 bg-gray-50/60 dark:bg-gray-950/40 rounded-xl border border-dashed border-gray-200 dark:border-gray-800">
                {inspectorLeads.length > 0
                  ? 'No leads match your current filter.'
                  : `No leads came in on ${formatDisplayDate(inspectorDate)}.`}
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800/80">
                {filteredInspectorLeads.map((lead) => {
                  const stageKey = lead.stage || 'new'
                  const stageColor = STAGE_COLORS[stageKey] || 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'
                  return (
                    <div
                      key={lead.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 text-xs hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-gray-900 dark:text-white truncate">
                          {lead.name || `Lead (${lead.phone_number || 'Unknown'})`}
                        </p>
                        <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                          <span>{lead.phone_number || 'N/A'}</span>
                          <span>• {new Date(lead.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {lead.assigned_name && (
                            <span className="inline-flex items-center gap-1 text-gray-600 dark:text-gray-300">
                              <User className="w-3 h-3 text-gray-400" />
                              {lead.assigned_name}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${stageColor}`}>
                          {stageKey.replace(/_/g, ' ')}
                        </span>
                        {lead.phone_number && (
                          <Link
                            href={`/chats?phone=${encodeURIComponent(lead.phone_number)}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-gray-600 dark:text-gray-300 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors text-[11px] font-semibold"
                            title="Open Chat"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Chat</span>
                          </Link>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* Row 2: Funnel & Leakage analysis */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
          {/* Conversion Funnel Box */}
          <div className="lg:col-span-2 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 p-6 flex flex-col shadow-sm">
            <div className="mb-6">
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">Lead Conversion Funnel</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">Visualizing the flow of leads from ingestion to final completion</p>
            </div>
            
            <div className="flex-1 flex flex-col justify-center space-y-2 py-4">
              {/* Funnel Step 1: New Leads */}
              <div className="w-full relative group">
                <div className="absolute -inset-0.5 bg-gradient-to-r from-indigo-500 to-purple-600 rounded-xl blur opacity-15 group-hover:opacity-30 transition duration-300" />
                <div className="relative bg-white dark:bg-gray-900 border border-gray-150 dark:border-gray-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-500 flex items-center justify-center">
                      <UserPlus className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-gray-800 dark:text-gray-200">New Leads</h4>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Awaiting operator engagement</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-black text-gray-900 dark:text-white">{newLeads}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">100% Base</span>
                  </div>
                </div>
              </div>

              {/* Connector 1 */}
              <FunnelConnector dropoff={dropoff1} />

              {/* Funnel Step 2: Engaged */}
              <div className="w-[90%] mx-auto relative group">
                <div className="absolute -inset-0.5 bg-gradient-to-r from-violet-500 to-pink-500 rounded-xl blur opacity-15 group-hover:opacity-30 transition duration-300" />
                <div className="relative bg-white dark:bg-gray-900 border border-gray-150 dark:border-gray-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-violet-50 dark:bg-violet-950/40 text-violet-500 flex items-center justify-center">
                      <MessageCircle className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-gray-800 dark:text-gray-200">Engaged Leads</h4>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Interested / Follow-up / Hot</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-black text-gray-900 dark:text-white">{engaged}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400">{engagedRate}% of Base</span>
                  </div>
                </div>
              </div>

              {/* Connector 2 */}
              <FunnelConnector dropoff={dropoff2} />

              {/* Funnel Step 3: Booked */}
              <div className="w-[80%] mx-auto relative group">
                <div className="absolute -inset-0.5 bg-gradient-to-r from-amber-500 to-orange-500 rounded-xl blur opacity-15 group-hover:opacity-30 transition duration-300" />
                <div className="relative bg-white dark:bg-gray-900 border border-gray-150 dark:border-gray-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-500 flex items-center justify-center">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-gray-800 dark:text-gray-200">Booked Leads</h4>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Booking / Call completed</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-black text-gray-900 dark:text-white">{booked}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400">{bookedRate}% of Base</span>
                  </div>
                </div>
              </div>

              {/* Connector 3 */}
              <FunnelConnector dropoff={dropoff3} />

              {/* Funnel Step 4: Converted */}
              <div className="w-[70%] mx-auto relative group">
                <div className="absolute -inset-0.5 bg-gradient-to-r from-emerald-500 to-teal-500 rounded-xl blur opacity-15 group-hover:opacity-30 transition duration-300" />
                <div className="relative bg-white dark:bg-gray-900 border border-gray-150 dark:border-gray-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-500 flex items-center justify-center">
                      <CheckCircle className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-gray-800 dark:text-gray-200">Converted Leads</h4>
                      <p className="text-[11px] text-gray-400 dark:text-gray-500">Confirmed / Won / Closed</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-black text-gray-900 dark:text-white">{converted}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">{convertedRate}% of Base</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Pipeline Leakage & Health Card */}
          <div className="bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 p-6 flex flex-col shadow-sm">
            <div className="mb-6">
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">Pipeline Health</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">Leakage analysis and conversion ratios</p>
            </div>

            <div className="flex-1 flex flex-col justify-between">
              {/* Circular Progress for Overall Conversion Rate */}
              <div className="flex items-center gap-4 bg-gray-50 dark:bg-gray-800/40 p-4 rounded-xl border border-gray-150 dark:border-gray-800/60 mb-6">
                <div className="relative shrink-0 flex items-center justify-center">
                  <svg className="w-16 h-16 transform -rotate-90">
                    <circle
                      className="text-gray-200 dark:text-gray-800"
                      strokeWidth="5"
                      stroke="currentColor"
                      fill="transparent"
                      r="24"
                      cx="32"
                      cy="32"
                    />
                    <circle
                      className="text-emerald-500"
                      strokeWidth="5"
                      strokeDasharray={150.8}
                      strokeDashoffset={150.8 - (150.8 * conversionRate) / 100}
                      strokeLinecap="round"
                      stroke="currentColor"
                      fill="transparent"
                      r="24"
                      cx="32"
                      cy="32"
                    />
                  </svg>
                  <div className="absolute text-sm font-extrabold text-gray-900 dark:text-white">
                    {conversionRate}%
                  </div>
                </div>
                <div>
                  <h5 className="text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider">Overall Conversion</h5>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">Ratio of won deals out of total conversations</p>
                </div>
              </div>

              {/* Dropped Leads Summary */}
              <div className="flex items-center justify-between p-4 bg-rose-50/50 dark:bg-rose-950/20 rounded-xl border border-rose-100 dark:border-rose-950/50 mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-500 flex items-center justify-center">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div>
                    <h5 className="text-xs font-bold text-rose-700 dark:text-rose-400 uppercase tracking-wider">Dropped Leads</h5>
                    <p className="text-[10px] text-rose-500 dark:text-rose-500 mt-0.5">Inactive or non-interested pipeline</p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-xl font-extrabold text-rose-600 dark:text-rose-400">{lostCount}</span>
                </div>
              </div>

              {/* Leakage Breakdown */}
              <div className="space-y-4">
                <h5 className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Leakage Reasons</h5>
                <div className="space-y-3">
                  <LeakageBar label="Cancelled Operations" count={cancelled} total={lostCount} color="bg-rose-500" />
                  <LeakageBar label="Low Budget Limits" count={lowBudget} total={lostCount} color="bg-orange-500" />
                  <LeakageBar label="Not Interested / Lost" count={notInterested} total={lostCount} color="bg-slate-500" />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Row 3: Performance Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Employee Chat Bar Chart */}
          <div className="bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 p-6 shadow-sm">
            <div className="mb-4">
              <h3 className="text-base font-bold text-gray-900 dark:text-white">Chats per Employee</h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">Comparing agent workload, active status, and completions</p>
            </div>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-gray-150 dark:stroke-gray-800" stroke="#f3f4f6" />
                <XAxis dataKey="name" stroke="#9ca3af" fontSize={11} tickLine={false} />
                <YAxis stroke="#9ca3af" fontSize={11} tickLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="assigned" fill="#6366f1" radius={[4, 4, 0, 0]} name="Total Assigned" />
                <Bar dataKey="active" fill="#3b82f6" radius={[4, 4, 0, 0]} name="Active" />
                <Bar dataKey="completed" fill="#10b981" radius={[4, 4, 0, 0]} name="Completed" />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Chat Donut Distribution Chart */}
          <div className="bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 p-6 shadow-sm flex flex-col justify-between">
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">Distribution of Chats</h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">Visual share of conversations allocated across team members</p>
            </div>
            
            <div className="relative flex items-center justify-center my-4 py-2">
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie 
                    data={pieData} 
                    cx="50%" 
                    cy="50%" 
                    innerRadius={65} 
                    outerRadius={85} 
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {pieData.map((_, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={<CustomTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-black text-gray-950 dark:text-white leading-none">{stats.total_conversations}</span>
                <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mt-1">Total Chats</span>
              </div>
            </div>

            {/* Custom Interactive Legend */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {pieData.map((item, index) => (
                <div 
                  key={item.name} 
                  className="flex items-center gap-2 bg-gray-50 dark:bg-gray-800/40 p-2 rounded-lg border border-gray-150 dark:border-gray-800/50 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLORS[index % COLORS.length] }} />
                  <span className="text-gray-600 dark:text-gray-300 truncate font-semibold">{item.name}</span>
                  <span className="ml-auto font-black text-gray-900 dark:text-white">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Row 4: Employee Performance Leaderboard */}
        <div className="bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-500" />
                Team Performance Leaderboard
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">Ranked by completion rate and active resolution index</p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-gray-150 dark:border-gray-800/85">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-gray-150 dark:border-gray-800 bg-gray-50 dark:bg-gray-850/50">
                  <th className="text-left py-3 px-4 text-xs font-bold uppercase tracking-wider text-gray-400">Rank</th>
                  <th className="text-left py-3 px-4 text-xs font-bold uppercase tracking-wider text-gray-400">Employee</th>
                  <th className="text-center py-3 px-4 text-xs font-bold uppercase tracking-wider text-gray-400">Total Assigned</th>
                  <th className="text-center py-3 px-4 text-xs font-bold uppercase tracking-wider text-gray-400">Active</th>
                  <th className="text-center py-3 px-4 text-xs font-bold uppercase tracking-wider text-gray-400">Completed</th>
                  <th className="text-center py-3 px-4 text-xs font-bold uppercase tracking-wider text-gray-400">Completion Index</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {sortedEmployees.map((emp, index) => {
                  const completionRate = emp.total_assigned > 0
                    ? Math.round((emp.completed / emp.total_assigned) * 100) 
                    : 0
                  
                  return (
                    <tr 
                      key={emp.id} 
                      className="hover:bg-gray-50 dark:hover:bg-gray-850/40 transition-colors"
                    >
                      <td className="py-4 px-4 font-bold text-sm">
                        {getRankBadge(index)}
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-indigo-500 to-purple-600 flex items-center justify-center text-white text-xs font-bold border border-indigo-400/20 shadow-md">
                            {emp.name.split(' ').map(n => n[0]).join('').toUpperCase()}
                          </div>
                          <div>
                            <p className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                              {emp.name}
                              {index === 0 && (
                                <span className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400 px-1.5 py-0.5 bg-amber-50 dark:bg-amber-950/40 rounded-full border border-amber-200 dark:border-amber-900/30 flex items-center gap-0.5">
                                  Top Agent <Award className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </p>
                            <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">{emp.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="text-center py-4 px-4">
                        <span className="inline-block px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 text-xs font-bold border border-indigo-100 dark:border-indigo-900/20">{emp.total_assigned}</span>
                      </td>
                      <td className="text-center py-4 px-4">
                        <span className="inline-block px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 text-xs font-bold border border-amber-100 dark:border-amber-900/20">{emp.active}</span>
                      </td>
                      <td className="text-center py-4 px-4">
                        <span className="inline-block px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 text-xs font-bold border border-emerald-100 dark:border-emerald-900/20">{emp.completed}</span>
                      </td>
                      <td className="text-center py-4 px-4">
                        <div className="flex items-center justify-center gap-3">
                          <div className="w-24 h-2 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden border border-gray-200 dark:border-gray-700/50">
                            <div 
                              className="h-full bg-gradient-to-r from-emerald-400 to-teal-500 rounded-full transition-all duration-700" 
                              style={{ width: `${completionRate}%` }} 
                            />
                          </div>
                          <span className="text-xs font-black text-gray-900 dark:text-white w-8 text-right">{completionRate}%</span>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}

function StatCard({ icon, label, value, description, color }: { icon: React.ReactNode; label: string; value: number; description?: string; color: string }) {
  const colorClasses: Record<string, string> = {
    indigo: 'from-indigo-500/10 to-indigo-600/5 text-indigo-500 border-indigo-500/20 shadow-indigo-500/5',
    emerald: 'from-emerald-500/10 to-emerald-600/5 text-emerald-500 border-emerald-500/20 shadow-emerald-500/5',
    amber: 'from-amber-500/10 to-amber-600/5 text-amber-500 border-amber-500/20 shadow-amber-500/5',
  }
  return (
    <div className={`relative overflow-hidden bg-gradient-to-b ${colorClasses[color]} bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 p-6 shadow-sm hover:shadow-md transition-all duration-300`}>
      <div className="flex justify-between items-start">
        <div>
          <p className="text-xs font-bold text-gray-400 dark:text-gray-400 uppercase tracking-wider mb-1">{label}</p>
          <p className="text-3xl font-black text-gray-955 dark:text-white tracking-tight">{value}</p>
        </div>
        <div className="w-10 h-10 rounded-xl bg-white dark:bg-gray-800 flex items-center justify-center border border-gray-150 dark:border-gray-700 shadow-sm">
          {icon}
        </div>
      </div>
      {description && (
        <div className="mt-3 flex items-center gap-1.5 text-[10px] text-gray-500 dark:text-gray-400 font-semibold uppercase tracking-wider">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          {description}
        </div>
      )}
    </div>
  )
}

function FunnelConnector({ dropoff }: { dropoff: number }) {
  return (
    <div className="flex flex-col items-center my-0.5 shrink-0 select-none">
      <div className="w-0.5 h-4 bg-gradient-to-b from-gray-200 to-gray-300 dark:from-gray-800 dark:to-gray-700" />
      <span className="text-[10px] font-bold text-rose-500 dark:text-rose-400 px-2 py-0.5 bg-rose-50 dark:bg-rose-950/40 rounded-full border border-rose-100 dark:border-rose-900/30">
        ↓ {dropoff}% drop-off
      </span>
      <div className="w-0.5 h-4 bg-gradient-to-b from-gray-300 to-gray-400 dark:from-gray-700 dark:to-gray-800" />
    </div>
  )
}

function LeakageBar({ label, count, total, color }: { label: string; count: number; total: number; color: string }) {
  const percentage = total > 0 ? Math.round((count / total) * 100) : 0
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="font-semibold text-gray-700 dark:text-gray-300">{label}</span>
        <span className="font-bold text-gray-900 dark:text-white">
          {count} <span className="text-[10px] text-gray-400 font-normal">({percentage}%)</span>
        </span>
      </div>
      <div className="w-full h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden border border-gray-150/20 dark:border-gray-800">
        <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${percentage}%` }} />
      </div>
    </div>
  )
}

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-gray-900/95 dark:bg-gray-950/95 backdrop-blur-md border border-gray-800 p-3 rounded-xl shadow-xl text-white text-xs space-y-1.5 pointer-events-none">
        <p className="font-bold text-gray-200 border-b border-gray-800 pb-1 mb-1">{label}</p>
        {payload.map((pld: any) => (
          <div key={pld.name || pld.dataKey} className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: pld.color || pld.fill }} />
            <span className="text-gray-400 font-medium">{pld.name}:</span>
            <span className="font-bold text-gray-50">{pld.value}</span>
          </div>
        ))}
      </div>
    )
  }
  return null
}