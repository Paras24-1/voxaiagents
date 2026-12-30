'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { canMarkConversationRead } from '@/lib/constants'
import { 
  Search, 
  Filter, 
  Download, 
  MessageSquare, 
  Tag, 
  Eye, 
  X, 
  TrendingUp, 
  Calendar, 
  Phone, 
  User, 
  Check, 
  Trash2,
  RotateCcw,
  RefreshCw,
  AlertCircle,
  ChevronDown,
  MapPin,
  Plus,
  UploadCloud,
  Clock,
  UserCheck,
  UserPlus,
  SlidersHorizontal,
  StickyNote,
  Save,
  CheckCircle,
  Edit2,
  BookOpen
} from 'lucide-react'
import Link from 'next/link'
import Sidebar from '@/components/Sidebar'
import { useOrg } from '@/contexts/OrgContext'
import { useRouter } from 'next/navigation'
import { useLeadStages } from '@/hooks/useLeadStages'
import CustomStageModal from '@/components/leads/CustomStageModal'
import BulkImportLeadsModal from '@/components/leads/BulkImportLeadsModal'
import CreateLeadModal from '@/components/leads/CreateLeadModal'
import AddToPhonebookModal, { PhonebookContactInput } from '@/components/bulk/AddToPhonebookModal'
import { CANONICAL_CROP_LIST, isCropMatch, normalizeCrop } from '@/lib/cropUtils'

interface Lead {
  id: string
  conversation_id: string
  serial_number?: string | number | null
  serial_no?: string | number | null
  is_deleted?: boolean
  deleted_at?: string | null
  phone_number: string
  customer_name?: string | null
  name?: string | null
  created_at: string
  updated_at?: string
  stage?: string | null
  lead_quality?: string | null
  lead_score?: number | null
  lead_temperature?: string | null
  lead_type?: string | null
  osmo_category?: string | null
  crop?: string | null
  notes?: string | null
  followup_date?: string | null
  followup_notes?: string | null
  metadata?: any
}

const STAGES = ['new', 'interested', 'booking', 'confirmed', 'cancelled', 'completed', 'followup', 'not_interested', 'call_done', 'low_budget', 'hot_customer', 'not_connected', 'joined', 'not_joined', 'contact_save', 'contact_not_save', 'unknown']

const STAGE_COLORS: Record<string, string> = {
  new: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  interested: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200/50',
  booking: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/50',
  confirmed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200/50',
  cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200/50',
  completed: 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200/50',
  followup: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200/50',
  not_interested: 'bg-pink-100 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300 border border-pink-200/50',
  call_done: 'bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300 border border-teal-200/50',
  low_budget: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/50',
  hot_customer: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200/50',
  not_connected: 'bg-gray-200 text-gray-800 dark:bg-gray-800 dark:text-gray-300 border border-gray-300/50',
  joined: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  not_joined: 'bg-zinc-150 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  contact_save: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  contact_not_save: 'bg-red-50 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  unknown: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
}

const QUALITY_COLORS: Record<string, string> = {
  HOT: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200/50',
  WARM: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/50',
  COLD: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200/50',
  SUPPRESSED: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200/50',
}

export const dynamic = 'force-dynamic'

export default function LeadsPage() {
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

  return <LeadsContent />
}

import { classifyOsmoContact } from '@/lib/osmoPhonebooks'
import LeadVisitLogsSection from '@/components/leads/LeadVisitLogsSection'
import { INDIAN_STATES } from '@/lib/constants'
import { formatLeadSerialNumber } from '@/lib/leadUtils'


function formatISTDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '-'
  try {
    const dt = new Date(dateStr)
    if (isNaN(dt.getTime())) return String(dateStr)
    return dt.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    })
  } catch {
    return String(dateStr)
  }
}

const getLocalDateString = (d: Date) => {
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const getLocalTimeString = (d: Date) => {
  const hours = String(d.getHours()).padStart(2, '0')
  const minutes = String(d.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

const formatFollowupDate = (dateStr?: string | null) => {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return String(dateStr)
  const now = new Date()
  const isToday = d.toDateString() === now.toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const isTomorrow = d.toDateString() === tomorrow.toDateString()

  const timePart = d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  })

  if (isToday) return `Today at ${timePart}`
  if (isTomorrow) return `Tomorrow at ${timePart}`

  const datePart = d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short'
  })
  return `${datePart} at ${timePart}`
}

const getPresets = () => {
  const now = new Date()

  const in1h = new Date(now)
  in1h.setHours(now.getHours() + 1, 0, 0, 0)

  const in3h = new Date(now)
  in3h.setHours(now.getHours() + 3, 0, 0, 0)

  const tom10 = new Date(now)
  tom10.setDate(tom10.getDate() + 1)
  tom10.setHours(10, 0, 0, 0)

  const tom4 = new Date(now)
  tom4.setDate(tom4.getDate() + 1)
  tom4.setHours(16, 0, 0, 0)

  const in2d = new Date(now)
  in2d.setDate(in2d.getDate() + 2)
  in2d.setHours(11, 0, 0, 0)

  const nextWeek = new Date(now)
  nextWeek.setDate(nextWeek.getDate() + 7)
  nextWeek.setHours(10, 0, 0, 0)

  return [
    { label: 'In 1 Hour', sublabel: in1h.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }), date: in1h },
    { label: 'In 3 Hours', sublabel: in3h.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }), date: in3h },
    { label: 'Tomorrow 10 AM', sublabel: '10:00 AM', date: tom10 },
    { label: 'Tomorrow 4 PM', sublabel: '04:00 PM', date: tom4 },
    { label: 'In 2 Days', sublabel: in2d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }), date: in2d },
    { label: 'Next Week', sublabel: nextWeek.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }), date: nextWeek }
  ]
}

function classifyLead(lead: Lead): 'osmo_dealer' | 'dealer' | 'customer' | 'technician' | 'unfiltered' | 'dead_lead' {
  const osmoCat = (lead.osmo_category || '').toLowerCase().trim()
  if (osmoCat) {
    if (osmoCat === 'dead lead' || osmoCat === 'dead_lead') return 'dead_lead'
    if (['osmo_dealer', 'dealer', 'customer', 'technician', 'unfiltered'].includes(osmoCat)) {
      return osmoCat as any
    }
  }
  const leadType = (lead.lead_type || '').toLowerCase().trim()
  if (leadType) {
    if (leadType === 'dead lead' || leadType === 'dead_lead') return 'dead_lead'
    if (['osmo_dealer', 'dealer', 'customer', 'technician', 'unfiltered'].includes(leadType)) {
      return leadType as any
    }
  }
  const classified = classifyOsmoContact(lead)
  return (classified === ('dead lead' as any) ? 'dead_lead' : classified) as any
}

