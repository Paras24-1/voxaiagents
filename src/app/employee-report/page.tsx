'use client'

import React, { useState, useEffect, useRef } from 'react'
import {
  Phone, Search, CheckCircle2, UserPlus, MapPin, Camera, Upload,
  Loader2, AlertCircle, RefreshCw, ExternalLink, X, ArrowLeft,
  ClipboardList, Sparkles, Clock
} from 'lucide-react'
import {
  EMPLOYEE_REPORT_SCENARIOS,
  EmployeeReportCategory,
  getScenarioConfig,
  getPhoneLast10,
} from '@/lib/employeeReportConfig'

interface LookupLead {
  id: string | null
  conversation_id: string | null
  serial_number: string | null
  name: string
  category: EmployeeReportCategory
  stage: string
  lead_temperature: string
  state: string
  district: string
  city: string
  pincode: string
  shop_name: string
  machine_interest: string
  notes: string
  followup_date: string | null
  is_deleted: boolean
  created_at: string | null
  last_visit: {
    id: string
    employee_name: string
    category: string
    created_at: string
    location_address: string | null
  } | null
}

async function compressImage(file: File, maxDim = 1280, quality = 0.72): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  return new Promise((resolve) => {
    const img = new Image()
    const objectUrl = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      let { width, height } = img
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width)
          width = maxDim
        } else {
          width = Math.round((width * maxDim) / height)
          height = maxDim
        }
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(file)
        return
      }
      ctx.drawImage(img, 0, 0, width, height)
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file)
            return
          }
          const compressed = new File([blob], `visit-${Date.now()}.jpg`, { type: 'image/jpeg' })
          resolve(compressed.size < file.size ? compressed : file)
        },
        'image/jpeg',
        quality
      )
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(file)
    }
    img.src = objectUrl
  })
}

