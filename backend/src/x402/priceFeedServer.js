import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { parseUnits } from 'viem'
import { getSmartAccountFromEOA } from '../services/smartAccountService.js'
import {
  build402Response,
  parsePaymentHeader,
  settlePayment,
  buildPaymentResponseHeader,
} from './x402Settlement.js'
import { bobEOA, USDC_ADDRESS, PRICE_FEED_PORT } from '../utils/config.js'
import logger from '../utils/logger.js'

const NETWORK_ID     = 'eip155:11155111'
const PRICE_USDC     = parseUnits('0.001', 6)
const BASE_ETH_PRICE = 3450.00

// Returned on payment failure 
let lastKnownRate = null

function generateRate() {
  const variation  = (Math.random() - 0.5) * 0.01        // ±0.5%
  const ethPrice   = parseFloat((BASE_ETH_PRICE * (1 + variation)).toFixed(2))
  const change24h  = parseFloat(((Math.random() - 0.4) * 4).toFixed(2))  // slight upward bias
  const confidence = parseFloat((0.94 + Math.random() * 0.05).toFixed(3))

  const rate = {
    asset:              'ETH/USDC',
    price:              ethPrice,
    priceFormatted:     `$${ethPrice.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    change24h,
    change24hFormatted: `${change24h >= 0 ? '+' : ''}${change24h}%`,
    trend:              change24h >= 0 ? '📈' : '📉',
    confidence,
    source:             'FlowCard Price Oracle',
    network:            'Ethereum Sepolia',
    timestamp:          new Date().toISOString(),
  }

  lastKnownRate = rate
  return rate
}

logger.info('Initializing Price Feed x402 server...')
const bobSmartAccount = await getSmartAccountFromEOA(bobEOA)
logger.info('Price Feed seller (Bob)', { address: bobSmartAccount.address })

const paymentRequirements = {
  scheme:            'exact',
  network:           NETWORK_ID,
  maxTimeoutSeconds: 300,
  asset:             USDC_ADDRESS,
  payTo:             bobSmartAccount.address,
  amount:            PRICE_USDC.toString(),
  extra: {
    assetTransferMethod: 'erc7710',
    facilitators:        [bobSmartAccount.address],
    delegationManager:   bobSmartAccount.environment.DelegationManager,
  },
}

const app = express()
app.use(cors({ exposedHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'], origin: '*' }))
app.use(express.json())

// x402 protected — costs 0.001 USDC per call
app.get('/api/rate', async (req, res) => {
  const paymentHeader = req.headers['payment-signature']

  if (!paymentHeader) {
    logger.info('Price feed: no payment header — returning 402')
    return build402Response(res, paymentRequirements)
  }

  try {
    const paymentPayload = parsePaymentHeader(paymentHeader)
    logger.info('Price feed: settling payment', { delegator: paymentPayload.payload?.delegator })

    const settlement = await settlePayment({
      paymentPayload,
      priceUsdc:          PRICE_USDC,
      sellerSmartAccount: bobSmartAccount,
      usdcAddress:        USDC_ADDRESS,
    })

    const rate = generateRate()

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
        rate,
      })

  } catch (err) {
    logger.error('Price feed: payment settlement failed', { error: err.message })

    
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
    service:  'FlowCard Price Feed',
    status:   'running',
    seller:   bobSmartAccount.address,
    price:    '0.001 USDC per call',
    network:  NETWORK_ID,
    protocol: 'x402 + ERC-7710',
    lastRate: lastKnownRate?.price || null,
  })
})

app.listen(PRICE_FEED_PORT, () => {
  logger.info(`Price Feed x402 server running on port ${PRICE_FEED_PORT}`)
  logger.info(`  GET /api/rate  — 0.001 USDC per call`)
  logger.info(`  GET /health    — status check`)
  logger.info(`  Seller: ${bobSmartAccount.address}`)
})