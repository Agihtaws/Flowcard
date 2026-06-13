import {
  createOpenDelegation,
  ScopeType,
  CaveatType,
} from '@metamask/smart-accounts-kit'
import { encodeDelegations } from '@metamask/smart-accounts-kit/utils'
import { webcrypto as crypto } from 'crypto'
import logger from '../utils/logger.js'

export async function fetchWithX402(url, buyerSmartAccount) {
  const challenge = await fetch(url, { signal: AbortSignal.timeout(10_000) })

  if (challenge.status !== 402) {
    return await challenge.json()
  }

  const paymentRequiredHeader = challenge.headers.get('PAYMENT-REQUIRED')
  if (!paymentRequiredHeader) {
    throw new Error('Got 402 but no PAYMENT-REQUIRED header')
  }

  const paymentRequired = JSON.parse(Buffer.from(paymentRequiredHeader, 'base64').toString('utf-8'))
  const accepted = paymentRequired.accepts[0]

  logger.info('x402 payment required', {
    url,
    amount:  accepted.amount,
    asset:   accepted.asset,
    network: accepted.network,
  })

  const facilitators = accepted.extra?.facilitators || [accepted.payTo]
  const maxAmount    = BigInt(accepted.amount)

  // Random salt — ERC20TransferAmountEnforcer rejects reuse of same delegation hash
  const salt = BigInt('0x' + crypto.randomUUID().replace(/-/g, ''))

  const delegation = createOpenDelegation({
    from:        buyerSmartAccount.address,
    environment: buyerSmartAccount.environment,
    salt,
    scope: {
      type:         ScopeType.Erc20TransferAmount,
      tokenAddress: accepted.asset,
      maxAmount,
    },
    caveats: [{
      type:      CaveatType.Redeemer,
      redeemers: facilitators,
    }],
  })

  const signature        = await buyerSmartAccount.signDelegation({ delegation })
  const signedDelegation = { ...delegation, signature }

  const permissionContext = encodeDelegations([signedDelegation])
  const paymentPayload    = {
    x402Version: 2,
    accepted,
    payload: {
      delegationManager: buyerSmartAccount.environment.DelegationManager,
      permissionContext,
      delegator:         buyerSmartAccount.address,
    },
  }

  const encodedPayment = Buffer.from(JSON.stringify(paymentPayload)).toString('base64')

  const paidResponse = await fetch(url, {
    headers: { 'PAYMENT-SIGNATURE': encodedPayment },
    signal:  AbortSignal.timeout(60_000), // 60s — onchain settlement can take time
  })

  if (!paidResponse.ok) {
    const body = await paidResponse.text()
    throw new Error(`x402 paid request failed: ${paidResponse.status} — ${body}`)
  }

  logger.info('x402 payment successful', { url })
  return await paidResponse.json()
}

// Safe wrapper — never throws, returns null on failure
export async function fetchWithX402Safe(url, buyerSmartAccount, fallback = null) {
  try {
    return await fetchWithX402(url, buyerSmartAccount)
  } catch (err) {
    logger.error('x402 fetch failed — using fallback', { url, error: err.message })
    return fallback
  }
}