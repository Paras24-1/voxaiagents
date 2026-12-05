import { NextResponse } from 'next/server'

export interface GeminiVoiceItem {
  id: string
  display_name: string
  language_code?: string
  accent?: string
  persona?: string
  context?: string
  gender?: string
  pitch?: string
  description?: string
}

const FALLBACK_VOICES: GeminiVoiceItem[] = [
  { id: 'Aoede', display_name: 'Aoede', gender: 'female', language_code: 'en-US', description: 'Bright & expressive' },
  { id: 'Kore', display_name: 'Kore', gender: 'female', language_code: 'en-US', description: 'Warm & neutral' },
  { id: 'Puck', display_name: 'Puck', gender: 'male', language_code: 'en-US', description: 'Playful & light' },
  { id: 'Charon', display_name: 'Charon', gender: 'male', language_code: 'en-US', description: 'Deep & calm' },
  { id: 'Fenrir', display_name: 'Fenrir', gender: 'male', language_code: 'en-US', description: 'Bold & confident' }
]

let cachedVoices: GeminiVoiceItem[] | null = null
let cacheExpiresAt = 0
const CACHE_TTL_MS = 60 * 60 * 1000 // 1 hour

export async function GET() {
  try {
    if (cachedVoices && Date.now() < cacheExpiresAt) {
      return NextResponse.json({ voices: cachedVoices, cached: true })
    }

    const rawKeys = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || ''
    const apiKey = rawKeys.split(',').map((k) => k.trim()).filter(Boolean)[0]

    if (!apiKey) {
      return NextResponse.json({ voices: FALLBACK_VOICES, fallback: true })
    }

    const allVoices: GeminiVoiceItem[] = []
    let pageToken: string | undefined = undefined

    for (let page = 0; page < 10; page++) {
      const url = new URL('https://generativelanguage.googleapis.com/v1beta/voices')
      url.searchParams.set('type', 'prebuilt')
      url.searchParams.set('pageSize', '1000')
      url.searchParams.set('key', apiKey)
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken)
      }

      const res = await fetch(url.toString(), { cache: 'no-store' })
      if (!res.ok) {
        console.warn('[API/voice/voices] Gemini voices API returned', res.status)
        break
      }

      const data = await res.json()
      if (Array.isArray(data.voices)) {
        for (const v of data.voices) {
          allVoices.push({
            id: v.id,
            display_name: v.display_name || v.id,
            language_code: v.language_code,
            accent: v.accent,
            persona: v.persona,
            context: v.context,
            gender: v.gender,
            pitch: v.pitch,
            description: v.description
          })
        }
      }

      if (!data.next_page_token) break
      pageToken = data.next_page_token
    }

    if (allVoices.length === 0) {
      return NextResponse.json({ voices: FALLBACK_VOICES, fallback: true })
    }

    cachedVoices = allVoices
    cacheExpiresAt = Date.now() + CACHE_TTL_MS

    return NextResponse.json({ voices: allVoices, total: allVoices.length })
  } catch (err: any) {
    console.error('[API/voice/voices] Error:', err?.message || err)
    return NextResponse.json({ voices: FALLBACK_VOICES, fallback: true })
  }
}
