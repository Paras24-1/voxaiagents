'use client'

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  Layers, Plus, Search, RefreshCw, Trash2, Edit3, Upload, AlertTriangle,
  CheckCircle2, ExternalLink, Clock, Send, Eye, EyeOff, Loader2, X,
  Image as ImageIcon, ShieldAlert, Sparkles, Save, Play, Copy
} from 'lucide-react'
import Sidebar from '@/components/Sidebar'
import { useOrg } from '@/contexts/OrgContext'
import { supabase } from '@/lib/supabaseClient'
import {
  isThyrocareOrg,
  THYROCARE_CITIES,
  getDefaultBotSettings,
  getPlanLabel,
  suggestMappingFromAdText,
  type ThyrocareAdMapping,
  type ThyrocareUnmappedAd,
  type ThyrocareBotSettings,
  type ThyrocarePlanId,
  type ThyrocarePlanCatalog,
} from '@/lib/thyrocareConfig'

type TabKey = 'mappings' | 'unmapped' | 'defaults' | 'followup'

interface MappingRow extends ThyrocareAdMapping {
  mismatch_warning?: string | null
}

interface FollowupPreview {
  todayIst: string
  followup_enabled: boolean
  followup_mode: string
  followup_time_ist: string
  followup_max_per_lead: number
  totalScanned: number
  counts: Record<string, number>
  sampleEligible: Array<{
    phone: string
    name: string
    kind: 'unbooked' | 'form_sent'
    st: string
    plan: number
    daily_count: number
    last_user_age_h: number
  }>
}

interface DraftMapping {
  id?: string
  ad_id: string
  label: string
  plan_id: ThyrocarePlanId
  city: string
  price_override: string
  test_count_override: string
  image_url: string
  welcome_caption: string
  is_active: boolean
}

const EMPTY_DRAFT: DraftMapping = {
  ad_id: '',
  label: '',
  plan_id: 1,
  city: 'All',
  price_override: '',
  test_count_override: '',
  image_url: '',
  welcome_caption: '',
  is_active: true,
}

