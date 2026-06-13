import { Router } from 'express'
import { z } from 'zod'
import { isAddress } from 'viem'
import { asyncHandler } from '../middleware/errorHandler.js'
import { writeLimiter } from '../middleware/rateLimiters.js'
import {
  createCard,
  getCard,
  getIssuerCards,
  getHolderCard,
  pauseCard,
  resumeCard,
  revokeCard,
} from '../../services/cardService.js'
import { sendCardCreatedEmail, sendCardRevokedEmail } from '../../services/emailService.js'
import logger from '../../utils/logger.js'

const router = Router()

const privateKeyField = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, 'privateKey must be 0x + 64 hex chars')

const createCardSchema = z.object({
  issuerPrivateKey: privateKeyField,
  holderAddress: z
    .string()
    .refine((v) => isAddress(v), 'holderAddress must be a valid Ethereum address'),
  cardName: z
    .string()
    .min(1, 'cardName required')
    .max(64, 'cardName max 64 chars'),
  monthlyAmount: z
    .number()
    .positive()
    .max(1_000_000, 'monthlyAmount max 1,000,000 USDC'),
  initialFund: z
    .number()
    .min(0, 'initialFund cannot be negative')
    .max(1_000_000),
  issuerEmail:          z.string().email().optional(),
  // Pass from a prior /api/delegation/create call to skip re-doing it
  serializedDelegation: z.string().optional(),
  delegationHash:       z.string().optional(),
})

const actionSchema = z.object({
  issuerPrivateKey: privateKeyField,
})

// Full atomic flow — delegation + USDC approval + contract
router.post(
  '/create',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = createCardSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(422).json({
        success: false,
        error:   'VALIDATION_ERROR',
        message: 'Invalid request body',
        details: parsed.error.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
      })
    }

    const {
      issuerPrivateKey, holderAddress, cardName,
      monthlyAmount, initialFund, issuerEmail,
      serializedDelegation, delegationHash,
    } = parsed.data

    logger.info('POST /api/cards/create', { holderAddress, cardName, monthlyAmount })

    const result = await createCard({
      issuerPrivateKey, holderAddress, cardName,
      monthlyAmount, initialFund, issuerEmail,
      serializedDelegation, delegationHash,
    })

    // Non-blocking — already logged inside emailService on failure
    if (issuerEmail) {
      sendCardCreatedEmail({ issuerEmail, cardName, holderAddress, monthlyAmount, cardId: result.card.id })
        .catch(() => {})
    }

    return res.status(201).json({
      success: true,
      message: 'Card created successfully',
      card:    result.card,
      transaction: {
        txHash:     result.txHash,
        userOpHash: result.userOpHash,
        etherscan:  result.etherscan,
      },
      delegation: { hash: result.delegationHash },
    })
  })
)

router.get(
  '/issuer/:address',
  asyncHandler(async (req, res) => {
    const { address } = req.params

    if (!isAddress(address)) {
      return res.status(400).json({ success: false, error: 'INVALID_ADDRESS', message: 'Not a valid Ethereum address' })
    }

    const cards = await getIssuerCards(address)
    return res.json({ success: true, count: cards.length, cards })
  })
)

router.get(
  '/holder/:address',
  asyncHandler(async (req, res) => {
    const { address } = req.params

    if (!isAddress(address)) {
      return res.status(400).json({ success: false, error: 'INVALID_ADDRESS', message: 'Not a valid Ethereum address' })
    }

    const card = await getHolderCard(address)

    // 200 + null keeps browser consoles clean during role detection
    if (!card) return res.status(200).json({ success: true, card: null })

    return res.json({ success: true, card })
  })
)

router.get(
  '/:cardId',
  asyncHandler(async (req, res) => {
    const cardId = parseInt(req.params.cardId)

    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_CARD_ID', message: 'cardId must be a positive integer' })
    }

    const card = await getCard(cardId)

    if (!card) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: `Card ${cardId} not found` })
    }

    return res.json({ success: true, card })
  })
)

router.post(
  '/:cardId/pause',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const cardId = parseInt(req.params.cardId)
    const parsed = actionSchema.safeParse(req.body)

    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_CARD_ID', message: 'cardId must be a positive integer' })
    }
    if (!parsed.success) {
      return res.status(422).json({
        success: false, error: 'VALIDATION_ERROR', message: 'issuerPrivateKey required',
        details: parsed.error.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
      })
    }

    logger.info('Pause card request', { cardId })
    const result = await pauseCard(cardId, parsed.data.issuerPrivateKey)
    return res.json({ success: true, message: `Card ${cardId} paused`, ...result })
  })
)

router.post(
  '/:cardId/resume',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const cardId = parseInt(req.params.cardId)
    const parsed = actionSchema.safeParse(req.body)

    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_CARD_ID', message: 'cardId must be a positive integer' })
    }
    if (!parsed.success) {
      return res.status(422).json({
        success: false, error: 'VALIDATION_ERROR', message: 'issuerPrivateKey required',
        details: parsed.error.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
      })
    }

    logger.info('Resume card request', { cardId })
    const result = await resumeCard(cardId, parsed.data.issuerPrivateKey)
    return res.json({ success: true, message: `Card ${cardId} resumed`, ...result })
  })
)

router.post(
  '/:cardId/revoke',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const cardId = parseInt(req.params.cardId)
    const parsed = actionSchema.safeParse(req.body)

    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_CARD_ID', message: 'cardId must be a positive integer' })
    }
    if (!parsed.success) {
      return res.status(422).json({
        success: false, error: 'VALIDATION_ERROR', message: 'issuerPrivateKey required',
        details: parsed.error.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
      })
    }

    logger.info('Revoke card request', { cardId })
    const result = await revokeCard(cardId, parsed.data.issuerPrivateKey)

    // holderEmail is a real email; holderAddress is a wallet address — skip if no @
    const revokeEmail = result.holderEmail || null
    if (revokeEmail && revokeEmail.includes('@')) {
      sendCardRevokedEmail({
        holderEmail:   revokeEmail,
        cardName:      result.cardName,
        issuerAddress: result.issuerAddress,
      }).catch(() => {})
    }

    return res.json({
      success: true,
      message: `Card ${cardId} revoked — remaining balance returned to issuer`,
      ...result,
    })
  })
)

// DEV/DEMO ONLY — backdates next_top_up_at so cron picks it up within ~60s
// Disabled when DISABLE_DEBUG_ENDPOINTS=true
router.post(
  '/:cardId/force-topup',
  asyncHandler(async (req, res) => {
    if (process.env.DISABLE_DEBUG_ENDPOINTS === 'true') {
      return res.status(404).json({ success: false, error: 'NOT_FOUND' })
    }

    const cardId = parseInt(req.params.cardId)
    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_CARD_ID', message: 'cardId must be a positive integer' })
    }

    const pastTime = new Date(Date.now() - 10_000).toISOString() // 10s ago
    const { error } = await (await import('../../utils/supabase.js')).default
      .from('cards')
      .update({ next_top_up_at: pastTime, updated_at: new Date().toISOString() })
      .eq('id', cardId)

    if (error) return res.status(500).json({ success: false, error: error.message })

    logger.info(`force-topup: next_top_up_at backdated for card ${cardId}`)
    return res.json({
      success:        true,
      message:        `Card ${cardId} next_top_up_at set to past — cron will pick it up within 60s`,
      next_top_up_at: pastTime,
    })
  })
)

export default router