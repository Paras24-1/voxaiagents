'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { supabase, fetchWithAuth } from '@/lib/supabaseClient'
import { Conversation, Message } from '@/types'
import { canMarkConversationRead, isEmployeeOnlyReadOrg } from '@/lib/constants'

// ----------------------------------------------------------------
// useConversations — fetches + subscribes to all conversations
// ----------------------------------------------------------------
export function useConversations(filters: {
  search?: string
  stage?: string
  unread?: boolean
  assignFilter?: string
  category?: string
  userId?: string
  isAdmin?: boolean
  userRole?: string
  selectedId?: string | null
  orgId?: string
  showAllLeads?: boolean
} = {}) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [loading, setLoading] = useState(true)
  const [hasMore, setHasMore] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [totalCount, setTotalCount] = useState<number | null>(null)
  const [orgId, setOrgId] = useState<string | null>(null)
  const tokenRef = useRef<string | null>(null)
  const selectedIdRef = useRef<string | null>(filters.selectedId || null)
  const conversationsRef = useRef<Conversation[]>([])
  conversationsRef.current = conversations
  const requestIdRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)

  // Persist read IDs/phones in sessionStorage so they survive page refresh
  const readIdsRef = useRef<Set<string>>((() => {
    if (typeof window === 'undefined') return new Set<string>()
    try {
      const saved = sessionStorage.getItem('chat_read_ids')
      return new Set<string>(saved ? JSON.parse(saved) : [])
    } catch { return new Set<string>() }
  })())
  const readPhonesRef = useRef<Set<string>>((() => {
    if (typeof window === 'undefined') return new Set<string>()
    try {
      const saved = sessionStorage.getItem('chat_read_phones')
      return new Set<string>(saved ? JSON.parse(saved) : [])
    } catch { return new Set<string>() }
  })())

  const persistReadState = useCallback(() => {
    if (typeof window === 'undefined') return
    try {
      // Keep only last 200 ids/phones to prevent unbounded growth
      const ids = Array.from(readIdsRef.current).slice(-200)
      const phones = Array.from(readPhonesRef.current).slice(-200)
      sessionStorage.setItem('chat_read_ids', JSON.stringify(ids))
      sessionStorage.setItem('chat_read_phones', JSON.stringify(phones))
    } catch {}
  }, [])

  const markAsRead = useCallback(async (conversationId: string) => {
    if (!conversationId) return

    const effectiveOrgId = filters.orgId || orgId
    const isEmployeeOnlyOrg = isEmployeeOnlyReadOrg(effectiveOrgId)

    // In employee-only read orgs (Bridal Tassel), admins/owners and unassigned users cannot mark chats seen
    if (isEmployeeOnlyOrg && (filters.userRole === 'owner' || filters.userRole === 'admin')) {
      return
    }

    let canMark = true
    if (isEmployeeOnlyOrg) {
      const target = conversationsRef.current.find(c => c.id === conversationId)
      if (target && !canMarkConversationRead({
        orgId: effectiveOrgId,
        role: filters.userRole,
        userId: filters.userId,
        assignedTo: target.assigned_to,
      })) {
        canMark = false
      }
    }
    if (!canMark) return

    readIdsRef.current.add(conversationId)

    // Optimistic update (both ID and phone variants) — skip new array allocation if already 0
    setConversations(prev => {
      const target = prev.find(c => c.id === conversationId)
      const targetPhone = target?.phone_number ? target.phone_number.replace(/\D/g, '').slice(-10) : ''
      if (targetPhone) readPhonesRef.current.add(targetPhone)
      persistReadState()

      let changed = false
      const next = prev.map(c => {
        const matchesId = c.id === conversationId
        const matchesPhone = Boolean(targetPhone && c.phone_number && c.phone_number.replace(/\D/g, '').slice(-10) === targetPhone)
        if ((matchesId || matchesPhone) && c.unread_count !== 0) {
          changed = true
          return { ...c, unread_count: 0 }
        }
        return c
      })
      return changed ? next : prev
    })

    // DB update — use the messages API which also clears unread in DB
    try {
      await fetchWithAuth(`/api/conversations/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unread_count: 0 })
      })
    } catch (err) {
      console.error('Failed to mark conversation as read:', err)
    }
  }, [persistReadState, filters.orgId, orgId, filters.userRole, filters.userId])

  const markAllAsRead = useCallback(async () => {
    const effectiveOrgId = filters.orgId || orgId
    if (isEmployeeOnlyReadOrg(effectiveOrgId) && (filters.userRole === 'owner' || filters.userRole === 'admin')) {
      return
    }

    // Optimistically clear all unread
    setConversations(prev => {
      prev.forEach(c => {
        readIdsRef.current.add(c.id)
        if (c.phone_number) {
          const p = c.phone_number.replace(/\D/g, '').slice(-10)
          if (p) readPhonesRef.current.add(p)
        }
      })
      persistReadState()
      return prev.map(c => ({ ...c, unread_count: 0 }))
    })

    try {
      await fetchWithAuth('/api/conversations/mark-all-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      })
    } catch (err) {
      console.error('Failed to mark all conversations as read:', err)
    }
  }, [persistReadState, filters.orgId, orgId, filters.userRole])

  useEffect(() => {
    selectedIdRef.current = filters.selectedId || null
    const effectiveOrgId = filters.orgId || orgId
    if (filters.selectedId && !(isEmployeeOnlyReadOrg(effectiveOrgId) && (filters.userRole === 'owner' || filters.userRole === 'admin'))) {
      readIdsRef.current.add(filters.selectedId)
      persistReadState()
      markAsRead(filters.selectedId)
    }
  }, [filters.selectedId, filters.orgId, orgId, filters.userRole, markAsRead, persistReadState])

  const fetchConversations = useCallback(async (showLoading = true) => {
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    const reqId = ++requestIdRef.current

    if (showLoading) {
      setLoading(true)
      setHasMore(true)
    }

    const params = new URLSearchParams()
    if (filters.search)   params.set('search',   filters.search)
    if (filters.stage)    params.set('stage',    filters.stage)
    if (filters.unread)   params.set('unread',   'true')
    if (filters.category) params.set('category', filters.category)

    if (filters.userRole === 'employee' && filters.userId && !filters.showAllLeads) {
      params.set('assigned_to', filters.userId)
    } else if (
      (filters.userRole === 'admin' || filters.userRole === 'owner') &&
      filters.assignFilter &&
      filters.assignFilter !== 'all'
    ) {
      params.set('assign_filter', filters.assignFilter)
    }

    params.set('limit', '300')
    params.set('offset', '0')
    params.append('_t', Date.now().toString())

    try {
      const res = await fetchWithAuth(`/api/conversations?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal
      })
      if (reqId !== requestIdRef.current) return
      if (res.status === 401 || !res.ok) {
        return
      }

      const countHeader = res.headers.get('X-Total-Count')
      if (countHeader) {
        const parsedCount = parseInt(countHeader, 10)
        if (!isNaN(parsedCount)) setTotalCount(parsedCount)
      }

      const data = await res.json()
      if (reqId !== requestIdRef.current) return

      if (Array.isArray(data)) {
        if (data.length < 300) {
          setHasMore(false)
        } else {
          setHasMore(true)
        }
        const normalized = data.map(c => {
          const allowMark = canMarkConversationRead({
            orgId: filters.orgId || c.org_id || orgId,
            role: filters.userRole,
            userId: filters.userId,
            assignedTo: c.assigned_to,
          })
          if (!allowMark) return c

          const cleanP = (c.phone_number || '').replace(/\D/g, '').slice(-10)
          const isRead = 
            readIdsRef.current.has(c.id) || 
            (cleanP && readPhonesRef.current.has(cleanP)) ||
            (selectedIdRef.current && c.id === selectedIdRef.current)
          
          if (isRead) {
            return { ...c, unread_count: 0 }
          }
          return c
        })
        if (showLoading) {
          setConversations(normalized)
        } else {
          setConversations(prev => {
            // If within first page (<= 300 items), replace directly so new conversations appear at top immediately
            if (prev.length <= 300) {
              return normalized
            }
            const map = new Map(prev.map(c => [c.id, c]))
            normalized.forEach(c => map.set(c.id, c))
            return Array.from(map.values()).sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
          })
        }
        if (data.length > 0 && data[0].org_id) setOrgId(data[0].org_id)
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return
      console.error('Failed to fetch conversations:', err)
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [filters.search, filters.stage, filters.unread, filters.assignFilter, filters.category, filters.userId, filters.userRole, filters.showAllLeads])

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || loading) return
    const reqId = requestIdRef.current
    setLoadingMore(true)

    const offset = conversations.length
    const params = new URLSearchParams()
    if (filters.search)   params.set('search',   filters.search)
    if (filters.stage)    params.set('stage',    filters.stage)
    if (filters.unread)   params.set('unread',   'true')
    if (filters.category) params.set('category', filters.category)

    if (filters.userRole === 'employee' && filters.userId && !filters.showAllLeads) {
      params.set('assigned_to', filters.userId)
    } else if (
      (filters.userRole === 'admin' || filters.userRole === 'owner') &&
      filters.assignFilter &&
      filters.assignFilter !== 'all'
    ) {
      params.set('assign_filter', filters.assignFilter)
    }

    params.set('limit', '300')
    params.set('offset', offset.toString())
    params.append('_t', Date.now().toString())

    try {
      const res = await fetchWithAuth(`/api/conversations?${params.toString()}`, {
        cache: 'no-store'
      })
      if (res.status === 401) {
        setLoadingMore(false)
        return
      }
      const data = await res.json()
      if (reqId !== requestIdRef.current) return
      if (Array.isArray(data)) {
        if (data.length < 300) {
          setHasMore(false)
        }
        if (data.length > 0) {
          const toReZeroInDB: string[] = []
          const normalized = data.map(c => {
            const cleanP = (c.phone_number || '').replace(/\D/g, '').slice(-10)
            const isRead = 
              readIdsRef.current.has(c.id) || 
              (cleanP && readPhonesRef.current.has(cleanP)) ||
              (selectedIdRef.current && c.id === selectedIdRef.current)
            
            if (isRead) {
              return { ...c, unread_count: 0 }
            }
            return c
          })

          setConversations(prev => {
            const existingIds = new Set(prev.map(c => c.id))
            const newConvs = normalized.filter(c => !existingIds.has(c.id))
            return [...prev, ...newConvs]
          })
        }
      }
    } catch (err) {
      console.error('Failed to load more conversations:', err)
    } finally {
      setLoadingMore(false)
    }
  }, [loadingMore, hasMore, loading, conversations.length, filters.search, filters.stage, filters.unread, filters.assignFilter, filters.userId, filters.userRole])

  useEffect(() => {
    fetchConversations()
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [fetchConversations])

  // Active polling + focus & visibility listeners to ensure conversations auto-refresh live
  useEffect(() => {
    const handleRefresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      fetchConversations(false)
    }

    const interval = setInterval(handleRefresh, 45000)
    window.addEventListener('focus', handleRefresh)
    document.addEventListener('visibilitychange', handleRefresh)
    window.addEventListener('refresh-conversations', handleRefresh)

    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', handleRefresh)
      document.removeEventListener('visibilitychange', handleRefresh)
      window.removeEventListener('refresh-conversations', handleRefresh)
    }
  }, [fetchConversations])

  useEffect(() => {
    const handleLocalUpdate = (e: any) => {
      const updatedConv = e.detail
      if (!updatedConv || !updatedConv.id) return
      if (updatedConv.unread_count === 0) {
        readIdsRef.current.add(updatedConv.id)
        if (updatedConv.phone_number) {
          const p = updatedConv.phone_number.replace(/\D/g, '').slice(-10)
          if (p) readPhonesRef.current.add(p)
        }
        persistReadState()
      }
      setConversations(prev => {
        const list = prev.map(c => c.id === updatedConv.id ? { ...c, ...updatedConv } : c)
        return [...list].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      })
    }
    window.addEventListener('update-conversation', handleLocalUpdate)
    return () => window.removeEventListener('update-conversation', handleLocalUpdate)
  }, [persistReadState])

  // Realtime subscription filtered to this org only
  useEffect(() => {
    if (!orgId) return

    const channel = supabase
      .channel(`conversations-changes-${orgId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'conversations',
        filter: `org_id=eq.${orgId}`
      },
        (payload) => {
          const isStaffEmployee = filters.userRole && filters.userRole !== 'admin' && filters.userRole !== 'owner'
          
          if (payload.eventType === 'INSERT') {
            const newConv = payload.new as Conversation
            if (isStaffEmployee && filters.userId && newConv.assigned_to !== filters.userId) {
              return
            }
            setConversations(prev => {
              if (prev.some(c => c.id === newConv.id)) return prev
              return [newConv, ...prev]
            })
          } else if (payload.eventType === 'UPDATE') {
            const updatedConv = payload.new as Conversation
            if (isStaffEmployee && !filters.showAllLeads && filters.userId && updatedConv.assigned_to !== filters.userId) {
              setConversations(prev => prev.filter(c => c.id !== updatedConv.id))
              return
            }
            const allowMark = canMarkConversationRead({
              orgId: filters.orgId || updatedConv.org_id || orgId,
              role: filters.userRole,
              userId: filters.userId,
              assignedTo: updatedConv.assigned_to,
            })
            const cleanP = (updatedConv.phone_number || '').replace(/\D/g, '').slice(-10)
            const isRead = allowMark && (
              updatedConv.id === selectedIdRef.current || 
              readIdsRef.current.has(updatedConv.id) ||
              (cleanP && readPhonesRef.current.has(cleanP))
            )

            if (isRead) {
              const previousUnread = updatedConv.unread_count
              updatedConv.unread_count = 0
              if (previousUnread > 0) {
                markAsRead(updatedConv.id)
              }
            }
            setConversations(prev => {
              const list = prev.map(c => {
                if (c.id === updatedConv.id) {
                  return { 
                    ...c, 
                    ...updatedConv,
                    unread_count: isRead ? 0 : updatedConv.unread_count,
                    lead_type: c.lead_type ?? updatedConv.lead_type,
                    category: (c as any).category ?? (updatedConv as any).category
                  }
                }
                return c
              })
              return [...list].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
            })
          } else if (payload.eventType === 'DELETE') {
            const oldConv = payload.old as Conversation
            setConversations(prev => prev.filter(c => c.id !== oldConv.id))
          }
        }
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [orgId, filters.userRole, filters.userId, markAsRead])

  return { conversations, loading, hasMore, loadingMore, totalCount, loadMore, refetch: fetchConversations, markAsRead, markAllAsRead }
}


// ----------------------------------------------------------------
// useMessages — fetches + subscribes to conversation messages
// ----------------------------------------------------------------
export function useMessages(conversationId: string | null) {
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(false)

  const bottomRef = useRef<HTMLDivElement>(null)

  const isMatchingOptimistic = (pendingMsg: Message, realMsg: Message) => {
    if (!pendingMsg.pending || pendingMsg.direction !== realMsg.direction) return false
    if ((pendingMsg.message || '') !== (realMsg.message || '')) return false
    if ((pendingMsg.media_url || null) !== (realMsg.media_url || null)) return false
    const t1 = new Date(pendingMsg.timestamp).getTime()
    const t2 = new Date(realMsg.timestamp).getTime()
    return Math.abs(t2 - t1) < 60_000
  }

  const addOptimisticMessage = useCallback((msg: Message) => {
    setMessages(prev => [...prev, msg])
  }, [])

  const reconcileOptimisticMessage = useCallback((tempId: string, confirmedMsg: Message | null) => {
    setMessages(prev => {
      if (!confirmedMsg) {
        return prev.map(m => m.id === tempId ? { ...m, failed: true, pending: false } : m)
      }
      // If Realtime INSERT already added confirmedMsg, drop the temp optimistic copy instead of duplicating
      const alreadyExists = prev.some(m => m.id === confirmedMsg.id)
      if (alreadyExists) {
        return prev.filter(m => m.id !== tempId)
      }
      return prev.map(m => m.id === tempId ? { ...confirmedMsg, pending: false } : m)
    })
  }, [])

  const fetchMessages = useCallback(async (showLoading = true) => {
    if (!conversationId) return

    try {
      if (showLoading) setLoading(true)

      const {
        data: { session },
      } = await supabase.auth.getSession()

      const res = await fetchWithAuth(
        `/api/messages?conversation_id=${conversationId}&_t=${Date.now()}`,
        { cache: 'no-store' }
      )

      const data = await res.json()
      if (Array.isArray(data)) {
        setMessages(prev => {
          // Merge by ID
          const existingMap = new Map(prev.map(m => [m.id, m]))
          // Keep optimistic messages that aren't in the DB yet
          const pendingMessages = prev.filter(m => m.pending || m.failed)
          
          let hasNewIncoming = false
          data.forEach((newMsg: Message) => {
            if (!existingMap.has(newMsg.id) && newMsg.direction === 'incoming') {
              hasNewIncoming = true
            }
            existingMap.set(newMsg.id, newMsg)
          })
          
          pendingMessages.forEach(pMsg => {
            if (existingMap.has(pMsg.id)) return
            const alreadyInDb = data.some((dbMsg: Message) => isMatchingOptimistic(pMsg, dbMsg))
            if (!alreadyInDb) {
              existingMap.set(pMsg.id, pMsg)
            }
          })
          
          const prevCount = prev.length
          // STRICT FILTER: Only keep messages that belong to the active conversation
          const nextList = Array.from(existingMap.values())
            .filter(m => m.conversation_id === conversationId)
            .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())

          if (nextList.length > prevCount) {
            setTimeout(() => {
              if (bottomRef.current) {
                bottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
              }
            }, 50)
          }

          if (hasNewIncoming) {
            const latestIncomingTs = nextList
              .filter(m => m.direction === 'incoming')
              .reduce<string | undefined>((acc, m) => {
                if (!acc) return m.timestamp
                return new Date(m.timestamp).getTime() > new Date(acc).getTime() ? m.timestamp : acc
              }, undefined)
            window.dispatchEvent(new CustomEvent('update-conversation', {
              detail: {
                id: conversationId,
                unread_count: 0,
                ...(latestIncomingTs ? { last_incoming_message_at: latestIncomingTs } : {}),
              }
            }))
          }

          return nextList
        })
      }
    } catch (error) {
      console.error('Error fetching messages:', error)
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [conversationId])

  useEffect(() => {
    setMessages([]) // Instantly clear previous conversation's messages
    if (!conversationId) return
    fetchMessages(true)
  }, [conversationId, fetchMessages])

  // Active polling + focus & visibility listeners for instant message auto-refresh
  useEffect(() => {
    if (!conversationId) return

    const handleRefresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      fetchMessages(false)
    }

    const interval = setInterval(handleRefresh, 30000)
    window.addEventListener('focus', handleRefresh)
    document.addEventListener('visibilitychange', handleRefresh)

    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', handleRefresh)
      document.removeEventListener('visibilitychange', handleRefresh)
    }
  }, [conversationId, fetchMessages])

  // Real-time message subscription
  useEffect(() => {
    if (!conversationId) return

    const channel = supabase
      .channel(`messages-${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const newMsg = payload.new as Message
            setMessages((prev) => {
              if (prev.some(m => m.id === newMsg.id)) return prev
              const optimisticIdx = prev.findIndex(m => isMatchingOptimistic(m, newMsg))
              if (optimisticIdx !== -1) {
                const next = [...prev]
                next[optimisticIdx] = { ...newMsg, pending: false }
                return next
              }
              return [...prev, newMsg]
            })
            setTimeout(() => {
              if (bottomRef.current) {
                bottomRef.current.scrollIntoView({ block: 'end' })
              }
            }, 50)
            if (newMsg.direction === 'incoming') {
              window.dispatchEvent(new CustomEvent('update-conversation', { detail: { id: conversationId, unread_count: 0 } }))
              fetchWithAuth(`/api/conversations/${conversationId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ unread_count: 0 })
              }).catch(() => {})
            }
          } else if (payload.eventType === 'UPDATE') {
            setMessages((prev) => prev.map(msg => msg.id === payload.new.id ? { ...msg, ...(payload.new as Partial<Message>) } : msg))
          } else if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id
            if (deletedId) {
              setMessages((prev) => prev.filter(m => m.id !== deletedId))
            }
          }
        }
      )
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [conversationId])

  const removeMessageFromState = useCallback((messageId: string) => {
    setMessages(prev => prev.filter(m => m.id !== messageId))
  }, [])

  // Auto-scroll when messages update
  useEffect(() => {
    if (bottomRef.current) {
      bottomRef.current.scrollIntoView({ block: 'end' })
    }
  }, [messages.length])

  return { messages, loading, bottomRef, refetch: fetchMessages, addOptimisticMessage, reconcileOptimisticMessage, removeMessageFromState }
}

// ----------------------------------------------------------------
// useSendMessage — handles sending replies
// ----------------------------------------------------------------
export function useSendMessage() {
  const [sending, setSending] = useState(false)

  const sendMessage = useCallback(
    async (
      conversationId: string,
      phoneNumber: string,
      message: string,
      mediaUrl?: string | null,
      mediaType?: string | null,
      extraOptions?: {
        type?: string
        template_name?: string
        template_language?: string
        template_components?: any[]
        filename?: string
        location_data?: any
      }
    ): Promise<Message | null> => {
      if (!message.trim() && !mediaUrl && !extraOptions?.template_name && !extraOptions?.location_data) return null
      setSending(true)
      try {
        const res = await fetchWithAuth('/api/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversation_id: conversationId,
            phone_number: phoneNumber,
            message: message.trim(),
            media_url: mediaUrl,
            media_type: mediaType,
            is_manual: true,
            source: 'dashboard',
            ...extraOptions
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.success) {
          if (data.ai_mode !== undefined) {
            window.dispatchEvent(new CustomEvent('update-conversation', { 
              detail: { id: conversationId, ai_mode: data.ai_mode } 
            }))
          }
          return data.message
        }
        if (extraOptions?.type === 'template' || data.error) {
          console.error('[sendMessage API error]:', data.error)
          if (extraOptions?.type === 'template') {
            alert(`Meta Error: ${data.error || 'Failed to send template message'}`)
          } else if (data.code === 'WINDOW_24H_EXPIRED') {
            alert(data.error || '24-hour messaging window has expired. Please send an approved template message.')
          }
        }
        return null
      } catch (error) {
        console.error('Error sending message:', error)
        return null
      } finally {
        setSending(false)
      }
    },
    []
  )

  return { sendMessage, sending }
}

// ----------------------------------------------------------------
// useToggleAI — handles AI/human takeover toggle
// ----------------------------------------------------------------
export function useToggleAI() {
  const toggleAI = useCallback(
    async (conversationId: string, aiMode: boolean) => {
      try {
        await fetchWithAuth('/api/takeover', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversation_id: conversationId,
            ai_mode: aiMode,
          }),
        })
      } catch (error) {
        console.error('Error toggling AI mode:', error)
      }
    },
    []
  )

  return { toggleAI }
}