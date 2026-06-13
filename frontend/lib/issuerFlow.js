import { encodeFunctionData, parseUnits, erc20Abi } from 'viem'
import { createDelegation, ScopeType } from '@metamask/smart-accounts-kit'
import { hashDelegation } from '@metamask/smart-accounts-kit/utils'
import { chainClient, getWalletSmartAccount, sendCalls } from '@/lib/walletAccount'
import { FLOWCARD_ADDRESS, USDC_DECIMALS } from '@/lib/flowcard'

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

export const USDC_ADDRESS =
  process.env.NEXT_PUBLIC_USDC_ADDRESS || '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'

const APPROVAL_MONTHS = 12
const TOPUP_SELECTOR = 'topUp(uint256)'

// Mirrors backend randomSalt() — 32 random bytes as hex
function randomSalt() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// Mirrors backend serializeDelegation() exactly — bigints become "123n"
export function serializeDelegation(delegation) {
  return JSON.stringify(delegation, (_, value) =>
    typeof value === 'bigint' ? value.toString() + 'n' : value
  )
}

/** Bob's smart account address — who the issuer delegates to. */
export async function getOrchestratorAddress() {
  const res = await fetch(`${API}/api/agents/info`, { signal: AbortSignal.timeout(15_000) })
  const json = await res.json()
  if (!json?.orchestrator) throw new Error('Could not load the agent address from the server')
  return json.orchestrator
}

/** The holder's smart account address, derived keylessly via the backend. */
export async function getHolderSmartAddress(holderEOA) {
  const res = await fetch(`${API}/api/accounts/status/${holderEOA}`, { signal: AbortSignal.timeout(20_000) })
  const json = await res.json()
  if (!json?.smartAccount?.address) throw new Error('Could not derive the holder smart account')
  return { address: json.smartAccount.address, deployed: !!json.smartAccount.deployed }
}

/** STEP 1 — MetaMask typed-data popup. Returns { signedDelegation, delegationHash, serialized }. */
export async function signRootDelegation(walletClient, orchestratorAddress) {
  const issuerSmart = await getWalletSmartAccount(walletClient)

  const delegation = createDelegation({
    to:          orchestratorAddress,
    from:        issuerSmart.address,
    environment: issuerSmart.environment,
    salt:        randomSalt(),
    scope: {
      type:      ScopeType.FunctionCall,
      targets:   [FLOWCARD_ADDRESS],
      selectors: [TOPUP_SELECTOR],
      valueLte:  { maxValue: 0n },
    },
  })

  const signature = await issuerSmart.signDelegation({ delegation })   // ← MetaMask popup
  const signedDelegation = { ...delegation, signature }
  return {
    signedDelegation,
    delegationHash: hashDelegation(delegation),
    serialized: serializeDelegation(signedDelegation),
  }
}

/** STEP 2 — UserOp popup. Sets allowance to 12 × monthly (skips if already enough). */
export async function approveUsdc(walletClient, monthlyAmount) {
  const issuerSmart = await getWalletSmartAccount(walletClient)
  const needed = parseUnits((parseFloat(monthlyAmount) * APPROVAL_MONTHS).toString(), USDC_DECIMALS)

  const current = await chainClient.readContract({
    address: USDC_ADDRESS, abi: erc20Abi,
    functionName: 'allowance', args: [issuerSmart.address, FLOWCARD_ADDRESS],
  })
  if (current >= needed) return { skipped: true }

  const data = encodeFunctionData({
    abi: erc20Abi, functionName: 'approve', args: [FLOWCARD_ADDRESS, needed],
  })
  const { txHash } = await sendCalls(walletClient, [{ to: USDC_ADDRESS, value: 0n, data }])
  return { skipped: false, txHash }
}

/** STEP 3 — UserOp popup. Creates the card; returns { txHash, cardId }. */
export async function createCardOnchain(walletClient, { holderSmartAddress, name, monthlyAmount, initialFund }) {
  const data = encodeFunctionData({
    abi: [{
      type: 'function', name: 'createCard', stateMutability: 'nonpayable',
      inputs: [
        { name: 'holder', type: 'address' },
        { name: 'name', type: 'string' },
        { name: 'monthlyAmount', type: 'uint256' },
        { name: 'initialFund', type: 'uint256' },
      ],
      outputs: [{ type: 'uint256' }],
    }],
    functionName: 'createCard',
    args: [
      holderSmartAddress,
      name,
      parseUnits(String(monthlyAmount), USDC_DECIMALS),
      parseUnits(String(initialFund), USDC_DECIMALS),
    ],
  })
  const { txHash } = await sendCalls(walletClient, [{ to: FLOWCARD_ADDRESS, value: 0n, data }])

  // UserOps don't surface return values — read the card id from the contract
  const cardId = await chainClient.readContract({
    address: FLOWCARD_ADDRESS,
    abi: [{
      type: 'function', name: 'getHolderCardId', stateMutability: 'view',
      inputs: [{ name: 'holder', type: 'address' }],
      outputs: [{ type: 'uint256' }],
    }],
    functionName: 'getHolderCardId',
    args: [holderSmartAddress],
  })
  return { txHash, cardId: cardId.toString() }
}

/** STEP 4 — hand the delegation to the agent network (keyless, integrity-checked server-side). */
export async function registerCard({ cardId, serialized, delegationHash, issuerEOA, holderEOA, issuerEmail }) {
  const res = await fetch(`${API}/api/cards/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cardId,
      serializedDelegation: serialized,
      delegationHash,
      issuerEOA, holderEOA,
      ...(issuerEmail ? { issuerEmail } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  })
  const json = await res.json()
  if (!res.ok || !json.success) throw new Error(json?.message || 'Card registration failed')
  return json
}