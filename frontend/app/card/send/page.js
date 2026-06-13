// app/card/send/page.js
// The GPay moment, in wallet mode. Flow:
//
//   recipient typed/pasted
//     → paid x402 safety check fires automatically (Bob pays 0.001 USDC,
//       settled onchain — the verdict badge links to the settlement tx)
//     → SAFE/UNKNOWN proceed freely; FLAGGED requires an explicit
//       "I understand the risk" acknowledgement before the button unlocks
//   amount + note → Review → MetaMask signs spend(to, amount, note)
//     → submitted via the bundler proxy → success screen with Etherscan
//
// No keys. No backend signing. The event listener syncs the Spent event to
// Supabase, so History and the card balance update in realtime by themselves.

'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useAccount, useWalletClient } from 'wagmi'
import { isAddress, encodeFunctionData, parseUnits } from 'viem'
import {
  Send, ClipboardPaste, Loader2, ShieldCheck, ShieldQuestion, ShieldAlert,
  ExternalLink, CheckCircle2, ArrowLeft,
} from 'lucide-react'
import Nav from '@/components/Nav'
import VirtualCard from '@/components/VirtualCard'
import { useToast } from '@/components/Toast'
import { useRole } from '@/hooks/useRole'
import { useCard } from '@/hooks/useCard'
import { precheckAddress } from '@/lib/api'
import { sendCalls } from '@/lib/walletAccount'
import { FLOWCARD_ADDRESS, FLOWCARD_ABI, USDC_DECIMALS, friendlyTxError } from '@/lib/flowcard'
import { usdc, shortAddress, etherscanTx } from '@/lib/format'

const VERDICT = {
  SAFE: {
    icon: ShieldCheck, cls: 'border-safe/40 bg-safe/10 text-safe',
    label: 'Address looks safe',
  },
  UNKNOWN: {
    icon: ShieldQuestion, cls: 'border-warn/40 bg-warn/10 text-warn',
    label: 'Address unknown — no reports either way',
  },
  FLAGGED: {
    icon: ShieldAlert, cls: 'border-risk/50 bg-risk/10 text-risk',
    label: 'Address FLAGGED for suspicious activity',
  },
}

