import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { supabaseAdmin, getOrgId, resolveVoiceOrgId } from '@/lib/supabase'
import { VOICE_RATE_PER_MINUTE } from '@/lib/constants'

// Guard against duplicate client retries for the same payment ID
const processedPayments = new Set<string>()

export async function POST(req: NextRequest) {
  try {
    const orgId = await getOrgId(req)
    if (!orgId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || ''
    const keySecret = process.env.RAZORPAY_KEY_SECRET || ''
    if (!keyId || !keySecret) {
      return NextResponse.json({ error: 'Razorpay is not configured on the server.' }, { status: 500 })
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json()
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return NextResponse.json({ error: 'Missing Razorpay payment details.' }, { status: 400 })
    }

    // 1. Verify HMAC-SHA256 signature from Razorpay
    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex')

    const expectedBuf = Buffer.from(expectedSignature, 'utf8')
    const actualBuf = Buffer.from(String(razorpay_signature), 'utf8')
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return NextResponse.json({ error: 'Invalid payment signature.' }, { status: 400 })
    }

    if (processedPayments.has(razorpay_payment_id)) {
      return NextResponse.json({ success: true, alreadyProcessed: true })
    }

    // 2. Fetch payment details from Razorpay to verify amount, status, and org match
    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64')
    const payRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`, {
      headers: { 'Authorization': authHeader },
    })
    const payData = await payRes.json().catch(() => ({}))
    if (!payRes.ok || !payData?.amount) {
      console.error('[Razorpay Verify] Failed to fetch payment:', payData)
      return NextResponse.json({ error: 'Could not verify payment with Razorpay.' }, { status: 502 })
    }

    if (payData.order_id !== razorpay_order_id) {
      return NextResponse.json({ error: 'Payment order mismatch.' }, { status: 400 })
    }
    if (payData.status !== 'captured' && payData.status !== 'authorized') {
      return NextResponse.json({ error: `Payment not completed (status: ${payData.status}).` }, { status: 400 })
    }

    const voiceOrgId = await resolveVoiceOrgId(orgId)
    if (payData.notes?.voice_org_id && payData.notes.voice_org_id !== voiceOrgId) {
      return NextResponse.json({ error: 'Payment does not belong to this organization.' }, { status: 403 })
    }

    // 3. Credit only the base amount (excluding 18% GST) to the voice wallet
    const totalPaid = Number((Number(payData.amount) / 100).toFixed(2))
    const noteBase = Number(payData.notes?.base_amount || 0)
    const addedCredits = noteBase > 0 && noteBase <= totalPaid
      ? Number(noteBase.toFixed(2))
      : Number((totalPaid / 1.18).toFixed(2))
    const gstAmount = Number((totalPaid - addedCredits).toFixed(2))
    const addedMinutes = Number((addedCredits / VOICE_RATE_PER_MINUTE).toFixed(1))

    // 4. Credit voice_organizations.wallet_balance
    const { data: orgRow, error: orgErr } = await supabaseAdmin
      .from('voice_organizations')
      .select('wallet_balance')
      .eq('id', voiceOrgId)
      .maybeSingle()

    if (orgErr) throw orgErr

    const currentBalance = Number(orgRow?.wallet_balance || 0)
    const newBalance = Number((currentBalance + addedCredits).toFixed(2))

    const { error: updateErr } = await supabaseAdmin
      .from('voice_organizations')
      .update({ wallet_balance: newBalance })
      .eq('id', voiceOrgId)

    if (updateErr) throw updateErr

    processedPayments.add(razorpay_payment_id)
    console.log(`[Razorpay Verify] ✅ Credited ₹${addedCredits} (GST ₹${gstAmount}, Total Paid ₹${totalPaid}, ~${addedMinutes} mins) to voiceOrgId=${voiceOrgId}. Old=₹${currentBalance}, New=₹${newBalance}, Payment=${razorpay_payment_id}`)

    return NextResponse.json({
      success: true,
      addedCredits,
      gstAmount,
      totalPaid,
      addedMinutes,
      newBalance,
      paymentId: razorpay_payment_id,
    })
  } catch (err: any) {
    console.error('[Razorpay Verify] Error:', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
