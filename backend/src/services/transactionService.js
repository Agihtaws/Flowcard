import {
  parseUnits,
  formatUnits,
  encodeFunctionData,
  decodeEventLog,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  publicClient,
  bundlerClient,
  FLOWCARD_ADDRESS,
} from '../utils/config.js'
import { FLOWCARD_ABI } from '../contracts/FlowCard.abi.js'
import { getSmartAccountFromEOA, getGasPrice } from './smartAccountService.js'
import supabase from '../utils/supabase.js'
import logger from '../utils/logger.js'

const USDC_DECIMALS  = 6
const LOW_BALANCE_80 = 8000n
const LOW_BALANCE_90 = 9000n
const BASIS_POINTS   = 10000n

// ── Format contract tx tuple → clean object ──
function formatTx(raw) {
  return {
    id:        raw.id.toString(),
    cardId:    raw.cardId.toString(),
    from:      raw.from,
    to:        raw.to,
    amount:    formatUnits(raw.amount, USDC_DECIMALS),
    note:      raw.note,
    txType:    raw.txType === 0n || raw.txType === 0 ? 'TOPUP' : 'SPEND',
    timestamp: raw.timestamp.toString(),
  }
}

// ── Format contract card tuple → Supabase row ──
function formatCardForSupabase(raw) {
  const STATUS_MAP = { 0: 'ACTIVE', 1: 'PAUSED', 2: 'REVOKED' }
  return {
    id:               parseInt(raw.id.toString()),
    issuer:           raw.issuer.toLowerCase(),
    holder:           raw.holder.toLowerCase(),
    name:             raw.name,
    monthly_amount:   parseFloat(formatUnits(raw.monthlyAmount, USDC_DECIMALS)),
    current_balance:  parseFloat(formatUnits(raw.currentBalance, USDC_DECIMALS)),
    total_spent_ever: parseFloat(formatUnits(raw.totalSpentEver, USDC_DECIMALS)),
    status:           STATUS_MAP[Number(raw.status)] || 'ACTIVE',
    next_top_up_at:   new Date(parseInt(raw.nextTopUpAt.toString()) * 1000).toISOString(),
    last_top_up_at:   new Date(parseInt(raw.lastTopUpAt.toString()) * 1000).toISOString(),
    updated_at:       new Date().toISOString(),
  }
}

// ── Ensure card exists in Supabase before inserting transaction ──
// Fixes foreign key violation when transactions reference cards
// that exist onchain but not yet in Supabase
async function ensureCardInSupabase(cardId) {
  try {
    const { data } = await supabase
      .from('cards')
      .select('id')
      .eq('id', parseInt(cardId))
      .single()

    if (data) return true  // already exists

    // Not in Supabase — fetch from chain and insert
    logger.info('Card missing from Supabase — auto-inserting from chain', { cardId })

    const raw = await publicClient.readContract({
      address:      FLOWCARD_ADDRESS,
      abi:          FLOWCARD_ABI,
      functionName: 'getCard',
      args:         [BigInt(cardId)],
    })

    const row = formatCardForSupabase(raw)

    const { error } = await supabase
      .from('cards')
      .upsert(row, { onConflict: 'id', ignoreDuplicates: true })

    if (error) {
      logger.warn('Auto-insert card failed', { cardId, error: error.message })
      return false
    }

    logger.info('Card auto-inserted into Supabase', { cardId })
    return true

  } catch (err) {
    logger.warn('ensureCardInSupabase failed', { cardId, error: err.message })
    return false
  }
}

// ── Upsert transaction to Supabase ──
// Auto-inserts parent card first if missing — fixes foreign key violations
async function upsertTxToSupabase(tx, onchainTxHash) {
  // Ensure parent card exists before inserting transaction
  const cardReady = await ensureCardInSupabase(tx.cardId)
  if (!cardReady) {
    logger.warn('Skipping tx upsert — parent card could not be ensured', {
      txId:   tx.id,
      cardId: tx.cardId,
    })
    return
  }

  const { error } = await supabase.from('transactions').upsert({
    id:        parseInt(tx.id),
    card_id:   parseInt(tx.cardId),
    from_addr: tx.from.toLowerCase(),
    to_addr:   tx.to.toLowerCase(),
    amount:    parseFloat(tx.amount),
    note:      tx.note,
    tx_type:   tx.txType,
    tx_hash:   onchainTxHash,
    etherscan: `https://sepolia.etherscan.io/tx/${onchainTxHash}`,
    timestamp: new Date(parseInt(tx.timestamp) * 1000).toISOString(),
  }, { onConflict: 'id' })

  if (error) {
    logger.warn('Supabase tx upsert failed', { error: error.message })
  }
}

