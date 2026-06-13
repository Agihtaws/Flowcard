import { createPublicClient, http } from 'viem'
import { sepolia } from 'viem/chains'
import { createBundlerClient } from 'viem/account-abstraction'
import { toMetaMaskSmartAccount, Implementation } from '@metamask/smart-accounts-kit'

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'
const RPC = process.env.NEXT_PUBLIC_RPC_URL || undefined

// One public client per tab
export const chainClient = createPublicClient({ chain: sepolia, transport: http(RPC) })

// Bundler through the backend proxy (Pimlico key stays server-side)
let _bundler = null
export function getBundler() {
  if (!_bundler) {
    _bundler = createBundlerClient({
      client: chainClient,
      transport: http(`${API}/api/bundler`, { timeout: 120_000 }),
    })
  }
  return _bundler
}

/**
 * The connected user's smart account, with MetaMask as signer.
 * MUST mirror the backend derivation exactly (same address for same EOA).
 */
export async function getWalletSmartAccount(walletClient) {
  if (!walletClient?.account) throw new Error('Wallet not connected')
  return toMetaMaskSmartAccount({
    client:         chainClient,
    implementation: Implementation.Hybrid,
    deployParams:   [walletClient.account.address, [], [], []],
    deploySalt:     '0x',
    signer:         { walletClient },          // ← MetaMask signs
  })
}

async function getGasFees() {
  // Pimlico's recommended gas price, via the proxy
  try {
    const res = await getBundler().request({ method: 'pimlico_getUserOperationGasPrice', params: [] })
    const fast = res?.fast || res?.standard
    if (fast) {
      return {
        maxFeePerGas:         BigInt(fast.maxFeePerGas),
        maxPriorityFeePerGas: BigInt(fast.maxPriorityFeePerGas),
      }
    }
  } catch { /* fall through */ }
  const fees = await chainClient.estimateFeesPerGas()
  return { maxFeePerGas: fees.maxFeePerGas * 2n, maxPriorityFeePerGas: fees.maxPriorityFeePerGas * 2n }
}

/**
 * Sign (MetaMask popup) + submit a UserOp with the given calls.
 * Returns { userOpHash, txHash }.
 */
export async function sendCalls(walletClient, calls) {
  const smart = await getWalletSmartAccount(walletClient)
  const bundler = getBundler()
  const fees = await getGasFees()

  const userOpHash = await bundler.sendUserOperation({
    account: smart,
    calls,
    ...fees,
  })
  const receipt = await bundler.waitForUserOperationReceipt({
    hash: userOpHash,
    timeout: 120_000,
  })
  if (!receipt.success) throw new Error('Transaction reverted onchain')
  return { userOpHash, txHash: receipt.receipt.transactionHash }
}

/**
 * One-time activation: deploys the smart account with a no-op UserOp.
 * The factory deployment rides along automatically on the first UserOp.
 */
export async function deploySmartAccount(walletClient) {
  const smart = await getWalletSmartAccount(walletClient)
  const code = await chainClient.getCode({ address: smart.address })
  if (code && code !== '0x') {
    return { alreadyDeployed: true, smartAccountAddress: smart.address }
  }
  const { userOpHash, txHash } = await sendCalls(walletClient, [
    { to: smart.address, value: 0n, data: '0x' },   // no-op; deployment bundles in
  ])
  return { alreadyDeployed: false, smartAccountAddress: smart.address, userOpHash, txHash }
}