// hooks/useCard.js
// Live card data. Fetches once via the API, then keeps itself fresh through
// Supabase realtime — when the cron tops up the card, the balance updates on
// screen within a second, no refresh. Exposes `flash` so the UI can play the
// .balance-updated animation exactly when money moves.
//
// Also computes spentThisInterval (sum of SPEND rows since last_top_up_at),
// since the synced cards table doesn't store it.

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { getCard } from '@/lib/api'
import { supabase, subscribeToTable } from '@/lib/supabase'

// Normalize a card from either the API (camel/snake mix) or a raw Supabase row
export function normalizeCard(raw) {
  if (!raw) return null
  const c = raw.card || raw
  return {
    id:             String(c.id),
    name:           c.name ?? c.card_name ?? 'FlowCard',
    issuer:         c.issuer ?? c.issuer_address,
    holder:         c.holder ?? c.holder_address,
    monthlyAmount:  String(c.monthlyAmount ?? c.monthly_amount ?? '0'),
    currentBalance: String(c.currentBalance ?? c.current_balance ?? '0'),
    status:         c.status ?? 'ACTIVE',
    nextTopUpAt:    c.next_top_up_at ?? c.nextTopUpAt ?? null,
    lastTopUpAt:    c.last_top_up_at ?? c.lastTopUpAt ?? null,
    delegationHash: c.delegation_hash ?? c.delegationHash ?? null,
    createdAt:      c.created_at ?? c.createdAt ?? null,
  }
}

async function fetchSpentThisInterval(cardId) {
  // The cycle boundary is the LATEST TOP-UP TRANSACTION — chain truth synced
  // by the event listener. (Anchoring on the card row's last_top_up_at column
  // proved unreliable: when it lags, the bar never resets after a top-up.)
  try {
    const { data: lastTopUp } = await supabase
      .from('transactions')
      .select('timestamp')
      .eq('card_id', Number(cardId))
      .eq('tx_type', 'TOPUP')
      .order('timestamp', { ascending: false })
      .limit(1)

    let q = supabase
      .from('transactions')
      .select('amount')
      .eq('card_id', Number(cardId))
      .eq('tx_type', 'SPEND')
    if (lastTopUp?.[0]?.timestamp) q = q.gte('timestamp', lastTopUp[0].timestamp)

    const { data, error } = await q
    if (error || !data) return 0
    return data.reduce((s, t) => s + Number(t.amount || 0), 0)
  } catch {
    return 0
  }
}

export function useCard(cardId) {
  const [card, setCard] = useState(null)
  const [spentThisInterval, setSpent] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [flash, setFlash] = useState(false)
  const prevBalance = useRef(null)

  const load = useCallback(async () => {
    if (!cardId) return
    try {
      const data = normalizeCard(await getCard(cardId))
      setCard(data)
      setSpent(await fetchSpentThisInterval(cardId))
      setError(null)
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [cardId])

  useEffect(() => { load() }, [load])

  // Polling reconciliation: realtime is instant when it works, but the row
  // is written by the chain event listener (6s poll) and realtime can drop
  // a message — so every 12s we quietly re-sync. The UI can never go stale.
  useEffect(() => {
    if (!cardId) return
    const id = setInterval(load, 12_000)
    return () => clearInterval(id)
  }, [cardId, load])

  // Realtime: card row changes (top-ups, spends, status)
  useEffect(() => {
    if (!cardId) return
    const unsub = subscribeToTable(
      'cards',
      { filter: `id=eq.${Number(cardId)}` },
      (payload) => {
        const next = normalizeCard(payload.new)
        if (!next) return
        setCard((prev) => {
          if (prev && prevBalance.current !== null && next.currentBalance !== prev.currentBalance) {
            setFlash(true)
            setTimeout(() => setFlash(false), 1700)
          }
          prevBalance.current = next.currentBalance
          return { ...prev, ...next }
        })
        fetchSpentThisInterval(cardId).then(setSpent)
      }
    )
    return unsub
  }, [cardId])

  // Realtime: new SPEND rows update the interval total instantly
  useEffect(() => {
    if (!cardId) return
    const unsub = subscribeToTable(
      'transactions',
      { event: 'INSERT', filter: `card_id=eq.${Number(cardId)}` },
      (payload) => {
        if (payload.new?.tx_type === 'SPEND') {
          setSpent((s) => s + Number(payload.new.amount || 0))
        }
        if (payload.new?.tx_type === 'TOPUP') {
          setSpent(0) // a top-up starts a new cycle — the bar resets
        }
      }
    )
    return unsub
  }, [cardId])

  return { card, spentThisInterval, loading, error, flash, refetch: load }
}