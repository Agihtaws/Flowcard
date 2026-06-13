'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, AlertCircle, Fuel, Coins, CheckCircle2 } from 'lucide-react'
import { getCardHealth } from '@/lib/api'
import CopyButton from '@/components/CopyButton'

const ICON = { ALLOWANCE: Fuel, ISSUER_USDC: Coins, AGENT_GAS: Fuel }

export default function CardHealthBanner({ cardId, onExtendApproval, showHealthy = false }) {
  const [health, setHealth] = useState(null)

  useEffect(() => {
    if (!cardId) return
    let cancelled = false
    const load = () => getCardHealth(cardId).then((h) => { if (!cancelled) setHealth(h) }).catch(() => {})
    load()
    const t = setInterval(load, 20_000)
    return () => { cancelled = true; clearInterval(t) }
  }, [cardId])

  if (!health) return null

  // All good
  if (health.healthy && (!health.issues || health.issues.length === 0)) {
    if (!showHealthy) return null
    return (
      <div className="flex items-center gap-2 rounded-panel border border-safe/30 bg-safe/5 px-3.5 py-2.5 text-sm text-safe">
        <CheckCircle2 size={15} />
        Healthy — about {health.gauges?.topUpsRemaining} top-ups of runway.
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {health.issues.map((issue, i) => {
        const Icon = ICON[issue.kind] || AlertTriangle
        const isError = issue.severity === 'error'
        const cls = isError
          ? 'border-risk/40 bg-risk/10 text-risk'
          : 'border-warn/40 bg-warn/10 text-warn'
        return (
          <div key={i} className={`rounded-panel border px-3.5 py-3 ${cls}`}>
            <div className="flex items-start gap-2.5">
              {isError ? <AlertCircle size={16} className="mt-0.5 shrink-0" /> : <Icon size={16} className="mt-0.5 shrink-0" />}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{issue.title}</div>
                <div className="mt-0.5 text-xs leading-relaxed opacity-90">{issue.detail}</div>

                {/* Address to fund, with copy */}
                {issue.fundAddress && (
                  <div className="mt-2 flex items-center gap-2 rounded-md bg-ink/40 px-2.5 py-1.5">
                    <span className="text-[11px] opacity-70">Send {issue.fundAsset} to</span>
                    <span className="digits flex-1 truncate text-[11px]">{issue.fundAddress}</span>
                    <CopyButton text={issue.fundAddress} />
                  </div>
                )}

                {/* One-click fix for the approval case */}
                {issue.action === 'extend-approval' && onExtendApproval && (
                  <button
                    onClick={onExtendApproval}
                    className="mt-2 rounded-panel bg-accent px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-accent/85"
                  >
                    Extend approval with MetaMask
                  </button>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}