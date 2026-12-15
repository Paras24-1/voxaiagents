'use client'

import { useState, useEffect, useCallback } from 'react'
import { supabase } from '@/lib/supabaseClient'
import {
  X,
  Rocket,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  AlertTriangle,
  Upload,
  Search,
  RefreshCw,
  MessageCircle,
  Globe,
  Users,
  Eye,
  Image as ImageIcon,
  Video,
} from 'lucide-react'

interface AdsLauncherModalProps {
  open: boolean
  accountId: string
  currency: string
  onClose: () => void
  onLaunched: () => void
}

interface PageOption {
  id: string
  name: string
  picture?: string | null
}

interface PixelOption {
  id: string
  name: string
}

interface InterestOption {
  id: string
  name: string
  audience_size_lower_bound?: number
  audience_size_upper_bound?: number
}

const OBJECTIVES = [
  {
    id: 'click_to_whatsapp',
    objective: 'OUTCOME_ENGAGEMENT' as const,
    isClickToWhatsApp: true,
    label: 'Click to WhatsApp',
    desc: 'Start WhatsApp chats directly from Facebook & Instagram ads',
    icon: MessageCircle,
  },
  {
    id: 'traffic',
    objective: 'OUTCOME_TRAFFIC' as const,
    isClickToWhatsApp: false,
    label: 'Website Traffic',
    desc: 'Send people to your website, landing page, or booking link',
    icon: Globe,
  },
  {
    id: 'leads',
    objective: 'OUTCOME_LEADS' as const,
    isClickToWhatsApp: false,
    label: 'Leads / Conversions',
    desc: 'Drive leads to your funnel or Pixel conversion event',
    icon: Users,
  },
  {
    id: 'awareness',
    objective: 'OUTCOME_AWARENESS' as const,
    isClickToWhatsApp: false,
    label: 'Brand Awareness',
    desc: 'Maximize reach across your target location and audience',
    icon: Eye,
  },
]

const QUICK_COUNTRIES = [
  { code: 'IN', label: 'India (IN)' },
  { code: 'US', label: 'USA (US)' },
  { code: 'AE', label: 'UAE (AE)' },
  { code: 'GB', label: 'UK (GB)' },
  { code: 'CA', label: 'Canada (CA)' },
  { code: 'AU', label: 'Australia (AU)' },
]

const CTA_OPTIONS = [
  { value: 'LEARN_MORE', label: 'Learn More' },
  { value: 'SIGN_UP', label: 'Sign Up' },
  { value: 'CONTACT_US', label: 'Contact Us' },
  { value: 'GET_QUOTE', label: 'Get Quote' },
  { value: 'BOOK_TRAVEL', label: 'Book Now' },
  { value: 'SHOP_NOW', label: 'Shop Now' },
]

