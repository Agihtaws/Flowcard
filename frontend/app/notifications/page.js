// app/notifications/page.js
// The full list behind the bell: top-ups, balance warnings, status changes.
// Realtime (new rows slide in mid-demo), tap to mark read, mark-all.

'use client'

import Link from 'next/link'
import { useAccount } from 'wagmi'
import { ArrowLeft, Bell, BellRing, CheckCheck, Coins, Pause, Play, Ban, AlertTriangle } from 'lucide-react'
import Nav from '@/components/Nav'
import { useRole } from '@/hooks/useRole'
import { useNotifications } from '@/hooks/useNotifications'

const TYPE_STYLE = [
  { match: /top.?up/i,           icon: Coins,         cls: 'text-safe' },
  { match: /low|warn|balance/i,  icon: AlertTriangle, cls: 'text-warn' },
  { match: /pause/i,             icon: Pause,         cls: 'text-warn' },
  { match: /resume/i,            icon: Play,          cls: 'text-safe' },
  { match: /revoke/i,            icon: Ban,           cls: 'text-risk' },
]

function styleFor(n) {
  const key = `${n.type || ''} ${n.title || ''}`
  for (const s of TYPE_STYLE) if (s.match.test(key)) return s
  return { icon: BellRing, cls: 'text-accent' }
}

function timeOf(t) {
  if (!t) return ''
  const d = new Date(t)
  const diff = (Date.now() - d.getTime()) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return d.toLocaleDateString()
}

export default function NotificationsPage() {
  const { address, isConnected } = useAccount()
  const { isIssuer, isHolder, holderCard, issuedCards } = useRole(isConnected ? address : null)

  // Notifications are addressed to SMART accounts — holder's card account,
  // or the issuer's smart account (same on every issued card).
  const notifyAddress = holderCard?.holder || issuedCards[0]?.issuer || null
  const { notifications, unread, loading, markRead, markAllRead } = useNotifications(notifyAddress)

  if (!isConnected) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center text-muted">
        Connect your wallet to see notifications.
      </main></>
    )
  }

  return (
    <>
      <Nav isIssuer={isIssuer} isHolder={isHolder} notifyAddress={notifyAddress} />
      <main className="mx-auto max-w-xl px-4 py-8">
        <Link href="/" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-text">
          <ArrowLeft size={14} /> Home
        </Link>

        <div className="flex items-center justify-between">
          <h1 className="font-display text-2xl font-bold">Notifications</h1>
          {unread > 0 && (
            <button onClick={markAllRead}
              className="flex items-center gap-1.5 rounded-panel border border-line px-3.5 py-2 text-xs text-muted transition hover:text-text">
              <CheckCheck size={13} /> Mark all read
            </button>
          )}
        </div>

        <div className="mt-5">
          {loading && [0, 1, 2].map((i) => (
            <div key={i} className="my-2 h-16 animate-pulse rounded-panel bg-surface" />
          ))}

          {!loading && notifications.length === 0 && (
            <div className="py-14 text-center">
              <Bell size={32} className="mx-auto text-muted" />
              <p className="mt-3 text-sm text-muted">
                Nothing yet — top-ups, balance warnings and card changes land here.
              </p>
            </div>
          )}

          {notifications.map((n) => {
            const s = styleFor(n)
            const Icon = s.icon
            return (
              <button key={n.id}
                onClick={() => !n.read && markRead(n.id)}
                className={`flex w-full items-start gap-3 rounded-panel border px-3.5 py-2.5 text-left transition my-1.5 ${
                  n.read ? 'border-line bg-surface opacity-65' : 'border-accent/30 bg-accent/5 hover:bg-accent/10'
                }`}>
                <Icon size={16} className={`mt-0.5 shrink-0 ${s.cls}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{n.title || n.type || 'Notification'}</p>
                  {(n.message || n.body) && (
                    <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted">{n.message || n.body}</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-[10px] text-muted">{timeOf(n.created_at)}</span>
                  {!n.read && <span className="h-2 w-2 rounded-full bg-accent" />}
                </div>
              </button>
            )
          })}
        </div>
      </main>
    </>
  )
}