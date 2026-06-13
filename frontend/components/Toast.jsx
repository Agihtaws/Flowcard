
'use client'

import { createContext, useCallback, useContext, useState } from 'react'
import { CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react'

const ToastContext = createContext(null)

const KIND = {
  success: { icon: CheckCircle2, cls: 'border-safe/40 text-safe' },
  warn:    { icon: AlertTriangle, cls: 'border-warn/40 text-warn' },
  error:   { icon: XCircle,       cls: 'border-risk/40 text-risk' },
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const push = useCallback((kind, message, ms = 4500) => {
    const id = Math.random().toString(36).slice(2)
    setToasts((prev) => [...prev, { id, kind, message }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), ms)
  }, [])

  const api = {
    success: (m, ms) => push('success', m, ms),
    warn:    (m, ms) => push('warn', m, ms),
    error:   (m, ms) => push('error', m, ms ?? 7000),
  }

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed bottom-20 right-4 z-50 sm:bottom-4 flex w-[min(92vw,22rem)] flex-col gap-2">
        {toasts.map((t) => {
          const { icon: Icon, cls } = KIND[t.kind] || KIND.success
          return (
            <div
              key={t.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-2.5 rounded-panel border bg-surface/95 px-3.5 py-3 shadow-lg backdrop-blur ${cls}`}
            >
              <Icon size={17} className="mt-0.5 shrink-0" />
              <p className="flex-1 text-sm text-text">{t.message}</p>
              <button
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-muted hover:text-text"
                aria-label="Dismiss"
              >
                <X size={14} />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}