import crypto from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'

interface ServiceAccount {
  project_id: string
  client_email: string
  private_key: string
}

let cachedAccessToken: { token: string; expiresAt: number } | null = null

function getServiceAccount(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  if (!raw) return null
  try {
    const jsonStr = raw.trim().startsWith('{')
      ? raw
      : Buffer.from(raw.trim(), 'base64').toString('utf8')
    const parsed = JSON.parse(jsonStr)
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null
    return parsed
  } catch (err) {
    console.error('[fcm] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err)
    return null
  }
}

async function getAccessToken(sa: ServiceAccount): Promise<string | null> {
  if (cachedAccessToken && Date.now() < cachedAccessToken.expiresAt) {
    return cachedAccessToken.token
  }

  const now = Math.floor(Date.now() / 1000)
  const b64u = (obj: object) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url')

  const header = b64u({ alg: 'RS256', typ: 'JWT' })
  const payload = b64u({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })

  const signer = crypto.createSign('RSA-SHA256')
  signer.update(`${header}.${payload}`)
  const signature = signer.sign(sa.private_key, 'base64url')
  const jwt = `${header}.${payload}.${signature}`

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  })

  if (!res.ok) {
    console.error('[fcm] OAuth token fetch failed:', res.status, await res.text())
    return null
  }

  const data = await res.json()
  if (!data.access_token) return null

  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + 50 * 60 * 1000,
  }
  return data.access_token
}

export interface PushPayload {
  title: string
  body: string
  data?: Record<string, string>
}

export async function sendPushToTokens(tokens: string[], payload: PushPayload): Promise<{ sent: number; failed: number }> {
  const uniqueTokens = Array.from(new Set(tokens.filter(Boolean)))
  if (uniqueTokens.length === 0) return { sent: 0, failed: 0 }

  const sa = getServiceAccount()
  if (!sa) return { sent: 0, failed: 0 }

  const accessToken = await getAccessToken(sa)
  if (!accessToken) return { sent: 0, failed: uniqueTokens.length }

  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`
  let sent = 0
  let failed = 0
  const staleTokens: string[] = []

  await Promise.all(
    uniqueTokens.map(async (token) => {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: {
                title: payload.title,
                body: payload.body,
              },
              data: payload.data || {},
              android: {
                priority: 'HIGH',
                notification: {
                  sound: 'default',
                  channel_id: 'voxai_alerts',
                },
              },
            },
          }),
        })
        if (res.ok) {
          sent++
        } else {
          failed++
          const errText = await res.text().catch(() => '')
          if (errText.includes('UNREGISTERED') || errText.includes('NOT_FOUND') || res.status === 404) {
            staleTokens.push(token)
          }
        }
      } catch {
        failed++
      }
    })
  )

  if (staleTokens.length > 0) {
    await supabaseAdmin.from('push_tokens').delete().in('token', staleTokens)
  }

  return { sent, failed }
}

export async function sendPushToOrg(
  orgId: string,
  payload: PushPayload,
  targetUserId?: string | null
) {
  try {
    let query = supabaseAdmin
      .from('push_tokens')
      .select('token, user_id')
      .eq('org_id', orgId)

    const { data: rows } = await query
    if (!rows || rows.length === 0) return { sent: 0, failed: 0 }

    let selectedTokens: string[] = []
    if (targetUserId) {
      // Notify assigned employee + all owners/admins in this org
      const { data: admins } = await supabaseAdmin
        .from('users')
        .select('id')
        .eq('org_id', orgId)
        .in('role', ['owner', 'admin'])
      const allowedIds = new Set<string>([targetUserId, ...(admins || []).map((a: any) => a.id)])
      selectedTokens = rows.filter((r: any) => allowedIds.has(r.user_id)).map((r: any) => r.token)
    } else {
      selectedTokens = rows.map((r: any) => r.token)
    }

    return await sendPushToTokens(selectedTokens, payload)
  } catch (err) {
    console.error('[fcm] sendPushToOrg error:', err)
    return { sent: 0, failed: 0 }
  }
}
