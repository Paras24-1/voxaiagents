import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import {
  resolveOsmoRo2OrgId,
  checkRateLimit,
  getClientIp,
} from '@/lib/employeeReports'

export const dynamic = 'force-dynamic'

const MAX_FILE_BYTES = 4 * 1024 * 1024 // 4 MB (safely below Vercel's 4.5 MB limit)
const ALLOWED_MIME_PREFIX = 'image/'
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'])

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    if (!checkRateLimit(`emp-upload:${ip}`, 15, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many uploads. Please wait a minute.' }, { status: 429 })
    }

    const orgId = await resolveOsmoRo2OrgId()
    if (!orgId) {
      return NextResponse.json({ error: 'Organization not configured.' }, { status: 500 })
    }

    const formData = await req.formData()
    const file = formData.get('file') as File | null
    if (!file) {
      return NextResponse.json({ error: 'No photo provided.' }, { status: 400 })
    }

    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: 'Photo must be smaller than 4 MB.' },
        { status: 400 }
      )
    }

    const mime = (file.type || '').toLowerCase()
    if (!mime.startsWith(ALLOWED_MIME_PREFIX)) {
      return NextResponse.json(
        { error: 'Only image files are allowed.' },
        { status: 400 }
      )
    }

    let ext = (file.name?.split('.').pop() || '').toLowerCase()
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      if (mime.includes('png')) ext = 'png'
      else if (mime.includes('webp')) ext = 'webp'
      else ext = 'jpg'
    }

    const randomStr = Math.random().toString(36).slice(2, 10)
    const filename = `employee-reports/${orgId}/${Date.now()}-${randomStr}.${ext}`

    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)

    let { error } = await supabaseAdmin.storage
      .from('chat-media')
      .upload(filename, buffer, {
        contentType: mime || 'image/jpeg',
        cacheControl: '31536000',
        upsert: false,
      })

    if (error && String(error.message || error).toLowerCase().includes('bucket not found')) {
      await supabaseAdmin.storage.createBucket('chat-media', { public: true })
      const retry = await supabaseAdmin.storage
        .from('chat-media')
        .upload(filename, buffer, {
          contentType: mime || 'image/jpeg',
          cacheControl: '31536000',
          upsert: false,
        })
      error = retry.error
    }

    if (error) {
      console.error('[public/upload] storage error:', error)
      return NextResponse.json({ error: 'Photo upload failed. Please try again.' }, { status: 500 })
    }

    const { data: { publicUrl } } = supabaseAdmin.storage
      .from('chat-media')
      .getPublicUrl(filename)

    return NextResponse.json({ success: true, url: publicUrl })
  } catch (err: any) {
    console.error('[POST /api/employee-reports/public/upload] error:', err)
    return NextResponse.json({ error: 'Photo upload failed.' }, { status: 500 })
  }
}
