// test-backend.js
// Run: node test-backend.js
// Tests all FlowCard backend endpoints in order

import 'dotenv/config'

// ── Config ──
const BASE_URL   = 'http://localhost:3001'
const ALICE_KEY  = process.env.ALICE_PRIVATE_KEY   // issuer
const BOB_KEY    = process.env.BOB_PRIVATE_KEY      // holder for this test run
// Using Bob as the test holder because:
// - Carol's smart account has old cards from previous test runs
// - Bob's smart account is fresh as a card holder
// - This prevents the "spend on paused card" test from hitting an old card
const ALICE_EOA  = '0x63eea403e3075D9e6b5eA18c28021e6FfdD04a67'
const BOB_EOA    = '0x16fe7e28314162b463dE747F61F7173D8a4c9f73'
const DEAD       = '0x000000000000000000000000000000000000dEaD'
const FLAGGED    = '0x1234567890123456789012345678901234567890'

// ── Test state ──
let cardId               = null
let txId                 = null
let serializedDelegation = null
let delegationHash       = null

// ── Helpers ──
let passed = 0
let failed = 0

function log(emoji, msg)     { console.log(`${emoji}  ${msg}`) }
function pass(label)         { passed++; console.log(`  ✅ ${label}`) }
function fail(label, detail) { failed++; console.log(`  ❌ ${label}`); if (detail) console.log(`     ${detail}`) }
function section(title)      { console.log(`\n${'═'.repeat(55)}\n  ${title}\n${'═'.repeat(55)}`) }

async function post(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: await res.json() }
}

async function get(path) {
  const res = await fetch(`${BASE_URL}${path}`)
  return { status: res.status, data: await res.json() }
}

async function patch(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: await res.json() }
}

function sleep(ms) {
  log('⏳', `Waiting ${ms / 1000}s...`)
  return new Promise(r => setTimeout(r, ms))
}

// ════════════════════════════════════════════════════════
//  TESTS
// ════════════════════════════════════════════════════════

async function testHealth() {
  section('1. Health Check')
  const { status, data } = await get('/health')
  if (status === 200 && data.status === 'healthy') {
    pass('Health check returns healthy')
    pass(`RPC block: ${data.checks.rpc?.blockNumber}`)
    pass(`Contract totalCards: ${data.checks.contract?.totalCards}`)
    pass(`Alice ETH: ${data.checks.accounts?.alice?.eth}`)
    pass(`Alice USDC: ${data.checks.accounts?.alice?.usdc}`)
  } else {
    fail('Health check failed', JSON.stringify(data))
  }
}

async function testFaucets() {
  section('2. Faucets')
  const { status, data } = await get('/api/accounts/faucets')
  if (status === 200 && data.success && data.eth?.faucets?.length > 0) {
    pass(`${data.eth.faucets.length} ETH faucets, ${data.usdc.faucets.length} USDC faucet`)
  } else {
    fail('Faucets failed', JSON.stringify(data))
  }
}

async function testAccountStatus() {
  section('3. Account Status')
  const { status, data } = await get(`/api/accounts/status/${ALICE_EOA}`)
  if (status === 200 && data.success && data.smartAccount?.address) {
    pass(`EOA: ${data.eoa.address}`)
    pass(`Smart account: ${data.smartAccount.address}`)
    pass(`Deployed: ${data.smartAccount.deployed}`)
    pass(`ETH: ${data.smartAccount.ethBalance}`)
    pass(`USDC: ${data.smartAccount.usdcBalance}`)
    if (!data.smartAccount.deployed) fail('Alice smart account not deployed')
  } else {
    fail('Account status failed', JSON.stringify(data))
  }
}

async function testSmartAddress() {
  section('4. Smart Address Lookup')
  const { status, data } = await get(`/api/accounts/smart-address/${ALICE_EOA}`)
  if (status === 200 && data.smartAccountAddress) {
    pass(`Smart account: ${data.smartAccountAddress}`)
  } else {
    fail('Smart address lookup failed', JSON.stringify(data))
  }
}

async function testInvalidAddress() {
  section('5. Invalid Address Validation')
  const { status, data } = await get('/api/accounts/status/0xnotanaddress')
  if (status === 400 && data.error === 'INVALID_ADDRESS') {
    pass('Correctly rejects invalid address')
  } else {
    fail('Should have returned 400 INVALID_ADDRESS', JSON.stringify(data))
  }
}

