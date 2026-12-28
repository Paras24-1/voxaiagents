export const WHATSAPP_24H_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * Safely parse a timestamp value (ISO string, Postgres space-separated UTC string,
 * Date instance, or epoch milliseconds) into UTC epoch milliseconds.
 * Returns null if the value is missing or invalid.
 */
export function parseWindowTimestampMs(value?: string | number | Date | null): number | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : null
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null
  }

  const raw = String(value).trim()
  if (!raw) return null

  // Normalize Postgres timestamps like "2026-12-28 10:15:30" or "2026-12-28 10:15:30.123+00"
  let normalized = raw.replace(' ', 'T')
  if (/[+-]\d{2}$/.test(normalized)) {
    normalized += ':00'
  }
  const hasTz = /(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)
  if (!hasTz && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(normalized)) {
    normalized += 'Z'
  }

  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

export interface WindowMessageLike {
  conversation_id?: string | null
  direction?: string | null
  timestamp?: string | null
  created_at?: string | null
}

/**
 * Returns the latest valid incoming message timestamp (UTC epoch ms) from a
 * conversation's `last_incoming_message_at` field and optionally its loaded
 * messages (strictly scoped to the same `conversationId` to prevent cross-chat glitches).
 */
export function getEffectiveLastIncomingMs(
  convLastIncoming?: string | Date | null,
  messages?: WindowMessageLike[] | null,
  conversationId?: string | null
): number | null {
  let latestMs = parseWindowTimestampMs(convLastIncoming)

  if (Array.isArray(messages) && messages.length > 0) {
    for (const msg of messages) {
      if (msg.direction !== 'incoming') continue
      if (conversationId && msg.conversation_id && msg.conversation_id !== conversationId) continue
      const msgMs = parseWindowTimestampMs(msg.timestamp || msg.created_at)
      if (msgMs !== null && (latestMs === null || msgMs > latestMs)) {
        latestMs = msgMs
      }
    }
  }

  return latestMs
}

export interface WhatsAppWindowStatus {
  lastIncomingMs: number | null
  remainingMs: number
  isActive: boolean
  isExpired: boolean
  isExpiringSoon: boolean
  hasEverReceivedIncoming: boolean
  formattedRemaining: string
}

/**
 * Compute exact 24-hour customer service window status from a UTC epoch timestamp.
 * Handles slight negative clock skew by clamping remaining time to at most 24h.
 */
export function getWhatsAppWindowStatus(
  lastIncomingMs: number | null,
  nowMs: number = Date.now()
): WhatsAppWindowStatus {
  if (lastIncomingMs === null) {
    return {
      lastIncomingMs: null,
      remainingMs: 0,
      isActive: false,
      isExpired: true,
      isExpiringSoon: false,
      hasEverReceivedIncoming: false,
      formattedRemaining: '0m left',
    }
  }

  const elapsedMs = nowMs - lastIncomingMs
  const rawRemaining = WHATSAPP_24H_WINDOW_MS - elapsedMs
  const remainingMs = Math.max(0, Math.min(WHATSAPP_24H_WINDOW_MS, rawRemaining))
  const isActive = elapsedMs < WHATSAPP_24H_WINDOW_MS

  const totalMinutes = Math.floor(remainingMs / 60000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60

  const formattedRemaining = !isActive
    ? '0m left'
    : hours > 0
    ? `${hours}h ${minutes}m left`
    : totalMinutes > 0
    ? `${minutes}m left`
    : '< 1m left'

  return {
    lastIncomingMs,
    remainingMs,
    isActive,
    isExpired: !isActive,
    isExpiringSoon: isActive && remainingMs < 2 * 60 * 60 * 1000,
    hasEverReceivedIncoming: true,
    formattedRemaining,
  }
}

/**
 * Returns true if the conversation has an active 24-hour customer service window.
 */
export function isConv24hActive(
  conv: { last_incoming_message_at?: string | null } | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!conv) return false
  const ms = parseWindowTimestampMs(conv.last_incoming_message_at)
  return getWhatsAppWindowStatus(ms, nowMs).isActive
}

/**
 * Returns true if the conversation is a WhatsApp conversation eligible for
 * free-form messaging (platform is not Instagram and 24h window is active).
 */
export function isWhatsApp24hEligible(
  conv: { platform?: string | null; last_incoming_message_at?: string | null } | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!conv) return false
  const platform = (conv.platform || 'whatsapp').toLowerCase()
  if (platform === 'instagram') return false
  return isConv24hActive(conv, nowMs)
}
