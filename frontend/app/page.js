// app/page.js
// Landing + role router. Disconnected → hero with the live card showcase.
// Connected → detect role and offer the right doors (issuer / holder / new).

'use client'

import Link from 'next/link'
import { useAccount } from 'wagmi'
import { ArrowRight, CreditCard, LayoutDashboard, Sparkles, PenLine, Bot, ShieldCheck, FileText } from 'lucide-react'
import Nav from '@/components/Nav'
import VirtualCard from '@/components/VirtualCard'
import { useRole } from '@/hooks/useRole'
import { useCard } from '@/hooks/useCard'

function Door({ href, icon: Icon, title, desc }) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-4 rounded-panel border border-line bg-surface p-5 transition hover:border-accent/50 hover:bg-raised"
    >
      <div className="grid h-11 w-11 shrink-0 place-items-center rounded-panel bg-accent/15 text-accent">
        <Icon size={20} />
      </div>
      <div className="flex-1">
        <div className="font-display font-semibold">{title}</div>
        <div className="text-sm text-muted">{desc}</div>
      </div>
      <ArrowRight size={18} className="text-muted transition group-hover:translate-x-1 group-hover:text-text" />
    </Link>
  )
}

export default function Home() {
  const { address, isConnected } = useAccount()
  const { loading, isIssuer, isHolder, holderCard, issuedCards } = useRole(
    isConnected ? address : null
  )

  // Live subscription for the hero card — balance, countdown and usage update
  // in realtime when the agents top up. Falls back to the useRole snapshot
  // until the first live payload arrives.
  const { card: liveCard, spentThisInterval, flash } = useCard(holderCard?.id)
  const hero = liveCard || holderCard

  // Demo card for the hero (replaced by real data once connected)
  const demo = {
    name: 'Alice Salary Card',
    holder: '0xe7535cEd754Ad3eb141db64aADcD525D73D7eeaf',
    balance: '8.50', monthlyAmount: '5', spentThisInterval: '1.5',
    nextTopUpAt: Math.floor(Date.now() / 1000) + 96,
    status: 'ACTIVE',
    delegationHash: '0x4840264d232ce66899b319d305a579b7e7c20ee3a4669da68aff5dd4ed719b9e',
  }

  return (
    <>
      <Nav
        isIssuer={isIssuer}
        isHolder={isHolder}
        notifyAddress={holderCard?.holder || issuedCards[0]?.issuer || null}
      />

      <main className="mx-auto max-w-5xl px-4">
        {/* ── Hero ── */}
        <section className="grid items-center gap-10 py-14 md:grid-cols-2 md:py-20">
          <div>
            <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-glow">
              <span className="live-dot" /> Agents are running on Sepolia
            </p>
            <h1 className="font-display text-4xl font-bold leading-tight md:text-5xl">
              A salary card that
              <br />
              pays itself.
            </h1>
            <p className="mt-4 max-w-md text-muted">
              Issue a card once with one signature. An agent network tops it up
              every cycle — verified rates, fraud-checked spending, AI reports.
              Everything onchain.
            </p>

            {!isConnected && (
              <div className="mt-7 text-sm text-muted">
                Connect your wallet (top right) to issue a card or open yours.
              </div>
            )}
          </div>

          <div className={flash ? 'balance-updated' : undefined}>
            <VirtualCard {...(isHolder && hero
              ? {
                  name: hero.name,
                  holder: hero.holder,
                  balance: hero.currentBalance,
                  monthlyAmount: hero.monthlyAmount,
                  spentThisInterval: String(spentThisInterval ?? 0),
                  nextTopUpAt: hero.nextTopUpAt,
                  status: hero.status,
                  delegationHash: hero.delegationHash,
                  createdAt: hero.createdAt,
                }
              : demo)} />
          </div>
        </section>

        {/* ── Doors (connected) ── */}
        {isConnected && !loading && (
          <section className="grid gap-3 pb-20 md:grid-cols-2">
            {isIssuer && (
              <Door
                href="/issuer"
                icon={LayoutDashboard}
                title={`Issuer dashboard`}
                desc={`${issuedCards.length} card${issuedCards.length === 1 ? '' : 's'} issued`}
              />
            )}
            {isHolder && (
              <Door
                href="/card"
                icon={CreditCard}
                title="My card"
                desc={`${hero.name} — ${hero.currentBalance} USDC available`}
              />
            )}
            {!isIssuer && (
              <Door
                href="/issuer/new"
                icon={Sparkles}
                title="Issue your first card"
                desc="Fund it with USDC, set a monthly amount, sign once"
              />
            )}
            {!isIssuer && !isHolder && (
              <Door
                href="/setup"
                icon={CreditCard}
                title="Activate your account"
                desc="One-time smart account setup with testnet funds"
              />
            )}
          </section>
        )}

        {isConnected && loading && (
          <div className="pb-20 text-sm text-muted">Checking your cards…</div>
        )}

        {/* ── How it works ── */}
        <section className="border-t border-line py-14">
          <h2 className="text-center font-display text-2xl font-bold">How it works</h2>
          <p className="mx-auto mt-2 max-w-md text-center text-sm text-muted">
            One signature sets it up. Autonomous agents run the rest — onchain, every cycle.
          </p>
          <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { icon: PenLine, t: 'Sign once', d: 'The issuer signs a single ERC-7710 delegation: agents may top up this card, nothing else.' },
              { icon: Bot, t: 'Agents top up', d: 'Every cycle, two agents coordinate — verified rate, single-use redelegation, onchain top-up.' },
              { icon: ShieldCheck, t: 'Spend safely', d: 'Holders pay GPay-style; every recipient is fraud-checked through a paid x402 API first.' },
              { icon: FileText, t: 'AI reports', d: 'Mistral writes a spending report each cycle. Balances and activity update live.' },
            ].map((s, i) => (
              <div key={s.t} className="rounded-panel border border-line bg-surface p-5">
                <div className="flex items-center gap-2.5">
                  <div className="grid h-9 w-9 place-items-center rounded-panel bg-accent/15 text-accent">
                    <s.icon size={17} />
                  </div>
                  <span className="text-xs font-semibold text-muted">STEP {i + 1}</span>
                </div>
                <h3 className="mt-3 font-display font-semibold">{s.t}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{s.d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── What powers it ── */}
        <section className="border-t border-line py-14">
          <div className="grid gap-8 md:grid-cols-2">
            <div>
              <h2 className="font-display text-2xl font-bold">Built on open standards</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                FlowCard composes four primitives into one product: ERC-7710 delegations
                for scoped permissions, agent-to-agent redelegation for the top-up pipeline,
                x402 for paid API calls between agents, and smart accounts so every action
                is a signature — never a stored key.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {['ERC-7710', 'A2A redelegation', 'x402 paid APIs', 'ERC-4337 smart accounts', 'Mistral AI'].map((t) => (
                  <span key={t} className="rounded-full border border-line bg-surface px-3 py-1 text-xs text-muted">{t}</span>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 self-center">
              {[
                ['1', 'signature to issue a card'],
                ['2', 'paid x402 calls per cycle'],
                ['0', 'private keys in the app'],
              ].map(([n, l]) => (
                <div key={l} className="rounded-panel border border-line bg-surface p-4 text-center">
                  <div className="digits text-3xl font-bold text-glow">{n}</div>
                  <div className="mt-1.5 text-[11px] leading-tight text-muted">{l}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── footer ── */}
        <footer className="border-t border-line py-8 text-center text-xs text-muted">
          <div className="flex items-center justify-center gap-2">
            <svg width="16" height="16" viewBox="0 0 26 26" aria-hidden="true">
              <circle cx="10" cy="13" r="7.5" fill="none" stroke="#F2F4FF" strokeWidth="2" />
              <circle cx="17" cy="13" r="7.5" fill="none" stroke="#22D3EE" strokeWidth="2" />
            </svg>
            <span className="font-display font-semibold text-text">FlowCard</span>
          </div>
          <p className="mt-2">Programmable salary cards · USDC on Sepolia</p>
        </footer>
      </main>
    </>
  )
}