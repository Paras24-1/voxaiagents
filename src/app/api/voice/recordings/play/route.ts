import { NextRequest, NextResponse } from 'next/server'

interface CachedAudio {
  buffer: Buffer
  contentType: string
  expiresAt: number
}

const audioCache = new Map<string, CachedAudio>()
const AUDIO_CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes
const MAX_CACHE_ENTRIES = 30

function getCachedAudio(url: string): CachedAudio | null {
  const entry = audioCache.get(url)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    audioCache.delete(url)
    return null
  }
  return entry
}

function setCachedAudio(url: string, buffer: Buffer, contentType: string) {
  if (audioCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = audioCache.keys().next().value
    if (oldestKey) audioCache.delete(oldestKey)
  }
  audioCache.set(url, {
    buffer,
    contentType,
    expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
  })
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const url = searchParams.get('url')

    if (!url) {
      return NextResponse.json({ error: 'Missing parameter: url' }, { status: 400 })
    }

    // SSRF protection: only allow HTTPS streaming from Plivo or Vobiz media domains
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      return NextResponse.json({ error: 'Invalid media URL' }, { status: 400 })
    }
    const hostname = parsedUrl.hostname.toLowerCase()
    const isPlivoMedia = parsedUrl.protocol === 'https:' && (hostname === 'media.plivo.com' || hostname.endsWith('.media.plivo.com'))
    const isVobizMedia = parsedUrl.protocol === 'https:' && (hostname === 'media.vobiz.ai' || hostname.endsWith('.media.vobiz.ai'))
    if (!isPlivoMedia && !isVobizMedia) {
      return NextResponse.json({ error: 'Invalid media URL domain' }, { status: 400 })
    }

    let cached = getCachedAudio(url)

    if (!cached) {
      const plivoId = process.env.PLIVO_AUTH_ID || ''
      const plivoToken = process.env.PLIVO_AUTH_TOKEN || ''
      const authHeaders: Record<string, string> = isPlivoMedia
        ? (plivoId && plivoToken
            ? { Authorization: 'Basic ' + Buffer.from(`${plivoId}:${plivoToken}`).toString('base64') }
            : {})
        : {
            'X-Auth-ID': process.env.VOBIZ_AUTH_ID || 'MA_937EKWJ9',
            'X-Auth-Token':
              process.env.VOBIZ_AUTH_TOKEN ||
              'rxkkt1fCSffzmiXybX0aN3BoD229NrKuSLa10IXQ3qGIhCW6PtigpByD6kmZZAoh',
          }

      const response = await fetch(url, {
        method: 'GET',
        headers: authHeaders,
      })

      if (!response.ok) {
        const errText = await response.text().catch(() => '')
        console.error(`[API/Voice/Recordings/Play] Upstream error ${response.status}: ${errText}`)
        return NextResponse.json(
          { error: `Media server returned ${response.status}` },
          { status: response.status }
        )
      }

      const arrayBuf = await response.arrayBuffer()
      const buffer = Buffer.from(arrayBuf)
      const contentType = response.headers.get('content-type') || 'audio/mpeg'
      setCachedAudio(url, buffer, contentType)
      cached = { buffer, contentType, expiresAt: Date.now() + AUDIO_CACHE_TTL_MS }
    }

    const totalLength = cached.buffer.length
    const rangeHeader = req.headers.get('range')

    if (rangeHeader) {
      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/)
      if (!match) {
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalLength}` },
        })
      }

      const start = match[1] ? parseInt(match[1], 10) : 0
      const end = match[2] ? Math.min(parseInt(match[2], 10), totalLength - 1) : totalLength - 1

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalLength) {
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalLength}` },
        })
      }

      const chunk = cached.buffer.subarray(start, end + 1)
      return new NextResponse(new Uint8Array(chunk), {
        status: 206,
        headers: {
          'Content-Type': cached.contentType,
          'Content-Length': String(chunk.length),
          'Content-Range': `bytes ${start}-${end}/${totalLength}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=300',
          'Access-Control-Allow-Origin': '*',
        },
      })
    }

    return new NextResponse(new Uint8Array(cached.buffer), {
      status: 200,
      headers: {
        'Content-Type': cached.contentType,
        'Content-Length': String(totalLength),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=300',
        'Access-Control-Allow-Origin': '*',
      },
    })
  } catch (err: any) {
    console.error('[API/Voice/Recordings/Play] Proxy error:', err)
    return NextResponse.json({ error: err.message || String(err) }, { status: 500 })
  }
}
