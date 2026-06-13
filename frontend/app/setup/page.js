// app/setup/page.js
// Feature 6: smart account activation, as a guided flow.
//
//   1. Connect wallet            → derived smart account appears instantly
//   2. Fund it                   → live balance polling, faucet links,
//                                  copy button; issuers also get a USDC step
//   3. Activate                  → one-time deploy (demo-key panel), progress,
//                                  Etherscan link
//   4. Done                      → doors to issuing or opening the card
//
// Everything except the final Activate click is completely keyless.

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useAccount } from 'wagmi'
import {
  Wallet, Fuel, Rocket, PartyPopper, ExternalLink, ArrowRight, Loader2,
} from 'lucide-react'
import { useWalletClient } from 'wagmi'
import Nav from '@/components/Nav'
import ConnectButton from '@/components/ConnectButton'
import CopyButton from '@/components/CopyButton'
import { useToast } from '@/components/Toast'
import { getAccountStatus } from '@/lib/api'
import { deploySmartAccount } from '@/lib/walletAccount'
import { shortAddress } from '@/lib/format'

const MIN_ETH = 0.01 // enough for the deploy UserOp + first actions

function Step({ n, title, state, icon: Icon, children }) {
  // state: 'done' | 'active' | 'pending'
  const ring =
    state === 'done' ? 'border-safe/50 bg-safe/15 text-safe'
    : state === 'active' ? 'border-accent/60 bg-accent/15 text-accent'
    : 'border-line bg-surface text-muted'
  return (
    <div className="flex gap-4">
      <div className="flex flex-col items-center">
        <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border ${ring}`}>
          <Icon size={16} />
        </div>
        <div className="mt-1 w-px flex-1 bg-line" />
      </div>
      <div className={`flex-1 pb-8 ${state === 'pending' ? 'opacity-45' : ''}`}>
        <h3 className="font-display text-base font-semibold">
          <span className="mr-2 text-xs text-muted">STEP {n}</span>
          {title}
        </h3>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  )
}

function BalanceRow({ label, value, target, unit, met }) {
  return (
    <div className="flex items-center justify-between rounded-panel border border-line bg-ink px-3.5 py-2.5">
      <span className="text-sm text-muted">{label}</span>
      <span className={`digits text-sm font-semibold ${met ? 'text-safe' : 'text-text'}`}>
        {value} {unit}
        {target && <span className="ml-2 text-xs font-normal text-muted">need {target}</span>}
        {met && ' ✓'}
      </span>
    </div>
  )
}

export default function SetupPage() {
  const { address, isConnected } = useAccount()
  const { data: walletClient } = useWalletClient()
  const toast = useToast()

  const [status, setStatus] = useState(null)        // API response
  const [willIssue, setWillIssue] = useState(false) // adds the USDC step
  const [deploying, setDeploying] = useState(false)
  const [deployTx, setDeployTx] = useState(null)
  const pollRef = useRef(null)

  const smart = status?.smartAccount
  const eth = parseFloat(smart?.ethBalance || 0)
  const usdc = parseFloat(smart?.usdcBalance || 0)
  const ethOk = eth >= MIN_ETH
  const usdcOk = !willIssue || usdc >= 5
  const deployed = !!smart?.deployed

  const refresh = useCallback(async () => {
    if (!address) return
    try { setStatus(await getAccountStatus(address)) } catch { /* poll again */ }
  }, [address])

  // Live polling while funding is incomplete (every 5s), stops once deployed
  useEffect(() => {
    if (!address) return
    refresh()
    pollRef.current = setInterval(refresh, 5000)
    return () => clearInterval(pollRef.current)
  }, [address, refresh])

  useEffect(() => {
    if (deployed && pollRef.current) clearInterval(pollRef.current)
  }, [deployed])

  async function activate() {
    if (!walletClient) return
    setDeploying(true)
    try {
      // MetaMask popup → signs the deployment UserOp → submitted via the
      // backend bundler proxy. No keys anywhere near this app.
      const res = await deploySmartAccount(walletClient)
      setDeployTx(res.txHash || null)
      toast.success(res.alreadyDeployed ? 'Account was already active' : 'Smart account deployed — you are live on Sepolia')
      await refresh()
    } catch (err) {
      const m = err?.shortMessage || err?.message || 'Unknown error'
      toast.error(
        /rejected|denied/i.test(m) ? 'Signature request was declined in MetaMask.'
        : /AA21|prefund|insufficient/i.test(m) ? 'The smart account needs a little more Sepolia ETH for gas.'
        : `Activation failed: ${m}`
      )
    } finally {
      setDeploying(false)
    }
  }

  const connectState = isConnected ? 'done' : 'active'
  const fundState = !isConnected ? 'pending' : deployed ? 'done' : (ethOk && usdcOk ? 'done' : 'active')
  const activateState = !isConnected || !(ethOk && usdcOk) ? 'pending' : deployed ? 'done' : 'active'

  return (
    <>
      <Nav />
      <main className="mx-auto max-w-2xl px-4 py-10">
        <h1 className="font-display text-3xl font-bold">Activate your account</h1>
        <p className="mt-2 mb-10 text-muted">
          One-time setup. Your FlowCard account is a smart account — it gets its
          own address now and goes live onchain when you activate it.
        </p>

        {/* ── STEP 1: connect ── */}
        <Step n={1} title="Connect your wallet" state={connectState} icon={Wallet}>
          {isConnected ? (
            <div className="space-y-2">
              <BalanceRow label="Wallet (EOA)" value={shortAddress(address, 6)} unit="" met />
              {smart && (
                <div className="flex items-center gap-2 rounded-panel border border-accent/30 bg-accent/5 px-3.5 py-2.5">
                  <div className="flex-1">
                    <div className="text-xs text-muted">Your FlowCard smart account — derived instantly, free</div>
                    <div className="digits text-sm">{smart.address}</div>
                  </div>
                  <CopyButton text={smart.address} />
                </div>
              )}
            </div>
          ) : (
            <ConnectButton />
          )}
        </Step>

        {/* ── STEP 2: fund ── */}
        <Step n={2} title="Fund the smart account" state={fundState} icon={Fuel}>
          {isConnected && smart && (
            <div className="space-y-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-muted">
                <input
                  type="checkbox"
                  checked={willIssue}
                  onChange={(e) => setWillIssue(e.target.checked)}
                  className="h-4 w-4 accent-[#8B5CF6]"
                />
                I want to issue cards (needs USDC too)
              </label>

              <BalanceRow label="Sepolia ETH (gas)" value={eth.toFixed(4)} target={`≥ ${MIN_ETH}`} unit="ETH" met={ethOk} />
              {willIssue && (
                <BalanceRow label="Sepolia USDC (card money)" value={usdc.toFixed(2)} target="≥ 5" unit="USDC" met={usdc >= 5} />
              )}

              <div className="rounded-panel border border-line bg-surface p-3.5 text-xs leading-relaxed text-muted">
                Send funds to the smart account address above (copy it), not your wallet address.
                Balances refresh automatically every 5 seconds.
                <div className="mt-2 flex flex-wrap gap-3">
                  <a href="https://sepoliafaucet.com" target="_blank" rel="noreferrer"
                     className="flex items-center gap-1 text-accent hover:underline">
                    ETH faucet <ExternalLink size={11} />
                  </a>
                  <a href="https://faucet.circle.com" target="_blank" rel="noreferrer"
                     className="flex items-center gap-1 text-accent hover:underline">
                    USDC faucet (Circle) <ExternalLink size={11} />
                  </a>
                </div>
              </div>

              {!ethOk && (
                <p className="flex items-center gap-2 text-xs text-muted">
                  <Loader2 size={12} className="animate-spin" /> Watching for funds…
                </p>
              )}
            </div>
          )}
        </Step>

        {/* ── STEP 3: activate ── */}
        <Step n={3} title="Activate onchain" state={activateState} icon={Rocket}>
          {activateState !== 'pending' && !deployed && (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-muted">
                MetaMask will open to sign the deployment — your key never
                leaves your wallet. Takes about 30 seconds onchain.
              </p>
              <button
                onClick={activate}
                disabled={!walletClient || deploying}
                className="flex items-center gap-2 rounded-panel bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent/85 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deploying ? (<><Loader2 size={15} className="animate-spin" /> Waiting for signature, then deploying…</>) : 'Activate with MetaMask'}
              </button>
            </div>
          )}

          {deployed && (
            <div className="rounded-panel border border-safe/30 bg-safe/10 px-4 py-3 text-sm">
              <span className="font-semibold text-safe">Active on Sepolia ✓</span>
              {deployTx && (
                <a href={`https://sepolia.etherscan.io/tx/${deployTx}`} target="_blank" rel="noreferrer"
                   className="ml-3 inline-flex items-center gap-1 text-xs text-accent hover:underline">
                  View deployment <ExternalLink size={11} />
                </a>
              )}
            </div>
          )}
        </Step>

        {/* ── STEP 4: done ── */}
        <Step n={4} title="You're set" state={deployed ? 'active' : 'pending'} icon={PartyPopper}>
          {deployed && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Link href="/issuer/new"
                className="group flex items-center justify-between rounded-panel border border-line bg-surface px-4 py-3 text-sm transition hover:border-accent/50">
                Issue a card
                <ArrowRight size={15} className="text-muted transition group-hover:translate-x-0.5" />
              </Link>
              <Link href="/card"
                className="group flex items-center justify-between rounded-panel border border-line bg-surface px-4 py-3 text-sm transition hover:border-accent/50">
                Open my card
                <ArrowRight size={15} className="text-muted transition group-hover:translate-x-0.5" />
              </Link>
            </div>
          )}
        </Step>
      </main>
    </>
  )
}