export default function SendPage() {
  const { address, isConnected } = useAccount()
  const { data: walletClient } = useWalletClient()
  const toast = useToast()

  const { loading: roleLoading, isHolder, holderCard } = useRole(isConnected ? address : null)
  const { card, spentThisInterval } = useCard(holderCard?.id)
  const activeCard = card || holderCard
  const balance = parseFloat(activeCard?.currentBalance || 0)

  // form state
  const [to, setTo] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [ack, setAck] = useState(false)          // FLAGGED acknowledgement

  // safety check state
  const [check, setCheck] = useState({ status: 'idle' }) // idle|running|done|error
  const checkSeq = useRef(0)

  // submit state
  const [phase, setPhase] = useState('form')     // form | signing | success
  const [result, setResult] = useState(null)

  // ── Auto safety check, debounced, race-safe ──
  useEffect(() => {
    setAck(false)
    if (!isAddress(to)) { setCheck({ status: 'idle' }); return }
    const seq = ++checkSeq.current
    setCheck({ status: 'running' })
    const t = setTimeout(async () => {
      try {
        const res = await precheckAddress(to)
        if (checkSeq.current !== seq) return // a newer check superseded this one
        setCheck({ status: 'done', verdict: res.verdict, reason: res.reason, payment: res.payment })
      } catch {
        if (checkSeq.current !== seq) return
        // Never block a payment on the safety service — degrade to UNKNOWN
        setCheck({ status: 'done', verdict: 'UNKNOWN', reason: 'Safety service unavailable', payment: null })
      }
    }, 450)
    return () => clearTimeout(t)
  }, [to])

  async function paste() {
    try { setTo((await navigator.clipboard.readText()).trim()) } catch { /* blocked */ }
  }

  const amt = parseFloat(amount)
  const amountOk = amt > 0 && amt <= balance
  const flagged = check.verdict === 'FLAGGED'
  const canSend =
    isAddress(to) && amountOk && check.status === 'done' &&
    (!flagged || ack) && !!walletClient && activeCard?.status === 'ACTIVE'

  async function submit() {
    if (!canSend) return
    setPhase('signing')
    try {
      const data = encodeFunctionData({
        abi: FLOWCARD_ABI,
        functionName: 'spend',
        args: [to, parseUnits(amount, USDC_DECIMALS), note || ''],
      })
      const { txHash } = await sendCalls(walletClient, [
        { to: FLOWCARD_ADDRESS, value: 0n, data },
      ])
      setResult({ txHash, to, amount, note, safetyPayment: check.payment })
      setPhase('success')
    } catch (err) {
      toast.error(friendlyTxError(err))
      setPhase('form')
    }
  }

  function reset() {
    setTo(''); setAmount(''); setNote(''); setAck(false)
    setCheck({ status: 'idle' }); setResult(null); setPhase('form')
  }

  // ── Guards ──
  if (!isConnected) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center text-muted">
        Connect your wallet to send from your card.
      </main></>
    )
  }
  if (!roleLoading && !isHolder) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-muted">This wallet doesn't hold a card.</p>
        <Link href="/" className="mt-3 inline-block text-sm text-accent hover:underline">← Back home</Link>
      </main></>
    )
  }

  const v = check.status === 'done' ? VERDICT[check.verdict] || VERDICT.UNKNOWN : null

  return (
    <>
      <Nav isHolder notifyAddress={activeCard?.holder} />
      <main className="mx-auto max-w-xl px-4 py-8">

        {/* ── SUCCESS ── */}
        {phase === 'success' && result && (
          <div className="text-center">
            <CheckCircle2 size={52} className="mx-auto text-safe" />
            <h1 className="mt-4 font-display text-2xl font-bold">
              {usdc(result.amount)} USDC sent
            </h1>
            <p className="digits mt-1 text-sm text-muted">to {shortAddress(result.to, 6)}</p>
            {result.note && <p className="mt-1 text-sm text-muted">"{result.note}"</p>}

            <div className="mx-auto mt-6 max-w-sm space-y-2 text-left text-xs">
              <a href={etherscanTx(result.txHash)} target="_blank" rel="noreferrer"
                 className="flex items-center justify-between rounded-panel border border-line bg-surface px-3.5 py-2.5 text-muted transition hover:text-text">
                Payment transaction <ExternalLink size={12} />
              </a>
              {result.safetyPayment?.txHash && (
                <a href={etherscanTx(result.safetyPayment.txHash)} target="_blank" rel="noreferrer"
                   className="flex items-center justify-between rounded-panel border border-glow/30 bg-glow/5 px-3.5 py-2.5 text-glow transition hover:bg-glow/10">
                  Fraud check paid &amp; settled onchain (x402) <ExternalLink size={12} />
                </a>
              )}
            </div>

            <div className="mt-8 flex justify-center gap-3">
              <button onClick={reset}
                className="rounded-panel bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent/85">
                New payment
              </button>
              <Link href="/card/history"
                className="rounded-panel border border-line px-5 py-2.5 text-sm text-muted transition hover:text-text">
                View history
              </Link>
            </div>
          </div>
        )}

        {/* ── FORM ── */}
        {phase !== 'success' && (
          <>
            <Link href="/card" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-text">
              <ArrowLeft size={14} /> My card
            </Link>

            {activeCard && (
              <div className="mb-7">
                <VirtualCard
                  size="sm"
                  name={activeCard.name}
                  holder={activeCard.holder}
                  balance={activeCard.currentBalance}
                  monthlyAmount={activeCard.monthlyAmount}
                  spentThisInterval={String(spentThisInterval ?? 0)}
                  nextTopUpAt={activeCard.nextTopUpAt}
                  status={activeCard.status}
                  delegationHash={activeCard.delegationHash}
                  createdAt={activeCard.createdAt}
                />
              </div>
            )}

            {activeCard?.status !== 'ACTIVE' && (
              <div className="mb-5 rounded-panel border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
                Your card is {activeCard?.status?.toLowerCase()} — payments are disabled.
              </div>
            )}

            <h1 className="font-display text-2xl font-bold">Send USDC</h1>

            {/* recipient */}
            <label className="mt-6 block text-xs font-medium uppercase tracking-wider text-muted">To</label>
            <div className="mt-1.5 flex gap-2">
              <input
                value={to}
                onChange={(e) => setTo(e.target.value.trim())}
                placeholder="0x… recipient address"
                spellCheck={false}
                className="digits w-full rounded-panel border border-line bg-surface px-3.5 py-3 text-sm text-text placeholder:text-muted/60 focus:border-accent focus:outline-none"
              />
              <button onClick={paste} aria-label="Paste address"
                className="rounded-panel border border-line px-3 text-muted transition hover:text-text">
                <ClipboardPaste size={16} />
              </button>
            </div>
            {to && !isAddress(to) && (
              <p className="mt-1.5 text-xs text-risk">Not a valid Ethereum address</p>
            )}

            {/* safety verdict */}
            {check.status === 'running' && (
              <div className="mt-2.5 flex items-center gap-2 text-xs text-muted">
                <Loader2 size={13} className="animate-spin" />
                Running paid fraud check (x402)…
              </div>
            )}
            {v && (
              <div className={`mt-2.5 rounded-panel border px-3.5 py-2.5 text-xs ${v.cls}`}>
                <div className="flex items-center gap-2 font-semibold">
                  <v.icon size={14} /> {v.label}
                </div>
                {check.reason && <p className="mt-1 opacity-80">{check.reason}</p>}
                {check.payment?.txHash && (
                  <a href={etherscanTx(check.payment.txHash)} target="_blank" rel="noreferrer"
                     className="mt-1 inline-flex items-center gap-1 opacity-80 hover:underline">
                    check paid onchain <ExternalLink size={10} />
                  </a>
                )}
                {flagged && (
                  <label className="mt-2.5 flex cursor-pointer items-start gap-2 border-t border-risk/30 pt-2.5 text-risk">
                    <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#F87171]" />
                    I understand this address is flagged and I accept the risk of losing these funds.
                  </label>
                )}
              </div>
            )}

            {/* amount */}
            <label className="mt-5 block text-xs font-medium uppercase tracking-wider text-muted">Amount</label>
            <div className="relative mt-1.5">
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                inputMode="decimal"
                placeholder="0.00"
                className="digits w-full rounded-panel border border-line bg-surface px-3.5 py-3 pr-16 text-lg text-text placeholder:text-muted/60 focus:border-accent focus:outline-none"
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-muted">USDC</span>
            </div>
            <div className="mt-1.5 flex justify-between text-xs">
              <span className={amt > balance ? 'text-risk' : 'text-muted'}>
                {amt > balance ? 'Exceeds card balance' : `Available: ${usdc(balance)} USDC`}
              </span>
              <button onClick={() => setAmount(String(balance))} className="text-accent hover:underline">Max</button>
            </div>

            {/* note */}
            <label className="mt-5 block text-xs font-medium uppercase tracking-wider text-muted">
              Note <span className="normal-case text-muted/60">(stored onchain, editable later)</span>
            </label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 100))}
              placeholder="lunch, rent, gift…"
              className="mt-1.5 w-full rounded-panel border border-line bg-surface px-3.5 py-3 text-sm text-text placeholder:text-muted/60 focus:border-accent focus:outline-none"
            />

            {/* send */}
            <button
              onClick={submit}
              disabled={!canSend || phase === 'signing'}
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-panel bg-accent py-3.5 text-sm font-semibold text-white transition hover:bg-accent/85 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {phase === 'signing'
                ? (<><Loader2 size={16} className="animate-spin" /> Sign in MetaMask, then confirming onchain…</>)
                : (<><Send size={16} /> {flagged ? 'Send anyway with MetaMask' : 'Send with MetaMask'}</>)}
            </button>
            <p className="mt-2.5 text-center text-[11px] text-muted">
              MetaMask signs this payment — your key never leaves your wallet.
            </p>
          </>
        )}
      </main>
    </>
  )
}