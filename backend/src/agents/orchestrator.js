import { carolEOA } from '../utils/config.js'
import { redeemTopUpChain, deserializeDelegation } from '../services/delegationService.js'
import { getSmartAccountFromEOA } from '../services/smartAccountService.js'
import { fetchWithX402Safe } from '../x402/x402Client.js'
import { generateMonthlyReport } from '../services/reportService.js'
import supabase from '../utils/supabase.js'
import logger from '../utils/logger.js'

const PRICE_FEED_URL = `http://localhost:${process.env.PRICE_FEED_PORT || 4401}/api/rate`

// Never throws
async function logActivity({ cardId, agentName, action, status, detail, txHash }) {
  const { error } = await supabase.from('agent_activity').insert({
    card_id:    cardId ? parseInt(cardId.toString()) : null,
    agent_name: agentName,
    action,
    status,
    detail:     detail || null,
    tx_hash:    txHash || null,
  })
  if (error) logger.warn('agent_activity insert failed', { error: error.message })
}

async function getRootDelegation(cardId) {
  const { data, error } = await supabase
    .from('cards')
    .select('delegation_serialized, delegation_hash, monthly_amount, issuer, issuer_email, holder, name')
    .eq('id', parseInt(cardId.toString()))
    .single()

  if (error || !data) throw new Error(`Card ${cardId} not found in Supabase`)

  if (!data.delegation_serialized) {
    throw new Error(
      `Card ${cardId} has no stored delegation. ` +
      `The card must be recreated to store a fresh delegation.`
    )
  }

  return {
    rootDelegation: deserializeDelegation(data.delegation_serialized),
    monthlyAmount:  data.monthly_amount.toString(),
    issuer:         data.issuer,
    issuerEmail:    data.issuer_email,
    holder:         data.holder,
    cardName:       data.name,
  }
}

export async function runTopUpForCard(card) {
  const cardId   = card.id.toString()
  const cardName = card.name

  logger.info(`Orchestrator: starting top-up for card ${cardId} — "${cardName}"`)

  await logActivity({
    cardId, agentName: 'Orchestrator', action: 'TOP_UP_CHECK',
    status: 'RUNNING', detail: `Orchestrator checking card "${cardName}" for top-up`,
  })

  try {
    let cardData
    try {
      cardData = await getRootDelegation(cardId)
    } catch (err) {
      await logActivity({
        cardId, agentName: 'Orchestrator', action: 'DELEGATION_FETCH',
        status: 'FAILED', detail: err.message,
      })
      throw err
    }

    const { rootDelegation, monthlyAmount, holder, issuerEmail } = cardData

    await logActivity({
      cardId, agentName: 'Orchestrator', action: 'DELEGATION_FETCH',
      status: 'SUCCESS', detail: `Root delegation found — ${monthlyAmount} USDC`,
    })

    // Carol pays the x402 price feed (0.001 USDC, settled onchain)
    await logActivity({
      cardId, agentName: 'Specialist', action: 'PRICE_FEED_CALL',
      status: 'RUNNING', detail: 'Calling x402 price feed — Carol paying 0.001 USDC',
    })

    const carolSmartAccount = await getSmartAccountFromEOA(carolEOA)
    const rateData = await fetchWithX402Safe(PRICE_FEED_URL, carolSmartAccount, null)

    if (rateData?.rate) {
      await logActivity({
        cardId, agentName: 'Specialist', action: 'PRICE_FEED_CALL',
        status: 'SUCCESS',
        detail: `Rate: ${rateData.rate.priceFormatted} | Confidence: ${rateData.rate.confidence}`,
        txHash: rateData.payment?.txHash || null,
      })
    } else {
      await logActivity({
        cardId, agentName: 'Specialist', action: 'PRICE_FEED_CALL',
        status: 'FAILED', detail: 'Price feed unavailable — proceeding with top-up',
      })
    }

    // Bob creates fresh redelegation to Carol; Carol executes topUp via Alice→Bob→Carol
    await logActivity({
      cardId, agentName: 'Orchestrator', action: 'REDELEGATE_TO_CAROL',
      status: 'RUNNING',
      detail: `Bob creating fresh redelegation to Carol — topUp(${cardId}), 1 use only`,
    })

    await logActivity({
      cardId, agentName: 'Specialist', action: 'TOP_UP_EXECUTE',
      status: 'RUNNING', detail: `Carol executing topUp(${cardId}) via Alice→Bob→Carol chain`,
    })

    const result = await redeemTopUpChain({ cardId, rootDelegation })

    await logActivity({
      cardId, agentName: 'Orchestrator', action: 'REDELEGATE_TO_CAROL',
      status: 'SUCCESS', detail: 'Redelegation created and redeemed successfully',
    })

    await logActivity({
      cardId, agentName: 'Specialist', action: 'TOP_UP_EXECUTE',
      status: 'SUCCESS',
      detail: `topUp(${cardId}) confirmed — ${monthlyAmount} USDC added`,
      txHash: result.txHash,
    })

    await logActivity({
      cardId, agentName: 'Orchestrator', action: 'TOP_UP_COMPLETE',
      status: 'SUCCESS',
      detail: `Top-up cycle complete for "${cardName}". A2A chain: Alice→Bob→Carol. Tx: ${result.txHash}`,
      txHash: result.txHash,
    })

    if (holder) {
      await supabase.from('notifications').insert({
        recipient_address: holder.toLowerCase(),
        type:    'TOPUP_RECEIVED',
        message: `✅ ${monthlyAmount} USDC added to your card "${cardName}"`,
        card_id: parseInt(cardId),
      })
    }

    // Fire-and-forget — report failure must never fail the top-up cycle
    generateMonthlyReport({ cardId, issuerEmail })
      .then((report) => {
        if (report) logger.info('Monthly report generated', { cardId, reportId: report.id })
      })
      .catch((err) => {
        logger.warn('Monthly report generation failed', { cardId, error: err.message })
      })

    return {
      success:       true,
      cardId,
      txHash:        result.txHash,
      etherscan:     result.etherscan,
      amount:        monthlyAmount,
      rateConfirmed: rateData?.rate?.priceFormatted || 'unavailable',
    }

  } catch (err) {
    logger.error(`Orchestrator: FAILED for card ${cardId}`, { error: err.message })

    await logActivity({
      cardId, agentName: 'Orchestrator', action: 'TOP_UP_FAILED',
      status: 'FAILED', detail: err.message,
    })

    return { success: false, cardId, error: err.message }
  }
}