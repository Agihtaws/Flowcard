import {
  parseUnits,
  formatUnits,
  encodeFunctionData,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  publicClient,
  bundlerClient,
  bobEOA,                                     // ← FIX: Bob is the delegate
  FLOWCARD_ADDRESS,
  USDC_ADDRESS,
} from '../utils/config.js'
import { FLOWCARD_ABI, USDC_ABI } from '../contracts/FlowCard.abi.js'
import { getSmartAccountFromEOA, getSmartAccountAddressFromEOA, getGasPrice } from './smartAccountService.js'
import {
  createRootDelegation,
  approveUsdcForTopUp,
  serializeDelegation,
  deserializeDelegation,
} from './delegationService.js'
import supabase from '../utils/supabase.js'
import logger from '../utils/logger.js'

const USDC_DECIMALS = 6
const STATUS_MAP    = { 0: 'ACTIVE', 1: 'PAUSED', 2: 'REVOKED' }

// ═══════════════════════════════════════════════════════
//  FORMAT CARD  —  contract tuple → clean JS object
// ═══════════════════════════════════════════════════════
function formatCard(raw) {
  return {
    id:                 raw.id.toString(),
    issuer:             raw.issuer,
    holder:             raw.holder,
    name:               raw.name,
    monthlyAmount:      formatUnits(raw.monthlyAmount, USDC_DECIMALS),
    currentBalance:     formatUnits(raw.currentBalance, USDC_DECIMALS),
    totalSpentEver:     formatUnits(raw.totalSpentEver, USDC_DECIMALS),
    spentThisInterval:  formatUnits(raw.spentThisInterval, USDC_DECIMALS),
    status:             STATUS_MAP[Number(raw.status)] || 'UNKNOWN',
    lastTopUpAt:        raw.lastTopUpAt.toString(),
    nextTopUpAt:        raw.nextTopUpAt.toString(),
    createdAt:          raw.createdAt.toString(),
    etherscan:          `https://sepolia.etherscan.io/address/${FLOWCARD_ADDRESS}`,
  }
}

// ═══════════════════════════════════════════════════════
//  UPSERT CARD TO SUPABASE  —  always lowercase addresses
// ═══════════════════════════════════════════════════════
async function upsertCardToSupabase(cardData, extra = {}) {
  const row = {
    id:               parseInt(cardData.id),
    issuer:           cardData.issuer.toLowerCase(),   // always lowercase
    holder:           cardData.holder.toLowerCase(),   // always lowercase
    name:             cardData.name,
    monthly_amount:   parseFloat(cardData.monthlyAmount),
    current_balance:  parseFloat(cardData.currentBalance),
    total_spent_ever: parseFloat(cardData.totalSpentEver),
    status:           cardData.status,
    next_top_up_at:   new Date(parseInt(cardData.nextTopUpAt) * 1000).toISOString(),
    last_top_up_at:   new Date(parseInt(cardData.lastTopUpAt) * 1000).toISOString(),
    updated_at:       new Date().toISOString(),
    ...extra,
  }

  const { error } = await supabase
    .from('cards')
    .upsert(row, { onConflict: 'id' })

  if (error) {
    logger.error('Supabase upsert failed', { error: error.message, cardId: cardData.id })
    throw new Error(`Supabase sync failed: ${error.message}`)
  }

  logger.info('Card synced to Supabase', { cardId: cardData.id })
}

