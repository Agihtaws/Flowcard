
'use client'

import { useEffect, useState } from 'react'
import { Bot, Wrench, Zap } from 'lucide-react'
import { supabase, subscribeToTable } from '@/lib/supabase'

const AGENT_STYLE = {
  orchestrator: { icon: Bot,    cls: 'text-accent',  label: 'Orchestrator' },
  bob:          { icon: Bot,    cls: 'text-accent',  label: 'Orchestrator' },
  specialist:   { icon: Wrench, cls: 'text-glow',    label: 'Specialist' },
  carol:        { icon: Wrench, cls: 'text-glow',    label: 'Specialist' },
}

function agentStyle(row) {
  const key = String(row.agent || row.agent_name || '').toLowerCase()
  for (const k of Object.keys(AGENT_STYLE)) if (key.includes(k)) return AGENT_STYLE[k]
  return { icon: Zap, cls: 'text-muted', label: row.agent || 'Agent' }
}

function timeOf(row) {
  const t = row.created_at || row.timestamp
  if (!t) return ''
  const d = new Date(t)
  const diff = (Date.now() - d.getTime()) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return d.toLocaleDateString()
}

export default function AgentFeed({ cardIds = [], limit = 25, title = 'Agent activity' }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const ids = cardIds.map(Number).filter(Boolean)
  const key = ids.join(',')

  useEffect(() => {
    if (!ids.length) { setRows([]); setLoading(false); return }
    let cancelled = false

    supabase
      .from('agent_activity')
      .select('*')
      .in('card_id', ids)
      .order('created_at', { ascending: false })
      .limit(limit)
      .then(({ data }) => {
        if (!cancelled) { setRows(data || []); setLoading(false) }
      })

    // Realtime: filter to one id when single-card, else client-filter
    const unsub = subscribeToTable(
      'agent_activity',
      ids.length === 1 ? { event: 'INSERT', filter: `card_id=eq.${ids[0]}` } : { event: 'INSERT' },
      (payload) => {
        if (!ids.includes(Number(payload.new?.card_id))) return
        setRows((prev) =>
          prev.some((r) => r.id === payload.new.id) ? prev : [payload.new, ...prev].slice(0, limit)
        )
      }
    )
    return () => { cancelled = true; unsub() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, limit])

  return (
    <section className="rounded-panel border border-line bg-surface">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
          <span className="live-dot" /> {title}
        </h2>
        <span className="text-[11px] text-muted">A2A · realtime</span>
      </header>

      <div className="max-h-72 space-y-0.5 overflow-y-auto p-2">
        {loading && <p className="px-2 py-3 text-xs text-muted">Loading activity…</p>}
        {!loading && rows.length === 0 && (
          <p className="px-2 py-3 text-xs text-muted">
            No agent activity yet — it appears here the moment a top-up cycle runs.
          </p>
        )}
        {rows.map((row) => {
          const s = agentStyle(row)
          const Icon = s.icon
          const text = row.action || row.message || row.detail || row.description || row.activity || '—'
          return (
            <div key={row.id} className="flex items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-raised/50">
              <Icon size={14} className={`mt-0.5 shrink-0 ${s.cls}`} />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-1 text-xs leading-relaxed text-text">
                  <span className={`font-semibold ${s.cls}`}>{s.label}</span>
                  {cardIds.length > 1 && (
                    <span className="text-muted"> · card #{row.card_id}</span>
                  )}{' '}
                  — {text}
                </p>
              </div>
              <span className="shrink-0 text-[10px] text-muted">{timeOf(row)}</span>
            </div>
          )
        })}
      </div>
    </section>
  )
}