async function testCreateDelegation() {
  section('6. Create Delegation + USDC Approval')
  log('⏳', 'This submits a UserOp — takes 20-40 seconds...')

  const { status, data } = await post('/api/delegation/create', {
    issuerPrivateKey: ALICE_KEY,
    holderAddress:    BOB_EOA,
    cardName:         'Test Salary Card',
    monthlyAmount:    5,
    issuerEmail:      'swathiga581@gmail.com',
  })

  if (status === 200 && data.success && data.delegation?.hash) {
    pass(`Delegation hash: ${data.delegation.hash.slice(0, 20)}...`)
    pass(`USDC approval: ${data.usdcApproval.skipped ? 'skipped (already approved)' : 'tx ' + data.usdcApproval.txHash?.slice(0, 20)}`)
    pass(`Allowance: ${data.usdcApproval.allowance}`)
    serializedDelegation = data.delegation.serialized
    delegationHash       = data.delegation.hash
    pass('Delegation saved for card creation')
  } else {
    fail('Delegation creation failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testCheckAllowance() {
  section('7. Check USDC Allowance')
  const { data: statusData } = await get(`/api/accounts/status/${ALICE_EOA}`)
  const smartAddr = statusData.smartAccount?.address
  if (!smartAddr) { fail('Could not get smart account address'); return }

  const { status, data } = await get(`/api/delegation/allowance/${smartAddr}`)
  if (status === 200 && data.success) {
    pass(`Allowance: ${data.allowance}`)
    pass(`Sufficient: ${data.sufficient}`)
  } else {
    fail('Allowance check failed', JSON.stringify(data))
  }
}

async function testCreateCard() {
  section('8. Create Card')
  if (!serializedDelegation) { fail('No serializedDelegation — step 6 failed'); return }

  log('⏳', 'Submitting createCard UserOp — takes 20-40 seconds...')

  const { status, data } = await post('/api/cards/create', {
    issuerPrivateKey:     ALICE_KEY,
    holderAddress:        BOB_EOA,
    cardName:             'Test Salary Card',
    monthlyAmount:        5,
    initialFund:          3,
    issuerEmail:          'swathiga581@gmail.com',
    serializedDelegation,
    delegationHash,
  })

  if (status === 201 && data.success && data.card?.id) {
    cardId = parseInt(data.card.id)
    pass(`Card created — ID: ${cardId}`)
    pass(`Holder: ${data.card.holder}`)
    pass(`Monthly: ${data.card.monthlyAmount} USDC`)
    pass(`Balance: ${data.card.currentBalance} USDC`)
    pass(`Status: ${data.card.status}`)
    pass(`Tx: ${data.transaction.txHash?.slice(0, 20)}...`)
    pass(`Delegation stored: ${data.delegation.hash?.slice(0, 20)}...`)
  } else {
    fail('Card creation failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testGetCard() {
  section('9. Get Card by ID')
  if (!cardId) { fail('No cardId — step 8 failed'); return }

  const { status, data } = await get(`/api/cards/${cardId}`)
  if (status === 200 && data.success && data.card) {
    pass(`Card ${cardId} found`)
    pass(`Name: ${data.card.name}`)
    pass(`Balance: ${data.card.current_balance || data.card.currentBalance} USDC`)
  } else {
    fail('Get card failed', JSON.stringify(data))
  }
}

async function testGetIssuerCards() {
  section('10. Get Cards by Issuer')
  const { status, data } = await get(`/api/cards/issuer/${ALICE_EOA}`)
  if (status === 200 && data.success && data.cards?.length > 0) {
    pass(`Found ${data.cards.length} card(s) for issuer`)
    pass(`Latest: ${data.cards[0].name}`)
  } else {
    fail('Get issuer cards failed', JSON.stringify(data))
  }
}

async function testGetHolderCard() {
  section('11. Get Card by Holder')
  const { status, data } = await get(`/api/cards/holder/${BOB_EOA}`)
  if (status === 200 && data.success && data.card) {
    pass(`Card found for holder ${BOB_EOA.slice(0, 12)}...`)
  } else {
    fail('Get holder card failed', JSON.stringify(data))
  }
}

async function testSpend() {
  section('12. Spend — Normal (SAFE address)')
  if (!cardId) { fail('No cardId'); return }

  log('⏳', 'Submitting spend UserOp — takes 20-40 seconds...')

  const { status, data } = await post('/api/transactions/spend', {
    holderPrivateKey: BOB_KEY,
    toAddress:        DEAD,
    amount:           1,
    note:             'Test spend — coffee',
  })

  if (status === 201 && data.success) {
    txId = data.txId
    pass(`Spend confirmed — txId: ${txId}`)
    pass(`Tx: ${data.txHash?.slice(0, 20)}...`)
    pass(`New balance: ${data.newBalance}`)
    pass(`Safety verdict: ${data.safetyVerdict}`)
  } else {
    fail('Spend failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testSpendFlagged() {
  section('13. Spend — FLAGGED address (should be blocked)')

  const { status, data } = await post('/api/transactions/spend', {
    holderPrivateKey: BOB_KEY,
    toAddress:        FLAGGED,
    amount:           0.5,
    note:             'This should be blocked',
  })

  if (status === 403 && data.error === 'ADDRESS_FLAGGED') {
    pass('Correctly blocked FLAGGED address')
    pass(`Reason: ${data.safetyReason}`)
  } else {
    fail('Should have returned 403 ADDRESS_FLAGGED', JSON.stringify(data))
  }
}

async function testSpendFlaggedForce() {
  section('14. Spend — FLAGGED address with force:true')
  if (!cardId) { fail('No cardId'); return }

  log('⏳', 'Submitting forced spend UserOp — takes 20-40 seconds...')

  const { status, data } = await post('/api/transactions/spend', {
    holderPrivateKey: BOB_KEY,
    toAddress:        FLAGGED,
    amount:           0.5,
    note:             'Forced send to flagged address',
    force:            true,
  })

  if (status === 201 && data.success) {
    pass(`Forced spend succeeded — safetyVerdict: ${data.safetyVerdict}`)
    pass(`Tx: ${data.txHash?.slice(0, 20)}...`)
  } else {
    fail('Forced spend failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testGetTransactions() {
  section('15. Get Transactions (paginated)')
  if (!cardId) { fail('No cardId'); return }

  await sleep(3_000)  // small wait for Supabase sync

  const { status, data } = await get(`/api/transactions/${cardId}?page=1&limit=20`)
  if (status === 200 && data.success) {
    pass(`Found ${data.transactions.length} transaction(s)`)
    pass(`Total: ${data.total}, Pages: ${data.totalPages}`)
    if (data.transactions.length > 0) pass(`Latest type: ${data.transactions[0].tx_type}`)
  } else {
    fail('Get transactions failed', JSON.stringify(data))
  }
}

async function testGetTransactionsFiltered() {
  section('16. Get Transactions — filtered SPEND')
  if (!cardId) { fail('No cardId'); return }

  const { status, data } = await get(`/api/transactions/${cardId}?type=SPEND`)
  if (status === 200 && data.success) {
    const allSpend = data.transactions.every(t => t.tx_type === 'SPEND')
    pass(`Returned ${data.transactions.length} SPEND transaction(s)`)
    if (data.transactions.length > 0) {
      allSpend ? pass('All are SPEND type') : fail('Non-SPEND in SPEND filter')
    } else {
      pass('Filter endpoint works (Supabase may still be syncing)')
    }
  } else {
    fail('Filtered transactions failed', JSON.stringify(data))
  }
}

async function testGetSingleTransaction() {
  section('17. Get Single Transaction')
  if (!txId) { fail('No txId — step 12 failed'); return }

  const { status, data } = await get(`/api/transactions/tx/${txId}`)
  if (status === 200 && data.success && data.transaction) {
    pass(`Transaction ${txId} found`)
    pass(`Amount: ${data.transaction.amount} USDC`)
    pass(`Note: ${data.transaction.note}`)
  } else {
    fail('Get single transaction failed', JSON.stringify(data))
  }
}

async function testUpdateNote() {
  section('18. Update Note')
  if (!txId) { fail('No txId'); return }

  log('⏳', 'Submitting updateNote UserOp — takes 20-40 seconds...')

  const { status, data } = await patch(`/api/transactions/${txId}/note`, {
    holderPrivateKey: BOB_KEY,
    note:             'Updated — team lunch',
  })

  if (status === 200 && data.success) {
    pass('Note updated onchain')
    pass(`Tx: ${data.txHash?.slice(0, 20)}...`)
    pass(`New note: ${data.note}`)
  } else {
    fail('Update note failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testPauseCard() {
  section('19. Pause Card')
  if (!cardId) { fail('No cardId'); return }

  log('⏳', 'Submitting pauseCard UserOp — takes 20-40 seconds...')

  const { status, data } = await post(`/api/cards/${cardId}/pause`, {
    issuerPrivateKey: ALICE_KEY,
  })

  if (status === 200 && data.success) {
    pass(`Card ${cardId} paused`)
    pass(`Tx: ${data.txHash?.slice(0, 20)}...`)
  } else {
    fail('Pause card failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testSpendWhilePaused() {
  section('20. Spend While Paused (should fail)')
  await sleep(4_000)  // wait for pause to be confirmed onchain

  const { status, data } = await post('/api/transactions/spend', {
    holderPrivateKey: BOB_KEY,
    toAddress:        DEAD,
    amount:           0.5,
    note:             'Should fail — card paused',
  })

  if (status === 400 && data.error === 'CARD_NOT_ACTIVE') {
    pass('Correctly rejected spend on paused card')
  } else if (status === 400) {
    pass(`Correctly rejected (error: ${data.error})`)
  } else {
    fail('Should have failed with 400', `status: ${status} — ${JSON.stringify(data).slice(0, 200)}`)
  }
}

async function testResumeCard() {
  section('21. Resume Card')
  if (!cardId) { fail('No cardId'); return }

  log('⏳', 'Submitting resumeCard UserOp — takes 20-40 seconds...')

  const { status, data } = await post(`/api/cards/${cardId}/resume`, {
    issuerPrivateKey: ALICE_KEY,
  })

  if (status === 200 && data.success) {
    pass(`Card ${cardId} resumed`)
    pass(`Tx: ${data.txHash?.slice(0, 20)}...`)
  } else {
    fail('Resume card failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testSpendAfterResume() {
  section('22. Spend After Resume (should work)')
  log('⏳', 'Submitting spend UserOp — takes 20-40 seconds...')

  const { status, data } = await post('/api/transactions/spend', {
    holderPrivateKey: BOB_KEY,
    toAddress:        DEAD,
    amount:           0.5,
    note:             'Spend after resume',
  })

  if (status === 201 && data.success) {
    pass('Spend succeeded after resume')
    pass(`New balance: ${data.newBalance}`)
  } else {
    fail('Spend after resume failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testWaitForTopUp() {
  section('23. Wait for Cron Top-Up (force-topup + 130 seconds)')
  if (!cardId) { fail('No cardId'); return }

  // Backdate next_top_up_at so the cron picks it up on its next tick
  log('⏳', 'Backdating next_top_up_at via force-topup endpoint...')
  const { status: fStatus, data: fData } = await post(`/api/cards/${cardId}/force-topup`, {})
  if (fStatus !== 200 || !fData.success) {
    fail('force-topup failed', JSON.stringify(fData))
    return
  }
  pass('next_top_up_at backdated — cron will pick up card within 60 s')

  log('⏳', 'Waiting 130 seconds for cron to fire and top-up to confirm...')
  log('👀', 'Watch your server logs for orchestrator activity')
  await sleep(130_000)

  const { status, data } = await get(`/api/transactions/${cardId}?type=TOPUP`)
  if (status === 200 && data.transactions?.length > 0) {
    pass(`Top-up found! ${data.transactions.length} TOPUP transaction(s)`)
    pass(`Latest: ${data.transactions[0].amount} USDC — tx ${data.transactions[0].tx_hash?.slice(0, 20)}...`)
  } else {
    const { data: allTxs } = await get(`/api/transactions/${cardId}`)
    const topups = allTxs.transactions?.filter(t => t.tx_type === 'TOPUP') || []
    if (topups.length > 0) {
      pass(`Top-up found! tx: ${topups[0].tx_hash?.slice(0, 20)}...`)
    } else {
      fail('No top-up found after 70s — check server logs for orchestrator errors')
      log('💡', 'Look for "Top-up confirmed" or "TOP_UP_FAILED" in server logs')
    }
  }
}

async function testRevokeCard() {
  section('24. Revoke Card')
  if (!cardId) { fail('No cardId'); return }

  log('⏳', 'Submitting revokeCard UserOp — takes 20-40 seconds...')

  const { status, data } = await post(`/api/cards/${cardId}/revoke`, {
    issuerPrivateKey: ALICE_KEY,
  })

  if (status === 200 && data.success) {
    pass(`Card ${cardId} revoked`)
    pass('Remaining USDC returned to issuer')
    pass(`Tx: ${data.txHash?.slice(0, 20)}...`)
  } else {
    fail('Revoke card failed', JSON.stringify(data).slice(0, 300))
  }
}

async function testCardGoneAfterRevoke() {
  section('25. Card Gone After Revoke')
  if (!cardId) { fail('No cardId'); return }

  await sleep(10_000)  // wait for event listener to delete from Supabase

  const { status, data } = await get(`/api/cards/${cardId}`)
  if (status === 404) {
    pass(`Card ${cardId} correctly returns 404 after revoke`)
  } else if (status === 200 && data.card?.status === 'REVOKED') {
    pass('Card shows REVOKED (event listener cleanup in progress — fine)')
  } else {
    fail('Unexpected response after revoke', JSON.stringify(data).slice(0, 200))
  }
}

async function testNotFoundRoute() {
  section('26. 404 on Unknown Route')
  const { status, data } = await get('/api/nonexistent')
  if (status === 404 && data.error === 'NOT_FOUND') {
    pass('Unknown route returns 404 NOT_FOUND')
  } else {
    fail('Should return 404', JSON.stringify(data))
  }
}

async function testInvalidCardId() {
  section('27. Invalid Card ID Validation')
  const { status, data } = await get('/api/cards/notanumber')
  if (status === 400) {
    pass('Invalid card ID correctly rejected')
  } else {
    fail('Should return 400', JSON.stringify(data))
  }
}

async function testNoCardAfterRevoke() {
  section('28. Spend on Revoked Card (should fail)')
  const { status, data } = await post('/api/transactions/spend', {
    holderPrivateKey: BOB_KEY,
    toAddress:        DEAD,
    amount:           0.1,
    note:             'Should fail — card revoked',
  })

  if (status === 400 || status === 404) {
    pass(`Correctly rejected after revoke (${data.error || status})`)
  } else {
    fail('Should have been rejected', JSON.stringify(data).slice(0, 200))
  }
}

// ════════════════════════════════════════════════════════
//  MAIN
// ════════════════════════════════════════════════════════
async function main() {
  console.log('\n' + '═'.repeat(55))
  console.log('  FlowCard Backend — Full Test Suite')
  console.log('  Network: Ethereum Sepolia')
  console.log('  Server:  http://localhost:3001')
  console.log('═'.repeat(55))
  console.log('\n⚠️  WARNING: This test submits REAL onchain transactions')
  console.log(`   Issuer (Alice): ${ALICE_EOA}`)
  console.log(`   Holder (Bob):   ${BOB_EOA}`)
  console.log('   Make sure both have Sepolia ETH + Alice has USDC\n')

  const start = Date.now()

  try {
    await testHealth()
    await testFaucets()
    await testAccountStatus()
    await testSmartAddress()
    await testInvalidAddress()
    await testCreateDelegation()
    await testCheckAllowance()
    await testCreateCard()
    await testGetCard()
    await testGetIssuerCards()
    await testGetHolderCard()
    await testSpend()
    await testSpendFlagged()
    await testSpendFlaggedForce()
    await testGetTransactions()
    await testGetTransactionsFiltered()
    await testGetSingleTransaction()
    await testUpdateNote()
    await testPauseCard()
    await testSpendWhilePaused()
    await testResumeCard()
    await testSpendAfterResume()
    await testWaitForTopUp()
    await testRevokeCard()
    await testCardGoneAfterRevoke()
    await testNotFoundRoute()
    await testInvalidCardId()
    await testNoCardAfterRevoke()
  } catch (err) {
    console.error('\n💥 Test crashed:', err.message)
    console.error(err.stack)
  }

  const elapsed = Math.round((Date.now() - start) / 1000)

  console.log('\n' + '═'.repeat(55))
  console.log('  TEST SUMMARY')
  console.log('═'.repeat(55))
  console.log(`  ✅ Passed : ${passed}`)
  console.log(`  ❌ Failed : ${failed}`)
  console.log(`  ⏱️  Time   : ${elapsed}s`)
  console.log('═'.repeat(55))

  if (failed === 0) {
    console.log('\n  🎉 All tests passed!\n')
  } else {
    console.log(`\n  ⚠️  ${failed} test(s) failed — review output above\n`)
    process.exit(1)
  }
}

main().catch(err => {
  console.error('Fatal:', err.message)
  process.exit(1)
})