export default function ThyrocareAdMappingsPage() {
  const { org, loading: orgLoading } = useOrg()
  const allowed = isThyrocareOrg(org)

  const [tab, setTab] = useState<TabKey>('mappings')
  const [loading, setLoading] = useState(true)
  const [migrationPending, setMigrationPending] = useState(false)
  const [mappings, setMappings] = useState<MappingRow[]>([])
  const [unmappedAds, setUnmappedAds] = useState<ThyrocareUnmappedAd[]>([])
  const [settings, setSettings] = useState<ThyrocareBotSettings>(getDefaultBotSettings())
  const [search, setSearch] = useState('')
  const [planFilter, setPlanFilter] = useState<'all' | '0' | '1' | '2' | '3'>('all')
  const [viewMode, setViewMode] = useState<'list' | 'grouped'>('list')
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [draft, setDraft] = useState<DraftMapping>(EMPTY_DRAFT)
  const [savingDraft, setSavingDraft] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Settings saving & preview state
  const [savingSettings, setSavingSettings] = useState(false)
  const [uploadingPlanImg, setUploadingPlanImg] = useState<string | null>(null)
  const [preview, setPreview] = useState<FollowupPreview | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)

  // Tester state
  const [testAdId, setTestAdId] = useState('')

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text })
    setTimeout(() => setToast(null), 4000)
  }, [])

  const getToken = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    return session?.access_token || ''
  }

  const fetchAll = useCallback(async () => {
    if (!allowed) return
    setLoading(true)
    try {
      const token = await getToken()
      const res = await fetch('/api/thyrocare/ad-mappings', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to load mappings')
      setMigrationPending(Boolean(json.migrationPending))
      setMappings(json.mappings || [])
      setUnmappedAds(json.unmappedAds || [])
      if (json.settings) setSettings(json.settings)
    } catch (err: any) {
      showToast('err', err?.message || 'Failed to load data')
    } finally {
      setLoading(false)
    }
  }, [allowed, showToast])

  useEffect(() => {
    if (!orgLoading && allowed) fetchAll()
    else if (!orgLoading) setLoading(false)
  }, [orgLoading, allowed, fetchAll])

  const pendingUnmapped = useMemo(
    () => unmappedAds.filter(u => u.status === 'pending'),
    [unmappedAds]
  )

  const filteredMappings = useMemo(() => {
    const q = search.trim().toLowerCase()
    return mappings.filter(m => {
      if (planFilter !== 'all' && String(m.plan_id) !== planFilter) return false
      if (!q) return true
      return (
        m.ad_id.toLowerCase().includes(q) ||
        (m.label || '').toLowerCase().includes(q) ||
        (m.city || '').toLowerCase().includes(q)
      )
    })
  }, [mappings, search, planFilter])

  const mismatchCount = useMemo(
    () => mappings.filter(m => m.is_active && m.mismatch_warning).length,
    [mappings]
  )

  const groupedByImage = useMemo(() => {
    const map = new Map<string, {
      key: string
      image_url: string | null
      plan_id: ThyrocarePlanId
      city: string | null
      price_override: number | null
      test_count_override: number | null
      label: string
      rows: MappingRow[]
    }>()
    for (const m of filteredMappings) {
      const key = `${m.image_url || 'NO_IMG'}|${m.plan_id}|${m.city || 'All'}|${m.price_override ?? ''}|${m.test_count_override ?? ''}`
      const existing = map.get(key)
      if (existing) existing.rows.push(m)
      else {
        map.set(key, {
          key,
          image_url: m.image_url,
          plan_id: m.plan_id,
          city: m.city,
          price_override: m.price_override,
          test_count_override: m.test_count_override,
          label: m.label,
          rows: [m],
        })
      }
    }
    return Array.from(map.values())
  }, [filteredMappings])

  const existingImageUrls = useMemo(() => {
    const seen = new Set<string>()
    for (const k of ['1', '2', '3'] as const) {
      const u = settings.plan_catalog[k]?.image_url
      if (u) seen.add(u)
    }
    for (const m of mappings) {
      if (m.image_url) seen.add(m.image_url)
    }
    return Array.from(seen).slice(0, 12)
  }, [mappings, settings.plan_catalog])

  const parsedDraftAdIds = useMemo(() => {
    const parts = draft.ad_id
      .split(/[\s,;|\n\r]+/)
      .map(s => s.trim())
      .filter(Boolean)
    return Array.from(new Set(parts))
  }, [draft.ad_id])

  const testResult = useMemo(() => {
    const id = testAdId.replace(/\s+/g, '').trim()
    if (!id) return null
    const hit = mappings.find(m => m.ad_id === id && m.is_active)
    if (hit) return { found: true, mapping: hit }
    return { found: false, fallback: settings.unmapped_fallback }
  }, [testAdId, mappings, settings.unmapped_fallback])

  const uploadCreativeFile = async (file: File, prefix: string): Promise<string> => {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const token = await getToken()
    const res = await fetch(
      `/api/upload-image?filename=${encodeURIComponent(`thyrocare-ads/${prefix}-${Date.now()}-${safeName}`)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': file.type || 'image/jpeg',
        },
        body: file,
      }
    )
    const json = await res.json()
    if (!res.ok || !json.url) throw new Error(json.error || 'Image upload failed')
    return json.url
  }

  const handleModalImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingImage(true)
    try {
      const url = await uploadCreativeFile(file, 'ad')
      setDraft(prev => ({ ...prev, image_url: url }))
      showToast('ok', 'Image uploaded successfully')
    } catch (err: any) {
      showToast('err', err?.message || 'Upload failed')
    } finally {
      setUploadingImage(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handlePlanImageUpload = async (planKey: '1' | '2' | '3', file?: File | null) => {
    if (!file) return
    setUploadingPlanImg(planKey)
    try {
      const url = await uploadCreativeFile(file, `plan-${planKey}`)
      setSettings(prev => ({
        ...prev,
        plan_catalog: {
          ...prev.plan_catalog,
          [planKey]: { ...prev.plan_catalog[planKey], image_url: url },
        },
      }))
      showToast('ok', `Plan ${planKey} image uploaded (click Save to apply)`)
    } catch (err: any) {
      showToast('err', err?.message || 'Upload failed')
    } finally {
      setUploadingPlanImg(null)
    }
  }

  const openNewModal = () => {
    setDraft(EMPTY_DRAFT)
    setModalOpen(true)
  }

  const openEditModal = (m: MappingRow) => {
    setDraft({
      id: m.id,
      ad_id: m.ad_id,
      label: m.label || '',
      plan_id: m.plan_id,
      city: m.city || 'All',
      price_override: m.price_override !== null ? String(m.price_override) : '',
      test_count_override: m.test_count_override !== null ? String(m.test_count_override) : '',
      image_url: m.image_url || '',
      welcome_caption: m.welcome_caption || '',
      is_active: m.is_active,
    })
    setModalOpen(true)
  }

  const openMapFromUnmapped = (ad: ThyrocareUnmappedAd) => {
    const sug = suggestMappingFromAdText(ad)
    setDraft({
      ad_id: ad.ad_id,
      label: (ad.headline || `Ad ${ad.ad_id.slice(-6)}`).slice(0, 120),
      plan_id: sug.plan_id,
      city: sug.city,
      price_override: sug.price_override !== null ? String(sug.price_override) : '',
      test_count_override: sug.test_count_override !== null ? String(sug.test_count_override) : '',
      image_url:
        sug.plan_id !== 0 ? settings.plan_catalog[String(sug.plan_id) as '1' | '2' | '3']?.image_url || '' : '',
      welcome_caption: '',
      is_active: true,
    })
    setModalOpen(true)
  }

  const openReuseImageModal = (sample: {
    label?: string
    plan_id: ThyrocarePlanId
    city: string | null
    price_override: number | null
    test_count_override: number | null
    image_url: string | null
    welcome_caption?: string | null
  }) => {
    setDraft({
      ad_id: '',
      label: sample.label || '',
      plan_id: sample.plan_id,
      city: sample.city || 'All',
      price_override: sample.price_override !== null ? String(sample.price_override) : '',
      test_count_override: sample.test_count_override !== null ? String(sample.test_count_override) : '',
      image_url: sample.image_url || '',
      welcome_caption: sample.welcome_caption || '',
      is_active: true,
    })
    setModalOpen(true)
  }

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault()
    if (parsedDraftAdIds.length === 0) {
      showToast('err', 'At least one Ad ID is required')
      return
    }
    if (draft.id && parsedDraftAdIds.length > 1) {
      showToast('err', 'When editing an existing row, enter 1 Ad ID. Use "Add Ad Mapping" or "Reuse Image" for multiple IDs.')
      return
    }
    setSavingDraft(true)
    try {
      const token = await getToken()
      const method = draft.id ? 'PUT' : 'POST'
      const payload = draft.id
        ? { ...draft, ad_id: parsedDraftAdIds[0] }
        : { ...draft, ad_ids: parsedDraftAdIds, ad_id: parsedDraftAdIds[0] }
      const res = await fetch('/api/thyrocare/ad-mappings', {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to save mapping')
      showToast(
        'ok',
        draft.id
          ? 'Ad mapping updated'
          : `Saved ${json.count || parsedDraftAdIds.length} Ad ID${(json.count || parsedDraftAdIds.length) === 1 ? '' : 's'} to this image`
      )
      setModalOpen(false)
      await fetchAll()
    } catch (err: any) {
      showToast('err', err?.message || 'Save failed')
    } finally {
      setSavingDraft(false)
    }
  }

  const handleToggleActive = async (m: MappingRow) => {
    try {
      const token = await getToken()
      const res = await fetch('/api/thyrocare/ad-mappings', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: m.id, is_active: !m.is_active }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Update failed')
      setMappings(prev => prev.map(r => (r.id === m.id ? { ...r, is_active: !m.is_active } : r)))
      showToast('ok', !m.is_active ? 'Mapping activated' : 'Mapping paused')
    } catch (err: any) {
      showToast('err', err?.message || 'Update failed')
    }
  }

  const handleDeleteMapping = async (m: MappingRow) => {
    if (!confirm(`Delete ad mapping for ${m.ad_id}? Unmapped clicks will fall back to the default setting.`)) return
    try {
      const token = await getToken()
      const res = await fetch(`/api/thyrocare/ad-mappings?id=${encodeURIComponent(m.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Delete failed')
      setMappings(prev => prev.filter(r => r.id !== m.id))
      showToast('ok', 'Mapping deleted')
    } catch (err: any) {
      showToast('err', err?.message || 'Delete failed')
    }
  }

  const handleUnmappedStatus = async (ad: ThyrocareUnmappedAd, status: 'pending' | 'ignored') => {
    try {
      const token = await getToken()
      const res = await fetch('/api/thyrocare/unmapped-ads', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: ad.id, status }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to update status')
      setUnmappedAds(prev => prev.map(r => (r.id === ad.id ? { ...r, status } : r)))
      showToast('ok', status === 'ignored' ? 'Ad ignored' : 'Ad restored to pending')
    } catch (err: any) {
      showToast('err', err?.message || 'Failed to update')
    }
  }

  const handleSaveSettings = async () => {
    setSavingSettings(true)
    try {
      const token = await getToken()
      const res = await fetch('/api/thyrocare/ad-mappings/settings', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(settings),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to save settings')
      if (json.settings) setSettings(json.settings)
      showToast('ok', 'Settings saved! n8n will pick them up automatically.')
      await fetchAll()
    } catch (err: any) {
      showToast('err', err?.message || 'Failed to save settings')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleLoadPreview = async () => {
    setLoadingPreview(true)
    try {
      const token = await getToken()
      const res = await fetch('/api/thyrocare/followup-preview', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to preview')
      setPreview(json)
    } catch (err: any) {
      showToast('err', err?.message || 'Preview failed')
    } finally {
      setLoadingPreview(false)
    }
  }

  const updatePlanField = (
    planKey: '1' | '2' | '3',
    field: keyof ThyrocarePlanCatalog['1'],
    value: string
  ) => {
    setSettings(prev => {
      const cur = prev.plan_catalog[planKey]
      let nextVal: any = value
      if (field === 'price' || field === 'tests') nextVal = Number(value) || 0
      if (field === 'bundle2' || field === 'bundle3') nextVal = value === '' ? null : Number(value) || 0
      return {
        ...prev,
        plan_catalog: {
          ...prev.plan_catalog,
          [planKey]: { ...cur, [field]: nextVal },
        },
      }
    })
  }

  if (orgLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-300">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
      </div>
    )
  }

  if (!allowed) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6">
        <div className="max-w-xl mx-auto">
          <Sidebar />
          <div className="mt-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto mb-3" />
            <h1 className="text-lg font-bold">Not Enabled for This Organization</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Ad Mappings is enabled exclusively for the ThyroCare workspace.
            </p>
          </div>
        </div>
      </div>
    )
  }

  const planBadgeClass = (pid: ThyrocarePlanId) => {
    if (pid === 0) return 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
    if (pid === 1) return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
    if (pid === 2) return 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300'
    return 'bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300'
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Sidebar />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-emerald-500 shrink-0" />
                <h1 className="text-base sm:text-lg font-extrabold truncate">Ad Mappings & 7:30 PM Follow-Up</h1>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                Map Meta Ad IDs to plans &amp; images without editing n8n (ThyroCare only)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={fetchAll}
              disabled={loading}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={openNewModal}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Add Ad Mapping</span>
              <span className="sm:hidden">Add</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-5 space-y-5 pb-24">
        {/* Toast */}
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl shadow-xl text-xs font-bold flex items-center gap-2 border ${
              toast.type === 'ok'
                ? 'bg-emerald-600 text-white border-emerald-500'
                : 'bg-rose-600 text-white border-rose-500'
            }`}
          >
            {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {toast.text}
          </div>
        )}

        {/* Migration warning */}
        {migrationPending && (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm">
              <p className="font-bold text-amber-800 dark:text-amber-200">Hostinger Supabase migration pending</p>
              <p className="text-amber-700 dark:text-amber-300 mt-0.5">
                Run <code className="px-1.5 py-0.5 rounded bg-amber-200/70 dark:bg-amber-900/70 font-mono text-[11px]">supabase/migration_thyrocare_ad_mappings.sql</code> on your Hostinger Supabase SQL Editor to create the isolated ThyroCare tables and seed your existing ads.
              </p>
            </div>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Active Mappings</p>
            <p className="text-2xl font-extrabold mt-1 text-emerald-600 dark:text-emerald-400">
              {mappings.filter(m => m.is_active).length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">{mappings.length} total saved</p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Unmapped Ads Seen</p>
            <p className={`text-2xl font-extrabold mt-1 ${pendingUnmapped.length > 0 ? 'text-amber-500' : 'text-slate-400'}`}>
              {pendingUnmapped.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Ready to map in 1 click</p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Price Mismatches</p>
            <p className={`text-2xl font-extrabold mt-1 ${mismatchCount > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
              {mismatchCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Auto-checked against ad text</p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Daily Follow-Up</p>
            <p className="text-2xl font-extrabold mt-1 text-blue-600 dark:text-blue-400">
              {settings.followup_enabled ? `${settings.followup_time_ist}` : 'OFF'}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              IST • {settings.followup_mode === 'free_form' ? 'Free-form (24h)' : 'Template'}
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          {(
            [
              { id: 'mappings', label: `Ad Mappings (${mappings.length})`, icon: Layers },
              { id: 'unmapped', label: `Unmapped Ads (${pendingUnmapped.length})`, icon: AlertTriangle, alert: pendingUnmapped.length > 0 },
              { id: 'defaults', label: 'Plans & Fallback', icon: Sparkles },
              { id: 'followup', label: '7:30 PM Follow-Up', icon: Clock },
            ] as const
          ).map(t => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-emerald-500/40'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${!active && 'alert' in t && t.alert ? 'text-amber-500' : ''}`} />
                {t.label}
              </button>
            )
          })}
        </div>

        {/* TAB 1: AD MAPPINGS */}
        {tab === 'mappings' && (
          <div className="space-y-4">
            {/* Search, Filter & Quick Tester */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="lg:col-span-2 flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search Ad ID, label, or city..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <select
                  value={planFilter}
                  onChange={e => setPlanFilter(e.target.value as any)}
                  className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold focus:outline-none focus:border-emerald-500"
                >
                  <option value="all">All Plans</option>
                  <option value="0">3-Plan Menu</option>
                  <option value="1">Plan 1 (₹{settings.plan_catalog['1'].price})</option>
                  <option value="2">Plan 2 (₹{settings.plan_catalog['2'].price})</option>
                  <option value="3">Plan 3 (₹{settings.plan_catalog['3'].price})</option>
                </select>
                <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${viewMode === 'list' ? 'bg-emerald-600 text-white' : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'}`}
                  >
                    By Ad ID
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('grouped')}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${viewMode === 'grouped' ? 'bg-emerald-600 text-white' : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'}`}
                  >
                    By Image
                  </button>
                </div>
              </div>
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center gap-2">
                <Play className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <input
                  value={testAdId}
                  onChange={e => setTestAdId(e.target.value)}
                  placeholder="Test Ad ID lookup..."
                  className="flex-1 bg-transparent text-xs focus:outline-none"
                />
                {testResult && (
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                      testResult.found
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    }`}
                  >
                    {testResult.found
                      ? `Plan ${testResult.mapping!.plan_id}`
                      : `Fallback: ${testResult.fallback}`}
                  </span>
                )}
              </div>
            </div>

            {/* Table / Grouped by Image Cards */}
            {viewMode === 'grouped' && !loading && filteredMappings.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {groupedByImage.map(g => {
                  const planSpec = g.plan_id !== 0 ? settings.plan_catalog[String(g.plan_id) as '1' | '2' | '3'] : null
                  const displayPrice = g.price_override ?? planSpec?.price
                  const displayTests = g.test_count_override ?? planSpec?.tests
                  return (
                    <div key={g.key} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
                      {g.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={g.image_url} alt={g.label || 'Creative'} className="w-full h-40 object-cover bg-slate-100 dark:bg-slate-800" />
                      ) : (
                        <div className="w-full h-40 bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                          <ImageIcon className="w-8 h-8" />
                        </div>
                      )}
                      <div className="p-4 flex-1 flex flex-col gap-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${planBadgeClass(g.plan_id)}`}>
                            {g.plan_id === 0 ? '3-Plan Menu' : `Plan ${g.plan_id}`}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">{g.city || 'All'}</span>
                        </div>
                        {displayPrice !== undefined && (
                          <p className="text-xs font-bold">₹{displayPrice.toLocaleString('en-IN')} • {displayTests} tests</p>
                        )}
                        <p className="text-[10px] font-bold uppercase text-slate-400 mt-1">
                          {g.rows.length} Ad ID{g.rows.length === 1 ? '' : 's'} using this image
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {g.rows.map(r => (
                            <button
                              key={r.id}
                              onClick={() => openEditModal(r)}
                              title={`Edit ${r.label || r.ad_id}`}
                              className={`px-2 py-0.5 rounded-md font-mono text-[10px] border transition-colors ${
                                r.is_active
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100'
                                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 line-through'
                              }`}
                            >
                              {r.ad_id}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => openReuseImageModal(g)}
                          className="mt-auto w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add More Ad IDs to This Image
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              {loading ? (
                <div className="p-10 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
                </div>
              ) : filteredMappings.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No ad mappings match your filter. Click <strong>Add Ad Mapping</strong> to create one.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider">
                      <tr>
                        <th className="py-3 px-4">Creative</th>
                        <th className="py-3 px-4">Ad ID &amp; Label</th>
                        <th className="py-3 px-4">Plan &amp; Price</th>
                        <th className="py-3 px-4">City</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredMappings.map(m => {
                        const planSpec = m.plan_id !== 0 ? settings.plan_catalog[String(m.plan_id) as '1' | '2' | '3'] : null
                        const displayPrice = m.price_override ?? planSpec?.price
                        const displayTests = m.test_count_override ?? planSpec?.tests
                        return (
                          <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-3 px-4">
                              {m.image_url ? (
                                <a href={m.image_url} target="_blank" rel="noreferrer" className="block w-12 h-12 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={m.image_url} alt={m.label || m.ad_id} className="w-full h-full object-cover" />
                                </a>
                              ) : (
                                <div className="w-12 h-12 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-400">
                                  <ImageIcon className="w-4 h-4" />
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <p className="font-bold text-slate-900 dark:text-white">{m.label || 'Untitled Ad'}</p>
                              <p className="font-mono text-[11px] text-slate-500 mt-0.5">{m.ad_id}</p>
                              {m.mismatch_warning && (
                                <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 px-2 py-0.5 rounded-full">
                                  <AlertTriangle className="w-3 h-3" />
                                  {m.mismatch_warning}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${planBadgeClass(m.plan_id)}`}>
                                {m.plan_id === 0 ? '3-Plan Menu' : `Plan ${m.plan_id}`}
                              </span>
                              {displayPrice !== undefined && (
                                <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-semibold">
                                  ₹{displayPrice.toLocaleString('en-IN')} • {displayTests} tests
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-4 font-medium">{m.city || 'All'}</td>
                            <td className="py-3 px-4">
                              <button
                                onClick={() => handleToggleActive(m)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors ${
                                  m.is_active
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                    : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                                }`}
                              >
                                {m.is_active ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                                {m.is_active ? 'Active' : 'Paused'}
                              </button>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <button
                                onClick={() => openReuseImageModal(m)}
                                className="p-1.5 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-950 text-emerald-600 dark:text-emerald-400 mr-1"
                                title="Add more Ad IDs to this same image"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => openEditModal(m)}
                                className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 mr-1"
                                title="Edit"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDeleteMapping(m)}
                                className="p-1.5 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-950 text-rose-500"
                                title="Delete"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            )}
          </div>
        )}

        {/* TAB 2: UNMAPPED ADS QUEUE */}
        {tab === 'unmapped' && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-600 dark:text-slate-300">
              Whenever a patient clicks a new Meta ad whose ID isn&apos;t mapped yet, n8n sends the{' '}
              <strong>3-plan choice menu</strong> (safe default) and logs the ad right here so you can map it in 1 click.
            </div>
            {unmappedAds.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500">
                No unmapped ads captured yet. All incoming ads are mapped!
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {unmappedAds.map(ad => (
                  <div
                    key={ad.id}
                    className={`rounded-2xl border p-4 bg-white dark:bg-slate-900 space-y-2.5 ${
                      ad.status === 'pending'
                        ? 'border-amber-300 dark:border-amber-700'
                        : 'border-slate-200 dark:border-slate-800 opacity-70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs font-bold text-slate-900 dark:text-white">{ad.ad_id}</p>
                        <p className="text-[11px] text-slate-500">
                          {ad.hit_count} click{ad.hit_count === 1 ? '' : 's'} • Last seen{' '}
                          {new Date(ad.last_seen_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                          ad.status === 'pending'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            : ad.status === 'mapped'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {ad.status}
                      </span>
                    </div>
                    {ad.headline && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{ad.headline}</p>}
                    {ad.body && <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 whitespace-pre-line">{ad.body}</p>}
                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center gap-2">
                        {ad.source_url && (
                          <a
                            href={ad.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-500 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            View Ad
                          </a>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {ad.status === 'pending' ? (
                          <button
                            onClick={() => handleUnmappedStatus(ad, 'ignored')}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Ignore
                          </button>
                        ) : ad.status === 'ignored' ? (
                          <button
                            onClick={() => handleUnmappedStatus(ad, 'pending')}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Restore
                          </button>
                        ) : null}
                        <button
                          onClick={() => openMapFromUnmapped(ad)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                        >
                          Map Now
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PLANS & FALLBACK */}
        {tab === 'defaults' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h2 className="text-sm font-bold">Unmapped / Organic Leads Fallback</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                When someone messages organically (no ad) or clicks an unmapped Ad ID, what should the bot show?
              </p>
              <select
                value={settings.unmapped_fallback}
                onChange={e => setSettings(prev => ({ ...prev, unmapped_fallback: e.target.value as any }))}
                className="w-full sm:w-96 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
              >
                <option value="menu">Show 3-Plan Choice Menu (Recommended)</option>
                <option value="plan_1">Default to Plan 1 ({settings.plan_catalog['1'].name})</option>
                <option value="plan_2">Default to Plan 2 ({settings.plan_catalog['2'].name})</option>
                <option value="plan_3">Default to Plan 3 ({settings.plan_catalog['3'].name})</option>
              </select>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {(['1', '2', '3'] as const).map(k => {
                const p = settings.plan_catalog[k]
                return (
                  <div key={k} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${planBadgeClass(Number(k) as ThyrocarePlanId)}`}>
                        Plan {k}
                      </span>
                      {p.image_url && (
                        <a href={p.image_url} target="_blank" rel="noreferrer" className="text-[11px] text-blue-500 hover:underline">
                          View Image
                        </a>
                      )}
                    </div>
                    {p.image_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.image_url} alt={p.name} className="w-full h-36 object-cover rounded-xl border border-slate-200 dark:border-slate-700" />
                    )}
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Package Name</label>
                      <input
                        value={p.name}
                        onChange={e => updatePlanField(k, 'name', e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Price (₹)</label>
                        <input
                          type="number"
                          value={p.price}
                          onChange={e => updatePlanField(k, 'price', e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Tests Count</label>
                        <input
                          type="number"
                          value={p.tests}
                          onChange={e => updatePlanField(k, 'tests', e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">2-Person Bundle (₹)</label>
                        <input
                          type="number"
                          placeholder="Optional"
                          value={p.bundle2 ?? ''}
                          onChange={e => updatePlanField(k, 'bundle2', e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">3-Person Bundle (₹)</label>
                        <input
                          type="number"
                          placeholder="Optional"
                          value={p.bundle3 ?? ''}
                          onChange={e => updatePlanField(k, 'bundle3', e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Default Image URL</label>
                      <div className="flex gap-1.5">
                        <input
                          value={p.image_url}
                          onChange={e => updatePlanField(k, 'image_url', e.target.value)}
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]"
                        />
                        <label className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 cursor-pointer flex items-center shrink-0">
                          {uploadingPlanImg === k ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={e => handlePlanImageUpload(k, e.target.files?.[0])}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="flex justify-end">
              <button
                onClick={handleSaveSettings}
                disabled={savingSettings}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm disabled:opacity-60"
              >
                {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Plans &amp; Fallback
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: 7:30 PM FOLLOW-UP */}
        {tab === 'followup' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <Clock className="w-4 h-4 text-emerald-500" />
                    Sharp Daily Follow-Up (Once Per Day Until Booked)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Old 2-hour auto follow-ups are disabled. One reminder fires daily at{' '}
                    <strong>{settings.followup_time_ist} IST</strong> — with a separate message for{' '}
                    <strong>FORM_SENT</strong> leads.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.followup_enabled}
                    onChange={e => setSettings(prev => ({ ...prev, followup_enabled: e.target.checked }))}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  <span className="text-xs font-bold">{settings.followup_enabled ? 'Enabled' : 'Paused'}</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Send Time (IST)</label>
                  <input
                    type="time"
                    value={settings.followup_time_ist}
                    onChange={e => setSettings(prev => ({ ...prev, followup_time_ist: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Delivery Mode</label>
                  <select
                    value={settings.followup_mode}
                    onChange={e => setSettings(prev => ({ ...prev, followup_mode: e.target.value as any }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    <option value="free_form">Free-form (inside 24h window)</option>
                    <option value="template">Meta Template (ready for later)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Max Days Per Lead</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={settings.followup_max_per_lead}
                    onChange={e => setSettings(prev => ({ ...prev, followup_max_per_lead: Number(e.target.value) || 7 }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Active-Chat Buffer (min)</label>
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    value={settings.followup_min_gap_minutes}
                    onChange={e => setSettings(prev => ({ ...prev, followup_min_gap_minutes: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.followup_skip_human_mode}
                  onChange={e => setSettings(prev => ({ ...prev, followup_skip_human_mode: e.target.checked }))}
                  className="w-4 h-4 accent-emerald-600"
                />
                Skip conversations currently in Human Takeover (<code>ai_mode = false</code>)
              </label>

              {settings.followup_mode === 'free_form' && (
                <div className="rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 p-3 text-[11px] text-blue-800 dark:text-blue-200">
                  <strong>Free-form mode active:</strong> Leads whose last inbound WhatsApp message is within{' '}
                  <strong>23.5 hours</strong> receive the reminder below at <strong>{settings.followup_time_ist} IST</strong>.
                  Older leads (&gt;23.5h) are automatically skipped until you approve and switch to Meta Templates.
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold mb-1">
                    Unbooked Lead Reminder (Before Form Sent)
                  </label>
                  <textarea
                    rows={8}
                    value={settings.followup_msg_unbooked}
                    onChange={e => setSettings(prev => ({ ...prev, followup_msg_unbooked: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Supports tokens: <code>{'{{plan_name}}'}</code>, <code>{'{{price_label}}'}</code>
                  </p>
                </div>
                <div>
                  <label className="block text-[11px] font-bold mb-1">
                    FORM_SENT Reminder (Different Message — Incomplete Form)
                  </label>
                  <textarea
                    rows={8}
                    value={settings.followup_msg_form_sent}
                    onChange={e => setSettings(prev => ({ ...prev, followup_msg_form_sent: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Sent to patients who received the Booking Details form but haven&apos;t confirmed yet.
                  </p>
                </div>
              </div>

              {settings.followup_mode === 'template' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Unbooked Template Name</label>
                    <input
                      value={settings.followup_template_unbooked || ''}
                      onChange={e => setSettings(prev => ({ ...prev, followup_template_unbooked: e.target.value }))}
                      placeholder="e.g. thyrocare_daily_unbooked"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">FORM_SENT Template Name</label>
                    <input
                      value={settings.followup_template_form_sent || ''}
                      onChange={e => setSettings(prev => ({ ...prev, followup_template_form_sent: e.target.value }))}
                      placeholder="e.g. thyrocare_form_reminder"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  onClick={handleLoadPreview}
                  disabled={loadingPreview}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold"
                >
                  {loadingPreview ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 text-emerald-500" />}
                  Preview Tonight&apos;s Eligible Leads
                </button>
                <button
                  onClick={handleSaveSettings}
                  disabled={savingSettings}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm disabled:opacity-60"
                >
                  {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Save Follow-Up Settings
                </button>
              </div>
            </div>

            {preview && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">
                    Dry-Run Preview ({preview.todayIst} IST • scanned {preview.totalScanned} leads from last 7d)
                  </h3>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-center">
                  <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800">
                    <p className="text-lg font-extrabold text-emerald-700 dark:text-emerald-300">{preview.counts.eligible_unbooked}</p>
                    <p className="text-[10px] font-bold text-emerald-700/80 dark:text-emerald-300/80">Unbooked Eligible</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800">
                    <p className="text-lg font-extrabold text-blue-700 dark:text-blue-300">{preview.counts.eligible_form_sent}</p>
                    <p className="text-[10px] font-bold text-blue-700/80 dark:text-blue-300/80">FORM_SENT Eligible</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <p className="text-lg font-extrabold">{preview.counts.skipped_booked}</p>
                    <p className="text-[10px] font-semibold text-slate-500">Booked</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <p className="text-lg font-extrabold">{preview.counts.skipped_human_mode}</p>
                    <p className="text-[10px] font-semibold text-slate-500">Human Mode</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <p className="text-lg font-extrabold">{preview.counts.skipped_outside_24h}</p>
                    <p className="text-[10px] font-semibold text-slate-500">&gt;23.5h Window</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <p className="text-lg font-extrabold">{preview.counts.skipped_already_sent_today + preview.counts.skipped_max_cap + preview.counts.skipped_optout + preview.counts.skipped_blocked + preview.counts.skipped_active_buffer}</p>
                    <p className="text-[10px] font-semibold text-slate-500">Other Skips</p>
                  </div>
                </div>
                {preview.sampleEligible.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2 pr-3">Phone</th>
                          <th className="py-2 pr-3">Name</th>
                          <th className="py-2 pr-3">Reminder Type</th>
                          <th className="py-2 pr-3">State</th>
                          <th className="py-2 pr-3">Plan</th>
                          <th className="py-2 pr-3">Sent Count</th>
                          <th className="py-2">Last Msg Age</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {preview.sampleEligible.map(s => (
                          <tr key={s.phone}>
                            <td className="py-2 pr-3 font-mono">{s.phone}</td>
                            <td className="py-2 pr-3">{s.name || '—'}</td>
                            <td className="py-2 pr-3">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  s.kind === 'form_sent'
                                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                }`}
                              >
                                {s.kind === 'form_sent' ? 'FORM_SENT' : 'Unbooked'}
                              </span>
                            </td>
                            <td className="py-2 pr-3">{s.st}</td>
                            <td className="py-2 pr-3">{s.plan ? `Plan ${s.plan}` : 'Menu'}</td>
                            <td className="py-2 pr-3">{s.daily_count}</td>
                            <td className="py-2">{s.last_user_age_h}h</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ADD / EDIT MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveDraft}
            className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden my-8"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-extrabold">{draft.id ? 'Edit Ad Mapping' : 'Add Ad Mapping'}</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[10px] font-bold uppercase text-slate-500">
                      {draft.id ? 'Meta Ad ID (source_id) *' : 'Meta Ad ID(s) — one or multiple *'}
                    </label>
                    {!draft.id && parsedDraftAdIds.length > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                        {parsedDraftAdIds.length} Ad ID{parsedDraftAdIds.length === 1 ? '' : 's'} ready
                      </span>
                    )}
                  </div>
                  {draft.id ? (
                    <input
                      required
                      value={draft.ad_id}
                      onChange={e => setDraft(prev => ({ ...prev, ad_id: e.target.value }))}
                      placeholder="e.g. 120253437616170065"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    />
                  ) : (
                    <>
                      <textarea
                        required
                        rows={3}
                        value={draft.ad_id}
                        onChange={e => setDraft(prev => ({ ...prev, ad_id: e.target.value }))}
                        placeholder={'Paste 1 or multiple Ad IDs (comma, space, or new line separated)\n120253437616170065\n120253437623700065, 120253437580820065'}
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">
                        Every Ad ID listed here will map to the <strong>same image, plan, city, and price</strong>.
                      </p>
                    </>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Label / Campaign Name</label>
                  <input
                    value={draft.label}
                    onChange={e => setDraft(prev => ({ ...prev, label: e.target.value }))}
                    placeholder="e.g. Ahmedabad ₹999 Jan Reel"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Target Plan *</label>
                  <select
                    value={draft.plan_id}
                    onChange={e => setDraft(prev => ({ ...prev, plan_id: Number(e.target.value) as ThyrocarePlanId }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                  >
                    <option value={0}>Show 3-Plan Choice Menu</option>
                    <option value={1}>{getPlanLabel(1, settings.plan_catalog)}</option>
                    <option value={2}>{getPlanLabel(2, settings.plan_catalog)}</option>
                    <option value={3}>{getPlanLabel(3, settings.plan_catalog)}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">City</label>
                  <select
                    value={draft.city}
                    onChange={e => setDraft(prev => ({ ...prev, city: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    {THYROCARE_CITIES.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Price Override (₹)</label>
                  <input
                    type="number"
                    placeholder="Use plan default"
                    value={draft.price_override}
                    onChange={e => setDraft(prev => ({ ...prev, price_override: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Test Count Override</label>
                  <input
                    type="number"
                    placeholder="e.g. 72 or 74"
                    value={draft.test_count_override}
                    onChange={e => setDraft(prev => ({ ...prev, test_count_override: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Brochure Image (Upload or URL)</label>
                <div className="flex gap-2">
                  <input
                    value={draft.image_url}
                    onChange={e => setDraft(prev => ({ ...prev, image_url: e.target.value }))}
                    placeholder="https://..."
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingImage}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-xs font-bold shrink-0"
                  >
                    {uploadingImage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    Upload
                  </button>
                  <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleModalImageUpload} />
                </div>
                {draft.image_url && (
                  <div className="mt-2 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 max-h-40 flex items-center justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={draft.image_url} alt="Preview" className="max-h-40 object-contain" />
                  </div>
                )}
                {existingImageUrls.length > 0 && (
                  <div className="mt-2">
                    <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Or pick an existing image</p>
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {existingImageUrls.map(url => (
                        <button
                          key={url}
                          type="button"
                          onClick={() => setDraft(prev => ({ ...prev, image_url: url }))}
                          className={`w-11 h-11 rounded-lg overflow-hidden border-2 shrink-0 transition-all ${
                            draft.image_url === url
                              ? 'border-emerald-500 ring-1 ring-emerald-500'
                              : 'border-slate-200 dark:border-slate-700 opacity-80 hover:opacity-100'
                          }`}
                          title={url}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt="Existing creative" className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Optional Welcome Caption</label>
                <textarea
                  rows={2}
                  value={draft.welcome_caption}
                  onChange={e => setDraft(prev => ({ ...prev, welcome_caption: e.target.value }))}
                  placeholder="Leave blank for standard ThyroCare greeting..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.is_active}
                  onChange={e => setDraft(prev => ({ ...prev, is_active: e.target.checked }))}
                  className="w-4 h-4 accent-emerald-600"
                />
                Active (live immediately for incoming WhatsApp ad clicks)
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 bg-slate-50 dark:bg-slate-900/80">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingDraft}
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-60"
              >
                {savingDraft && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {draft.id
                  ? 'Update Mapping'
                  : parsedDraftAdIds.length > 1
                  ? `Save ${parsedDraftAdIds.length} Ad IDs`
                  : 'Save Mapping'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