// ═══════════════════════════════════════════════════════
//  CREATE CARD  —  full atomic flow
//  1. Smart accounts (Alice signer, Bob delegate, holder address)
//  2. Root delegation Alice → Bob   (skip if pre-built)
//  3. USDC approval × 12            (skip if pre-built)
//  4. createCard() on contract
//  5. Fetch card ID + full card data
//  6. Sync to Supabase with delegation_serialized
// ═══════════════════════════════════════════════════════
export async function createCard({
  issuerPrivateKey,
  holderAddress,
  cardName,
  monthlyAmount,
  initialFund,
  issuerEmail,
  serializedDelegation,
  delegationHash,
}) {
  const issuerEOA        = privateKeyToAccount(issuerPrivateKey)
  const monthlyAmountWei = parseUnits(monthlyAmount.toString(), USDC_DECIMALS)
  const initialFundWei   = parseUnits(initialFund.toString(), USDC_DECIMALS)

  logger.info('Creating card', {
    issuer: issuerEOA.address,
    holder: holderAddress,
    cardName,
    monthlyAmount,
    initialFund,
  })

  // ── Step 1: Smart accounts ──
  // Alice (issuer) signs everything here.
  // Bob (orchestrator) is the DELEGATE of the root delegation.
  // The holder's smart account ADDRESS is derived only to register the card
  // on the contract — the holder never signs at creation time.
  logger.info('[1/5] Setting up smart accounts')
  const [aliceSmartAccount, bobSmartAccount, holderSmartAddress] = await Promise.all([
    getSmartAccountFromEOA(issuerEOA),
    getSmartAccountFromEOA(bobEOA),                    // ← FIX: Bob, the orchestrator
    getSmartAccountAddressFromEOA(holderAddress),      // address-only, no private key needed
  ])

  let finalDelegationHash       = delegationHash
  let finalSerializedDelegation = serializedDelegation

  // ── Step 2+3: Delegation + USDC approval (skip if pre-built) ──
  if (!serializedDelegation) {
    logger.info('[2/5] Creating root delegation Alice → Bob + USDC approval')
    const { signedDelegation, delegationHash: dHash } = await createRootDelegation(
      aliceSmartAccount,
      bobSmartAccount,                                 // ← FIX: was { address: holderSmartAddress }
      monthlyAmount.toString()
    )
    await approveUsdcForTopUp(aliceSmartAccount, monthlyAmount.toString())
    finalDelegationHash       = dHash
    finalSerializedDelegation = serializeDelegation(signedDelegation)
  } else {
    logger.info('[2/5] Using pre-built delegation — skipping')
  }

  // ── Step 3: createCard() on contract ──
  // Pass the holder's smart account address — the contract maps cards by smart
  // account, and spend() later does hasCard(holderSmartAccount.address).
  logger.info('[3/5] Calling createCard on FlowCard contract', {
    holderSmartAccount: holderSmartAddress,
  })

  const createCardCalldata = encodeFunctionData({
    abi:          FLOWCARD_ABI,
    functionName: 'createCard',
    args: [
      holderSmartAddress,    // smart account address, not raw EOA
      cardName,
      monthlyAmountWei,
      initialFundWei,
    ],
  })

  const gasPrice   = await getGasPrice()
  const userOpHash = await bundlerClient.sendUserOperation({
    account: aliceSmartAccount,
    calls: [{
      to:    FLOWCARD_ADDRESS,
      data:  createCardCalldata,
      value: 0n,
    }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  logger.info('createCard UserOp submitted', { userOpHash })
  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash
  logger.info('createCard confirmed', { txHash })

  // ── Step 4: Get card ID from contract ──
  logger.info('[4/5] Fetching card ID from contract')

  const cardIdBig = await publicClient.readContract({
    address:      FLOWCARD_ADDRESS,
    abi:          FLOWCARD_ABI,
    functionName: 'getHolderCardId',
    args:         [holderSmartAddress],  // look up by smart account address
  })

  const cardId = cardIdBig.toString()

  const rawCard = await publicClient.readContract({
    address:      FLOWCARD_ADDRESS,
    abi:          FLOWCARD_ABI,
    functionName: 'getCard',
    args:         [cardIdBig],
  })

  const card = formatCard(rawCard)

  // ── Step 5: Sync to Supabase ──
  logger.info('[5/5] Syncing card to Supabase')

  await upsertCardToSupabase(card, {
    created_at:            new Date(parseInt(card.createdAt) * 1000).toISOString(),
    delegation_hash:       finalDelegationHash,
    delegation_serialized: finalSerializedDelegation,  // cron reads this every top-up cycle
    issuer_email:          issuerEmail || null,
    issuer_eoa:            issuerEOA.address.toLowerCase(),   // EOA for issuer lookup
    holder_eoa:            holderAddress.toLowerCase(),       // EOA for holder lookup
  })

  logger.info('Card created successfully', { cardId, txHash })

  return {
    card,
    txHash,
    userOpHash,
    delegationHash:       finalDelegationHash,
    serializedDelegation: finalSerializedDelegation,
    etherscan:            `https://sepolia.etherscan.io/tx/${txHash}`,
  }
}

// ═══════════════════════════════════════════════════════
//  GET CARD  —  Supabase first, onchain fallback
// ═══════════════════════════════════════════════════════
export async function getCard(cardId) {
  const { data, error } = await supabase
    .from('cards')
    .select('*')
    .eq('id', parseInt(cardId))
    .single()

  if (error || !data) {
    logger.warn('Card not in Supabase, fetching from chain', { cardId })
    try {
      const raw = await publicClient.readContract({
        address:      FLOWCARD_ADDRESS,
        abi:          FLOWCARD_ABI,
        functionName: 'getCard',
        args:         [BigInt(cardId)],
      })
      return formatCard(raw)
    } catch {
      return null
    }
  }

  return {
    // camelCase — used by internal services
    id:             data.id.toString(),
    issuer:         data.issuer,
    holder:         data.holder,
    name:           data.name,
    monthlyAmount:  data.monthly_amount?.toString(),
    currentBalance: data.current_balance?.toString(),
    status:         data.status,
    nextTopUpAt:    data.next_top_up_at
      ? Math.floor(new Date(data.next_top_up_at).getTime() / 1000).toString()
      : null,
    delegationHash: data.delegation_hash,
    issuerEmail:    data.issuer_email,
    createdAt:      Math.floor(new Date(data.created_at).getTime() / 1000).toString(),
    // snake_case aliases — used by frontend
    issuer_address:  data.issuer,
    holder_address:  data.holder,
    card_name:       data.name,
    monthly_amount:  data.monthly_amount,
    current_balance: data.current_balance,
    created_at:      data.created_at,
  }
}

// ═══════════════════════════════════════════════════════
//  GET ISSUER CARDS
//  Accepts either the issuer's EOA or their smart account address.
//  Cards are stored with:
//    issuer      = smart account address  (from contract)
//    issuer_eoa  = EOA address            (stored at card creation, nullable for old rows)
//  The frontend/test passes the EOA, so we query both columns.
// ═══════════════════════════════════════════════════════
export async function getIssuerCards(issuerAddress) {
  const addr = issuerAddress.toLowerCase()

  const { data, error } = await supabase
    .from('cards')
    .select('*')
    .or(`issuer_eoa.eq.${addr},issuer.eq.${addr}`)
    .order('created_at', { ascending: false })

  if (error) {
    // issuer_eoa column not yet added — fall back to smart account only
    if (error.message?.includes('issuer_eoa')) {
      logger.warn('issuer_eoa column missing — run migration_add_issuer_eoa.sql', { error: error.message })
      const { data: fallback, error: fallbackErr } = await supabase
        .from('cards')
        .select('*')
        .eq('issuer', addr)
        .order('created_at', { ascending: false })
      if (fallbackErr) throw new Error(`Supabase error: ${fallbackErr.message}`)
      return fallback || []
    }
    throw new Error(`Supabase error: ${error.message}`)
  }
  return data || []
}

// ═══════════════════════════════════════════════════════
//  GET HOLDER CARD
//  The `holder` column stores the holder's *smart account* address.
//  The frontend/test passes the raw EOA.  We also store `holder_eoa`
//  so we can match on either.
//  Falls back gracefully if holder_eoa column doesn't exist yet.
// ═══════════════════════════════════════════════════════
export async function getHolderCard(holderAddress) {
  const addr = holderAddress.toLowerCase()

  // Derive the holder's smart account address for the fallback query
  const holderSmartAddr = await getSmartAccountAddressFromEOA(holderAddress).catch(() => null)

  // Build an OR query: match either the EOA (holder_eoa) or the smart account (holder)
  const orFilter = holderSmartAddr
    ? `holder_eoa.eq.${addr},holder.eq.${addr},holder.eq.${holderSmartAddr.toLowerCase()}`
    : `holder_eoa.eq.${addr},holder.eq.${addr}`

  const { data, error } = await supabase
    .from('cards')
    .select('*')
    .or(orFilter)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    // holder_eoa column not yet added — fall back to smart account address only
    if (error.message?.includes('holder_eoa')) {
      if (!holderSmartAddr) return null
      const { data: fallback, error: fbErr } = await supabase
        .from('cards')
        .select('*')
        .eq('holder', holderSmartAddr.toLowerCase())
        .maybeSingle()
      if (fbErr) throw new Error(`Supabase error: ${fbErr.message}`)
      return fallback || null
    }
    throw new Error(`Supabase error: ${error.message}`)
  }
  return data || null
}

// ═══════════════════════════════════════════════════════
//  PAUSE CARD
// ═══════════════════════════════════════════════════════
export async function pauseCard(cardId, issuerPrivateKey) {
  const issuerEOA         = privateKeyToAccount(issuerPrivateKey)
  const aliceSmartAccount = await getSmartAccountFromEOA(issuerEOA)

  logger.info('Pausing card', { cardId, issuer: issuerEOA.address })

  const calldata = encodeFunctionData({
    abi:          FLOWCARD_ABI,
    functionName: 'pauseCard',
    args:         [BigInt(cardId)],
  })

  const gasPrice   = await getGasPrice()
  const userOpHash = await bundlerClient.sendUserOperation({
    account: aliceSmartAccount,
    calls:   [{ to: FLOWCARD_ADDRESS, data: calldata, value: 0n }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash

  await supabase.from('cards')
    .update({ status: 'PAUSED', updated_at: new Date().toISOString() })
    .eq('id', parseInt(cardId))

  await supabase.from('notifications').insert({
    recipient_address: issuerEOA.address.toLowerCase(),
    type:    'CARD_PAUSED',
    message: `Card #${cardId} has been paused`,
    card_id: parseInt(cardId),
  })

  logger.info('Card paused', { cardId, txHash })
  return { txHash, etherscan: `https://sepolia.etherscan.io/tx/${txHash}` }
}

// ═══════════════════════════════════════════════════════
//  RESUME CARD
// ═══════════════════════════════════════════════════════
export async function resumeCard(cardId, issuerPrivateKey) {
  const issuerEOA         = privateKeyToAccount(issuerPrivateKey)
  const aliceSmartAccount = await getSmartAccountFromEOA(issuerEOA)

  logger.info('Resuming card', { cardId })

  const calldata = encodeFunctionData({
    abi:          FLOWCARD_ABI,
    functionName: 'resumeCard',
    args:         [BigInt(cardId)],
  })

  const gasPrice   = await getGasPrice()
  const userOpHash = await bundlerClient.sendUserOperation({
    account: aliceSmartAccount,
    calls:   [{ to: FLOWCARD_ADDRESS, data: calldata, value: 0n }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash

  await supabase.from('cards')
    .update({ status: 'ACTIVE', updated_at: new Date().toISOString() })
    .eq('id', parseInt(cardId))

  await supabase.from('notifications').insert({
    recipient_address: issuerEOA.address.toLowerCase(),
    type:    'CARD_RESUMED',
    message: `Card #${cardId} has been resumed`,
    card_id: parseInt(cardId),
  })

  logger.info('Card resumed', { cardId, txHash })
  return { txHash, etherscan: `https://sepolia.etherscan.io/tx/${txHash}` }
}

// ═══════════════════════════════════════════════════════
//  REVOKE CARD  —  returns remaining USDC to issuer
// ═══════════════════════════════════════════════════════
export async function revokeCard(cardId, issuerPrivateKey) {
  const issuerEOA         = privateKeyToAccount(issuerPrivateKey)
  const aliceSmartAccount = await getSmartAccountFromEOA(issuerEOA)

  const cardData = await getCard(cardId)
  if (!cardData) throw new Error(`Card ${cardId} not found`)

  logger.info('Revoking card', { cardId, holder: cardData.holder })

  const calldata = encodeFunctionData({
    abi:          FLOWCARD_ABI,
    functionName: 'revokeCard',
    args:         [BigInt(cardId)],
  })

  const gasPrice   = await getGasPrice()
  const userOpHash = await bundlerClient.sendUserOperation({
    account: aliceSmartAccount,
    calls:   [{ to: FLOWCARD_ADDRESS, data: calldata, value: 0n }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash

  await supabase.from('cards')
    .update({ status: 'REVOKED', updated_at: new Date().toISOString() })
    .eq('id', parseInt(cardId))

  // Notification to holder — only if holder has an email-like value
  // holder is a wallet address here, notification goes to their address
  await supabase.from('notifications').insert({
    recipient_address: cardData.holder.toLowerCase(),
    type:    'CARD_REVOKED',
    message: `Your card "${cardData.name}" has been revoked by the issuer`,
    card_id: parseInt(cardId),
  })

  logger.info('Card revoked', { cardId, txHash })
  return {
    txHash,
    etherscan:     `https://sepolia.etherscan.io/tx/${txHash}`,
    holderAddress: cardData.holder,
    holderEmail:   cardData.issuerEmail || null,  // holder email not stored separately — issuer only
    cardName:      cardData.name,
    issuerAddress: issuerEOA.address,
  }
}