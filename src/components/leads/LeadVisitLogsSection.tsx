'use client'

import React, { useEffect, useState } from 'react'
import { ClipboardList, MapPin, ExternalLink, Loader2, X, User } from 'lucide-react'
import { supabase } from '@/lib/supabaseClient'
import { getScenarioConfig } from '@/lib/employeeReportConfig'

interface VisitReportItem {
  id: string
  employee_name: string
  category: string
  previous_category: string | null
  is_new_lead: boolean
  photo_url: string | null
  location_address: string | null
  maps_url: string | null
  details: Record<string, any> | null
  notes: string | null
  created_at: string
}

export default function LeadVisitLogsSection({
  leadId,
  phoneNumber,
  card = false,
}: {
  leadId?: string | null
  phoneNumber?: string | null
  card?: boolean
}) {
  const [reports, setReports] = useState<VisitReportItem[]>([])
  const [loading, setLoading] = useState(true)
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      if (!leadId && !phoneNumber) {
        setReports([])
        setLoading(false)
        return
      }
      setLoading(true)
      try {
        const { data: { session } } = await supabase.auth.getSession()
        const params = new URLSearchParams({ limit: '15' })
        if (leadId) params.set('lead_id', leadId)
        else if (phoneNumber) params.set('phone', phoneNumber)

        const res = await fetch(`/api/employee-reports?${params.toString()}`, {
          headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
          cache: 'no-store',
        })
        if (!res.ok) {
          if (!cancelled) setReports([])
          return
        }
        const data = await res.json()
        if (!cancelled) setReports(data.reports || [])
      } catch {
        if (!cancelled) setReports([])
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [leadId, phoneNumber])

  return (
    <div className={card
      ? 'p-4 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-200 dark:border-gray-800/80 shadow-sm space-y-3'
      : 'space-y-3 pt-2 border-t border-gray-200/70 dark:border-gray-800/70'
    }>
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold uppercase text-gray-400 tracking-wider flex items-center gap-1.5">
          <ClipboardList className="w-3.5 h-3.5 text-emerald-500" />
          Employee Visit Logs
        </h4>
        {reports.length > 0 && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            {reports.length}
          </span>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-4 text-xs text-gray-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
          Loading visit logs...
        </div>
      ) : reports.length === 0 ? (
        <p className="text-xs text-gray-500 italic p-3 bg-gray-50 dark:bg-gray-950 rounded-xl text-center border border-dashed border-gray-200 dark:border-gray-800">
          No employee visits logged for this lead yet.
        </p>
      ) : (
        <div className="space-y-2.5">
          {reports.map((r) => {
            const sc = getScenarioConfig(r.category)
            const entries = r.details ? Object.entries(r.details).filter(([, v]) => v !== null && v !== undefined && v !== '') : []
            return (
              <div
                key={r.id}
                className="p-3 rounded-xl bg-gray-50/80 dark:bg-gray-900/70 border border-gray-200/70 dark:border-gray-800 space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-bold text-gray-900 dark:text-white">
                      <User className="w-3 h-3 text-emerald-500 shrink-0" />
                      <span className="truncate">{r.employee_name}</span>
                    </div>
                    <div className="text-[10.5px] text-gray-500 mt-0.5">
                      {new Date(r.created_at).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      })}
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${sc.badgeClass}`}>
                    {sc.shortLabel}
                  </span>
                </div>

                {r.photo_url && (
                  <button
                    type="button"
                    onClick={() => setZoomPhoto(r.photo_url)}
                    className="block w-full rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 hover:ring-2 hover:ring-emerald-500 transition-all"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={r.photo_url} alt="Visit photo" className="w-full max-h-40 object-cover" />
                  </button>
                )}

                {entries.length > 0 && (
                  <div className="grid grid-cols-1 gap-1 pt-1">
                    {entries.map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2 text-[11px]">
                        <span className="text-gray-500 capitalize">{k.replace(/_/g, ' ')}</span>
                        <span className="font-semibold text-gray-800 dark:text-gray-200 text-right">{String(v)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {r.notes && (
                  <p className="text-[11px] text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-950 p-2 rounded-lg border border-gray-200/60 dark:border-gray-800 whitespace-pre-line">
                    {r.notes}
                  </p>
                )}

                {(r.maps_url || r.location_address) && (
                  <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                    <span className="text-gray-500 truncate">{r.location_address || 'GPS Location'}</span>
                    {r.maps_url && (
                      <a
                        href={r.maps_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-bold shrink-0 hover:underline"
                      >
                        <MapPin className="w-3 h-3" />
                        Map
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <button
            type="button"
            onClick={() => setZoomPhoto(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white"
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
