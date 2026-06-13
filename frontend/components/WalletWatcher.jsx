'use client'

import { useEffect, useRef } from 'react'
import { useAccount } from 'wagmi'
import { useRouter, usePathname } from 'next/navigation'

export default function WalletWatcher() {
  const { address, isConnected } = useAccount()
  const router = useRouter()
  const pathname = usePathname()
  const prev = useRef(null)

  useEffect(() => {
    const was = prev.current
    prev.current = { address, isConnected }
    if (!was) return // initial mount — never act

    const disconnected = was.isConnected && !isConnected
    const switched =
      was.isConnected && isConnected &&
      was.address && address &&
      was.address.toLowerCase() !== address.toLowerCase()

    if ((disconnected || switched) && pathname !== '/') {
      router.replace('/')
    }
  }, [address, isConnected, pathname, router])

  return null
}