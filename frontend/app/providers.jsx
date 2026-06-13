
'use client'

import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { wagmiConfig } from '@/lib/wagmi'
import { ToastProvider } from '@/components/Toast'
import WalletWatcher from '@/components/WalletWatcher'

export default function Providers({ children }) {
  // One QueryClient per browser session, created lazily (SSR-safe)
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10000,        // Supabase realtime keeps things fresh anyway
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  )

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <WalletWatcher />
          {children}
        </ToastProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}