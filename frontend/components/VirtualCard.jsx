
'use client'

import { useEffect, useState } from 'react'
import { shortAddress, usdc, cardNumberFromHash, secondsUntil, countdown } from '@/lib/format'

const STATUS = {
  ACTIVE:  { label: 'ACTIVE',  cls: 'bg-safe/15 text-safe ring-safe/40' },
  PAUSED:  { label: 'PAUSED',  cls: 'bg-warn/15 text-warn ring-warn/40' },
  REVOKED: { label: 'REVOKED', cls: 'bg-risk/15 text-risk ring-risk/40' },
}

function usageColor(pct) {
  if (pct >= 90) return 'bg-risk'
  if (pct >= 80) return 'bg-orange-400'
  if (pct >= 50) return 'bg-warn'
  return 'bg-safe'
}

export default function VirtualCard({
  name = 'FlowCard',
  holder,
  balance = '0',
  monthlyAmount = '0',
  spentThisInterval = '0',
  nextTopUpAt,
  status = 'ACTIVE',
  delegationHash,
  createdAt,
  size = 'lg',
}) {
  // ── live countdown (client-only, hydration-safe) ──
  const [secs, setSecs] = useState(null)
  useEffect(() => {
    if (!nextTopUpAt) return
    const tick = () => setSecs(secondsUntil(nextTopUpAt))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [nextTopUpAt])

  const monthly = Number(monthlyAmount) || 0
  const pct = monthly > 0
    ? Math.min(100, Math.round((Number(spentThisInterval) / monthly) * 100))
    : 0
  const st = STATUS[status] || STATUS.ACTIVE
  const sinceYear = createdAt ? new Date(createdAt).getFullYear() : null

  return (
    // Container-query wrapper: everything inside scales with THIS width
    <div
      style={{ containerType: 'inline-size' }}
      className={size === 'lg' ? 'w-full max-w-[28rem]' : 'w-full'}
    >
      <div
        className={[
          'card-sheen relative overflow-hidden rounded-card shadow-card select-none',
          'bg-gradient-to-br from-card-from via-card-via to-card-to',
          'ring-1 ring-white/10',
          // flex column + justify-between = the three groups share the fixed
          // height and can never push the bottom row off the card
          'flex aspect-[8/5] flex-col justify-between p-[5cqw]',
        ].join(' ')}
        role="img"
        aria-label={`${name}, balance ${usdc(balance)} USDC, ${st.label}`}
      >
        {/* faint flow-lines texture: money moving through the card */}
        <svg className="absolute inset-0 h-full w-full opacity-[0.07]" aria-hidden="true"
             viewBox="0 0 480 300" preserveAspectRatio="none">
          <path d="M-20 50 Q 120 90 240 44 T 500 64" stroke="white" strokeWidth="1.5" fill="none" />
          <path d="M-20 120 Q 140 160 260 110 T 520 138" stroke="white" strokeWidth="1.5" fill="none" />
          <path d="M-20 190 Q 120 230 260 180 T 500 206" stroke="white" strokeWidth="1.5" fill="none" />
        </svg>

        {/* ══ GROUP 1: identity — brand, card name, status ══ */}
        <div className="relative flex items-start justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-[1.8cqw]">
              <svg className="h-[5.5cqw] w-[5.5cqw] shrink-0" viewBox="0 0 26 26" aria-hidden="true">
                <circle cx="10" cy="13" r="7.5" fill="none" stroke="white" strokeOpacity="0.9" strokeWidth="2" />
                <circle cx="17" cy="13" r="7.5" fill="none" stroke="#22D3EE" strokeOpacity="0.9" strokeWidth="2" />
              </svg>
              <span className="font-display font-semibold leading-none tracking-tight text-white text-[4.4cqw]">
                FlowCard
              </span>
            </div>
            <div className="mt-[1.2cqw] truncate text-[max(8px,2.6cqw)] font-medium leading-none text-white/55 max-w-[58cqw]">
              {name}
            </div>
          </div>
          <span className={`shrink-0 rounded-full px-[2.2cqw] py-[0.9cqw] text-[max(7px,2.2cqw)] font-semibold leading-none tracking-widest ring-1 ${st.cls}`}>
            {st.label}
          </span>
        </div>

        {/* ══ GROUP 2: the money — balance + usage bar ══ */}
        <div className="relative">
          <div className="text-[max(7px,2.2cqw)] font-medium uppercase leading-none tracking-[0.18em] text-white/60">
            Available
          </div>
          <div className="digits mt-[0.8cqw] font-bold leading-none text-white text-[8.8cqw]">
            {usdc(balance)}
            <span className="ml-[1.4cqw] font-medium text-white/55 text-[3.4cqw]">USDC</span>
          </div>

          <div className="mt-[2.4cqw] h-[1.3cqw] min-h-[4px] w-full overflow-hidden rounded-full bg-white/15">
            <div
              className={`h-full rounded-full transition-all duration-700 ${usageColor(pct)}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-[1.1cqw] flex justify-between leading-none text-[max(8px,2.3cqw)] text-white/55">
            <span>{pct >= 100 ? 'over monthly pace' : `${pct}% of monthly`}</span>
            <span className="digits">
              {usdc(monthlyAmount)}/mo
              {secs !== null && status === 'ACTIVE' && (
                <span className="ml-[1.5cqw] text-glow">↻ {countdown(secs)}</span>
              )}
            </span>
          </div>
        </div>

        {/* ══ GROUP 3: details — number + holder/since ══ */}
        <div className="relative">
          <div className="digits leading-none text-white/85 text-[4.2cqw] tracking-[0.16em]">
            {cardNumberFromHash(delegationHash)}
          </div>
          <div className="mt-[2.2cqw] flex items-end justify-between">
            <div>
              <div className="leading-none text-[max(7px,2cqw)] uppercase tracking-[0.18em] text-white/50">Cardholder</div>
              <div className="digits mt-[0.8cqw] leading-none text-white/90 text-[max(9px,3cqw)]">
                {holder ? shortAddress(holder, 6) : '—'}
              </div>
            </div>
            <div className="text-right">
              <div className="leading-none text-[max(7px,2cqw)] uppercase tracking-[0.18em] text-white/50">
                {sinceYear ? 'Since' : 'Network'}
              </div>
              <div className="font-display mt-[0.8cqw] leading-none text-white/90 text-[max(9px,3cqw)]">
                {sinceYear || 'Sepolia'}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}