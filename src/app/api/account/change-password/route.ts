import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) {
      return NextResponse.json({ error: 'Unauthorized. Please sign in again.' }, { status: 401 })
    }

    let body: any
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : ''
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : ''
    const confirmPassword = typeof body?.confirmPassword === 'string' ? body.confirmPassword : ''

    if (!currentPassword) {
      return NextResponse.json({ error: 'Current password is required.' }, { status: 400 })
    }
    if (!newPassword || newPassword.length < 8) {
      return NextResponse.json({ error: 'New password must be at least 8 characters long.' }, { status: 400 })
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      return NextResponse.json({ error: 'New password and confirmation do not match.' }, { status: 400 })
    }
    if (currentPassword === newPassword) {
      return NextResponse.json({ error: 'New password must be different from your current password.' }, { status: 400 })
    }

    // Fetch authoritative email from auth.users for this userId
    const { data: userLookup, error: lookupError } = await supabaseAdmin.auth.admin.getUserById(profile.userId)
    if (lookupError || !userLookup?.user?.email) {
      return NextResponse.json({ error: 'Could not verify account details.' }, { status: 400 })
    }

    const email = userLookup.user.email
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json({ error: 'Server auth configuration missing.' }, { status: 500 })
    }

    // Verify current password using an isolated non-persistent client
    const verifier = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    })

    const { error: signInError } = await verifier.auth.signInWithPassword({
      email,
      password: currentPassword
    })

    if (signInError) {
      return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 400 })
    }

    // Update password exclusively for the authenticated caller's own userId
    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(profile.userId, {
      password: newPassword
    })

    if (updateError) {
      return NextResponse.json({ error: updateError.message || 'Failed to update password.' }, { status: 500 })
    }

    return NextResponse.json({ success: true, message: 'Password updated successfully.' })
  } catch (err: any) {
    console.error('[change-password]', err?.message || err)
    return NextResponse.json({ error: 'Failed to update password. Please try again.' }, { status: 500 })
  }
}
