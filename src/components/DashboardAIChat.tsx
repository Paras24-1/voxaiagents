'use client'

import React, { useState, useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { useOrg } from '@/contexts/OrgContext'
import { supabase } from '@/lib/supabaseClient'
import {
  Sparkles,
  X,
  Send,
  Trash2,
  Loader2,
  Database,
  Bot,
  User,
  CalendarClock,
  CheckCircle2,
  Eye,
} from 'lucide-react'

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  toolsUsed?: string[]
  timestamp?: string
}

const STARTER_PROMPTS = [
  'How many leads came in today?',
  'Which product is trending & in demand?',
  'Summarize today’s orders & revenue',
  'Any follow-ups due today?',
]

const PUBLIC_PREFIXES = [
  '/employee-report',
  '/login',
  '/register',
  '/book/',
  '/appointment/',
  '/schedule/',
  '/booking/',
  '/meet/',
  '/call/',
]

const TOOL_LABELS: Record<string, string> = {
  get_dashboard_overview: 'Overview',
  query_leads: 'Leads',
  query_conversations: 'Chats',
  query_orders: 'Orders',
  query_products: 'Products',
  search_messages: 'Messages',
  query_campaigns: 'Campaigns',
  query_followups: 'Follow-ups',
  query_voice_calls: 'Voice Calls',
}

function renderFormattedText(text: string) {
  const lines = text.split('\n')
  return lines.map((line, i) => {
    // Render **bold** segments safely without dangerouslySetInnerHTML
    const parts = line.split(/(\*\*[^*]+\*\*)/g)
    const renderedParts = parts.map((part, j) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={j} className="font-semibold text-slate-900 dark:text-white">
            {part.slice(2, -2)}
          </strong>
        )
      }
      return <React.Fragment key={j}>{part}</React.Fragment>
    })

    return (
      <React.Fragment key={i}>
        {renderedParts}
        {i < lines.length - 1 && <br />}
      </React.Fragment>
    )
  })
}

