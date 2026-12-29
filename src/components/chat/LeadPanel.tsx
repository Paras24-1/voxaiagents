'use client'

import React, { useState, useEffect } from 'react'
import Link from 'next/link'
import { createPortal } from 'react-dom'
import { Conversation, Lead, LeadActivity } from '@/types'
import { supabase } from '@/lib/supabaseClient'
import { motion, AnimatePresence } from 'framer-motion'

import { INDIAN_STATES } from '@/lib/constants'
import { formatLeadSerialNumber } from '@/lib/leadUtils'
import { RefreshCw, Phone, User, Target, MapPin, Wrench, Star, CheckCircle, MessageSquare, TrendingUp, StickyNote, Save, Calendar, Clock, Trash2, X, Plus, Check, Edit2, Ban, ChevronDown, Loader2, Tag, ArrowLeft, Hash, ExternalLink, BookOpen } from 'lucide-react'
import AddToPhonebookModal from '@/components/bulk/AddToPhonebookModal'
import LeadVisitLogsSection from '@/components/leads/LeadVisitLogsSection'

const getLocalDateString = (d: Date) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getLocalTimeString = (d: Date) => {
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
};

import { useOrg } from '@/contexts/OrgContext'

export default function LeadPanel({ conversation, lead, onLeadUpdate, onBack }: {
  conversation: Conversation | null
  lead: Lead | null
  onLeadUpdate: (updates: Partial<Lead>) => void
  onBack?: () => void
}) {
  const { profile, org } = useOrg()
  const [showPhonebookModal, setShowPhonebookModal] = useState(false)
  const [phonebookSavedMsg, setPhonebookSavedMsg] = useState<string | null>(null)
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

  const [leadState, setLeadState] = useState<string>('')
  const [savingState, setSavingState] = useState(false)
  const [leadDistrict, setLeadDistrict] = useState<string>('')
  const [savingDistrict, setSavingDistrict] = useState(false)
  const [leadPincode, setLeadPincode] = useState<string>('')
  const [savingPincode, setSavingPincode] = useState(false)
  const [savingCategoryStatus, setSavingCategoryStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle')
  const [categoryError, setCategoryError] = useState<string | null>(null)
  const [showCategoryToast, setShowCategoryToast] = useState(false)

  // Sync leadState, leadDistrict, and leadPincode from metadata when conversation/lead changes
  useEffect(() => {
    const meta = (lead || conversation)?.metadata
    let stateVal = ''
    let districtVal = ''
    let pincodeVal = ''
    if (typeof meta === 'string') {
      try {
        const parsed = JSON.parse(meta)
        stateVal = parsed.state || parsed.State || ''
        districtVal = parsed.district || parsed.District || ''
        pincodeVal = parsed.pincode || parsed.Pincode || parsed.pin_code || parsed.Pin_Code || ''
      } catch(e) {}
    } else if (meta && typeof meta === 'object') {
      stateVal = (meta as any).state || (meta as any).State || ''
      districtVal = (meta as any).district || (meta as any).District || ''
      pincodeVal = (meta as any).pincode || (meta as any).Pincode || (meta as any).pin_code || (meta as any).Pin_Code || ''
    }
    setLeadState(stateVal)
    setLeadDistrict(districtVal)
    setLeadPincode(pincodeVal)
  }, [conversation?.id, lead?.id, (conversation as any)?.metadata, lead?.metadata])

  const handleStateSave = async (newState: string) => {
    if (!conversation && !lead) return
    setSavingState(true)

    if (conversation) {
      if (conversation.metadata && typeof conversation.metadata === 'object') {
        conversation.metadata.state = newState
      } else {
        conversation.metadata = { state: newState }
      }
    }

    if (lead) {
      const currentMeta = typeof lead.metadata === 'string' ? JSON.parse(lead.metadata || '{}') : (lead.metadata || {})
      onLeadUpdate({
        metadata: {
          ...currentMeta,
          state: newState
        }
      })
    }

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const convId = conversation?.id || lead?.conversation_id
      const token = session?.access_token || ''
      const authHeader: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      await fetch(`/api/leads`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({
          id: lead?.id,
          conversation_id: convId,
          phone_number: lead?.phone_number || conversation?.phone_number,
          state: newState
        })
      })

    } catch (err) {
      console.error('Failed to change state:', err)
    } finally {
      setSavingState(false)
    }
  }

  const handleDistrictSave = async (newDistrict: string) => {
    if (!conversation && !lead) return
    setSavingDistrict(true)

    if (conversation) {
      if (conversation.metadata && typeof conversation.metadata === 'object') {
        conversation.metadata.district = newDistrict
      } else {
        conversation.metadata = { district: newDistrict }
      }
    }

    if (lead) {
      const currentMeta = typeof lead.metadata === 'string' ? JSON.parse(lead.metadata || '{}') : (lead.metadata || {})
      onLeadUpdate({
        metadata: {
          ...currentMeta,
          district: newDistrict
        }
      })
    }

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const convId = conversation?.id || lead?.conversation_id
      const token = session?.access_token || ''
      const authHeader: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      await fetch(`/api/leads`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({
          id: lead?.id,
          conversation_id: convId,
          phone_number: lead?.phone_number || conversation?.phone_number,
          district: newDistrict
        })
      })
    } catch (err) {
      console.error('Failed to change district:', err)
    } finally {
      setSavingDistrict(false)
    }
  }

  const handlePincodeSave = async (newPincode: string) => {
    if (!conversation && !lead) return
    setSavingPincode(true)

    if (conversation) {
      if (conversation.metadata && typeof conversation.metadata === 'object') {
        conversation.metadata.pincode = newPincode
      } else {
        conversation.metadata = { pincode: newPincode }
      }
    }

    if (lead) {
      const currentMeta = typeof lead.metadata === 'string' ? JSON.parse(lead.metadata || '{}') : (lead.metadata || {})
      onLeadUpdate({
        metadata: {
          ...currentMeta,
          pincode: newPincode
        }
      })
    }

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const convId = conversation?.id || lead?.conversation_id
      const token = session?.access_token || ''
      const authHeader: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      await fetch(`/api/leads`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({
          id: lead?.id,
          conversation_id: convId,
          phone_number: lead?.phone_number || conversation?.phone_number,
          pincode: newPincode
        })
      })
    } catch (err) {
      console.error('Failed to change pincode:', err)
    } finally {
      setSavingPincode(false)
    }
  }

  const [loading, setLoading] = useState(false)
  const [sheetData, setSheetData] = useState<any>(null)
  const [notes, setNotes] = useState('')
  const [savingNotes, setSavingNotes] = useState(false)
  const [notesSaved, setNotesSaved] = useState(false)
  const [isBlocked, setIsBlocked] = useState(conversation?.is_blocked || false)
  const [blockingLead, setBlockingLead] = useState(false)
  const [showFollowupModal, setShowFollowupModal] = useState(false)
  const [modalDate, setModalDate] = useState<Date | null>(null)
  const [modalNotes, setModalNotes] = useState('')
  const [customMode, setCustomMode] = useState(false)
  const [customDateVal, setCustomDateVal] = useState('')
  const [customTimeVal, setCustomTimeVal] = useState('')
  const [savingFollowup, setSavingFollowup] = useState(false)
  const [activities, setActivities] = useState<LeadActivity[]>([])
  const [loadingActivities, setLoadingActivities] = useState(false)
  const [showAddActivityModal, setShowAddActivityModal] = useState(false)
  const [showMarkDoneModal, setShowMarkDoneModal] = useState(false)
  const [activityType, setActivityType] = useState('followup_call')
  const [activityDesc, setActivityDesc] = useState('Followup via Call')
  const [activityNotes, setActivityNotes] = useState('')
  const [savingActivity, setSavingActivity] = useState(false)
  const [editingActivity, setEditingActivity] = useState<LeadActivity | null>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  const fetchActivities = async (leadId?: string, convId?: string) => {
    setLoadingActivities(true)
    try {
      const targetLeadId = leadId || lead?.id || ''
      const targetConvId = convId || conversation?.id || ''
      if (!targetLeadId && !targetConvId) return
      const res = await fetch(`/api/lead-activities?lead_id=${targetLeadId}&conversation_id=${targetConvId}`)
      if (res.ok) {
        const data = await res.json()
        setActivities(Array.isArray(data) ? data : [])
      }
    } catch (err) {
      console.error('Failed to load activities:', err)
    } finally {
      setLoadingActivities(false)
    }
  }

  useEffect(() => {
    if (lead?.id || conversation?.id) {
      fetchActivities(lead?.id, conversation?.id)
    } else {
      setActivities([])
    }
  }, [lead?.id, conversation?.id])

  useEffect(() => {
    setIsBlocked(conversation?.is_blocked || false)
  }, [conversation?.is_blocked])

  const handleAddManualActivity = async () => {
    if (!activityDesc.trim()) return
    setSavingActivity(true)
    try {
      const res = await fetch('/api/lead-activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead_id: lead?.id,
          conversation_id: conversation?.id,
          activity_type: activityType,
          description: activityDesc.trim(),
          notes: activityNotes.trim()
        })
      })
      if (res.ok) {
        await fetchActivities(lead?.id, conversation?.id)
        setShowAddActivityModal(false)
        setActivityNotes('')
      }
    } catch (err) {
      console.error('Failed to save activity:', err)
    } finally {
      setSavingActivity(false)
    }
  }

  const handleUpdateActivity = async () => {
    if (!editingActivity || !activityDesc.trim()) return
    setSavingActivity(true)
    try {
      const res = await fetch('/api/lead-activities', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingActivity.id,
          description: activityDesc.trim(),
          notes: activityNotes.trim()
        })
      })
      if (res.ok) {
        await fetchActivities(lead?.id, conversation?.id)
        setShowAddActivityModal(false)
        setEditingActivity(null)
        setActivityNotes('')
        setActivityDesc('')
      }
    } catch (err) {
      console.error('Failed to update activity:', err)
    } finally {
      setSavingActivity(false)
    }
  }

  const handleDeleteActivity = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this activity?')) return
    try {
      const res = await fetch(`/api/lead-activities?id=${id}`, {
        method: 'DELETE'
      })
      if (res.ok) {
        await fetchActivities(lead?.id, conversation?.id)
      }
    } catch (err) {
      console.error('Failed to delete activity:', err)
    }
  }

  const closeActivityModal = () => {
    setShowAddActivityModal(false)
    setEditingActivity(null)
    setActivityNotes('')
    setActivityDesc('')
  }

  const handleBlockLead = async () => {
    if (!conversation) return
    const newStatus = !isBlocked
    if (newStatus && !window.confirm('Are you sure you want to block this lead? They will no longer be able to message you.')) return
    
    setBlockingLead(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`/api/conversations/${conversation.id}/block`, {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {})
        },
        body: JSON.stringify({ is_blocked: newStatus })
      })
      if (res.ok) {
        setIsBlocked(newStatus)
      } else {
        const errData = await res.json().catch(() => ({}))
        alert(`Failed to update block status: ${errData.error || res.statusText}. Did you run the SQL migration to add is_blocked?`)
      }
    } catch (err) {
      console.error('Failed to block/unblock lead:', err)
      alert('Error blocking lead')
    } finally {
      setBlockingLead(false)
    }
  }

  const handleMarkFollowupDone = async () => {
    if (!conversation || !lead?.id) return
    setSavingActivity(true)
    try {
      await fetch('/api/lead-activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead_id: lead.id,
          activity_type: activityType,
          description: activityDesc.trim(),
          notes: activityNotes.trim() || lead.followup_notes
        })
      })

      const { data: { session } } = await supabase.auth.getSession()
      await fetch('/api/leads', {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {})
        },
        body: JSON.stringify({
          conversation_id: conversation.id,
          followup_date: null,
          followup_notes: null,
          followup_notified: false
        })
      })

      onLeadUpdate({
        followup_date: undefined,
        followup_notes: undefined,
        followup_notified: false
      })
      await fetchActivities(lead.id)
      setShowMarkDoneModal(false)
      setActivityNotes('')
    } catch (err) {
      console.error('Failed to complete follow-up:', err)
    } finally {
      setSavingActivity(false)
    }
  }

  const formatActivityDate = (dateStr: string) => {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return ''
    const datePart = d.toLocaleDateString('en-GB').replace(/\//g, '-') // DD-MM-YYYY
    const timePart = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
    return `${datePart} at ${timePart}`
  }

  // Load existing values when modal opens
  useEffect(() => {
    if (showFollowupModal) {
      if (lead?.followup_date) {
        const existing = new Date(lead.followup_date);
        setModalDate(existing);
        setModalNotes(lead.followup_notes || '');
        setCustomMode(true);
        setCustomDateVal(getLocalDateString(existing));
        setCustomTimeVal(getLocalTimeString(existing));
      } else {
        const now = new Date();
        const defaultDate = new Date(now);
        defaultDate.setHours(now.getHours() + 2, 0, 0, 0);
        setModalDate(defaultDate);
        setModalNotes('');
        setCustomMode(false);
        setCustomDateVal(getLocalDateString(defaultDate));
        setCustomTimeVal(getLocalTimeString(defaultDate));
      }
    }
  }, [showFollowupModal, lead])

  // Helper to update custom date time
  const updateCustomDateTime = (dateStr: string, timeStr: string) => {
    if (!dateStr || !timeStr) return;
    const [year, month, day] = dateStr.split('-').map(Number);
    const [hour, min] = timeStr.split(':').map(Number);
    const d = new Date(year, month - 1, day, hour, min, 0, 0);
    setModalDate(d);
  };

  const handleSaveFollowup = async () => {
    if (!conversation || !modalDate) return;
    setSavingFollowup(true);
    try {
      const isoString = modalDate.toISOString();
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/leads', {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {})
        },
        body: JSON.stringify({
          id: lead?.id,
          conversation_id: conversation.id,
          phone_number: conversation.phone_number,
          followup_date: isoString,
          followup_notes: modalNotes,
          followup_notified: false
        })
      });
      if (res.ok) {
        const savedLead = await res.json();
        onLeadUpdate(savedLead);
      } else {
        onLeadUpdate({
          followup_date: isoString,
          followup_notes: modalNotes,
          followup_notified: false
        });
      }
      setShowFollowupModal(false);
    } catch (err) {
      console.error('Failed to save follow-up:', err);
    } finally {
      setSavingFollowup(false);
    }
  };

  const handleClearFollowup = async () => {
    if (!conversation) return;
    try {
      const { data: { session } } = await supabase.auth.getSession()
      await fetch('/api/leads', {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {})
        },
        body: JSON.stringify({
          id: lead?.id,
          conversation_id: conversation.id,
          phone_number: conversation.phone_number,
          followup_date: null,
          followup_notes: null,
          followup_notified: false
        })
      });
      onLeadUpdate({
        followup_date: undefined,
        followup_notes: undefined,
        followup_notified: false
      });
    } catch (err) {
      console.error('Failed to clear follow-up:', err);
    }
  };

  const getPresets = () => {
    const now = new Date();
    
    const todayPlus2 = new Date(now);
    todayPlus2.setHours(now.getHours() + 2, 0, 0, 0);
    
    const todayPlus4 = new Date(now);
    todayPlus4.setHours(now.getHours() + 4, 0, 0, 0);
    
    const formatTimePreset = (d: Date) => {
      return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    };
    
    const getDayNamePreset = (d: Date) => {
      return d.toLocaleDateString('en-US', { weekday: 'long' });
    };

    const tomorrowPreset = new Date(now);
    tomorrowPreset.setDate(now.getDate() + 1);
    tomorrowPreset.setHours(10, 0, 0, 0);

    const getBusinessDaysAfterPreset = (days: number) => {
      let result = new Date(now);
      let added = 0;
      while (added < days) {
        result.setDate(result.getDate() + 1);
        const day = result.getDay();
        if (day !== 0 && day !== 6) {
          added++;
        }
      }
      result.setHours(10, 0, 0, 0);
      return result;
    };

    const bus2Preset = getBusinessDaysAfterPreset(2);
    const bus6Preset = getBusinessDaysAfterPreset(6);

    return [
      { label: 'Today', sublabel: `at ${formatTimePreset(todayPlus2)}`, date: todayPlus2 },
      { label: 'Today', sublabel: `at ${formatTimePreset(todayPlus4)}`, date: todayPlus4 },
      { label: 'Tomorrow', sublabel: getDayNamePreset(tomorrowPreset), date: tomorrowPreset },
      { label: '2 business days', sublabel: getDayNamePreset(bus2Preset), date: bus2Preset },
      { label: '6 business days', sublabel: getDayNamePreset(bus6Preset), date: bus6Preset },
    ];
  };

  const formatFollowupDate = (dateStr?: string) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  };

  const hasFollowup = lead && lead.followup_date;

  useEffect(() => {
    if (!conversation) return
    setLoading(true)
    
    const loadSheetData = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        const res = await fetch(`/api/sheets?phone=${conversation.phone_number}&conversation_id=${conversation.id}`, {
          headers: session?.access_token
            ? { 'Authorization': `Bearer ${session.access_token}` }
            : {}
        })
        if (res.ok) {
          const data = await res.json()
          if (data && !data.error) {
            setSheetData(data)
            const { 
              notes, Notes, stage, Stage, 
              ...cleanedData 
            } = data
            onLeadUpdate(cleanedData)
          }
        }
      } catch (err) {
        console.error('Failed to load sheets data:', err)
      } finally {
        setLoading(false)
      }
    }

    loadSheetData()
  }, [conversation?.phone_number])

  // Load existing notes when conversation changes
  useEffect(() => {
    if (!conversation) return
    const initialNote = (conversation as any).notes || (lead as any)?.notes || (lead?.metadata as any)?.notes || ''
    setNotes(initialNote)
    setNotesSaved(false)
  }, [conversation?.id, (conversation as any)?.notes, (lead as any)?.notes, (lead?.metadata as any)?.notes])

  const handleSaveNotes = async () => {
    if (!conversation || savingNotes) return
    setSavingNotes(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const headers = { 
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }

      // 1. Save to conversation
      const p1 = fetch(`/api/conversations/${conversation.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ notes })
      })

      // 2. Also save to lead
      const p2 = fetch('/api/leads', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          conversation_id: conversation.id,
          phone_number: conversation.phone_number,
          notes
        })
      })

      await Promise.all([p1, p2])

      // Update in-memory reference immediately
      ;(conversation as any).notes = notes
      if (lead) {
        ;(lead as any).notes = notes
        if (lead.metadata) (lead.metadata as any).notes = notes
      }

      // Dispatch event so conversation list and chat state retain notes in memory across tab switches
      window.dispatchEvent(new CustomEvent('update-conversation', {
        detail: {
          ...conversation,
          notes
        }
      }))

      setNotesSaved(true)
      setTimeout(() => setNotesSaved(false), 2000)
    } catch (err) {
      console.error('Failed to save notes:', err)
    } finally {
      setSavingNotes(false)
    }
  }

  if (!conversation) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 text-gray-400 text-sm">
        <div className="text-center">
          <User className="w-12 h-12 mx-auto mb-3 opacity-20" />
          <p>Select a conversation</p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <RefreshCw className="w-6 h-6 text-emerald-500 animate-spin" />
      </div>
    )
  }

  const data = sheetData || {}

  // Dynamically compute real-time quality/temperature based on score
  const computedScore = Number(data.lead_score) || 0;
  let dynamicTemp = data.lead_temperature || 'COLD';
  let dynamicQuality = data.lead_quality || 'cold';

  if (computedScore > 0) {
    if (computedScore > 50) {
      dynamicTemp = 'HOT';
      dynamicQuality = 'hot';
    } else if (computedScore >= 25) {
      dynamicTemp = 'WARM';
      dynamicQuality = 'warm';
    } else {
      dynamicTemp = 'COLD';
      dynamicQuality = 'cold';
    }
  }

  // Override the data object so all rendering uses the dynamic values
  data.lead_temperature = dynamicTemp;
  data.lead_quality = dynamicQuality;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-white/40 dark:bg-gray-950/40 relative border-l border-white/20 dark:border-gray-800 backdrop-blur-xl w-full min-w-0">
      {/* Header */}
      <div className="pt-safe px-4 sm:px-5 py-3 sm:py-4 border-b border-gray-100 dark:border-gray-800/85 bg-white/70 dark:bg-gray-900/60 backdrop-blur-xl shadow-[0_4px_30px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_30px_rgba(0,0,0,0.1)] shrink-0 z-10 flex items-center justify-between">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          {onBack && (
            <button
              onClick={onBack}
              className="md:hidden p-1.5 -ml-1 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors shrink-0"
              title="Back to chat"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center shadow-md shadow-emerald-500/20 border border-white/20 shrink-0">
            <User className="w-4.5 h-4.5 text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="text-sm sm:text-[15px] font-extrabold text-gray-900 dark:text-white tracking-tight truncate">Lead Details</h3>
              {lead && (
                <span className="text-[10px] font-mono font-extrabold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 shadow-2xs">
                  #{formatLeadSerialNumber(lead)}
                </span>
              )}
            </div>
            <p className="text-[10px] font-bold text-emerald-600/80 dark:text-emerald-400/80 uppercase tracking-wider truncate">Live CRM Database Sync</p>
          </div>
        </div>
        {(lead?.phone_number || conversation?.phone_number) && (
          <Link
            href={`/leads?search=${encodeURIComponent(lead?.phone_number || conversation?.phone_number || '')}&open=1`}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-all shrink-0"
            title="Open this lead in CRM Portal"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Open in CRM</span>
          </Link>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-3.5 min-w-0">
        {data.Phone ? (
          <>
            {/* Quick Actions (Call & WhatsApp Buttons: Native Mobile Friendly 2-Column Grid) */}
            <div className="grid grid-cols-2 gap-2.5 mb-2 select-none">
              <a
                href={`tel:${data.Phone}`}
                className="flex items-center justify-center gap-2 py-2.5 px-3 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-500/20 transition-all cursor-pointer"
              >
                <Phone className="w-4 h-4 shrink-0" />
                <span className="truncate">Call Lead</span>
              </a>
              <a
                href={`https://wa.me/${(data.Phone || '').replace(/[^0-9]/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl text-xs font-bold shadow-md shadow-emerald-500/20 transition-all cursor-pointer"
              >
                <MessageSquare className="w-4 h-4 shrink-0" />
                <span className="truncate">WhatsApp</span>
              </a>
            </div>
            
            {/* Osmo RO Specific Category Dropdown (Premium) */}
            {isOsmoRo && (
              <div className="bg-gradient-to-br from-white/90 to-gray-50/90 dark:from-gray-900/90 dark:to-gray-950/90 rounded-2xl p-4 border border-emerald-500/20 shadow-lg shadow-emerald-500/5 backdrop-blur-xl relative overflow-hidden group">
                <div className="absolute inset-0 bg-emerald-500/5 group-hover:bg-emerald-500/10 transition-colors pointer-events-none" />
                <div className="flex items-center gap-2 mb-3 relative z-10">
                  <div className="w-6 h-6 rounded-md bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center border border-emerald-200/50 dark:border-emerald-800/50">
                    <Target className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <span className="text-xs font-black text-gray-800 dark:text-gray-200 uppercase tracking-wider">Lead Category</span>
                </div>
                <div className="relative z-10">
                  {(() => {
                    const rawCategory = (lead as any)?.osmo_category || (lead as any)?.category || (lead as any)?.lead_type || (typeof lead?.metadata === 'object' ? (lead?.metadata as any)?.osmo_category || (lead?.metadata as any)?.category || (lead?.metadata as any)?.lead_type : '') || 'unfiltered'
                    const selectedCategory = (rawCategory === 'dead lead' ? 'dead_lead' : rawCategory)
                    return (
                      <select
                        value={selectedCategory}
                        disabled={savingCategoryStatus === 'saving'}
                        onChange={async (e) => {
                          const previousVal = selectedCategory
                          const val = e.target.value
                          setSavingCategoryStatus('saving')
                          setCategoryError(null)
                          
                          const currentMeta = typeof lead?.metadata === 'string' ? JSON.parse(lead.metadata || '{}') : (lead?.metadata || {})
                          const updatedMeta = { ...currentMeta, osmo_category: val, category: val, lead_type: val }
                          const updatedLead = { ...(lead || {}), osmo_category: val, category: val, lead_type: val, metadata: updatedMeta }
                          
                          if (conversation) {
                            const updatedConv = {
                              ...conversation,
                              lead: updatedLead,
                              osmo_category: val,
                              category: val,
                              lead_type: val
                            }
                            window.dispatchEvent(new CustomEvent('update-conversation', {
                              detail: updatedConv
                            }))
                            if (onLeadUpdate) onLeadUpdate(updatedLead)
                          }
                          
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
                                id: lead?.id,
                                conversation_id: conversation?.id || lead?.conversation_id,
                                phone_number: conversation?.phone_number || lead?.phone_number,
                                osmo_category: val,
                                lead_type: val,
                                category: val
                              })
                            })
                            const json = await res.json()
                            if (!res.ok) {
                              throw new Error(json.error || 'Failed to update category')
                            }

                            setSavingCategoryStatus('success')
                            window.dispatchEvent(new CustomEvent('lead-updated'))
                            setShowCategoryToast(true)
                            setTimeout(() => {
                              setSavingCategoryStatus('idle')
                              setShowCategoryToast(false)
                            }, 3000)
                          } catch (err: any) {
                            console.error('Failed to update category:', err)
                            // Revert UI to previous category
                            const revertedMeta = { ...currentMeta, osmo_category: previousVal, category: previousVal, lead_type: previousVal }
                            const revertedLead = { ...(lead || {}), osmo_category: previousVal, category: previousVal, lead_type: previousVal, metadata: revertedMeta }
                            if (conversation) {
                              const revertedConv = {
                                ...conversation,
                                lead: revertedLead,
                                osmo_category: previousVal,
                                category: previousVal,
                                lead_type: previousVal
                              }
                              window.dispatchEvent(new CustomEvent('update-conversation', { detail: revertedConv }))
                              if (onLeadUpdate) onLeadUpdate(revertedLead)
                            }
                            setCategoryError(err.message || 'Failed to update category')
                            setSavingCategoryStatus('error')
                            setTimeout(() => {
                              setSavingCategoryStatus('idle')
                            }, 4000)
                          }
                        }}
                        className={`w-full appearance-none bg-white dark:bg-black/40 border text-[13px] font-bold py-2.5 pl-4 pr-10 rounded-xl focus:outline-none transition-all cursor-pointer capitalize shadow-sm ${
                          savingCategoryStatus === 'error'
                            ? 'border-red-400 dark:border-red-600 text-red-900 dark:text-red-200'
                            : 'border-emerald-200/60 dark:border-emerald-800/60 hover:border-emerald-400 dark:hover:border-emerald-600 text-emerald-900 dark:text-emerald-100'
                        } ${savingCategoryStatus === 'saving' ? 'opacity-80 cursor-wait' : ''}`}
                      >
                        <option value="unfiltered">⚪ Unfiltered</option>
                        <option value="osmo_dealer">🟢 Osmo Dealer</option>
                        <option value="dealer">🔵 Dealer</option>
                        <option value="customer">🟠 Customer</option>
                        <option value="technician">🔧 Technician</option>
                        {(isOsmoRo2 || selectedCategory === 'dead_lead') && (
                          <option value="dead_lead">🔴 Dead Lead</option>
                        )}
                      </select>
                    )
                  })()}
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 bg-emerald-100 dark:bg-emerald-900/60 rounded flex items-center justify-center pointer-events-none transition-all">
                    {savingCategoryStatus === 'saving' ? (
                      <Loader2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 animate-spin" />
                    ) : savingCategoryStatus === 'success' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 animate-in zoom-in" />
                    ) : savingCategoryStatus === 'error' ? (
                      <X className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                    )}
                  </div>
                </div>
                {savingCategoryStatus === 'error' && categoryError && (
                  <p className="text-[11px] font-semibold text-red-500 mt-1 flex items-center gap-1">
                    ⚠️ {categoryError} (reverted to previous category)
                  </p>
                )}
              </div>
            )}

            {lead && (
              <InfoCard icon={Hash} label="Lead Serial #" value={`#${formatLeadSerialNumber(lead)}`} />
            )}
            <InfoCard icon={Phone} label="Phone Number" value={data.Phone} />
            {conversation?.receiver_phone_number && (
              <InfoCard icon={Target} label="Source API Number" value={conversation.receiver_phone_number} />
            )}
            <InfoCard icon={User} label="Name" value={data.Name} />
            {/* Geographic Location Card: State, District, Pincode (Osmo RO only) */}
            {isOsmoRo ? (
              <div className="p-3.5 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-xl border border-gray-150 dark:border-gray-800/80 hover:border-emerald-500/30 hover:shadow-sm transition-all duration-200 space-y-3">
                {/* State */}
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-gray-50 dark:bg-gray-800 flex items-center justify-center text-emerald-500 border border-gray-150 dark:border-gray-700/55 shadow-inner shrink-0">
                      <MapPin className="w-3.5 h-3.5" />
                    </div>
                    <span className="font-bold text-gray-500 dark:text-gray-400">Geographic State</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={leadState}
                      onChange={(e) => {
                        setLeadState(e.target.value)
                        handleStateSave(e.target.value)
                      }}
                      disabled={savingState}
                      className="w-32 text-[10px] uppercase font-bold tracking-wider px-2 py-1.5 rounded-lg border bg-gray-50 text-gray-900 focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50 dark:bg-gray-800 dark:text-white dark:border-gray-700"
                    >
                      <option value="">SELECT</option>
                      {INDIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {savingState && <RefreshCw className="w-3 h-3 animate-spin text-emerald-500 shrink-0" />}
                  </div>
                </div>

                {/* District */}
                <div className="flex justify-between items-center text-xs pt-2 border-t border-gray-100 dark:border-gray-800/60">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/40 flex items-center justify-center text-teal-600 dark:text-teal-400 border border-teal-200/50 dark:border-teal-800/50 shadow-inner shrink-0">
                      <span className="text-[11px]">🏙️</span>
                    </div>
                    <span className="font-bold text-gray-500 dark:text-gray-400">District</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={leadDistrict}
                      placeholder="e.g. Ludhiana"
                      onChange={(e) => setLeadDistrict(e.target.value)}
                      onBlur={() => handleDistrictSave(leadDistrict)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleDistrictSave(leadDistrict)
                      }}
                      disabled={savingDistrict}
                      className="w-32 text-[11px] font-bold px-2 py-1 rounded-lg border bg-gray-50 text-gray-900 focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50 dark:bg-gray-800 dark:text-white dark:border-gray-700"
                    />
                    {savingDistrict && <RefreshCw className="w-3 h-3 animate-spin text-emerald-500 shrink-0" />}
                  </div>
                </div>

                {/* Pincode */}
                <div className="flex justify-between items-center text-xs pt-2 border-t border-gray-100 dark:border-gray-800/60">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/40 flex items-center justify-center text-blue-600 dark:text-blue-400 border border-blue-200/50 dark:border-blue-800/50 shadow-inner shrink-0">
                      <span className="text-[11px]">📮</span>
                    </div>
                    <span className="font-bold text-gray-500 dark:text-gray-400">Pincode</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={leadPincode}
                      placeholder="e.g. 141001"
                      maxLength={6}
                      onChange={(e) => setLeadPincode(e.target.value)}
                      onBlur={() => handlePincodeSave(leadPincode)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handlePincodeSave(leadPincode)
                      }}
                      disabled={savingPincode}
                      className="w-32 text-[11px] font-mono font-bold px-2 py-1 rounded-lg border bg-gray-50 text-gray-900 focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50 dark:bg-gray-800 dark:text-white dark:border-gray-700"
                    />
                    {savingPincode && <RefreshCw className="w-3 h-3 animate-spin text-emerald-500 shrink-0" />}
                  </div>
                </div>
              </div>
            ) : data.Lead_Type ? (
              <InfoCard icon={Target} label="Lead Type" value={data.Lead_Type} badge />
            ) : null}
            <InfoCard icon={MapPin} label="City" value={data.city} />
            <InfoCard icon={Wrench} label="Machine Interest" value={data.machine_interest} />
            <InfoCard icon={Star} label="Lead Quality" value={data.lead_quality} badge colored />
            
            {/* Lead Score Gauge Card */}
            {data.lead_score && (
              <div className="p-3 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-xl border border-gray-150 dark:border-gray-800/80 hover:border-emerald-500/30 hover:shadow-sm transition-all duration-200 space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-gray-50 dark:bg-gray-800 flex items-center justify-center text-emerald-500 border border-gray-150 dark:border-gray-700/55 shadow-inner shrink-0">
                      <TrendingUp className="w-3.5 h-3.5" />
                    </div>
                    <span className="font-bold text-gray-500 dark:text-gray-400">Lead Score</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {data.lead_temperature && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                        data.lead_temperature === 'HOT' ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-400' :
                        data.lead_temperature === 'WARM' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400' :
                        data.lead_temperature === 'COLD' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-400' :
                        data.lead_temperature === 'SUPPRESSED' ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400 border border-red-500' :
                        'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400'
                      }`}>
                        {data.lead_temperature}
                      </span>
                    )}
                    <span className="font-extrabold text-gray-950 dark:text-white">{data.lead_score}/100</span>
                  </div>
                </div>
                <div className="w-full h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden border border-gray-150/10">
                  <div 
                    className="h-full bg-gradient-to-r from-orange-400 via-amber-450 to-emerald-500 rounded-full transition-all duration-700" 
                    style={{ width: `${Math.min(100, Math.max(0, parseInt(data.lead_score) || 0))}%` }} 
                  />
                </div>
              </div>
            )}

            <InfoCard icon={CheckCircle} label="Callback Ready" value={data.callback_ready} badge />

            {/* Dynamically render all other client-specific custom columns */}
            {Object.entries(data).map(([key, value]) => {
              const standardKeys = [
                'Phone', 'Name', 'Lead_Type', 'city', 'machine_interest', 
                'lead_quality', 'lead_score', 'callback_ready', 'conversation_summary', 
                'followup_date', 'followup_notes', 'followup_notified', 'id', 'conversation_id', 'stage',
                'lead_type', 'category', 'user_type', 'Lead_Type', 'lead_temperature',
                'notes', 'Notes', 'Stage',
                ...(isOsmoRo ? ['state', 'State', 'district', 'District', 'pincode', 'Pincode', 'pin_code', 'Pin_Code', 'osmo_category'] : [])
              ]
              if (standardKeys.includes(key) || value === null || value === undefined || value === '') return null
              if (typeof value === 'object') return null
              
              const formattedLabel = key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
              const IconComponent = getFieldIcon(key)
              
              return (
                <InfoCard 
                  key={key} 
                  icon={IconComponent} 
                  label={formattedLabel} 
                  value={String(value)} 
                />
              )
            })}

            {data.conversation_summary && (
              <div className="p-4 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-150 dark:border-gray-800 shadow-sm">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center border border-blue-100/10">
                    <MessageSquare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  </div>
                  <p className="text-xs font-bold text-gray-900 dark:text-white">Conversation Summary</p>
                </div>
                <p className="text-xs text-gray-600 dark:text-gray-405 leading-relaxed whitespace-pre-wrap font-medium">
                  {data.conversation_summary}
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-16 h-16 rounded-2xl bg-gray-100 dark:bg-gray-800 border border-gray-150 dark:border-gray-850 flex items-center justify-center mb-4">
              <User className="w-8 h-8 text-gray-400 animate-pulse" />
            </div>
            <p className="text-sm font-extrabold text-gray-900 dark:text-white mb-1">No lead data found</p>
            <p className="text-xs text-gray-500">Data will appear once synced from CRM Database</p>
          </div>
        )}

        {/* Follow-up Reminder Section */}
        <div className="p-4 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-250 dark:border-gray-800/80 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center border border-emerald-100/10">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="text-xs font-bold text-gray-900 dark:text-white">Follow-up Reminder</p>
            </div>
            <button
              onClick={() => setShowFollowupModal(true)}
              className="text-xs font-bold text-emerald-605 dark:text-emerald-400 hover:underline"
            >
              {hasFollowup ? 'Edit' : 'Set Followup'}
            </button>
          </div>
          
          {hasFollowup ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-350 bg-gray-50 dark:bg-gray-800/40 p-2.5 rounded-xl border border-gray-150 dark:border-gray-800/60">
                <Clock className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                <span className="font-extrabold text-emerald-650 dark:text-emerald-450">
                  {formatFollowupDate(lead.followup_date)}
                </span>
              </div>
              {lead.followup_notes && (
                <div className="text-xs text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/40 p-2.5 rounded-xl border border-gray-150 dark:border-gray-800/60 leading-relaxed font-medium">
                  <p className="text-[9px] uppercase font-extrabold text-gray-450 tracking-wider mb-1">Follow-up Notes</p>
                  <p className="whitespace-pre-wrap">{lead.followup_notes}</p>
                </div>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setActivityType('followup_call')
                    setActivityDesc('Followup via Call')
                    setActivityNotes(lead.followup_notes || '')
                    setShowMarkDoneModal(true)
                  }}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  Mark Done
                </button>
                <button
                  onClick={handleClearFollowup}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-dashed border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/20 text-red-500 rounded-xl text-xs font-semibold transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="text-center py-4 bg-gray-50/50 dark:bg-gray-850/10 rounded-xl border border-dashed border-gray-200 dark:border-gray-800">
              <p className="text-xs text-gray-500 mb-2">No active follow-up reminder</p>
              <button
                onClick={() => setShowFollowupModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-400 dark:hover:bg-emerald-900 rounded-xl text-xs font-bold transition-colors border border-emerald-100/10 shadow-sm"
              >
                <Calendar className="w-3 h-3" />
                Schedule Reminder
              </button>
            </div>
          )}
        </div>

        {/* Timeline Section */}
        <div className="p-4 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-250 dark:border-gray-800/80 shadow-sm flex flex-col space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center border border-emerald-100/10">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="text-xs font-bold text-gray-900 dark:text-white">Activity Timeline</p>
            </div>
            <button
              onClick={() => {
                setActivityType('manual')
                setActivityDesc('')
                setActivityNotes('')
                setShowAddActivityModal(true)
              }}
              className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-0.5"
            >
              <Plus className="w-3.5 h-3.5" /> Log
            </button>
          </div>

          <div className="relative pl-4 border-l-2 border-gray-200 dark:border-gray-850 space-y-5 ml-2 py-1 select-none">
            {loadingActivities ? (
              <div className="flex justify-center py-4">
                <RefreshCw className="w-4 h-4 text-emerald-500 animate-spin" />
              </div>
            ) : activities.length > 0 ? (
              activities.map((act) => {
                const dotColor = act.activity_type.startsWith('followup')
                  ? 'bg-amber-500 ring-amber-500/20'
                  : act.activity_type.startsWith('stage')
                  ? 'bg-blue-500 ring-blue-500/20'
                  : 'bg-emerald-500 ring-emerald-500/20'

                return (
                  <div key={act.id} className="relative group">
                    {/* Timeline Dot with ring */}
                    <div className={`absolute -left-[21px] top-1.5 w-2.5 h-2.5 rounded-full ${dotColor} border border-white dark:border-gray-900 ring-4 shadow-sm`} />
                    
                    <div className="flex flex-col space-y-1 bg-gray-50/50 dark:bg-gray-850/30 p-2.5 rounded-xl border border-gray-150 dark:border-gray-800/40 hover:bg-gray-100/50 dark:hover:bg-gray-850/50 transition-all">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] text-gray-400 font-bold uppercase tracking-wider">
                          {formatActivityDate(act.created_at)}
                        </span>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity animate-fade-in">
                          <button
                            onClick={() => {
                              setEditingActivity(act)
                              setActivityType(act.activity_type)
                              setActivityDesc(act.description)
                              setActivityNotes(act.notes || '')
                              setShowAddActivityModal(true)
                            }}
                            className="p-1 rounded bg-white dark:bg-gray-800 border border-gray-150 dark:border-gray-700 text-gray-400 hover:text-emerald-500 transition-colors shadow-sm"
                            title="Edit Activity"
                          >
                            <Edit2 className="w-2.5 h-2.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteActivity(act.id)}
                            className="p-1 rounded bg-white dark:bg-gray-800 border border-gray-150 dark:border-gray-700 text-gray-400 hover:text-red-505 transition-colors shadow-sm"
                            title="Delete Activity"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-xs font-extrabold text-gray-805 dark:text-gray-250">
                        {act.description}
                      </p>
                      {act.notes && (
                        <p className="text-[10px] text-gray-505 dark:text-gray-400 leading-relaxed bg-white dark:bg-gray-900/60 p-2 rounded-lg mt-1 border border-gray-150 dark:border-gray-800/55 whitespace-pre-wrap font-medium">
                          {act.notes}
                        </p>
                      )}
                    </div>
                  </div>
                )
              })
            ) : (
              <div className="text-center py-4 text-xs text-gray-450 border border-dashed border-gray-250 dark:border-gray-800 rounded-xl bg-gray-50/50 dark:bg-gray-850/10">
                No activities logged yet
              </div>
            )}
          </div>
        </div>

        {/* Employee Visit Reports Section (OSMO RO 2 only) */}
        {isOsmoRo2 && (
          <LeadVisitLogsSection
            leadId={lead?.id}
            phoneNumber={lead?.phone_number || conversation.phone_number}
            card
          />
        )}

        {/* Notes Section */}
        <div className="p-4 bg-white dark:bg-gray-900/60 backdrop-blur-md rounded-2xl border border-gray-250 dark:border-gray-800/80 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/40 flex items-center justify-center border border-amber-100/10">
                <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              </div>
              <p className="text-xs font-bold text-gray-900 dark:text-white">Internal Notes</p>
            </div>
            <button
              onClick={handleSaveNotes}
              disabled={savingNotes}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold transition-all shadow-sm ${
                notesSaved
                  ? 'bg-emerald-50 border border-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-450'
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
            value={notes}
            onChange={e => setNotes(e.target.value)}
            onBlur={() => {
              if (notes !== ((conversation as any)?.notes || '')) {
                handleSaveNotes()
              }
            }}
            placeholder="Add internal operator notes about this lead..."
            rows={4}
            className="w-full text-xs text-gray-700 dark:text-gray-300 bg-gray-55/50 dark:bg-gray-800 rounded-xl p-3 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none placeholder-gray-400 border border-gray-150 dark:border-gray-700 leading-relaxed font-medium"
          />
        </div>

        {/* Add to Phonebook & Block Lead Buttons */}
        <div className="pt-4 mt-4 border-t border-gray-100 dark:border-gray-800 space-y-2.5">
          <button
            type="button"
            onClick={() => setShowPhonebookModal(true)}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-xs font-bold transition-all shadow-sm border bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60 dark:hover:bg-emerald-950/70 cursor-pointer"
          >
            <BookOpen className="w-4 h-4" />
            {phonebookSavedMsg || 'Add to Phonebook'}
          </button>

          <button
            onClick={handleBlockLead}
            disabled={blockingLead}
            className={`w-full flex items-center justify-center gap-2 py-3 rounded-xl text-xs font-bold transition-all shadow-sm border ${
              isBlocked
                ? 'bg-red-50 text-red-600 border-red-200 hover:bg-red-100 dark:bg-red-900/20 dark:border-red-900/50 dark:hover:bg-red-900/40'
                : 'bg-white text-red-500 border-red-100 hover:bg-red-50 hover:border-red-200 dark:bg-gray-900 dark:border-red-900/30 dark:hover:bg-red-900/20'
            } disabled:opacity-50`}
          >
            {blockingLead ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Ban className={`w-4 h-4 ${isBlocked ? 'text-red-600' : 'text-red-400'}`} />
            )}
            {isBlocked ? 'Unblock Lead' : 'Block Lead'}
          </button>
        </div>
      </div>

      {/* Add to Phonebook Modal */}
      {showPhonebookModal && mounted && createPortal(
        <AddToPhonebookModal
          isOpen={showPhonebookModal}
          onClose={() => setShowPhonebookModal(false)}
          contacts={[
            {
              phone_number: lead?.phone_number || conversation.phone_number,
              name: lead?.name || (conversation as any).name || (conversation as any).customer_name,
              customer_name: (conversation as any).customer_name || (conversation as any).name,
              stage: conversation.stage,
              lead_quality: lead?.lead_quality,
              city: (lead as any)?.city,
              state: leadState || (lead as any)?.state,
              source: (lead as any)?.source,
              crop: (lead as any)?.crop,
            },
          ]}
          onSuccess={({ phonebookName }) => {
            setPhonebookSavedMsg(`Added to "${phonebookName}"`)
            setTimeout(() => setPhonebookSavedMsg(null), 4000)
          }}
        />,
        document.body
      )}

      {/* Centered Modal for Set Followup */}
      {showFollowupModal && mounted && createPortal(
        <div className="fixed inset-0 bg-black/70 backdrop-blur-xs z-[99999] flex items-center justify-center p-3 sm:p-4 transition-opacity duration-200">
          <div className="fixed inset-0" onClick={() => setShowFollowupModal(false)} />
          
          <div className="relative w-full max-w-lg bg-white dark:bg-gray-950 rounded-3xl border border-gray-200 dark:border-gray-800 p-5 shadow-2xl max-h-[85vh] overflow-y-auto z-10 flex flex-col space-y-4">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-2 border-b border-gray-150 dark:border-gray-850">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowFollowupModal(false)}
                  className="p-1 rounded-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 border border-transparent hover:border-gray-150"
                >
                  <X className="w-4 h-4" />
                </button>
                <h4 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">Set Follow-up Date</h4>
              </div>
              {modalDate && (
                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 rounded-full border border-emerald-100/10 uppercase tracking-wider">
                  {formatFollowupDate(modalDate.toISOString())}
                </span>
              )}
            </div>

            {/* Presets Grid */}
            <div className="grid grid-cols-2 gap-2">
              {getPresets().map((preset, idx) => {
                const isSelected = modalDate && Math.abs(modalDate.getTime() - preset.date.getTime()) < 1000 * 60;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setModalDate(preset.date);
                      setCustomMode(false);
                    }}
                    className={`flex flex-col items-center justify-center p-3 rounded-2xl border text-center transition-all ${
                      isSelected && !customMode
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-500 dark:text-emerald-400 font-bold shadow-sm'
                        : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 dark:bg-gray-900 dark:border-gray-800 dark:text-gray-300 dark:hover:bg-gray-800/80'
                    }`}
                  >
                    <span className="text-xs font-bold">{preset.label}</span>
                    <span className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 font-semibold">{preset.sublabel}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setCustomMode(true);
                  if (!modalDate) setModalDate(new Date());
                }}
                className={`flex flex-col items-center justify-center p-3 rounded-2xl border text-center transition-all ${
                  customMode
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-500 dark:text-emerald-400 font-bold shadow-sm'
                    : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 dark:bg-gray-900 dark:border-gray-800 dark:text-gray-300 dark:hover:bg-gray-800/80'
                }`}
              >
                <span className="text-xs font-bold">Custom Date</span>
                <span className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 font-semibold">Choose Date/Time</span>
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
                      setCustomDateVal(e.target.value);
                      updateCustomDateTime(e.target.value, customTimeVal);
                    }}
                    className="w-full text-xs font-bold text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-850 rounded-xl p-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="flex-1">
                  <label className="block text-[10px] text-gray-500 dark:text-gray-400 font-bold mb-1 uppercase tracking-wider">Time</label>
                  <input
                    type="time"
                    value={customTimeVal}
                    onChange={(e) => {
                      setCustomTimeVal(e.target.value);
                      updateCustomDateTime(customDateVal, e.target.value);
                    }}
                    className="w-full text-xs font-bold text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-850 rounded-xl p-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            )}

            {/* Follow-up Notes */}
            <div className="flex flex-col space-y-1">
              <label className="block text-[10px] text-gray-550 dark:text-gray-400 font-bold uppercase tracking-wider">Add Notes</label>
              <textarea
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="Enter notes about this follow-up..."
                rows={3}
                className="w-full text-xs text-gray-750 dark:text-gray-300 bg-gray-55/50 dark:bg-gray-900 rounded-xl p-3 border border-gray-200 dark:border-gray-850 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none placeholder-gray-400 font-medium leading-relaxed"
              />
            </div>

            {/* Save Button */}
            <div className="flex gap-2 pt-2 border-t border-gray-150 dark:border-gray-850">
              <button
                type="button"
                onClick={() => setShowFollowupModal(false)}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-900 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-xl font-medium text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveFollowup}
                disabled={savingFollowup || !modalDate}
                className="flex-1 py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-300 text-white rounded-xl font-bold text-xs transition-colors shadow-md flex items-center justify-center gap-1.5"
              >
                {savingFollowup ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                Save
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Log Activity Modal */}
      {showAddActivityModal && mounted && createPortal(
        <div className="fixed inset-0 bg-black/70 backdrop-blur-xs z-[99999] flex items-center justify-center p-3 sm:p-4 transition-opacity duration-200">
          <div className="fixed inset-0" onClick={closeActivityModal} />
          
          <div className="relative w-full max-w-lg bg-white dark:bg-gray-950 rounded-3xl border border-gray-200 dark:border-gray-800 p-5 shadow-2xl max-h-[85vh] overflow-y-auto z-10 flex flex-col space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-gray-150 dark:border-gray-855">
              <div className="flex items-center gap-2">
                <button
                  onClick={closeActivityModal}
                  className="p-1 rounded-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 border border-transparent hover:border-gray-150"
                >
                  <X className="w-4 h-4" />
                </button>
                <h4 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">{editingActivity ? 'Edit Activity' : 'Log Activity'}</h4>
              </div>
            </div>

            {/* Selector Grid */}
            <div className="grid grid-cols-3 gap-2">
              {[
                { type: 'followup_call', label: 'Call', desc: 'Followup via Call' },
                { type: 'followup_whatsapp', label: 'WhatsApp', desc: 'Followup via WhatsApp' },
                { type: 'manual', label: 'Other', desc: 'Manual Note' }
              ].map((item) => {
                const isSelected = activityType === item.type
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setActivityType(item.type)
                      setActivityDesc(item.desc)
                    }}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-center transition-all ${
                      isSelected
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-500 dark:text-emerald-400 font-bold shadow-sm'
                        : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 dark:bg-gray-900 dark:border-gray-800 dark:text-gray-300 dark:hover:bg-gray-800/80'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>

            {/* Custom Description Input */}
            <div className="flex flex-col space-y-1">
              <label className="block text-[10px] text-gray-500 dark:text-gray-400 font-bold mb-1 uppercase tracking-wider">Description</label>
              <input
                type="text"
                value={activityDesc}
                onChange={(e) => setActivityDesc(e.target.value)}
                placeholder="e.g. Followup via Call"
                className="w-full text-xs font-bold text-gray-700 dark:text-gray-350 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-850 rounded-xl p-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-505"
              />
            </div>

            {/* Notes Textarea */}
            <div className="flex flex-col space-y-1">
              <label className="block text-[10px] text-gray-550 dark:text-gray-400 font-bold uppercase tracking-wider">Notes</label>
              <textarea
                value={activityNotes}
                onChange={(e) => setActivityNotes(e.target.value)}
                placeholder="Enter notes/summary of the activity..."
                rows={3}
                className="w-full text-xs text-gray-750 dark:text-gray-300 bg-gray-55/50 dark:bg-gray-905 rounded-xl p-3 border border-gray-200 dark:border-gray-850 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none placeholder-gray-400 font-medium leading-relaxed"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2 pt-2 border-t border-gray-150 dark:border-gray-850">
              <button
                type="button"
                onClick={closeActivityModal}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-900 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-xl font-medium text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={editingActivity ? handleUpdateActivity : handleAddManualActivity}
                disabled={savingActivity || !activityDesc.trim()}
                className="flex-1 py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-300 text-white rounded-xl font-bold text-xs transition-colors shadow-md flex items-center justify-center gap-1.5"
              >
                {savingActivity ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                Save
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Complete Followup Modal */}
      {showMarkDoneModal && mounted && createPortal(
        <div className="fixed inset-0 bg-black/70 backdrop-blur-xs z-[99999] flex items-center justify-center p-3 sm:p-4 transition-opacity duration-200">
          <div className="fixed inset-0" onClick={() => setShowMarkDoneModal(false)} />
          
          <div className="relative w-full max-w-lg bg-white dark:bg-gray-950 rounded-3xl border border-gray-200 dark:border-gray-800 p-5 shadow-2xl max-h-[85vh] overflow-y-auto z-10 flex flex-col space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-gray-150 dark:border-gray-850">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowMarkDoneModal(false)}
                  className="p-1 rounded-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 border border-transparent hover:border-gray-150"
                >
                  <X className="w-4 h-4" />
                </button>
                <h4 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">Complete Followup</h4>
              </div>
            </div>

            <p className="text-xs text-gray-500 leading-normal font-semibold">
              Marking this reminder as done will log it to the lead timeline and clear the active alert.
            </p>

            {/* Selector Grid */}
            <div className="grid grid-cols-2 gap-2">
              {[
                { type: 'followup_call', label: 'Followup via Call', desc: 'Followup via Call' },
                { type: 'followup_whatsapp', label: 'Followup via WhatsApp', desc: 'Followup via WhatsApp' }
              ].map((item) => {
                const isSelected = activityType === item.type
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setActivityType(item.type)
                      setActivityDesc(item.desc)
                    }}
                    className={`p-3 rounded-2xl border text-xs font-bold text-center transition-all ${
                      isSelected
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-500 dark:text-emerald-400 font-bold shadow-sm'
                        : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 dark:bg-gray-900 dark:border-gray-800 dark:text-gray-300 dark:hover:bg-gray-800/80'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>

            {/* Custom Notes Textarea */}
            <div className="flex flex-col space-y-1">
              <label className="block text-[10px] text-gray-550 dark:text-gray-400 font-bold uppercase tracking-wider">Followup Summary / Notes</label>
              <textarea
                value={activityNotes}
                onChange={(e) => setActivityNotes(e.target.value)}
                placeholder="Describe how the follow-up went..."
                rows={3}
                className="w-full text-xs text-gray-750 dark:text-gray-300 bg-gray-55/50 dark:bg-gray-905 rounded-xl p-3 border border-gray-200 dark:border-gray-850 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none placeholder-gray-400 font-medium leading-relaxed"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2 pt-2 border-t border-gray-150 dark:border-gray-850">
              <button
                type="button"
                onClick={() => setShowMarkDoneModal(false)}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-900 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-xl font-medium text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleMarkFollowupDone}
                disabled={savingActivity}
                className="flex-1 py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-300 text-white rounded-xl font-bold text-xs transition-colors shadow-md flex items-center justify-center gap-1.5"
              >
                {savingActivity ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                Confirm Done
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Success Toast for Category Change */}
      <AnimatePresence>
        {showCategoryToast && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            className="absolute bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 bg-gray-900/90 dark:bg-black/90 backdrop-blur-xl border border-white/10 dark:border-white/5 text-white px-4 py-3 rounded-2xl shadow-[0_8px_30px_rgba(0,0,0,0.12)] pointer-events-none"
          >
            <div className="w-8 h-8 rounded-full bg-emerald-500/20 flex items-center justify-center shrink-0">
              <Check className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="flex flex-col pr-2">
              <span className="text-[13px] font-bold tracking-wide">Category Updated</span>
              <span className="text-[11px] text-gray-300">Lead moved successfully</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function getFieldIcon(key: string) {
  const k = key.toLowerCase()
  if (k.includes('message') || k.includes('reply') || k.includes('chat') || k.includes('text')) return MessageSquare
  if (k.includes('count') || k.includes('score') || k.includes('total') || k.includes('stat')) return TrendingUp
  if (k.includes('time') || k.includes('date') || k.includes('at')) return Clock
  if (k.includes('opt') || k.includes('status') || k.includes('verified') || k.includes('active') || k.includes('ready')) return CheckCircle
  if (k.includes('city') || k.includes('state') || k.includes('location') || k.includes('tehsil') || k.includes('district') || k.includes('address')) return MapPin
  if (k.includes('id') || k.includes('wamid') || k.includes('code')) return Tag
  return Target
}

function formatFieldValue(val: any): string {
  if (val === null || val === undefined) return ''
  const str = String(val).trim()
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(str)) {
    const d = new Date(str)
    if (!isNaN(d.getTime())) {
      return d.toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      })
    }
  }
  return str
}

