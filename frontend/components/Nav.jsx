
'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Bell, Home, LayoutDashboard, Plus, CreditCard, Send, History } from 'lucide-react'
import ConnectButton from '@/components/ConnectButton'
import { useNotifications } from '@/hooks/useNotifications'

function NavLink({ href, children }) {
  const pathname = usePathname()
  const active = pathname === href || (href !== '/' && pathname.startsWith(href))
  return (
    <Link
      href={href}
      className={`rounded-panel px-3 py-1.5 text-sm transition ${
        active ? 'bg-raised text-text' : 'text-muted hover:text-text'
      }`}
    >
      {children}
    </Link>
  )
}

function MobileTab({ href, icon: Icon, label, badge = 0 }) {
  const pathname = usePathname()
  const active = pathname === href || (href !== '/' && pathname.startsWith(href))
  return (
    <Link href={href}
      className={`relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] ${
        active ? 'text-text' : 'text-muted'
      }`}>
      <Icon size={18} />
      {label}
      {badge > 0 && (
        <span className="absolute right-1/2 top-1 grid h-3.5 min-w-3.5 -translate-x-[-14px] place-items-center rounded-full bg-risk px-0.5 text-[8px] font-bold text-white">
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </Link>
  )
}

export default function Nav({ isIssuer = false, isHolder = false, notifyAddress = null }) {
  const { unread } = useNotifications(notifyAddress)

  return (
    <>
    <header className="sticky top-0 z-40 border-b border-line bg-ink/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
        <Link href="/" className="flex items-center gap-2">
          <svg width="22" height="22" viewBox="0 0 26 26" aria-hidden="true">
            <circle cx="10" cy="13" r="7.5" fill="none" stroke="#F2F4FF" strokeWidth="2" />
            <circle cx="17" cy="13" r="7.5" fill="none" stroke="#22D3EE" strokeWidth="2" />
          </svg>
          <span className="font-display text-base font-semibold tracking-tight">FlowCard</span>
        </Link>

        <nav className="hidden items-center gap-1 sm:flex">
          {isIssuer && <NavLink href="/issuer">Dashboard</NavLink>}
          {isIssuer && <NavLink href="/issuer/new">Issue card</NavLink>}
          {isHolder && <NavLink href="/card">My card</NavLink>}
          {isHolder && <NavLink href="/card/send">Send</NavLink>}
          {isHolder && <NavLink href="/card/history">History</NavLink>}
        </nav>

        <div className="flex items-center gap-2.5">
          {notifyAddress && (
            <Link
              href="/notifications"
              className="relative rounded-panel border border-line p-2 text-muted transition hover:text-text"
              aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
            >
              <Bell size={16} />
              {unread > 0 && (
                <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-risk px-1 text-[10px] font-bold text-white">
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </Link>
          )}
          <ConnectButton />
        </div>
      </div>
    </header>

      {/* mobile bottom tab bar — the phone-native way to move around */}
      {(isIssuer || isHolder) && (
        <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-ink/95 backdrop-blur sm:hidden"
             aria-label="Mobile navigation">
          <MobileTab href="/" icon={Home} label="Home" />
          {isIssuer && <MobileTab href="/issuer" icon={LayoutDashboard} label="Dashboard" />}
          {isIssuer && <MobileTab href="/issuer/new" icon={Plus} label="Issue" />}
          {isHolder && <MobileTab href="/card" icon={CreditCard} label="Card" />}
          {isHolder && <MobileTab href="/card/send" icon={Send} label="Send" />}
          {isHolder && <MobileTab href="/card/history" icon={History} label="History" />}
          {notifyAddress && <MobileTab href="/notifications" icon={Bell} label="Alerts" badge={unread} />}
        </nav>
      )}
    </>
  )
}