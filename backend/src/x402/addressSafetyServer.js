import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { parseUnits, isAddress } from 'viem'
import { getSmartAccountFromEOA } from '../services/smartAccountService.js'
import {
  build402Response,
  parsePaymentHeader,
  settlePayment,
  buildPaymentResponseHeader,
} from './x402Settlement.js'
import { carolEOA, USDC_ADDRESS, ADDRESS_SAFETY_PORT } from '../utils/config.js'
import logger from '../utils/logger.js'

const NETWORK_ID = 'eip155:11155111'
const PRICE_USDC = parseUnits('0.001', 6)

const SAFE_ADDRESSES = new Set([
  '0x000000000000000000000000000000000000dead',
  '0x0000000000000000000000000000000000000000',
])

const FLAGGED_ADDRESSES = new Set([
  '0x1234567890123456789012345678901234567890',
  '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
  '0xbadbadbadbadbadbadbadbadbadbadbadbadbad0',
  '0xffffffffffffffffffffffffffffffffffffffff',
])

const FLAGGED_REASONS = {
  '0x1234567890123456789012345678901234567890': 'Address associated with simulated phishing activity',
  '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef': 'Address flagged in demo fraud registry',
  '0xbadbadbadbadbadbadbadbadbadbadbadbadbad0': 'Simulated high-risk address',
  '0xffffffffffffffffffffffffffffffffffffffff': 'Invalid address pattern',
}

function checkAddress(address) {
  const lower = address.toLowerCase()

  if (SAFE_ADDRESSES.has(lower)) {
    return { verdict: 'SAFE', confidence: 0.99, reason: 'Address is in the verified safe list', riskScore: 0 }
  }

  if (FLAGGED_ADDRESSES.has(lower)) {
    return { verdict: 'FLAGGED', confidence: 0.97, reason: FLAGGED_REASONS[lower] || 'Address flagged as high risk', riskScore: 95 }
  }

  return { verdict: 'UNKNOWN', confidence: 0.75, reason: 'Address has no known risk signals — proceed with caution', riskScore: 20 }
}

logger.info('Initializing Address Safety x402 server...')
const carolSmartAccount = await getSmartAccountFromEOA(carolEOA)
logger.info('Address Safety seller (Carol)', { address: carolSmartAccount.address })

const paymentRequirements = {
  scheme:            'exact',
  network:           NETWORK_ID,
  maxTimeoutSeconds: 300,
  asset:             USDC_ADDRESS,
  payTo:             carolSmartAccount.address,
  amount:            PRICE_USDC.toString(),
  extra: {
    assetTransferMethod: 'erc7710',
    facilitators:        [carolSmartAccount.address],
    delegationManager:   carolSmartAccount.environment.DelegationManager,
  },
}

const app = express()
app.use(cors({ exposedHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'], origin: '*' }))
app.use(express.json())

// Free internal check — used by the main API spend flow, no payment required
app.get('/check/:address', (req, res) => {
  const { address } = req.params

  if (!isAddress(address)) {
    return res.status(400).json({ verdict: 'UNKNOWN', confidence: 0, reason: 'Invalid Ethereum address format', riskScore: 0 })
  }

  return res.json(checkAddress(address))
})

// x402 protected — costs 0.001 USDC per call
app.get('/api/check/:address', async (req, res) => {
  const { address } = req.params
  const paymentHeader = req.headers['payment-signature']

  if (!isAddress(address)) {
    return res.status(400).json({ success: false, error: 'INVALID_ADDRESS', message: 'Not a valid Ethereum address' })
  }

  if (!paymentHeader) {
    logger.info('Address safety: no payment header — returning 402', { address })
    return build402Response(res, paymentRequirements)
  }

  try {
    const paymentPayload = parsePaymentHeader(paymentHeader)
    logger.info('Address safety: settling payment', { address, delegator: paymentPayload.payload?.delegator })

    const settlement = await settlePayment({
      paymentPayload,
      priceUsdc:          PRICE_USDC,
      sellerSmartAccount: carolSmartAccount,
      usdcAddress:        USDC_ADDRESS,
    })

    const result = checkAddress(address)

    return res
      .status(200)
      .set('PAYMENT-RESPONSE', buildPaymentResponseHeader(settlement.txHash))
      .set('Access-Control-Expose-Headers', 'PAYMENT-REQUIRED, PAYMENT-RESPONSE')
      .json({
        success: true,
        payment: {
          protocol:  'x402 + ERC-7710',
          amount:    '0.001 USDC',
          txHash:    settlement.txHash,
          etherscan: settlement.etherscan,
          delegator: settlement.delegator,
          seller:    settlement.seller,
        },
        address,
        ...result,
      })

  } catch (err) {
    logger.error('Address safety: payment settlement failed', { error: err.message })

    
    return res.status(402).json({
      success: false,
      error:   'PAYMENT_FAILED',
      message: 'x402 payment settlement failed',
      details: err.message,
    })
  }
})

app.get('/health', (_req, res) => {
  res.json({
    service:      'FlowCard Address Safety',
    status:       'running',
    seller:       carolSmartAccount.address,
    price:        '0.001 USDC per call',
    network:      NETWORK_ID,
    protocol:     'x402 + ERC-7710',
    flaggedCount: FLAGGED_ADDRESSES.size,
    safeCount:    SAFE_ADDRESSES.size,
  })
})

app.listen(ADDRESS_SAFETY_PORT, () => {
  logger.info(`Address Safety x402 server running on port ${ADDRESS_SAFETY_PORT}`)
  logger.info(`  GET /check/:address      — free internal check`)
  logger.info(`  GET /api/check/:address  — 0.001 USDC per call`)
  logger.info(`  GET /health              — status check`)
  logger.info(`  Seller: ${carolSmartAccount.address}`)
})