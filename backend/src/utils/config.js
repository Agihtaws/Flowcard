import { createPublicClient, http } from 'viem'
import { createBundlerClient } from 'viem/account-abstraction'
import { sepolia } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import 'dotenv/config'
import logger from './logger.js'

const REQUIRED = [
  'SEPOLIA_RPC_URL', 'BUNDLER_RPC_URL',
  'ALICE_PRIVATE_KEY', 'BOB_PRIVATE_KEY', 'CAROL_PRIVATE_KEY',
  'FLOWCARD_CONTRACT_ADDRESS', 'USDC_ADDRESS', 'AGENT_EOA_ADDRESS',
  'SUPABASE_URL', 'SUPABASE_SERVICE_KEY',
  'MISTRAL_API_KEY', 'EMAIL_USER', 'EMAIL_APP_PASSWORD', 'EMAIL_FROM',
]

const missing = REQUIRED.filter((key) => !process.env[key])
if (missing.length > 0) {
  // console.error here — logger may not be ready yet
  console.error('❌ Missing required environment variables:')
  missing.forEach((key) => console.error(`   - ${key}`))
  process.exit(1)
}

function validatePrivateKey(key, name) {
  const val = process.env[key]
  if (!val.startsWith('0x') || val.length !== 66) {
    throw new Error(`${name} must be a 32-byte hex string starting with 0x (66 chars total). Got length: ${val.length}`)
  }
  return val
}

export const alicePrivateKey = validatePrivateKey('ALICE_PRIVATE_KEY', 'ALICE_PRIVATE_KEY')
export const bobPrivateKey   = validatePrivateKey('BOB_PRIVATE_KEY',   'BOB_PRIVATE_KEY')
export const carolPrivateKey = validatePrivateKey('CAROL_PRIVATE_KEY', 'CAROL_PRIVATE_KEY')

export const aliceEOA = privateKeyToAccount(alicePrivateKey)
export const bobEOA   = privateKeyToAccount(bobPrivateKey)
export const carolEOA = privateKeyToAccount(carolPrivateKey)

export const publicClient = createPublicClient({
  chain: sepolia,
  transport: http(process.env.SEPOLIA_RPC_URL),
})

export const bundlerClient = createBundlerClient({
  client: publicClient,
  transport: http(process.env.BUNDLER_RPC_URL),
})

export const FLOWCARD_ADDRESS = process.env.FLOWCARD_CONTRACT_ADDRESS
export const USDC_ADDRESS     = process.env.USDC_ADDRESS
export const AGENT_EOA        = process.env.AGENT_EOA_ADDRESS

export const PORT                = parseInt(process.env.PORT || '3001')
export const PRICE_FEED_PORT     = parseInt(process.env.PRICE_FEED_PORT || '4401')
export const ADDRESS_SAFETY_PORT = parseInt(process.env.ADDRESS_SAFETY_PORT || '4402')

export const TOP_UP_INTERVAL = parseInt(process.env.TOP_UP_INTERVAL_SECONDS || '120')

export const EMAIL_CONFIG = {
  user:     process.env.EMAIL_USER,
  password: process.env.EMAIL_APP_PASSWORD,
  from:     process.env.EMAIL_FROM,
}

export const SUPABASE_URL         = process.env.SUPABASE_URL
export const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY
export const MISTRAL_API_KEY      = process.env.MISTRAL_API_KEY
export const IS_PRODUCTION        = process.env.NODE_ENV === 'production'

export function printConfig() {
  logger.info('═══════════════════════════════════════════════')
  logger.info('  FlowCard Backend — Config Loaded')
  logger.info('═══════════════════════════════════════════════')
  logger.info(`  Network        : Ethereum Sepolia`)
  logger.info(`  Environment    : ${process.env.NODE_ENV || 'development'}`)
  logger.info(`  API Port       : ${PORT}`)
  logger.info(`  Price Feed     : ${PRICE_FEED_PORT}`)
  logger.info(`  Address Safety : ${ADDRESS_SAFETY_PORT}`)
  logger.info(`  TopUp Interval : ${TOP_UP_INTERVAL}s (${TOP_UP_INTERVAL < 3600 ? 'DEMO' : 'PROD'})`)
  logger.info('───────────────────────────────────────────────')
  logger.info(`  Alice  (issuer)       : ${aliceEOA.address}`)
  logger.info(`  Bob    (orchestrator) : ${bobEOA.address}`)
  logger.info(`  Carol  (specialist)   : ${carolEOA.address}`)
  logger.info(`  Agent  (EOA)          : ${AGENT_EOA}`)
  logger.info('───────────────────────────────────────────────')
  logger.info(`  FlowCard Contract : ${FLOWCARD_ADDRESS}`)
  logger.info(`  USDC Contract     : ${USDC_ADDRESS}`)
  logger.info('───────────────────────────────────────────────')
  logger.info(`  Supabase    : ${SUPABASE_URL}`)
  logger.info(`  Mistral     : configured ✅`)
  logger.info(`  Email       : ${EMAIL_CONFIG.user}`)
  logger.info('═══════════════════════════════════════════════')
}