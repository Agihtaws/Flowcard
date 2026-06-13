// hooks/useTransactions.js
// Card history: paginated fetch from the API, new SPEND/TOPUP rows arrive by
// realtime INSERT and slot in at the top.

'use client'

import { useCallback, useEffect, useState } from 'react'
import { getTransactions } from '@/lib/api'
import { subscribeToTable } from '@/lib/supabase'

export function useTransactions(cardId, { limit = 20, type = null } = {}) {
  const [txs, setTxs] = useState([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)

  const load = useCallback(
    async (p = 1, replace = true) => {
      if (!cardId) return
      setLoading(true)
      try {
        const res = await getTransactions(cardId, { page: p, limit, type })
        setTxs((prev) => (replace ? res.transactions : [...prev, ...res.transactions]))
        setHasMore(res.hasMore)
        setTotal(res.total)
        setPage(p)
      } catch {
        /* keep last known state */
      } finally {
        setLoading(false)
      }
    },
    [cardId, limit, type]
  )

  useEffect(() => { load(1, true) }, [load])

  useEffect(() => {
    if (!cardId) return
    const unsub = subscribeToTable(
      'transactions',
      { event: 'INSERT', filter: `card_id=eq.${Number(cardId)}` },
      (payload) => {
        if (type && payload.new?.tx_type !== type) return
        setTxs((prev) =>
          prev.some((t) => t.id === payload.new.id) ? prev : [payload.new, ...prev]
        )
        setTotal((t) => t + 1)
      }
    )
    return unsub
  }, [cardId, type])

  return { txs, total, hasMore, loading, loadMore: () => load(page + 1, false), refetch: () => load(1, true) }
}