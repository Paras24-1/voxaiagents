'use client'

import { useState, useRef, useEffect, useCallback, Fragment } from 'react'
import Link from 'next/link'
import { Conversation, Message, Product } from '@/types'
import { useMessages, useSendMessage } from '@/hooks'
import { supabase, fetchWithAuth } from '@/lib/supabaseClient'
import { useOrg } from '@/contexts/OrgContext'
import { useLeadStages } from '@/hooks/useLeadStages'
import { formatDistanceToNow } from 'date-fns'
import { Send, Bot, User, Loader2, Paperclip, X, Tag, MessageSquare, Check, CheckCheck, Mic, Square, FileText, MapPin, Video, Image as ImageIcon, Headphones, User as UserIcon, Sparkles, ChevronUp, MessageCircle, Trash2, Clock, AlertCircle, Share2, Pencil, ArrowLeft, Info, ExternalLink, Package } from 'lucide-react'
import TemplatePickerModal from '@/components/chat/TemplatePickerModal'
import LocationPickerModal from '@/components/chat/LocationPickerModal'
import ProductPickerModal from '@/components/chat/ProductPickerModal'
import { CannedReplyItem } from '@/components/chat/CannedRepliesModal'
import ForwardMessageModal, { ForwardMessageData } from './ForwardMessageModal'
import { formatLeadSerialNumber } from '@/lib/leadUtils'
import { getEffectiveLastIncomingMs, getWhatsAppWindowStatus } from '@/lib/whatsappWindow'

function formatMessageDateSeparator(dateString: string): string {
  const date = new Date(dateString)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)

  const isSameDay = (d1: Date, d2: Date) =>
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()

  if (isSameDay(date, today)) {
    return 'Today'
  } else if (isSameDay(date, yesterday)) {
    return 'Yesterday'
  } else {
    return date.toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })
  }
}

interface Props {
  conversation: Conversation | null
  onAIToggle: (id: string, mode: boolean) => void
  onBack?: () => void
  onViewLead?: () => void
}

