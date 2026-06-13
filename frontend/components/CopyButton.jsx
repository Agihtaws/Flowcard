
'use client'

import { useState } from 'react'
import { Copy, Check } from 'lucide-react'

export default function CopyButton({ text, className = '' }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard blocked */ }
  }

  return (
    <button
      onClick={copy}
      className={`rounded-panel border border-line p-1.5 text-muted transition hover:text-text ${className}`}
      aria-label={copied ? 'Copied' : 'Copy to clipboard'}
      title="Copy"
    >
      {copied ? <Check size={13} className="text-safe" /> : <Copy size={13} />}
    </button>
  )
}