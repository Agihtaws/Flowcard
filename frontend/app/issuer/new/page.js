// app/issuer/new/page.js
// Issue a card: the "sign once" moment. Live card preview while typing,
// then a four-step ceremony with MetaMask narrating each signature:
//   1. Sign the delegation (typed data — THE signature)
//   2. Approve USDC (12 months allowance)
//   3. Create the card onchain
//   4. Register with the agent network
// All wallet-signed. The agents take over the moment step 4 lands.

'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useAccount, useWalletClient } from 'wagmi'
import { isAddress } from 'viem'
import {
  PenLine, Coins, CreditCard, Bot, Loader2, Check, ExternalLink, ArrowLeft, Sparkles,
} from 'lucide-react'
import Nav from '@/components/Nav'
import VirtualCard from '@/components/VirtualCard'
import { useToast } from '@/components/Toast'
import { useRole } from '@/hooks/useRole'
import { friendlyTxError } from '@/lib/flowcard'
import {
  getOrchestratorAddress, getHolderSmartAddress,
  signRootDelegation, approveUsdc, createCardOnchain, registerCard,
} from '@/lib/issuerFlow'
import { etherscanTx } from '@/lib/format'

const STEPS = [
  { key: 'delegate', icon: PenLine,    title: 'Sign the delegation',   desc: 'One typed-data signature: "the agent may top up this card — nothing else."' },
  { key: 'approve',  icon: Coins,      title: 'Approve USDC',          desc: '12 months of allowance for the FlowCard contract.' },
  { key: 'create',   icon: CreditCard, title: 'Create the card',       desc: 'The card is born onchain with its initial funds.' },
  { key: 'register', icon: Bot,        title: 'Hand off to the agents', desc: 'The agent network takes over top-ups. You never sign again.' },
]

