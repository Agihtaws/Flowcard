
'use client'

import { useAccount, useConnect, useDisconnect, useSwitchChain, useChainId } from 'wagmi'
import { sepolia } from 'wagmi/chains'
import { Wallet, LogOut } from 'lucide-react'
import { shortAddress } from '@/lib/format'

export default function ConnectButton() {
  const { address, isConnected } = useAccount()
  const { connect, connectors, isPending } = useConnect()
  const { disconnect } = useDisconnect()
  const { switchChain, isPending: switching } = useSwitchChain()
  const chainId = useChainId()

  if (!isConnected) {
    return (
      <button
        onClick={() => connect({ connector: connectors[0] })}
        disabled={isPending}
        className="flex items-center gap-2 rounded-panel bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent/85 disabled:opacity-60"
      >
        <Wallet size={16} />
        {isPending ? 'Connecting…' : 'Connect wallet'}
      </button>
    )
  }

  if (chainId !== sepolia.id) {
    return (
      <button
        onClick={() => switchChain({ chainId: sepolia.id })}
        disabled={switching}
        className="rounded-panel border border-warn/40 bg-warn/10 px-4 py-2 text-sm font-semibold text-warn transition hover:bg-warn/20 disabled:opacity-60"
      >
        {switching ? 'Switching…' : 'Switch to Sepolia'}
      </button>
    )
  }

  return (
    <div className="flex items-center gap-2">
      <span className="digits rounded-panel border border-line bg-surface px-3 py-2 text-xs text-muted">
        {shortAddress(address)}
      </span>
      <button
        onClick={() => disconnect()}
        className="rounded-panel border border-line p-2 text-muted transition hover:border-risk/40 hover:text-risk"
        aria-label="Disconnect wallet"
        title="Disconnect"
      >
        <LogOut size={15} />
      </button>
    </div>
  )
}