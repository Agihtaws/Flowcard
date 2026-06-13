import { Router } from 'express'
import { z } from 'zod'
import { isAddress, formatUnits } from 'viem'
import { asyncHandler } from '../middleware/errorHandler.js'
import { writeLimiter } from '../middleware/rateLimiters.js'
import { getSmartAccountFromEOA } from '../../services/smartAccountService.js'
import { deserializeDelegation } from '../../services/delegationService.js'
import { fetchWithX402Safe } from '../../x402/x402Client.js'
import { publicClient, bobEOA, FLOWCARD_ADDRESS } from '../../utils/config.js'
import { FLOWCARD_ABI } from '../../contracts/FlowCard.abi.js'
import supabase from '../../utils/supabase.js'
import logger from '../../utils/logger.js'

const router = Router()
const SAFETY_PORT = process.env.ADDRESS_SAFETY_PORT || 4402
const USDC_DECIMALS = 6

const ALLOWED_RPC_METHODS = new Set([
  'eth_sendUserOperation',
  'eth_estimateUserOperationGas',
  'eth_getUserOperationByHash',
  'eth_getUserOperationReceipt',
  'eth_supportedEntryPoints',
  'eth_chainId',
  'pimlico_getUserOperationGasPrice',
])

router.post(
  '/bundler',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const { method } = req.body || {}
    if (!method || !ALLOWED_RPC_METHODS.has(method)) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32601, message: `Method not allowed through this proxy: ${method}` },
      })
    }

    const upstream = await fetch(process.env.BUNDLER_RPC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(60_000),
    })
    const json = await upstream.json()
    return res.status(200).json(json)
  })
)

let bobSmartAccountPromise = null
function getBobSmartAccount() {
  if (!bobSmartAccountPromise) bobSmartAccountPromise = getSmartAccountFromEOA(bobEOA)
  return bobSmartAccountPromise
}

const precheckSchema = z.object({
  toAddress: z.string().refine((v) => isAddress(v), 'toAddress must be a valid address'),
})

router.post(
  '/transactions/precheck',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = precheckSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({
        success: false, error: 'VALIDATION',
        message: parsed.error.issues[0]?.message || 'Invalid request',
      })
    }
    const { toAddress } = parsed.data

    let verdict = 'UNKNOWN'
    let reason = null
    let payment = null
    try {
      const bobSmart = await getBobSmartAccount()
      const result = await fetchWithX402Safe(
        `http://localhost:${SAFETY_PORT}/api/check/${toAddress}`,
        bobSmart,
        null
      )
      if (!result?.verdict) throw new Error('paid safety check unavailable')
      verdict = result.verdict
      reason  = result.reason || null
      payment = result.payment?.txHash ? { txHash: result.payment.txHash } : null
      logger.info('Precheck (paid x402)', { toAddress, verdict, paidTx: payment?.txHash })
    } catch (err) {
      try {
        const r = await fetch(
          `http://localhost:${SAFETY_PORT}/check/${toAddress}`,
          { signal: AbortSignal.timeout(8000) }
        )
        if (r.ok) {
          const j = await r.json()
          verdict = j.verdict || 'UNKNOWN'
          reason = j.reason || null
        }
      } catch { /* stays UNKNOWN */ }
      logger.warn('Precheck degraded to free endpoint', { toAddress, error: err.message })
    }

    return res.json({ success: true, verdict, reason, payment })
  })
)

const registerSchema = z.object({
  cardId:                z.union([z.number(), z.string()]),
  serializedDelegation:  z.string().min(10),
  delegationHash:        z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  issuerEOA:             z.string().refine((v) => isAddress(v)).optional(),
  holderEOA:             z.string().refine((v) => isAddress(v)).optional(),
  issuerEmail:           z.string().email().optional(),
})

const STATUS_ENUM = ['ACTIVE', 'PAUSED', 'REVOKED']

router.post(
  '/cards/register',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = registerSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({
        success: false, error: 'VALIDATION',
        message: parsed.error.issues[0]?.message || 'Invalid request',
      })
    }
    const { cardId, serializedDelegation, delegationHash, issuerEOA, holderEOA, issuerEmail } = parsed.data

    // 1. The chain is the source of truth — read the card
    let raw
    try {
      raw = await publicClient.readContract({
        address: FLOWCARD_ADDRESS,
        abi: FLOWCARD_ABI,
        functionName: 'getCard',
        args: [BigInt(cardId)],
      })
    } catch {
      return res.status(404).json({
        success: false, error: 'NOT_FOUND',
        message: `Card ${cardId} does not exist onchain`,
      })
    }

    // 2. Integrity: delegation must be issuer → Bob
    let delegation
    try {
      delegation = deserializeDelegation(serializedDelegation)
    } catch {
      return res.status(400).json({
        success: false, error: 'BAD_DELEGATION', message: 'Could not parse the delegation',
      })
    }
    const bobSmart = await getBobSmartAccount()
    const issuerOk = delegation.delegator?.toLowerCase() === raw.issuer.toLowerCase()
    const bobOk    = delegation.delegate?.toLowerCase()  === bobSmart.address.toLowerCase()
    if (!issuerOk || !bobOk) {
      logger.warn('Register rejected — delegation mismatch', {
        cardId, delegator: delegation.delegator, delegate: delegation.delegate,
      })
      return res.status(403).json({
        success: false, error: 'DELEGATION_MISMATCH',
        message: !issuerOk
          ? 'Delegation is not signed by the card issuer'
          : 'Delegation is not granted to the FlowCard agent',
      })
    }

    // 3. Store — agents pick the card up on the next cron tick
    const { error } = await supabase.from('cards').upsert({
      id:                    parseInt(cardId),
      issuer:                raw.issuer.toLowerCase(),
      holder:                raw.holder.toLowerCase(),
      issuer_eoa:            issuerEOA?.toLowerCase() || null,
      holder_eoa:            holderEOA?.toLowerCase() || null,
      name:                  raw.name,
      monthly_amount:        parseFloat(formatUnits(raw.monthlyAmount, USDC_DECIMALS)),
      current_balance:       parseFloat(formatUnits(raw.currentBalance, USDC_DECIMALS)),
      status:                STATUS_ENUM[Number(raw.status)] || 'ACTIVE',
      next_top_up_at:        raw.nextTopUpAt ? new Date(Number(raw.nextTopUpAt) * 1000).toISOString() : null,
      last_top_up_at:        raw.lastTopUpAt && Number(raw.lastTopUpAt) > 0
                               ? new Date(Number(raw.lastTopUpAt) * 1000).toISOString() : null,
      delegation_hash:       delegationHash,
      delegation_serialized: serializedDelegation,
      issuer_email:          issuerEmail || null,
      updated_at:            new Date().toISOString(),
    }, { onConflict: 'id' })

    if (error) {
      logger.error('Register upsert failed', { cardId, error: error.message })
      return res.status(500).json({ success: false, error: 'DB', message: 'Could not store the card' })
    }

    logger.info('Card registered (wallet-signed) ✅', { cardId, issuer: raw.issuer })
    return res.status(201).json({ success: true, cardId: parseInt(cardId) })
  })
)

// 4. AGENT INFO — GET /api/agents/info
router.get(
  '/agents/info',
  asyncHandler(async (_req, res) => {
    const bobSmart = await getBobSmartAccount()
    return res.json({ success: true, orchestrator: bobSmart.address })
  })
)

export default router