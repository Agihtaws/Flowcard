import {
  createDelegation,
  createExecution,
  ExecutionMode,
  ScopeType,
  CaveatType,
} from '@metamask/smart-accounts-kit'
import { DelegationManager } from '@metamask/smart-accounts-kit/contracts'
import {
  createCaveatBuilder,
  hashDelegation,
} from '@metamask/smart-accounts-kit/utils'
import {
  parseUnits,
  formatUnits,
  encodeFunctionData,
  erc20Abi,
} from 'viem'
import { webcrypto as crypto } from 'crypto'
import {
  publicClient,
  bundlerClient,
  bobEOA,
  carolEOA,
  FLOWCARD_ADDRESS,
  USDC_ADDRESS,
} from '../utils/config.js'
import { FLOWCARD_ABI, USDC_ABI } from '../contracts/FlowCard.abi.js'
import { getSmartAccountFromEOA, getGasPrice } from './smartAccountService.js'
import logger from '../utils/logger.js'

const USDC_DECIMALS   = 6
const APPROVAL_MONTHS = 12

// topUp(uint256) — the ONLY function the agents may call on Alice's behalf
const TOPUP_SELECTOR = 'topUp(uint256)'

function randomSalt() {
  return '0x' + [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// ═══════════════════════════════════════════════════════
//  ROOT DELEGATION  —  Alice → Bob (orchestrator)
//
//  "Bob may call topUp(...) on the FlowCard contract, acting as me."
//  Nothing else: not transfers, not other contracts, not other functions.
// ═══════════════════════════════════════════════════════
export async function createRootDelegation(aliceSmartAccount, bobSmartAccount, monthlyAmountUsdc) {
  logger.info('Creating root delegation Alice → Bob (FunctionCall: FlowCard.topUp)', {
    alice:         aliceSmartAccount.address,
    bob:           bobSmartAccount.address,
    monthlyAmount: monthlyAmountUsdc,
  })

  const delegation = createDelegation({
    to:          bobSmartAccount.address,        // MUST be Bob — Bob redelegates to Carol
    from:        aliceSmartAccount.address,
    environment: aliceSmartAccount.environment,
    salt:        randomSalt(),
    scope: {
      type:      ScopeType.FunctionCall,
      targets:   [FLOWCARD_ADDRESS],             // only the FlowCard contract
      selectors: [TOPUP_SELECTOR],               // only topUp(uint256)
      valueLte:  { maxValue: 0n },               // no ETH may be attached
    },
  })

  const signature        = await aliceSmartAccount.signDelegation({ delegation })
  const signedDelegation = { ...delegation, signature }
  const delegationHash   = hashDelegation(delegation)

  logger.info('Root delegation signed', { delegationHash })
  return { signedDelegation, delegationHash }
}

// ═══════════════════════════════════════════════════════
//  USDC APPROVAL  —  Alice approves FlowCard contract
//  (unchanged — the contract pulls monthlyAmount from the issuer on topUp)
// ═══════════════════════════════════════════════════════
export async function approveUsdcForTopUp(aliceSmartAccount, monthlyAmountUsdc) {
  const approvalAmount = parseUnits(
    (parseFloat(monthlyAmountUsdc) * APPROVAL_MONTHS).toString(),
    USDC_DECIMALS
  )

  const currentAllowance = await publicClient.readContract({
    address: USDC_ADDRESS, abi: USDC_ABI,
    functionName: 'allowance',
    args: [aliceSmartAccount.address, FLOWCARD_ADDRESS],
  })

  if (currentAllowance >= approvalAmount) {
    logger.info('USDC allowance already sufficient — skipping', {
      current:  formatUnits(currentAllowance, USDC_DECIMALS),
      required: formatUnits(approvalAmount, USDC_DECIMALS),
    })
    return { skipped: true, allowance: formatUnits(currentAllowance, USDC_DECIMALS), txHash: null, etherscan: null }
  }

  const approveCalldata = encodeFunctionData({
    abi: erc20Abi, functionName: 'approve',
    args: [FLOWCARD_ADDRESS, approvalAmount],
  })

  const gasPrice   = await getGasPrice()
  const userOpHash = await bundlerClient.sendUserOperation({
    account: aliceSmartAccount,
    calls:   [{ to: USDC_ADDRESS, data: approveCalldata, value: 0n }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash

  const newAllowance = await publicClient.readContract({
    address: USDC_ADDRESS, abi: USDC_ABI,
    functionName: 'allowance',
    args: [aliceSmartAccount.address, FLOWCARD_ADDRESS],
  })

  logger.info('USDC approval confirmed', {
    txHash, newAllowance: formatUnits(newAllowance, USDC_DECIMALS) + ' USDC',
  })

  return {
    skipped: false, txHash, userOpHash,
    allowance: formatUnits(newAllowance, USDC_DECIMALS),
    etherscan: `https://sepolia.etherscan.io/tx/${txHash}`,
  }
}

// ═══════════════════════════════════════════════════════
//  REDELEGATION  —  Bob → Carol  (genuine A2A)
//
//  Narrows the root: Carol may execute EXACTLY topUp(cardId) for THIS card,
//  exactly once, with this salt. Bob decides WHEN; Carol executes WHAT.
// ═══════════════════════════════════════════════════════
export async function createRedelegation(bobSmartAccount, carolSmartAccount, cardId, rootDelegation) {
  logger.info('Creating redelegation Bob → Carol', {
    bob:    bobSmartAccount.address,
    carol:  carolSmartAccount.address,
    cardId: cardId.toString(),
  })

  const topUpCalldata = encodeFunctionData({
    abi:          FLOWCARD_ABI,
    functionName: 'topUp',
    args:         [BigInt(cardId)],
  })

  const caveats = createCaveatBuilder(bobSmartAccount.environment)
    .addCaveat(CaveatType.LimitedCalls, { limit: 1 })   // single use
    .build()

  const redelegation = createDelegation({
    to:               carolSmartAccount.address,
    from:             bobSmartAccount.address,           // Bob IS the root's delegate now — chain is valid
    parentDelegation: rootDelegation,
    environment:      bobSmartAccount.environment,
    salt:             randomSalt(),                      // fresh hash each cycle
    scope: {
      type:          ScopeType.FunctionCall,
      targets:       [FLOWCARD_ADDRESS],
      selectors:     [TOPUP_SELECTOR],
      exactCalldata: { calldata: topUpCalldata },        // pinned to THIS card
      valueLte:      { maxValue: 0n },
    },
    caveats,
  })

  const signature          = await bobSmartAccount.signDelegation({ delegation: redelegation })
  const signedRedelegation = { ...redelegation, signature }

  logger.info('Redelegation signed by Bob — topUp(' + cardId + '), 1 use only')
  return signedRedelegation
}

// ═══════════════════════════════════════════════════════
//  REDEEM TOP-UP CHAIN  —  single UserOp from Carol
//
//  Carol calls DelegationManager.redeemDelegations with the chain
//  [Bob→Carol, Alice→Bob] and the execution topUp(cardId).
//  The DelegationManager validates every caveat in the chain and then makes
//  ALICE'S SMART ACCOUNT perform the call — so at FlowCard,
//  msg.sender == card.issuer. FlowCard v2 authorizes the issuer (or the
//  legacy agentAddress) to call topUp, and still enforces nextTopUpAt
//  on-chain, so nobody — Carol included — can top up early or twice.
// ═══════════════════════════════════════════════════════
export async function redeemTopUpChain({ cardId, rootDelegation }) {
  logger.info('Starting top-up chain redemption', { cardId })

  const bobSmartAccount   = await getSmartAccountFromEOA(bobEOA)
  const carolSmartAccount = await getSmartAccountFromEOA(carolEOA)

  // Fresh single-use redelegation for this cycle
  const signedRedelegation = await createRedelegation(
    bobSmartAccount,
    carolSmartAccount,
    cardId,
    rootDelegation
  )

  // The execution IS the top-up — no burn address, no second tx
  const topUpCalldata = encodeFunctionData({
    abi:          FLOWCARD_ABI,
    functionName: 'topUp',
    args:         [BigInt(cardId)],
  })

  const execution = createExecution({
    target:   FLOWCARD_ADDRESS,
    callData: topUpCalldata,
    value:    0n,
  })

  // Chain ordering: leaf first, root last
  const redeemCalldata = DelegationManager.encode.redeemDelegations({
    delegations: [[signedRedelegation, rootDelegation]],
    modes:       [ExecutionMode.SingleDefault],
    executions:  [[execution]],
  })

  const gasPrice = await getGasPrice()

  const userOpHash = await bundlerClient.sendUserOperation({
    account: carolSmartAccount,
    calls: [{
      to:    carolSmartAccount.environment.DelegationManager,
      data:  redeemCalldata,
      value: 0n,
    }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  logger.info('Carol submitted topUp redemption UserOp', { userOpHash, cardId })
  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash

  if (!receipt.success) {
    throw new Error(`Top-up redemption UserOp reverted: ${txHash}`)
  }

  logger.info('topUp executed via delegation chain ✅', { txHash, cardId })

  return {
    txHash,
    userOpHash,
    etherscan: `https://sepolia.etherscan.io/tx/${txHash}`,
  }
}

// ═══════════════════════════════════════════════════════
//  SERIALIZE / DESERIALIZE  (unchanged)
// ═══════════════════════════════════════════════════════
export function serializeDelegation(delegation) {
  return JSON.stringify(delegation, (_, value) =>
    typeof value === 'bigint' ? value.toString() + 'n' : value
  )
}

export function deserializeDelegation(json) {
  return JSON.parse(json, (_, value) => {
    if (typeof value === 'string' && /^\d+n$/.test(value)) {
      return BigInt(value.slice(0, -1))
    }
    return value
  })
}