export default function DashboardAIChat() {
  const { user, profile, org } = useOrg()
  const pathname = usePathname()

  const [isOpen, setIsOpen] = useState(false)
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // Daily 7 PM WhatsApp Report state
  const isAdmin = profile?.role === 'admin' || profile?.role === 'owner'
  const [activeTab, setActiveTab] = useState<'chat' | 'report'>('chat')
  const [reportLoading, setReportLoading] = useState(false)
  const [reportSaving, setReportSaving] = useState(false)
  const [reportSending, setReportSending] = useState(false)
  const [reportEnabled, setReportEnabled] = useState(false)
  const [reportPhone, setReportPhone] = useState('')
  const [reportTime, setReportTime] = useState('19:00')
  const [reportTemplate, setReportTemplate] = useState('')
  const [reportPreview, setReportPreview] = useState('')
  const [reportMsg, setReportMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    const handleOpen = () => setIsOpen(true)
    window.addEventListener('open-dashboard-ai', handleOpen)
    return () => window.removeEventListener('open-dashboard-ai', handleOpen)
  }, [])

  useEffect(() => {
    if (isOpen && activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
      setTimeout(() => inputRef.current?.focus(), 120)
    }
  }, [isOpen, activeTab, messages, loading])

  const loadReportConfig = async (withPreview = false) => {
    setReportLoading(true)
    setReportMsg(null)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData?.session?.access_token
      const res = await fetch(`/api/daily-report${withPreview ? '?preview=1' : ''}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load report config')
      if (data.config) {
        setReportEnabled(Boolean(data.config.enabled))
        setReportPhone(data.config.phone || '')
        setReportTime(data.config.time || '19:00')
        setReportTemplate(data.config.template_name || '')
      }
      if (data.preview) setReportPreview(data.preview)
      if (data.migrationRequired) {
        setReportMsg({
          type: 'err',
          text: 'Run supabase/migration_daily_whatsapp_report.sql in Supabase SQL Editor to persist schedule settings.',
        })
      }
    } catch (err: any) {
      setReportMsg({ type: 'err', text: err?.message || 'Failed to load settings' })
    } finally {
      setReportLoading(false)
    }
  }

  const saveReportConfig = async () => {
    setReportSaving(true)
    setReportMsg(null)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData?.session?.access_token
      const res = await fetch('/api/daily-report', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          enabled: reportEnabled,
          phone: reportPhone,
          time: reportTime,
          timezone: 'Asia/Kolkata',
          template_name: reportTemplate,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to save schedule')
      setReportMsg({ type: 'ok', text: `Saved! Daily report ${reportEnabled ? `scheduled for ${reportTime} IST` : 'paused'}.` })
    } catch (err: any) {
      setReportMsg({ type: 'err', text: err?.message || 'Failed to save schedule' })
    } finally {
      setReportSaving(false)
    }
  }

  const sendReportNow = async () => {
    setReportSending(true)
    setReportMsg(null)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData?.session?.access_token
      const res = await fetch('/api/daily-report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          phone: reportPhone,
          timezone: 'Asia/Kolkata',
          template_name: reportTemplate,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to send report')
      if (data.reportText) setReportPreview(data.reportText)
      setReportMsg({ type: 'ok', text: 'Daily report sent on WhatsApp!' })
    } catch (err: any) {
      setReportMsg({ type: 'err', text: err?.message || 'Failed to send WhatsApp report' })
    } finally {
      setReportSending(false)
    }
  }

  // Hide on unauthenticated or public/auth routes
  if (!user || !profile || !pathname) return null
  if (pathname === '/' || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return null
  }

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim()
    if (!text || loading) return

    const userMsg: ChatMessage = {
      id: `${Date.now()}-u`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    }

    const updatedHistory = [...messages, userMsg]
    setMessages(updatedHistory)
    if (!textOverride) setInput('')
    setLoading(true)

    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData?.session?.access_token

      const res = await fetch('/api/dashboard-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          message: text,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to get AI response')
      }

      const aiMsg: ChatMessage = {
        id: `${Date.now()}-a`,
        role: 'assistant',
        content: data.reply,
        toolsUsed: Array.isArray(data.toolsUsed) ? data.toolsUsed : [],
        timestamp: data.timestamp,
      }
      setMessages((prev) => [...prev, aiMsg])
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-err`,
          role: 'assistant',
          content: `Sorry, I couldn't complete that request: ${err?.message || 'Unknown error'}`,
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  return (
    <>
      {/* Floating Launcher Button */}
      {!isOpen && (
        <button
          onClick={() => setIsOpen(true)}
          aria-label="Open AI Dashboard Analyst"
          title="Ask AI about your dashboard"
          className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-40 flex items-center gap-2 px-4 py-3 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold text-sm shadow-xl shadow-emerald-900/30 border border-emerald-400/30 transition-all active:scale-95"
        >
          <Sparkles className="w-4 h-4" />
          <span className="hidden sm:inline">Ask AI</span>
        </button>
      )}

      {/* Chat Drawer / Modal */}
      {isOpen && (
        <div className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-[420px] h-[78vh] max-h-[640px] z-[9995] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">AI Dashboard Analyst</h3>
                <p className="text-[11px] text-emerald-100 truncate">
                  {org?.name ? `${org.name} • Live Data` : 'Live Business Insights'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {isAdmin && (
                <button
                  onClick={() => {
                    const next = activeTab === 'chat' ? 'report' : 'chat'
                    setActiveTab(next)
                    if (next === 'report') loadReportConfig(false)
                  }}
                  title={activeTab === 'chat' ? 'Daily 7 PM WhatsApp Report' : 'Back to AI Chat'}
                  className={`p-1.5 rounded-lg transition-colors ${
                    activeTab === 'report'
                      ? 'bg-white text-emerald-700'
                      : 'hover:bg-white/15 text-emerald-100 hover:text-white'
                  }`}
                >
                  <CalendarClock className="w-4 h-4" />
                </button>
              )}
              {activeTab === 'chat' && messages.length > 0 && (
                <button
                  onClick={() => setMessages([])}
                  title="Clear conversation"
                  className="p-1.5 rounded-lg hover:bg-white/15 text-emerald-100 hover:text-white transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={() => setIsOpen(false)}
                title="Close"
                className="p-1.5 rounded-lg hover:bg-white/15 text-emerald-100 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {activeTab === 'report' && isAdmin ? (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    Daily 7 PM WhatsApp Report
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Auto-send leads, chats, orders, revenue & demand insights
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reportEnabled}
                    onChange={(e) => setReportEnabled(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-emerald-600 after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full" />
                </label>
              </div>

              {reportLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
                  Loading report settings...
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Recipient WhatsApp Number(s)
                      </label>
                      <input
                        type="text"
                        value={reportPhone}
                        onChange={(e) => setReportPhone(e.target.value)}
                        placeholder="e.g. 919876543210 (comma-separated for multiple)"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Send Time (IST)
                        </label>
                        <input
                          type="time"
                          value={reportTime}
                          onChange={(e) => setReportTime(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Template (Optional)
                        </label>
                        <input
                          type="text"
                          value={reportTemplate}
                          onChange={(e) => setReportTemplate(e.target.value)}
                          placeholder="Meta template name"
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        />
                      </div>
                    </div>
                  </div>

                  {reportMsg && (
                    <div
                      className={`text-[11px] px-3 py-2 rounded-xl border flex items-start gap-2 ${
                        reportMsg.type === 'ok'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {reportMsg.type === 'ok' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                      <span>{reportMsg.text}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={saveReportConfig}
                      disabled={reportSaving}
                      className="flex-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                    >
                      {reportSaving ? 'Saving...' : 'Save Schedule'}
                    </button>
                    <button
                      onClick={() => loadReportConfig(true)}
                      disabled={reportLoading}
                      className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Preview
                    </button>
                    <button
                      onClick={sendReportNow}
                      disabled={reportSending || !reportPhone.trim()}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      {reportSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      {reportSending ? 'Sending...' : 'Send Today’s Report Now'}
                    </button>
                  </div>

                  {reportPreview && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                        WhatsApp Report Preview
                      </p>
                      <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-slate-700 dark:text-slate-200">
                        {reportPreview}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <>

          {/* Messages Area */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 bg-slate-50 dark:bg-slate-950/60">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center px-2 py-6">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mb-3">
                  <Bot className="w-6 h-6 text-emerald-500" />
                </div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Ask anything about your business
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-[280px]">
                  I can query your live leads, chats, orders, products, follow-ups, campaigns, and voice calls.
                </p>
                <div className="mt-5 flex flex-col gap-2 w-full">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => sendMessage(prompt)}
                      className="text-left text-xs px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 text-slate-700 dark:text-slate-200 transition-all shadow-2xs"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role === 'assistant' && (
                    <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="w-4 h-4 text-emerald-500" />
                    </div>
                  )}
                  <div
                    className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-emerald-600 text-white rounded-br-sm'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 rounded-bl-sm shadow-2xs'
                    }`}
                  >
                    <div>{renderFormattedText(msg.content)}</div>
                    {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1">
                        <Database className="w-3 h-3 text-emerald-500 shrink-0 mr-0.5" />
                        {msg.toolsUsed.map((t) => (
                          <span
                            key={t}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                          >
                            {TOOL_LABELS[t] || t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {msg.role === 'user' && (
                    <div className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                      <User className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="flex gap-2.5 justify-start">
                <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                  <Loader2 className="w-4 h-4 text-emerald-500 animate-spin" />
                </div>
                <div className="rounded-2xl rounded-bl-sm px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  Analyzing live dashboard data...
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input Area */}
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask about leads, trending products, orders..."
                disabled={loading}
                className="flex-1 resize-none rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 max-h-24"
              />
              <button
                onClick={() => sendMessage()}
                disabled={!input.trim() || loading}
                className="p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors shrink-0"
                title="Send"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
            </>
          )}
        </div>
      )}
    </>
  )
}
