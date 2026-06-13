import { Router } from 'express'
import { asyncHandler } from '../middleware/errorHandler.js'
import { writeLimiter } from '../middleware/rateLimiters.js'
import { generateMonthlyReport, getCardReports } from '../../services/reportService.js'

const router = Router()

router.get(
  '/:cardId',
  asyncHandler(async (req, res) => {
    const cardId = parseInt(req.params.cardId)
    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_CARD_ID' })
    }
    const reports = await getCardReports(cardId)
    return res.json({ success: true, cardId, reports })
  })
)

router.post(
  '/:cardId/generate',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const cardId = parseInt(req.params.cardId)
    if (isNaN(cardId) || cardId <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_CARD_ID' })
    }
    const report = await generateMonthlyReport({
      cardId,
      issuerEmail: req.body?.issuerEmail || null,
    })
    return res.status(201).json({ success: true, report })
  })
)

export default router