
export function shortAddress(addr, chars = 4) {
  if (!addr) return ''
  return `${addr.slice(0, chars + 2)}…${addr.slice(-chars)}`
}

export function usdc(value, { sign = false } = {}) {
  const n = Number(value || 0)
  const s = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return sign && n > 0 ? `+${s}` : s
}

/** Card number from the delegation hash — the card's number IS its delegation. */
export function cardNumberFromHash(delegationHash) {
  if (!delegationHash) return '0000 0000 0000 0000'
  const digits = delegationHash
    .replace(/^0x/, '')
    .replace(/[a-f]/gi, (c) => String(parseInt(c, 16) % 10))
    .slice(0, 16)
    .padEnd(16, '0')
  return digits.match(/.{4}/g).join(' ')
}

/** Seconds until a unix-seconds or ISO timestamp (never negative). */
export function secondsUntil(ts) {
  if (!ts) return 0
  const target = typeof ts === 'string' && ts.includes('-')
    ? new Date(ts).getTime()
    : Number(ts) * 1000
  return Math.max(0, Math.floor((target - Date.now()) / 1000))
}

export function countdown(totalSeconds) {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  if (m >= 60) {
    const h = Math.floor(m / 60)
    return `${h}h ${m % 60}m`
  }
  return `${m}:${String(s).padStart(2, '0')}`
}

export function timeAgo(iso) {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function etherscanTx(hash) {
  return `https://sepolia.etherscan.io/tx/${hash}`
}