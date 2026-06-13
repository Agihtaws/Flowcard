// app/card/history/page.js
// The holder's full ledger. Filter tabs (All / Spends / Top-ups), note
// search, expandable rows with Etherscan links, and inline note editing —
// a MetaMask-signed updateNote(txId, note), since notes live onchain.

'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useAccount, useWalletClient } from 'wagmi'
import { encodeFunctionData } from 'viem'
import {
  ArrowLeft, ArrowDownLeft, ArrowUpRight, Search, ExternalLink,
  Pencil, Loader2, Check, X,
} from 'lucide-react'
import Nav from '@/components/Nav'
import { useToast } from '@/components/Toast'
import { useRole } from '@/hooks/useRole'
import { useTransactions } from '@/hooks/useTransactions'
import { sendCalls } from '@/lib/walletAccount'
import { FLOWCARD_ADDRESS, FLOWCARD_ABI, friendlyTxError } from '@/lib/flowcard'
import { usdc, shortAddress } from '@/lib/format'

const FILTERS = [
  { key: null,    label: 'All' },
  { key: 'SPEND', label: 'Spends' },
  { key: 'TOPUP', label: 'Top-ups' },
]

function Row({ t, isHolderWallet, onSaveNote }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(t.note || '')
  const [saving, setSaving] = useState(false)
  const isTopUp = t.tx_type === 'TOPUP'

  async function save() {
    setSaving(true)
    const ok = await onSaveNote(t.id, draft.trim())
    setSaving(false)
    if (ok) setEditing(false)
  }

  return (
    <div className="border-b border-line/60 last:border-0">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-1 py-3.5 text-left">
        <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${
          isTopUp ? 'bg-safe/15 text-safe' : 'bg-raised text-text'
        }`}>
          {isTopUp ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            {isTopUp ? 'Top-up from the agents' : `To ${shortAddress(t.to_addr)}`}
            {t.note && <span className="text-muted"> · "{t.note}"</span>}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">{new Date(t.timestamp).toLocaleString()}</p>
        </div>
        <span className={`digits shrink-0 text-sm font-semibold ${isTopUp ? 'text-safe' : ''}`}>
          {isTopUp ? '+' : '−'}{usdc(t.amount)}
        </span>
      </button>

      {open && (
        <div className="mb-3 ml-12 space-y-2 rounded-panel border border-line bg-surface p-3.5 text-xs">
          <div className="grid gap-1.5 sm:grid-cols-2">
            <span className="text-muted">From: <span className="digits text-text">{shortAddress(t.from_addr, 6)}</span></span>
            <span className="text-muted">To: <span className="digits text-text">{shortAddress(t.to_addr, 6)}</span></span>
          </div>

          {/* note edit — onchain, holder-only, spends only */}
          {!isTopUp && isHolderWallet && (
            editing ? (
              <div className="flex items-center gap-2 pt-1">
                <input value={draft} onChange={(e) => setDraft(e.target.value.slice(0, 100))}
                  className="flex-1 rounded-panel border border-line bg-ink px-3 py-2 text-xs focus:border-accent focus:outline-none"
                  placeholder="What was this for?" autoFocus />
                <button onClick={save} disabled={saving} aria-label="Save note"
                  className="rounded-panel bg-accent p-2 text-white disabled:opacity-60">
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                </button>
                <button onClick={() => setEditing(false)} disabled={saving} aria-label="Cancel"
                  className="rounded-panel border border-line p-2 text-muted">
                  <X size={13} />
                </button>
              </div>
            ) : (
              <button onClick={() => { setDraft(t.note || ''); setEditing(true) }}
                className="flex items-center gap-1.5 pt-1 text-accent transition hover:underline">
                <Pencil size={12} /> {t.note ? 'Edit note' : 'Add note'} (signed in MetaMask)
              </button>
            )
          )}

          {(t.etherscan || t.tx_hash) && (
            <a href={t.etherscan || `https://sepolia.etherscan.io/tx/${t.tx_hash}`}
               target="_blank" rel="noreferrer"
               className="flex w-fit items-center gap-1 pt-1 text-muted transition hover:text-text">
              View on Etherscan <ExternalLink size={11} />
            </a>
          )}
        </div>
      )}
    </div>
  )
}

export default function HistoryPage() {
  const { address, isConnected } = useAccount()
  const { data: walletClient } = useWalletClient()
  const toast = useToast()

  const { loading: roleLoading, isHolder, holderCard } = useRole(isConnected ? address : null)
  const [filter, setFilter] = useState(null)
  const [q, setQ] = useState('')
  const { txs, hasMore, loadMore, loading, refetch } = useTransactions(holderCard?.id, {
    limit: 20, type: filter,
  })

  const visible = useMemo(() => {
    if (!q.trim()) return txs
    const needle = q.trim().toLowerCase()
    return txs.filter((t) =>
      (t.note || '').toLowerCase().includes(needle) ||
      (t.to_addr || '').toLowerCase().includes(needle)
    )
  }, [txs, q])

  async function saveNote(txId, note) {
    try {
      const data = encodeFunctionData({
        abi: FLOWCARD_ABI, functionName: 'updateNote', args: [BigInt(txId), note],
      })
      await sendCalls(walletClient, [{ to: FLOWCARD_ADDRESS, value: 0n, data }])
      toast.success('Note updated onchain.')
      setTimeout(refetch, 4000) // listener syncs the new note
      return true
    } catch (err) {
      toast.error(friendlyTxError(err))
      return false
    }
  }

  if (!isConnected) {
    return (
      <><Nav /><main className="mx-auto max-w-xl px-4 py-16 text-center text-muted">
        Connect your wallet to see your history.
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

  return (
    <>
      <Nav isHolder notifyAddress={holderCard?.holder} />
      <main className="mx-auto max-w-xl px-4 py-8">
        <Link href="/card" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-text">
          <ArrowLeft size={14} /> My card
        </Link>

        <h1 className="font-display text-2xl font-bold">History</h1>

        {/* filters + search */}
        <div className="mt-5 flex items-center gap-2">
          <div className="flex rounded-panel border border-line bg-surface p-0.5">
            {FILTERS.map((f) => (
              <button key={f.label} onClick={() => setFilter(f.key)}
                className={`rounded-[6px] px-3.5 py-1.5 text-xs transition ${
                  filter === f.key ? 'bg-raised font-semibold text-text' : 'text-muted hover:text-text'
                }`}>
                {f.label}
              </button>
            ))}
          </div>
          <div className="relative flex-1">
            <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Search notes or addresses…"
              className="w-full rounded-panel border border-line bg-surface py-2 pl-8 pr-3 text-xs focus:border-accent focus:outline-none" />
          </div>
        </div>

        {/* list */}
        <div className="mt-4">
          {loading && txs.length === 0 && (
            [0, 1, 2].map((i) => <div key={i} className="my-2 h-14 animate-pulse rounded-panel bg-surface" />)
          )}
          {!loading && visible.length === 0 && (
            <p className="py-10 text-center text-sm text-muted">
              {q ? 'Nothing matches your search.' : 'No transactions yet — top-ups appear here automatically.'}
            </p>
          )}
          {visible.map((t) => (
            <Row key={t.id} t={t}
              isHolderWallet={isHolder}
              onSaveNote={saveNote} />
          ))}
          {hasMore && !q && (
            <button onClick={loadMore}
              className="mt-4 w-full rounded-panel border border-line py-2.5 text-sm text-muted transition hover:text-text">
              Load more
            </button>
          )}
        </div>
      </main>
    </>
  )
}