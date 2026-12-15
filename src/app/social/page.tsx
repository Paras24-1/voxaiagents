'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabaseClient'
import { useOrg } from '@/contexts/OrgContext'
import Sidebar from '@/components/Sidebar'
import {
  Share2,
  Send,
  Upload,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Image as ImageIcon,
  Video,
  FileText,
  ArrowRight,
} from 'lucide-react'

export const dynamic = 'force-dynamic'

interface PageWithIg {
  id: string
  name: string
  picture?: string | null
  instagram_account?: {
    id: string
    username: string
    profile_picture_url?: string | null
  } | null
}

export default function SocialPostsPage() {
  const { profile, loading: authLoading } = useOrg()
  const router = useRouter()
  const initializedOrgRef = useRef<string | null>(null)

  const [connLoading, setConnLoading] = useState(true)
  const [connected, setConnected] = useState(false)
  const [accountId, setAccountId] = useState('')

  const [pages, setPages] = useState<PageWithIg[]>([])
  const [loadingPages, setLoadingPages] = useState(false)
  const [pageId, setPageId] = useState('')
  const [igAccountId, setIgAccountId] = useState('')

  const [postToFb, setPostToFb] = useState(true)
  const [postToIg, setPostToIg] = useState(false)
  const [mediaType, setMediaType] = useState<'text' | 'image' | 'video'>('image')
  const [message, setMessage] = useState('')
  const [link, setLink] = useState('')
  const [mediaUrl, setMediaUrl] = useState('')
  const [uploading, setUploading] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<Record<
    string,
    { success: boolean; id?: string; error?: string }
  > | null>(null)

  useEffect(() => {
    if (!authLoading && !profile) router.push('/login')
    if (!authLoading && profile?.role === 'employee') router.push('/chats')
  }, [authLoading, profile, router])

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const { data: { session } } = await supabase.auth.getSession()
    return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}
  }, [])

  const loadPages = useCallback(
    async (accId: string) => {
      setLoadingPages(true)
      try {
        const headers = await getAuthHeaders()
        const res = await fetch(
          `/api/meta-ads/assets?type=pages&accountId=${encodeURIComponent(accId)}`,
          { headers }
        )
        const data = await res.json()
        if (res.ok && Array.isArray(data.pages)) {
          setPages(data.pages)
          if (data.pages.length > 0) {
            const first = data.pages[0]
            setPageId((prev) => prev || first.id)
            setIgAccountId((prev) => prev || first.instagram_account?.id || '')
          }
        }
      } finally {
        setLoadingPages(false)
      }
    },
    [getAuthHeaders]
  )

  useEffect(() => {
    const orgId = profile?.org_id
    if (!orgId) return
    if (initializedOrgRef.current === orgId) return
    initializedOrgRef.current = orgId

    const init = async () => {
      setConnLoading(true)
      try {
        const headers = await getAuthHeaders()
        const res = await fetch('/api/meta-ads/connection', { headers })
        const data = await res.json()
        const isConn = Boolean(data.connected)
        setConnected(isConn)
        setAccountId(data.accountId || '')
        if (isConn) {
          await loadPages(data.accountId || '')
        }
      } catch (err: any) {
        setError(err.message || 'Failed to check Meta connection')
      } finally {
        setConnLoading(false)
      }
    }
    init()
  }, [profile?.org_id, getAuthHeaders, loadPages])

  const handlePageSelect = (newPageId: string) => {
    setPageId(newPageId)
    const matched = pages.find((p) => p.id === newPageId)
    setIgAccountId(matched?.instagram_account?.id || '')
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setError('')
    try {
      const headers = await getAuthHeaders()
      const formData = new FormData()
      formData.append('file', file)

      const res = await fetch('/api/upload', {
        method: 'POST',
        headers,
        body: formData,
      })
      const data = await res.json()
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Failed to upload media')
      }
      setMediaUrl(data.url)
      if (file.type?.startsWith('video/')) setMediaType('video')
      else if (file.type?.startsWith('image/')) setMediaType('image')
    } catch (err: any) {
      setError(err.message || 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setResults(null)

    const platforms: Array<'facebook' | 'instagram'> = []
    if (postToFb) platforms.push('facebook')
    if (postToIg) platforms.push('instagram')

    if (platforms.length === 0) {
      setError('Select at least one platform (Facebook or Instagram).')
      return
    }
    if (postToFb && !pageId.trim()) {
      setError('Select or enter a Facebook Page ID.')
      return
    }
    if (postToIg && !igAccountId.trim()) {
      setError('Instagram Business Account ID is required to post on Instagram.')
      return
    }
    if (postToIg && (mediaType === 'text' || !mediaUrl.trim())) {
      setError('Instagram requires an Image or Video URL.')
      return
    }
    if (mediaType !== 'text' && !mediaUrl.trim()) {
      setError('Please upload a file or paste a public media URL.')
      return
    }

    setPublishing(true)
    try {
      const headers = await getAuthHeaders()
      const res = await fetch('/api/meta-ads/social-post', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageId: pageId.trim(),
          instagramAccountId: igAccountId.trim() || undefined,
          platforms,
          mediaType,
          message: message.trim(),
          mediaUrl: mediaUrl.trim() || undefined,
          link: link.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (data.results) {
        setResults(data.results)
      }
      if (!res.ok && !data.results) {
        throw new Error(data.error || 'Failed to publish post')
      }
    } catch (err: any) {
      setError(err.message || 'Publish failed')
    } finally {
      setPublishing(false)
    }
  }

  if (authLoading || connLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300">
          <RefreshCw className="w-5 h-5 animate-spin text-emerald-500" />
          <span className="text-sm font-medium">Loading Social Posts...</span>
        </div>
      </div>
    )
  }

  const selectedPage = pages.find((p) => p.id === pageId)
  const displayPageName = selectedPage?.name || 'Your Facebook Page'

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-30 bg-white/80 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Sidebar />
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-600 text-white shadow-sm">
                <Share2 className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base sm:text-lg font-bold tracking-tight">
                  Social Posts (FB &amp; IG)
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Publish organic posts directly to Facebook Pages and Instagram
                </p>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {!connected ? (
          <div className="max-w-lg mx-auto mt-10 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Share2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-bold">Connect Meta Account First</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Connect your Meta token in Meta Ads Manager to load your Facebook Pages and linked Instagram accounts.
              </p>
            </div>
            <Link
              href="/ads"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              Go to Meta Ads
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : (
          <div className="grid lg:grid-cols-5 gap-6">
            {/* Composer */}
            <form
              onSubmit={handlePublish}
              className="lg:col-span-3 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5"
            >
              {error && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300 text-xs">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {results && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  {Object.entries(results).map(([platform, r]) => (
                    <div key={platform} className="flex items-start gap-2">
                      {r.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className="font-bold capitalize">{platform}: </span>
                        {r.success ? (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            Published (ID: {r.id})
                          </span>
                        ) : (
                          <span className="text-red-600 dark:text-red-400">{r.error}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Platforms */}
              <div>
                <label className="block text-xs font-semibold mb-2">Publish To</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPostToFb((v) => !v)}
                    className={`px-4 py-2.5 rounded-xl text-xs font-semibold border text-left transition-all ${
                      postToFb
                        ? 'bg-blue-600/10 border-blue-500 text-blue-600 dark:text-blue-400'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                  >
                    Facebook Page {postToFb ? '✓' : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPostToIg((v) => {
                        const next = !v
                        if (next && mediaType === 'text') setMediaType('image')
                        return next
                      })
                    }}
                    className={`px-4 py-2.5 rounded-xl text-xs font-semibold border text-left transition-all ${
                      postToIg
                        ? 'bg-pink-600/10 border-pink-500 text-pink-600 dark:text-pink-400'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                  >
                    Instagram{' '}
                    {selectedPage?.instagram_account
                      ? `(@${selectedPage.instagram_account.username})`
                      : ''}{' '}
                    {postToIg ? '✓' : ''}
                  </button>
                </div>
              </div>

              {/* Page & IG Account */}
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold">Facebook Page</label>
                    <button
                      type="button"
                      onClick={() => loadPages(accountId)}
                      disabled={loadingPages}
                      className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {loadingPages ? 'Loading...' : 'Refresh'}
                    </button>
                  </div>
                  {pages.length > 0 ? (
                    <select
                      value={pageId}
                      onChange={(e) => handlePageSelect(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={pageId}
                      onChange={(e) => setPageId(e.target.value)}
                      placeholder="Facebook Page ID"
                      className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  )}
                </div>

                {postToIg && (
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      Instagram Business Account ID
                    </label>
                    <input
                      type="text"
                      value={igAccountId}
                      onChange={(e) => setIgAccountId(e.target.value)}
                      placeholder="Auto-filled if linked to Page"
                      className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                )}
              </div>

              {/* Post Type */}
              <div>
                <label className="block text-xs font-semibold mb-1.5">Post Type</label>
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                  {[
                    { id: 'image', label: 'Image', icon: ImageIcon },
                    { id: 'video', label: 'Video / Reel', icon: Video },
                    ...(!postToIg ? [{ id: 'text', label: 'Text / Link', icon: FileText }] : []),
                  ].map((t) => {
                    const Icon = t.icon
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setMediaType(t.id as 'text' | 'image' | 'video')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          mediaType === t.id
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {t.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {mediaType !== 'text' && (
                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    {mediaType === 'video' ? 'Video' : 'Image'} (Upload or Public URL)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer">
                      {uploading ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {uploading
                        ? 'Uploading...'
                        : `Upload ${mediaType === 'video' ? 'Video' : 'Image'}`}
                      <input
                        type="file"
                        accept={mediaType === 'video' ? 'video/*' : 'image/*'}
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                    </label>
                    <input
                      type="url"
                      value={mediaUrl}
                      onChange={(e) => setMediaUrl(e.target.value)}
                      placeholder="https://... (public media URL)"
                      className="flex-1 min-w-[200px] px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1.5">Caption / Post Text</label>
                <textarea
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Write your Facebook & Instagram caption..."
                  className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>

              {mediaType === 'text' && postToFb && (
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Link URL (Optional)</label>
                  <input
                    type="url"
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    placeholder="https://yoursite.com"
                    className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={publishing || uploading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                >
                  {publishing ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Publishing...
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      Publish Post
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* Live Preview */}
            <div className="lg:col-span-2">
              <div className="text-xs font-semibold mb-2 text-slate-500">Live Post Preview</div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
                <div className="p-3.5 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800">
                  <div className="w-8 h-8 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">
                    {displayPageName.charAt(0)}
                  </div>
                  <div>
                    <div className="text-xs font-bold leading-tight">{displayPageName}</div>
                    <div className="text-[10px] text-slate-400">
                      {[postToFb && 'Facebook', postToIg && 'Instagram'].filter(Boolean).join(' • ') ||
                        'Select platform'}
                    </div>
                  </div>
                </div>

                <div className="px-3.5 py-2.5 text-xs whitespace-pre-wrap min-h-[48px]">
                  {message || 'Your post caption will appear here...'}
                </div>

                {mediaType !== 'text' && (
                  <div className="aspect-square bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-hidden">
                    {mediaUrl ? (
                      mediaType === 'video' ? (
                        <video src={mediaUrl} controls className="w-full h-full object-cover" />
                      ) : (
                        <img src={mediaUrl} alt="Post preview" className="w-full h-full object-cover" />
                      )
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400 text-xs">
                        {mediaType === 'video' ? (
                          <Video className="w-6 h-6" />
                        ) : (
                          <ImageIcon className="w-6 h-6" />
                        )}
                        <span>Media Preview</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
