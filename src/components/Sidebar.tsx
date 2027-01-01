'use client'

import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { useOrg } from '@/contexts/OrgContext'
import { isOsmoRo2Org } from '@/lib/osmoPhonebooks'
import { isThyrocareOrg } from '@/lib/thyrocareConfig'
import { useTheme } from 'next-themes'
import AdminPanel from '@/components/admin/AdminPanel'
import SettingsPanel from '@/components/admin/SettingsPanel'
import { supabase } from '@/lib/supabaseClient'
import { 
  Menu, X, BarChart2, MessageSquare, Calendar, Users, 
  Send, Sun, Moon, Settings, LogOut, Package, PhoneCall, ShoppingBag, Mail, Shield, MessageCircle, Globe, GitBranch, Brain, Sparkles, Megaphone, Share2, Trash2, ClipboardList, Layers
} from 'lucide-react'

export default function Sidebar() {
  const [mounted, setMounted] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [showAdmin, setShowAdmin] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [privacyUrl, setPrivacyUrl] = useState('/privacy-policy.html')
  const [unreadCount, setUnreadCount] = useState<number>(0)

  useEffect(() => {
    setMounted(true)
    const handleOpen = () => setIsOpen(true)
    const handleClose = () => setIsOpen(false)
    window.addEventListener('open-sidebar', handleOpen)
    window.addEventListener('close-sidebar', handleClose)
    return () => {
      window.removeEventListener('open-sidebar', handleOpen)
      window.removeEventListener('close-sidebar', handleClose)
    }
  }, [])

  // Lock body scroll whenever the drawer is open to prevent background scrolling
  useEffect(() => {
    if (typeof document === 'undefined') return
    if (isOpen) {
      document.body.style.overflow = 'hidden'
      document.body.style.touchAction = 'none'
    } else {
      document.body.style.overflow = ''
      document.body.style.touchAction = ''
    }
    return () => {
      document.body.style.overflow = ''
      document.body.style.touchAction = ''
    }
  }, [isOpen])

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hostname.includes('10xyourbusiness')) {
      setPrivacyUrl('https://app.10xyourbusiness.in/privacy-policy.html')
    }
  }, [])
  
  const { profile, org, signOut } = useOrg()
  const router = useRouter()
  const pathname = usePathname()
  const { theme, setTheme } = useTheme()
  
  const isAdmin = profile?.role === 'admin' || profile?.role === 'owner'
  const isDark = theme === 'dark'

  const toggleSidebar = () => setIsOpen(!isOpen)
  const closeSidebar = () => setIsOpen(false)

  const handleSignOut = async () => {
    await signOut()
    router.push('/login')
  }

  useEffect(() => {
    if (org?.name) {
      document.title = `${org.name} — Workspace Dashboard`
    }
  }, [org?.name])

  useEffect(() => {
    if (!profile?.org_id) return
    const fetchUnread = async () => {
      try {
        const { data, error } = await supabase.rpc('get_unread_count', { p_org_id: profile.org_id })
        if (!error && typeof data === 'number') {
          setUnreadCount(data)
          return
        }
        const { count } = await supabase
          .from('conversations')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', profile.org_id)
          .gt('unread_count', 0)
        if (typeof count === 'number') {
          setUnreadCount(count)
        }
      } catch (err) {
        console.error('Failed to fetch unread count:', err)
      }
    }
    fetchUnread()

    const handleRefresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      fetchUnread()
    }

    const interval = setInterval(handleRefresh, 60000)
    window.addEventListener('focus', handleRefresh)
    document.addEventListener('visibilitychange', handleRefresh)
    window.addEventListener('update-conversation', handleRefresh)

    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', handleRefresh)
      document.removeEventListener('visibilitychange', handleRefresh)
      window.removeEventListener('update-conversation', handleRefresh)
    }
  }, [profile?.org_id])

  const isVoiceOnly = Boolean(org?.voice_only)
  const showEmployeeLog = isOsmoRo2Org(org, profile?.email)
  const showThyrocareAdMappings = isThyrocareOrg(org)

  const navItems = [
    {
      name: 'Analytics',
      href: '/analytics',
      icon: BarChart2,
      visible: !isVoiceOnly && isAdmin
    },
    {
      name: 'Meta Ads',
      href: '/ads',
      icon: Megaphone,
      visible: !isVoiceOnly && isAdmin
    },
    {
      name: 'Social Posts',
      href: '/social',
      icon: Share2,
      visible: !isVoiceOnly && isAdmin
    },
    {
      name: 'Chats',
      href: '/chats',
      icon: MessageSquare,
      visible: !isVoiceOnly
    },
    {
      name: 'Canned Replies',
      href: '/canned-replies',
      icon: MessageCircle,
      visible: !isVoiceOnly
    },
    {
      name: 'Meta Templates',
      href: '/templates',
      icon: Sparkles,
      visible: !isVoiceOnly
    },
    {
      name: 'Bot Brain',
      href: '/bot-brain',
      icon: Brain,
      visible: !isVoiceOnly
    },
    {
      name: 'Voice AI',
      href: '/voice',
      icon: PhoneCall,
      visible: true
    },
    {
      name: 'Call Summaries',
      href: '/voice/summaries',
      icon: ClipboardList,
      visible: isVoiceOnly || Boolean(org?.has_voice_ai)
    },
    {
      name: 'Comments',
      href: '/comments',
      icon: MessageCircle,
      visible: !isVoiceOnly && Boolean(org?.has_comments_crm)
    },
    {
      name: 'Booking Calendar',
      href: '/calendar',
      icon: Calendar,
      visible: !isVoiceOnly
    },
    {
      name: 'Followups',
      href: '/followups',
      icon: Calendar,
      visible: !isVoiceOnly
    },
    {
      name: 'Followup Workflows',
      href: '/workflows',
      icon: GitBranch,
      visible: !isVoiceOnly
    },
    {
      name: 'Lead CRM',
      href: '/leads',
      icon: Users,
      visible: true
    },
    {
      name: 'Employee Log',
      href: '/employee-log',
      icon: ClipboardList,
      visible: showEmployeeLog
    },
    {
      name: 'Ad Mappings',
      href: '/ad-mappings',
      icon: Layers,
      visible: !isVoiceOnly && showThyrocareAdMappings
    },
    {
      name: 'Products',
      href: '/products',
      icon: Package,
      visible: !isVoiceOnly
    },
    {
      name: 'Orders & Status',
      href: '/orders',
      icon: ShoppingBag,
      visible: !isVoiceOnly && Boolean(org?.has_orders_crm)
    },
    {
      name: 'Email Inbox',
      href: '/emails',
      icon: Mail,
      visible: !isVoiceOnly && Boolean(org?.has_emails_crm)
    },
    {
      name: 'Bulk Message',
      href: '/bulk',
      icon: Send,
      visible: !isVoiceOnly
    },
    {
      name: 'Leads Scraper',
      href: '/scraper',
      icon: Globe,
      visible: !isVoiceOnly
    },
    {
      name: 'Trash',
      href: '/trash',
      icon: Trash2,
      visible: true
    }
  ]

  return (
    <>
      {/* Top Bar Navigation Trigger: Hamburger Menu + Logged in User Profile Badge */}
      <div className="flex items-center gap-2 self-center shrink-0">
        <button
          onClick={toggleSidebar}
          className="p-2 sm:p-2.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-200 hover:text-emerald-400 border border-slate-700/80 hover:border-emerald-500/50 transition-all shadow-md shrink-0 flex items-center justify-center active:scale-95"
          title="Open navigation menu"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5 text-emerald-400" />
        </button>

        {profile && (
          <div 
            onClick={toggleSidebar}
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700/80 text-slate-100 shadow-md cursor-pointer hover:bg-slate-800 transition-all select-none"
            title={`Logged in as ${profile.name || profile.email} (${profile.role})`}
          >
            <div className="w-6 h-6 rounded-full bg-emerald-500 text-white font-extrabold text-[11px] flex items-center justify-center uppercase shadow-2xs shrink-0">
              {(profile.name || profile.email || 'U').charAt(0)}
            </div>
            <div className="flex flex-col text-left leading-tight max-w-[130px] sm:max-w-[200px]">
              <span className="text-xs font-bold text-white truncate">
                {profile.name || profile.email}
              </span>
              <span className="text-[9.5px] font-semibold text-emerald-400 capitalize truncate">
                {org?.name ? `${org.name} • ${profile.role}` : profile.role}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Slide-out Sidebar Drawer Overlay & Panel via Portal */}
      {mounted && createPortal(
        <>
          <div 
            className={`fixed inset-0 bg-black/80 backdrop-blur-sm z-[99998] transition-opacity duration-300 touch-none overscroll-none ${
              isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
            }`}
            onClick={closeSidebar}
          />

          <div className={`
            fixed top-0 left-0 bottom-0 h-full w-72 max-w-[85vw] bg-slate-900 border-r border-slate-800 text-slate-100 z-[99999]
            transform transition-transform duration-300 ease-out flex flex-col justify-between shadow-2xl overflow-hidden overscroll-contain touch-pan-y
            pt-safe pb-safe
            ${isOpen ? 'translate-x-0' : '-translate-x-full'}
          `}>
        
        {/* Top Header inside Drawer */}
        <div className="p-4 border-b border-slate-800 bg-emerald-600 text-white shrink-0">
          <div className="flex items-center justify-between">
            <span className="font-extrabold text-sm truncate pr-2">{org?.name || 'Navigation Menu'}</span>
            <button 
              onClick={closeSidebar}
              className="p-1 rounded-lg hover:bg-emerald-700 text-white transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {profile && (
            <div className="mt-2.5 pt-2.5 border-t border-emerald-500/40 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-emerald-800 text-white font-black text-xs flex items-center justify-center uppercase shrink-0 border border-emerald-400/30">
                {(profile.name || profile.email || 'U').charAt(0)}
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <span className="text-xs font-bold truncate text-white">{profile.name || 'User'}</span>
                <span className="text-[10px] text-emerald-100 truncate">{profile.email}</span>
              </div>
              <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-emerald-800 text-emerald-200 border border-emerald-500/30 shrink-0">
                {profile.role}
              </span>
            </div>
          )}
        </div>

        {/* Middle Section: Nav Items (Scrollable with min-h-0) */}
        <div 
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-1 touch-pan-y"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <nav className="space-y-1">
            {navItems.filter(item => item.visible).map((item) => {
              const Icon = item.icon
              const isActive = pathname === item.href
              
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  onClick={closeSidebar}
                  className={`
                    flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-all
                    ${isActive 
                      ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 font-bold' 
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent'
                    }
                  `}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span className="truncate">{item.name}</span>
                  </div>
                </Link>
              )
            })}

            {/* AI Dashboard Analyst Trigger */}
            <button
              onClick={() => {
                closeSidebar()
                window.dispatchEvent(new Event('open-dashboard-ai'))
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 transition-all"
            >
              <Sparkles className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>AI Analyst</span>
            </button>

            {/* Team Option (Admin Panel Trigger) */}
            {isAdmin && (
              <button
                onClick={() => {
                  closeSidebar()
                  setShowAdmin(true)
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800/70 hover:text-white transition-all border border-transparent"
              >
                <Users className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>Team</span>
              </button>
            )}
          </nav>
        </div>

        {/* Bottom Section */}
        <div className="p-4 border-t border-slate-800 space-y-2 bg-slate-950 shrink-0">
          
          {/* Theme Toggle */}
          <button
            onClick={() => setTheme(isDark ? 'light' : 'dark')}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-blue-400" />}
            <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
          </button>

          {/* Settings Trigger (Available to all users for Change Password; admins see org settings too) */}
          <button
            onClick={() => {
              closeSidebar()
              setShowSettings(true)
            }}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
          >
            <Settings className="w-4 h-4 text-slate-400" />
            <span>Settings</span>
          </button>

          {/* Privacy Policy */}
          <Link
            href={privacyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
          >
            <Shield className="w-4 h-4 text-slate-400" />
            <span>Privacy Policy</span>
          </Link>

          {/* Sign Out */}
          <button
            onClick={handleSignOut}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/10 transition-colors"
          >
            <LogOut className="w-4 h-4 text-red-400" />
            <span>Sign Out</span>
          </button>
        </div>

          </div>
        </>,
        document.body
      )}

      {/* Shared Modals */}
      {showAdmin && (
        <AdminPanel onClose={() => setShowAdmin(false)} />
      )}
      {showSettings && (
        <SettingsPanel onClose={() => setShowSettings(false)} />
      )}
    </>
  )
}