// ── Create balance warning notification ──
async function checkBalanceWarning(cardId, holderAddress, percentUsedBasis) {
  let type, message
  if (percentUsedBasis >= LOW_BALANCE_90) {
    type    = 'BALANCE_LOW_90'
    message = '🔴 90% of your card budget used this cycle'
  } else if (percentUsedBasis >= LOW_BALANCE_80) {
    type    = 'BALANCE_LOW_80'
    message = '⚠️ 80% of your card budget used this cycle'
  } else {
    return
  }

  // Deduplicate — don't insert if same type already created in last 2 minutes
  const { data: existing } = await supabase
    .from('notifications')
    .select('id')
    .eq('card_id', parseInt(cardId))
    .eq('type', type)
    .gte('created_at', new Date(Date.now() - 2 * 60 * 1000).toISOString())
    .limit(1)

  if (existing?.length > 0) return

  const { error } = await supabase.from('notifications').insert({
    recipient_address: holderAddress.toLowerCase(),
    type,
    message,
    card_id: parseInt(cardId),
  })

  if (error) {
    logger.warn('Balance warning notification failed', { error: error.message })
  } else {
    logger.info('Balance warning notification created', { type, cardId })
  }
}

export async function spend({ holderPrivateKey, toAddress, amount, note }) {
  const holderEOA          = privateKeyToAccount(holderPrivateKey)
  const holderSmartAccount = await getSmartAccountFromEOA(holderEOA)
  const amountWei          = parseUnits(amount.toString(), USDC_DECIMALS)

  logger.info('Spend requested', {
    holder: holderSmartAccount.address,
    to:     toAddress,
    amount,
  })

  // ── Pre-flight checks ──
  const hasCard = await publicClient.readContract({
    address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI,
    functionName: 'hasCard', args: [holderSmartAccount.address],
  })
  if (!hasCard) {
    const err = new Error(`No active card for ${holderSmartAccount.address}`)
    err.code  = 'NO_CARD'
    throw err
  }

  const cardIdBig = await publicClient.readContract({
    address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI,
    functionName: 'getHolderCardId', args: [holderSmartAccount.address],
  })

  const rawCard = await publicClient.readContract({
    address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI,
    functionName: 'getCard', args: [cardIdBig],
  })

  if (rawCard.status !== 0) {
    const statusName = rawCard.status === 1n || rawCard.status === 1 ? 'PAUSED' : 'REVOKED'
    const err = new Error(`Card is ${statusName}`)
    err.code  = 'CARD_NOT_ACTIVE'
    throw err
  }

  if (rawCard.currentBalance < amountWei) {
    const err     = new Error(`Insufficient balance. Available: ${formatUnits(rawCard.currentBalance, USDC_DECIMALS)} USDC, Requested: ${amount} USDC`)
    err.code      = 'INSUFFICIENT_BALANCE'
    err.available = formatUnits(rawCard.currentBalance, USDC_DECIMALS)
    err.requested = amount.toString()
    throw err
  }

  // ── Submit spend UserOp ──
  const spendCalldata = encodeFunctionData({
    abi: FLOWCARD_ABI, functionName: 'spend',
    args: [toAddress, amountWei, note || ''],
  })

  const gasPrice   = await getGasPrice()
  const userOpHash = await bundlerClient.sendUserOperation({
    account: holderSmartAccount,
    calls:   [{ to: FLOWCARD_ADDRESS, data: spendCalldata, value: 0n }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  logger.info('Spend UserOp submitted', { userOpHash })
  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash
  logger.info('Spend confirmed', { txHash })

  // ── Extract txId from Spent event ──
  let contractTxId = null
  for (const log of receipt.receipt.logs) {
    try {
      const decoded = decodeEventLog({
        abi: FLOWCARD_ABI, eventName: 'Spent',
        data: log.data, topics: log.topics,
      })
      contractTxId = decoded.args.txId.toString()
      break
    } catch { /* not this log */ }
  }

  // ── Fetch and sync transaction ──
  let contractTx = null
  if (contractTxId) {
    const raw = await publicClient.readContract({
      address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI,
      functionName: 'getTransaction', args: [BigInt(contractTxId)],
    })
    contractTx = formatTx(raw)
    await upsertTxToSupabase(contractTx, txHash)
  }

  // ── Update card balance in Supabase ──
  const updatedCard = await publicClient.readContract({
    address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI,
    functionName: 'getCard', args: [cardIdBig],
  })

  const newBalance = formatUnits(updatedCard.currentBalance, USDC_DECIMALS)

  await supabase.from('cards').update({
    current_balance:  parseFloat(newBalance),
    total_spent_ever: parseFloat(formatUnits(updatedCard.totalSpentEver, USDC_DECIMALS)),
    updated_at:       new Date().toISOString(),
  }).eq('id', parseInt(cardIdBig.toString()))

  // ── Balance warning check ──
  const percentUsedBasis = rawCard.monthlyAmount > 0n
    ? (updatedCard.spentThisInterval * BASIS_POINTS) / rawCard.monthlyAmount
    : 0n

  await checkBalanceWarning(cardIdBig.toString(), holderSmartAccount.address, percentUsedBasis)

  logger.info('Spend complete', { txHash, contractTxId, newBalance })

  return {
    txId:        contractTxId,
    txHash,
    userOpHash,
    etherscan:   `https://sepolia.etherscan.io/tx/${txHash}`,
    from:        holderSmartAccount.address,
    to:          toAddress,
    amount:      amount.toString(),
    note:        note || '',
    newBalance,
    transaction: contractTx,
  }
}


export async function updateNote({ holderPrivateKey, txId, note }) {
  const holderEOA          = privateKeyToAccount(holderPrivateKey)
  const holderSmartAccount = await getSmartAccountFromEOA(holderEOA)

  logger.info('updateNote', { txId, holder: holderEOA.address })

  const calldata = encodeFunctionData({
    abi: FLOWCARD_ABI, functionName: 'updateNote',
    args: [BigInt(txId), note],
  })

  const gasPrice   = await getGasPrice()
  const userOpHash = await bundlerClient.sendUserOperation({
    account: holderSmartAccount,
    calls:   [{ to: FLOWCARD_ADDRESS, data: calldata, value: 0n }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash

  // Sync to Supabase
  await supabase.from('transactions').update({ note }).eq('id', parseInt(txId))

  logger.info('Note updated', { txId, txHash })

  return {
    txId: txId.toString(),
    note,
    txHash,
    etherscan: `https://sepolia.etherscan.io/tx/${txHash}`,
  }
}

export async function getCardTransactions({ cardId, page = 1, limit = 20, txType }) {
  const pageSize = Math.min(limit, 50)
  const offset   = (page - 1) * pageSize

  let query = supabase
    .from('transactions')
    .select('*', { count: 'exact' })
    .eq('card_id', parseInt(cardId))
    .order('timestamp', { ascending: false })
    .range(offset, offset + pageSize - 1)

  if (txType && ['SPEND', 'TOPUP'].includes(txType.toUpperCase())) {
    query = query.eq('tx_type', txType.toUpperCase())
  }

  const { data, error, count } = await query
  if (error) throw new Error(`Supabase error: ${error.message}`)

  return {
    transactions: data || [],
    pagination: {
      page,
      limit:      pageSize,
      total:      count || 0,
      totalPages: Math.ceil((count || 0) / pageSize),
      hasMore:    offset + pageSize < (count || 0),
    },
  }
}

export async function getTransaction(txId) {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', parseInt(txId))
    .single()

  if (error || !data) {
    logger.warn('Tx not in Supabase, fetching from chain', { txId })
    try {
      const raw = await publicClient.readContract({
        address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI,
        functionName: 'getTransaction', args: [BigInt(txId)],
      })
      return formatTx(raw)
    } catch {
      return null
    }
  }

  return data
}