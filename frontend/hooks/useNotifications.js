// hooks/useNotifications.js
// Live notifications for an address (use the SMART ACCOUNT address for
// holders — that's where the backend sends them). New rows arrive by
// realtime INSERT, so the bell badge ticks up on its own mid-demo.

'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  getNotifications,
  getUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
} from '@/lib/api'
import { subscribeToTable } from '@/lib/supabase'

export function useNotifications(address) {
  const [items, setItems] = useState([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)

  const addr = address?.toLowerCase()

  const load = useCallback(async () => {
    if (!addr) return
    try {
      const [list, count] = await Promise.all([getNotifications(addr), getUnreadCount(addr)])
      setItems(list.notifications || [])
      setUnread(count.unread || 0)
    } catch {
      /* keep last known state */
    } finally {
      setLoading(false)
    }
  }, [addr])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!addr) return
    const unsub = subscribeToTable(
      'notifications',
      { event: 'INSERT', filter: `recipient_address=eq.${addr}` },
      (payload) => {
        setItems((prev) => [payload.new, ...prev])
        setUnread((u) => u + 1)
      }
    )
    return unsub
  }, [addr])

  const markRead = useCallback(async (id) => {
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
    setUnread((u) => Math.max(0, u - 1))
    try { await markNotificationRead(id) } catch { load() }
  }, [load])

  const markAllRead = useCallback(async () => {
    setItems((prev) => prev.map((n) => ({ ...n, read: true })))
    setUnread(0)
    try { await markAllNotificationsRead(addr) } catch { load() }
  }, [addr, load])

  return { notifications: items, unread, loading, markRead, markAllRead, refetch: load }
}