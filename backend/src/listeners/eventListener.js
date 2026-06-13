import { formatUnits, parseAbiItem } from 'viem'
import { publicClient, FLOWCARD_ADDRESS } from '../utils/config.js'
import { FLOWCARD_ABI } from '../contracts/FlowCard.abi.js'
import supabase from '../utils/supabase.js'
import logger from '../utils/logger.js'

const USDC_DECIMALS    = 6
const POLL_INTERVAL_MS = 6_000    // poll every 6 seconds
const BLOCK_CHUNK      = 100n     // scan 100 blocks at a time
const LAST_BLOCK_KEY   = 'event_listener_last_block'

let pollTimer  = null
let isRunning  = false

async function getLastProcessedBlock() {
  try {
    const { data } = await supabase
      .from('agent_activity')
      .select('detail')
      .eq('action', LAST_BLOCK_KEY)
      .eq('agent_name', 'EventListener')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    if (data?.detail) {
      const block = parseInt(data.detail)
      if (!isNaN(block)) return BigInt(block)
    }
  } catch { /* no record yet — start from current block */ }
  return null
}

async function saveLastProcessedBlock(blockNumber) {
  await supabase.from('agent_activity').insert({
    agent_name: 'EventListener',
    action:     LAST_BLOCK_KEY,
    status:     'SUCCESS',
    detail:     blockNumber.toString(),
    card_id:    null,
  })
}

async function createNotification({ recipientAddress, type, message, cardId, txId }) {
  const { error } = await supabase.from('notifications').insert({
    recipient_address: recipientAddress.toLowerCase(),
    type,
    message,
    card_id: cardId ? parseInt(cardId.toString()) : null,
    tx_id:   txId   ? parseInt(txId.toString())   : null,
  })
  if (error) logger.warn('Notification insert failed', { type, error: error.message })
}

async function updateCard(updates, cardId) {
  const { error } = await supabase
    .from('cards')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', parseInt(cardId.toString()))
  if (error) logger.warn('Card update failed', { cardId: cardId.toString(), error: error.message })
}

async function handleCardCreated(log) {
  const { cardId, issuer, holder, name, monthlyAmount, nextTopUpAt } = log.args
  logger.info('Event: CardCreated', { cardId: cardId.toString() })

  await supabase.from('cards').upsert({
    id:             parseInt(cardId.toString()),
    issuer:         issuer.toLowerCase(),
    holder:         holder.toLowerCase(),
    name,
    monthly_amount: parseFloat(formatUnits(monthlyAmount, USDC_DECIMALS)),
    status:         'ACTIVE',
    next_top_up_at: new Date(parseInt(nextTopUpAt.toString()) * 1000).toISOString(),
    updated_at:     new Date().toISOString(),
  }, { onConflict: 'id', ignoreDuplicates: true })
}

async function handleCardFunded(log) {
  const { cardId, newBalance } = log.args
  logger.info('Event: CardFunded', { cardId: cardId.toString() })
  await updateCard({ current_balance: parseFloat(formatUnits(newBalance, USDC_DECIMALS)) }, cardId)
}

async function handleSpent(log) {
  const { cardId, txId, to, amount, note, remainingBalance } = log.args
  logger.info('Event: Spent', {
    cardId: cardId.toString(),
    txId:   txId.toString(),
    amount: formatUnits(amount, USDC_DECIMALS),
  })

  // Upsert transaction — ignoreDuplicates so API-written rows aren't overwritten
  await supabase.from('transactions').upsert({
    id:        parseInt(txId.toString()),
    card_id:   parseInt(cardId.toString()),
    to_addr:   to.toLowerCase(),
    amount:    parseFloat(formatUnits(amount, USDC_DECIMALS)),
    note:      note || '',
    tx_type:   'SPEND',
    tx_hash:   log.transactionHash,
    etherscan: `https://sepolia.etherscan.io/tx/${log.transactionHash}`,
    timestamp: new Date().toISOString(),
  }, { onConflict: 'id', ignoreDuplicates: true })

  await updateCard({
    current_balance: parseFloat(formatUnits(remainingBalance, USDC_DECIMALS)),
  }, cardId)
}

