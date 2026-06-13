// app/card/page.js
// The holder's home: the live card front-and-center, interval stats,
// status banners, and the two actions that matter — Send and History.
// Fully realtime: balance flashes when the agents top it up.

'use client'

import Link from 'next/link'
import { useAccount } from 'wagmi'
import { Send, History, BellRing, ArrowRight } from 'lucide-react'
import Nav from '@/components/Nav'
import VirtualCard from '@/components/VirtualCard'
import { useRole } from '@/hooks/useRole'
import { useCard } from '@/hooks/useCard'
import { usdc, secondsUntil, countdown } from '@/lib/format'

function Stat({ label, value, accent = false }) {
  return (
    <div className="rounded-panel border border-line bg-surface px-4 py-3">
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`digits mt-0.5 text-lg font-semibold ${accent ? 'text-glow' : 'text-text'}`}>
        {value}
      </div>
    </div>
  )
}

export default function MyCardPage() {
  const { address, isConnected } = useAccount()
  const { loading, isHolder, holderCard } = useRole(isConnected ? address : null)
  const { card: live, spentThisInterval, flash } = useCard(holderCard?.id)
  const card = live || holderCard

  if (!isConnected) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center text-muted">
        Connect your wallet to see your card.
      </main></>
    )
  }
  if (!loading && !isHolder) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-muted">This wallet doesn't hold a card yet.</p>
        <Link href="/setup" className="mt-3 inline-block text-sm text-accent hover:underline">
          Activate your account →
        </Link>
      </main></>
    )
  }
  if (loading || !card) {
    return (
      <><Nav isHolder /><main className="mx-auto max-w-xl px-4 py-10">
        <div className="aspect-[8/5] w-full animate-pulse rounded-card bg-surface" />
      </main></>
    )
  }

  const balance = parseFloat(card.currentBalance || 0)
  const monthly = parseFloat(card.monthlyAmount || 0)
  const lowBalance = monthly > 0 && balance > 0 && balance / monthly <= 0.2
  const secs = secondsUntil(card.nextTopUpAt)

  return (
    <>
      <Nav isHolder notifyAddress={card.holder} />
      <main className="mx-auto max-w-xl px-4 py-8">

        {/* status banners */}
        {card.status === 'PAUSED' && (
          <div className="mb-4 rounded-panel border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
            Your card is paused by the issuer — spending and top-ups are on hold.
          </div>
        )}
        {card.status === 'REVOKED' && (
          <div className="mb-4 rounded-panel border border-risk/40 bg-risk/10 px-4 py-3 text-sm text-risk">
            This card has been revoked. Remaining funds were returned to the issuer.
          </div>
        )}
        {card.status === 'ACTIVE' && balance === 0 && (
          <div className="mb-4 rounded-panel border border-risk/40 bg-risk/10 px-4 py-3 text-sm text-risk">
            Balance is empty — the next top-up arrives in {countdown(secs)}.
          </div>
        )}
        {card.status === 'ACTIVE' && lowBalance && (
          <div className="mb-4 flex items-center gap-2 rounded-panel border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
            <BellRing size={15} /> Running low — under 20% of your monthly amount left.
          </div>
        )}

        {/* the card */}
        <div className={flash ? 'balance-updated' : undefined}>
          <VirtualCard
            name={card.name}
            holder={card.holder}
            balance={card.currentBalance}
            monthlyAmount={card.monthlyAmount}
            spentThisInterval={String(spentThisInterval ?? 0)}
            nextTopUpAt={card.nextTopUpAt}
            status={card.status}
            delegationHash={card.delegationHash}
            createdAt={card.createdAt}
          />
        </div>

        {/* stats */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          <Stat label="Available" value={`${usdc(balance)}`} />
          <Stat label="Spent this cycle" value={usdc(spentThisInterval ?? 0)} />
          <Stat
            label="Next top-up"
            value={card.status === 'ACTIVE' ? countdown(secs) : '—'}
            accent={card.status === 'ACTIVE'}
          />
        </div>

        {/* actions */}
        <div className="mt-6 grid grid-cols-2 gap-3">
          <Link
            href="/card/send"
            aria-disabled={card.status !== 'ACTIVE'}
            className={`group flex items-center justify-center gap-2 rounded-panel py-3.5 text-sm font-semibold transition ${
              card.status === 'ACTIVE'
                ? 'bg-accent text-white hover:bg-accent/85'
                : 'pointer-events-none bg-surface text-muted'
            }`}
          >
            <Send size={16} /> Send
          </Link>
          <Link
            href="/card/history"
            className="group flex items-center justify-center gap-2 rounded-panel border border-line py-3.5 text-sm font-semibold text-text transition hover:bg-raised"
          >
            <History size={16} /> History
          </Link>
        </div>

        <p className="mt-6 text-center text-[11px] text-muted">
          Top-ups arrive automatically every cycle via the agent network — no
          action needed from you. <Link href="/notifications" className="text-accent hover:underline">Notifications →</Link>
        </p>
      </main>
    </>
  )
}