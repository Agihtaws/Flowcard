import 'dotenv/config'
import { createPublicClient, http, formatEther } from 'viem'
import { sepolia } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { createClient } from '@supabase/supabase-js'

const OK   = '✅'
const ERR  = '❌'
const WARN = '⚠️ '

let allPassed = true

function check(label, value, hint = '') {
  if (value) {
    console.log(`  ${OK} ${label}`)
  } else {
    console.log(`  ${ERR} ${label}${hint ? ' — ' + hint : ''}`)
    allPassed = false
  }
}

function checkFormat(label, value, pattern, hint) {
  const ok = value && pattern.test(value)
  check(label, ok, hint)
  return ok
}

console.log('\n🔍 FlowCard Backend — Environment Check\n')

console.log('── Required Variables ──')
const REQUIRED = [
  'SEPOLIA_RPC_URL', 'BUNDLER_RPC_URL',
  'ALICE_PRIVATE_KEY', 'BOB_PRIVATE_KEY', 'CAROL_PRIVATE_KEY',
  'FLOWCARD_CONTRACT_ADDRESS', 'USDC_ADDRESS', 'AGENT_EOA_ADDRESS',
  'SUPABASE_URL', 'SUPABASE_SERVICE_KEY',
  'MISTRAL_API_KEY', 'EMAIL_USER', 'EMAIL_APP_PASSWORD', 'EMAIL_FROM',
]
for (const key of REQUIRED) {
  check(key, !!process.env[key], 'missing from .env')
}

console.log('\n── Format Checks ──')
const PK_REGEX = /^0x[0-9a-fA-F]{64}$/
checkFormat('ALICE_PRIVATE_KEY format', process.env.ALICE_PRIVATE_KEY, PK_REGEX, 'must be 0x + 64 hex chars')
checkFormat('BOB_PRIVATE_KEY format',   process.env.BOB_PRIVATE_KEY,   PK_REGEX, 'must be 0x + 64 hex chars')
checkFormat('CAROL_PRIVATE_KEY format', process.env.CAROL_PRIVATE_KEY, PK_REGEX, 'must be 0x + 64 hex chars')

const ADDR_REGEX = /^0x[0-9a-fA-F]{40}$/
checkFormat('FLOWCARD_CONTRACT_ADDRESS format', process.env.FLOWCARD_CONTRACT_ADDRESS, ADDR_REGEX, 'must be checksummed address')
checkFormat('USDC_ADDRESS format',              process.env.USDC_ADDRESS,              ADDR_REGEX, 'must be checksummed address')
checkFormat('AGENT_EOA_ADDRESS format',         process.env.AGENT_EOA_ADDRESS,         ADDR_REGEX, 'must be checksummed address')

const port = parseInt(process.env.PORT || '3001')
check('PORT is valid number', port > 0 && port < 65536, 'must be 1-65535')

console.log('\n── Derived Addresses ──')
try {
  const alice = privateKeyToAccount(process.env.ALICE_PRIVATE_KEY)
  const bob   = privateKeyToAccount(process.env.BOB_PRIVATE_KEY)
  const carol = privateKeyToAccount(process.env.CAROL_PRIVATE_KEY)
  console.log(`  ${OK} Alice  : ${alice.address}`)
  console.log(`  ${OK} Bob    : ${bob.address}`)
  console.log(`  ${OK} Carol  : ${carol.address}`)
} catch (err) {
  console.log(`  ${ERR} Failed to derive addresses: ${err.message}`)
  allPassed = false
}

console.log('\n── Network Connectivity ──')
await (async () => {
  try {
    const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) })
    const blockNumber = await client.getBlockNumber()
    console.log(`  ${OK} Sepolia RPC — block #${blockNumber}`)

    const agentBal = await client.getBalance({ address: process.env.AGENT_EOA_ADDRESS })
    const ethBal = parseFloat(formatEther(agentBal))
    if (ethBal < 0.005) {
      console.log(`  ${WARN} Agent EOA balance low: ${ethBal.toFixed(4)} ETH (need ≥ 0.005 for gas)`)
    } else {
      console.log(`  ${OK} Agent EOA balance: ${ethBal.toFixed(4)} ETH`)
    }
  } catch (err) {
    console.log(`  ${ERR} Sepolia RPC failed: ${err.message}`)
    allPassed = false
  }
})()

console.log('\n── Supabase ──')
await (async () => {
  try {
    const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
    const { error } = await sb.from('cards').select('id').limit(1)
    if (error && error.code !== 'PGRST116') throw error
    console.log(`  ${OK} Supabase connected`)
  } catch (err) {
    console.log(`  ${ERR} Supabase failed: ${err.message}`)
    console.log(`      → Make sure the 'cards' table exists (run Phase 2 schema SQL first)`)
    allPassed = false
  }
})()

console.log('\n' + '═'.repeat(45))
if (allPassed) {
  console.log('✅ All checks passed — ready to start')
} else {
  console.log('❌ Some checks failed — fix before starting')
  process.exit(1)
}
console.log('═'.repeat(45) + '\n')