async function handleTopUpExecuted(log) {
  const { cardId, amount, newBalance, nextTopUpAt } = log.args
  const amountFmt  = formatUnits(amount, USDC_DECIMALS)
  const balanceFmt = formatUnits(newBalance, USDC_DECIMALS)
  logger.info('Event: TopUpExecuted', { cardId: cardId.toString(), amount: amountFmt })

  await updateCard({
    current_balance: parseFloat(balanceFmt),
    next_top_up_at:  new Date(parseInt(nextTopUpAt.toString()) * 1000).toISOString(),
    last_top_up_at:  new Date().toISOString(),
  }, cardId)


  try {
    const txs = await publicClient.readContract({
      address:      FLOWCARD_ADDRESS,
      abi:          FLOWCARD_ABI,
      functionName: 'getCardTransactions',
      args:         [cardId, 0n, 1n],        // newest first, take 1
    })

    if (txs.length > 0 && Number(txs[0].txType) === 0 /* TOPUP */) {
      const t = txs[0]
      const { error } = await supabase.from('transactions').upsert({
        id:         parseInt(t.id.toString()),
        card_id:    parseInt(cardId.toString()),
        from_addr:  t.from.toLowerCase(),
        to_addr:    t.to.toLowerCase(),
        amount:     parseFloat(formatUnits(t.amount, USDC_DECIMALS)),
        note:       t.note,
        tx_type:    'TOPUP',
        tx_hash:    log.transactionHash,
        etherscan:  `https://sepolia.etherscan.io/tx/${log.transactionHash}`,
        timestamp:  new Date(parseInt(t.timestamp.toString()) * 1000).toISOString(),
      }, { onConflict: 'id' })
      if (error) logger.warn('TOPUP tx sync failed', { error: error.message })
      else logger.info('TOPUP transaction synced', { txId: t.id.toString(), cardId: cardId.toString() })
    }
  } catch (err) {
    logger.warn('Could not sync TOPUP transaction row', { error: err.message })
  }

  const { data: card } = await supabase
    .from('cards')
    .select('holder, name, issuer')
    .eq('id', parseInt(cardId.toString()))
    .single()

  if (card) {
    await createNotification({
      recipientAddress: card.holder,
      type:    'TOPUP_RECEIVED',
      message: `✅ ${amountFmt} USDC added to your card "${card.name}"`,
      cardId,
    })
    await createNotification({
      recipientAddress: card.issuer,
      type:    'TOPUP_EXECUTED',
      message: `Top-up of ${amountFmt} USDC executed for "${card.name}"`,
      cardId,
    })
  }
}

async function handleNoteUpdated(log) {
  const { txId, newNote } = log.args
  logger.info('Event: NoteUpdated', { txId: txId.toString() })
  await supabase.from('transactions').update({ note: newNote }).eq('id', parseInt(txId.toString()))
}

async function handleCardStatusChanged(log) {
  const { cardId, newStatus } = log.args
  const statusMap = { 0: 'ACTIVE', 1: 'PAUSED', 2: 'REVOKED' }
  const status    = statusMap[Number(newStatus)] || 'UNKNOWN'
  logger.info('Event: CardStatusChanged', { cardId: cardId.toString(), status })

  // ── Fetch card data FIRST — before any delete ──
  const { data: card } = await supabase
    .from('cards')
    .select('holder, name')
    .eq('id', parseInt(cardId.toString()))
    .single()

  if (card) {
    const typeMap = { ACTIVE: 'CARD_RESUMED', PAUSED: 'CARD_PAUSED', REVOKED: 'CARD_REVOKED' }
    const msgMap  = {
      ACTIVE:  `Your card "${card.name}" has been resumed`,
      PAUSED:  `Your card "${card.name}" has been paused`,
      REVOKED: `Your card "${card.name}" has been revoked`,
    }
    await createNotification({
      recipientAddress: card.holder,
      type:    typeMap[status] || 'CARD_STATUS_CHANGED',
      message: msgMap[status]  || `Card status changed to ${status}`,
      cardId:  status === 'REVOKED' ? null : cardId,  // no FK ref for revoked cards
    })
  }

  // ── Now update or delete ──
  if (status === 'REVOKED') {
    await supabase.from('cards').delete().eq('id', parseInt(cardId.toString()))
    logger.info('Revoked card deleted from Supabase', { cardId: cardId.toString() })
  } else {
    await updateCard({ status }, cardId)
  }
}

