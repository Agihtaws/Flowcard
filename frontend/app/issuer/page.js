'use client'

import Link from 'next/link'
import { useAccount } from 'wagmi'
import { Plus, CreditCard, Coins, Wallet } from 'lucide-react'
import Nav from '@/components/Nav'
import VirtualCard from '@/components/VirtualCard'
import AgentFeed from '@/components/AgentFeed'
import CardHealthBanner from '@/components/CardHealthBanner'
import { useRole } from '@/hooks/useRole'
import { usdc } from '@/lib/format'

function Total({ icon: Icon, label, value }) {
  return (
    <div className="flex items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3.5">
      <div className="grid h-9 w-9 place-items-center rounded-panel bg-accent/15 text-accent">
        <Icon size={16} />
      </div>
      <div>
        <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
        <div className="digits text-lg font-semibold">{value}</div>
      </div>
    </div>
  )
}

export default function IssuerDashboard() {
  const { address, isConnected } = useAccount()
  const { loading, isIssuer, isHolder, issuedCards, holderCard } = useRole(
    isConnected ? address : null
  )

  if (!isConnected) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center text-muted">
        Connect your wallet to see your issuer dashboard.
      </main></>
    )
  }

  const totalMonthly = issuedCards.reduce((s, c) => s + parseFloat(c.monthlyAmount || 0), 0)
  const totalBalance = issuedCards.reduce((s, c) => s + parseFloat(c.currentBalance || 0), 0)
  const activeCount = issuedCards.filter((c) => c.status === 'ACTIVE').length

  return (
    <>
      <Nav isIssuer={isIssuer} isHolder={isHolder} notifyAddress={issuedCards[0]?.issuer || holderCard?.holder || null} />
      <main className="mx-auto max-w-5xl px-4 py-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold">Issuer dashboard</h1>
            <p className="mt-1 text-sm text-muted">
              {issuedCards.length
                ? `${activeCount} of ${issuedCards.length} card${issuedCards.length === 1 ? '' : 's'} active — agents handle the rest.`
                : 'Issue your first card — one signature, then it runs itself.'}
            </p>
          </div>
          <Link href="/issuer/new"
            className="flex items-center gap-2 rounded-panel bg-accent px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-accent/85">
            <Plus size={16} /> Issue card
          </Link>
        </div>

        {loading && (
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1].map((i) => <div key={i} className="aspect-[8/5] animate-pulse rounded-card bg-surface" />)}
          </div>
        )}

        {!loading && issuedCards.length > 0 && (
          <>
            {/* health alerts — only the cards that actually need attention render anything */}
            <div className="mt-6 space-y-2">
              {issuedCards
                .filter((c) => c.status === 'ACTIVE')
                .map((c) => <CardHealthBanner key={c.id} cardId={c.id} />)}
            </div>

            {/* totals */}
            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              <Total icon={CreditCard} label="Cards issued" value={issuedCards.length} />
              <Total icon={Coins} label="Monthly commitment" value={`${usdc(totalMonthly)} USDC`} />
              <Total icon={Wallet} label="On cards right now" value={`${usdc(totalBalance)} USDC`} />
            </div>

            {/* cards grid */}
            <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {issuedCards.map((c) => (
                <Link key={c.id} href={`/issuer/card/${c.id}`}
                  className="transition hover:-translate-y-0.5 hover:opacity-95">
                  <VirtualCard
                    size="sm"
                    name={c.name}
                    holder={c.holder}
                    balance={c.currentBalance}
                    monthlyAmount={c.monthlyAmount}
                    nextTopUpAt={c.nextTopUpAt}
                    status={c.status}
                    delegationHash={c.delegationHash}
                    createdAt={c.createdAt}
                  />
                </Link>
              ))}
            </div>

            {/* the agents at work */}
            <div className="mt-8">
              <AgentFeed cardIds={issuedCards.map((c) => c.id)} />
            </div>
          </>
        )}

        {!loading && issuedCards.length === 0 && (
          <div className="mt-14 rounded-panel border border-dashed border-line p-12 text-center">
            <CreditCard size={36} className="mx-auto text-muted" />
            <p className="mt-4 text-muted">No cards yet.</p>
            <Link href="/issuer/new"
              className="mt-5 inline-flex items-center gap-2 rounded-panel bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent/85">
              <Plus size={16} /> Issue your first card
            </Link>
          </div>
        )}
      </main>
    </>
  )
}