export default function AdsLauncherModal({
  open,
  accountId,
  currency,
  onClose,
  onLaunched,
}: AdsLauncherModalProps) {
  const [step, setStep] = useState(1)
  const [error, setError] = useState('')
  const [launching, setLaunching] = useState(false)
  const [launchResult, setLaunchResult] = useState<{
    campaignId: string
    adsetId: string
    adId: string
    status: string
  } | null>(null)

  // Step 1: Campaign & Objective
  const [campaignName, setCampaignName] = useState('')
  const [selectedObjectiveKey, setSelectedObjectiveKey] = useState('click_to_whatsapp')
  const [launchStatus, setLaunchStatus] = useState<'PAUSED' | 'ACTIVE'>('PAUSED')
  const [specialAdCategory, setSpecialAdCategory] = useState<string>('')

  // Step 2: Audience & Budget
  const [dailyBudget, setDailyBudget] = useState('500')
  const [countries, setCountries] = useState<string[]>(['IN'])
  const [customCountry, setCustomCountry] = useState('')
  const [ageMin, setAgeMin] = useState(18)
  const [ageMax, setAgeMax] = useState(55)
  const [gender, setGender] = useState<'ALL' | 'MEN' | 'WOMEN'>('ALL')
  const [placements, setPlacements] = useState<'ALL' | 'FACEBOOK' | 'INSTAGRAM'>('ALL')
  const [interestQuery, setInterestQuery] = useState('')
  const [interestResults, setInterestResults] = useState<InterestOption[]>([])
  const [searchingInterests, setSearchingInterests] = useState(false)
  const [selectedInterests, setSelectedInterests] = useState<InterestOption[]>([])

  // Step 3: Creative & Copy
  const [pages, setPages] = useState<PageOption[]>([])
  const [loadingPages, setLoadingPages] = useState(false)
  const [pagesWarning, setPagesWarning] = useState('')
  const [pixels, setPixels] = useState<PixelOption[]>([])
  const [pageId, setPageId] = useState('')
  const [pixelId, setPixelId] = useState('')
  const [mediaMode, setMediaMode] = useState<'image' | 'video'>('image')
  const [uploadingImage, setUploadingImage] = useState(false)
  const [uploadingVideo, setUploadingVideo] = useState(false)
  const [videoId, setVideoId] = useState('')
  const [videoPreview, setVideoPreview] = useState('')
  const [videoFileName, setVideoFileName] = useState('')
  const [imageHash, setImageHash] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [imagePreview, setImagePreview] = useState('')
  const [primaryText, setPrimaryText] = useState('')
  const [headline, setHeadline] = useState('')
  const [description, setDescription] = useState('')
  const [destinationUrl, setDestinationUrl] = useState('')
  const [whatsappNumber, setWhatsappNumber] = useState('')
  const [ctaType, setCtaType] = useState('LEARN_MORE')

  const selectedObjective =
    OBJECTIVES.find((o) => o.id === selectedObjectiveKey) || OBJECTIVES[0]

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const { data: { session } } = await supabase.auth.getSession()
    return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}
  }, [])

  const loadPagesAndPixels = useCallback(async () => {
    if (!accountId) return
    setLoadingPages(true)
    setPagesWarning('')
    try {
      const headers = await getAuthHeaders()
      const [pagesRes, pixelsRes] = await Promise.all([
        fetch(`/api/meta-ads/assets?type=pages&accountId=${encodeURIComponent(accountId)}`, {
          headers,
        }),
        fetch(`/api/meta-ads/assets?type=pixels&accountId=${encodeURIComponent(accountId)}`, {
          headers,
        }),
      ])
      const pagesData = await pagesRes.json()
      const pixelsData = await pixelsRes.json()
      if (pagesRes.ok && Array.isArray(pagesData.pages)) {
        setPages(pagesData.pages)
        if (pagesData.pages.length > 0 && !pageId) {
          setPageId(pagesData.pages[0].id)
        }
        if (pagesData.pages.length === 0 && pagesData.warning) {
          setPagesWarning(pagesData.warning)
        }
      }
      if (pixelsRes.ok && Array.isArray(pixelsData.pixels)) {
        setPixels(pixelsData.pixels)
      }
    } catch {
      // Non-blocking; user can still enter Page ID manually
    } finally {
      setLoadingPages(false)
    }
  }, [accountId, getAuthHeaders, pageId])

  // Load Pages and Pixels when modal opens
  useEffect(() => {
    if (!open || !accountId) return
    loadPagesAndPixels()
  }, [open, accountId, loadPagesAndPixels])

  const handleSearchInterests = async () => {
    if (!interestQuery.trim()) return
    setSearchingInterests(true)
    try {
      const headers = await getAuthHeaders()
      const res = await fetch(
        `/api/meta-ads/assets?type=interests&q=${encodeURIComponent(interestQuery.trim())}`,
        { headers }
      )
      const data = await res.json()
      if (res.ok && Array.isArray(data.interests)) {
        setInterestResults(data.interests)
      }
    } finally {
      setSearchingInterests(false)
    }
  }

  const toggleCountry = (code: string) => {
    setCountries((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : [...prev, code]
    )
  }

  const addCustomCountry = () => {
    const code = customCountry.trim().toUpperCase()
    if (code.length === 2 && !countries.includes(code)) {
      setCountries((prev) => [...prev, code])
      setCustomCountry('')
    }
  }

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingImage(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const formData = new FormData()
      formData.append('file', file)
      formData.append('accountId', accountId)

      const res = await fetch('/api/meta-ads/upload', {
        method: 'POST',
        headers,
        body: formData,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Image upload failed')

      setImageHash(data.hash)
      setImageUrl('')
      setImagePreview(data.url || URL.createObjectURL(file))
    } catch (err: any) {
      setError(err.message || 'Failed to upload image')
    } finally {
      setUploadingImage(false)
    }
  }

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingVideo(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const formData = new FormData()
      formData.append('file', file)
      formData.append('mediaType', 'video')
      formData.append('accountId', accountId)

      const res = await fetch('/api/meta-ads/upload', {
        method: 'POST',
        headers,
        body: formData,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Video upload failed')

      setVideoId(data.videoId)
      setVideoFileName(file.name)
      setVideoPreview(URL.createObjectURL(file))
    } catch (err: any) {
      setError(err.message || 'Failed to upload video')
    } finally {
      setUploadingVideo(false)
    }
  }

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (!campaignName.trim()) return 'Please enter a campaign name.'
    }
    if (s === 2) {
      if (!dailyBudget || Number(dailyBudget) <= 0) return 'Please enter a valid daily budget.'
      if (countries.length === 0) return 'Select at least one target country.'
    }
    if (s === 3) {
      if (!pageId.trim()) return 'Please select or enter a Facebook Page ID.'
      if (mediaMode === 'video') {
        if (!videoId) return 'Please upload a video for your Video Ad.'
      } else {
        if (!imageHash && !imageUrl.trim()) return 'Please upload an ad image or paste an image URL.'
      }
      if (!primaryText.trim()) return 'Please enter primary ad text.'
      if (!headline.trim()) return 'Please enter an ad headline.'
      if (!selectedObjective.isClickToWhatsApp && !destinationUrl.trim()) {
        return 'Please enter a destination URL.'
      }
    }
    return null
  }

  const handleNext = () => {
    const msg = validateStep(step)
    if (msg) {
      setError(msg)
      return
    }
    setError('')
    setStep((s) => Math.min(4, s + 1))
  }

  const handleLaunch = async () => {
    setLaunching(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const res = await fetch('/api/meta-ads/launch', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId,
          campaignName: campaignName.trim(),
          objective: selectedObjective.objective,
          isClickToWhatsApp: selectedObjective.isClickToWhatsApp,
          specialAdCategories: specialAdCategory ? [specialAdCategory] : [],
          status: launchStatus,
          dailyBudget: Number(dailyBudget),
          countries,
          ageMin,
          ageMax,
          gender,
          placements,
          interests: selectedInterests.map((i) => ({ id: i.id, name: i.name })),
          pageId: pageId.trim(),
          pixelId: pixelId.trim() || undefined,
          videoId: mediaMode === 'video' ? videoId || undefined : undefined,
          imageHash: imageHash || undefined,
          imageUrl: imageUrl.trim() || undefined,
          primaryText: primaryText.trim(),
          headline: headline.trim(),
          description: description.trim() || undefined,
          destinationUrl: destinationUrl.trim() || undefined,
          whatsappNumber: whatsappNumber.trim() || undefined,
          ctaType: selectedObjective.isClickToWhatsApp ? 'WHATSAPP_MESSAGE' : ctaType,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to launch Meta Ad')
      }
      setLaunchResult({
        campaignId: data.campaignId,
        adsetId: data.adsetId,
        adId: data.adId,
        status: data.status,
      })
      onLaunched()
    } catch (err: any) {
      setError(err.message || 'Launch failed')
    } finally {
      setLaunching(false)
    }
  }

  const resetAndClose = () => {
    setStep(1)
    setError('')
    setLaunchResult(null)
    onClose()
  }

  if (!open) return null

  const selectedPageName = pages.find((p) => p.id === pageId)?.name || 'Your Facebook Page'
  const previewImg = imagePreview || imageUrl

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-600 text-white">
              <Rocket className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold">Meta Ads Launcher</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Account: {accountId} • Step {step} of 4
              </p>
            </div>
          </div>
          <button
            onClick={resetAndClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper Bar */}
        {!launchResult && (
          <div className="px-6 py-2.5 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 grid grid-cols-4 gap-2 text-[11px] font-semibold">
            {['1. Objective', '2. Audience & Budget', '3. Creative & Copy', '4. Review & Launch'].map(
              (label, idx) => {
                const n = idx + 1
                const active = step === n
                const done = step > n
                return (
                  <div
                    key={label}
                    className={`px-2.5 py-1.5 rounded-lg text-center transition-colors ${
                      active
                        ? 'bg-blue-600 text-white'
                        : done
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {label}
                  </div>
                )
              }
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300 text-xs">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {launchResult ? (
            <div className="py-8 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-lg font-bold">Campaign Published to Meta!</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Status: <span className="font-semibold">{launchResult.status}</span>
                </p>
              </div>
              <div className="max-w-md mx-auto p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5 text-left font-mono">
                <div>Campaign ID: {launchResult.campaignId}</div>
                <div>Ad Set ID: {launchResult.adsetId}</div>
                <div>Ad ID: {launchResult.adId}</div>
              </div>
              <button
                onClick={resetAndClose}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
              >
                Back to Ads Manager
              </button>
            </div>
          ) : step === 1 ? (
            <div className="space-y-5">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Campaign Name</label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g., Diwali WhatsApp Lead Gen - Oct"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-2">Campaign Objective</label>
                <div className="grid sm:grid-cols-2 gap-3">
                  {OBJECTIVES.map((obj) => {
                    const Icon = obj.icon
                    const active = selectedObjectiveKey === obj.id
                    return (
                      <button
                        key={obj.id}
                        type="button"
                        onClick={() => setSelectedObjectiveKey(obj.id)}
                        className={`p-4 rounded-xl border text-left transition-all flex items-start gap-3 ${
                          active
                            ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-blue-500'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div
                          className={`p-2 rounded-lg shrink-0 ${
                            active
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-xs font-bold">{obj.label}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {obj.desc}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Initial Status</label>
                  <select
                    value={launchStatus}
                    onChange={(e) => setLaunchStatus(e.target.value as 'PAUSED' | 'ACTIVE')}
                    className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="PAUSED">Paused (Recommended — Review before spend)</option>
                    <option value="ACTIVE">Active (Start spending immediately)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    Special Ad Category
                  </label>
                  <select
                    value={specialAdCategory}
                    onChange={(e) => setSpecialAdCategory(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="">None</option>
                    <option value="HOUSING">Housing</option>
                    <option value="CREDIT">Credit</option>
                    <option value="EMPLOYMENT">Employment</option>
                  </select>
                </div>
              </div>
            </div>
          ) : step === 2 ? (
            <div className="space-y-5">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    Daily Budget ({currency})
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={dailyBudget}
                    onChange={(e) => setDailyBudget(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Gender</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'ALL' | 'MEN' | 'WOMEN')}
                    className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="ALL">All Genders</option>
                    <option value="MEN">Men Only</option>
                    <option value="WOMEN">Women Only</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Min Age (18–65)</label>
                  <input
                    type="number"
                    min={18}
                    max={65}
                    value={ageMin}
                    onChange={(e) => setAgeMin(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Max Age (18–65)</label>
                  <input
                    type="number"
                    min={18}
                    max={65}
                    value={ageMax}
                    onChange={(e) => setAgeMax(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-2">Placements</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 'ALL', label: 'All (Advantage+)' },
                    { value: 'FACEBOOK', label: 'Facebook Only' },
                    { value: 'INSTAGRAM', label: 'Instagram Only' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setPlacements(opt.value as 'ALL' | 'FACEBOOK' | 'INSTAGRAM')}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                        placements === opt.value
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-2">Target Countries</label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {QUICK_COUNTRIES.map((c) => {
                    const active = countries.includes(c.code)
                    return (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => toggleCountry(c.code)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {c.label}
                      </button>
                    )
                  })}
                </div>
                <div className="flex items-center gap-2 max-w-xs">
                  <input
                    type="text"
                    maxLength={2}
                    value={customCountry}
                    onChange={(e) => setCustomCountry(e.target.value.toUpperCase())}
                    placeholder="2-letter code (e.g. SG)"
                    className="flex-1 px-3 py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                  <button
                    type="button"
                    onClick={addCustomCountry}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700"
                  >
                    Add
                  </button>
                </div>
              </div>

              {/* Optional Interest Targeting */}
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Detailed Interests (Optional)
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={interestQuery}
                      onChange={(e) => setInterestQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleSearchInterests())}
                      placeholder="Search interests (e.g. Real estate, Fitness, E-commerce)"
                      className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSearchInterests}
                    disabled={searchingInterests}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700"
                  >
                    {searchingInterests ? '...' : 'Search'}
                  </button>
                </div>

                {selectedInterests.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {selectedInterests.map((i) => (
                      <span
                        key={i.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-500/15 text-blue-600 dark:text-blue-400"
                      >
                        {i.name}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedInterests((prev) => prev.filter((x) => x.id !== i.id))
                          }
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {interestResults.length > 0 && (
                  <div className="mt-2 max-h-32 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                    {interestResults.map((item) => {
                      const already = selectedInterests.some((s) => s.id === item.id)
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={already}
                          onClick={() =>
                            setSelectedInterests((prev) => [...prev, item])
                          }
                          className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between disabled:opacity-40"
                        >
                          <span>{item.name}</span>
                          <span className="text-[10px] text-slate-400">
                            {already ? 'Added' : '+ Add'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : step === 3 ? (
            <div className="grid lg:grid-cols-5 gap-6">
              {/* Form */}
              <div className="lg:col-span-3 space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold">Facebook Page</label>
                    <button
                      type="button"
                      onClick={loadPagesAndPixels}
                      disabled={loadingPages}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingPages ? 'animate-spin' : ''}`} />
                      {loadingPages ? 'Fetching...' : 'Refresh Pages'}
                    </button>
                  </div>
                  {pages.length > 0 ? (
                    <select
                      value={pageId}
                      onChange={(e) => setPageId(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.id})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <>
                      <input
                        type="text"
                        value={pageId}
                        onChange={(e) => setPageId(e.target.value)}
                        placeholder={
                          loadingPages
                            ? 'Fetching Facebook Pages...'
                            : 'Enter Facebook Page ID (e.g. 10459...)'
                        }
                        className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                      />
                      {!loadingPages && (
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {pagesWarning
                            ? `Could not auto-fetch pages (${pagesWarning}). Assign a Page to your System User or paste the Page ID above.`
                            : 'No Pages returned for this token. Assign a Facebook Page in Business Settings → System Users → Assign Assets, or paste the Page ID above.'}
                        </p>
                      )}
                    </>
                  )}
                </div>

                {selectedObjective.objective === 'OUTCOME_LEADS' && pixels.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      Meta Pixel (Optional)
                    </label>
                    <select
                      value={pixelId}
                      onChange={(e) => setPixelId(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      <option value="">None (Link Clicks)</option>
                      {pixels.map((px) => (
                        <option key={px.id} value={px.id}>
                          {px.name} ({px.id})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Ad Media Type</label>
                  <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 mb-3">
                    <button
                      type="button"
                      onClick={() => setMediaMode('image')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        mediaMode === 'image'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      Image Ad
                    </button>
                    <button
                      type="button"
                      onClick={() => setMediaMode('video')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        mediaMode === 'video'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Video className="w-3.5 h-3.5" />
                      Video Ad
                    </button>
                  </div>

                  {mediaMode === 'video' ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer">
                          {uploadingVideo ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Video className="w-3.5 h-3.5" />
                          )}
                          {uploadingVideo ? 'Uploading Video...' : 'Upload Video (MP4/MOV)'}
                          <input
                            type="file"
                            accept="video/*"
                            onChange={handleVideoUpload}
                            className="hidden"
                          />
                        </label>
                        {videoId && (
                          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 truncate max-w-[220px]">
                            Uploaded: {videoFileName || videoId}
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          Custom Thumbnail (Optional — auto-generated from video if blank)
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 cursor-pointer">
                            {uploadingImage ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : (
                              <Upload className="w-3 h-3" />
                            )}
                            {uploadingImage ? 'Uploading...' : 'Upload Thumbnail'}
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleImageUpload}
                              className="hidden"
                            />
                          </label>
                          <input
                            type="url"
                            value={imageUrl}
                            onChange={(e) => {
                              setImageUrl(e.target.value)
                              setImageHash('')
                              setImagePreview(e.target.value)
                            }}
                            placeholder="Or paste Thumbnail URL"
                            className="flex-1 min-w-[160px] px-3 py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer">
                        {uploadingImage ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        {uploadingImage ? 'Uploading...' : 'Upload Image'}
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleImageUpload}
                          className="hidden"
                        />
                      </label>
                      <span className="text-[11px] text-slate-400">or</span>
                      <input
                        type="url"
                        value={imageUrl}
                        onChange={(e) => {
                          setImageUrl(e.target.value)
                          setImageHash('')
                          setImagePreview(e.target.value)
                        }}
                        placeholder="Paste Image URL (https://...)"
                        className="flex-1 min-w-[180px] px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Primary Text</label>
                  <textarea
                    rows={3}
                    value={primaryText}
                    onChange={(e) => setPrimaryText(e.target.value)}
                    placeholder="Write the main ad copy shown above your image..."
                    className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Headline</label>
                    <input
                      type="text"
                      value={headline}
                      onChange={(e) => setHeadline(e.target.value)}
                      placeholder="Short punchy headline"
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      Description (Optional)
                    </label>
                    <input
                      type="text"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Sub-headline"
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                </div>

                {selectedObjective.isClickToWhatsApp ? (
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      WhatsApp Business Number (Optional fallback)
                    </label>
                    <input
                      type="text"
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                      placeholder="+919876543210"
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold mb-1.5">Destination URL</label>
                      <input
                        type="url"
                        value={destinationUrl}
                        onChange={(e) => setDestinationUrl(e.target.value)}
                        placeholder="https://yoursite.com/offer"
                        className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">CTA Button</label>
                      <select
                        value={ctaType}
                        onChange={(e) => setCtaType(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                      >
                        {CTA_OPTIONS.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Live Ad Card Preview */}
              <div className="lg:col-span-2">
                <div className="text-xs font-semibold mb-2 text-slate-500">Live Ad Preview</div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden shadow-sm">
                  <div className="p-3 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
                    <div className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                      {selectedPageName.charAt(0)}
                    </div>
                    <div>
                      <div className="text-xs font-bold leading-tight">{selectedPageName}</div>
                      <div className="text-[10px] text-slate-400">Sponsored</div>
                    </div>
                  </div>

                  <div className="px-3 py-2 text-xs whitespace-pre-wrap min-h-[42px]">
                    {primaryText || 'Your primary ad text will appear here...'}
                  </div>

                  <div className="aspect-square bg-slate-200 dark:bg-slate-800 flex items-center justify-center overflow-hidden">
                    {mediaMode === 'video' ? (
                      videoPreview ? (
                        <video
                          src={videoPreview}
                          controls
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-1 text-slate-400 text-xs">
                          <Video className="w-6 h-6" />
                          <span>Ad Video Preview</span>
                        </div>
                      )
                    ) : previewImg ? (
                      <img src={previewImg} alt="Ad preview" className="w-full h-full object-cover" />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400 text-xs">
                        <ImageIcon className="w-6 h-6" />
                        <span>Ad Image Preview</span>
                      </div>
                    )}
                  </div>

                  <div className="p-3 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">
                        {headline || 'Your Headline Here'}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {description || destinationUrl || 'WhatsApp Chat'}
                      </div>
                    </div>
                    <span className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-[11px] font-bold shrink-0">
                      {selectedObjective.isClickToWhatsApp
                        ? 'Send Message'
                        : CTA_OPTIONS.find((c) => c.value === ctaType)?.label || 'Learn More'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Step 4: Review & Launch */
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="text-slate-400 text-[11px]">Campaign</div>
                  <div className="font-bold mt-0.5">{campaignName}</div>
                </div>
                <div>
                  <div className="text-slate-400 text-[11px]">Objective &amp; Status</div>
                  <div className="font-bold mt-0.5">
                    {selectedObjective.label} • {launchStatus}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 text-[11px]">Daily Budget</div>
                  <div className="font-bold mt-0.5">
                    {dailyBudget} {currency} / day
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 text-[11px]">Audience &amp; Placements</div>
                  <div className="font-bold mt-0.5">
                    {countries.join(', ')} • Ages {ageMin}–{ageMax} ({gender}) • {placements === 'ALL' ? 'FB + IG (Advantage+)' : placements === 'FACEBOOK' ? 'Facebook Only' : 'Instagram Only'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 text-[11px]">Facebook Page</div>
                  <div className="font-bold mt-0.5">
                    {selectedPageName} ({pageId})
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 text-[11px]">Headline</div>
                  <div className="font-bold mt-0.5">{headline}</div>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Clicking <strong>Publish to Meta Ads</strong> will create the Campaign, Ad Set, Ad Creative, and Ad in Meta Ads Manager.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        {!launchResult && (
          <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <button
              type="button"
              onClick={() => (step === 1 ? resetAndClose() : setStep((s) => s - 1))}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <ChevronLeft className="w-4 h-4" />
              {step === 1 ? 'Cancel' : 'Back'}
            </button>

            {step < 4 ? (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
              >
                Next
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLaunch}
                disabled={launching}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
              >
                {launching ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Publishing...
                  </>
                ) : (
                  <>
                    <Rocket className="w-4 h-4" />
                    Publish to Meta Ads
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
