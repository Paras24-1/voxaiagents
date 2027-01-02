'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'

export default function CapacitorBridge() {
  const router = useRouter()

  useEffect(() => {
    let cleanupFns: Array<() => void> = []

    async function initCapacitor() {
      try {
        const { Capacitor } = await import('@capacitor/core')
        if (!Capacitor.isNativePlatform()) return

        // 1. Configure Status Bar
        try {
          const { StatusBar, Style } = await import('@capacitor/status-bar')
          await StatusBar.setStyle({ style: Style.Dark })
          await StatusBar.setBackgroundColor({ color: '#0b0f19' })
        } catch (e) {
          console.warn('StatusBar plugin not available:', e)
        }

        // 2. Configure Android Back Button
        try {
          const { App } = await import('@capacitor/app')
          const backHandle = await App.addListener('backButton', ({ canGoBack }) => {
            if (window.history.length > 1 && canGoBack) {
              window.history.back()
            } else {
              App.minimizeApp()
            }
          })
          cleanupFns.push(() => backHandle.remove())
        } catch (e) {
          console.warn('App backButton listener not available:', e)
        }

        // 3. Configure FCM Push Notifications ONLY when the native APK has Firebase configured.
        // Calling PushNotifications.register() on older APKs without google-services.json
        // throws a fatal native exception ("Default FirebaseApp is not initialized") on Android.
        const pushEnabledForBuild =
          typeof window !== 'undefined' &&
          (process.env.NEXT_PUBLIC_ENABLE_NATIVE_PUSH === 'true' ||
            window.localStorage.getItem('voxai_push_enabled') === '1')

        if (pushEnabledForBuild) {
          try {
            const { PushNotifications } = await import('@capacitor/push-notifications')

            await PushNotifications.createChannel({
              id: 'voxai_alerts',
              name: 'VOX AI Alerts',
              description: 'New leads, incoming messages, and follow-up reminders',
              importance: 5,
              visibility: 1,
              sound: 'default',
              vibration: true,
            }).catch(() => {})

            let lastToken: string | null = null
            const syncToken = async (token: string) => {
              try {
                const { data: { session } } = await supabase.auth.getSession()
                if (!session?.access_token) return
                await fetch('/api/push/register', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${session.access_token}`,
                  },
                  body: JSON.stringify({
                    token,
                    platform: Capacitor.getPlatform() || 'android',
                  }),
                })
              } catch (err) {
                console.warn('[push] Failed to sync token:', err)
              }
            }

            const regHandle = await PushNotifications.addListener('registration', (tok) => {
              lastToken = tok.value
              syncToken(tok.value)
            })
            cleanupFns.push(() => regHandle.remove())

            const errHandle = await PushNotifications.addListener('registrationError', (err) => {
              console.warn('[push] Registration error:', err)
            })
            cleanupFns.push(() => errHandle.remove())

            const tapHandle = await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
              const targetUrl = action.notification?.data?.url
              if (targetUrl && typeof targetUrl === 'string') {
                router.push(targetUrl)
              }
            })
            cleanupFns.push(() => tapHandle.remove())

            const { data: authSub } = supabase.auth.onAuthStateChange((event) => {
              if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && lastToken) {
                syncToken(lastToken)
              }
            })
            cleanupFns.push(() => authSub.subscription.unsubscribe())

            const perm = await PushNotifications.checkPermissions()
            if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
              const req = await PushNotifications.requestPermissions()
              if (req.receive === 'granted') {
                await PushNotifications.register()
              }
            } else if (perm.receive === 'granted') {
              await PushNotifications.register()
            }
          } catch (e) {
            console.warn('PushNotifications plugin not available:', e)
          }
        }
      } catch (err) {
        console.error('Failed to initialize Capacitor bridge:', err)
      }
    }

    initCapacitor()
    return () => {
      cleanupFns.forEach((fn) => {
        try { fn() } catch {}
      })
    }
  }, [router])

  return null
}
