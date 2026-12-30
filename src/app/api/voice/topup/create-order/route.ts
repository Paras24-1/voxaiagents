import { NextRequest, NextResponse } from 'next/server'
import { getOrgId, resolveVoiceOrgId } from '@/lib/supabase'
import { VOICE_RATE_PER_MINUTE } from '@/lib/constants'

const GST_RATE = 0.18

export async function POST(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || ''
    const keySecret = process.env.RAZORPAY_KEY_SECRET || ''
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: 'Razorpay is not configured yet. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in environment variables.' },
        { status: 500 }
      )
    }

    const body = await req.json()
    const rawMinutes = Number(body.minutes || 0)
    const rawAmount = Number(body.amount || 0)

    const baseAmount = rawAmount > 0
      ? Math.round(rawAmount * 100) / 100
      : Math.round(rawMinutes * VOICE_RATE_PER_MINUTE * 100) / 100

    if (!Number.isFinite(baseAmount) || baseAmount < 50) {
      return NextResponse.json(
        { error: 'Minimum top-up amount is ₹50 (before GST).' },
        { status: 400 }
      )
    }
    if (baseAmount > 500000) {
      return NextResponse.json(
        { error: 'Maximum single top-up amount is ₹5,00,000.' },
        { status: 400 }
      )
    }

    const gstAmount = Math.round(baseAmount * GST_RATE * 100) / 100
    const totalAmount = Math.round((baseAmount + gstAmount) * 100) / 100

    const voiceOrgId = await resolveVoiceOrgId(orgId)
    const amountInPaise = Math.round(totalAmount * 100)
    const minutes = Number((baseAmount / VOICE_RATE_PER_MINUTE).toFixed(1))

    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64')
    const receipt = `vox_${voiceOrgId.slice(0, 8)}_${Date.now()}`

    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountInPaise,
        currency: 'INR',
        receipt,
        notes: {
          org_id: orgId,
          voice_org_id: voiceOrgId,
          minutes: String(minutes),
          rate_per_minute: String(VOICE_RATE_PER_MINUTE),
          base_amount: String(baseAmount),
          gst_rate: '18',
          gst_amount: String(gstAmount),
          total_amount: String(totalAmount),
          purpose: 'voice_minutes_topup',
        },
      }),
    })

    const orderData = await rzpRes.json().catch(() => ({}))
    if (!rzpRes.ok || !orderData?.id) {
      console.error('[Razorpay Create Order] Failed:', orderData)
      return NextResponse.json(
        { error: orderData?.error?.description || 'Failed to create Razorpay order' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      orderId: orderData.id,
      amount: orderData.amount,
      currency: orderData.currency || 'INR',
      keyId,
      baseAmount,
      gstAmount,
      totalAmount,
      gstRate: 18,
      rupees: totalAmount,
      minutes,
    })
  } catch (err: any) {
    console.error('[Razorpay Create Order] Error:', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
