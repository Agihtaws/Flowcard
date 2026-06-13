'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useAccount, useWalletClient } from 'wagmi'
import { encodeFunctionData, erc20Abi, parseUnits } from 'viem'
import {
  ArrowLeft, Pause, Play, Ban, Loader2, Sparkles, ExternalLink, RefreshCw, Fuel,
} from 'lucide-react'
import Nav from '@/components/Nav'
import VirtualCard from '@/components/VirtualCard'
import AgentFeed from '@/components/AgentFeed'
import CardHealthBanner from '@/components/CardHealthBanner'
import { useToast } from '@/components/Toast'
import { useCard } from '@/hooks/useCard'
import { useRole } from '@/hooks/useRole'
import { useTransactions } from '@/hooks/useTransactions'
import { sendCalls } from '@/lib/walletAccount'
import { FLOWCARD_ADDRESS, FLOWCARD_ABI, USDC_DECIMALS, friendlyTxError } from '@/lib/flowcard'
import { USDC_ADDRESS } from '@/lib/issuerFlow'
import { getReports, generateReport } from '@/lib/api'
import { usdc, shortAddress, secondsUntil, countdown } from '@/lib/format'

const TABS = ['Overview', 'Transactions', 'AI Report']

function ConfirmDialog({ open, danger, title, body, confirmLabel, onConfirm, onCancel, busy }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-panel border border-line bg-surface p-5">
        <h3 className="font-display text-base font-semibold">{title}</h3>
        <p className="mt-2 text-sm text-muted">{body}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} disabled={busy}
            className="rounded-panel border border-line px-4 py-2 text-sm text-muted transition hover:text-text">
            Cancel
          </button>
          <button onClick={onConfirm} disabled={busy}
            className={`flex items-center gap-2 rounded-panel px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-60 ${
              danger ? 'bg-risk hover:bg-risk/85' : 'bg-accent hover:bg-accent/85'
            }`}>
            {busy && <Loader2 size={14} className="animate-spin" />} {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

function TxRow({ t }) {
  const isTopUp = t.tx_type === 'TOPUP'
  return (
    <div className="flex items-center justify-between border-b border-line/60 px-1 py-3 last:border-0">
      <div className="min-w-0">
        <p className="text-sm">
          <span className={isTopUp ? 'text-safe' : 'text-text'}>
            {isTopUp ? '+ Top-up' : `− Spend to ${shortAddress(t.to_addr)}`}
          </span>
          {t.note && <span className="text-muted"> · "{t.note}"</span>}
        </p>
        <p className="mt-0.5 text-[11px] text-muted">{new Date(t.timestamp).toLocaleString()}</p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className={`digits text-sm font-semibold ${isTopUp ? 'text-safe' : ''}`}>
          {isTopUp ? '+' : '−'}{usdc(t.amount)}
        </span>
        {(t.etherscan || t.tx_hash) && (
          <a href={t.etherscan || `https://sepolia.etherscan.io/tx/${t.tx_hash}`}
             target="_blank" rel="noreferrer" className="text-muted transition hover:text-text">
            <ExternalLink size={13} />
          </a>
        )}
      </div>
    </div>
  )
}

function ReportCard({ r, latest = false }) {
  const summary = r.summary || r.report?.summary || ''
  const when = r.created_at ? new Date(r.created_at).toLocaleString() : ''
  const fmt = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const period = r.period_end
    ? `cycle ${r.period_start ? fmt(r.period_start) : 'start'} → ${fmt(r.period_end)}`
    : null
  let categories = r.categories || r.report?.categories || null
  if (typeof categories === 'string') { try { categories = JSON.parse(categories) } catch { categories = null } }

  return (
    <div className={`rounded-panel border p-4 ${latest ? 'border-glow/40 bg-glow/5' : 'border-line bg-surface'}`}>
      <div className="flex items-center justify-between">
        <span className={`flex items-center gap-1.5 text-xs font-semibold ${latest ? 'text-glow' : 'text-muted'}`}>
          <Sparkles size={13} /> {latest ? 'Latest report' : 'Report'}
          {period && <span className="font-normal text-muted">· {period}</span>}
        </span>
        <span className="text-[11px] text-muted">{when}</span>
      </div>
      <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-text">{summary}</p>
      {categories && typeof categories === 'object' && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {Object.entries(categories).slice(0, 8).map(([k, v]) => (
            <span key={k} className="rounded-full border border-line bg-ink px-2.5 py-1 text-[11px] text-muted">
              {k}: <span className="digits text-text">{typeof v === 'number' ? usdc(v) : String(v)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export default function IssuerCardDetail() {
  const { id } = useParams()
  const { address, isConnected } = useAccount()
  const { data: walletClient } = useWalletClient()
  const toast = useToast()

  const { card, spentThisInterval, flash, refetch } = useCard(id)
  const { issuedCards } = useRole(isConnected ? address : null)
  const { txs, hasMore, loadMore, loading: txLoading } = useTransactions(id, { limit: 15 })

  const [tab, setTab] = useState('Overview')
  const [confirm, setConfirm] = useState(null) // 'pause' | 'resume' | 'revoke'
  const [busy, setBusy] = useState(false)
  const [extending, setExtending] = useState(false)

  // reports
  const [reports, setReports] = useState([])
  const [repLoading, setRepLoading] = useState(true)
  const [generating, setGenerating] = useState(false)

  const loadReports = useCallback(async () => {
    if (!id) return
    try {
      const r = await getReports(id)
      setReports(r.reports || [])
    } catch { /* keep last known */ }
    finally { setRepLoading(false) }
  }, [id])

  useEffect(() => { loadReports() }, [loadReports])

  // While the AI Report tab is open, poll so cron-generated reports appear
  // on their own — no manual refresh needed.
  useEffect(() => {
    if (tab !== 'AI Report') return
    const t = setInterval(loadReports, 15_000)
    return () => clearInterval(t)
  }, [tab, loadReports])

  // card.issuer is the issuer's SMART account; the wallet connects with the
  // EOA — so ownership is checked via the backend's EOA→cards mapping.
  const isOwner = issuedCards.some((c) => String(c.id) === String(id))

  async function runAction(kind) {
    setBusy(true)
    try {
      const fn = kind === 'pause' ? 'pauseCard' : kind === 'resume' ? 'resumeCard' : 'revokeCard'
      const data = encodeFunctionData({ abi: FLOWCARD_ABI, functionName: fn, args: [BigInt(id)] })
      await sendCalls(walletClient, [{ to: FLOWCARD_ADDRESS, value: 0n, data }])
      toast.success(
        kind === 'pause' ? 'Card paused — top-ups and spending on hold.'
        : kind === 'resume' ? 'Card resumed — the agents pick it up next cycle.'
        : 'Card revoked — remaining funds returned to you.'
      )
      setConfirm(null)
      setTimeout(refetch, 4000) // listener will also push realtime
    } catch (err) {
      toast.error(friendlyTxError(err))
    } finally {
      setBusy(false)
    }
  }

  // The allowance is the agents' fuel tank: every top-up consumes monthly
  // USDC from it. Issuing approves 12 months; this renews it for 24 more —
  // one MetaMask signature, the production way.
  async function extendApproval() {
    if (!walletClient || !card) return
    setExtending(true)
    try {
      const amount = parseUnits(String(parseFloat(card.monthlyAmount) * 24), USDC_DECIMALS)
      const data = encodeFunctionData({
        abi: erc20Abi, functionName: 'approve', args: [FLOWCARD_ADDRESS, amount],
      })
      await sendCalls(walletClient, [{ to: USDC_ADDRESS, value: 0n, data }])
      toast.success('Approval extended — 24 cycles of funding authorized.')
    } catch (err) {
      toast.error(friendlyTxError(err))
    } finally {
      setExtending(false)
    }
  }

  async function makeReport() {
    setGenerating(true)
    try {
      await generateReport(id)
      await loadReports()             // pull the fresh list so it shows now
      toast.success('Report generated by Mistral.')
    } catch (err) {
      toast.error(err.message || 'Report generation failed')
    } finally {
      setGenerating(false)
    }
  }

  if (!isConnected) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center text-muted">
        Connect your wallet to manage this card.
      </main></>
    )
  }

  return (
    <>
      <Nav isIssuer notifyAddress={card?.issuer} />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <Link href="/issuer" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-text">
          <ArrowLeft size={14} /> Dashboard
        </Link>

        {!card && <div className="aspect-[8/5] animate-pulse rounded-card bg-surface" />}

        {card && (
          <>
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

            {/* actions */}
            {isOwner && card.status !== 'REVOKED' && (
              <div className="mt-4 flex gap-2">
                {card.status === 'ACTIVE' && (
                  <button onClick={() => setConfirm('pause')}
                    className="flex items-center gap-1.5 rounded-panel border border-warn/40 px-3.5 py-2 text-xs font-semibold text-warn transition hover:bg-warn/10">
                    <Pause size={13} /> Pause
                  </button>
                )}
                {card.status === 'PAUSED' && (
                  <button onClick={() => setConfirm('resume')}
                    className="flex items-center gap-1.5 rounded-panel border border-safe/40 px-3.5 py-2 text-xs font-semibold text-safe transition hover:bg-safe/10">
                    <Play size={13} /> Resume
                  </button>
                )}
                <button onClick={() => setConfirm('revoke')}
                  className="flex items-center gap-1.5 rounded-panel border border-risk/40 px-3.5 py-2 text-xs font-semibold text-risk transition hover:bg-risk/10">
                  <Ban size={13} /> Revoke
                </button>
                <button onClick={extendApproval} disabled={extending}
                  title="Renew the USDC allowance the agents draw top-ups from"
                  className="flex items-center gap-1.5 rounded-panel border border-glow/40 px-3.5 py-2 text-xs font-semibold text-glow transition hover:bg-glow/10 disabled:opacity-60">
                  {extending ? <Loader2 size={13} className="animate-spin" /> : <Fuel size={13} />} Extend approval
                </button>
              </div>
            )}
            {!isOwner && (
              <p className="mt-3 text-xs text-muted">
                Viewing only — connect as the issuing wallet to manage this card.
              </p>
            )}

            {/* health — surfaces fundable stalls to the owner */}
            {isOwner && (
              <div className="mt-4">
                <CardHealthBanner cardId={id} onExtendApproval={extendApproval} />
              </div>
            )}

            {/* tabs */}
            <div className="mt-7 flex gap-1 border-b border-line">
              {TABS.map((t) => (
                <button key={t} onClick={() => setTab(t)}
                  className={`px-4 py-2.5 text-sm transition ${
                    tab === t ? 'border-b-2 border-accent font-semibold text-text' : 'text-muted hover:text-text'
                  }`}>
                  {t}
                </button>
              ))}
            </div>

            {/* ── Overview ── */}
            {tab === 'Overview' && (
              <div className="mt-5 space-y-5">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    ['Balance', `${usdc(card.currentBalance)} USDC`],
                    ['Monthly', `${usdc(card.monthlyAmount)} USDC`],
                    ['Spent this cycle', `${usdc(spentThisInterval ?? 0)} USDC`],
                    ['Next top-up', card.status === 'ACTIVE' ? countdown(secondsUntil(card.nextTopUpAt)) : '—'],
                  ].map(([l, v]) => (
                    <div key={l} className="rounded-panel border border-line bg-surface px-3.5 py-3">
                      <div className="text-[10px] uppercase tracking-wider text-muted">{l}</div>
                      <div className="digits mt-0.5 text-base font-semibold">{v}</div>
                    </div>
                  ))}
                </div>
                <AgentFeed cardIds={[id]} title={`Agents on card #${id}`} />
              </div>
            )}

            {/* ── Transactions ── */}
            {tab === 'Transactions' && (
              <div className="mt-4">
                {txLoading && txs.length === 0 && <p className="py-6 text-sm text-muted">Loading…</p>}
                {!txLoading && txs.length === 0 && (
                  <p className="py-6 text-sm text-muted">No transactions yet.</p>
                )}
                {txs.map((t) => <TxRow key={t.id} t={t} />)}
                {hasMore && (
                  <button onClick={loadMore}
                    className="mt-4 w-full rounded-panel border border-line py-2.5 text-sm text-muted transition hover:text-text">
                    Load more
                  </button>
                )}
              </div>
            )}

            {/* ── AI Report ── */}
            {tab === 'AI Report' && (
              <div className="mt-5 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted">
                    Mistral writes a spending report after every cycle.
                  </p>
                  <button onClick={makeReport} disabled={generating}
                    className="flex items-center gap-1.5 rounded-panel bg-accent px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-accent/85 disabled:opacity-60">
                    {generating ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    Generate now
                  </button>
                </div>
                {repLoading && <p className="py-4 text-sm text-muted">Loading reports…</p>}
                {!repLoading && reports.length === 0 && (
                  <p className="py-4 text-sm text-muted">No reports yet — generate one, or wait for the next cycle.</p>
                )}
                {reports.map((r, i) => (
                  <ReportCard key={r.id || i} r={r} latest={i === 0} />
                ))}
              </div>
            )}
          </>
        )}

        <ConfirmDialog
          open={!!confirm}
          danger={confirm === 'revoke'}
          busy={busy}
          title={
            confirm === 'pause' ? 'Pause this card?'
            : confirm === 'resume' ? 'Resume this card?'
            : 'Revoke this card permanently?'
          }
          body={
            confirm === 'pause' ? 'Spending and automatic top-ups stop until you resume. MetaMask will ask for one signature.'
            : confirm === 'resume' ? 'The agents resume top-ups on the next cycle. MetaMask will ask for one signature.'
            : `Revoking is permanent: the card is closed and its remaining ${usdc(card?.currentBalance || 0)} USDC returns to your account. This cannot be undone.`
          }
          confirmLabel={
            confirm === 'pause' ? 'Pause card' : confirm === 'resume' ? 'Resume card' : 'Revoke permanently'
          }
          onConfirm={() => runAction(confirm)}
          onCancel={() => !busy && setConfirm(null)}
        />
      </main>
    </>
  )
}