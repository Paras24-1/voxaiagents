'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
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
  Heart,
  MessageCircle,
  ExternalLink,
  Trash2,
  Search,
  Plus,
  X,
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

interface SocialPostItem {
  id: string
  platform: 'facebook' | 'instagram'
  caption: string
  mediaUrl: string | null
  videoUrl?: string | null
  mediaType: string
  permalink: string | null
  createdAt: string
  likes: number
  comments: number
  shares: number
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

  // Feed state
  const [feedLoading, setFeedLoading] = useState(false)
  const [facebookPosts, setFacebookPosts] = useState<SocialPostItem[]>([])
  const [instagramPosts, setInstagramPosts] = useState<SocialPostItem[]>([])
  const [fbFeedError, setFbFeedError] = useState<string | null>(null)
  const [igFeedError, setIgFeedError] = useState<string | null>(null)
  const [platformTab, setPlatformTab] = useState<'all' | 'facebook' | 'instagram'>('all')
  const [search, setSearch] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)

  // Composer state
  const [composerOpen, setComposerOpen] = useState(false)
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

  const fetchPostsFeed = useCallback(
    async (targetPageId: string, targetIgId: string) => {
      if (!targetPageId && !targetIgId) return
      setFeedLoading(true)
      setFbFeedError(null)
      setIgFeedError(null)
      try {
        const headers = await getAuthHeaders()
        const params = new URLSearchParams()
        if (targetPageId) params.set('pageId', targetPageId)
        if (targetIgId) params.set('instagramAccountId', targetIgId)

        const res = await fetch(`/api/meta-ads/social-posts?${params.toString()}`, { headers })
        const data = await res.json()
        if (res.ok) {
          setFacebookPosts(data.facebookPosts || [])
          setInstagramPosts(data.instagramPosts || [])
          setFbFeedError(data.fbError || null)
          setIgFeedError(data.igError || null)
        }
      } finally {
        setFeedLoading(false)
      }
    },
    [getAuthHeaders]
  )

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
            const resolvedPageId = pageId || first.id
            const matched = data.pages.find((p: PageWithIg) => p.id === resolvedPageId) || first
            const resolvedIgId = igAccountId || matched.instagram_account?.id || ''
            setPageId(resolvedPageId)
            setIgAccountId(resolvedIgId)
            await fetchPostsFeed(resolvedPageId, resolvedIgId)
          }
        }
      } finally {
        setLoadingPages(false)
      }
    },
    [getAuthHeaders, pageId, igAccountId, fetchPostsFeed]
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

  const handlePageSelect = async (newPageId: string) => {
    setPageId(newPageId)
    const matched = pages.find((p) => p.id === newPageId)
    const nextIgId = matched?.instagram_account?.id || ''
    setIgAccountId(nextIgId)
    await fetchPostsFeed(newPageId, nextIgId)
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
      // Always refresh the feed after publish attempt so new posts appear immediately
      await fetchPostsFeed(pageId.trim(), igAccountId.trim())
    } catch (err: any) {
      setError(err.message || 'Publish failed')
    } finally {
      setPublishing(false)
    }
  }

  const handleDeleteFbPost = async (post: SocialPostItem) => {
    if (!confirm('Delete this Facebook post?')) return
    setDeletingId(post.id)
    try {
      const headers = await getAuthHeaders()
      const params = new URLSearchParams({ postId: post.id, pageId })
      const res = await fetch(`/api/meta-ads/social-posts?${params.toString()}`, {
        method: 'DELETE',
        headers,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to delete post')
      setFacebookPosts((prev) => prev.filter((p) => p.id !== post.id))
    } catch (err: any) {
      setError(err.message || 'Delete failed')
    } finally {
      setDeletingId(null)
    }
  }

  const allPosts = useMemo(() => {
    const merged =
      platformTab === 'facebook'
        ? facebookPosts
        : platformTab === 'instagram'
        ? instagramPosts
        : [...facebookPosts, ...instagramPosts]

    return merged
      .filter((p) => !search.trim() || p.caption.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }, [facebookPosts, instagramPosts, platformTab, search])

  const totalLikes = useMemo(
    () =>
      facebookPosts.reduce((s, p) => s + p.likes, 0) +
      instagramPosts.reduce((s, p) => s + p.likes, 0),
    [facebookPosts, instagramPosts]
  )
  const totalComments = useMemo(
    () =>
      facebookPosts.reduce((s, p) => s + p.comments, 0) +
      instagramPosts.reduce((s, p) => s + p.comments, 0),
    [facebookPosts, instagramPosts]
  )

  if (authLoading || connLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300">
          <RefreshCw className="w-5 h-5 animate-spin text-emerald-500" />
          <span className="text-sm font-medium">Loading Social Posts Manager...</span>
        </div>
      </div>
    )
  }

  const selectedPage = pages.find((p) => p.id === pageId)
  const displayPageName = selectedPage?.name || 'Your Facebook Page'

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/80 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Sidebar />
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-600 text-white shadow-sm">
                <Share2 className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base sm:text-lg font-bold tracking-tight">
                  Social Posts Manager
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Manage &amp; publish Facebook and Instagram posts
                </p>
              </div>
            </div>
          </div>

          {connected && (
            <div className="flex flex-wrap items-center gap-2">
              {pages.length > 0 && (
                <select
                  value={pageId}
                  onChange={(e) => handlePageSelect(e.target.value)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none"
                >
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.instagram_account ? ` (@${p.instagram_account.username})` : ''}
                    </option>
                  ))}
                </select>
              )}

              <button
                onClick={() => fetchPostsFeed(pageId, igAccountId)}
                disabled={feedLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${feedLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <button
                onClick={() => setComposerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
              >
                {composerOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {composerOpen ? 'Close Composer' : 'Create Post'}
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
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
          <>
            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              {[
                { label: 'Facebook Posts', value: facebookPosts.length, color: 'text-blue-600 dark:text-blue-400' },
                { label: 'Instagram Posts', value: instagramPosts.length, color: 'text-pink-600 dark:text-pink-400' },
                { label: 'Total Likes', value: totalLikes.toLocaleString(), color: 'text-rose-600 dark:text-rose-400' },
                { label: 'Total Comments', value: totalComments.toLocaleString(), color: 'text-emerald-600 dark:text-emerald-400' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs"
                >
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {stat.label}
                  </div>
                  <div className={`text-xl font-bold mt-1 ${stat.color}`}>
                    {feedLoading ? '—' : stat.value}
                  </div>
                </div>
              ))}
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300 text-xs">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {results && (
              <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs shadow-xs">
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

            {/* Collapsible Composer + Live Preview */}
            {composerOpen && (
              <div className="grid lg:grid-cols-5 gap-6 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-500/40 shadow-md">
                <form onSubmit={handlePublish} className="lg:col-span-3 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold">New Facebook / Instagram Post</h2>
                    <button
                      type="button"
                      onClick={() => loadPages(accountId)}
                      disabled={loadingPages}
                      className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {loadingPages ? 'Refreshing Pages...' : 'Refresh Pages'}
                    </button>
                  </div>

                  {/* Platforms */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setPostToFb((v) => !v)}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold border text-left transition-all ${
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
                      className={`px-4 py-2 rounded-xl text-xs font-semibold border text-left transition-all ${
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

                  {postToIg && (
                    <div>
                      <label className="block text-xs font-semibold mb-1">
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

                  {/* Post Type */}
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

                  {mediaType !== 'text' && (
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
                  )}

                  <textarea
                    rows={3}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Write your Facebook & Instagram caption..."
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />

                  {mediaType === 'text' && postToFb && (
                    <input
                      type="url"
                      value={link}
                      onChange={(e) => setLink(e.target.value)}
                      placeholder="Link URL (Optional)"
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={publishing || uploading}
                      className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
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
                  <div className="text-xs font-semibold mb-2 text-slate-500">Live Preview</div>
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden">
                    <div className="p-3 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
                      <div className="w-7 h-7 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">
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
                    <div className="px-3 py-2 text-xs whitespace-pre-wrap min-h-[38px]">
                      {message || 'Your post caption will appear here...'}
                    </div>
                    {mediaType !== 'text' && (
                      <div className="aspect-video bg-slate-200 dark:bg-slate-800 flex items-center justify-center overflow-hidden">
                        {mediaUrl ? (
                          mediaType === 'video' ? (
                            <video src={mediaUrl} controls className="w-full h-full object-cover" />
                          ) : (
                            <img src={mediaUrl} alt="Preview" className="w-full h-full object-cover" />
                          )
                        ) : (
                          <span className="text-xs text-slate-400">Media Preview</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Feed Warnings */}
            {(fbFeedError || igFeedError) && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                {fbFeedError && <div>Facebook Feed: {fbFeedError}</div>}
                {igFeedError && <div>Instagram Feed: {igFeedError}</div>}
              </div>
            )}

            {/* Posts Management Feed */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                  {[
                    { id: 'all', label: `All (${facebookPosts.length + instagramPosts.length})` },
                    { id: 'facebook', label: `Facebook (${facebookPosts.length})` },
                    { id: 'instagram', label: `Instagram (${instagramPosts.length})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setPlatformTab(tab.id as 'all' | 'facebook' | 'instagram')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        platformTab === tab.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search posts by caption..."
                    className="pl-8 pr-3 py-1.5 rounded-xl text-xs bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none"
                  />
                </div>
              </div>

              {allPosts.length === 0 ? (
                <div className="py-14 text-center text-xs text-slate-400">
                  {feedLoading ? 'Loading published posts...' : 'No published posts found for this account.'}
                </div>
              ) : (
                <div className="p-4 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {allPosts.map((post) => (
                    <div
                      key={`${post.platform}-${post.id}`}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden flex flex-col justify-between"
                    >
                      <div>
                        {/* Card Top */}
                        <div className="px-3.5 py-2.5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              post.platform === 'facebook'
                                ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                                : 'bg-pink-500/15 text-pink-600 dark:text-pink-400'
                            }`}
                          >
                            {post.platform} • {post.mediaType}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {post.createdAt ? new Date(post.createdAt).toLocaleDateString() : ''}
                          </span>
                        </div>

                        {/* Media */}
                        {post.mediaUrl && (
                          <div className="aspect-video bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <img
                              src={post.mediaUrl}
                              alt="Post media"
                              className="w-full h-full object-cover"
                            />
                          </div>
                        )}

                        {/* Caption */}
                        <div className="p-3.5 text-xs text-slate-700 dark:text-slate-300 line-clamp-3 whitespace-pre-wrap">
                          {post.caption || <span className="italic text-slate-400">No caption</span>}
                        </div>
                      </div>

                      {/* Footer: Engagement + Actions */}
                      <div className="px-3.5 py-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Heart className="w-3.5 h-3.5 text-rose-500" />
                            {post.likes}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MessageCircle className="w-3.5 h-3.5 text-blue-500" />
                            {post.comments}
                          </span>
                          {post.platform === 'facebook' && (
                            <span className="inline-flex items-center gap-1">
                              <Share2 className="w-3.5 h-3.5 text-emerald-500" />
                              {post.shares}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {post.permalink && (
                            <a
                              href={post.permalink}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="View live post"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-500 hover:bg-blue-500/10"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          {post.platform === 'facebook' && (
                            <button
                              onClick={() => handleDeleteFbPost(post)}
                              disabled={deletingId === post.id}
                              title="Delete Facebook post"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-red-500 hover:bg-red-500/10 disabled:opacity-40"
                            >
                              {deletingId === post.id ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