async function handleBalanceWarning(log) {
  const { cardId, holder, remainingBalance, percentUsed } = log.args
  const remaining = formatUnits(remainingBalance, USDC_DECIMALS)
  const pct       = Math.round(Number(percentUsed) / 100)
  const type      = pct >= 90 ? 'BALANCE_LOW_90' : 'BALANCE_LOW_80'
  logger.info('Event: BalanceWarning', { cardId: cardId.toString(), pct })

  // Deduplicate — don't spam if already notified in last 2 minutes
  const { data: existing } = await supabase
    .from('notifications')
    .select('id')
    .eq('card_id', parseInt(cardId.toString()))
    .eq('type', type)
    .gte('created_at', new Date(Date.now() - 2 * 60 * 1000).toISOString())
    .limit(1)

  if (existing?.length > 0) return

  await createNotification({
    recipientAddress: holder,
    type,
    message: `⚠️ ${pct}% of card budget used — ${remaining} USDC remaining`,
    cardId,
  })
}

const EVENT_HANDLERS = {
  CardCreated:       handleCardCreated,
  CardFunded:        handleCardFunded,
  Spent:             handleSpent,
  TopUpExecuted:     handleTopUpExecuted,
  NoteUpdated:       handleNoteUpdated,
  CardStatusChanged: handleCardStatusChanged,
  BalanceWarning:    handleBalanceWarning,
}

async function scanBlockRange(fromBlock, toBlock) {
  for (const [eventName, handler] of Object.entries(EVENT_HANDLERS)) {
    try {
      const logs = await publicClient.getContractEvents({
        address:   FLOWCARD_ADDRESS,
        abi:       FLOWCARD_ABI,
        eventName,
        fromBlock,
        toBlock,
      })

      for (const log of logs) {
        try {
          await handler(log)
        } catch (err) {
          logger.error(`Handler error: ${eventName}`, { error: err.message })
        }
      }

      if (logs.length > 0) {
        logger.info(`Processed ${logs.length} ${eventName} event(s)`, {
          from: fromBlock.toString(),
          to:   toBlock.toString(),
        })
      }
    } catch (err) {
      logger.warn(`getLogs failed for ${eventName}`, { error: err.message })
    }
  }
}

async function poll(state) {
  try {
    const latest = await publicClient.getBlockNumber()

    if (latest <= state.lastBlock) {
      // No new blocks yet
      return
    }

    // Scan in chunks to avoid RPC range limits
    let from = state.lastBlock + 1n
    while (from <= latest) {
      const to = from + BLOCK_CHUNK - 1n > latest ? latest : from + BLOCK_CHUNK - 1n
      await scanBlockRange(from, to)
      from = to + 1n
    }

    state.lastBlock = latest

    // Save to Supabase every ~30s (every 5 polls)
    state.pollCount = (state.pollCount || 0) + 1
    if (state.pollCount % 5 === 0) {
      await saveLastProcessedBlock(latest).catch(() => {})
    }

  } catch (err) {
    logger.error('Poll error', { error: err.message })
  }
}

export async function startEventListener() {
  if (isRunning) {
    logger.warn('Event listener already running')
    return
  }
  isRunning = true

  logger.info('Starting FlowCard event listener (getLogs polling)')

  const currentBlock = await publicClient.getBlockNumber()
  const savedBlock   = await getLastProcessedBlock()

  // Replay missed events since last run (max 500 blocks back)
  if (savedBlock && savedBlock < currentBlock) {
    const gap = currentBlock - savedBlock
    const replayFrom = gap > 500n ? currentBlock - 500n : savedBlock + 1n
    if (replayFrom <= currentBlock) {
      logger.info('Replaying missed events', {
        from: replayFrom.toString(),
        to:   currentBlock.toString(),
      })
      await scanBlockRange(replayFrom, currentBlock)
    }
  }

  const state = { lastBlock: currentBlock, pollCount: 0 }

  // Start poll loop
  const loop = async () => {
    await poll(state)
    pollTimer = setTimeout(loop, POLL_INTERVAL_MS)
  }
  pollTimer = setTimeout(loop, POLL_INTERVAL_MS)

  // Heartbeat every 60s
  const heartbeat = setInterval(() => {
    logger.info('Event listener heartbeat', {
      lastBlock: state.lastBlock.toString(),
    })
  }, 60_000)

  logger.info('Event listener started ✅', {
    fromBlock:    currentBlock.toString(),
    pollInterval: `${POLL_INTERVAL_MS / 1000}s`,
  })

  // Return cleanup function
  return () => {
    if (pollTimer) clearTimeout(pollTimer)
    clearInterval(heartbeat)
    isRunning = false
    logger.info('Event listener stopped')
  }
}