export default function IssueCardPage() {
  const { address, isConnected } = useAccount()
  const { data: walletClient } = useWalletClient()
  const toast = useToast()
  const { refetch } = { refetch: null } // role refresh happens on navigation
  useRole(isConnected ? address : null) // keeps nav state warm

  // form
  const [holderEOA, setHolderEOA] = useState('')
  const [name, setName] = useState('')
  const [monthly, setMonthly] = useState('5')
  const [initial, setInitial] = useState('5')
  const [email, setEmail] = useState('')

  // holder derivation
  const [holderSmart, setHolderSmart] = useState(null) // { address, deployed }
  useEffect(() => {
    setHolderSmart(null)
    if (!isAddress(holderEOA)) return
    if (address && holderEOA.toLowerCase() === address.toLowerCase()) return
    let cancelled = false
    getHolderSmartAddress(holderEOA)
      .then((r) => { if (!cancelled) setHolderSmart(r) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [holderEOA, address])

  // ceremony state
  const [phase, setPhase] = useState('form')   // form | running | success
  const [stepIdx, setStepIdx] = useState(-1)   // index of step in progress
  const [stepDone, setStepDone] = useState([]) // keys completed
  const [result, setResult] = useState(null)

  const selfIssue = isAddress(holderEOA) && address && holderEOA.toLowerCase() === address.toLowerCase()
  const monthlyN = parseFloat(monthly)
  const initialN = parseFloat(initial)
  const emailOk = !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  const formOk =
    isAddress(holderEOA) && !selfIssue && name.trim().length >= 3 &&
    monthlyN > 0 && initialN >= 0 && emailOk && !!walletClient

  async function issue() {
    if (!formOk) return
    setPhase('running')
    setStepDone([])
    try {
      // STEP 1 — delegation
      setStepIdx(0)
      const orchestrator = await getOrchestratorAddress()
      const { serialized, delegationHash } = await signRootDelegation(walletClient, orchestrator)
      setStepDone((d) => [...d, 'delegate'])

      // STEP 2 — approval
      setStepIdx(1)
      const approval = await approveUsdc(walletClient, monthlyN)
      setStepDone((d) => [...d, 'approve'])

      // STEP 3 — createCard
      setStepIdx(2)
      const holder = holderSmart || (await getHolderSmartAddress(holderEOA))
      const { txHash, cardId } = await createCardOnchain(walletClient, {
        holderSmartAddress: holder.address,
        name: name.trim(),
        monthlyAmount: monthlyN,
        initialFund: initialN,
      })
      setStepDone((d) => [...d, 'create'])

      // STEP 4 — register with the agents
      setStepIdx(3)
      await registerCard({
        cardId, serialized, delegationHash,
        issuerEOA: address, holderEOA,
        issuerEmail: email.trim() || undefined,
      })
      setStepDone((d) => [...d, 'register'])

      setResult({ cardId, txHash, approvalTx: approval.txHash || null, holderDeployed: holder.deployed })
      setPhase('success')
    } catch (err) {
      toast.error(friendlyTxError(err))
      setPhase('form')
      setStepIdx(-1)
    }
  }

  if (!isConnected) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center text-muted">
        Connect your wallet to issue a card.
      </main></>
    )
  }

  return (
    <>
      <Nav isIssuer />
      <main className="mx-auto max-w-4xl px-4 py-8">
        <Link href="/issuer" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-text">
          <ArrowLeft size={14} /> Dashboard
        </Link>

        {/* ── SUCCESS ── */}
        {phase === 'success' && result && (
          <div className="mx-auto max-w-md text-center">
            <Sparkles size={48} className="mx-auto text-glow" />
            <h1 className="mt-4 font-display text-2xl font-bold">Card #{result.cardId} is live</h1>
            <p className="mt-2 text-sm text-muted">
              The agent network will top it up automatically every cycle.
              You signed once — you're done forever.
            </p>
            <div className="mt-5 space-y-2 text-left text-xs">
              <a href={etherscanTx(result.txHash)} target="_blank" rel="noreferrer"
                 className="flex items-center justify-between rounded-panel border border-line bg-surface px-3.5 py-2.5 text-muted transition hover:text-text">
                Card creation transaction <ExternalLink size={12} />
              </a>
              {!result.holderDeployed && (
                <p className="rounded-panel border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-warn">
                  The holder's smart account isn't activated yet — they should visit
                  /setup before their first payment.
                </p>
              )}
            </div>
            <div className="mt-7 flex justify-center gap-3">
              <Link href={`/issuer/card/${result.cardId}`}
                className="rounded-panel bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent/85">
                Open card #{result.cardId}
              </Link>
              <Link href="/issuer" className="rounded-panel border border-line px-5 py-2.5 text-sm text-muted transition hover:text-text">
                Dashboard
              </Link>
            </div>
          </div>
        )}

        {phase !== 'success' && (
          <div className="grid items-start gap-10 md:grid-cols-2">
            {/* ── form ── */}
            <div>
              <h1 className="font-display text-2xl font-bold">Issue a card</h1>
              <p className="mt-1.5 text-sm text-muted">Sign once. The agents handle every month after.</p>

              <fieldset disabled={phase === 'running'} className="mt-6 space-y-5">
                <div>
                  <label className="text-xs font-medium uppercase tracking-wider text-muted">Cardholder wallet (EOA)</label>
                  <input
                    value={holderEOA}
                    onChange={(e) => setHolderEOA(e.target.value.trim())}
                    placeholder="0x… their wallet address"
                    spellCheck={false}
                    className="digits mt-1.5 w-full rounded-panel border border-line bg-surface px-3.5 py-3 text-sm focus:border-accent focus:outline-none"
                  />
                  {selfIssue && <p className="mt-1.5 text-xs text-risk">You can't issue a card to yourself.</p>}
                  {holderSmart && (
                    <p className="digits mt-1.5 text-xs text-muted">
                      Their card account: {holderSmart.address.slice(0, 10)}…
                      {holderSmart.deployed ? ' (activated ✓)' : ' (not activated yet — that\u2019s okay)'}
                    </p>
                  )}
                </div>

                <div>
                  <label className="text-xs font-medium uppercase tracking-wider text-muted">Card name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value.slice(0, 40))}
                    placeholder="June Salary, Kid's Allowance…"
                    className="mt-1.5 w-full rounded-panel border border-line bg-surface px-3.5 py-3 text-sm focus:border-accent focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium uppercase tracking-wider text-muted">
                    Your email <span className="normal-case text-muted/60">(optional — monthly AI reports land here)</span>
                  </label>
                  <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value.trim())}
                    type="email"
                    placeholder="you@company.com"
                    className="mt-1.5 w-full rounded-panel border border-line bg-surface px-3.5 py-3 text-sm focus:border-accent focus:outline-none"
                  />
                  {!emailOk && <p className="mt-1.5 text-xs text-risk">That doesn't look like an email address.</p>}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium uppercase tracking-wider text-muted">Monthly top-up</label>
                    <div className="relative mt-1.5">
                      <input value={monthly} onChange={(e) => setMonthly(e.target.value.replace(/[^0-9.]/g, ''))}
                        inputMode="decimal"
                        className="digits w-full rounded-panel border border-line bg-surface px-3.5 py-3 pr-14 text-sm focus:border-accent focus:outline-none" />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">USDC</span>
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-medium uppercase tracking-wider text-muted">Initial funds</label>
                    <div className="relative mt-1.5">
                      <input value={initial} onChange={(e) => setInitial(e.target.value.replace(/[^0-9.]/g, ''))}
                        inputMode="decimal"
                        className="digits w-full rounded-panel border border-line bg-surface px-3.5 py-3 pr-14 text-sm focus:border-accent focus:outline-none" />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">USDC</span>
                    </div>
                  </div>
                </div>
              </fieldset>

              {/* ceremony stepper */}
              <div className="mt-7 space-y-2.5">
                {STEPS.map((s, i) => {
                  const done = stepDone.includes(s.key)
                  const active = phase === 'running' && stepIdx === i
                  return (
                    <div key={s.key}
                      className={`flex items-start gap-3 rounded-panel border px-3.5 py-2.5 transition ${
                        done ? 'border-safe/40 bg-safe/5'
                        : active ? 'border-accent/50 bg-accent/5'
                        : 'border-line bg-surface opacity-60'
                      }`}>
                      <div className="mt-0.5">
                        {done ? <Check size={15} className="text-safe" />
                          : active ? <Loader2 size={15} className="animate-spin text-accent" />
                          : <s.icon size={15} className="text-muted" />}
                      </div>
                      <div>
                        <div className="text-sm font-semibold">{s.title}</div>
                        <div className="text-xs text-muted">{active ? 'Check MetaMask…' : s.desc}</div>
                      </div>
                    </div>
                  )
                })}
              </div>

              <button
                onClick={issue}
                disabled={!formOk || phase === 'running'}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-panel bg-accent py-3.5 text-sm font-semibold text-white transition hover:bg-accent/85 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {phase === 'running'
                  ? (<><Loader2 size={16} className="animate-spin" /> {STEPS[stepIdx]?.title}…</>)
                  : 'Issue card — sign with MetaMask'}
              </button>
              <p className="mt-2.5 text-center text-[11px] text-muted">
                Three MetaMask prompts: the delegation, the allowance, the card. Then never again.
              </p>
            </div>

            {/* ── live preview ── */}
            <div className="md:sticky md:top-20">
              <p className="mb-3 text-xs uppercase tracking-wider text-muted">Live preview</p>
              <VirtualCard
                name={name || 'New FlowCard'}
                holder={holderSmart?.address || holderEOA || null}
                balance={initial || '0'}
                monthlyAmount={monthly || '0'}
                spentThisInterval="0"
                status="ACTIVE"
                delegationHash={null}
              />
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                The card number appears after signing — it's derived from the
                delegation hash, so every card's number IS its delegation.
              </p>
            </div>
          </div>
        )}
      </main>
    </>
  )
}