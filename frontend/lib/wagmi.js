import { createConfig, http } from 'wagmi'
import { sepolia } from 'wagmi/chains'
import { injected } from 'wagmi/connectors'

const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL || undefined // undefined → viem's default public RPC

export const wagmiConfig = createConfig({
  chains: [sepolia],
  connectors: [injected()], // MetaMask (and any injected wallet)
  transports: {
    [sepolia.id]: http(rpcUrl),
  },
  ssr: true,
})

export const FLOWCARD_ADDRESS = process.env.NEXT_PUBLIC_FLOWCARD_ADDRESS
export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID || 11155111)