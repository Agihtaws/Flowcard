import cron from 'node-cron'
import supabase from '../utils/supabase.js'
import { runTopUpForCard } from '../agents/orchestrator.js'
import logger from '../utils/logger.js'

async function getCardsDue() {
  const now = new Date().toISOString()

  const { data, error } = await supabase
    .from('cards')
    .select('id, name, holder, issuer, monthly_amount, next_top_up_at, delegation_serialized, issuer_email')
    .eq('status', 'ACTIVE')
    .lte('next_top_up_at', now)
    .order('next_top_up_at', { ascending: true })

  if (error) {
    logger.error('Failed to query due cards', { error: error.message })
    return []
  }

  return data || []
}

async function logSkipped(cardId, reason) {
  logger.info(`Orchestrator: skipping card ${cardId} — ${reason}`)
  try {
    await supabase.from('agent_activity').insert({
      card_id:    parseInt(cardId.toString()),
      agent_name: 'Orchestrator',
      action:     'TOP_UP_SKIPPED',
      status:     'SKIPPED',
      detail:     reason,
    })
  } catch { /* non-fatal */ }
}

let isRunning = false  // prevent overlapping runs

async function runCronTick() {
  if (isRunning) {
    logger.warn('Cron: previous run still in progress — skipping this tick')
    return
  }

  isRunning = true
  const tickStart = Date.now()

  try {
    const cardsDue = await getCardsDue()

    if (cardsDue.length === 0) {
      logger.info('Cron: no cards due for top-up')
      return
    }

    logger.info(`Cron: found ${cardsDue.length} card(s) due for top-up`, {
      cardIds: cardsDue.map((c) => c.id),
    })

    const results = { processed: [], succeeded: [], failed: [], skipped: [] }

    for (const card of cardsDue) {
      const cardId = card.id.toString()

      if (!card.delegation_serialized) {
        const reason = 'No delegation_serialized stored — card must be recreated'
        await logSkipped(cardId, reason)
        results.skipped.push({ cardId, reason })
        continue
      }

      if (!card.holder) {
        const reason = 'No holder address on record'
        await logSkipped(cardId, reason)
        results.skipped.push({ cardId, reason })
        continue
      }

      results.processed.push(cardId)

      const result = await runTopUpForCard(card)

      if (result.success) {
        results.succeeded.push({ cardId, txHash: result.txHash, amount: result.amount, rate: result.rateConfirmed })
      } else {
        results.failed.push({ cardId, error: result.error })
      }
    }

    const elapsed = Date.now() - tickStart
    logger.info('Cron tick complete', {
      duration:  `${elapsed}ms`,
      processed: results.processed.length,
      succeeded: results.succeeded.length,
      failed:    results.failed.length,
      skipped:   results.skipped.length,
    })

    if (results.succeeded.length > 0) {
      logger.info('Top-ups succeeded', {
        cards: results.succeeded.map((r) => `card ${r.cardId} — ${r.amount} USDC — tx ${r.txHash?.slice(0, 10)}...`),
      })
    }
    if (results.failed.length > 0) {
      logger.error('Top-ups failed', {
        cards: results.failed.map((r) => `card ${r.cardId}: ${r.error}`),
      })
    }
    if (results.skipped.length > 0) {
      logger.warn('Cards skipped', {
        cards: results.skipped.map((r) => `card ${r.cardId}: ${r.reason}`),
      })
    }

  } catch (err) {
    logger.error('Cron tick crashed', { error: err.message })
  } finally {
    isRunning = false
  }
}

export function startCronScheduler() {
  logger.info('Starting cron scheduler — top-up check every 60 seconds')

  runCronTick() // catch any missed top-ups on startup

  const job = cron.schedule('*/1 * * * *', () => runCronTick())

  logger.info('Cron scheduler started ✅')
  return job
}