function InfoCard({ icon: Icon, label, value, badge, colored }: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value?: string
  badge?: boolean
  colored?: boolean
}) {
  if (!value && value !== '0') return null

  const isBooleanLike = ['yes', 'no', 'true', 'false'].includes(value.toLowerCase().trim())
  const isBadge = badge || isBooleanLike
  const formattedVal = formatFieldValue(value)
  const isLong = formattedVal.length > 22 || formattedVal.includes('\n') || (formattedVal.includes(' ') && formattedVal.length > 18)

  return (
    <div className="p-3 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md rounded-xl border border-gray-150 dark:border-gray-800/80 hover:border-emerald-500/30 dark:hover:border-emerald-500/20 shadow-[0_2px_10px_rgba(0,0,0,0.02)] hover:shadow-md transition-all duration-200 min-w-0 w-full overflow-hidden group">
      {isLong && !isBadge ? (
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-gray-50 dark:bg-gray-850 flex items-center justify-center text-gray-500 dark:text-gray-400 group-hover:text-emerald-500 border border-gray-150 dark:border-gray-700/50 shadow-inner shrink-0 transition-colors">
              <Icon className="w-3 h-3" />
            </div>
            <p className="text-xs font-bold text-gray-500 dark:text-gray-400 group-hover:text-gray-700 dark:group-hover:text-gray-300 truncate transition-colors" title={label}>
              {label}
            </p>
          </div>
          <div 
            className="text-[11px] text-gray-800 dark:text-gray-200 font-medium font-mono break-all bg-gray-50/70 dark:bg-gray-800/50 px-2.5 py-1.5 rounded-lg border border-gray-150/80 dark:border-gray-700/50 max-h-24 overflow-y-auto select-text leading-relaxed"
            title={formattedVal}
          >
            {formattedVal}
          </div>
        </div>
      ) : (
        <div className="flex justify-between items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 shrink-0 max-w-[60%]">
            <div className="w-6 h-6 rounded-lg bg-gray-50 dark:bg-gray-850 flex items-center justify-center text-gray-500 dark:text-gray-400 group-hover:text-emerald-500 border border-gray-150 dark:border-gray-700/50 shadow-inner shrink-0 transition-colors">
              <Icon className="w-3 h-3" />
            </div>
            <p className="text-xs font-bold text-gray-500 dark:text-gray-400 group-hover:text-gray-700 dark:group-hover:text-gray-300 truncate transition-colors" title={label}>
              {label}
            </p>
          </div>
          {isBadge ? (
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 ${
              colored
                ? formattedVal.toLowerCase() === 'high' || parseInt(formattedVal) >= 80
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-100/10'
                  : formattedVal.toLowerCase() === 'medium' || (parseInt(formattedVal) >= 50 && parseInt(formattedVal) < 80)
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-100/10'
                  : 'bg-gray-150 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                : formattedVal.toLowerCase() === 'yes' || formattedVal.toLowerCase() === 'hot' || formattedVal.toLowerCase() === 'true'
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-100/10'
                : formattedVal.toLowerCase() === 'no' || formattedVal.toLowerCase() === 'false'
                ? 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400 border border-gray-200/50 dark:border-gray-700/50'
                : 'bg-gray-100 text-gray-650 dark:bg-gray-800 dark:text-gray-400'
            }`}>
              {formattedVal}
            </span>
          ) : (
            <p 
              className="text-xs text-gray-900 dark:text-white font-bold font-mono tracking-tight text-right truncate min-w-0 flex-1 ml-1"
              title={formattedVal}
            >
              {formattedVal}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
