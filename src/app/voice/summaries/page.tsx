'use client'

import { useState, useEffect, useMemo } from 'react'
import ProtectedRoute from '@/components/ProtectedRoute'
import { useOrg } from '@/contexts/OrgContext'
import { supabase } from '@/lib/supabaseClient'
import {
  PhoneCall,
  PhoneForwarded,
  Flame,
  Volume2,
  Search,
  CheckCircle2,
  Clock,
  RefreshCw,
  FileText,
  X,
  User,
  Calendar,
  AlertCircle
} from 'lucide-react'

interface CallLogItem {
  id: string
  from_phone_number: string | null
  to_phone_number: string | null
  duration_seconds: number | null
  status: string | null
  cost: number | null
  created_at: string
  transcript: string | null
  recording_url: string | null
  call_sid: string | null
  lead_details: Record<string, any> | null
  agents?: { name?: string | null } | null
}

type FilterTab = 'all' | 'callback' | 'hot' | 'transferred'

function formatDuration(sec: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(sec || 0)))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`
}

function getLeadQuality(details: Record<string, any> | null): 'HOT' | 'WARM' | 'COLD' | null {
  if (!details) return null
  const raw = String(details.lead_quality || details.lead_temperature || '').toUpperCase()
  if (raw === 'HOT' || raw === 'WARM' || raw === 'COLD') return raw
  const priority = String(details.priority_category || '').toLowerCase()
  if (priority.includes('priority 1') || priority.includes('priority 5')) return 'HOT'
  if (priority.includes('priority 2') || priority.includes('priority 6')) return 'WARM'
  if (details.human_callback_promised || details.opd_visit === 'Interested') return 'WARM'
  return null
}

function isCallbackNeeded(details: Record<string, any> | null): boolean {
  if (!details) return false
  if (details.callback_resolved === true) return false
  return Boolean(
    details.human_callback_promised === true ||
    String(details.followup_required || '').toLowerCase() === 'required'
  )
}

function isCallTransferred(log: CallLogItem): boolean {
  const details = log.lead_details || {}
  if (details.call_transferred === true || details.transferred === true) return true
  const st = String(log.status || '').toLowerCase()
  if (st.includes('transfer')) return true
  const notes = String(details.notes || details.call_summary || '').toLowerCase()
  return notes.includes('transfer')
}

const IGNORED_FIELD_KEYS = new Set([
  'call_summary',
  'notes',
  'human_callback_promised',
  'callback_resolved',
  'followup_required',
  'is_voicemail',
  'lead_quality',
  'lead_temperature',
  'lead_score',
  'call_transferred',
  'transferred'
])

function formatFieldLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export default function VoiceCallSummariesPage() {
  const { org } = useOrg()
  const [logs, setLogs] = useState<CallLogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState<FilterTab>('all')
  const [search, setSearch] = useState('')
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [transcriptLog, setTranscriptLog] = useState<CallLogItem | null>(null)

  const fetchLogs = async (isManual = false) => {
    if (isManual) setRefreshing(true)
    else setLoading(true)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      const res = await fetch('/api/voice/logs?limit=150', {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      })
      if (res.ok) {
        const data = await res.json()
        setLogs(Array.isArray(data) ? data : [])
      }
    } catch (err) {
      console.error('Failed to fetch voice summaries:', err)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    if (org?.id) fetchLogs()
  }, [org?.id])

  const handleToggleCallbackResolved = async (log: CallLogItem) => {
    const currentlyResolved = Boolean(log.lead_details?.callback_resolved)
    const nextResolved = !currentlyResolved
    setUpdatingId(log.id)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      const res = await fetch('/api/voice/logs', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ id: log.id, callback_resolved: nextResolved })
      })
      if (res.ok) {
        const updated = await res.json()
        setLogs((prev) =>
          prev.map((item) =>
            item.id === log.id
              ? { ...item, lead_details: updated.lead_details || { ...(item.lead_details || {}), callback_resolved: nextResolved } }
              : item
          )
        )
      }
    } catch (err) {
      console.error('Failed to update callback status:', err)
    } finally {
      setUpdatingId(null)
    }
  }

  const stats = useMemo(() => {
    let callbacksNeeded = 0
    let hotLeads = 0
    let recordingsReady = 0
    for (const log of logs) {
      if (isCallbackNeeded(log.lead_details)) callbacksNeeded++
      if (getLeadQuality(log.lead_details) === 'HOT') hotLeads++
      if (log.recording_url) recordingsReady++
    }
    return {
      totalCalls: logs.length,
      callbacksNeeded,
      hotLeads,
      recordingsReady
    }
  }, [logs])

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase()
    return logs.filter((log) => {
      if (filter === 'callback' && !isCallbackNeeded(log.lead_details)) return false
      if (filter === 'hot' && getLeadQuality(log.lead_details) !== 'HOT') return false
      if (filter === 'transferred' && !isCallTransferred(log)) return false

      if (!q) return true
      const details = log.lead_details || {}
      const haystack = [
        log.from_phone_number,
        log.to_phone_number,
        details.patient_name,
        details.name,
        details.call_summary,
        details.notes,
        details.treatment_required,
        details.doctor_or_department,
        details.priority_category,
        log.transcript
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [logs, filter, search])

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100 p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white flex items-center gap-2.5">
                <FileText className="w-6 h-6 text-emerald-500" />
                Call Summaries
              </h1>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                AI conversation summaries, callback flags, lead priority, and instant call recordings.
              </p>
            </div>
            <button
              type="button"
              onClick={() => fetchLogs(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-50 self-start sm:self-auto"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500 dark:text-gray-400">
                <span>Total Calls</span>
                <PhoneCall className="w-4 h-4 text-blue-500" />
              </div>
              <div className="text-2xl font-bold mt-2">{stats.totalCalls}</div>
            </div>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500 dark:text-gray-400">
                <span>Callbacks Needed</span>
                <AlertCircle className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-2xl font-bold mt-2 text-amber-600 dark:text-amber-400">{stats.callbacksNeeded}</div>
            </div>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500 dark:text-gray-400">
                <span>Hot Leads</span>
                <Flame className="w-4 h-4 text-rose-500" />
              </div>
              <div className="text-2xl font-bold mt-2 text-rose-600 dark:text-rose-400">{stats.hotLeads}</div>
            </div>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500 dark:text-gray-400">
                <span>Recordings Ready</span>
                <Volume2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-2xl font-bold mt-2 text-emerald-600 dark:text-emerald-400">{stats.recordingsReady}</div>
            </div>
          </div>

          {/* Filter Pills + Search */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'All Calls' },
                  { id: 'callback', label: `Callback Needed (${stats.callbacksNeeded})` },
                  { id: 'hot', label: `Hot Leads (${stats.hotLeads})` },
                  { id: 'transferred', label: 'Transferred' }
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                    filter === tab.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search caller, summary, treatment..."
                className="w-full pl-9 pr-3 py-1.5 text-sm rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Call Summary Cards */}
          {loading ? (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-12 text-center text-sm text-gray-500">
              Loading call summaries...
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-12 text-center text-sm text-gray-500">
              No call summaries match this filter.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredLogs.map((log) => {
                const details = log.lead_details || {}
                const callerName = details.patient_name || details.name || details.caller_name || 'Unknown Caller'
                const callerPhone = log.from_phone_number || log.to_phone_number || 'No number'
                const summaryText = details.call_summary || details.notes || 'No AI summary captured for this call.'
                const quality = getLeadQuality(details)
                const callbackPromised = Boolean(details.human_callback_promised || String(details.followup_required || '').toLowerCase() === 'required')
                const callbackResolved = Boolean(details.callback_resolved)
                const transferred = isCallTransferred(log)
                const priority = details.priority_category || details.lead_status

                const extractedEntries = Object.entries(details).filter(([k, v]) => {
                  if (IGNORED_FIELD_KEYS.has(k)) return false
                  if (v === null || v === undefined || v === '' || v === 'Not asked') return false
                  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
                })

                return (
                  <div
                    key={log.id}
                    className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-5 space-y-4 hover:border-emerald-500/40 transition-colors"
                  >
                    {/* Top Row: Caller + Badges + Action */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                          <User className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                            <span>{callerName}</span>
                            <span className="text-xs font-mono text-gray-500 dark:text-gray-400">{callerPhone}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5" />
                              {new Date(log.created_at).toLocaleString()}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {formatDuration(log.duration_seconds)}
                            </span>
                            {log.agents?.name && (
                              <span className="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
                                {log.agents.name}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Flags & Actions */}
                      <div className="flex flex-wrap items-center gap-2">
                        {quality && (
                          <span
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                              quality === 'HOT'
                                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                                : quality === 'WARM'
                                ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {quality}
                          </span>
                        )}

                        {priority && (
                          <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
                            {String(priority)}
                          </span>
                        )}

                        {transferred && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 border border-sky-200 dark:border-sky-800">
                            <PhoneForwarded className="w-3.5 h-3.5" />
                            Transferred
                          </span>
                        )}

                        {callbackPromised && (
                          <button
                            type="button"
                            disabled={updatingId === log.id}
                            onClick={() => handleToggleCallbackResolved(log)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                              callbackResolved
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700 hover:bg-amber-100'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {callbackResolved ? 'Called Back' : 'Mark Called'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* AI Summary */}
                    <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-3.5 text-sm text-gray-800 dark:text-gray-200 leading-relaxed">
                      {summaryText}
                    </div>

                    {/* Extracted Fields */}
                    {extractedEntries.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {extractedEntries.map(([key, val]) => (
                          <span
                            key={key}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
                          >
                            <span className="font-semibold text-gray-500 dark:text-gray-400">{formatFieldLabel(key)}:</span>
                            <span>{String(val)}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Audio Player + Transcript Trigger */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                      {log.recording_url ? (
                        <audio
                          controls
                          preload="none"
                          src={`/api/voice/recordings/play?url=${encodeURIComponent(log.recording_url)}`}
                          className="h-8 w-full sm:w-80"
                        />
                      ) : (
                        <span className="text-xs text-gray-400 italic">
                          {!log.call_sid
                            ? 'WebRTC test call — no telephony recording'
                            : 'No telephony recording available'}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setTranscriptLog(log)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        View Transcript
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Transcript Modal */}
        {transcriptLog && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setTranscriptLog(null)}
          >
            <div
              className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl max-w-2xl w-full max-h-[80vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800">
                <div>
                  <h3 className="font-semibold text-base">
                    Call Transcript — {transcriptLog.lead_details?.patient_name || transcriptLog.from_phone_number || 'Caller'}
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {new Date(transcriptLog.created_at).toLocaleString()} · {formatDuration(transcriptLog.duration_seconds)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTranscriptLog(null)}
                  className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 overflow-y-auto whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
                {transcriptLog.transcript || 'No transcript recorded for this call.'}
              </div>
            </div>
          </div>
        )}
      </div>
    </ProtectedRoute>
  )
}
