import { Router } from 'express'
import { z } from 'zod'
import { isAddress } from 'viem'
import { asyncHandler } from '../middleware/errorHandler.js'
import { writeLimiter } from '../middleware/rateLimiters.js'
import {
  spend,
  updateNote,
  getCardTransactions,
  getTransaction,
} from '../../services/transactionService.js'
import { getSmartAccountFromEOA } from '../../services/smartAccountService.js'
import { fetchWithX402Safe } from '../../x402/x402Client.js'
import { bobEOA } from '../../utils/config.js'
import logger from '../../utils/logger.js'

const router = Router()

const SAFETY_PORT = process.env.ADDRESS_SAFETY_PORT || 4402

let bobSmartAccountPromise = null
function getBobSmartAccount() {
  if (!bobSmartAccountPromise) {
    bobSmartAccountPromise = getSmartAccountFromEOA(bobEOA)
  }
  return bobSmartAccountPromise
}


async function checkAddressSafety(address) {
  
  try {
    const bob  = await getBobSmartAccount()
    const paid = await fetchWithX402Safe(
      `http://localhost:${SAFETY_PORT}/api/check/${address}`,
      bob,
      null
    )
    if (paid?.verdict) {
      return {
        verdict:   paid.verdict,
        reason:    paid.reason,
        riskScore: paid.riskScore,
        payment:   paid.payment || null,   // txHash + etherscan of the x402 settlement
      }
    }
  } catch (err) {
    logger.warn('Paid x402 safety check failed — falling back to free endpoint', {
      address, error: err.message,
    })
  }

  try {
    const response = await fetch(
      `http://localhost:${SAFETY_PORT}/check/${address}`,
      { signal: AbortSignal.timeout(3000) }
    )
    if (!response.ok) return { verdict: 'UNKNOWN', reason: 'Safety service unavailable', payment: null }
    const result = await response.json()
    return { ...result, payment: null }
  } catch {
    logger.warn('Address safety check unavailable — defaulting to UNKNOWN', { address })
    return { verdict: 'UNKNOWN', reason: 'Safety service unavailable', payment: null }
  }
}

// ── Validation schemas ──
const spendSchema = z.object({
  holderPrivateKey: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'holderPrivateKey must be 0x + 64 hex chars'),
  toAddress: z
    .string()
    .refine((v) => isAddress(v), 'toAddress must be a valid Ethereum address'),
  amount: z
    .number()
    .positive('amount must be positive')
    .max(1_000_000, 'amount max 1,000,000 USDC'),
  note: z
    .string()
    .max(256, 'note max 256 chars')
    .optional()
    .default(''),
  force: z.boolean().optional().default(false),
})

const updateNoteSchema = z.object({
  holderPrivateKey: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'holderPrivateKey must be 0x + 64 hex chars'),
  note: z
    .string()
    .max(256, 'note max 256 chars'),
})

router.post(
  '/spend',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = spendSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(422).json({
        success: false,
        error:   'VALIDATION_ERROR',
        message: 'Invalid request body',
        details: parsed.error.errors.map((e) => ({
          field:   e.path.join('.'),
          message: e.message,
        })),
      })
    }

    const { holderPrivateKey, toAddress, amount, note, force } = parsed.data

    logger.info('Spend request', { toAddress, amount, force })

    // ── x402 address safety check (paid) ──
    const safety = await checkAddressSafety(toAddress)
    logger.info('Address safety result', {
      toAddress,
      verdict: safety.verdict,
      paidTx:  safety.payment?.txHash || 'free-fallback',
    })

    if (safety.verdict === 'FLAGGED' && !force) {
      return res.status(403).json({
        success:        false,
        error:          'ADDRESS_FLAGGED',
        message:        'This address has been flagged as high risk',
        safetyVerdict:  safety.verdict,
        safetyReason:   safety.reason || 'Address flagged by safety service',
        safetyPayment:  safety.payment,
        resolution:     'Include "force": true in your request to proceed anyway',
      })
    }

    const result = await spend({ holderPrivateKey, toAddress, amount, note })

    return res.status(201).json({
      success:       true,
      message:       'Spend successful',
      txId:          result.txId,
      txHash:        result.txHash,
      etherscan:     result.etherscan,
      from:          result.from,
      to:            result.to,
      amount:        result.amount + ' USDC',
      note:          result.note,
      newBalance:    result.newBalance + ' USDC',
      safetyVerdict: safety.verdict,
      safetyPayment: safety.payment,   // frontend shows "x402 call made and settled onchain"
      transaction:   result.transaction,
    })
  })
)

router.get(
  '/:cardId',
  asyncHandler(async (req, res) => {
    const cardId = parseInt(req.params.cardId)
    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({
        success: false,
        error:   'INVALID_CARD_ID',
        message: 'cardId must be a positive integer',
      })
    }

    const page   = Math.max(1, parseInt(req.query.page  || '1'))
    const limit  = Math.min(50, Math.max(1, parseInt(req.query.limit || '20')))
    const txType = req.query.type || null

    const result = await getCardTransactions({ cardId, page, limit, txType })

    return res.json({
      success:      true,
      cardId,
      transactions: result.transactions,
      total:        result.pagination.total,
      page:         result.pagination.page,
      totalPages:   result.pagination.totalPages,
      hasMore:      result.pagination.hasMore,
      limit:        result.pagination.limit,
    })
  })
)

router.get(
  '/tx/:txId',
  asyncHandler(async (req, res) => {
    const txId = parseInt(req.params.txId)
    if (isNaN(txId) || txId <= 0) {
      return res.status(400).json({
        success: false,
        error:   'INVALID_TX_ID',
        message: 'txId must be a positive integer',
      })
    }

    const tx = await getTransaction(txId)
    if (!tx) {
      return res.status(404).json({
        success: false,
        error:   'NOT_FOUND',
        message: `Transaction ${txId} not found`,
      })
    }

    return res.json({ success: true, transaction: tx })
  })
)

router.patch(
  '/:txId/note',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const txId = parseInt(req.params.txId)
    if (isNaN(txId) || txId <= 0) {
      return res.status(400).json({
        success: false,
        error:   'INVALID_TX_ID',
        message: 'txId must be a positive integer',
      })
    }

    const parsed = updateNoteSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(422).json({
        success: false,
        error:   'VALIDATION_ERROR',
        message: 'Invalid request body',
        details: parsed.error.errors.map((e) => ({
          field:   e.path.join('.'),
          message: e.message,
        })),
      })
    }

    const result = await updateNote({
      holderPrivateKey: parsed.data.holderPrivateKey,
      txId,
      note: parsed.data.note,
    })

    return res.json({
      success:  true,
      message:  'Note updated successfully',
      ...result,
    })
  })
)

export default router