export default function ChatWindow({ conversation, onAIToggle, onBack, onViewLead }: Props) {
  const { profile, org } = useOrg()
  const { stages } = useLeadStages()
  const [input, setInput] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)

  const STAGES = ['new', 'interested', 'booking', 'confirmed', 'cancelled', 'completed', 'followup', 'not_interested', 'call_done', 'low_budget', 'hot_customer', 'not_connected', 'joined', 'not_joined', 'contact_save', 'contact_not_save', 'unknown'] as const
  const STAGE_COLORS: Record<string, string> = {
    new:        'bg-gray-100 text-gray-600',
    interested: 'bg-blue-100 text-blue-700',
    booking:    'bg-amber-100 text-amber-700',
    confirmed:  'bg-green-100 text-green-700',
    cancelled:  'bg-red-100 text-red-600',
    completed:  'bg-purple-100 text-purple-700',
    followup:      'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300',
    not_interested:'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
    call_done:      'bg-lime-100 text-lime-700 dark:bg-lime-900/40 dark:text-lime-300',
    low_budget:  'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
    hot_customer:'bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300',
    not_connected:  'bg-slate-100 text-slate-700 dark:bg-slate-900/40 dark:text-slate-300',
    joined:         'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
    not_joined:     'bg-zinc-150 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    contact_save:   'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
    contact_not_save: 'bg-red-50 text-red-700 dark:bg-red-900/40 dark:text-red-300',
    unknown:        'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  }

  const [stage, setStage] = useState(conversation?.stage || 'new')
  const [savingStage, setSavingStage] = useState(false)
  useEffect(() => {
    setStage(conversation?.stage || 'new')
  }, [conversation?.id, conversation?.stage])

  const fileInputRef = useRef<HTMLInputElement>(null)
  const docInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  
  // Modals & Menus State
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false)
  const [showTemplateModal, setShowTemplateModal] = useState(false)
  const [showLocationModal, setShowLocationModal] = useState(false)
  const [showScheduleModal, setShowScheduleModal] = useState(false)
  const [showProductModal, setShowProductModal] = useState(false)

  // Scheduled Messages State
  const [scheduledMsgs, setScheduledMsgs] = useState<any[]>([])

  const fetchScheduledMessages = useCallback(async () => {
    if (!conversation?.id) return
    try {
      const res = await fetchWithAuth(`/api/messages/schedule?conversation_id=${conversation.id}`)
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data)) setScheduledMsgs(data)
      }
    } catch (err) {
      console.error('Fetch scheduled error:', err)
    }
  }, [conversation?.id])

  useEffect(() => {
    fetchScheduledMessages()
  }, [fetchScheduledMessages])

  // Periodic schedule background execution check (self-healing runner)
  useEffect(() => {
    const runScheduleProcessor = async () => {
      try {
        const res = await fetchWithAuth('/api/messages/schedule/process')
        if (res.ok) {
          const data = await res.json()
          if (data.processed > 0) fetchScheduledMessages()
        }
      } catch {}
    }
    const timer = setInterval(runScheduleProcessor, 300000) // 5 min — scheduled messages don't need checking every 60s
    return () => clearInterval(timer)
  }, [fetchScheduledMessages])

  // Canned Replies & '/' Shortcut Popover State
  const [cannedReplies, setCannedReplies] = useState<CannedReplyItem[]>([])
  const [showCannedMenu, setShowCannedMenu] = useState(false)
  const [cannedSearch, setCannedSearch] = useState('')
  const [selectedCannedIdx, setSelectedCannedIdx] = useState(0)

  // Fetch Canned Replies for Org
  const fetchCannedReplies = useCallback(async () => {
    try {
      const res = await fetchWithAuth('/api/canned-replies')
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data)) setCannedReplies(data)
      }
    } catch (err) {
      console.error('Fetch canned replies error:', err)
    }
  }, [])

  // Renaming lead state
  const [isEditingName, setIsEditingName] = useState(false)
  const [editingNameValue, setEditingNameValue] = useState('')
  const [savingName, setSavingName] = useState(false)

  const handleSaveName = async () => {
    if (!conversation || !editingNameValue.trim()) return
    const newName = editingNameValue.trim()
    if (newName === conversation.name) {
      setIsEditingName(false)
      return
    }

    setSavingName(true)
    try {
      const res = await fetchWithAuth(`/api/conversations/${conversation.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName })
      })
      if (res.ok) {
        conversation.name = newName
        window.dispatchEvent(new CustomEvent('update-conversation', { detail: { ...conversation, name: newName } }))
        setIsEditingName(false)
      } else {
        const errData = await res.json().catch(() => ({}))
        alert(errData.error || 'Failed to rename lead')
      }
    } catch (err: any) {
      console.error('Error saving lead name:', err)
      alert(err?.message || 'Network error saving name')
    } finally {
      setSavingName(false)
    }
  }

  // Audio Recording State
  const [audioPreview, setAudioPreview] = useState<{ url: string; file: File } | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  const [recordingTime, setRecordingTime] = useState(0)
  const mediaRecorderRef = useRef<any>(null)
  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const { messages, loading, bottomRef, addOptimisticMessage, reconcileOptimisticMessage, removeMessageFromState } = useMessages(conversation?.id || null)
  const { sendMessage, sending } = useSendMessage()

  // Message Deletion State
  const [deleteConfirmMsgId, setDeleteConfirmMsgId] = useState<string | null>(null)
  const [deletingMsg, setDeletingMsg] = useState(false)

  // Message Forwarding State
  const [forwardingMsg, setForwardingMsg] = useState<ForwardMessageData | null>(null)

  const handleDeleteMessageConfirm = async () => {
    if (!deleteConfirmMsgId) return
    setDeletingMsg(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`/api/messages/delete?id=${deleteConfirmMsgId}`, {
        method: 'DELETE',
        headers: {
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {})
        }
      })
      if (res.ok) {
        removeMessageFromState(deleteConfirmMsgId)
      } else {
        const errData = await res.json()
        alert(errData.error || 'Failed to delete message.')
      }
    } catch (err) {
      console.error('Error deleting message:', err)
    } finally {
      setDeletingMsg(false)
      setDeleteConfirmMsgId(null)
    }
  }

  const sendWithOptimism = async (
    messageText: string,
    mediaUrl?: string | null,
    mediaType?: string | null,
    extraOptions?: any
  ) => {
    if (!conversation) return false
    
    const tempId = `optimistic-${Date.now()}`
    const tempMsg: Message = {
      id: tempId,
      conversation_id: conversation.id,
      phone_number: conversation.phone_number,
      message: messageText,
      direction: 'outgoing',
      timestamp: new Date().toISOString(),
      created_at: new Date().toISOString(),
      media_url: mediaUrl,
      media_type: mediaType,
      platform: conversation.platform || 'whatsapp',
      pending: true,
      ...extraOptions
    }
    
    addOptimisticMessage(tempMsg)
    
    const savedMsg = await sendMessage(
      conversation.id,
      conversation.phone_number,
      messageText,
      mediaUrl,
      mediaType,
      extraOptions
    )
    
    reconcileOptimisticMessage(tempId, savedMsg)
    return !!savedMsg
  }
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      alert('Please select an image file')
      return
    }

    // File size limit removed temporarily

    setImageFile(file)
    
    // Create preview
    const reader = new FileReader()
    reader.onload = (e) => {
      setImagePreview(e.target?.result as string)
    }
    reader.readAsDataURL(file)
  }

  const handleRemoveImage = () => {
    setImageFile(null)
    setImagePreview(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  // Live clock for accurate 24-hour messaging window countdown & auto-lock
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    setNowMs(Date.now())
    const syncNow = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      setNowMs(Date.now())
    }
    const timer = setInterval(syncNow, 30_000)
    window.addEventListener('focus', syncNow)
    document.addEventListener('visibilitychange', syncNow)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', syncNow)
      document.removeEventListener('visibilitychange', syncNow)
    }
  }, [conversation?.id])

  // Audio Recording Functions
  const startRecording = async () => {
    if (is24hExpired) {
      setShowTemplateModal(true)
      return
    }
    try {
      if (!mediaRecorderRef.current) {
        const MicRecorder = (await import('mic-recorder-to-mp3')).default
        mediaRecorderRef.current = new MicRecorder({ bitRate: 128 })
      }

      await mediaRecorderRef.current!.start()
      setIsRecording(true)
      setRecordingTime(0)

      timerRef.current = setInterval(() => {
        setRecordingTime((prev) => prev + 1)
      }, 1000)
    } catch (err) {
      console.error('Error accessing microphone:', err)
      alert('Could not access microphone. Please check permissions.')
    }
  }

  // Compute exact 24-hour messaging window status (WhatsApp only; Instagram has no WA templates)
  const isInstagramConv = (conversation?.platform || 'whatsapp').toLowerCase() === 'instagram'
  const effectiveLastIncomingMs = getEffectiveLastIncomingMs(
    conversation?.last_incoming_message_at,
    messages,
    conversation?.id
  )
  const windowStatus = getWhatsAppWindowStatus(effectiveLastIncomingMs, nowMs)
  const isCheckingWindow = !isInstagramConv && effectiveLastIncomingMs === null && loading
  const is24hExpired = !isInstagramConv && !isCheckingWindow && windowStatus.isExpired

  // Close composer popovers automatically if the 24h window expires while chat is open
  useEffect(() => {
    if (is24hExpired) {
      setShowAttachmentMenu(false)
      setShowCannedMenu(false)
    }
  }, [is24hExpired])

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      setIsRecording(false)
      
      if (timerRef.current) {
        clearInterval(timerRef.current)
      }

      mediaRecorderRef.current.stop().getMp3().then(async ([buffer, blob]: any) => {
        const audioFile = new File(buffer, 'voicenote.mp3', {
          type: 'audio/mpeg',
          lastModified: Date.now()
        })
        
        // Stop the active microphone stream
        const activeStream = mediaRecorderRef.current?.activeStream
        if (activeStream) {
          activeStream.getTracks().forEach((track: any) => track.stop())
        }
        
        setAudioPreview({ url: URL.createObjectURL(blob), file: audioFile })
      }).catch((e: any) => console.error(e))
    }
  }

  const uploadMediaFile = async (fileOrBlob: File | Blob, defaultName = 'voicenote'): Promise<string> => {
    const formData = new FormData()
    if (fileOrBlob instanceof File) {
      const audioFile = new File([fileOrBlob], fileOrBlob.name || 'voicenote.mp3', { type: fileOrBlob.type?.includes('audio') ? 'audio/mpeg' : fileOrBlob.type })
      formData.append('file', audioFile)
    } else {
      const ext = 'mp3'
      const audioFile = new File([fileOrBlob], `${defaultName}-${Date.now()}.${ext}`, { type: 'audio/mpeg' })
      formData.append('file', audioFile)
    }

    const res = await fetchWithAuth('/api/upload', {
      method: 'POST',
      body: formData
    })

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: 'Failed to upload media file.' }))
      throw new Error(errData.error || 'Failed to upload media file.')
    }

    const data = await res.json()
    return data.url
  }

  const handleSendAudio = async (blob: Blob) => {
    if (!conversation) return
    if (is24hExpired) {
      setShowTemplateModal(true)
      return
    }
    setUploading(true)
    try {
      const mediaUrl = await uploadMediaFile(blob, 'voicenote')
      const mimeType = 'audio/mpeg'
      const success = await sendWithOptimism('', mediaUrl, mimeType)
      if (!success) {
        alert('Failed to send voice note. Please check WhatsApp connection or 24-hr messaging window.')
      }
    } catch (err: any) {
      console.error('Failed to send audio:', err)
      alert(`Failed to send voice note: ${err.message || String(err)}`)
    } finally {
      setUploading(false)
    }
  }

  const handleSend = async () => {
    if (!conversation) return
    if (is24hExpired || isCheckingWindow) {
      if (is24hExpired) setShowTemplateModal(true)
      return
    }
    
    let mediaUrl = null
    let mediaType = null

    // Upload image if selected
    if (imageFile) {
      setUploading(true)
      try {
        mediaUrl = await uploadMediaFile(imageFile)
        mediaType = imageFile.type
        handleRemoveImage()
      } catch (err: any) {
        alert(err.message || 'Failed to upload image')
        setUploading(false)
        return
      }
      setUploading(false)
    }

    // Send message (text and/or image)
    if (input.trim() || mediaUrl) {
      const success = await sendWithOptimism(
        input.trim(),
        mediaUrl,
        mediaType
      )
      
      if (success) {
        setInput('')
      }
    }
  }

  // Send Document Handler
  const handleDocumentSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !conversation) return
    if (is24hExpired) {
      if (docInputRef.current) docInputRef.current.value = ''
      setShowTemplateModal(true)
      return
    }
    setUploading(true)
    try {
      const mediaUrl = await uploadMediaFile(file)
      await sendWithOptimism(
        '',
        mediaUrl,
        file.type || 'application/pdf',
        { filename: file.name, type: 'document' }
      )
    } catch (err: any) {
      alert(`Failed to send document: ${err.message || String(err)}`)
    } finally {
      setUploading(false)
      if (docInputRef.current) docInputRef.current.value = ''
    }
  }

  // Send Video Handler
  const handleVideoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !conversation) return
    if (is24hExpired) {
      if (videoInputRef.current) videoInputRef.current.value = ''
      setShowTemplateModal(true)
      return
    }
    setUploading(true)
    try {
      const mediaUrl = await uploadMediaFile(file)
      await sendWithOptimism(
        '',
        mediaUrl,
        file.type || 'video/mp4',
        { filename: file.name }
      )
    } catch (err: any) {
      alert(`Failed to send video: ${err.message || String(err)}`)
    } finally {
      setUploading(false)
      if (videoInputRef.current) videoInputRef.current.value = ''
    }
  }

  // Send Location Handler
  const handleSendLocation = async (locData: { name: string; address: string; latitude: string; longitude: string }) => {
    if (!conversation) return
    if (is24hExpired) {
      setShowTemplateModal(true)
      return
    }
    await sendWithOptimism(
      `📍 ${locData.name}\n${locData.address}`,
      null,
      null,
      { type: 'location', location_data: locData }
    )
  }

  // Send Template Handler
  const handleSendTemplate = async (tplData: {
    template_name: string
    template_language: string
    template_components: any[]
    previewText: string
  }) => {
    const success = await sendWithOptimism(
      tplData.previewText,
      null,
      null,
      {
        type: 'template',
        template_name: tplData.template_name,
        template_language: tplData.template_language,
        template_components: tplData.template_components
      }
    )
    if (!success) {
      throw new Error('Meta failed to send template. Please check that this template is approved in your Meta WhatsApp Manager and all parameters are filled.')
    }
  }

  // Send Product Handler
  const handleSendProduct = async (product: Product, messageText: string) => {
    if (!conversation) return
    if (is24hExpired) {
      setShowTemplateModal(true)
      throw new Error('24-hour messaging window has expired. Please send an approved template message.')
    }
    const hasImage = Boolean(product.image_url)
    const success = await sendWithOptimism(
      messageText,
      hasImage ? product.image_url : null,
      hasImage ? 'image/jpeg' : null
    )
    if (!success) {
      throw new Error('Failed to send product message.')
    }
  }

  // Select & Insert/Send Canned Reply
  const handleSelectCannedReply = async (item: CannedReplyItem) => {
    if (!conversation) return
    if (is24hExpired) {
      setShowCannedMenu(false)
      setShowTemplateModal(true)
      return
    }
    setShowCannedMenu(false)

    const textContent = item.content || item.title || ''

    // For text canned replies: replace /shortcut in input with textContent so user can see & edit before sending
    if (item.type === 'text' || (!item.media_url && item.type !== 'location')) {
      const slashIndex = input.lastIndexOf('/')
      if (slashIndex !== -1) {
        const prefix = input.substring(0, slashIndex)
        setInput(prefix + textContent)
      } else {
        setInput(textContent)
      }
      return
    }

    // For media or location replies: send directly and clear input
    setInput('')
    if (item.type === 'location' && item.location_data) {
      await handleSendLocation({
        name: item.location_data.name || item.title || 'Location',
        address: item.location_data.address || '',
        latitude: item.location_data.latitude || '28.6139',
        longitude: item.location_data.longitude || '77.2090'
      })
    } else if (item.media_url) {
      const isDoc = item.type === 'document'
      await sendMessage(
        conversation.id,
        conversation.phone_number,
        textContent,
        item.media_url,
        isDoc ? 'application/pdf' : `${item.type}/jpeg`,
        isDoc ? { filename: item.filename || 'document.pdf', type: 'document' } : undefined
      )
    } else {
      await sendWithOptimism(textContent)
    }
  }

  const filteredCannedReplies = cannedReplies.filter((r) =>
    (r.shortcut && r.shortcut.toLowerCase().includes(cannedSearch)) ||
    (r.title && r.title.toLowerCase().includes(cannedSearch)) ||
    (r.content && r.content.toLowerCase().includes(cannedSearch))
  )

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value
    setInput(val)

    if (val.startsWith('/') || val.includes(' /')) {
      if (cannedReplies.length === 0) {
        fetchCannedReplies()
      }
      const slashIndex = val.lastIndexOf('/')
      const searchPart = val.substring(slashIndex + 1).toLowerCase()
      setCannedSearch(searchPart)
      setShowCannedMenu(true)
      setSelectedCannedIdx(0)
    } else {
      setShowCannedMenu(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showCannedMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (filteredCannedReplies.length > 0) {
          setSelectedCannedIdx((prev) => (prev + 1) % filteredCannedReplies.length)
        }
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (filteredCannedReplies.length > 0) {
          setSelectedCannedIdx((prev) => (prev - 1 + filteredCannedReplies.length) % filteredCannedReplies.length)
        }
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        if (filteredCannedReplies.length > 0) {
          const selected = filteredCannedReplies[selectedCannedIdx] || filteredCannedReplies[0]
          if (selected) {
            handleSelectCannedReply(selected)
          }
        } else {
          setShowCannedMenu(false)
        }
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setShowCannedMenu(false)
        return
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const toggleAI = async () => {
    if (!conversation) return
    const newMode = !conversation.ai_mode
    await fetch('/api/takeover', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversation_id: conversation.id, ai_mode: newMode })
    })
    onAIToggle(conversation.id, newMode)
    window.dispatchEvent(new CustomEvent('update-conversation', { 
      detail: { id: conversation.id, ai_mode: newMode } 
    }))
  }

  const handleStageChange = async (newStage: string) => {
    if (!conversation) return
    setSavingStage(true)
    setStage(newStage)

    try {
      const { data: { session } } = await supabase.auth.getSession()
      await fetch(`/api/conversations/${conversation.id}`, {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {})
        },
        body: JSON.stringify({ stage: newStage })
      })
      window.dispatchEvent(new CustomEvent('update-conversation', { 
        detail: { id: conversation.id, stage: newStage } 
      }))
    } catch (err) {
      console.error('Failed to change stage:', err)
    } finally {
      setSavingStage(false)
    }
  }

  if (!conversation) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-950/40 p-8 select-none">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 rounded-2xl bg-gray-100 dark:bg-gray-900 border border-gray-150 dark:border-gray-800/80 flex items-center justify-center mx-auto shadow-sm">
            <MessageSquare className="w-8 h-8 text-emerald-500" />
          </div>
          <h3 className="text-sm font-bold text-gray-800 dark:text-gray-250">No Chat Selected</h3>
          <p className="text-xs text-gray-400 dark:text-gray-500 max-w-xs">Select a conversation from the active queue on the left to start responding.</p>
        </div>
      </div>
    )
  }

  const matchedCurrentStage = stages.find(s => 
    s.name === stage || 
    s.name === stage?.toLowerCase() || 
    s.id === stage || 
    s.label.toLowerCase() === stage?.toLowerCase()
  )
  const currentStageColorClass = matchedCurrentStage?.color || STAGE_COLORS[stage] || 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border border-gray-200/60 dark:border-gray-700/60'

  return (
    <div className="flex-1 flex flex-col bg-gray-50/50 dark:bg-gray-950 h-full min-h-0 overflow-hidden relative">
      <div className="sticky top-0 z-20 shrink-0 pt-safe px-2.5 md:px-5 py-2 md:py-3.5 border-b border-white/10 dark:border-gray-800/80 bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl flex items-center justify-between shadow-[0_4px_30px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_30px_rgba(0,0,0,0.1)] gap-1.5 md:gap-2">
        <div className="flex items-center gap-1.5 sm:gap-3.5 min-w-0 flex-1">
          {onBack && (
            <button
              onClick={onBack}
              className="p-1.5 -ml-1 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 md:hidden transition-all shrink-0 active:scale-95 cursor-pointer"
              title="Back to chat list"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          {/* Contact Profile Header: Clickable to view lead info like WhatsApp */}
          <div
            onClick={() => {
              if (onViewLead) onViewLead()
            }}
            className={`flex items-center gap-2 sm:gap-3.5 min-w-0 flex-1 ${onViewLead ? 'cursor-pointer active:opacity-75' : ''}`}
            title={onViewLead ? 'View contact profile' : undefined}
          >
            <div className="w-8 h-8 sm:w-11 sm:h-11 rounded-full bg-gradient-to-br from-emerald-400 via-teal-500 to-cyan-500 flex items-center justify-center text-white text-xs font-black shadow-md shadow-emerald-500/20 border border-white/30 dark:border-white/10 select-none shrink-0">
              {(conversation.name || conversation.phone_number || 'U').split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2)}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-xs sm:text-sm font-extrabold text-gray-900 dark:text-white leading-tight flex items-center gap-1.5 flex-wrap">
                {isEditingName ? (
                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="text"
                      value={editingNameValue}
                      onChange={(e) => setEditingNameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleSaveName()
                        } else if (e.key === 'Escape') {
                          setIsEditingName(false)
                        }
                      }}
                      autoFocus
                      className="px-2 py-0.5 text-xs font-bold bg-white dark:bg-gray-800 border border-emerald-500 rounded-lg text-gray-900 dark:text-white focus:outline-none shadow-xs"
                    />
                    <button
                      onClick={handleSaveName}
                      disabled={savingName}
                      className="p-1 rounded-md bg-emerald-500 hover:bg-emerald-600 text-white transition-colors disabled:opacity-50 cursor-pointer"
                      title="Save name"
                    >
                      {savingName ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    </button>
                    <button
                      onClick={() => setIsEditingName(false)}
                      className="p-1 rounded-md bg-gray-200 dark:bg-gray-800 hover:bg-gray-300 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 transition-colors cursor-pointer"
                      title="Cancel"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 group/name">
                    <span className="truncate hover:underline">{conversation.name}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setEditingNameValue(conversation.name || '')
                        setIsEditingName(true)
                      }}
                      className="p-1 rounded-md opacity-0 group-hover/name:opacity-100 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-emerald-500 transition-all cursor-pointer"
                      title="Rename lead"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  </div>
                )}
                {(() => {
                  const leadObj = Array.isArray((conversation as any).leads) ? (conversation as any).leads[0] : (conversation as any).leads || (conversation as any).lead || {}
                  const serial = formatLeadSerialNumber(leadObj.id || leadObj.serial_number ? leadObj : null)
                  if (!serial) return null
                  return (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60 shadow-2xs" title={`Lead #${serial}`}>
                      <span className="text-slate-400 dark:text-slate-500 font-normal">#</span>{serial}
                    </span>
                  )
                })()}
              <span className={`text-[9px] font-extrabold px-2 py-0.5 rounded-md uppercase tracking-wider ${
                conversation.platform === 'instagram'
                  ? 'bg-pink-100 text-pink-700 dark:bg-pink-950/50 dark:text-pink-300 border border-pink-200/50'
                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200/50'
              }`}>
                {conversation.platform || 'whatsapp'}
              </span>
              {/* Lead Source Badge Tag */}
              {(() => {
                const leadObj = Array.isArray((conversation as any).leads) ? (conversation as any).leads[0] : (conversation as any).leads || (conversation as any).lead || {}
                const meta = typeof leadObj?.metadata === 'object' ? leadObj.metadata : (typeof (conversation as any).metadata === 'object' ? (conversation as any).metadata : {})
                const src = String(leadObj?.source || meta?.source || (conversation as any).source || '').toLowerCase()
                if (!src) return null

                if (src.includes('bulk_import') || src.includes('bulk') || src.includes('import')) {
                  return (
                    <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 flex items-center gap-1">
                      📥 Bulk Import
                    </span>
                  )
                }
                if (src.includes('inbound') || src.includes('whatsapp')) {
                  return (
                    <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-1">
                      💬 Inbound
                    </span>
                  )
                }
                if (src.includes('google_maps') || src.includes('scraper')) {
                  return (
                    <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-800/60 flex items-center gap-1">
                      🗺️ Scraper
                    </span>
                  )
                }
                if (src.includes('manual')) {
                  return (
                    <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 flex items-center gap-1">
                      ✏️ Manual
                    </span>
                  )
                }
                return (
                  <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 capitalize">
                    📌 {src}
                  </span>
                )
              })()}
            </h2>
            <p className="text-[11px] text-gray-400 dark:text-gray-500 font-mono mt-0.5">{conversation.phone_number}</p>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {conversation.phone_number && (
            <Link
              href={`/leads?search=${encodeURIComponent(conversation.phone_number)}&open=1`}
              className="flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-xl text-[10px] sm:text-xs font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-all shadow-2xs shrink-0"
              title="Open this lead in CRM Portal"
            >
              <ExternalLink className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">CRM</span>
            </Link>
          )}
          {/* Stage Selector */}
          <div className={`flex items-center gap-1 px-1.5 py-1 sm:px-2.5 sm:py-1.5 rounded-xl transition-all shadow-2xs select-none ${currentStageColorClass}`}>
            <Tag className="w-3 h-3 sm:w-3.5 sm:h-3.5 opacity-80" />
            <select
              value={stage}
              onChange={(e) => handleStageChange(e.target.value)}
              disabled={savingStage}
              className="text-[9px] sm:text-[10px] uppercase font-bold tracking-wider px-0.5 bg-transparent border-0 focus:outline-none focus:ring-0 cursor-pointer disabled:opacity-50 text-inherit max-w-[85px] sm:max-w-none truncate"
            >
              {stages.map(s => (
                <option key={s.id || s.name} value={s.name} className="bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100">
                  {s.label.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          {/* AI Toggle */}
          <button
            onClick={toggleAI}
            className={`px-2 sm:px-3 py-1 sm:py-1.5 rounded-xl text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all duration-200 shadow-sm border flex items-center gap-1 sm:gap-1.5 cursor-pointer shrink-0 ${
              conversation.ai_mode 
                ? 'bg-emerald-500 text-white border-emerald-400 hover:bg-emerald-600 shadow-emerald-500/20' 
                : 'bg-amber-500 text-white border-amber-400 hover:bg-amber-600 shadow-amber-500/20'
            }`}
          >
            {conversation.ai_mode ? (
              <>
                <Bot className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                <span>AI</span>
              </>
            ) : (
              <>
                <User className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                <span>Manual</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Messages: WhatsApp Style Background */}
      <div 
        ref={messagesContainerRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5 space-y-3 bg-[#efeae2]/60 dark:bg-[#0b141a] touch-pan-y"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-6 h-6 text-emerald-500 animate-spin" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-400 text-xs gap-2 select-none">
            <MessageSquare className="w-8 h-8 opacity-20" />
            <p>No messages yet in this pipeline</p>
          </div>
        ) : (
          (() => {
            let lastDateStr = ''
            return messages.map((msg) => {
              const msgDate = new Date(msg.timestamp)
              const dateStr = msgDate.toDateString()
              const showSeparator = dateStr !== lastDateStr
              lastDateStr = dateStr

              return (
                <Fragment key={msg.id}>
                  {showSeparator && (
                    <div className="flex justify-center my-2.5 select-none">
                      <span className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300 bg-white/90 dark:bg-[#182229] border border-gray-200/80 dark:border-gray-800 rounded-lg shadow-xs">
                        {formatMessageDateSeparator(msg.timestamp)}
                      </span>
                    </div>
                  )}
                  <div
                    className={`flex items-center gap-1.5 ${msg.direction === 'outgoing' ? 'justify-end' : 'justify-start'} group/msg relative`}
                  >
                    {msg.direction === 'outgoing' && (
                      <div className="hidden sm:group-hover/msg:flex items-center gap-1 shrink-0 opacity-0 group-hover/msg:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setForwardingMsg({
                              id: msg.id,
                              text: msg.message || '',
                              mediaUrl: msg.media_url,
                              mediaType: msg.media_type,
                              filename: (msg as any).metadata?.filename
                            })
                          }}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-blue-500 hover:bg-blue-500/10 transition-all shrink-0 cursor-pointer border border-transparent hover:border-blue-500/20"
                          title="Forward message to multiple clients"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeleteConfirmMsgId(msg.id)
                          }}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-500/10 transition-all shrink-0 cursor-pointer border border-transparent hover:border-red-500/20"
                          title="Delete message from dashboard"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <div className={`max-w-[85%] sm:max-w-[72%] ${msg.direction === 'outgoing' ? 'order-2' : 'order-1'}`}>
                      <div
                        className={`px-3.5 py-2.5 shadow-xs text-[13.5px] leading-relaxed transition-all ${
                          msg.direction === 'outgoing'
                            ? 'bg-[#d9fdd3] dark:bg-[#005c4b] text-[#111b21] dark:text-[#e9edef] rounded-2xl rounded-tr-xs border border-emerald-500/15 dark:border-emerald-500/20'
                            : 'bg-white dark:bg-[#202c33] text-[#111b21] dark:text-[#e9edef] rounded-2xl rounded-tl-xs border border-gray-200/60 dark:border-gray-700/50'
                        }`}
                      >
                        {(() => {
                          const rawUrl = msg.media_url || ''
                          let url = rawUrl
                          if (rawUrl.includes('fbsbx.com') || rawUrl.includes('lookaside') || rawUrl.includes('jncmizoejeaclpnfxazg')) {
                            url = `/api/media-proxy?url=${encodeURIComponent(rawUrl)}${msg.id ? `&msg_id=${msg.id}` : ''}`
                          }

                          const type = msg.media_type || ''
                          const isVideo = type.startsWith('video') || /\.(mp4|webm|mov|mkv)($|\?)/i.test(rawUrl)
                          const isAudio = type.startsWith('audio') || /\.(mp3|wav|ogg|m4a)($|\?)/i.test(rawUrl)
                          const isDocument = type.includes('pdf') || type.includes('document') || type === 'document' || /\.(pdf|doc|docx|xls|xlsx|txt)($|\?)/i.test(rawUrl)
                          const isImage = !!url && !isVideo && !isAudio && !isDocument

                          return (
                            <>
                              {isImage && (
                                <img
                                  src={url}
                                  alt="Media attachment"
                                  className="rounded-xl mb-2 max-w-full h-auto max-h-96 border border-gray-100 dark:border-gray-800 cursor-pointer hover:opacity-95 transition-opacity"
                                  onClick={() => window.open(rawUrl || url, '_blank')}
                                  onError={(e) => {
                                    // Fallback to media-proxy if raw URL failed directly
                                    const img = e.currentTarget
                                    if (!img.src.includes('/api/media-proxy')) {
                                      img.src = `/api/media-proxy?url=${encodeURIComponent(rawUrl)}${msg.id ? `&msg_id=${msg.id}` : ''}`
                                    }
                                  }}
                                />
                              )}

                              {isVideo && (
                                <video
                                  controls
                                  src={url}
                                  className="rounded-xl mb-2 max-w-full max-h-72 border border-gray-100 dark:border-gray-800"
                                />
                              )}

                              {isAudio && (
                                <audio
                                  controls
                                  src={url}
                                  className="max-w-[200px] sm:max-w-[250px] mb-2 outline-none"
                                />
                              )}

                              {isDocument && (
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-3 p-3 mb-2 rounded-xl bg-slate-900/60 hover:bg-slate-900 border border-slate-700/60 text-white transition-all group"
                                >
                                  <div className="p-2.5 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30 shrink-0">
                                    <FileText className="w-5 h-5" />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs font-bold text-white truncate group-hover:underline">
                                      {(msg as any).metadata?.filename || url.split('/').pop()?.split('?')[0] || 'Document'}
                                    </p>
                                    <p className="text-[10px] text-amber-400 font-semibold uppercase mt-0.5">Click to view / download document</p>
                                  </div>
                                </a>
                              )}
                            </>
                          )
                        })()}

                        {(() => {
                          const msgText = msg.message?.trim() || ''
                          const isPlaceholder = !msgText || msgText === '[Message]'
                          const mediaPlaceholders = [
                            '[Received image]', '[Received audio]', '[Received document]', '[Received video]', '[Received sticker]', '[Sticker]',
                            '[Media attachment]', 'Media attachment', '[Image attachment]', 'Image attachment', '[Image sent ]', '[Image sent]',
                            'Image Attachment'
                          ]
                          const isMediaPlaceholder = mediaPlaceholders.some(p => msgText.toLowerCase().includes(p.toLowerCase()))

                          if (msg.media_url) {
                            if (msgText && !isMediaPlaceholder && !isPlaceholder) {
                              return <p className="whitespace-pre-wrap break-words mt-1">{msg.message}</p>
                            }
                            return null
                          }

                          if (isMediaPlaceholder || msg.media_type) {
                            const mediaKind = msg.media_type?.split('/')[0] || (msgText.toLowerCase().includes('image') ? 'image' : msgText.toLowerCase().includes('audio') ? 'audio' : msgText.toLowerCase().includes('video') ? 'video' : 'document')
                            return (
                              <div className="flex items-center gap-2.5 p-2 rounded-xl bg-slate-800/30 dark:bg-slate-900/50 border border-slate-700/40 my-0.5 select-none">
                                {mediaKind === 'image' && <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />}
                                {mediaKind === 'audio' && <Mic className="w-4 h-4 text-amber-400 shrink-0" />}
                                {mediaKind === 'video' && <Video className="w-4 h-4 text-blue-400 shrink-0" />}
                                {mediaKind === 'document' && <FileText className="w-4 h-4 text-amber-400 shrink-0" />}
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-bold capitalize text-slate-200">{mediaKind} Attachment</p>
                                  <p className="text-[10px] text-slate-400">Media file processing or unavailable</p>
                                </div>
                              </div>
                            )
                          }

                          if (isPlaceholder) {
                            return (
                              <p className="whitespace-pre-wrap break-words italic text-xs opacity-90 flex items-center gap-1.5 py-0.5">
                                <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                <span>{msg.direction === 'incoming' ? 'Incoming Message' : 'Outgoing Message'}</span>
                              </p>
                            )
                          }

                          return <p className="whitespace-pre-wrap break-words">{msg.message}</p>
                        })()}
                      </div>

                      <div className={`flex items-center gap-1 text-[10px] text-gray-400 mt-1.5 px-1 font-semibold tracking-wide ${msg.direction === 'outgoing' ? 'justify-end' : 'justify-start'}`}>
                        <span>{msgDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {msg.direction === 'outgoing' && (
                          <span className="ml-0.5">
                            {msg.pending ? (
                              <Clock className="w-3.5 h-3.5 text-gray-400 opacity-60" />
                            ) : msg.failed ? (
                              <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                            ) : msg.status === 'read' ? (
                              <CheckCheck className="w-3.5 h-3.5 text-blue-500" />
                            ) : msg.status === 'delivered' ? (
                              <CheckCheck className="w-3.5 h-3.5" />
                            ) : msg.status === 'failed' ? (
                              <X className="w-3.5 h-3.5 text-red-500" />
                            ) : (
                              <Check className="w-3 h-3" />
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                    {msg.direction === 'incoming' && (
                      <div className="hidden sm:group-hover/msg:flex items-center gap-1 shrink-0 opacity-0 group-hover/msg:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setForwardingMsg({
                              id: msg.id,
                              text: msg.message || '',
                              mediaUrl: msg.media_url,
                              mediaType: msg.media_type,
                              filename: (msg as any).metadata?.filename
                            })
                          }}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-blue-500 hover:bg-blue-500/10 transition-all shrink-0 cursor-pointer border border-transparent hover:border-blue-500/20"
                          title="Forward message to multiple clients"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeleteConfirmMsgId(msg.id)
                          }}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-500/10 transition-all shrink-0 cursor-pointer border border-transparent hover:border-red-500/20"
                          title="Delete message from dashboard"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </Fragment>
              )
            })
          })()
        )}

        {/* Confirm Delete Message Modal */}
        {deleteConfirmMsgId && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 select-none">
            <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 w-full max-w-xs shadow-2xl border border-gray-200 dark:border-gray-800">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">Delete Message?</h3>
                <button onClick={() => setDeleteConfirmMsgId(null)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded-lg">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-4 leading-relaxed">
                This message will be permanently deleted from your dashboard and database logs.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setDeleteConfirmMsgId(null)}
                  className="flex-1 px-3 py-2 text-xs font-semibold rounded-xl border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDeleteMessageConfirm}
                  disabled={deletingMsg}
                  className="flex-1 px-3 py-2 text-xs font-bold rounded-xl bg-red-500 hover:bg-red-600 text-white disabled:opacity-50 transition-colors shadow-sm"
                >
                  {deletingMsg ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Forward Message Modal */}
        {forwardingMsg && (
          <ForwardMessageModal
            messageData={forwardingMsg}
            onClose={() => setForwardingMsg(null)}
          />
        )}

        {/* Pending Scheduled Messages Banner */}
        {scheduledMsgs.length > 0 && (
          <div className="mx-5 my-2 p-3 rounded-2xl bg-amber-500/10 dark:bg-amber-950/30 border border-amber-500/20 text-amber-900 dark:text-amber-200 text-xs flex flex-col gap-2 shadow-xs">
            <div className="flex items-center justify-between font-bold">
              <span className="flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-amber-500" />
                <span>{scheduledMsgs.length} Scheduled Message{scheduledMsgs.length > 1 ? 's' : ''} Pending</span>
              </span>
            </div>
            <div className="space-y-1.5">
              {scheduledMsgs.map((sMsg) => (
                <div key={sMsg.id} className="flex items-center justify-between bg-white/80 dark:bg-gray-900/80 p-2.5 rounded-xl border border-amber-500/20 shadow-2xs">
                  <div className="min-w-0 flex-1 pr-2">
                    <p className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400">
                      Sends at: {new Date(sMsg.scheduled_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                    </p>
                    <p className="text-xs text-gray-700 dark:text-gray-300 truncate font-medium mt-0.5">
                      {sMsg.message || (sMsg.media_type ? '📎 Attachment' : 'Message')}
                    </p>
                  </div>
                  <button
                    onClick={async () => {
                      try {
                        const { data: { session } } = await supabase.auth.getSession()
                        await fetch(`/api/messages/schedule?id=${sMsg.id}`, {
                          method: 'DELETE',
                          headers: session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {}
                        })
                        fetchScheduledMessages()
                      } catch (e) {
                        console.error('Cancel schedule error:', e)
                      }
                    }}
                    className="p-1 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 cursor-pointer"
                    title="Cancel scheduled message"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div ref={bottomRef} aria-hidden="true" style={{ height: 1, flexShrink: 0 }} />
      </div>

      {/* Image Preview */}
      {imagePreview && !is24hExpired && (
        <div className="px-5 py-3 border-t border-gray-150 dark:border-gray-800/80 bg-gray-50 dark:bg-gray-900/60 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="relative shrink-0 select-none">
              <img
                src={imagePreview}
                alt="Preview"
                className="w-14 h-14 rounded-xl object-cover border-2 border-emerald-500 shadow-md"
              />

              <button
                onClick={handleRemoveImage}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 hover:bg-red-650 rounded-full flex items-center justify-center text-white shadow-sm transition-all duration-200"
              >
                <X className="w-3 h-3" />
              </button>
            </div>

            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-gray-900 dark:text-white truncate">{imageFile?.name}</p>
              <p className="text-[10px] text-gray-500 font-semibold uppercase mt-0.5">{(imageFile!.size / 1024).toFixed(1)} KB</p>
            </div>
          </div>
        </div>
      )}

      {/* Input Section */}
      <div className="sticky bottom-0 z-20 shrink-0 relative px-3 sm:px-5 py-2.5 sm:py-4 pb-safe bg-white/90 dark:bg-gray-950/90 backdrop-blur-xl border-t border-white/20 dark:border-gray-800/50">
        
        {/* Hidden File Inputs */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileSelect}
          accept="image/*"
          className="hidden"
        />
        <input
          type="file"
          ref={docInputRef}
          onChange={handleDocumentSelect}
          accept=".pdf,.doc,.docx,.xls,.xlsx,.txt"
          className="hidden"
        />
        <input
          type="file"
          ref={videoInputRef}
          onChange={handleVideoSelect}
          accept="video/*"
          className="hidden"
        />

        {/* Floating '/' Canned Replies Popover Menu (Matching Screenshot 2) */}
        {showCannedMenu && filteredCannedReplies.length > 0 && (
          <div className="absolute bottom-full left-5 right-5 mb-3 bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden max-h-64 overflow-y-auto z-40 animate-in slide-in-from-bottom-2 duration-150">
            <div className="px-3 py-2 border-b border-slate-800/80 bg-slate-950/80 flex items-center justify-between text-[11px] font-bold text-slate-400">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                <span>Quick Canned Replies (Type / to filter)</span>
              </div>
              <span>{filteredCannedReplies.length} available</span>
            </div>
            <div className="p-1.5 space-y-1">
              {filteredCannedReplies.map((item, idx) => {
                const isSelected = idx === selectedCannedIdx
                return (
                  <button
                    key={item.id || item.shortcut + idx}
                    type="button"
                    onClick={() => handleSelectCannedReply(item)}
                    onMouseEnter={() => setSelectedCannedIdx(idx)}
                    className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between transition-all ${
                      isSelected
                        ? 'bg-emerald-500/15 border border-emerald-500/40 text-white'
                        : 'text-slate-300 hover:bg-slate-800/60 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {/* WhatsApp Icon */}
                      <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 shrink-0">
                        <MessageCircle className="w-4 h-4" />
                      </div>
                      <div className="truncate">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs text-white">/{item.shortcut}</span>
                          <span className="text-xs text-slate-400 truncate">{item.title}</span>
                        </div>
                        {item.content && (
                          <p className="text-[11px] text-slate-400 truncate max-w-md">{item.content}</p>
                        )}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 text-[9px] font-bold uppercase rounded-md bg-slate-800 text-slate-400 border border-slate-700 shrink-0">
                      {item.type === 'location' ? 'LOCATION' : item.media_url ? 'CANNED' : 'QUICK'}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* WhatsApp Attachment Popover Menu (Matching Screenshot 1) */}
        {showAttachmentMenu && (
          <div className="absolute bottom-full left-5 mb-3 bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-2 z-40 w-56 animate-in fade-in duration-150">
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu(false)
                  setShowTemplateModal(true)
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold text-white hover:bg-slate-800 flex items-center gap-3 transition-colors"
              >
                <FileText className="w-4 h-4 text-emerald-400" />
                <span>Template</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu(false)
                  setShowProductModal(true)
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold text-white hover:bg-slate-800 flex items-center gap-3 transition-colors"
              >
                <Package className="w-4 h-4 text-teal-400" />
                <span>Product</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu(false)
                  fileInputRef.current?.click()
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold text-white hover:bg-slate-800 flex items-center gap-3 transition-colors"
              >
                <ImageIcon className="w-4 h-4 text-blue-400" />
                <span>Image</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu(false)
                  videoInputRef.current?.click()
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold text-white hover:bg-slate-800 flex items-center gap-3 transition-colors"
              >
                <Video className="w-4 h-4 text-purple-400" />
                <span>Video</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu(false)
                  docInputRef.current?.click()
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold text-white hover:bg-slate-800 flex items-center gap-3 transition-colors"
              >
                <FileText className="w-4 h-4 text-amber-400" />
                <span>Document</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu(false)
                  startRecording()
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold text-white hover:bg-slate-800 flex items-center gap-3 transition-colors"
              >
                <Headphones className="w-4 h-4 text-pink-400" />
                <span>Audio</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu(false)
                  setShowLocationModal(true)
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold text-white hover:bg-slate-800 flex items-center gap-3 transition-colors"
              >
                <MapPin className="w-4 h-4 text-red-400" />
                <span>Location</span>
              </button>
            </div>
          </div>
        )}

        {(() => {
          if (isCheckingWindow) {
            return (
              <div className="flex items-center justify-center gap-2 p-3.5 bg-gray-50/90 dark:bg-gray-900/60 border border-gray-200/70 dark:border-gray-800 rounded-2xl text-xs font-medium text-gray-500 dark:text-gray-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                <span>Checking 24-hour messaging window...</span>
              </div>
            )
          }

          if (is24hExpired) {
            const leadObj = Array.isArray((conversation as any)?.leads)
              ? (conversation as any).leads[0]
              : (conversation as any)?.leads || (conversation as any)?.lead || {}
            const meta =
              leadObj?.metadata && typeof leadObj.metadata === 'object'
                ? leadObj.metadata
                : (conversation as any)?.metadata && typeof (conversation as any).metadata === 'object'
                ? (conversation as any).metadata
                : {}
            const src = String(leadObj?.source || meta?.source || (conversation as any)?.source || '').toLowerCase()
            const isBulkImport = src.includes('bulk_import') || src.includes('bulk') || src.includes('import')
            const isNeverReplied = !windowStatus.hasEverReceivedIncoming
            const isNewBulkLead = isBulkImport && isNeverReplied

            return (
              <div className="flex flex-col sm:flex-row items-center justify-between p-4 bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/60 rounded-2xl gap-3">
                <div className="text-center sm:text-left">
                  <span className="text-sm font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5 justify-center sm:justify-start">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>
                      {isNewBulkLead
                        ? 'Bulk Import Lead (Template Required)'
                        : isNeverReplied
                        ? '24-Hour Window Closed (Template Required)'
                        : '24-Hour Messaging Window Expired'}
                    </span>
                  </span>
                  <span className="text-xs font-medium text-amber-700/90 dark:text-amber-400/90 mt-0.5 block">
                    {isNewBulkLead
                      ? 'Meta WhatsApp policy requires an approved Template Message to initiate contact with newly imported bulk leads.'
                      : isNeverReplied
                      ? 'This contact has not replied yet. Send an approved Template Message to start the conversation.'
                      : 'Freeform text messages are blocked by Meta. Send an approved Template Message to re-open the 24h window.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTemplateModal(true)}
                  className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-2 shadow-lg shadow-emerald-500/20 shrink-0 transition-all cursor-pointer active:scale-95"
                >
                  <FileText className="w-4 h-4" />
                  <span>Send Template</span>
                </button>
              </div>
            )
          }

          return (
            <>
              {!isInstagramConv && windowStatus.isActive && (
                <div className="flex justify-between items-center mb-2 px-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>24h Window Active</span>
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowTemplateModal(true)}
                      className="text-[11px] font-bold text-emerald-500 hover:text-emerald-400 flex items-center gap-1 hover:underline cursor-pointer"
                    >
                      <FileText className="w-3 h-3" />
                      <span>Send Template</span>
                    </button>
                    <span
                      className={`text-[10px] font-bold ${
                        windowStatus.isExpiringSoon ? 'text-red-500 animate-pulse' : 'text-gray-500 dark:text-gray-400'
                      }`}
                    >
                      {windowStatus.formattedRemaining}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 bg-white/80 dark:bg-gray-900/80 backdrop-blur-lg border border-gray-200/60 dark:border-gray-700/60 rounded-full p-2 shadow-[0_4px_20px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.2)] transition-all focus-within:ring-2 focus-within:ring-emerald-500/50 focus-within:bg-white dark:focus-within:bg-gray-900 focus-within:border-emerald-500/30 focus-within:shadow-[0_8px_30px_rgba(16,185,129,0.15)]">
                
                {/* Paperclip Attachment Menu Trigger (Matching Screenshot 1) */}
                <button
                  type="button"
                  onClick={() => setShowAttachmentMenu(!showAttachmentMenu)}
                  disabled={uploading || sending || !!imageFile}
                  className={`p-2.5 rounded-full text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50 transition-all shrink-0 ${
                    showAttachmentMenu ? 'bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20' : 'bg-transparent'
                  }`}
                  title="Attachment Options"
                >
                  <Paperclip className="w-4.5 h-4.5" />
                </button>

                {audioPreview ? (
                  <div className="flex-1 flex items-center gap-3 px-2 py-1 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl overflow-hidden">
                    <button
                      onClick={() => setAudioPreview(null)}
                      disabled={sending || uploading}
                      className="p-1.5 rounded-lg bg-red-100 hover:bg-red-200 dark:bg-red-900/40 dark:hover:bg-red-800/60 text-red-600 dark:text-red-400 transition-colors shrink-0"
                      title="Discard Recording"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <div className="flex-1 min-w-0 flex items-center h-8">
                      <audio controls src={audioPreview.url} className="w-full h-8" />
                    </div>
                    <button
                      onClick={async () => {
                        await handleSendAudio(audioPreview.file)
                        setAudioPreview(null)
                      }}
                      disabled={sending || uploading}
                      className="p-1.5 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs transition-colors shrink-0 flex items-center gap-2"
                    >
                      {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      <span>Send</span>
                    </button>
                  </div>
                ) : isRecording ? (
                  <div className="flex-1 flex items-center gap-3 px-2 py-1 bg-red-50 dark:bg-red-900/20 rounded-xl">
                    <div className="w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse shadow-[0_0_8px_rgba(239,68,68,0.6)]" />
                    <span className="text-sm font-medium text-red-600 dark:text-red-400">
                      Recording... {Math.floor(recordingTime / 60)}:{(recordingTime % 60).toString().padStart(2, '0')}
                    </span>
                    <div className="flex-1" />
                    <button
                      onClick={stopRecording}
                      className="p-1.5 rounded-lg bg-red-100 hover:bg-red-200 dark:bg-red-900/40 dark:hover:bg-red-800/60 text-red-600 dark:text-red-400 transition-colors"
                    >
                      <Square className="w-4 h-4 fill-current" />
                    </button>
                  </div>
                ) : (
                  <>
                    <textarea
                      value={input}
                      onChange={handleInputChange}
                      onKeyDown={handleKeyDown}
                      placeholder="Type a message or / for Canned Replies..."
                      rows={1}
                      className="flex-1 bg-transparent text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none resize-none leading-relaxed px-2 py-1"
                      style={{ minHeight: '32px', maxHeight: '120px' }}
                    />

                    {!input.trim() && !imageFile && (
                      <button
                        onClick={startRecording}
                        disabled={sending || uploading}
                        className="p-2 rounded-xl bg-white dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-750 hover:text-emerald-500 disabled:opacity-50 border border-gray-150 dark:border-gray-700/50 shadow-sm transition-colors shrink-0"
                        title="Record Voice Note"
                      >
                        <Mic className="w-4 h-4" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowScheduleModal(true)}
                      disabled={(!input.trim() && !imageFile) || sending || uploading}
                      className="p-2.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-40 border border-amber-200/50 dark:border-amber-800/50 transition-all shrink-0 cursor-pointer shadow-2xs"
                      title="Schedule message for future delivery"
                    >
                      <Clock className="w-4 h-4" />
                    </button>

                    <button
                      onClick={handleSend}
                      disabled={(!input.trim() && !imageFile) || sending || uploading}
                      className="p-3 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 text-white hover:from-emerald-400 hover:to-teal-400 active:scale-95 disabled:opacity-50 disabled:scale-100 disabled:cursor-not-allowed shadow-md shadow-emerald-500/20 transition-all shrink-0 ml-1 cursor-pointer"
                    >
                      {uploading ? (
                        <Loader2 className="w-4.5 h-4.5 animate-spin" />
                      ) : (
                        <Send className="w-4.5 h-4.5" />
                      )}
                    </button>
                  </>
                )}
              </div>
            </>
          )
        })()}
      </div>

      {/* Template Picker Modal */}
      <TemplatePickerModal
        isOpen={showTemplateModal}
        onClose={() => setShowTemplateModal(false)}
        onSendTemplate={handleSendTemplate}
      />

      {/* Location Picker Modal */}
      <LocationPickerModal
        isOpen={showLocationModal}
        onClose={() => setShowLocationModal(false)}
        onSendLocation={handleSendLocation}
      />

      {/* Product Picker Modal */}
      <ProductPickerModal
        isOpen={showProductModal}
        onClose={() => setShowProductModal(false)}
        onSendProduct={handleSendProduct}
      />

      {/* Schedule Message Modal */}
      <ScheduleMessageModal
        isOpen={showScheduleModal}
        onClose={() => setShowScheduleModal(false)}
        conversation={conversation}
        inputMessage={input}
        imageFile={imageFile}
        onSuccess={() => {
          setShowScheduleModal(false)
          setInput('')
          handleRemoveImage()
          fetchScheduledMessages()
        }}
      />
    </div>
  )
}

function ScheduleMessageModal({
  isOpen,
  onClose,
  conversation,
  inputMessage,
  imageFile,
  onSuccess
}: {
  isOpen: boolean
  onClose: () => void
  conversation: Conversation
  inputMessage: string
  imageFile: File | null
  onSuccess: () => void
}) {
  const { profile } = useOrg()
  const [scheduledDateTime, setScheduledDateTime] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (isOpen) {
      // Default to +30 minutes in local datetime-local format
      const in30Mins = new Date(Date.now() + 30 * 60 * 1000)
      const year = in30Mins.getFullYear()
      const month = String(in30Mins.getMonth() + 1).padStart(2, '0')
      const day = String(in30Mins.getDate()).padStart(2, '0')
      const hours = String(in30Mins.getHours()).padStart(2, '0')
      const mins = String(in30Mins.getMinutes()).padStart(2, '0')
      setScheduledDateTime(`${year}-${month}-${day}T${hours}:${mins}`)
      setError('')
    }
  }, [isOpen])

  if (!isOpen) return null

  const handlePreset = (minutesAhead: number) => {
    const target = new Date(Date.now() + minutesAhead * 60 * 1000)
    const year = target.getFullYear()
    const month = String(target.getMonth() + 1).padStart(2, '0')
    const day = String(target.getDate()).padStart(2, '0')
    const hours = String(target.getHours()).padStart(2, '0')
    const mins = String(target.getMinutes()).padStart(2, '0')
    setScheduledDateTime(`${year}-${month}-${day}T${hours}:${mins}`)
  }

  const handleTomorrowMorning = () => {
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(9, 0, 0, 0)
    const year = tomorrow.getFullYear()
    const month = String(tomorrow.getMonth() + 1).padStart(2, '0')
    const day = String(tomorrow.getDate()).padStart(2, '0')
    setScheduledDateTime(`${year}-${month}-${day}T09:00`)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!scheduledDateTime) {
      setError('Please select date and time.')
      return
    }

    const targetTs = new Date(scheduledDateTime).getTime()
    if (targetTs <= Date.now() + 5000) {
      setError('Scheduled time must be in the future.')
      return
    }

    setSubmitting(true)
    setError('')

    try {
      let uploadedMediaUrl: string | null = null
      let uploadedMediaType: string | null = null

      if (imageFile) {
        const formData = new FormData()
        formData.append('file', imageFile)
        const uploadRes = await fetchWithAuth('/api/upload', {
          method: 'POST',
          body: formData
        })
        if (!uploadRes.ok) throw new Error('Failed to upload image')
        const uploadData = await uploadRes.json()
        uploadedMediaUrl = uploadData.url
        uploadedMediaType = imageFile.type
      }

      const res = await fetchWithAuth('/api/messages/schedule', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          conversation_id: conversation.id,
          phone_number: conversation.phone_number,
          message: inputMessage.trim(),
          media_url: uploadedMediaUrl,
          media_type: uploadedMediaType,
          filename: imageFile?.name || null,
          scheduled_at: new Date(scheduledDateTime).toISOString()
        })
      })

      const resData = await res.json()
      if (!res.ok) throw new Error(resData.error || 'Failed to schedule message')

      onSuccess()
    } catch (err: any) {
      setError(err?.message || 'An error occurred while scheduling')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 select-none">
      <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden border border-gray-100 dark:border-gray-800">
        <div className="px-5 py-3.5 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between bg-amber-500 text-white">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4" />
            <h3 className="text-sm font-extrabold text-white">Schedule Message</h3>
          </div>
          <button type="button" onClick={onClose} className="text-amber-100 hover:text-white transition-colors p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-2.5 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-xl text-xs font-semibold border border-red-100 dark:border-red-900/40">
              ⚠️ {error}
            </div>
          )}

          {/* Preview Box */}
          <div className="p-3 bg-gray-50 dark:bg-gray-800/60 rounded-xl border border-gray-200/60 dark:border-gray-700/60">
            <p className="text-[10px] font-extrabold uppercase text-gray-400 mb-1">Message Preview:</p>
            <p className="text-xs text-gray-800 dark:text-gray-200 line-clamp-3 font-medium">
              {inputMessage || (imageFile ? `📎 Image: ${imageFile.name}` : 'No text')}
            </p>
          </div>

          {/* Quick Presets */}
          <div>
            <p className="text-[10px] font-bold text-gray-700 dark:text-gray-300 mb-1.5 uppercase tracking-wider">
              Quick Presets
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => handlePreset(15)}
                className="px-2 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-gray-700 dark:text-gray-200 text-[10px] font-bold transition-colors cursor-pointer"
              >
                +15 mins
              </button>
              <button
                type="button"
                onClick={() => handlePreset(60)}
                className="px-2 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-gray-700 dark:text-gray-200 text-[10px] font-bold transition-colors cursor-pointer"
              >
                +1 hour
              </button>
              <button
                type="button"
                onClick={handleTomorrowMorning}
                className="px-2 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-gray-700 dark:text-gray-200 text-[10px] font-bold transition-colors cursor-pointer"
              >
                Tomorrow 9AM
              </button>
            </div>
          </div>

          {/* Target Date & Time */}
          <div>
            <label className="block text-[10px] font-bold text-gray-700 dark:text-gray-300 mb-1 uppercase tracking-wider">
              Custom Date & Time *
            </label>
            <input
              type="datetime-local"
              required
              value={scheduledDateTime}
              onChange={(e) => setScheduledDateTime(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {/* Buttons */}
          <div className="flex gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 font-bold text-xs hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs disabled:opacity-50 transition-colors shadow-md shadow-amber-500/20 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <>
                  <Clock className="w-3.5 h-3.5" />
                  <span>Confirm Schedule</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