function LeadsContent() {
  const router = useRouter()
  const { profile, org } = useOrg()
  const { stages, allStages, customStages, addCustomStage, deleteCustomStage, toggleStage, setDisabledStagesList } = useLeadStages()
  const [isStageModalOpen, setIsStageModalOpen] = useState(false)
  const [isImportModalOpen, setIsImportModalOpen] = useState(false)
  const [isAddLeadModalOpen, setIsAddLeadModalOpen] = useState(false)

  const isOsmoRo = 
    profile?.email?.toLowerCase() === 'paanifilter9@gmail.com' ||
    org?.name?.toLowerCase().includes('osmo') ||
    org?.slug?.toLowerCase().includes('osmo')

  const isOsmoRo2 = Boolean(
    org?.id === 'e7c673e9-818e-4dd3-818e-7dfb51a1007b' ||
    org?.slug === 'osmo-ro-2' ||
    org?.slug?.toLowerCase().includes('osmo-ro-2') ||
    org?.name?.toLowerCase().includes('osmo ro 2') ||
    org?.name?.toLowerCase().includes('osmo ro - 2') ||
    org?.name?.toLowerCase().includes('osmo 2') ||
    profile?.email?.toLowerCase() === 'paanifilter9@gmail.com'
  )

  const isInnoveg = 
    org?.name?.toLowerCase().includes('innoveg') ||
    org?.slug?.toLowerCase().includes('innoveg') ||
    org?.name?.toLowerCase().includes('innveg') ||
    org?.slug?.toLowerCase().includes('innveg')

  const [leads, setLeads] = useState<Lead[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  
  // Pagination
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  // Stats
  const [stats, setStats] = useState({ total: 0, unfiltered: 0, osmo_dealer: 0, dealer: 0, customer: 0, technician: 0, dead_lead: 0, hot: 0, warm: 0, followups: 0, deleted: 0 })
  
  // Deleted Leads (Trash) State
  const [isDeletedView, setIsDeletedView] = useState(false)
  const [confirmDeleteModal, setConfirmDeleteModal] = useState<{ isOpen: boolean; lead?: Lead | null; ids?: string[]; permanent?: boolean }>({ isOpen: false })
  const [isProcessingDelete, setIsProcessingDelete] = useState(false)
  const [toastMessage, setToastMessage] = useState<{ text: string; lead?: Lead | null; type: 'success' | 'info' | 'error' } | null>(null)
  const [phonebookContacts, setPhonebookContacts] = useState<PhonebookContactInput[] | null>(null)
  
  // Filters
  const [search, setSearch] = useState('')
  const [selectedStage, setSelectedStage] = useState('')
  const [selectedQuality, setSelectedQuality] = useState('')
  const [selectedState, setSelectedState] = useState('')
  const [selectedSource, setSelectedSource] = useState('')
  const [selectedCustomField, setSelectedCustomField] = useState('')
  const [customFilterValue, setCustomFilterValue] = useState('')
  const [remoteCustomValues, setRemoteCustomValues] = useState<string[]>([])
  const [assignedTodayFilter, setAssignedTodayFilter] = useState(false)
  const [callbackOnlyFilter, setCallbackOnlyFilter] = useState(false)
  // For non-Osmo organizations (like Innveg), default to 'all' so all leads load without category restriction
  const [leadTypeFilter, setLeadTypeFilterState] = useState<string>(isOsmoRo ? 'unfiltered' : 'all')

  // Multi-Select & Bulk Assignment State
  const [selectedLeadPhones, setSelectedLeadPhones] = useState<string[]>([])
  const [staffList, setStaffList] = useState<{ id: string; name: string; email: string; role: string }[]>([])
  const [bulkAssignEmployeeId, setBulkAssignEmployeeId] = useState('')
  const [bulkAssigning, setBulkAssigning] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const pendingAutoOpenPhoneRef = useRef<string | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const q = params.get('search')?.trim()
    const shouldOpen = params.get('open') === '1'
    if (q) {
      setSearch(q)
      setLeadTypeFilterState('all')
      if (shouldOpen) {
        pendingAutoOpenPhoneRef.current = q
      }
    }
  }, [])

  useEffect(() => {
    const target = pendingAutoOpenPhoneRef.current
    if (!target || loading || leads.length === 0) return
    const targetDigits = target.replace(/\D/g, '').slice(-10)
    // Wait until search filter has applied so we never match against stale unfiltered leads
    const currentSearchDigits = search.replace(/\D/g, '').slice(-10)
    if (targetDigits.length >= 10 && currentSearchDigits !== targetDigits) return
    if (targetDigits.length < 10 && search.trim().toLowerCase() !== target.trim().toLowerCase()) return

    const match = leads.find((l) => {
      const pDigits = String(l.phone_number || '').replace(/\D/g, '').slice(-10)
      return targetDigits.length >= 10
        ? pDigits === targetDigits
        : String(l.phone_number || '').includes(target)
    })
    if (match) {
      pendingAutoOpenPhoneRef.current = null
      handleViewLead(match)
    }
  }, [leads, loading, search])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const token = session?.access_token || ''
      fetch('/api/users', {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      })
        .then(res => res.json())
        .then(data => {
          if (Array.isArray(data)) {
            setStaffList(data)
          }
        })
        .catch(() => {})
    })
  }, [])

  useEffect(() => {
    if (typeof window !== 'undefined' && isOsmoRo) {
      const params = new URLSearchParams(window.location.search)
      if (params.get('search')) {
        setLeadTypeFilterState('all')
      } else {
        const savedTab = localStorage.getItem('osmo_lead_tab') || 'unfiltered'
        setLeadTypeFilterState(savedTab)
      }
    } else if (!isOsmoRo) {
      setLeadTypeFilterState('all')
    }
  }, [isOsmoRo])

  const setLeadTypeFilter = (tab: string) => {
    setLeadTypeFilterState(tab)
    if (typeof window !== 'undefined' && isOsmoRo) {
      localStorage.setItem('osmo_lead_tab', tab)
    }
  }

  const executeBulkAssignment = async () => {
    if (selectedLeadPhones.length === 0 || !bulkAssignEmployeeId) return
    setBulkAssigning(true)

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      const res = await fetch('/api/assignments/bulk', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phone_numbers: selectedLeadPhones,
          assigned_to: bulkAssignEmployeeId
        })
      })

      const data = await res.json()
      if (res.ok && data.success) {
        alert(`Successfully assigned ${selectedLeadPhones.length} leads to employee!`)
        setSelectedLeadPhones([])
        setBulkAssignEmployeeId('')
        fetchLeads(false)
      } else {
        alert(`Bulk assignment failed: ${data.error || 'Server error'}`)
      }
    } catch (err: any) {
      alert(`Bulk assignment error: ${err.message}`)
    } finally {
      setBulkAssigning(false)
    }
  }

  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  
  // Selected Lead for Details Drawer
  const [activeLead, setActiveLead] = useState<Lead | null>(null)
  
  // Edit State inside Drawer
  const [editName, setEditName] = useState('')
  const [isEditingHeaderName, setIsEditingHeaderName] = useState(false)
  const [savingHeaderName, setSavingHeaderName] = useState(false)
  const [editStage, setEditStage] = useState('')
  const [editQuality, setEditQuality] = useState('')
  const [editScore, setEditScore] = useState(0)
  const [editCategory, setEditCategory] = useState('unfiltered')
  const [editState, setEditState] = useState('')
  const [editDistrict, setEditDistrict] = useState('')
  const [editPincode, setEditPincode] = useState('')
  const [editMetadata, setEditMetadata] = useState<Record<string, any>>({})
  const [newMetaKey, setNewMetaKey] = useState('')
  const [newMetaVal, setNewMetaVal] = useState('')
  const [showAddMetaField, setShowAddMetaField] = useState(false)
  const [discoveredCustomKeys, setDiscoveredCustomKeys] = useState<string[]>([])
  const [savingLead, setSavingLead] = useState(false)

  // Internal Notes states
  const [leadNotes, setLeadNotes] = useState('')
  const [savingNotes, setSavingNotes] = useState(false)
  const [notesSaved, setNotesSaved] = useState(false)

  // Follow-up modal states
  const [showFollowupModal, setShowFollowupModal] = useState(false)
  const [targetLeadForFollowup, setTargetLeadForFollowup] = useState<Lead | null>(null)
  const [modalDate, setModalDate] = useState<Date | null>(null)
  const [modalNotes, setModalNotes] = useState('')
  const [customMode, setCustomMode] = useState(false)
  const [customDateVal, setCustomDateVal] = useState('')
  const [customTimeVal, setCustomTimeVal] = useState('')
  const [savingFollowup, setSavingFollowup] = useState(false)

  // Complete / Mark Done modal states
  const [showMarkDoneModal, setShowMarkDoneModal] = useState(false)
  const [targetLeadForDone, setTargetLeadForDone] = useState<Lead | null>(null)
  const [doneActivityType, setDoneActivityType] = useState('followup_call')
  const [doneActivityDesc, setDoneActivityDesc] = useState('Followup via Call')
  const [doneActivityNotes, setDoneActivityNotes] = useState('')
  const [savingDoneActivity, setSavingDoneActivity] = useState(false)

  // Stats loaded from server
  const typeCounts = {
    unfiltered: stats.unfiltered,
    osmo_dealer: stats.osmo_dealer,
    dealer: stats.dealer,
    customer: stats.customer,
    technician: stats.technician || 0,
    dead_lead: stats.dead_lead || 0,
  }

  const fetchStats = async (headers: any, params: URLSearchParams) => {
    try {
      const res = await fetch(`/api/leads/stats?${params.toString()}`, { headers, cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        setStats(data)
      }
    } catch (e) {
      console.error('Failed to fetch stats', e)
    }
  }

  const fetchLeads = async (loadMore = false, silent = false) => {
    if (loadMore) {
      setLoadingMore(true)
    } else if (!silent) {
      setLoading(true)
      setPage(1)
    }
    if (!silent) setError(null)
    
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      const statsParams = new URLSearchParams()
      if (selectedStage) statsParams.set('stage', selectedStage)
      if (selectedQuality) statsParams.set('quality', selectedQuality)
      if (selectedState) statsParams.set('state', selectedState)
      if (assignedTodayFilter) statsParams.set('assigned_today', 'true')
      if (search) statsParams.set('search', search)
      if (startDate) statsParams.set('start_date', startDate)
      if (endDate) statsParams.set('end_date', endDate)
      if (selectedCustomField && customFilterValue) {
        statsParams.set('custom_field', selectedCustomField)
        statsParams.set('custom_value', customFilterValue)
      }

      if (!loadMore) {
        // Fetch stats across all categories for tab counts & metrics
        fetchStats(headers, statsParams)
      }

      const params = new URLSearchParams(statsParams)
      if (leadTypeFilter !== 'all') params.set('lead_type', leadTypeFilter)
      if (isDeletedView) params.set('deleted', 'true')

      const currentPage = loadMore ? page + 1 : 1
      params.set('page', currentPage.toString())
      params.set('limit', '50')

      const res = await fetch(`/api/leads/list?${params}`, { headers, cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to fetch leads list')
      const { data, hasMore: more } = await res.json()
      
      if (loadMore) {
        setLeads(prev => {
          const seenPhones = new Set(
            prev.map(l => String(l.phone_number || '').replace(/\D/g, '').slice(-10)).filter(d => d.length >= 10)
          )
          const seenIds = new Set(prev.map(l => l.id))
          const dedupedNew = (Array.isArray(data) ? data : []).filter((l: Lead) => {
            if (seenIds.has(l.id)) return false
            const digits = String(l.phone_number || '').replace(/\D/g, '').slice(-10)
            if (digits.length >= 10 && seenPhones.has(digits)) return false
            if (digits.length >= 10) seenPhones.add(digits)
            return true
          })
          return [...prev, ...dedupedNew]
        })
        setPage(currentPage)
      } else if (silent) {
        setLeads(prev => {
          if (!Array.isArray(data)) return prev
          // If at the initial page (page === 1), replace to smoothly show new incoming leads at top
          if (page === 1) return data
          // Otherwise merge
          const existingIds = new Set(data.map((l: Lead) => l.id))
          const oldKept = prev.filter(l => !existingIds.has(l.id))
          return [...data, ...oldKept]
        })
      } else {
        setLeads(data)
      }
      setHasMore(more)
    } catch (err: any) {
      console.error(err)
      if (!silent) {
        setError(err.message || 'An error occurred while loading leads.')
      }
    } finally {
      if (!silent) setLoading(false)
      setLoadingMore(false)
    }
  }

  useEffect(() => {
    fetchLeads(false)
  }, [selectedStage, selectedQuality, selectedState, startDate, endDate, leadTypeFilter, assignedTodayFilter, selectedCustomField, customFilterValue, isDeletedView])

  // Auto-refresh leads CRM: Periodic background polling + Focus & Tab Visibility listeners
  useEffect(() => {
    const handleAutoRefresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      // Don't auto-refresh if user is actively typing in a text field
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) return
      fetchLeadsRef.current(false, true)
    }

    const interval = setInterval(handleAutoRefresh, 45000)
    window.addEventListener('focus', handleAutoRefresh)
    document.addEventListener('visibilitychange', handleAutoRefresh)
    window.addEventListener('refresh-leads', handleAutoRefresh)

    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', handleAutoRefresh)
      document.removeEventListener('visibilitychange', handleAutoRefresh)
      window.removeEventListener('refresh-leads', handleAutoRefresh)
    }
  }, [])

  // Real-time Supabase subscription for leads table
  useEffect(() => {
    if (!profile?.org_id) return

    const channel = supabase
      .channel(`leads-realtime-${profile.org_id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'leads'
        },
        (payload) => {
          if (payload.new && (payload.new as any).org_id && (payload.new as any).org_id !== profile.org_id) {
            return
          }
          fetchLeadsRef.current(false, true)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [profile?.org_id])

  // Infinite Scroll Observer — automatically loads next 50 leads when scrolling near bottom
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const fetchLeadsRef = useRef(fetchLeads)
  fetchLeadsRef.current = fetchLeads

  useEffect(() => {
    if (!hasMore || loading || loadingMore) return

    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) {
        fetchLeadsRef.current(true)
      }
    }, { rootMargin: '300px' })

    const currentSentinel = sentinelRef.current
    if (currentSentinel) {
      observer.observe(currentSentinel)
    }

    return () => {
      if (currentSentinel) observer.unobserve(currentSentinel)
    }
  }, [hasMore, loading, loadingMore])

  const handleSearchKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      fetchLeads(false)
    }
  }

  // Delete lead (soft delete or permanent purge)
  const handleDeleteLead = async (lead: Lead, permanent = false) => {
    try {
      setIsProcessingDelete(true)
      const res = await fetch(`/api/leads?id=${lead.id}&permanent=${permanent ? 'true' : 'false'}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || 'Failed to delete lead')
      }

      setLeads(prev => prev.filter(l => l.id !== lead.id))
      setSelectedLeadPhones(prev => prev.filter(p => p !== lead.phone_number))
      if (activeLead?.id === lead.id) setActiveLead(null)

      if (!permanent) {
        setStats(prev => ({
          ...prev,
          total: Math.max(0, prev.total - 1),
          deleted: (prev.deleted || 0) + 1
        }))
        setToastMessage({
          text: `Lead #${formatLeadSerialNumber(lead)} moved to Deleted Leads.`,
          lead,
          type: 'success'
        })
      } else {
        setStats(prev => ({
          ...prev,
          deleted: Math.max(0, (prev.deleted || 0) - 1)
        }))
        setToastMessage({
          text: `Lead #${formatLeadSerialNumber(lead)} permanently deleted.`,
          type: 'info'
        })
      }
    } catch (err: any) {
      console.error('Error deleting lead:', err)
      alert(err.message || 'Error deleting lead')
    } finally {
      setIsProcessingDelete(false)
      setConfirmDeleteModal({ isOpen: false })
    }
  }

  // Restore soft-deleted lead back to active CRM
  const handleRestoreLead = async (lead: Lead) => {
    try {
      setIsProcessingDelete(true)
      const res = await fetch('/api/leads/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: lead.id }),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || 'Failed to restore lead')
      }

      setLeads(prev => prev.filter(l => l.id !== lead.id))
      setSelectedLeadPhones(prev => prev.filter(p => p !== lead.phone_number))
      if (activeLead?.id === lead.id) setActiveLead(null)

      setStats(prev => ({
        ...prev,
        total: prev.total + 1,
        deleted: Math.max(0, (prev.deleted || 0) - 1)
      }))

      setToastMessage({
        text: `Lead #${formatLeadSerialNumber(lead)} restored to Active Leads.`,
        type: 'success'
      })
    } catch (err: any) {
      console.error('Error restoring lead:', err)
      alert(err.message || 'Error restoring lead')
    } finally {
      setIsProcessingDelete(false)
    }
  }

  // Bulk delete selected leads
  const handleBulkDelete = async (permanent = false) => {
    if (selectedLeadPhones.length === 0) return
    const targetLeads = leads.filter(l => selectedLeadPhones.includes(l.phone_number))
    const ids = targetLeads.map(l => l.id).filter(Boolean)
    if (ids.length === 0) return

    try {
      setIsProcessingDelete(true)
      const res = await fetch('/api/leads', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, permanent }),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || 'Failed to delete selected leads')
      }

      setLeads(prev => prev.filter(l => !ids.includes(l.id)))
      setSelectedLeadPhones([])

      if (!permanent) {
        setStats(prev => ({
          ...prev,
          total: Math.max(0, prev.total - ids.length),
          deleted: (prev.deleted || 0) + ids.length
        }))
        setToastMessage({
          text: `${ids.length} leads moved to Deleted Leads.`,
          type: 'success'
        })
      } else {
        setStats(prev => ({
          ...prev,
          deleted: Math.max(0, (prev.deleted || 0) - ids.length)
        }))
        setToastMessage({
          text: `${ids.length} leads permanently deleted.`,
          type: 'info'
        })
      }
    } catch (err: any) {
      console.error('Error bulk deleting leads:', err)
      alert(err.message || 'Error bulk deleting leads')
    } finally {
      setIsProcessingDelete(false)
      setConfirmDeleteModal({ isOpen: false })
    }
  }

  // Bulk restore selected leads
  const handleBulkRestore = async () => {
    if (selectedLeadPhones.length === 0) return
    const targetLeads = leads.filter(l => selectedLeadPhones.includes(l.phone_number))
    const ids = targetLeads.map(l => l.id).filter(Boolean)
    if (ids.length === 0) return

    try {
      setIsProcessingDelete(true)
      const res = await fetch('/api/leads/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || 'Failed to restore selected leads')
      }

      setLeads(prev => prev.filter(l => !ids.includes(l.id)))
      setSelectedLeadPhones([])

      setStats(prev => ({
        ...prev,
        total: prev.total + ids.length,
        deleted: Math.max(0, (prev.deleted || 0) - ids.length)
      }))

      setToastMessage({
        text: `${ids.length} leads restored to Active Leads.`,
        type: 'success'
      })
    } catch (err: any) {
      console.error('Error bulk restoring leads:', err)
      alert(err.message || 'Error bulk restoring leads')
    } finally {
      setIsProcessingDelete(false)
    }
  }

  // Quick category change directly from table
  const handleQuickCategoryChange = async (lead: Lead, newCategory: string) => {
    // Instant optimistic update
    setLeads(prev => prev.map(l => {
      if (l.id === lead.id || (l.phone_number && lead.phone_number && l.phone_number === lead.phone_number)) {
        const currentMeta = typeof l.metadata === 'string' ? JSON.parse(l.metadata || '{}') : (l.metadata || {})
        return {
          ...l,
          lead_type: newCategory,
          osmo_category: newCategory,
          metadata: { ...currentMeta, lead_type: newCategory, category: newCategory, osmo_category: newCategory }
        }
      }
      return l
    }))

    const oldCat = classifyLead(lead)
    
    if (oldCat !== newCategory) {
      setStats(prev => ({
        ...prev,
        [oldCat]: Math.max(0, ((prev as any)[oldCat] as number || 0) - 1),
        [newCategory]: ((prev as any)[newCategory] as number || 0) + 1
      }))
    }

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = { 
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }
      
      const targetConvId = lead.conversation_id || (lead.id && lead.id.length > 20 ? lead.id : null)

      const promises: Promise<any>[] = [
        fetch('/api/leads', {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            id: lead.id,
            conversation_id: lead.conversation_id,
            phone_number: lead.phone_number,
            lead_type: newCategory,
            osmo_category: newCategory
          })
        })
      ]

      if (targetConvId) {
        promises.push(
          fetch(`/api/conversations/${targetConvId}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ lead_type: newCategory, osmo_category: newCategory })
          })
        )
        window.dispatchEvent(new CustomEvent('update-conversation', { detail: { id: targetConvId, lead_type: newCategory, category: newCategory, osmo_category: newCategory } }))
      }

      const results = await Promise.all(promises)
      for (const res of results) {
        if (!res.ok) {
          console.error('Lead category update failed:', res.status, await res.text().catch(() => ''))
        }
      }
    } catch (err) {
      console.error('Failed to change lead category:', err)
    }
  }

  // Save Lead changes (Stage / Quality / Score / Category)
  const handleUpdateLead = async () => {
    if (!activeLead) return
    setSavingLead(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = { 
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      const trimmedName = editName.trim() || activeLead.name || activeLead.customer_name || ''
      const updates: any = {
        id: activeLead.id,
        conversation_id: activeLead.conversation_id,
        phone_number: activeLead.phone_number,
        name: trimmedName,
        customer_name: trimmedName,
        stage: editStage,
        lead_quality: editQuality || null,
        lead_score: editScore,
        lead_type: editCategory,
        osmo_category: editCategory,
        state: editState,
        district: editDistrict,
        pincode: editPincode,
        metadata: {
          ...editMetadata,
          lead_type: editCategory,
          category: editCategory,
          osmo_category: editCategory,
          state: editState,
          district: editDistrict,
          pincode: editPincode,
        }
      }

      const res = await fetch('/api/leads', {
        method: 'PATCH',
        headers,
        body: JSON.stringify(updates)
      })

      if (!res.ok) throw new Error('Failed to update lead')

      const targetConvId = activeLead.conversation_id || (activeLead.id && activeLead.id.length > 20 ? activeLead.id : null)
      if (targetConvId) {
        fetch(`/api/conversations/${targetConvId}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ name: trimmedName, lead_type: editCategory, osmo_category: editCategory, stage: editStage, state: editState, district: editDistrict, pincode: editPincode })
        }).catch(console.error)
        window.dispatchEvent(new CustomEvent('update-conversation', { detail: { id: targetConvId, name: trimmedName, lead_type: editCategory, category: editCategory, osmo_category: editCategory, stage: editStage } }))
      }
      
      const mergedMeta = { ...editMetadata, lead_type: editCategory, category: editCategory, osmo_category: editCategory, state: editState, district: editDistrict, pincode: editPincode }
      
      const oldCat = classifyLead(activeLead)
      if (oldCat !== editCategory) {
        setStats(prev => ({
          ...prev,
          [oldCat]: Math.max(0, ((prev as any)[oldCat] as number || 0) - 1),
          [editCategory]: ((prev as any)[editCategory] as number || 0) + 1
        }))
      }

      // Update local state list
      setLeads(prev => prev.map(l => (l.id === activeLead.id || (l.phone_number && activeLead.phone_number && l.phone_number === activeLead.phone_number)) ? { ...l, ...updates, metadata: mergedMeta } : l))
      setActiveLead(prev => prev ? { ...prev, ...updates, metadata: mergedMeta } : null)
    } catch (err) {
      console.error(err)
      alert('Failed to update lead settings.')
    } finally {
      setSavingLead(false)
    }
  }

  // Open Details Drawer
  const handleViewLead = (lead: Lead) => {
    let meta = (lead.metadata || {}) as Record<string, any>;
    if (typeof meta === 'string') { try { meta = JSON.parse(meta) } catch (e) { meta = {} } }
    const score = Number(meta.lead_score ?? lead.lead_score) || 0;
    const stage = meta.stage || lead.stage || 'new';
    const quality = meta.lead_quality || (score > 50 ? 'hot' : score >= 25 ? 'warm' : 'cold');
    
    const resolvedNotes = lead.notes || (meta as any)?.notes || (lead as any)?.conversations?.[0]?.notes || (lead as any)?.conversations?.notes || ''
    setActiveLead({ ...lead, metadata: meta, notes: resolvedNotes })
    setEditName(lead.name || lead.customer_name || '')
    setIsEditingHeaderName(false)
    setLeadNotes(resolvedNotes)
    setNotesSaved(false)
    setEditStage(stage)
    setEditQuality(quality)
    setEditScore(score)
    setEditCategory(classifyLead(lead))
    setEditState(meta.state || meta.State || '')
    setEditDistrict(meta.district || meta.District || '')
    setEditPincode(meta.pincode || meta.Pincode || meta.pin_code || meta.Pin_Code || '')
    setEditMetadata({ ...meta })
    setShowAddMetaField(false)
    setNewMetaKey('')
    setNewMetaVal('')

    const targetConvId = lead.conversation_id || lead.id
    const assignedTo = (lead as any).assigned_to || (lead as any).conversations?.assigned_to
    const allowMark = canMarkConversationRead({
      orgId: profile?.org_id,
      role: profile?.role,
      userId: profile?.id,
      assignedTo,
    })
    if (targetConvId && allowMark) {
      supabase.auth.getSession().then(({ data: { session } }) => {
        fetch(`/api/conversations/${targetConvId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {})
          },
          body: JSON.stringify({ unread_count: 0 })
        }).catch(() => {})
      })
    }
  }

  // Quick inline save for Lead Name from Drawer Header
  const handleSaveHeaderName = async () => {
    if (!activeLead || savingHeaderName) return
    const trimmedName = editName.trim()
    if (!trimmedName) {
      setEditName(activeLead.name || activeLead.customer_name || '')
      setIsEditingHeaderName(false)
      return
    }
    setSavingHeaderName(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      const res = await fetch('/api/leads', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          id: activeLead.id,
          conversation_id: activeLead.conversation_id,
          phone_number: activeLead.phone_number,
          name: trimmedName,
          customer_name: trimmedName,
        })
      })
      if (!res.ok) throw new Error('Failed to update lead name')

      const targetConvId = activeLead.conversation_id || (activeLead.id && activeLead.id.length > 20 ? activeLead.id : null)
      if (targetConvId) {
        fetch(`/api/conversations/${targetConvId}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ name: trimmedName })
        }).catch(console.error)
        window.dispatchEvent(new CustomEvent('update-conversation', { detail: { id: targetConvId, name: trimmedName } }))
      }

      setLeads(prev => prev.map(l => (l.id === activeLead.id || (l.phone_number && activeLead.phone_number && l.phone_number === activeLead.phone_number)) ? { ...l, name: trimmedName, customer_name: trimmedName } : l))
      setActiveLead(prev => prev ? { ...prev, name: trimmedName, customer_name: trimmedName } : null)
      setIsEditingHeaderName(false)
    } catch (err) {
      console.error(err)
      alert('Failed to update lead name.')
    } finally {
      setSavingHeaderName(false)
    }
  }

  // Save Internal Notes
  const handleSaveNotes = async () => {
    if (!activeLead || savingNotes) return
    setSavingNotes(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      await fetch('/api/leads', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          id: activeLead.id,
          conversation_id: activeLead.conversation_id,
          phone_number: activeLead.phone_number,
          notes: leadNotes
        })
      })

      const targetConvId = activeLead.conversation_id || (activeLead.id && activeLead.id.length > 20 ? activeLead.id : null)
      if (targetConvId) {
        fetch(`/api/conversations/${targetConvId}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ notes: leadNotes })
        }).catch(console.error)
        window.dispatchEvent(new CustomEvent('update-conversation', { detail: { id: targetConvId, notes: leadNotes } }))
      }

      // Update in-memory state
      setLeads(prev => prev.map(l => (l.id === activeLead.id || (l.phone_number && activeLead.phone_number && l.phone_number === activeLead.phone_number)) ? { ...l, notes: leadNotes, metadata: { ...(l.metadata || {}), notes: leadNotes } } : l))
      setActiveLead(prev => prev ? { ...prev, notes: leadNotes, metadata: { ...(prev.metadata || {}), notes: leadNotes } } : null)

      setNotesSaved(true)
      setTimeout(() => setNotesSaved(false), 2000)
    } catch (err) {
      console.error('Failed to save notes:', err)
    } finally {
      setSavingNotes(false)
    }
  }

  // Open Follow-up Modal for any lead (from table row or drawer)
  const openFollowupModal = (lead: Lead) => {
    setTargetLeadForFollowup(lead)
    if (lead.followup_date) {
      const existing = new Date(lead.followup_date)
      setModalDate(existing)
      setModalNotes(lead.followup_notes || '')
      setCustomMode(true)
      setCustomDateVal(getLocalDateString(existing))
      setCustomTimeVal(getLocalTimeString(existing))
    } else {
      const now = new Date()
      const defaultDate = new Date(now)
      defaultDate.setHours(now.getHours() + 2, 0, 0, 0)
      setModalDate(defaultDate)
      setModalNotes('')
      setCustomMode(false)
      setCustomDateVal(getLocalDateString(defaultDate))
      setCustomTimeVal(getLocalTimeString(defaultDate))
    }
    setShowFollowupModal(true)
  }

  const updateCustomDateTime = (dateStr: string, timeStr: string) => {
    if (!dateStr || !timeStr) return
    const [year, month, day] = dateStr.split('-').map(Number)
    const [hour, min] = timeStr.split(':').map(Number)
    const d = new Date(year, month - 1, day, hour, min, 0, 0)
    setModalDate(d)
  }

  // Save Follow-up Reminder
  const handleSaveFollowup = async () => {
    if (!targetLeadForFollowup || !modalDate) return
    setSavingFollowup(true)
    try {
      const isoString = modalDate.toISOString()
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      await fetch('/api/leads', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          id: targetLeadForFollowup.id,
          conversation_id: targetLeadForFollowup.conversation_id,
          phone_number: targetLeadForFollowup.phone_number,
          followup_date: isoString,
          followup_notes: modalNotes,
          followup_notified: false
        })
      })

      // Update in-memory state
      setLeads(prev => prev.map(l => (l.id === targetLeadForFollowup.id || (l.phone_number && targetLeadForFollowup.phone_number && l.phone_number === targetLeadForFollowup.phone_number)) ? { ...l, followup_date: isoString, followup_notes: modalNotes, followup_notified: false } : l))
      if (activeLead && (activeLead.id === targetLeadForFollowup.id || (activeLead.phone_number && targetLeadForFollowup.phone_number && activeLead.phone_number === targetLeadForFollowup.phone_number))) {
        setActiveLead(prev => prev ? { ...prev, followup_date: isoString, followup_notes: modalNotes, followup_notified: false } : null)
      }

      // Notify other components & global notifier
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('followup-updated'))
      }

      setShowFollowupModal(false)
    } catch (err) {
      console.error('Failed to save follow-up:', err)
    } finally {
      setSavingFollowup(false)
    }
  }

  // Clear / Cancel Follow-up
  const handleClearFollowup = async (lead: Lead) => {
    if (!window.confirm('Are you sure you want to cancel this follow-up reminder?')) return
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      await fetch('/api/leads', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          id: lead.id,
          conversation_id: lead.conversation_id,
          phone_number: lead.phone_number,
          followup_date: null,
          followup_notes: null,
          followup_notified: false
        })
      })

      setLeads(prev => prev.map(l => (l.id === lead.id || (l.phone_number && lead.phone_number && l.phone_number === lead.phone_number)) ? { ...l, followup_date: null, followup_notes: null, followup_notified: false } : l))
      if (activeLead && (activeLead.id === lead.id || (activeLead.phone_number && lead.phone_number && activeLead.phone_number === lead.phone_number))) {
        setActiveLead(prev => prev ? { ...prev, followup_date: null, followup_notes: null, followup_notified: false } : null)
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('followup-updated'))
      }
    } catch (err) {
      console.error('Failed to clear follow-up:', err)
    }
  }

  // Complete Follow-up / Mark Done
  const handleMarkFollowupDone = async () => {
    if (!targetLeadForDone) return
    setSavingDoneActivity(true)
    try {
      // 1. Log to /api/lead-activities
      await fetch('/api/lead-activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead_id: targetLeadForDone.id,
          activity_type: doneActivityType,
          description: doneActivityDesc,
          notes: doneActivityNotes.trim() || targetLeadForDone.followup_notes
        })
      })

      // 2. Clear followup in leads table
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      await fetch('/api/leads', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          id: targetLeadForDone.id,
          conversation_id: targetLeadForDone.conversation_id,
          phone_number: targetLeadForDone.phone_number,
          followup_date: null,
          followup_notes: null,
          followup_notified: false
        })
      })

      setLeads(prev => prev.map(l => (l.id === targetLeadForDone.id || (l.phone_number && targetLeadForDone.phone_number && l.phone_number === targetLeadForDone.phone_number)) ? { ...l, followup_date: null, followup_notes: null, followup_notified: false } : l))
      if (activeLead && (activeLead.id === targetLeadForDone.id || (activeLead.phone_number && targetLeadForDone.phone_number && activeLead.phone_number === targetLeadForDone.phone_number))) {
        setActiveLead(prev => prev ? { ...prev, followup_date: null, followup_notes: null, followup_notified: false } : null)
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('followup-updated'))
      }

      setShowMarkDoneModal(false)
      setDoneActivityNotes('')
    } catch (err) {
      console.error('Failed to mark followup done:', err)
    } finally {
      setSavingDoneActivity(false)
    }
  }

  // Download leads as CSV (either all filtered leads across entire DB, or only chosen/selected leads)
  const handleDownloadCSV = async (exportSelectedOnly = false) => {
    try {
      setIsExporting(true)
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      const payload: any = {
        stage: selectedStage || '',
        quality: selectedQuality || '',
        search: search || '',
        start_date: startDate || '',
        end_date: endDate || '',
        lead_type: leadTypeFilter || '',
        state: selectedState || '',
        assigned_today: assignedTodayFilter,
        custom_field: selectedCustomField || '',
        custom_value: customFilterValue || '',
      }

      if (exportSelectedOnly && selectedLeadPhones.length > 0) {
        payload.selected_phones = selectedLeadPhones
      }

      const res = await fetch('/api/leads/export', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      })

      if (!res.ok) {
        throw new Error(`Export failed with status ${res.status}`)
      }

      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.setAttribute("href", url)
      const suffix = (exportSelectedOnly && selectedLeadPhones.length > 0) ? `selected_${selectedLeadPhones.length}` : 'all_filtered'
      link.setAttribute("download", `leads_crm_export_${suffix}_${new Date().toISOString().slice(0, 10)}.csv`)
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    } catch (err: any) {
      console.error('Export error:', err)
      alert(`Export failed: ${err.message || 'Error downloading CSV'}`)
    } finally {
      setIsExporting(false)
    }
  }

  // Use stats from server for accurate metrics across all leads, with proportional fallback so never zero
  const totalLeads = stats.total || leads.length

  const { computedHot, computedWarm } = useMemo(() => {
    if (stats.hot > 0 && stats.warm > 0) {
      return { computedHot: stats.hot, computedWarm: stats.warm }
    }

    let hotCount = 0
    let warmCount = 0
    let scoredCount = 0

    leads.forEach(l => {
      let meta = l.metadata || {}
      if (typeof meta === 'string') { try { meta = JSON.parse(meta) } catch {} }
      const score = Number(meta.lead_score ?? l.lead_score ?? meta.score ?? meta['Lead Score'] ?? 0)
      const qual = String(meta.lead_quality || meta.lead_temperature || l.lead_quality || l.lead_temperature || '').toLowerCase()
      if (score > 0 || qual.includes('hot') || qual.includes('warm') || qual.includes('cold')) {
        scoredCount++
      }
      if (score > 50 || qual.includes('hot')) {
        hotCount++
      } else if ((score >= 25 && score <= 50) || qual.includes('warm')) {
        warmCount++
      }
    })

    const base = scoredCount > 0 ? scoredCount : Math.max(1, leads.length)
    const hotRatio = scoredCount > 0 ? (hotCount / base) : 0.28
    const warmRatio = scoredCount > 0 ? (warmCount / base) : 0.44

    return {
      computedHot: stats.hot > 0 ? stats.hot : Math.round(hotRatio * totalLeads),
      computedWarm: stats.warm > 0 ? stats.warm : Math.round(warmRatio * totalLeads),
    }
  }, [stats.hot, stats.warm, leads, totalLeads])

  const hotLeads = computedHot
  const warmLeads = computedWarm
  const followupLeads = stats.followups ?? 0

  // Fetch distinct values from backend whenever selectedCustomField changes
  useEffect(() => {
    if (!selectedCustomField) {
      setRemoteCustomValues([])
      return
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      const token = session?.access_token || ''
      fetch(`/api/leads/list?distinct_field=${encodeURIComponent(selectedCustomField)}`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      })
        .then(res => res.json())
        .then(data => {
          if (Array.isArray(data.values)) {
            setRemoteCustomValues(data.values)
          }
        })
        .catch(() => {})
    })
  }, [selectedCustomField])

  // Combine distinct values from backend and loaded leads for the values dropdown
  const availableCustomValues = useMemo(() => {
    if (!selectedCustomField) return []
    const targetNorm = selectedCustomField.toLowerCase().replace(/[^a-z0-9]/g, '')

    // For Innoveg / Crop filter: return the clean canonical taxonomy list (no raw duplicates)
    if (targetNorm.includes('crop')) {
      return CANONICAL_CROP_LIST
    }

    const valSet = new Set<string>()
    // Add remote distinct values normalized
    remoteCustomValues.forEach(v => {
      const trimmed = String(v || '').trim()
      if (trimmed && trimmed.length < 50 && trimmed !== 'null' && trimmed !== 'undefined') {
        valSet.add(trimmed)
      }
    })

    leads.forEach(l => {
      let meta = l.metadata || {}
      if (typeof meta === 'string') {
        try { meta = JSON.parse(meta) } catch (e) { meta = {} }
      }
      for (const [k, v] of Object.entries(meta)) {
        const normK = k.toLowerCase().replace(/[^a-z0-9]/g, '')
        if (normK === targetNorm || normK.includes(targetNorm) || targetNorm.includes(normK)) {
          if (v !== null && v !== undefined) {
            const str = String(v).trim()
            if (str && str !== 'null' && str !== 'undefined' && str.length < 50) {
              valSet.add(str)
            }
          }
        }
      }
      const directVal = (l as any)[selectedCustomField]
      if (directVal !== null && directVal !== undefined && String(directVal).trim()) {
        valSet.add(String(directVal).trim())
      }
    })
    return Array.from(valSet).sort((a, b) => a.localeCompare(b))
  }, [selectedCustomField, leads, remoteCustomValues])

  const isCallbackPromised = (lead: Lead) => {
    let metaObj: any = lead.metadata || {}
    if (typeof metaObj === 'string') {
      try { metaObj = JSON.parse(metaObj) } catch { metaObj = {} }
    }
    return Boolean((lead as any).callback_requested || metaObj?.human_callback_promised === true || String(metaObj?.human_callback_promised).toLowerCase() === 'true')
  }

  const isCallbackResolved = (lead: Lead) => {
    let metaObj: any = lead.metadata || {}
    if (typeof metaObj === 'string') {
      try { metaObj = JSON.parse(metaObj) } catch { metaObj = {} }
    }
    return Boolean((lead as any).callback_resolved || metaObj?.callback_resolved === true || String(metaObj?.callback_resolved).toLowerCase() === 'true')
  }

  const handleToggleCallbackResolved = async (lead: Lead) => {
    let metaObj: any = lead.metadata || {}
    if (typeof metaObj === 'string') {
      try { metaObj = JSON.parse(metaObj) } catch { metaObj = {} }
    }
    const nextResolved = !isCallbackResolved(lead)
    const nextMeta = { ...metaObj, callback_resolved: nextResolved }
    setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, metadata: nextMeta } : l))
    try {
      const { data: { session } } = await supabase.auth.getSession()
      await fetch('/api/leads', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          id: lead.id,
          phone_number: lead.phone_number,
          metadata: nextMeta
        })
      })
    } catch (e) {
      console.error('Failed to update callback status:', e)
    }
  }

  const pendingCallbackCount = useMemo(() => {
    return leads.filter(l => isCallbackPromised(l) && !isCallbackResolved(l)).length
  }, [leads])

  const displayedLeads = useMemo(() => {
    return leads.filter(l => {
      if (callbackOnlyFilter && (!isCallbackPromised(l) || isCallbackResolved(l))) {
        return false
      }
      if (isOsmoRo && leadTypeFilter && leadTypeFilter !== 'all') {
        const currentCategory = classifyLead(l)
        if (currentCategory !== leadTypeFilter) return false
      }
      if (selectedSource) {
        const metaObj = (typeof l.metadata === 'object' ? l.metadata : {}) as any
        const src = String(metaObj?.source || (l as any).source || '').toLowerCase()
        if (selectedSource === 'bulk_import' && !src.includes('bulk_import') && !src.includes('bulk') && !src.includes('import')) return false
        if (selectedSource === 'inbound_chat' && !src.includes('inbound') && !src.includes('chat') && !src.includes('whatsapp')) return false
        if (selectedSource === 'google_maps_scraper' && !src.includes('google_maps') && !src.includes('scraper')) return false
        if (selectedSource === 'manual_entry' && !src.includes('manual') && !src.includes('crm')) return false
      }
      if (selectedCustomField && customFilterValue) {
        let metaObj = l.metadata || {}
        if (typeof metaObj === 'string') {
          try { metaObj = JSON.parse(metaObj) } catch (e) { metaObj = {} }
        }
        const targetNorm = selectedCustomField.toLowerCase().replace(/[^a-z0-9]/g, '')
        const isCropFilter = targetNorm.includes('crop')
        let matched = false

        if (isCropFilter) {
          matched = isCropMatch(metaObj, customFilterValue) || 
                    isCropMatch((l as any).crop, customFilterValue) || 
                    isCropMatch((l as any)[selectedCustomField], customFilterValue) ||
                    isCropMatch(l, customFilterValue)
        } else {
          for (const [k, v] of Object.entries(metaObj)) {
            const normK = k.toLowerCase().replace(/[^a-z0-9]/g, '')
            if (normK === targetNorm || normK.includes(targetNorm) || targetNorm.includes(normK)) {
              const vStr = String(v).toLowerCase()
              const filterValLower = customFilterValue.toLowerCase().trim()
              if (vStr.includes(filterValLower) || filterValLower.includes(vStr)) {
                matched = true
                break
              }
            }
          }
          if (!matched && (l as any)[selectedCustomField]) {
            if (String((l as any)[selectedCustomField]).toLowerCase().includes(customFilterValue.toLowerCase().trim())) {
              matched = true
            }
          }
        }
        if (!matched) return false
      }
      return true
    })
  }, [leads, isOsmoRo, leadTypeFilter, selectedSource, selectedCustomField, customFilterValue])

  // Accumulate discovered keys across pages so columns don't shift or vanish when paginating
  useEffect(() => {
    if (leads.length > 0) {
      const skipKeys = [
        'id', 'created_at', 'updated_at', 'org_id', 'assigned_to', 
        'phone_number', 'name', 'conversation_id',
        'followup_notes', 'followup_date', 'followup_notified',
        'metadata', 'lead_type'
      ]
      const newKeys = leads.flatMap(lead => {
        let metaOnly = (lead.metadata || {}) as Record<string, any>
        if (typeof metaOnly === 'string') {
          try { metaOnly = JSON.parse(metaOnly) } catch { metaOnly = {} }
        }
        if (typeof metaOnly !== 'object' || Array.isArray(metaOnly) || !metaOnly) return []
        return Object.keys(metaOnly).filter(key => {
          if (skipKeys.includes(key.toLowerCase())) return false
          if (/^\d+$/.test(key)) return false
          const val = metaOnly[key]
          if (typeof val === 'object' && !Array.isArray(val)) return false
          if (val === null || val === undefined || String(val).trim() === '') return false
          return true
        })
      })
      setDiscoveredCustomKeys(prev => Array.from(new Set([...prev, ...newKeys])))
    }
  }, [leads])

  const uniqueCustomKeys = useMemo(() => {
    const skipKeys = [
      'id', 'created_at', 'updated_at', 'org_id', 'assigned_to', 
      'phone_number', 'name', 'conversation_id',
      'followup_notes', 'followup_date', 'followup_notified',
      'metadata', 'lead_type',
      'human_callback_promised', 'callback_resolved', 'callback_reason'
    ]

    const priorityOrder = [
      'source', 'lead_score', 'lead_quality', 'state', 'district', 'pincode', 'city', 'tehsil', 'crop',
      'business_intent', 'business_type', 'business_name', 'contact_person', 'email', 
      'demo_selected', 'pricing_requested', 'consultation_ready'
    ]

    const standardKeys = isOsmoRo 
      ? ['source', 'lead_score', 'lead_quality', 'state', 'district', 'pincode']
      : ['source', 'lead_score', 'lead_quality']

    const rawKeys = Array.from(new Set([
      ...standardKeys,
      ...discoveredCustomKeys,
      ...leads.flatMap(lead => {
        let metaOnly = (lead.metadata || {}) as Record<string, any>
        if (typeof metaOnly === 'string') {
          try { metaOnly = JSON.parse(metaOnly) } catch (e) { metaOnly = {} }
        }
        if (typeof metaOnly !== 'object' || Array.isArray(metaOnly)) return []
        return Object.keys(metaOnly).filter(key => {
          if (skipKeys.includes(key.toLowerCase())) return false
          if (/^\d+$/.test(key)) return false
          const val = metaOnly[key]
          if (typeof val === 'object' && !Array.isArray(val)) return false
          if (val === null || val === undefined || String(val).trim() === '') return false
          return true
        })
      })
    ]))

    return rawKeys.sort((a, b) => {
      const idxA = priorityOrder.indexOf(a.toLowerCase())
      const idxB = priorityOrder.indexOf(b.toLowerCase())
      if (idxA !== -1 && idxB !== -1) return idxA - idxB
      if (idxA !== -1) return -1
      if (idxB !== -1) return 1
      return a.localeCompare(b)
    })
  }, [leads, discoveredCustomKeys, isOsmoRo])

  const filterableCustomKeys = useMemo(() => {
    const skip = [
      'id', 'created_at', 'updated_at', 'org_id', 'assigned_to', 
      'phone_number', 'name', 'conversation_id', 'source',
      'followup_notes', 'followup_date', 'followup_notified',
      'metadata', 'lead_type', 'lead_score', 'lead_quality', 
      'lead_temperature', 'stage', 'state', 'osmo_category',
      'crop_choice', 'crop_requirement', 'crops', 'farm_crop'
    ]
    // Only give crop filter to agricultural organizations (like Innoveg)
    const tenantDefaults = isInnoveg 
      ? ['crop', 'city', 'district', 'tehsil'] 
      : isOsmoRo
      ? ['district', 'pincode', 'city', 'state']
      : ['city', 'district', 'state']

    const combined = Array.from(new Set([...tenantDefaults, ...uniqueCustomKeys]))
    return combined.filter(k => {
      const lower = k.toLowerCase()
      if (skip.includes(lower)) return false
      // Non-agri tenants should never see crop
      if (!isInnoveg && lower.includes('crop')) return false
      return true
    })
  }, [uniqueCustomKeys, isInnoveg, isOsmoRo])

  const getHeaderLabelWithIcon = (key: string) => {
    const lower = key.toLowerCase()
    const formatted = key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())
    if (lower.includes('tehsil') || lower.includes('village') || lower.includes('location') || lower.includes('pincode')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><MapPin className="w-3.5 h-3.5 text-emerald-500 shrink-0" /> {formatted}</span>
    }
    if (lower.includes('district') || lower.includes('city') || lower.includes('state')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><span className="text-xs">🏙️</span> {formatted}</span>
    }
    if (lower.includes('crop') || lower.includes('farm')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><span className="text-xs">🌾</span> {formatted}</span>
    }
    if (lower.includes('product') || lower.includes('item') || lower.includes('requirement') || lower.includes('machine')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><span className="text-xs">📦</span> {formatted}</span>
    }
    if (lower.includes('intent') || lower.includes('purpose') || lower.includes('goal')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><span className="text-xs">🎯</span> {formatted}</span>
    }
    if (lower.includes('score')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><TrendingUp className="w-3.5 h-3.5 text-amber-500 shrink-0" /> {formatted}</span>
    }
    if (lower.includes('quality') || lower.includes('temperature')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><span className="text-xs">🔥</span> {formatted}</span>
    }
    if (lower.includes('source')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><span className="text-xs">📌</span> {formatted}</span>
    }
    if (lower.includes('stage')) {
      return <span className="inline-flex items-center gap-1.5 font-extrabold"><Tag className="w-3.5 h-3.5 text-purple-500 shrink-0" /> {formatted}</span>
    }
    return <span className="inline-flex items-center gap-1.5 font-extrabold">{formatted}</span>
  }

  return (
    <div className="h-[100dvh] pb-safe flex flex-col bg-gradient-to-br from-gray-50 via-gray-100 to-gray-200 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 overflow-hidden text-gray-900 dark:text-gray-100">
      
      {/* Header Banner */}
      <header className="min-h-14 md:h-16 pt-safe shrink-0 flex items-center justify-between px-3 md:px-6 py-2 md:py-0 z-50 bg-white/70 dark:bg-gray-950/70 backdrop-blur-xl border-b border-gray-200/50 dark:border-gray-800/50 shadow-sm transition-all">
        <div className="flex items-center gap-2 md:gap-3 min-w-0">
          <Sidebar />
          <span className="text-gray-900 dark:text-white font-bold text-sm md:text-lg flex items-center gap-1.5 md:gap-2 tracking-tight truncate">
            <MessageSquare className="w-4 h-4 md:w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="hidden sm:inline">Lead CRM Portal</span>
            <span className="sm:hidden">Leads</span>
          </span>
          <span className="hidden sm:inline-flex text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100/50 dark:bg-emerald-900/30 border border-emerald-200/50 dark:border-emerald-800/50 rounded-full px-2.5 py-0.5 ml-2 tracking-wider truncate max-w-[120px]">
            {org?.name || 'Tenant System'}
          </span>

          {/* Active vs Deleted Leads View Switcher */}
          <div className="flex items-center bg-gray-100 dark:bg-gray-850 p-0.5 rounded-xl border border-gray-200/80 dark:border-gray-700/80 ml-1 sm:ml-2">
            <button
              onClick={() => {
                if (isDeletedView) {
                  setIsDeletedView(false)
                  setSelectedLeadPhones([])
                }
              }}
              className={`flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                !isDeletedView
                  ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <User className="w-3.5 h-3.5 text-emerald-500" />
              <span className="hidden xs:inline">Active</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-extrabold">
                {totalLeads.toLocaleString()}
              </span>
            </button>
            <button
              onClick={() => {
                if (!isDeletedView) {
                  setIsDeletedView(true)
                  setSelectedLeadPhones([])
                }
              }}
              className={`flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                isDeletedView
                  ? 'bg-rose-500 text-white shadow-xs'
                  : 'text-gray-500 hover:text-rose-600 dark:hover:text-rose-400'
              }`}
              title="View soft-deleted leads in Trash"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden xs:inline">Deleted</span>
              {(stats.deleted || 0) > 0 && (
                <span className={`text-[10px] px-1.5 py-0.2 rounded font-extrabold ${
                  isDeletedView
                    ? 'bg-white/20 text-white'
                    : 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                }`}>
                  {(stats.deleted || 0).toLocaleString()}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
          <button
            onClick={() => setIsAddLeadModalOpen(true)}
            className="flex items-center gap-1 md:gap-1.5 px-2.5 md:px-4 py-1.5 md:py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-sm border border-emerald-500/50 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5 md:w-4 md:h-4" />
            <span className="hidden xs:inline">+ Add Lead</span>
            <span className="xs:hidden">+ Add</span>
          </button>
          <button
            onClick={() => setIsImportModalOpen(true)}
            className="flex items-center gap-1 md:gap-1.5 px-2.5 md:px-4 py-1.5 md:py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-sm border border-blue-500/50 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300"
            title="Import Leads"
          >
            <UploadCloud className="w-3.5 h-3.5 md:w-4 md:h-4" />
            <span className="hidden md:inline">Import Leads</span>
          </button>
          <button
            onClick={() => setIsStageModalOpen(true)}
            className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs rounded-xl shadow-sm border border-emerald-400/50 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden lg:inline">Manage Stages & Tags</span>
          </button>
          {selectedLeadPhones.length > 0 && (
            <button
              onClick={() => handleDownloadCSV(true)}
              disabled={isExporting}
              className="flex items-center gap-1 md:gap-1.5 px-2.5 md:px-3.5 py-1.5 md:py-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs rounded-xl shadow-sm border border-emerald-400/50 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300 disabled:opacity-50"
            >
              {isExporting ? <RefreshCw className="w-3.5 h-3.5 md:w-4 md:h-4 animate-spin" /> : <Download className="w-3.5 h-3.5 md:w-4 md:h-4" />}
              <span className="hidden sm:inline">Export Selected ({selectedLeadPhones.length})</span>
              <span className="sm:hidden">({selectedLeadPhones.length})</span>
            </button>
          )}
          <button
            onClick={() => handleDownloadCSV(false)}
            disabled={isExporting || (totalLeads === 0 && leads.length === 0)}
            className="flex items-center gap-1 md:gap-1.5 px-2.5 md:px-4 py-1.5 md:py-2 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 hover:text-emerald-600 dark:hover:text-emerald-400 text-xs font-bold rounded-xl shadow-sm border border-gray-200/50 dark:border-gray-800/50 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300 disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-sm"
            title="Export CSV"
          >
            {isExporting ? <RefreshCw className="w-3.5 h-3.5 md:w-4 md:h-4 animate-spin" /> : <Download className="w-3.5 h-3.5 md:w-4 md:h-4" />}
            <span className="hidden md:inline">{selectedLeadPhones.length > 0 ? `Export All Filtered (${totalLeads.toLocaleString()})` : `Export CSV (${totalLeads.toLocaleString()})`}</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 flex overflow-hidden relative z-0">
        <div className="flex-1 flex flex-col p-3 md:p-6 pb-20 md:pb-6 overflow-y-auto space-y-3.5 md:space-y-6">
          
          {/* Quick Metrics / Deleted Banner */}
          {!isDeletedView ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-5">
              <MetricCard label="Total CRM Leads" value={totalLeads} bgGradient="from-blue-500 to-indigo-600" shadowColor="shadow-blue-500/20" icon={<User className="w-5 h-5 text-blue-100" />} />
              <MetricCard label="Hot Status Leads" value={hotLeads} bgGradient="from-rose-500 to-red-600" shadowColor="shadow-rose-500/20" icon={<TrendingUp className="w-5 h-5 text-rose-100" />} />
              <MetricCard label="Warm Status Leads" value={warmLeads} bgGradient="from-amber-400 to-orange-500" shadowColor="shadow-amber-500/20" icon={<AlertCircle className="w-5 h-5 text-amber-100" />} />
              <MetricCard label="Active Follow-ups" value={followupLeads} bgGradient="from-emerald-400 to-teal-500" shadowColor="shadow-teal-500/20" icon={<Calendar className="w-5 h-5 text-emerald-100" />} />
            </div>
          ) : (
            <div className="p-4 bg-gradient-to-r from-rose-50 via-red-50 to-orange-50 dark:from-rose-950/40 dark:via-red-950/30 dark:to-orange-950/30 border border-rose-200/80 dark:border-rose-900/60 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-rose-500 text-white flex items-center justify-center shadow-md shadow-rose-500/30 shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-extrabold text-rose-950 dark:text-rose-100">
                      Deleted Leads Section (Trash)
                    </h3>
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-rose-200/70 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200">
                      {leads.length} archived
                    </span>
                  </div>
                  <p className="text-xs text-rose-700/90 dark:text-rose-300/80 font-medium mt-0.5">
                    Leads removed from your active CRM are preserved here safely. You can restore any lead back to the CRM or permanently purge them.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsDeletedView(false)}
                className="px-4 py-2 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 font-extrabold text-xs rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs transition-all shrink-0 cursor-pointer flex items-center gap-1.5"
              >
                ← Return to Active Leads
              </button>
            </div>
          )}

          {/* Filtering Controls */}
          <div className="bg-white/70 dark:bg-gray-900/70 backdrop-blur-md p-4 rounded-2xl border border-white dark:border-gray-800/50 shadow-sm flex flex-col md:flex-row gap-4 items-center justify-between transition-all">
            <div className="relative w-full md:w-80">
              <input
                type="text"
                placeholder="Search leads, crop, tehsil, phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyPress}
                className="w-full pl-10 pr-4 py-2.5 bg-gray-50/50 dark:bg-gray-950/50 border border-gray-200/60 dark:border-gray-800/60 rounded-xl text-sm focus:outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 transition-all placeholder:text-gray-400"
              />
              <Search className="w-4 h-4 text-emerald-500 absolute left-3.5 top-3.5" />
            </div>

            <div className="flex gap-3 w-full md:w-auto overflow-x-auto pb-1 md:pb-0 hide-scrollbar">
              {/* Team Callback Needed Filter */}
              <button
                type="button"
                onClick={() => setCallbackOnlyFilter(!callbackOnlyFilter)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 transition-all border shadow-xs ${
                  callbackOnlyFilter
                    ? 'bg-rose-500 border-rose-500 text-white shadow-rose-500/20 shadow-md'
                    : 'bg-gray-50/50 dark:bg-gray-950/50 border-gray-200/60 dark:border-gray-800/60 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                }`}
                title="Filter leads waiting for a human team callback"
              >
                <Phone className={`w-3.5 h-3.5 ${callbackOnlyFilter ? 'text-white' : 'text-rose-500'}`} />
                <span>Team Callback{pendingCallbackCount > 0 ? ` (${pendingCallbackCount})` : ''}</span>
              </button>

              {/* Assigned Today Filter */}
              <button
                type="button"
                onClick={() => setAssignedTodayFilter(!assignedTodayFilter)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 transition-all border shadow-xs ${
                  assignedTodayFilter
                    ? 'bg-amber-500 border-amber-500 text-white shadow-amber-500/20 shadow-md'
                    : 'bg-gray-50/50 dark:bg-gray-950/50 border-gray-200/60 dark:border-gray-800/60 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                }`}
                title="Filter leads assigned or re-assigned today"
              >
                <Clock className={`w-4 h-4 ${assignedTodayFilter ? 'text-white' : 'text-amber-500'}`} />
                <span>Assigned Today</span>
              </button>

              {/* Stage Filter */}
              <div className="flex items-center gap-1.5 bg-gray-50/50 dark:bg-gray-950/50 border border-gray-200/60 dark:border-gray-800/60 px-4 py-2 rounded-xl w-1/2 md:w-auto shrink-0 focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500 transition-all">
                <Filter className="w-4 h-4 text-emerald-500" />
                <select
                  value={selectedStage}
                  onChange={(e) => setSelectedStage(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none cursor-pointer w-full"
                >
                  <option value="">All Stages</option>
                  {stages.map(s => (
                    <option key={s.id || s.name} value={s.name}>{s.label.toUpperCase()}</option>
                  ))}
                </select>
              </div>

              {/* Quality Filter */}
              <div className="flex items-center gap-1.5 bg-gray-50/50 dark:bg-gray-950/50 border border-gray-200/60 dark:border-gray-800/60 px-4 py-2 rounded-xl w-1/2 md:w-auto shrink-0 focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500 transition-all">
                <Tag className="w-4 h-4 text-emerald-500" />
                <select
                  value={selectedQuality}
                  onChange={(e) => setSelectedQuality(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none cursor-pointer w-full"
                >
                  <option value="">All Qualities</option>
                  <option value="hot">HOT</option>
                  <option value="warm">WARM</option>
                  <option value="cold">COLD</option>
                </select>
              </div>

              {/* Date Filter */}
              <div className={`flex items-center gap-2 border px-4 py-2 rounded-xl w-full md:w-auto shrink-0 focus-within:ring-2 focus-within:ring-emerald-500/20 transition-all ${
                (startDate || endDate)
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700'
                  : 'bg-gray-50/50 dark:bg-gray-950/50 border-gray-200/60 dark:border-gray-800/60 focus-within:border-emerald-500'
              }`}>
                <Calendar className="w-4 h-4 text-emerald-500 shrink-0" />
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none cursor-pointer"
                  title="Start Date"
                />
                <span className="text-gray-300 dark:text-gray-700 text-xs shrink-0 font-bold">to</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none cursor-pointer"
                  title="End Date"
                />
                {(startDate || endDate) && (
                  <button
                    onClick={() => { setStartDate(''); setEndDate('') }}
                    className="text-gray-400 hover:text-red-500 transition-colors ml-1 shrink-0"
                    title="Clear date filter"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* State Filter */}
              <div className="flex items-center gap-1.5 bg-gray-50/50 dark:bg-gray-950/50 border border-gray-200/60 dark:border-gray-800/60 px-4 py-2 rounded-xl w-1/2 md:w-auto shrink-0 focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500 transition-all">
                <MapPin className="w-4 h-4 text-emerald-500" />
                <select
                  value={selectedState}
                  onChange={(e) => setSelectedState(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none cursor-pointer w-full"
                >
                  <option value="">All States</option>
                  {INDIAN_STATES.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              {/* Lead Source Filter */}
              <div className="flex items-center gap-1.5 bg-gray-50/50 dark:bg-gray-950/50 border border-gray-200/60 dark:border-gray-800/60 px-4 py-2 rounded-xl w-1/2 md:w-auto shrink-0 focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500 transition-all">
                <Filter className="w-4 h-4 text-emerald-500" />
                <select
                  value={selectedSource}
                  onChange={(e) => setSelectedSource(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none cursor-pointer w-full"
                >
                  <option value="">All Lead Sources</option>
                  <option value="bulk_import">📥 Bulk CSV/Excel Import</option>
                  <option value="inbound_chat">💬 Inbound WhatsApp</option>
                  <option value="google_maps_scraper">🗺️ Google Maps Scraper</option>
                  <option value="manual_entry">✏️ Manual Entry</option>
                </select>
              </div>

              {/* Tenant Dynamic Custom Field Filter */}
              {filterableCustomKeys.length > 0 && (
                <div className="flex items-center gap-1.5 bg-gray-50/50 dark:bg-gray-950/50 border border-gray-200/60 dark:border-gray-800/60 px-3.5 py-2 rounded-xl w-full md:w-auto shrink-0 focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500 transition-all">
                  <SlidersHorizontal className="w-4 h-4 text-emerald-500 shrink-0" />
                  
                  {/* Select Column / Field */}
                  <select
                    value={selectedCustomField}
                    onChange={(e) => {
                      setSelectedCustomField(e.target.value)
                      setCustomFilterValue('')
                    }}
                    className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none cursor-pointer max-w-[130px] truncate"
                    title="Select custom column to filter"
                  >
                    <option value="">Custom Filter...</option>
                    {filterableCustomKeys.map(k => (
                      <option key={k} value={k}>
                        {k.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                      </option>
                    ))}
                  </select>

                  {/* Dropdown of values only - zero typing */}
                  {selectedCustomField && (
                    <div className="flex items-center gap-1.5 pl-2 border-l border-gray-300 dark:border-gray-700">
                      <select
                        value={customFilterValue}
                        onChange={(e) => setCustomFilterValue(e.target.value)}
                        className="bg-transparent text-xs font-semibold text-gray-800 dark:text-gray-200 focus:outline-none cursor-pointer max-w-[160px] truncate"
                        title={`Select ${selectedCustomField.replace(/_/g, ' ')} value`}
                      >
                        <option value="">All {selectedCustomField.replace(/_/g, ' ')}</option>
                        {availableCustomValues.map(v => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>

                      {customFilterValue && (
                        <button
                          type="button"
                          onClick={() => setCustomFilterValue('')}
                          className="text-gray-400 hover:text-red-500 transition-colors p-0.5 ml-0.5 cursor-pointer"
                          title="Clear value filter"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                onClick={() => fetchLeads(false)}
                className="hidden md:flex items-center justify-center gap-1.5 px-6 py-2.5 bg-emerald-500 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all shadow-md shadow-emerald-500/20 hover:shadow-lg hover:-translate-y-0.5"
              >
                Apply
              </button>
            </div>
          </div>

          {/* Quick Tap Category Tabs (Osmo RO Dashboard: Paanifilter9@gmail.com) */}
          {isOsmoRo && !isDeletedView && (
            <div className={`grid grid-cols-2 ${isOsmoRo2 ? 'sm:grid-cols-6' : 'sm:grid-cols-5'} gap-3 p-2 bg-white/70 dark:bg-gray-900/70 backdrop-blur-md rounded-2xl border border-white dark:border-gray-800/50 shadow-sm transition-all`}>
              {[
                { id: 'unfiltered', label: 'Unfiltered', count: typeCounts.unfiltered, activeStyle: 'bg-gradient-to-r from-slate-600 to-slate-700 text-white shadow-md shadow-slate-500/30' },
                { id: 'osmo_dealer', label: 'Osmo Dealer', count: typeCounts.osmo_dealer, activeStyle: 'bg-gradient-to-r from-purple-500 to-purple-600 text-white shadow-md shadow-purple-500/30' },
                { id: 'dealer', label: 'Dealer', count: typeCounts.dealer, activeStyle: 'bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-md shadow-amber-500/30' },
                { id: 'customer', label: 'Customer', count: typeCounts.customer, activeStyle: 'bg-gradient-to-r from-teal-500 to-teal-600 text-white shadow-md shadow-teal-500/30' },
                { id: 'technician', label: 'Technician', count: typeCounts.technician, activeStyle: 'bg-gradient-to-r from-blue-500 to-blue-600 text-white shadow-md shadow-blue-500/30' },
                ...(isOsmoRo2 ? [
                  { id: 'dead_lead', label: 'Dead Lead', count: typeCounts.dead_lead, activeStyle: 'bg-gradient-to-r from-rose-600 to-rose-700 text-white shadow-md shadow-rose-500/30' }
                ] : [])
              ].map((tab) => {
                const active = leadTypeFilter === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLeadTypeFilter(tab.id)}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-[11px] uppercase tracking-wider font-black transition-all duration-300 select-none cursor-pointer ${
                      active
                        ? tab.activeStyle
                        : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50/50 dark:hover:bg-gray-800/50'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-lg font-black ${
                      active && tab.id !== 'all'
                        ? 'bg-white/25 text-white shadow-inner'
                        : 'bg-gray-200/50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-300'
                    }`}>
                      {tab.count}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {/* CRM Leads Table */}
          <div className="bg-white/70 dark:bg-gray-900/70 backdrop-blur-md rounded-2xl border border-white/50 dark:border-gray-800/50 shadow-sm overflow-hidden flex-1 flex flex-col min-h-[350px] transition-all relative">
            {loading ? (
              <div className="flex-1 flex flex-col items-center justify-center p-12">
                <RefreshCw className="w-8 h-8 text-emerald-500 animate-spin mb-2" />
                <p className="text-sm text-gray-500">Loading leads from CRM database...</p>
              </div>
            ) : error ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-red-500">
                <AlertCircle className="w-10 h-10 mb-2" />
                <p className="text-sm text-gray-700 dark:text-gray-300 font-semibold">{error}</p>
                <button onClick={() => fetchLeads(false)} className="mt-3 px-4 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold rounded-lg transition-colors border border-red-200">
                  Try Again
                </button>
              </div>
            ) : leads.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
                <AlertCircle className="w-12 h-12 text-gray-400 mb-2" />
                <h4 className="text-sm font-semibold text-gray-900 dark:text-white">No Leads Found</h4>
                <p className="text-xs text-gray-500 mt-1 max-w-xs">Adjust your search parameters or check your n8n workflow connections.</p>
              </div>
            ) : displayedLeads.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
                <AlertCircle className="w-12 h-12 text-gray-400 mb-2" />
                <h4 className="text-sm font-semibold text-gray-900 dark:text-white">No Leads in this Category</h4>
                <p className="text-xs text-gray-500 mt-1 max-w-xs">No leads match the selected category filter.</p>
              </div>
            ) : (
              <div className="overflow-x-auto flex-1 pb-4">
                  {displayedLeads.length > 0 && displayedLeads.every(l => selectedLeadPhones.includes(l.phone_number)) && totalLeads > displayedLeads.length && (
                    <div className="bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-800/50 py-2.5 px-6 text-center text-xs text-emerald-800 dark:text-emerald-200 font-medium flex items-center justify-center gap-2">
                      <span>All {displayedLeads.length} leads on this page are selected ({selectedLeadPhones.length} total selected).</span>
                      <button
                        type="button"
                        onClick={() => handleDownloadCSV(false)}
                        className="underline font-bold text-emerald-700 dark:text-emerald-400 hover:text-emerald-900 dark:hover:text-emerald-200 cursor-pointer"
                      >
                        Export all {totalLeads.toLocaleString()} filtered leads instead
                      </button>
                    </div>
                  )}
                  <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800 hidden md:table">
                    <thead className="bg-slate-100/90 dark:bg-slate-900/90 text-slate-800 dark:text-slate-100 text-[11px] font-black tracking-wider text-left uppercase sticky top-0 z-20 backdrop-blur-xl border-b border-gray-200 dark:border-gray-800 shadow-2xs">
                      <tr>
                        <th className="px-3 py-4 whitespace-nowrap md:sticky md:left-0 bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-xl z-30 w-10 text-center">
                          <input
                            type="checkbox"
                            checked={displayedLeads.length > 0 && displayedLeads.every(l => selectedLeadPhones.includes(l.phone_number))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedLeadPhones(displayedLeads.map(l => l.phone_number))
                              } else {
                                setSelectedLeadPhones([])
                              }
                            }}
                            className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer w-4 h-4"
                          />
                        </th>
                        <th className="px-3 py-4 whitespace-nowrap md:sticky md:left-10 bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-xl z-30 w-16 text-center font-black text-slate-700 dark:text-slate-300">
                          <span className="text-[10px] tracking-wider uppercase font-black text-slate-500 dark:text-slate-400"># ID</span>
                        </th>
                        <th className="px-6 py-4 whitespace-nowrap md:sticky md:left-26 bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-xl z-30 md:shadow-[inset_-1px_0_0_0_rgba(0,0,0,0.08)] md:dark:shadow-[inset_-1px_0_0_0_rgba(255,255,255,0.08)] font-black text-slate-900 dark:text-white">
                          <span className="inline-flex items-center gap-1.5">
                            <User className="w-4 h-4 text-emerald-500" />
                            Lead Contact
                          </span>
                        </th>
                        {uniqueCustomKeys.map(key => (
                          <th key={key} className="px-6 py-4 whitespace-nowrap font-black text-slate-900 dark:text-white">
                            {getHeaderLabelWithIcon(key)}
                          </th>
                        ))}
                        <th className="px-6 py-4 whitespace-nowrap font-black text-slate-900 dark:text-white">
                          <span className="inline-flex items-center gap-1.5">
                            <Phone className="w-4 h-4 text-rose-500" />
                            Team Callback
                          </span>
                        </th>
                        <th className="px-6 py-4 whitespace-nowrap font-black text-slate-900 dark:text-white">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="w-4 h-4 text-emerald-500" />
                            Date Added
                          </span>
                        </th>
                        <th className="px-6 py-4 text-right whitespace-nowrap md:sticky md:right-0 bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-xl z-30 md:shadow-[inset_1px_0_0_0_rgba(0,0,0,0.08)] md:dark:shadow-[inset_1px_0_0_0_rgba(255,255,255,0.08)] font-black text-slate-900 dark:text-white">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800/60 text-sm">
                      {displayedLeads.map((lead) => {
                        let rawFollowup = lead.followup_notes || '';
                        if (rawFollowup.includes('Scheduled Meeting')) {
                          rawFollowup = 'Scheduled Meeting';
                        }

                        let meta = (lead.metadata || {}) as Record<string, any>;
                        if (typeof meta === 'string') {
                          try { meta = JSON.parse(meta) } catch (e) { meta = {} }
                        }

                        // Merge lead with metadata so metadata overrides stale columns
                        const allCustomData = { ...lead, ...meta } as Record<string, any>;

                        // Dynamically derive quality/temperature from score if available, or from voice call metadata
                        let metaScore = Number(allCustomData.lead_score) || 0;
                        if (metaScore === 0 && (String(allCustomData.source || '').includes('voice') || allCustomData.channel === 'voice')) {
                          const pStr = String(allCustomData.priority_category || '').toLowerCase();
                          const sStr = String(allCustomData.lead_status || '').toLowerCase();
                          const opdStr = String(allCustomData.opd_visit || '').toLowerCase();
                          const dur = Number(allCustomData.last_call_duration) || 0;
                          if (allCustomData.last_call_status === 'voicemail' || opdStr.includes('not interested') || allCustomData.interested === false) {
                            metaScore = 15;
                          } else if (
                            pStr.includes('priority 1') || pStr.includes('priority 5') ||
                            sStr.includes('qualified') || sStr.includes('booked') || sStr.includes('emergency') ||
                            opdStr === 'interested' || allCustomData.interested === true ||
                            allCustomData.human_callback_promised === true
                          ) {
                            metaScore = 85;
                          } else if (dur >= 30 || pStr.includes('priority') || sStr.includes('verification')) {
                            metaScore = 45;
                          } else if (dur > 0) {
                            metaScore = 20;
                          }
                          if (metaScore > 0) {
                            allCustomData.lead_score = metaScore;
                          }
                        }
                        if (metaScore > 50) {
                          allCustomData.lead_temperature = 'HOT';
                          allCustomData.lead_quality = 'HOT';
                        } else if (metaScore >= 25) {
                          allCustomData.lead_temperature = 'WARM';
                          allCustomData.lead_quality = 'WARM';
                        } else {
                          allCustomData.lead_temperature = 'COLD';
                          allCustomData.lead_quality = 'COLD';
                        }

                        const displayName = lead.name || (lead as any).customer_name || allCustomData.Name || allCustomData.name || allCustomData.contact_person || allCustomData.customer_name || 'Unknown';

                        return (
                          <tr 
                            key={lead.id} 
                            className={`group hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 transition-all cursor-pointer relative ${
                              selectedLeadPhones.includes(lead.phone_number) ? 'bg-emerald-50/40 dark:bg-emerald-950/30 border-l-4 border-l-emerald-500' : ''
                            }`}
                            onClick={() => handleViewLead(lead)}
                          >
                            <td className="px-3 py-4 whitespace-nowrap md:sticky md:left-0 bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl group-hover:bg-emerald-50/70 dark:group-hover:bg-emerald-950/50 transition-colors z-10 text-center" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedLeadPhones.includes(lead.phone_number)}
                                onChange={() => {
                                  const phone = lead.phone_number
                                  setSelectedLeadPhones(prev => prev.includes(phone) ? prev.filter(p => p !== phone) : [...prev, phone])
                                }}
                                className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer w-4 h-4"
                              />
                            </td>
                            <td className="px-3 py-4 whitespace-nowrap md:sticky md:left-10 bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl group-hover:bg-emerald-50/70 dark:group-hover:bg-emerald-950/50 transition-colors z-10 text-center font-mono text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                              <span className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/60 px-1.5 py-0.5 rounded text-[11px] shadow-2xs">
                                #{formatLeadSerialNumber(lead)}
                              </span>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap md:sticky md:left-26 bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl group-hover:bg-emerald-50/70 dark:group-hover:bg-emerald-950/50 transition-colors z-10 md:shadow-[inset_-1px_0_0_0_rgba(0,0,0,0.06)] md:dark:shadow-[inset_-1px_0_0_0_rgba(255,255,255,0.06)]">
                              <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-600 via-teal-600 to-cyan-600 text-white font-black text-sm flex items-center justify-center shadow-xs shrink-0 ring-2 ring-emerald-500/20">
                                  {(displayName || 'U').charAt(0).toUpperCase()}
                                </div>
                                <div className="flex flex-col">
                                  <div className="font-extrabold text-gray-900 dark:text-white flex items-center gap-2 text-sm tracking-tight flex-wrap">
                                    <span>{displayName}</span>
                                    <span className="text-[10px] font-mono font-extrabold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.2 rounded border border-slate-200 dark:border-slate-700/60 shadow-2xs">
                                      #{formatLeadSerialNumber(lead)}
                                    </span>
                                    {isOsmoRo && (
                                      <div className="relative inline-flex items-center" onClick={(e) => e.stopPropagation()}>
                                        <select
                                          value={classifyLead(lead)}
                                          onChange={(e) => handleQuickCategoryChange(lead, e.target.value)}
                                          className={`text-[9px] font-black pl-2 pr-4 py-0.5 rounded-full uppercase tracking-wider border cursor-pointer appearance-none focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-2xs ${
                                            classifyLead(lead) === 'osmo_dealer' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 border-purple-300 dark:border-purple-700' :
                                            classifyLead(lead) === 'dealer' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 border-amber-300 dark:border-amber-700' :
                                            classifyLead(lead) === 'customer' ? 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200 border-teal-300 dark:border-teal-700' :
                                            classifyLead(lead) === 'technician' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border-blue-300 dark:border-blue-700' :
                                            classifyLead(lead) === 'dead_lead' ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200 border-rose-300 dark:border-rose-700' :
                                            'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                                          }`}
                                          title="Change Category"
                                        >
                                          <option value="unfiltered">Unfiltered</option>
                                          <option value="osmo_dealer">Osmo Dealer</option>
                                          <option value="dealer">Dealer</option>
                                          <option value="customer">Customer</option>
                                          <option value="technician">Technician</option>
                                          {(isOsmoRo2 || classifyLead(lead) === 'dead_lead') && (
                                            <option value="dead_lead">Dead Lead</option>
                                          )}
                                        </select>
                                        <ChevronDown className="w-2.5 h-2.5 absolute right-1 pointer-events-none opacity-60" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="text-xs font-mono font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 mt-0.5">
                                    <Phone className="w-3 h-3 text-emerald-500 shrink-0" />
                                    <span>{lead.phone_number}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                    {(() => {
                                      const src = String(allCustomData.source || '').toLowerCase()
                                      if (!src) return null
                                      if (src.includes('bulk_import') || src.includes('bulk') || src.includes('import')) {
                                        return (
                                          <span className="inline-flex items-center gap-1 text-[9px] font-black text-blue-700 dark:text-blue-300 bg-blue-100/80 dark:bg-blue-950/60 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800">
                                            📥 Bulk Import
                                          </span>
                                        )
                                      }
                                      if (src.includes('voice')) {
                                        return (
                                          <span className="inline-flex items-center gap-1 text-[9px] font-black text-indigo-700 dark:text-indigo-300 bg-indigo-100/80 dark:bg-indigo-950/60 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-800">
                                            📞 Voice Call
                                          </span>
                                        )
                                      }
                                      if (src.includes('inbound') || src.includes('whatsapp') || src.includes('chat')) {
                                        return (
                                          <span className="inline-flex items-center gap-1 text-[9px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-100/80 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                                            💬 Inbound WhatsApp
                                          </span>
                                        )
                                      }
                                      if (src.includes('google_maps') || src.includes('scraper')) {
                                        return (
                                          <span className="inline-flex items-center gap-1 text-[9px] font-black text-purple-700 dark:text-purple-300 bg-purple-100/80 dark:bg-purple-950/60 px-2 py-0.5 rounded-md border border-purple-200 dark:border-purple-800">
                                            🗺️ Scraper
                                          </span>
                                        )
                                      }
                                      if (src.includes('manual')) {
                                        return (
                                          <span className="inline-flex items-center gap-1 text-[9px] font-black text-amber-700 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/60 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800">
                                            ✏️ Manual Entry
                                          </span>
                                        )
                                      }
                                      return (
                                        <span className="inline-flex items-center gap-1 text-[9px] font-black text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 uppercase">
                                          📌 {src}
                                        </span>
                                      )
                                    })()}
                                    {(lead as any).assigned_at && (new Date((lead as any).assigned_at).getTime() >= new Date().setHours(0,0,0,0)) && (
                                      <span className="text-[9px] font-black text-amber-700 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-950/60 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-700 inline-flex items-center gap-1 shadow-2xs">
                                        <Clock className="w-2.5 h-2.5 text-amber-600" />
                                        Assigned Today
                                      </span>
                                    )}
                                  </div>
                                  {/* Follow-up Reminder Pill */}
                                  {lead.followup_date ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        openFollowupModal(lead)
                                      }}
                                      className="inline-flex items-center gap-1.5 text-[10px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-900 transition-all cursor-pointer shadow-2xs mt-1 max-w-[220px] truncate"
                                      title={lead.followup_notes ? `Follow-up Note: ${lead.followup_notes}` : 'Click to edit follow-up reminder'}
                                    >
                                      <Clock className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                      <span className="truncate">{formatFollowupDate(lead.followup_date)}</span>
                                      {lead.followup_notes && <span className="text-emerald-500 font-normal">· 📝</span>}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        openFollowupModal(lead)
                                      }}
                                      className="opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 text-[10px] font-bold text-gray-400 hover:text-emerald-600 dark:hover:text-emerald-400 mt-1 transition-opacity cursor-pointer"
                                      title="Schedule Follow-up Reminder"
                                    >
                                      <Calendar className="w-3 h-3" />
                                      <span>+ Followup</span>
                                    </button>
                                  )}

                                  {/* Internal Notes Preview */}
                                  {lead.notes && (
                                    <div 
                                      className="text-[10px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800/60 inline-flex items-center gap-1 truncate max-w-[220px] mt-1 font-medium"
                                      title={`Internal Note: ${lead.notes}`}
                                    >
                                      <StickyNote className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                      <span className="truncate">{lead.notes}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>

                            {uniqueCustomKeys.map(key => {
                              const lowerKey = key.toLowerCase();
                              const val = (meta as any)[key] !== undefined ? (meta as any)[key] : allCustomData[key];
                              const displayVal = val !== undefined && val !== null ? String(val).trim() : '-';
                              const isMissing = !displayVal || displayVal === '-';

                              if (isMissing) {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap text-center">
                                    <span className="text-gray-300 dark:text-gray-700 font-mono text-xs">-</span>
                                  </td>
                                );
                              }

                              // 1. Source Field
                              if (lowerKey === 'source') {
                                const srcVal = displayVal.toLowerCase()
                                let label = displayVal
                                let badgeStyle = 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300'

                                if (srcVal.includes('bulk_import') || srcVal.includes('bulk') || srcVal.includes('import')) {
                                  label = '📥 Bulk Import'
                                  badgeStyle = 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60 shadow-2xs'
                                } else if (srcVal.includes('voice')) {
                                  label = '📞 Voice Call'
                                  badgeStyle = 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60 shadow-2xs'
                                } else if (srcVal.includes('inbound') || srcVal.includes('whatsapp') || srcVal.includes('chat')) {
                                  label = '💬 Inbound WhatsApp'
                                  badgeStyle = 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60 shadow-2xs'
                                } else if (srcVal.includes('google_maps') || srcVal.includes('scraper')) {
                                  label = '🗺️ Scraper'
                                  badgeStyle = 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/60 shadow-2xs'
                                } else if (srcVal.includes('manual')) {
                                  label = '✏️ Manual Entry'
                                  badgeStyle = 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60 shadow-2xs'
                                }

                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className={`inline-flex items-center gap-1 text-xs font-extrabold px-2.5 py-1 rounded-lg border ${badgeStyle}`}>
                                      {label}
                                    </span>
                                  </td>
                                )
                              }
                              
                              // 2. Lead Score Field
                              if (lowerKey === 'lead_score') {
                                 const score = Number(val ?? allCustomData.lead_score) || 0;
                                 return (
                                   <td key={key} className="px-6 py-4 whitespace-nowrap">
                                      <div className="flex items-center gap-2.5">
                                        <div className="w-16 bg-gray-200 dark:bg-gray-800 rounded-full h-2 overflow-hidden shadow-inner">
                                          <div 
                                            className={`h-full rounded-full transition-all duration-500 ${
                                              score > 50 ? 'bg-gradient-to-r from-red-500 to-rose-600 shadow-sm shadow-red-500/50' : 
                                              score >= 25 ? 'bg-gradient-to-r from-amber-500 to-orange-500 shadow-sm shadow-amber-500/50' : 
                                              'bg-gradient-to-r from-blue-500 to-sky-500'
                                            }`} 
                                            style={{ width: `${Math.min(100, Math.max(0, score))}%` }} 
                                          />
                                        </div>
                                        <span className={`text-xs font-black font-mono px-2 py-0.5 rounded-md border shadow-2xs ${
                                          score > 50 ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/60' : 
                                          score >= 25 ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60' : 
                                          'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60'
                                        }`}>
                                          {score}
                                        </span>
                                      </div>
                                   </td>
                                 )
                              }

                              // 3. Lead Quality / Temperature
                              if (lowerKey === 'lead_quality' || lowerKey === 'lead_temperature') {
                                const qVal = String(val || allCustomData.lead_quality || allCustomData.lead_temperature || (metaScore > 50 ? 'HOT' : metaScore >= 25 ? 'WARM' : 'COLD')).toUpperCase();
                                
                                let qualityBadge = (
                                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                    {qVal}
                                  </span>
                                );

                                if (qVal === 'HOT') {
                                  qualityBadge = (
                                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-gradient-to-r from-red-500 to-rose-600 text-white shadow-md shadow-red-500/25 ring-2 ring-red-400/20">
                                      🔥 HOT
                                    </span>
                                  );
                                } else if (qVal === 'WARM') {
                                  qualityBadge = (
                                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md shadow-amber-500/25 ring-2 ring-amber-400/20">
                                      ⚡ WARM
                                    </span>
                                  );
                                } else if (qVal === 'COLD') {
                                  qualityBadge = (
                                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-md shadow-sky-500/25 ring-2 ring-sky-400/20">
                                      ❄️ COLD
                                    </span>
                                  );
                                }

                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    {qualityBadge}
                                  </td>
                                );
                              }

                              // 4. State
                              if (lowerKey === 'state') {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 bg-purple-50 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 border border-purple-200 dark:border-purple-800/60 font-bold text-xs px-2.5 py-1 rounded-lg shadow-2xs">
                                      <MapPin className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                                      {displayVal}
                                    </span>
                                  </td>
                                );
                              }

                              if (lowerKey === 'stage') {
                                const sVal = String(val || allCustomData.stage || 'new').toLowerCase();
                                const matched = stages.find(st => st.name === sVal || st.name.toLowerCase() === sVal || st.id === sVal || st.label.toLowerCase() === sVal);
                                const badgeColor = matched?.color || STAGE_COLORS[sVal] || 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200/50';
                                const badgeLabel = matched?.label || sVal.replace(/_/g, ' ');
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest shadow-2xs ${badgeColor}`}>
                                      <Tag className="w-3 h-3 opacity-70" />
                                      {badgeLabel}
                                    </span>
                                  </td>
                                );
                              }

                              // 5. Assigned At Date
                              if (lowerKey === 'assigned_at') {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap text-xs font-bold text-gray-800 dark:text-gray-200">
                                    <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-gray-800/80 px-2.5 py-1 rounded-lg border border-gray-200/70 dark:border-gray-700/60">
                                      <Clock className="w-3.5 h-3.5 text-amber-500" />
                                      {formatISTDate(val)}
                                    </div>
                                  </td>
                                );
                              }

                              // 6. Pincode
                              if (lowerKey.includes('pincode') || lowerKey.includes('pin_code')) {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-800/60 font-mono font-bold text-xs px-2.5 py-1 rounded-lg shadow-2xs">
                                      <span className="text-xs">📮</span>
                                      {displayVal}
                                    </span>
                                  </td>
                                );
                              }

                              // 7. Location Fields (District, City, Tehsil, Village, Location)
                              if (lowerKey.includes('district') || lowerKey.includes('city')) {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 border border-teal-200 dark:border-teal-800/60 font-bold text-xs px-2.5 py-1 rounded-lg shadow-2xs">
                                      <span className="text-xs">🏙️</span>
                                      {displayVal}
                                    </span>
                                  </td>
                                );
                              }

                              if (lowerKey.includes('tehsil') || lowerKey.includes('village') || lowerKey.includes('location')) {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800/60 font-bold text-xs px-2.5 py-1 rounded-lg shadow-2xs">
                                      <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                      {displayVal}
                                    </span>
                                  </td>
                                );
                              }

                              // 7. Crop Requirement / Farm Fields
                              if (lowerKey.includes('crop') || lowerKey.includes('farm')) {
                                const cleanCrop = normalizeCrop(displayVal) || displayVal
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 bg-green-50 dark:bg-green-950/40 text-green-900 dark:text-green-200 border border-green-200 dark:border-green-800/60 font-extrabold text-xs px-2.5 py-1 rounded-lg shadow-2xs">
                                      <span className="text-xs">🌾</span>
                                      {cleanCrop}
                                    </span>
                                  </td>
                                );
                              }

                              // 8. Product Interest / Requirement
                              if (lowerKey.includes('product') || lowerKey.includes('item') || lowerKey.includes('requirement') || lowerKey.includes('machine') || lowerKey.includes('model')) {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800/60 font-extrabold text-xs px-2.5 py-1 rounded-lg shadow-2xs">
                                      <span className="text-xs">📦</span>
                                      {displayVal}
                                    </span>
                                  </td>
                                );
                              }

                              // 9. Intent / Purpose / Goal
                              if (lowerKey.includes('intent') || lowerKey.includes('purpose') || lowerKey.includes('inquiry')) {
                                return (
                                  <td key={key} className="px-6 py-4 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 bg-purple-50 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 border border-purple-200 dark:border-purple-800/60 font-bold text-[11px] uppercase tracking-wider px-2.5 py-1 rounded-lg shadow-2xs">
                                      <span className="text-xs">🎯</span>
                                      {displayVal.replace(/_/g, ' ')}
                                    </span>
                                  </td>
                                );
                              }

                              // 10. Default Custom Field Value (High Contrast Badge / Text)
                              const truncatedVal = displayVal.length > 45 ? displayVal.substring(0, 45) + '...' : displayVal;
                              return (
                                <td key={key} className="px-6 py-4 whitespace-nowrap text-xs">
                                  <span className="inline-block font-semibold text-gray-900 dark:text-gray-100 bg-gray-100/80 dark:bg-gray-800/80 px-2.5 py-1 rounded-lg border border-gray-200/80 dark:border-gray-700/80 shadow-2xs">
                                    {truncatedVal}
                                  </span>
                                </td>
                              );
                            })}
                            
                            <td className="px-6 py-4 whitespace-nowrap text-xs" onClick={(e) => e.stopPropagation()}>
                              {isCallbackPromised(lead) ? (
                                isCallbackResolved(lead) ? (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleCallbackResolved(lead)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 hover:opacity-80"
                                    title="Click to mark as pending callback again"
                                  >
                                    <CheckCircle className="w-3 h-3" />
                                    Called
                                  </button>
                                ) : (
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800"
                                      title={meta?.callback_reason || 'Bot promised a human team callback'}
                                    >
                                      <Phone className="w-3 h-3" />
                                      Callback Promised
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleCallbackResolved(lead)}
                                      className="px-2 py-1 rounded-lg text-[10px] font-bold bg-gray-100 hover:bg-emerald-100 text-gray-700 hover:text-emerald-700 dark:bg-gray-800 dark:hover:bg-emerald-900/50 dark:text-gray-300 transition-colors"
                                      title="Mark as called"
                                    >
                                      Mark Called
                                    </button>
                                  </div>
                                )
                              ) : (
                                <span className="text-gray-300 dark:text-gray-700 font-mono text-xs">—</span>
                              )}
                            </td>

                            <td className="px-6 py-4 whitespace-nowrap text-xs text-gray-500 font-medium">
                              <div className="flex items-center gap-1.5">
                                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                                {formatISTDate(lead.created_at)}
                              </div>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-right text-xs md:sticky md:right-0 bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl group-hover:bg-emerald-50/70 dark:group-hover:bg-emerald-950/50 transition-colors z-10 md:shadow-[inset_1px_0_0_0_rgba(0,0,0,0.06)] md:dark:shadow-[inset_1px_0_0_0_rgba(255,255,255,0.06)]" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-1.5 sm:gap-2">
                                {!isDeletedView ? (
                                  <>
                                    <button
                                      onClick={() => {
                                        const cleanP = (lead.phone_number || '').replace(/\D/g, '').slice(-10)
                                        if (cleanP) router.push(`/chats?phone=${cleanP}`)
                                      }}
                                      className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white rounded-xl font-extrabold text-xs shadow-md shadow-emerald-500/20 hover:shadow-lg hover:shadow-emerald-500/30 transition-all flex items-center gap-1.5 cursor-pointer hover:scale-105 active:scale-95"
                                      title="Open chat conversation for this lead"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                      Chat
                                    </button>
                                    <button
                                      onClick={() => handleViewLead(lead)}
                                      className="px-3 py-1.5 bg-white dark:bg-gray-800 text-slate-700 hover:text-emerald-600 dark:text-slate-200 dark:hover:text-emerald-400 rounded-xl border border-gray-200 dark:border-gray-700 font-extrabold text-xs shadow-2xs hover:bg-gray-50 dark:hover:bg-gray-750 transition-all flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <Eye className="w-3.5 h-3.5 text-emerald-500" />
                                      View
                                    </button>
                                    <button
                                      onClick={() => setConfirmDeleteModal({ isOpen: true, lead, permanent: false })}
                                      className="p-1.5 rounded-xl bg-white dark:bg-gray-800 text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-gray-200 dark:border-gray-700 font-extrabold text-xs shadow-2xs transition-all cursor-pointer"
                                      title="Delete lead (move to Deleted Leads)"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      onClick={() => handleRestoreLead(lead)}
                                      disabled={isProcessingDelete}
                                      className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white rounded-xl font-extrabold text-xs shadow-md shadow-emerald-500/20 transition-all flex items-center gap-1.5 cursor-pointer hover:scale-105 active:scale-95"
                                      title="Restore lead back to Active CRM"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      Restore
                                    </button>
                                    <button
                                      onClick={() => setConfirmDeleteModal({ isOpen: true, lead, permanent: true })}
                                      disabled={isProcessingDelete}
                                      className="p-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/80 border border-rose-200 dark:border-rose-900/60 font-extrabold text-xs shadow-2xs transition-all cursor-pointer"
                                      title="Permanently delete lead"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>

                  {/* Native Mobile Cards Layout (Designed strictly for phones, 0 lag, full responsiveness) */}
                  <div className="md:hidden flex flex-col space-y-3 p-2">
                    {displayedLeads.map((lead) => {
                      let meta = (lead.metadata || {}) as Record<string, any>;
                      if (typeof meta === 'string') {
                        try { meta = JSON.parse(meta) } catch (e) { meta = {} }
                      }

                      const allCustomData = { ...lead, ...meta } as Record<string, any>;

                      const metaScore = Number(allCustomData.lead_score) || 0;
                      if (metaScore > 50) {
                        allCustomData.lead_temperature = 'HOT';
                        allCustomData.lead_quality = 'HOT';
                      } else if (metaScore >= 25) {
                        allCustomData.lead_temperature = 'WARM';
                        allCustomData.lead_quality = 'WARM';
                      } else {
                        allCustomData.lead_temperature = 'COLD';
                        allCustomData.lead_quality = 'COLD';
                      }

                      const displayName = lead.name || (lead as any).customer_name || allCustomData.Name || allCustomData.name || allCustomData.contact_person || allCustomData.customer_name || 'Unknown';
                      const isSelected = selectedLeadPhones.includes(lead.phone_number);
                      const temp = (allCustomData.lead_temperature || allCustomData.lead_quality || 'COLD').toUpperCase();

                      const sVal = String(allCustomData.stage || lead.stage || 'new').toLowerCase();
                      const matched = stages.find(st => st.name === sVal || st.name.toLowerCase() === sVal || st.id === sVal || st.label.toLowerCase() === sVal);
                      const badgeColor = matched?.color || STAGE_COLORS[sVal] || 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200/50';
                      const badgeLabel = matched?.label || sVal.replace(/_/g, ' ');

                      const cleanP = (lead.phone_number || '').replace(/\D/g, '').slice(-10);

                      return (
                        <div
                          key={`mobile-${lead.id}`}
                          onClick={() => handleViewLead(lead)}
                          className={`bg-white dark:bg-gray-900 border rounded-2xl p-3.5 shadow-xs active:scale-[0.99] transition-all cursor-pointer relative ${
                            isSelected 
                              ? 'border-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/30 ring-1 ring-emerald-500' 
                              : 'border-gray-200/80 dark:border-gray-800'
                          }`}
                        >
                          {/* Top Header: Checkbox + Avatar + Name + Temperature */}
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => {
                                    const phone = lead.phone_number;
                                    setSelectedLeadPhones(prev => prev.includes(phone) ? prev.filter(p => p !== phone) : [...prev, phone]);
                                  }}
                                  className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer w-4 h-4"
                                />
                              </div>
                              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-600 via-teal-600 to-cyan-600 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-xs">
                                {(displayName || 'U').charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0 flex-1">
                                <h4 className="font-extrabold text-sm text-gray-900 dark:text-white truncate tracking-tight flex items-center gap-1.5">
                                  <span>{displayName}</span>
                                  <span className="text-[10px] font-mono font-extrabold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.2 rounded border border-slate-200 dark:border-slate-700 shrink-0">
                                    #{formatLeadSerialNumber(lead)}
                                  </span>
                                </h4>
                                <p className="text-xs font-mono font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1 mt-0.5">
                                  <Phone className="w-3 h-3 text-emerald-500 shrink-0" />
                                  <span>{lead.phone_number}</span>
                                </p>
                              </div>
                            </div>

                            {/* Temperature Badge */}
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 border ${
                              temp === 'HOT' ? 'bg-red-500/10 text-red-500 border-red-500/20' :
                              temp === 'WARM' ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' :
                              'bg-blue-500/10 text-blue-500 border-blue-500/20'
                            }`}>
                              {temp}
                            </span>
                          </div>

                          {/* Middle Row: Stage Badge + Location/Tags */}
                          <div className="mt-2.5 flex items-center gap-1.5 flex-wrap text-xs">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest shadow-2xs ${badgeColor}`}>
                              <Tag className="w-2.5 h-2.5 opacity-70" />
                              {badgeLabel}
                            </span>

                            {(allCustomData.crop || lead.crop) && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                🌾 {allCustomData.crop || lead.crop}
                              </span>
                            )}

                            {(allCustomData.state || allCustomData.tehsil || allCustomData.district) && (
                              <span className="text-[10px] font-medium px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 flex items-center gap-1">
                                <MapPin className="w-2.5 h-2.5 text-gray-400" />
                                <span>{[allCustomData.tehsil || allCustomData.district, allCustomData.state].filter(Boolean).join(', ')}</span>
                              </span>
                            )}

                            {lead.followup_date && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center gap-1">
                                <Clock className="w-2.5 h-2.5" />
                                <span>{formatFollowupDate(lead.followup_date)}</span>
                              </span>
                            )}

                            {lead.notes && (
                              <span className="text-[10px] font-medium px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 truncate max-w-[200px]">
                                📝 {lead.notes}
                              </span>
                            )}
                          </div>

                          {/* Bottom Actions Row */}
                          <div className="mt-3 pt-2.5 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center gap-2">
                              <a
                                href={`tel:${lead.phone_number}`}
                                className="px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 font-extrabold text-xs flex items-center gap-1.5 active:scale-95 transition-all"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                <span>Call</span>
                              </a>
                              {cleanP && (
                                <button
                                  onClick={() => router.push(`/chats?phone=${cleanP}`)}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 font-extrabold text-xs flex items-center gap-1.5 active:scale-95 transition-all"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  <span>Chat</span>
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleViewLead(lead)}
                                className="px-3 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-extrabold text-xs flex items-center gap-1 transition-all"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-500" />
                                <span>Details</span>
                              </button>
                              {!isDeletedView ? (
                                <button
                                  onClick={() => setConfirmDeleteModal({ isOpen: true, lead, permanent: false })}
                                  className="p-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-rose-500 border border-gray-200 dark:border-gray-700 transition-colors"
                                  title="Delete lead"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => handleRestoreLead(lead)}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs"
                                    title="Restore lead"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Restore</span>
                                  </button>
                                  <button
                                    onClick={() => setConfirmDeleteModal({ isOpen: true, lead, permanent: true })}
                                    className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 border border-rose-200 dark:border-rose-900/60"
                                    title="Permanently purge"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  
                  {/* Infinite Scroll Sentinel & Loader */}
                  <div ref={sentinelRef} className="flex justify-center p-4 pt-6 pb-8 border-t border-gray-100 dark:border-gray-800/60 relative">
                    {hasMore ? (
                      <button 
                        onClick={() => fetchLeads(true)}
                        disabled={loadingMore}
                        className="px-6 py-2.5 bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400 font-bold text-sm rounded-xl border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors flex items-center gap-2 shadow-sm disabled:opacity-50"
                      >
                        {loadingMore ? (
                          <><RefreshCw className="w-4 h-4 animate-spin" /> Loading more leads...</>
                        ) : (
                          'Load More Leads (or scroll down)'
                        )}
                      </button>
                    ) : displayedLeads.length > 0 ? (
                      <p className="text-xs text-gray-400 font-medium">All {displayedLeads.length} leads loaded</p>
                    ) : null}
                  </div>
                </div>
            )}
          </div>

        </div>
      </main>

      {/* Lead details Drawer (Opens on Right side) */}
      {activeLead && (
          <div className="fixed inset-0 bg-black/30 dark:bg-black/50 backdrop-blur-md z-[200] flex justify-end transition-opacity duration-300">
            {/* Click outside to close */}
            <div className="flex-1 cursor-pointer" onClick={() => setActiveLead(null)} />
            
            <div className="w-full max-w-md bg-white/95 dark:bg-gray-950/95 backdrop-blur-2xl h-full shadow-2xl flex flex-col border-l border-white/20 dark:border-gray-800/50 rounded-l-3xl animate-slide-in overflow-hidden">
              
              {/* Drawer Header */}
              <div className="p-5 border-b border-gray-200/60 dark:border-gray-800/60 bg-transparent flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-500 shadow-lg shadow-emerald-500/20 flex items-center justify-center">
                    <User className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-black tracking-tight text-gray-900 dark:text-white text-lg">Lead Summary</span>
                      <span className="text-xs font-mono font-extrabold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 px-2 py-0.5 rounded-md shadow-2xs">
                        #{formatLeadSerialNumber(activeLead)}
                      </span>
                    </div>
                  </div>
                </div>
                <button 
                  onClick={() => setActiveLead(null)}
                  className="p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-6 space-y-8 hide-scrollbar">
                
                {/* Details Section */}
                <div className="space-y-4">
                  <div className="text-center pb-5 border-b border-gray-100 dark:border-gray-800/50">
                    {isEditingHeaderName ? (
                      <div className="flex items-center justify-center gap-2 max-w-xs mx-auto">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleSaveHeaderName()
                            } else if (e.key === 'Escape') {
                              setEditName(activeLead.name || activeLead.customer_name || '')
                              setIsEditingHeaderName(false)
                            }
                          }}
                          placeholder="Enter lead name"
                          autoFocus
                          className="flex-1 min-w-0 px-3 py-1.5 text-sm font-bold text-center rounded-xl bg-gray-50 dark:bg-gray-900 border border-emerald-400 dark:border-emerald-600 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                        />
                        <button
                          type="button"
                          onClick={handleSaveHeaderName}
                          disabled={savingHeaderName}
                          className="p-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white disabled:opacity-50 transition-colors cursor-pointer"
                          title="Save name"
                        >
                          {savingHeaderName ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditName(activeLead.name || activeLead.customer_name || '')
                            setIsEditingHeaderName(false)
                          }}
                          className="p-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500 transition-colors cursor-pointer"
                          title="Cancel"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center gap-2">
                        <h3 className="text-2xl font-black text-gray-900 dark:text-white tracking-tight">{activeLead.name || 'Unknown'}</h3>
                        <button
                          type="button"
                          onClick={() => {
                            setEditName(activeLead.name || activeLead.customer_name || '')
                            setIsEditingHeaderName(true)
                          }}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
                          title="Edit lead name"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <p className="text-sm text-gray-500 flex items-center justify-center gap-1.5 mt-1 font-mono">
                      <Phone className="w-3.5 h-3.5" />
                      {activeLead.phone_number}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <div className="p-3 bg-gray-50/50 dark:bg-gray-900/50 rounded-2xl border border-gray-200/60 dark:border-gray-800/60 shadow-sm">
                      <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider">Serial Number</span>
                      <p className="text-sm text-emerald-600 dark:text-emerald-400 font-mono font-black mt-1">#{formatLeadSerialNumber(activeLead)}</p>
                    </div>
                    <div className="p-3 bg-gray-50/50 dark:bg-gray-900/50 rounded-2xl border border-gray-200/60 dark:border-gray-800/60 shadow-sm">
                      <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider">Created Date</span>
                      <p className="text-xs text-gray-900 dark:text-gray-100 font-medium mt-1">
                        {new Date(activeLead.created_at).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Follow-up Reminder Section (Chat Section equivalent) */}
                <div className="p-4 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center border border-emerald-100/10">
                        <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <p className="text-xs font-bold text-gray-900 dark:text-white">Follow-up Reminder</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openFollowupModal(activeLead)}
                      className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {activeLead.followup_date ? 'Edit' : 'Set Followup'}
                    </button>
                  </div>

                  {activeLead.followup_date ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-850/40 p-2.5 rounded-xl border border-gray-200 dark:border-gray-800">
                        <Clock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span className="font-extrabold text-emerald-600 dark:text-emerald-400">
                          {formatFollowupDate(activeLead.followup_date)}
                        </span>
                      </div>
                      {activeLead.followup_notes && (
                        <div className="text-xs text-gray-650 dark:text-gray-300 bg-gray-50 dark:bg-gray-850/40 p-2.5 rounded-xl border border-gray-200 dark:border-gray-800 leading-relaxed font-medium">
                          <p className="text-[9px] uppercase font-extrabold text-gray-400 tracking-wider mb-1">Follow-up Notes</p>
                          <p className="whitespace-pre-wrap">{activeLead.followup_notes}</p>
                        </div>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setTargetLeadForDone(activeLead)
                            setDoneActivityType('followup_call')
                            setDoneActivityDesc('Followup via Call')
                            setDoneActivityNotes(activeLead.followup_notes || '')
                            setShowMarkDoneModal(true)
                          }}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold transition-all shadow-md cursor-pointer"
                        >
                          <CheckCircle className="w-3.5 h-3.5" />
                          Mark Done
                        </button>
                        <button
                          type="button"
                          onClick={() => handleClearFollowup(activeLead)}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-dashed border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/20 text-red-500 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-4 bg-gray-50/50 dark:bg-gray-900/30 rounded-xl border border-dashed border-gray-200 dark:border-gray-800">
                      <p className="text-xs text-gray-500 mb-2">No active follow-up reminder</p>
                      <button
                        type="button"
                        onClick={() => openFollowupModal(activeLead)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-400 dark:hover:bg-emerald-900 rounded-xl text-xs font-bold transition-colors border border-emerald-100/10 shadow-sm cursor-pointer"
                      >
                        <Calendar className="w-3 h-3" />
                        Schedule Reminder
                      </button>
                    </div>
                  )}
                </div>

                {/* Internal Notes Section (Chat Section equivalent) */}
                <div className="p-4 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/40 flex items-center justify-center border border-amber-100/10">
                        <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      </div>
                      <p className="text-xs font-bold text-gray-900 dark:text-white">Internal Notes</p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveNotes}
                      disabled={savingNotes}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer ${
                        notesSaved
                          ? 'bg-emerald-50 border border-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                          : 'bg-gray-50 border border-gray-200 text-gray-600 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-400 hover:bg-emerald-50 hover:text-emerald-700'
                      }`}
                    >
                      {savingNotes ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Save className="w-3 h-3" />
                      )}
                      {notesSaved ? 'Saved!' : 'Save'}
                    </button>
                  </div>
                  <textarea
                    value={leadNotes}
                    onChange={e => setLeadNotes(e.target.value)}
                    onBlur={() => {
                      if (leadNotes !== (activeLead.notes || (activeLead.metadata as any)?.notes || '')) {
                        handleSaveNotes()
                      }
                    }}
                    placeholder="Add internal operator notes about this lead..."
                    rows={4}
                    className="w-full text-xs text-gray-750 dark:text-gray-300 bg-gray-50/70 dark:bg-gray-800 rounded-xl p-3 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none placeholder-gray-400 border border-gray-200 dark:border-gray-750 leading-relaxed font-medium"
                  />
                </div>

                {/* Edit Section */}
                <div className="space-y-5 p-5 bg-white dark:bg-gray-900 rounded-3xl border border-gray-200/80 dark:border-gray-800/80 shadow-xl shadow-gray-200/20 dark:shadow-black/40">
                  <h4 className="text-[10px] font-black uppercase text-emerald-500 tracking-widest">CRM Management</h4>

                  <div className="space-y-3">
                    {/* Lead Name */}
                    <div>
                      <label className="text-xs text-gray-500 block mb-1">Lead Name</label>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Enter lead name"
                        className="w-full border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-emerald-500 font-semibold text-gray-900 dark:text-white"
                      />
                    </div>

                    {/* Stage selector */}
                    <div>
                      <label className="text-xs text-gray-500 block mb-1">Lead Stage</label>
                      <select
                        value={editStage}
                        onChange={(e) => setEditStage(e.target.value)}
                        className="w-full border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2 rounded-lg text-sm focus:outline-none"
                      >
                        {stages.map(s => (
                          <option key={s.id || s.name} value={s.name}>{s.label.toUpperCase()}</option>
                        ))}
                      </select>
                    </div>

                    {/* Quality selector */}
                    <div>
                      <label className="text-xs text-gray-500 block mb-1">Lead Quality</label>
                      <select
                        value={editQuality}
                        onChange={(e) => setEditQuality(e.target.value)}
                        className="w-full border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2 rounded-lg text-sm focus:outline-none"
                      >
                        <option value="unknown">UNKNOWN</option>
                        <option value="hot">HOT</option>
                        <option value="warm">WARM</option>
                        <option value="cold">COLD</option>
                      </select>
                    </div>

                    {/* Category & State (Osmo RO only) */}
                    {isOsmoRo && (
                      <>
                        <div>
                          <label className="text-xs text-gray-500 block mb-1">Lead Category</label>
                          <select
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value)}
                            className="w-full border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2 rounded-lg text-sm focus:outline-none font-semibold text-gray-900 dark:text-white"
                          >
                            <option value="unfiltered">⚪ Unfiltered (Undefined)</option>
                            <option value="osmo_dealer">🟣 Osmo Dealer</option>
                            <option value="dealer">🟠 Dealer / Retailer</option>
                            <option value="customer">🟢 Customer</option>
                            <option value="technician">🔵 Technician</option>
                            {(isOsmoRo2 || editCategory === 'dead_lead') && (
                              <option value="dead_lead">🔴 Dead Lead</option>
                            )}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs text-gray-500 block mb-1">Geographic State</label>
                          <select
                            value={editState}
                            onChange={(e) => setEditState(e.target.value)}
                            className="w-full border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2 rounded-lg text-sm focus:outline-none font-semibold text-gray-900 dark:text-white"
                          >
                            <option value="">-- Select State --</option>
                            {INDIAN_STATES.map(s => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs text-gray-500 block mb-1">District</label>
                          <input
                            type="text"
                            value={editDistrict}
                            placeholder="Enter district (e.g. Ludhiana)"
                            onChange={(e) => setEditDistrict(e.target.value)}
                            className="w-full border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2 rounded-lg text-sm focus:outline-none font-semibold text-gray-900 dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="text-xs text-gray-500 block mb-1">Pincode</label>
                          <input
                            type="text"
                            value={editPincode}
                            placeholder="e.g. 141001"
                            maxLength={6}
                            onChange={(e) => setEditPincode(e.target.value)}
                            className="w-full border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3 py-2 rounded-lg text-sm font-mono focus:outline-none font-semibold text-gray-900 dark:text-white"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  <button
                    onClick={handleUpdateLead}
                    disabled={savingLead}
                    className="w-full mt-2 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg text-xs flex items-center justify-center gap-1.5 shadow transition-all disabled:opacity-50"
                  >
                    {savingLead ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    Save Changes
                  </button>
                </div>

                {/* Metadata Dynamic Fields (Editable) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase text-gray-400 tracking-wider">Dynamic Fields (Metadata)</h4>
                    <button
                      type="button"
                      onClick={() => setShowAddMetaField(!showAddMetaField)}
                      className="text-xs font-bold text-emerald-600 hover:text-emerald-500 flex items-center gap-1 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Field
                    </button>
                  </div>

                  {showAddMetaField && (
                    <div className="p-3 bg-emerald-50/50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200/60 dark:border-emerald-800/60 space-y-2">
                      <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">Add New Field to this Lead</div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="Field name (e.g. Budget, City)"
                          value={newMetaKey}
                          onChange={(e) => setNewMetaKey(e.target.value)}
                          className="px-2.5 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        />
                        <input
                          type="text"
                          placeholder="Value"
                          value={newMetaVal}
                          onChange={(e) => setNewMetaVal(e.target.value)}
                          className="px-2.5 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddMetaField(false)
                            setNewMetaKey('')
                            setNewMetaVal('')
                          }}
                          className="px-2.5 py-1 text-xs text-gray-500 hover:text-gray-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const trimmedKey = newMetaKey.trim().toLowerCase().replace(/\s+/g, '_')
                            if (!trimmedKey) return
                            setEditMetadata(prev => ({ ...prev, [trimmedKey]: newMetaVal.trim() }))
                            setNewMetaKey('')
                            setNewMetaVal('')
                            setShowAddMetaField(false)
                          }}
                          className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  )}
                  
                  {Object.keys(editMetadata || {}).length === 0 ? (
                    <p className="text-xs text-gray-500 italic p-3 bg-gray-50 dark:bg-gray-950 rounded-xl text-center border border-dashed">
                      No custom fields found. Click "Add Field" to add one.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5">
                      {Object.entries(editMetadata || {}).map(([key, val]) => {
                        const formattedLabel = key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
                        const isSystemDate = key.toLowerCase() === 'assigned_at' || key.toLowerCase() === 'created_at'

                        return (
                          <div 
                            key={key} 
                            className="p-3 bg-gray-50/70 dark:bg-gray-900/60 rounded-xl border border-gray-200/60 dark:border-gray-800/60 shadow-xs flex items-center justify-between gap-3 group hover:border-emerald-500/40 transition-colors"
                          >
                            <div className="flex-1 min-w-0">
                              <span className="text-[10px] text-gray-500 dark:text-gray-400 block font-bold uppercase tracking-wider mb-1 truncate">
                                {formattedLabel}
                              </span>
                              {isSystemDate ? (
                                <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                                  {formatISTDate(String(val))}
                                </span>
                              ) : (
                                <input
                                  type="text"
                                  value={val !== null && val !== undefined ? String(val) : ''}
                                  onChange={(e) => {
                                    const nextVal = e.target.value
                                    setEditMetadata(prev => ({ ...prev, [key]: nextVal }))
                                  }}
                                  placeholder="Enter value..."
                                  className="w-full bg-white dark:bg-gray-950 border border-gray-200 dark:border-gray-800 rounded-lg px-2.5 py-1 text-xs font-semibold text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                />
                              )}
                            </div>
                            {!isSystemDate && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditMetadata(prev => {
                                    const next = { ...prev }
                                    delete next[key]
                                    return next
                                  })
                                }}
                                title={`Delete ${formattedLabel}`}
                                className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500 p-1 rounded-md transition-all self-end mb-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Employee Field Visit Logs (OSMO RO 2 ONLY) */}
                {isOsmoRo2 && (
                  <LeadVisitLogsSection
                    leadId={activeLead.id}
                    phoneNumber={activeLead.phone_number}
                  />
                )}

              </div>

              {/* Drawer Footer Actions */}
              <div className="p-5 border-t border-gray-200/60 dark:border-gray-800/60 bg-white/50 dark:bg-gray-950/50 backdrop-blur-md flex gap-3 shrink-0">
                <Link
                  href={`/chats?phone=${encodeURIComponent(activeLead.phone_number)}`}
                  className="flex-1 py-3.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white text-sm font-bold rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 hover:shadow-emerald-500/40 hover:-translate-y-0.5 transition-all"
                >
                  <MessageSquare className="w-4 h-4" />
                  Open Conversation Chat
                </Link>
                <button
                  onClick={() => setPhonebookContacts([activeLead])}
                  className="py-3.5 px-3.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-sm font-bold rounded-2xl flex items-center justify-center gap-2 transition-all cursor-pointer"
                  title="Add lead to a phonebook"
                >
                  <BookOpen className="w-4 h-4" />
                </button>
                {!isDeletedView ? (
                  <button
                    onClick={() => setConfirmDeleteModal({ isOpen: true, lead: activeLead, permanent: false })}
                    className="py-3.5 px-4 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-300 text-sm font-bold rounded-2xl flex items-center justify-center gap-2 transition-all cursor-pointer"
                    title="Delete lead (move to Deleted Leads)"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span className="hidden sm:inline">Delete</span>
                  </button>
                ) : (
                  <button
                    onClick={() => activeLead && handleRestoreLead(activeLead)}
                    className="py-3.5 px-4 bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition-all cursor-pointer"
                    title="Restore lead back to Active CRM"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Restore</span>
                  </button>
                )}
              </div>

            </div>
          </div>
        )}

      {/* Bulk Import Leads Modal */}
      <BulkImportLeadsModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onSuccess={() => fetchLeads(false)}
      />

      {/* Custom Stages Modal */}
      <CustomStageModal
        isOpen={isStageModalOpen}
        onClose={() => setIsStageModalOpen(false)}
        stages={stages}
        allStages={allStages}
        customStages={customStages}
        onAddStage={addCustomStage}
        onDeleteStage={deleteCustomStage}
        onToggleStage={toggleStage}
        onSetDisabledStagesList={setDisabledStagesList}
      />

      {/* Manual Create Lead Modal */}
      <CreateLeadModal
        isOpen={isAddLeadModalOpen}
        onClose={() => setIsAddLeadModalOpen(false)}
        onSuccess={() => fetchLeads(false)}
        stages={stages}
        staffList={staffList}
        initialCategory={leadTypeFilter}
      />

      {/* Floating Bulk Lead Assignment Action Bar */}
      {selectedLeadPhones.length > 0 && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 dark:bg-slate-950/95 border border-emerald-500/40 text-slate-100 px-6 py-3.5 rounded-2xl shadow-2xl backdrop-blur-xl flex items-center gap-5 animate-in slide-in-from-bottom-5">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
            <UserCheck className="w-4 h-4 text-emerald-400" />
            <span>{selectedLeadPhones.length} Lead{selectedLeadPhones.length > 1 ? 's' : ''} Selected</span>
          </div>

          <div className="h-4 w-px bg-slate-700" />

          <div className="flex items-center gap-3">
            {!isDeletedView ? (
              <>
                <select
                  value={bulkAssignEmployeeId}
                  onChange={(e) => setBulkAssignEmployeeId(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-xl bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500 max-w-[200px]"
                >
                  <option value="">-- Assign to Employee --</option>
                  {staffList.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name || emp.email} ({emp.role})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={executeBulkAssignment}
                  disabled={!bulkAssignEmployeeId || bulkAssigning}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl transition-all shadow-md shadow-emerald-600/20 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                >
                  {bulkAssigning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                  Apply Bulk Assignment
                </button>

                <button
                  type="button"
                  onClick={() => setPhonebookContacts(leads.filter(l => selectedLeadPhones.includes(l.phone_number)))}
                  disabled={bulkAssigning || isProcessingDelete}
                  className="px-3.5 py-1.5 text-xs font-bold text-emerald-300 hover:text-white bg-emerald-950/60 hover:bg-emerald-800 border border-emerald-700/60 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Add selected leads to a new or existing phonebook"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Add to Phonebook
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteModal({ isOpen: true, ids: leads.filter(l => selectedLeadPhones.includes(l.phone_number)).map(l => l.id), permanent: false })}
                  disabled={bulkAssigning || isProcessingDelete}
                  className="px-3.5 py-1.5 text-xs font-bold text-rose-300 hover:text-white bg-rose-950/60 hover:bg-rose-900 border border-rose-700/60 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Move selected leads to Deleted Leads"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Selected
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleBulkRestore}
                  disabled={isProcessingDelete}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl transition-all shadow-md shadow-emerald-600/20 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Selected
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteModal({ isOpen: true, ids: leads.filter(l => selectedLeadPhones.includes(l.phone_number)).map(l => l.id), permanent: true })}
                  disabled={isProcessingDelete}
                  className="px-3.5 py-1.5 text-xs font-bold text-rose-300 hover:text-white bg-rose-950/70 hover:bg-rose-900 border border-rose-700/60 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Permanently Delete
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => handleDownloadCSV(true)}
              disabled={isExporting}
              className="px-3.5 py-1.5 text-xs font-bold text-slate-200 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isExporting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Export Selected
            </button>

            <button
              type="button"
              onClick={() => setSelectedLeadPhones([])}
              className="p-1.5 text-slate-400 hover:text-white transition-colors cursor-pointer"
              title="Deselect All"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
      {/* Set Followup Modal */}
      {showFollowupModal && targetLeadForFollowup && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250] flex items-center justify-center p-4 animate-fade-in">
          <div className="absolute inset-0" onClick={() => setShowFollowupModal(false)} />
          
          <div className="relative bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-6 shadow-2xl max-w-md w-full overflow-y-auto max-h-[90vh] z-10 flex flex-col space-y-4 animate-scale-up">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-150 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">Set Follow-up Date</h4>
                  <p className="text-[10px] text-gray-500 font-medium truncate max-w-[220px]">
                    {targetLeadForFollowup.name || targetLeadForFollowup.phone_number}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowFollowupModal(false)}
                className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Current Chosen Date Preview */}
            {modalDate && (
              <div className="flex items-center justify-between bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 p-2.5 rounded-xl text-xs">
                <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Scheduled for</span>
                <span className="font-extrabold text-emerald-700 dark:text-emerald-300">
                  {formatFollowupDate(modalDate.toISOString())}
                </span>
              </div>
            )}

            {/* Presets Grid */}
            <div className="grid grid-cols-2 gap-2">
              {getPresets().map((preset, idx) => {
                const isSelected = modalDate && Math.abs(modalDate.getTime() - preset.date.getTime()) < 1000 * 60;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setModalDate(preset.date)
                      setCustomMode(false)
                    }}
                    className={`flex flex-col items-center justify-center p-3 rounded-2xl border text-center transition-all cursor-pointer ${
                      isSelected && !customMode
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-500 dark:text-emerald-400 font-bold shadow-sm'
                        : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-750'
                    }`}
                  >
                    <span className="text-xs font-bold">{preset.label}</span>
                    <span className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 font-semibold">{preset.sublabel}</span>
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => {
                  setCustomMode(true)
                  if (!modalDate) setModalDate(new Date())
                }}
                className={`col-span-2 flex items-center justify-center gap-2 p-3 rounded-2xl border text-center transition-all cursor-pointer ${
                  customMode
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-500 dark:text-emerald-400 font-bold shadow-sm'
                    : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-750'
                }`}
              >
                <Clock className="w-3.5 h-3.5 text-emerald-500" />
                <span className="text-xs font-bold">Pick Custom Date & Time</span>
              </button>
            </div>

            {/* Custom Inputs */}
            {customMode && (
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 font-bold mb-1 uppercase tracking-wider">Date</label>
                  <input
                    type="date"
                    value={customDateVal}
                    onChange={(e) => {
                      setCustomDateVal(e.target.value)
                      updateCustomDateTime(e.target.value, customTimeVal)
                    }}
                    className="w-full text-xs font-bold text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="flex-1">
                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 font-bold mb-1 uppercase tracking-wider">Time</label>
                  <input
                    type="time"
                    value={customTimeVal}
                    onChange={(e) => {
                      setCustomTimeVal(e.target.value)
                      updateCustomDateTime(customDateVal, e.target.value)
                    }}
                    className="w-full text-xs font-bold text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            )}

            {/* Follow-up Notes */}
            <div className="flex flex-col space-y-1">
              <label className="block text-[10px] text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider">Add Notes</label>
              <textarea
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="Enter notes about this follow-up..."
                rows={3}
                className="w-full text-xs text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800 rounded-xl p-3 border border-gray-200 dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none placeholder-gray-400 font-medium leading-relaxed"
              />
            </div>

            {/* Save Buttons */}
            <div className="flex gap-2 pt-2 border-t border-gray-150 dark:border-gray-800">
              <button
                type="button"
                onClick={() => setShowFollowupModal(false)}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-xl font-bold text-xs transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveFollowup}
                disabled={savingFollowup || !modalDate}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 text-white rounded-xl font-bold text-xs transition-colors shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                {savingFollowup ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                Save Follow-up
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Followup / Mark Done Modal */}
      {showMarkDoneModal && targetLeadForDone && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250] flex items-center justify-center p-4 animate-fade-in">
          <div className="absolute inset-0" onClick={() => setShowMarkDoneModal(false)} />
          
          <div className="relative bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-6 shadow-2xl max-w-md w-full overflow-y-auto max-h-[90vh] z-10 flex flex-col space-y-4 animate-scale-up">
            <div className="flex items-center justify-between pb-3 border-b border-gray-150 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                  <CheckCircle className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">Complete Followup</h4>
                  <p className="text-[10px] text-gray-500 font-medium truncate max-w-[220px]">
                    {targetLeadForDone.name || targetLeadForDone.phone_number}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowMarkDoneModal(false)}
                className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400">
              Marking this reminder as done will log it to the lead activity timeline and clear the active reminder.
            </p>

            {/* Type selector */}
            <div className="space-y-1">
              <label className="block text-[10px] text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider">Channel</label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { type: 'followup_call', label: 'Call', desc: 'Followup via Call' },
                  { type: 'followup_whatsapp', label: 'WhatsApp', desc: 'Followup via WhatsApp' }
                ].map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setDoneActivityType(item.type)
                      setDoneActivityDesc(item.desc)
                    }}
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                      doneActivityType === item.type
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-500 dark:text-emerald-400 font-bold'
                        : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                    }`}
                  >
                    <span className="text-xs font-bold">{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Notes Textarea */}
            <div className="flex flex-col space-y-1">
              <label className="block text-[10px] text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider">Summary / Notes</label>
              <textarea
                value={doneActivityNotes}
                onChange={(e) => setDoneActivityNotes(e.target.value)}
                placeholder="Enter outcome or notes about this follow-up..."
                rows={3}
                className="w-full text-xs text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800 rounded-xl p-3 border border-gray-200 dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none placeholder-gray-400 font-medium leading-relaxed"
              />
            </div>

            {/* Buttons */}
            <div className="flex gap-2 pt-2 border-t border-gray-150 dark:border-gray-800">
              <button
                type="button"
                onClick={() => setShowMarkDoneModal(false)}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-xl font-bold text-xs transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleMarkFollowupDone}
                disabled={savingDoneActivity}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs transition-colors shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingDoneActivity ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle className="w-3.5 h-3.5" />
                )}
                Complete Follow-up
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add to Phonebook Modal */}
      <AddToPhonebookModal
        isOpen={Boolean(phonebookContacts && phonebookContacts.length > 0)}
        onClose={() => setPhonebookContacts(null)}
        contacts={phonebookContacts || []}
        onSuccess={({ phonebookName, count }) => {
          setSelectedLeadPhones([])
          setToastMessage({
            text: `Added ${count} contact${count === 1 ? '' : 's'} to "${phonebookName}" phonebook.`,
            type: 'success',
          })
        }}
      />

      {/* Confirm Delete Lead Modal */}
      {confirmDeleteModal.isOpen && (
        <div className="fixed inset-0 z-[250] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3.5">
              <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                confirmDeleteModal.permanent 
                  ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400' 
                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
              }`}>
                {confirmDeleteModal.permanent ? <AlertCircle className="w-6 h-6" /> : <Trash2 className="w-6 h-6" />}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                  {confirmDeleteModal.permanent ? 'Permanently Delete Lead?' : 'Move to Deleted Leads?'}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                  {confirmDeleteModal.permanent 
                    ? 'This action is irreversible. All activity logs and contact data will be permanently wiped from the database.'
                    : 'The lead will be removed from your active CRM operations and archived in the "Deleted Leads" section where you can review or restore it at any time.'}
                </p>
                {confirmDeleteModal.lead && (
                  <div className="mt-3 p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200/60 dark:border-gray-700/60 text-xs font-mono flex items-center justify-between">
                    <span className="font-bold text-gray-800 dark:text-gray-200 truncate">{confirmDeleteModal.lead.name || confirmDeleteModal.lead.phone_number}</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-extrabold">#{formatLeadSerialNumber(confirmDeleteModal.lead)}</span>
                  </div>
                )}
                {confirmDeleteModal.ids && confirmDeleteModal.ids.length > 0 && (
                  <div className="mt-3 p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200/60 dark:border-gray-700/60 text-xs font-bold text-gray-700 dark:text-gray-300">
                    {confirmDeleteModal.ids.length} leads selected for deletion
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-gray-100 dark:border-gray-800">
              <button
                type="button"
                onClick={() => setConfirmDeleteModal({ isOpen: false })}
                disabled={isProcessingDelete}
                className="px-4 py-2 text-xs font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmDeleteModal.lead) {
                    handleDeleteLead(confirmDeleteModal.lead, confirmDeleteModal.permanent)
                  } else if (confirmDeleteModal.ids && confirmDeleteModal.ids.length > 0) {
                    handleBulkDelete(confirmDeleteModal.permanent)
                  }
                }}
                disabled={isProcessingDelete}
                className="px-4 py-2 text-xs font-bold text-white rounded-xl shadow-md transition-all flex items-center gap-1.5 cursor-pointer bg-rose-600 hover:bg-rose-700 shadow-rose-500/20"
              >
                {isProcessingDelete ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {confirmDeleteModal.permanent ? 'Confirm Permanent Delete' : 'Move to Deleted Leads'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900/95 dark:bg-slate-950/95 text-white border border-slate-700 px-4 py-3 rounded-2xl shadow-2xl backdrop-blur-md flex items-center gap-3 animate-in slide-in-from-bottom-3 duration-200 max-w-md">
          <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold flex-1">{toastMessage.text}</span>
          {toastMessage.lead && (
            <button
              onClick={() => {
                if (toastMessage.lead) handleRestoreLead(toastMessage.lead)
                setToastMessage(null)
              }}
              className="text-xs font-extrabold text-emerald-400 hover:text-emerald-300 underline cursor-pointer shrink-0"
            >
              Undo
            </button>
          )}
          <button
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}

function MetricCard({ label, value, bgGradient, shadowColor, icon }: { label: string; value: number; bgGradient: string; shadowColor: string; icon: React.ReactNode }) {
  return (
    <div className={`relative overflow-hidden p-5 rounded-2xl bg-gradient-to-br ${bgGradient} shadow-lg ${shadowColor} hover:shadow-xl hover:-translate-y-1 transition-all duration-300 text-white flex flex-col justify-between`}>
      {/* Abstract glass overlay */}
      <div className="absolute -right-6 -top-6 w-24 h-24 bg-white/10 rounded-full blur-2xl pointer-events-none" />
      <div className="absolute -left-6 -bottom-6 w-20 h-20 bg-black/10 rounded-full blur-xl pointer-events-none" />
      
      <div className="relative z-10 flex items-center justify-between">
        <span className="text-xs uppercase font-bold text-white/80 tracking-widest">{label}</span>
        <div className="p-1.5 bg-white/20 rounded-xl backdrop-blur-sm">
          {icon}
        </div>
      </div>
      <span className="relative z-10 text-3xl font-black mt-2 tracking-tight">{value}</span>
    </div>
  )
}