export default function EmployeeReportFormPage() {
  // Step 1: Phone lookup
  const [phoneInput, setPhoneInput] = useState('')
  const [lookingUp, setLookingUp] = useState(false)
  const [lookupDone, setLookupDone] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [foundLead, setFoundLead] = useState<LookupLead | null>(null)
  const [lookupSource, setLookupSource] = useState<'lead' | 'conversation' | null>(null)
  const [resolvedPhone, setResolvedPhone] = useState('')

  // Step 2: Form fields
  const [employeeName, setEmployeeName] = useState('')
  const [employeePhone, setEmployeePhone] = useState('')
  const [contactName, setContactName] = useState('')
  const [category, setCategory] = useState<EmployeeReportCategory>('customer')
  const [details, setDetails] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState('')

  // Single Photo
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [compressingPhoto, setCompressingPhoto] = useState(false)
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const galleryInputRef = useRef<HTMLInputElement>(null)

  // Location
  const [latitude, setLatitude] = useState<number | null>(null)
  const [longitude, setLongitude] = useState<number | null>(null)
  const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null)
  const [locationAddress, setLocationAddress] = useState('')
  const [locating, setLocating] = useState(false)
  const [locationError, setLocationError] = useState<string | null>(null)

  // Submit state
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submittedResult, setSubmittedResult] = useState<{
    report_id: string
    is_new_lead: boolean
    category: string
    previous_category: string | null
    contact_name: string
    category_updated: boolean
  } | null>(null)

  // Remember employee name locally for fast repeat submissions
  useEffect(() => {
    try {
      const savedName = localStorage.getItem('osmo_emp_name')
      const savedPhone = localStorage.getItem('osmo_emp_phone')
      if (savedName) setEmployeeName(savedName)
      if (savedPhone) setEmployeePhone(savedPhone)
    } catch {}
  }, [])

  const scenario = getScenarioConfig(category)

  const handleLookup = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    const last10 = getPhoneLast10(phoneInput)
    if (last10.length < 10) {
      setLookupError('Please enter a valid 10-digit mobile number.')
      return
    }

    setLookingUp(true)
    setLookupError(null)
    setSubmitError(null)

    try {
      const res = await fetch(`/api/employee-reports/public/lookup?phone=${encodeURIComponent(last10)}`, {
        cache: 'no-store',
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Lookup failed')
      }

      setResolvedPhone(data.phone_number || `91${last10}`)
      setLookupDone(true)

      if (data.found && data.lead) {
        setFoundLead(data.lead)
        setLookupSource(data.source)
        setContactName(data.lead.name || '')
        setCategory(data.lead.category || 'customer')
        setDetails(prev => ({
          ...prev,
          ...(data.lead.shop_name ? { shop_name: data.lead.shop_name } : {}),
          ...(data.lead.machine_interest ? { machine_model: data.lead.machine_interest } : {}),
        }))
        const addrParts = [data.lead.city, data.lead.district, data.lead.state, data.lead.pincode].filter(Boolean)
        if (addrParts.length > 0 && !locationAddress) {
          setLocationAddress(addrParts.join(', '))
        }
      } else {
        setFoundLead(null)
        setLookupSource(null)
        setContactName('')
        setCategory('customer')
        setDetails({})
      }
    } catch (err: any) {
      setLookupError(err.message || 'Could not check phone number.')
    } finally {
      setLookingUp(false)
    }
  }

  const handleChangePhone = (e?: React.MouseEvent<HTMLButtonElement>) => {
    if (e) {
      e.preventDefault()
      e.stopPropagation()
    }
    setLookupDone(false)
    setFoundLead(null)
    setLookupSource(null)
    setSubmitError(null)
    setLookupError(null)
    setDetails({})
  }

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setSubmitError('Please select a valid image photo.')
      return
    }
    setSubmitError(null)
    setCompressingPhoto(true)
    try {
      const compressed = await compressImage(file)
      if (photoPreview) URL.revokeObjectURL(photoPreview)
      setPhotoFile(compressed)
      setPhotoPreview(URL.createObjectURL(compressed))
    } finally {
      setCompressingPhoto(false)
      e.target.value = ''
    }
  }

  const removePhoto = () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview)
    setPhotoFile(null)
    setPhotoPreview(null)
  }

  const captureLocation = () => {
    if (!navigator.geolocation) {
      setLocationError('GPS is not supported on this device. Please type the address below.')
      return
    }
    setLocating(true)
    setLocationError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude)
        setLongitude(pos.coords.longitude)
        setLocationAccuracy(Math.round(pos.coords.accuracy))
        setLocating(false)
      },
      (err) => {
        setLocating(false)
        if (err.code === err.PERMISSION_DENIED) {
          setLocationError('Location permission denied. Please allow GPS or type the address below.')
        } else {
          setLocationError('Unable to get GPS location right now. You can type the address below.')
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!employeeName.trim()) {
      setSubmitError('Please enter your name.')
      return
    }

    // Validate required scenario fields
    for (const f of scenario.fields) {
      if (f.required && !String(details[f.key] || '').trim()) {
        setSubmitError(`Please fill: ${f.label}`)
        return
      }
    }

    setSubmitting(true)
    setSubmitError(null)

    try {
      // Save employee identity for quick reuse
      try {
        localStorage.setItem('osmo_emp_name', employeeName.trim())
        if (employeePhone.trim()) localStorage.setItem('osmo_emp_phone', employeePhone.trim())
      } catch {}

      // 1. Upload single photo if selected
      let photoUrl: string | null = null
      if (photoFile) {
        const fd = new FormData()
        fd.append('file', photoFile)
        const upRes = await fetch('/api/employee-reports/public/upload', {
          method: 'POST',
          body: fd,
        })
        const upData = await upRes.json()
        if (!upRes.ok || !upData.url) {
          throw new Error(upData.error || 'Photo upload failed')
        }
        photoUrl = upData.url
      }

      // 2. Submit report
      const res = await fetch('/api/employee-reports/public/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone_number: resolvedPhone || phoneInput,
          employee_name: employeeName.trim(),
          employee_phone: employeePhone.trim() || null,
          contact_name: contactName.trim(),
          category,
          photo_url: photoUrl,
          latitude,
          longitude,
          location_accuracy: locationAccuracy,
          location_address: locationAddress.trim() || null,
          details,
          notes: notes.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to submit report.')
      }

      setSubmittedResult(data)
    } catch (err: any) {
      setSubmitError(err.message || 'Something went wrong while submitting.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleReset = () => {
    setPhoneInput('')
    setResolvedPhone('')
    setLookupDone(false)
    setFoundLead(null)
    setLookupSource(null)
    setContactName('')
    setCategory('customer')
    setDetails({})
    setNotes('')
    removePhoto()
    setLatitude(null)
    setLongitude(null)
    setLocationAccuracy(null)
    setLocationAddress('')
    setLocationError(null)
    setSubmitError(null)
    setLookupError(null)
    setSubmittedResult(null)
  }

  const mapsUrl = latitude !== null && longitude !== null
    ? `https://www.google.com/maps?q=${latitude},${longitude}`
    : null

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/70 via-slate-50 to-slate-100 dark:from-slate-950 dark:via-slate-950 dark:to-slate-900 py-6 px-4 sm:py-10">
      <div className="max-w-xl mx-auto">
        {/* Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold mb-3">
            <ClipboardList className="w-3.5 h-3.5" />
            OSMO RO 2 • Field Visit Report
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white tracking-tight">
            Employee Visit Log
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Enter the visitor&apos;s phone number first to load existing CRM details.
          </p>
        </div>

        {/* Success Screen */}
        {submittedResult ? (
          <div className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60 rounded-3xl p-6 sm:p-8 shadow-xl text-center space-y-5">
            <div className="w-16 h-16 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-950/70 flex items-center justify-center">
              <CheckCircle2 className="w-9 h-9 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">
                Visit Report Submitted!
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                {submittedResult.contact_name || phoneInput}
              </p>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-4 text-left space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Lead Status</span>
                <span className={`font-bold px-2 py-0.5 rounded-full ${
                  submittedResult.is_new_lead
                    ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                }`}>
                  {submittedResult.is_new_lead ? 'New Lead Created' : 'Mapped to Existing Lead'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Category</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {getScenarioConfig(submittedResult.category).shortLabel}
                </span>
              </div>
              {submittedResult.category_updated && submittedResult.previous_category && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Category Updated</span>
                  <span className="font-bold text-amber-600 dark:text-amber-400">
                    {getScenarioConfig(submittedResult.previous_category).shortLabel} → {getScenarioConfig(submittedResult.category).shortLabel}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Logged By</span>
                <span className="font-bold text-slate-900 dark:text-white">{employeeName}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleReset}
              className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-lg shadow-emerald-600/20 transition-all"
            >
              Log Another Visit
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Step 1: Phone Number Lookup Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-sm">
              <form onSubmit={handleLookup} className="space-y-3">
                <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Step 1 • Customer / Dealer Phone Number
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      inputMode="numeric"
                      value={phoneInput}
                      disabled={lookupDone}
                      onChange={(e) => {
                        setPhoneInput(e.target.value)
                        if (lookupError) setLookupError(null)
                      }}
                      placeholder="Enter 10-digit mobile number"
                      className="w-full pl-10 pr-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-base font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-75"
                    />
                  </div>
                  {!lookupDone ? (
                    <button
                      key="check-phone-btn"
                      type="submit"
                      disabled={lookingUp}
                      className="px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm flex items-center gap-2 shrink-0 shadow-md shadow-emerald-600/20 disabled:opacity-60 transition-all cursor-pointer relative z-10"
                    >
                      {lookingUp ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Search className="w-4 h-4" />
                      )}
                      Check
                    </button>
                  ) : (
                    <button
                      key="change-phone-btn"
                      type="button"
                      onClick={handleChangePhone}
                      className="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 shrink-0 transition-all cursor-pointer relative z-10"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Change
                    </button>
                  )}
                </div>

                {lookupError && (
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    {lookupError}
                  </p>
                )}
              </form>
            </div>

            {/* Step 2: Existing Lead Details Banner + Dynamic Form */}
            {lookupDone && (
              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Existing Lead Details OR New Lead Notice */}
                {foundLead ? (
                  <div className="bg-emerald-50/90 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 rounded-3xl p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <div>
                          <div className="text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                            Existing {lookupSource === 'conversation' ? 'Contact' : 'Lead'} Found
                          </div>
                          <div className="text-base font-black text-slate-900 dark:text-white">
                            {foundLead.name || 'Unnamed Record'}
                            {foundLead.serial_number && (
                              <span className="ml-2 text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                #{foundLead.serial_number}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border shrink-0 ${getScenarioConfig(foundLead.category).badgeClass}`}>
                        {getScenarioConfig(foundLead.category).shortLabel}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                      <div className="bg-white/80 dark:bg-slate-900/70 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Stage</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200 capitalize">{foundLead.stage || 'new'}</span>
                      </div>
                      <div className="bg-white/80 dark:bg-slate-900/70 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Quality</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200 uppercase">{foundLead.lead_temperature || 'N/A'}</span>
                      </div>
                      {(foundLead.city || foundLead.district || foundLead.state) && (
                        <div className="bg-white/80 dark:bg-slate-900/70 rounded-xl p-2.5 col-span-2">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Saved Location</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {[foundLead.city, foundLead.district, foundLead.state, foundLead.pincode].filter(Boolean).join(', ')}
                          </span>
                        </div>
                      )}
                      {foundLead.shop_name && (
                        <div className="bg-white/80 dark:bg-slate-900/70 rounded-xl p-2.5 col-span-2">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Shop / Business</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">{foundLead.shop_name}</span>
                        </div>
                      )}
                      {foundLead.machine_interest && (
                        <div className="bg-white/80 dark:bg-slate-900/70 rounded-xl p-2.5 col-span-2">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Machine / Product Interest</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">{foundLead.machine_interest}</span>
                        </div>
                      )}
                      {foundLead.notes && (
                        <div className="bg-white/80 dark:bg-slate-900/70 rounded-xl p-2.5 col-span-2">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Saved Notes</span>
                          <span className="font-medium text-slate-700 dark:text-slate-300 whitespace-pre-line">{foundLead.notes}</span>
                        </div>
                      )}
                    </div>

                    {foundLead.last_visit && (
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 pt-1">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        Last visited by {foundLead.last_visit.employee_name} on{' '}
                        {new Date(foundLead.last_visit.created_at).toLocaleDateString('en-IN', {
                          day: 'numeric', month: 'short', year: 'numeric'
                        })}
                      </div>
                    )}
                    {foundLead.is_deleted && (
                      <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/50 rounded-xl px-3 py-1.5">
                        Note: This record is currently in Trash. This visit will still be linked to it.
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 rounded-3xl p-4 flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-900/60 flex items-center justify-center shrink-0">
                      <UserPlus className="w-5 h-5 text-indigo-600 dark:text-indigo-300" />
                    </div>
                    <div>
                      <div className="text-xs font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                        New Number
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                        Not found in CRM. Submitting this form will automatically create a new lead under the selected category.
                      </p>
                    </div>
                  </div>
                )}

                {/* Employee + Contact + Category Card */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
                  <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                    Step 2 • Category &amp; Visit Details
                  </div>

                  {/* Category Selector */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                      Category {foundLead && <span className="font-normal text-slate-400">(changing updates CRM dashboard)</span>}
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {EMPLOYEE_REPORT_SCENARIOS.map((sc) => {
                        const active = category === sc.key
                        return (
                          <button
                            key={sc.key}
                            type="button"
                            onClick={() => setCategory(sc.key)}
                            className={`px-3 py-2.5 rounded-xl border text-left transition-all text-xs font-bold ${
                              active
                                ? 'bg-emerald-600 border-emerald-600 text-white shadow-md shadow-emerald-600/20'
                                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-emerald-400'
                            }`}
                          >
                            {sc.shortLabel}
                          </button>
                        )
                      })}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1.5">{scenario.description}</p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Your Name (Employee) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={employeeName}
                        onChange={(e) => setEmployeeName(e.target.value)}
                        placeholder="Enter employee name"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        {scenario.shortLabel} Name
                      </label>
                      <input
                        type="text"
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Customer / Dealer name"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Dynamic Scenario-Specific Fields */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-sm space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {scenario.label} Fields
                    </h3>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${scenario.badgeClass}`}>
                      {scenario.shortLabel}
                    </span>
                  </div>

                  {scenario.fields.map((field) => (
                    <div key={`${category}-${field.key}`}>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        {field.label} {field.required && <span className="text-rose-500">*</span>}
                      </label>
                      {field.type === 'select' ? (
                        <select
                          value={details[field.key] || ''}
                          required={field.required}
                          onChange={(e) => setDetails(prev => ({ ...prev, [field.key]: e.target.value }))}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        >
                          <option value="">-- Select --</option>
                          {(field.options || []).map(opt => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      ) : field.type === 'textarea' ? (
                        <textarea
                          rows={3}
                          required={field.required}
                          value={details[field.key] || ''}
                          onChange={(e) => setDetails(prev => ({ ...prev, [field.key]: e.target.value }))}
                          placeholder={field.placeholder}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
                        />
                      ) : (
                        <input
                          type={field.type}
                          required={field.required}
                          value={details[field.key] || ''}
                          onChange={(e) => setDetails(prev => ({ ...prev, [field.key]: e.target.value }))}
                          placeholder={field.placeholder}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      )}
                    </div>
                  ))}
                </div>

                {/* Single Photo + GPS Location + Notes */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
                  {/* Single Photo */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Visit Photo <span className="font-semibold normal-case text-slate-400">(1 photo max)</span>
                      </label>
                    </div>

                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={handlePhotoSelected}
                    />
                    <input
                      ref={galleryInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handlePhotoSelected}
                    />

                    {compressingPhoto ? (
                      <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                        <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
                        Optimizing photo...
                      </div>
                    ) : photoPreview ? (
                      <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photoPreview}
                          alt="Visit photo preview"
                          className="w-full max-h-72 object-cover"
                        />
                        <div className="absolute top-2.5 right-2.5 flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => cameraInputRef.current?.click()}
                            className="px-2.5 py-1.5 rounded-xl bg-slate-900/80 text-white text-[11px] font-bold flex items-center gap-1 backdrop-blur-sm"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Retake
                          </button>
                          <button
                            type="button"
                            onClick={removePhoto}
                            className="p-1.5 rounded-xl bg-rose-600/90 text-white backdrop-blur-sm"
                            aria-label="Remove photo"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {photoFile && (
                          <div className="absolute bottom-2 left-2.5 px-2 py-0.5 rounded-md bg-black/60 text-white text-[10px] font-mono">
                            {Math.round(photoFile.size / 1024)} KB
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          className="py-4 px-3 rounded-2xl border-2 border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 hover:bg-emerald-50 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex flex-col items-center justify-center gap-1.5 transition-all"
                        >
                          <Camera className="w-5 h-5" />
                          Take Photo
                        </button>
                        <button
                          type="button"
                          onClick={() => galleryInputRef.current?.click()}
                          className="py-4 px-3 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 text-slate-700 dark:text-slate-300 font-bold text-xs flex flex-col items-center justify-center gap-1.5 transition-all"
                        >
                          <Upload className="w-5 h-5" />
                          Upload Photo
                        </button>
                      </div>
                    )}
                  </div>

                  {/* GPS Location */}
                  <div className="space-y-2.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Location
                    </label>
                    <button
                      type="button"
                      onClick={captureLocation}
                      disabled={locating}
                      className={`w-full py-3 px-4 rounded-2xl border font-bold text-xs flex items-center justify-center gap-2 transition-all ${
                        mapsUrl
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-400'
                      }`}
                    >
                      {locating ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <MapPin className="w-4 h-4" />
                      )}
                      {mapsUrl ? 'GPS Captured — Tap to Refresh' : 'Capture Current GPS Location'}
                    </button>

                    {mapsUrl && (
                      <div className="flex items-center justify-between text-[11px] px-3 py-2 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60">
                        <span className="font-mono text-emerald-800 dark:text-emerald-300">
                          {latitude?.toFixed(5)}, {longitude?.toFixed(5)}
                          {locationAccuracy ? ` (±${locationAccuracy}m)` : ''}
                        </span>
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 hover:underline"
                        >
                          Map <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}

                    {locationError && (
                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">{locationError}</p>
                    )}

                    <input
                      type="text"
                      value={locationAddress}
                      onChange={(e) => setLocationAddress(e.target.value)}
                      placeholder="Address / Area / Landmark (optional)"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  {/* General Notes */}
                  <div>
                    <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                      Additional Remarks
                    </label>
                    <textarea
                      rows={3}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Any extra notes from the visit..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
                    />
                  </div>
                </div>

                {submitError && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {submitError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || compressingPhoto}
                  className="w-full py-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-sm shadow-xl shadow-emerald-600/25 flex items-center justify-center gap-2 disabled:opacity-60 transition-all"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Submitting Report...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      {foundLead ? 'Submit Visit & Update CRM' : 'Submit Visit & Create Lead'}
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}

        <p className="text-center text-[11px] text-slate-400 mt-6">
          OSMO RO 2 • Employee Field Reporting
        </p>
      </div>
    </div>
  )
}
