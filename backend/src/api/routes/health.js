import { Router } from 'express'
import { formatEther, formatUnits } from 'viem'
import { publicClient, aliceEOA, bobEOA, carolEOA, FLOWCARD_ADDRESS, USDC_ADDRESS } from '../../utils/config.js'
import supabase from '../../utils/supabase.js'
import { FLOWCARD_ABI, USDC_ABI } from '../../contracts/FlowCard.abi.js'

const router = Router()

router.get('/', async (req, res) => {
  const checks = {}
  let allHealthy = true

  try {
    const block = await publicClient.getBlockNumber()
    checks.rpc = { status: 'ok', blockNumber: block.toString() }
  } catch (err) {
    checks.rpc = { status: 'error', message: err.message }
    allHealthy = false
  }

  try {
    const [totalCards, interval, isPaused] = await Promise.all([
      publicClient.readContract({ address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI, functionName: 'totalCards' }),
      publicClient.readContract({ address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI, functionName: 'topUpInterval' }),
      publicClient.readContract({ address: FLOWCARD_ADDRESS, abi: FLOWCARD_ABI, functionName: 'paused' }),
    ])
    checks.contract = {
      status:        'ok',
      address:       FLOWCARD_ADDRESS,
      totalCards:    totalCards.toString(),
      topUpInterval: interval.toString() + 's',
      paused:        isPaused,
    }
  } catch (err) {
    checks.contract = { status: 'error', message: err.message }
    allHealthy = false
  }

  try {
    const [aliceEth, bobEth, carolEth, aliceUsdc] = await Promise.all([
      publicClient.getBalance({ address: aliceEOA.address }),
      publicClient.getBalance({ address: bobEOA.address }),
      publicClient.getBalance({ address: carolEOA.address }),
      publicClient.readContract({ address: USDC_ADDRESS, abi: USDC_ABI, functionName: 'balanceOf', args: [aliceEOA.address] }),
    ])

    const minEth     = 0.005
    const aliceEthNum = parseFloat(formatEther(aliceEth))
    const bobEthNum   = parseFloat(formatEther(bobEth))
    const carolEthNum = parseFloat(formatEther(carolEth))

    checks.accounts = {
      status: 'ok',
      alice: { address: aliceEOA.address, eth: aliceEthNum.toFixed(4) + ' ETH', usdc: formatUnits(aliceUsdc, 6) + ' USDC', warning: aliceEthNum < minEth ? 'Low ETH balance' : null },
      bob:   { address: bobEOA.address,   eth: bobEthNum.toFixed(4)   + ' ETH', warning: bobEthNum   < minEth ? 'Low ETH balance' : null },
      carol: { address: carolEOA.address, eth: carolEthNum.toFixed(4) + ' ETH', warning: carolEthNum < minEth ? 'Low ETH balance' : null },
    }

    if ([aliceEthNum, bobEthNum, carolEthNum].some((b) => b < minEth)) {
      checks.accounts.status = 'warning'
    }
  } catch (err) {
    checks.accounts = { status: 'error', message: err.message }
    allHealthy = false
  }

  try {
    const { error } = await supabase.from('cards').select('id').limit(1)
    if (error && error.code !== 'PGRST116') throw error
    checks.database = { status: 'ok', provider: 'supabase' }
  } catch (err) {
    checks.database = { status: 'error', message: err.message }
    allHealthy = false
  }

  res.status(allHealthy ? 200 : 503).json({
    status:    allHealthy ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    network:   'sepolia',
    checks,
  })
})

export default router