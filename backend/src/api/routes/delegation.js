import { Router } from 'express'
import { z } from 'zod'
import { isAddress, formatUnits, parseUnits } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { asyncHandler } from '../middleware/errorHandler.js'
import { writeLimiter } from '../middleware/rateLimiters.js'
import {
  createRootDelegation,
  approveUsdcForTopUp,
  serializeDelegation,
} from '../../services/delegationService.js'
import { getSmartAccountFromEOA, getSmartAccountAddressFromEOA } from '../../services/smartAccountService.js'
import { publicClient, USDC_ADDRESS, FLOWCARD_ADDRESS, bobEOA } from '../../utils/config.js'
import { USDC_ABI } from '../../contracts/FlowCard.abi.js'
import logger from '../../utils/logger.js'

const router = Router()
const USDC_DECIMALS = 6

// ── Validation ──
const createDelegationSchema = z.object({
  issuerPrivateKey: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'issuerPrivateKey must be 0x + 64 hex chars'),
  holderAddress: z
    .string()
    .refine((v) => isAddress(v), 'holderAddress must be a valid Ethereum address'),
  cardName: z
    .string()
    .min(1, 'cardName is required')
    .max(64, 'cardName max 64 chars'),
  monthlyAmount: z
    .number()
    .positive('monthlyAmount must be positive')
    .max(1_000_000, 'monthlyAmount max 1,000,000 USDC'),
  issuerEmail: z
    .string()
    .email()
    .optional(),
})

router.post(
  '/create',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = createDelegationSchema.safeParse(req.body)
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

    const { issuerPrivateKey, holderAddress, cardName, monthlyAmount, issuerEmail } = parsed.data
    const issuerEOA = privateKeyToAccount(issuerPrivateKey)

    logger.info('Delegation create request', {
      issuer: issuerEOA.address,
      holder: holderAddress,
      cardName,
      monthlyAmount,
    })

    // ── Step 1: Smart accounts ──
    logger.info('[1/4] Setting up smart accounts')
    const [aliceSmartAccount, bobSmartAccount, holderSmartAddress] = await Promise.all([
      getSmartAccountFromEOA(issuerEOA),
      getSmartAccountFromEOA(bobEOA),                  // ← FIX: Bob, the orchestrator
      getSmartAccountAddressFromEOA(holderAddress),    // info only
    ])
    logger.info('Smart accounts ready', {
      alice:  aliceSmartAccount.address,
      bob:    bobSmartAccount.address,
      holder: holderSmartAddress,
    })

    // ── Step 2: Root delegation Alice → Bob ──
    logger.info('[2/4] Creating root delegation Alice → Bob')
    const { signedDelegation, delegationHash } = await createRootDelegation(
      aliceSmartAccount,
      bobSmartAccount,                                 // ← FIX: was the holder
      monthlyAmount.toString()
    )

    // ── Step 3: USDC approval ──
    logger.info('[3/4] Approving USDC for FlowCard contract')
    const approvalResult = await approveUsdcForTopUp(
      aliceSmartAccount,
      monthlyAmount.toString()
    )

    // ── Step 4: Verify allowance onchain ──
    logger.info('[4/4] Verifying onchain allowance')
    const allowance = await publicClient.readContract({
      address:      USDC_ADDRESS,
      abi:          USDC_ABI,
      functionName: 'allowance',
      args:         [aliceSmartAccount.address, FLOWCARD_ADDRESS],
    })

    const requiredAllowance = parseUnits((monthlyAmount * 12).toString(), USDC_DECIMALS)
    if (allowance < requiredAllowance) {
      throw new Error(
        `USDC allowance insufficient after approval. ` +
        `Have: ${formatUnits(allowance, USDC_DECIMALS)}, ` +
        `Need: ${formatUnits(requiredAllowance, USDC_DECIMALS)}`
      )
    }

    logger.info('Delegation flow complete', {
      delegationHash,
      allowance: formatUnits(allowance, USDC_DECIMALS) + ' USDC',
    })

    return res.json({
      success: true,
      message: 'Delegation created and USDC approved. Pass serializedDelegation to /api/cards/create.',
      delegation: {
        hash:              delegationHash,
        from:              aliceSmartAccount.address,    // issuer smart account
        to:                bobSmartAccount.address,      // orchestrator (Bob) smart account
        scope:             'FunctionCall: FlowCard.topUp(uint256) only',
        serialized:        serializeDelegation(signedDelegation),
        delegationManager: aliceSmartAccount.environment.DelegationManager,
      },
      usdcApproval: {
        skipped:   approvalResult.skipped,
        txHash:    approvalResult.txHash  || null,
        allowance: formatUnits(allowance, USDC_DECIMALS) + ' USDC',
        etherscan: approvalResult.etherscan || null,
      },
      accounts: {
        issuerEOA:            issuerEOA.address,
        issuerSmartAccount:   aliceSmartAccount.address,
        orchestratorAccount:  bobSmartAccount.address,
        holderSmartAccount:   holderSmartAddress,
        holderAddress,
      },
      cardDetails: {
        cardName,
        monthlyAmount,
        issuerEmail: issuerEmail || null,
      },
    })
  })
)

router.get(
  '/allowance/:address',
  asyncHandler(async (req, res) => {
    const { address } = req.params

    if (!isAddress(address)) {
      return res.status(400).json({
        success: false,
        error:   'INVALID_ADDRESS',
        message: 'Not a valid Ethereum address',
      })
    }

    const allowance = await publicClient.readContract({
      address:      USDC_ADDRESS,
      abi:          USDC_ABI,
      functionName: 'allowance',
      args:         [address, FLOWCARD_ADDRESS],
    })

    return res.json({
      success:      true,
      smartAccount: address,
      spender:      FLOWCARD_ADDRESS,
      allowance:    formatUnits(allowance, USDC_DECIMALS) + ' USDC',
      allowanceRaw: allowance.toString(),
      sufficient:   allowance > 0n,
    })
  })
)

export default router