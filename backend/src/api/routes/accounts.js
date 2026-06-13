import { Router } from 'express'
import { z } from 'zod'
import { isAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { getAccountStatus, deploySmartAccount } from '../../services/smartAccountService.js'
import { asyncHandler } from '../middleware/errorHandler.js'
import { writeLimiter } from '../middleware/rateLimiters.js'
import logger from '../../utils/logger.js'

const router = Router()

const deploySchema = z.object({
  privateKey: z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Private key must be 0x + 64 hex chars'),
})

router.get(
  '/status/:address',
  asyncHandler(async (req, res) => {
    const { address } = req.params

    if (!isAddress(address)) {
      return res.status(400).json({
        success: false,
        error:   'INVALID_ADDRESS',
        message: 'Provided address is not a valid Ethereum address',
      })
    }

    logger.info('Account status requested', { address })
    const status = await getAccountStatus(address)
    return res.json({ success: true, ...status })
  })
)

// Body: { privateKey: "0x..." }
router.post(
  '/deploy',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = deploySchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(422).json({
        success: false,
        error:   'VALIDATION_ERROR',
        message: 'Invalid request body',
        details: parsed.error.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
      })
    }

    const { privateKey } = parsed.data
    const eoaAccount = privateKeyToAccount(privateKey)

    logger.info('Deploy request', { eoa: eoaAccount.address })

    const result = await deploySmartAccount(eoaAccount)

    if (result.alreadyDeployed) {
      return res.json({
        success:             true,
        alreadyDeployed:     true,
        message:             'Smart account is already deployed',
        smartAccountAddress: result.address,
        etherscan:           result.etherscan,
      })
    }

    return res.json({
      success:             true,
      alreadyDeployed:     false,
      message:             'Smart account deployed successfully',
      smartAccountAddress: result.address,
      txHash:              result.txHash,
      userOpHash:          result.userOpHash,
      etherscan:           result.etherscan,
      nextSteps: [
        'Your smart account is now live on Sepolia',
        'Get Sepolia USDC from the Circle faucet to issue cards',
        'Approve the FlowCard contract to spend your USDC when creating a card',
      ],
    })
  })
)

router.get('/faucets', (req, res) => {
  res.json({
    success: true,
    network: 'Ethereum Sepolia (Chain ID: 11155111)',
    eth: {
      description:     'You need Sepolia ETH to pay gas for deploying your smart account',
      minimumRequired: '0.01 ETH',
      faucets: [
        { name: 'Alchemy Sepolia Faucet', url: 'https://sepoliafaucet.com',                                          note: 'Requires Alchemy account — gives 0.5 ETH/day' },
        { name: 'Infura Sepolia Faucet',  url: 'https://www.infura.io/faucet/sepolia',                               note: 'Requires Infura account — gives 0.5 ETH/day' },
        { name: 'Chainlink Faucet',       url: 'https://faucets.chain.link/sepolia',                                 note: 'No account required — gives 0.1 ETH' },
        { name: 'Google Cloud Faucet',    url: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',  note: 'Requires Google account — gives 0.05 ETH/day' },
      ],
    },
    usdc: {
      description:     'You need Sepolia USDC to fund cards',
      contractAddress: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
      faucets: [
        { name: 'Circle USDC Faucet', url: 'https://faucet.circle.com', note: 'Select Sepolia + USDC — gives up to 10 USDC' },
      ],
    },
  })
})

// Returns just the smart account address for a given EOA
router.get(
  '/smart-address/:eoaAddress',
  asyncHandler(async (req, res) => {
    const { eoaAddress } = req.params

    if (!isAddress(eoaAddress)) {
      return res.status(400).json({
        success: false,
        error:   'INVALID_ADDRESS',
        message: 'Provided address is not a valid Ethereum address',
      })
    }

    const status = await getAccountStatus(eoaAddress)

    return res.json({
      success:             true,
      eoaAddress,
      smartAccountAddress: status.smartAccount.address,
      deployed:            status.smartAccount.deployed,
    })
  })
)

export default router