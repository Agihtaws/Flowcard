// hooks/useAgentActivity.js
// The live A2A feed — your demo's money shot. Reads agent_activity straight
// from Supabase (it's a read; RLS allows anon select) and streams new rows in
// realtime: "Orchestrator → delegating to Specialist… Specialist: paid 0.001
// USDC… Top-up complete."

'use client'

import { useEffect, useState } from 'react'
import { supabase, subscribeToTable } from '@/lib/supabase'

export function useAgentActivity(cardId, { limit = 30 } = {}) {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!cardId) return
    let cancelled = false

    supabase
      .from('agent_activity')
      .select('*')
      .eq('card_id', Number(cardId))
      .order('created_at', { ascending: false })
      .limit(limit)
      .then(({ data }) => {
        if (!cancelled) {
          setEvents(data || [])
          setLoading(false)
        }
      })

    const unsub = subscribeToTable(
      'agent_activity',
      { event: 'INSERT', filter: `card_id=eq.${Number(cardId)}` },
      (payload) => {
        setEvents((prev) => [payload.new, ...prev].slice(0, limit))
      }
    )

    return () => { cancelled = true; unsub() }
  }, [cardId, limit])

  return { events, loading }
}