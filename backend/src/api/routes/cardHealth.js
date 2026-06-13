import { Router } from 'express'
import { formatUnits, formatEther, erc20Abi } from 'viem'
import { asyncHandler } from '../middleware/errorHandler.js'
import {
  publicClient, carolEOA, USDC_ADDRESS, FLOWCARD_ADDRESS,
} from '../../utils/config.js'
import { getSmartAccountFromEOA } from '../../services/smartAccountService.js'
import { FLOWCARD_ABI } from '../../contracts/FlowCard.abi.js'
import logger from '../../utils/logger.js'

const router = Router()
const USDC_DECIMALS = 6

// Carol (the specialist) executes every top-up and pays the gas
const carolSmartPromise = getSmartAccountFromEOA(carolEOA)

router.get(
  '/:id/health',
  asyncHandler(async (req, res) => {
    const cardId = req.params.id

    // 1. Read the card to find its issuer smart account + monthly amount
    let card
    try {
      card = await publicClient.readContract({
        address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI,
        functionName: 'getCard', args: [BigInt(cardId)],
      })
    } catch {
      return res.status(404).json({ success: false, error: 'NOT_FOUND' })
    }

    const issuerSA = card.issuer
    const monthly  = parseFloat(formatUnits(card.monthlyAmount, USDC_DECIMALS))
    const carolSmart = await carolSmartPromise

    // 2. Read the three gauges in parallel
    const [allowanceRaw, issuerUsdcRaw, carolEthRaw] = await Promise.all([
      publicClient.readContract({
        address: USDC_ADDRESS, abi: erc20Abi,
        functionName: 'allowance', args: [issuerSA, FLOWCARD_ADDRESS],
      }),
      publicClient.readContract({
        address: USDC_ADDRESS, abi: erc20Abi,
        functionName: 'balanceOf', args: [issuerSA],
      }),
      publicClient.getBalance({ address: carolSmart.address }),
    ])

    const allowance  = parseFloat(formatUnits(allowanceRaw, USDC_DECIMALS))
    const issuerUsdc = parseFloat(formatUnits(issuerUsdcRaw, USDC_DECIMALS))
    const carolEth   = parseFloat(formatEther(carolEthRaw))

    // 3. Turn gauges into human issues (only when action is actually needed)
    const issues = []
    const status = ['ACTIVE', 'PAUSED', 'REVOKED'][Number(card.status)] || 'ACTIVE'

    if (status === 'ACTIVE') {
      if (allowance < monthly) {
        issues.push({
          kind: 'ALLOWANCE',
          severity: 'error',
          title: 'Top-ups paused — approval used up',
          detail: 'The agents have used the full USDC approval you granted when issuing this card. Renew it to resume automatic top-ups.',
          action: 'extend-approval',           // the UI shows the ⛽ button
        })
      }
      if (issuerUsdc < monthly) {
        issues.push({
          kind: 'ISSUER_USDC',
          severity: 'error',
          title: 'Funding account low on USDC',
          detail: `This card's funding account holds ${issuerUsdc.toFixed(2)} USDC — less than one ${monthly} USDC top-up. Add USDC to keep it running.`,
          fundAddress: issuerSA,
          fundAsset: 'USDC',
        })
      } else if (issuerUsdc < monthly * 3) {
        issues.push({
          kind: 'ISSUER_USDC',
          severity: 'warn',
          title: 'Funding account running low',
          detail: `About ${Math.floor(issuerUsdc / monthly)} top-ups of USDC remain in the funding account.`,
          fundAddress: issuerSA,
          fundAsset: 'USDC',
        })
      }
    }

    // Carol's gas is a service-wide gauge (affects every card). Surface only
    // when genuinely low so it doesn't cry wolf.
    if (carolEth < 0.03) {
      issues.push({
        kind: 'AGENT_GAS',
        severity: carolEth < 0.01 ? 'error' : 'warn',
        title: 'Agent network low on gas',
        detail: 'The agent that executes top-ups is low on Sepolia ETH for gas. (Service-wide — affects all cards.)',
        fundAddress: carolSmart.address,
        fundAsset: 'ETH',
      })
    }

    const healthy = issues.filter((i) => i.severity === 'error').length === 0

    return res.json({
      success: true,
      healthy,
      status,
      issues,
      gauges: {
        allowance,
        issuerUsdc,
        carolEth,
        monthly,
        topUpsRemaining: Math.floor(Math.min(allowance, issuerUsdc) / (monthly || 1)),
      },
    })
  })
)

export default router