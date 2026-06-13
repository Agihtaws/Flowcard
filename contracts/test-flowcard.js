/**
 * FlowCard Contract — Full Feature Test Script
 * Tests all functions, expected reverts, edge cases
 * Uses minimal ETH (only gas costs)
 *
 * Usage:
 *   npm install ethers dotenv
 *   node test-flowcard.js
 */

require("dotenv").config();
const { ethers } = require("ethers");

// ── Config ──────────────────────────────────────────────────────────────────
const RPC_URL        = process.env.SEPOLIA_RPC_URL;
const PRIVATE_KEY    = process.env.PRIVATE_KEY;       // issuer / deployer
const AGENT_KEY      = process.env.AGENT_PRIVATE_KEY; // agent wallet

const CONTRACT_ADDR  = "0x4b0989065f79128D4a537283AA05d8555F132F82";
const USDC_ADDR      = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";

// ── Custom error selector → name map (precomputed) ───────────────────────────
// ethers v6 on Sepolia returns "unknown custom error" in err.message even when
// the ABI has the error — the raw revert data is in err.data instead.
// We decode it directly from the 4-byte selector.
const ERROR_SELECTORS = {
  "0x73c5d345": "CardNotActive",
  "0x3f0beb47": "CardNotFound",
  "0xafcf79bb": "CardRevoked",
  "0xed4039ff": "HolderAlreadyHasCard",
  "0xcf479181": "InsufficientBalance",
  "0xe6c4247b": "InvalidAddress",
  "0x2c5211c6": "InvalidAmount",
  "0x52f49c95": "NotAgent",
  "0x2f5ea621": "NotHolder",
  "0xbc27f65d": "NotIssuer",
  "0x90bf1c95": "NotTxOwner",
  "0xf2c7e3ea": "TopUpNotDue",
  "0x346ff607": "ZeroInterval",
  "0x118cdaa7": "OwnableUnauthorizedAccount",
  "0xd93c0665": "EnforcedPause",
  "0x1425ea42": "ExpectedPause",
  "0x3ee5aeb5": "ReentrancyGuardReentrantCall",
};

/**
 * Extract the decoded error name from any ethers v6 revert.
 * Checks err.data (raw hex), err.error?.data, and err.message as fallbacks.
 */
function decodeErrorName(err) {
  // Walk through all places ethers v6 might stash the revert data
  const candidates = [
    err?.data,
    err?.error?.data,
    err?.info?.error?.data,
    // also try to grep the hex out of the message string
    (() => { const m = (err?.message || "").match(/(0x[0-9a-fA-F]{8,})/); return m?.[1]; })(),
  ];

  for (const raw of candidates) {
    if (typeof raw === "string" && raw.startsWith("0x") && raw.length >= 10) {
      const sel = raw.slice(0, 10).toLowerCase();
      if (ERROR_SELECTORS[sel]) return ERROR_SELECTORS[sel];
    }
  }
  return null;
}

// ── Minimal ABIs ─────────────────────────────────────────────────────────────
const FLOWCARD_ABI = [
  // Write
  "function createCard(address holder, string name, uint256 monthlyAmount, uint256 initialFund) returns (uint256)",
  "function fundCard(uint256 cardId, uint256 amount)",
  "function spend(address to, uint256 amount, string note) returns (uint256)",
  "function topUp(uint256 cardId) returns (uint256)",
  "function batchTopUp(uint256[] cardIds)",
  "function pauseCard(uint256 cardId)",
  "function resumeCard(uint256 cardId)",
  "function revokeCard(uint256 cardId)",
  "function updateNote(uint256 txId, string note)",
  "function setAgentAddress(address newAgent)",
  "function setTopUpInterval(uint256 newInterval)",
  "function pause()",
  "function unpause()",
  // Read
  "function getCard(uint256 cardId) view returns (tuple(uint256 id, address issuer, address holder, string name, uint256 monthlyAmount, uint256 currentBalance, uint256 totalSpentEver, uint256 spentThisInterval, uint256 lastTopUpAt, uint256 nextTopUpAt, uint8 status, uint256 createdAt))",
  "function getCardBalance(uint256 cardId) view returns (uint256 balance, uint256 monthlyAmount, uint256 spentThisInterval, uint256 percentUsed, uint256 nextTopUpAt)",
  "function getCardTransactions(uint256 cardId, uint256 offset, uint256 limit) view returns (tuple(uint256 id, uint256 cardId, address from, address to, uint256 amount, string note, uint8 txType, uint256 timestamp, bytes32 txHash)[])",
  "function getCardTransactionIds(uint256 cardId) view returns (uint256[])",
  "function getTransaction(uint256 txId) view returns (tuple(uint256 id, uint256 cardId, address from, address to, uint256 amount, string note, uint8 txType, uint256 timestamp, bytes32 txHash))",
  "function getHolderCardId(address holder) view returns (uint256)",
  "function getIssuerCards(address issuer) view returns (uint256[])",
  "function hasCard(address holder) view returns (bool)",
  "function isTopUpDue(uint256 cardId) view returns (bool)",
  "function totalCards() view returns (uint256)",
  "function totalTransactions() view returns (uint256)",
  "function agentAddress() view returns (address)",
  "function topUpInterval() view returns (uint256)",
  "function paused() view returns (bool)",
  "function owner() view returns (address)",
  // Events
  "event CardCreated(uint256 indexed cardId, address indexed issuer, address indexed holder, string name, uint256 monthlyAmount, uint256 nextTopUpAt)",
  "event CardFunded(uint256 indexed cardId, uint256 amount, uint256 newBalance)",
  "event Spent(uint256 indexed cardId, uint256 indexed txId, address indexed to, uint256 amount, string note, uint256 remainingBalance)",
  "event TopUpExecuted(uint256 indexed cardId, uint256 amount, uint256 newBalance, uint256 nextTopUpAt)",
  "event CardStatusChanged(uint256 indexed cardId, uint8 newStatus)",
  "event BalanceWarning(uint256 indexed cardId, address indexed holder, uint256 remainingBalance, uint256 monthlyAmount, uint256 percentUsed)",
];

const USDC_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  // Sepolia USDC has a faucet mint on Circle's testnet faucet but we work with existing balance
];

// ── Helpers ──────────────────────────────────────────────────────────────────
const USDC_DECIMALS = 6n;
const toUSDC = (n) => BigInt(n) * 10n ** USDC_DECIMALS;
const fromUSDC = (n) => (Number(n) / 1e6).toFixed(2);

let passed = 0;
let failed = 0;
let skipped = 0;

const log = {
  section: (title) => console.log(`\n${"═".repeat(60)}\n  ${title}\n${"═".repeat(60)}`),
  step:    (msg)   => console.log(`\n  ▶ ${msg}`),
  ok:      (msg)   => { console.log(`    ✅ ${msg}`); passed++; },
  fail:    (msg)   => { console.log(`    ❌ ${msg}`); failed++; },
  skip:    (msg)   => { console.log(`    ⚠️  SKIP: ${msg}`); skipped++; },
  info:    (msg)   => console.log(`    ℹ️  ${msg}`),
  warn:    (msg)   => console.log(`    ⚠️  ${msg}`),
};

async function expectRevert(fn, expectedErrorName, label) {
  try {
    await fn();
    log.fail(`${label} — expected revert but TX succeeded`);
  } catch (err) {
    const decoded = decodeErrorName(err);
    if (expectedErrorName) {
      if (decoded === expectedErrorName) {
        log.ok(`${label} — correctly reverted (${decoded})`);
      } else if (decoded) {
        log.fail(`${label} — wrong error: got ${decoded}, expected ${expectedErrorName}`);
      } else {
        const msg = err.message || "";
        if (msg.includes(expectedErrorName)) {
          log.ok(`${label} — correctly reverted (${expectedErrorName}) [from message]`);
        } else {
          const raw = err?.data || err?.error?.data || "";
          const sel = typeof raw === "string" ? raw.slice(0, 10) : "?";
          log.fail(`${label} — could not decode error (selector: ${sel}), expected ${expectedErrorName}`);
        }
      }
    } else {
      log.ok(`${label} — correctly reverted${decoded ? ` (${decoded})` : ""}`);
    }
  }
}

async function gasReport(tx, label) {
  const receipt = await tx.wait();
  log.info(`${label} — gas used: ${receipt.gasUsed.toLocaleString()}`);
  return receipt;
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("\n🚀  FlowCard Contract — Full Feature Test");
  console.log(`    Contract : ${CONTRACT_ADDR}`);
  console.log(`    USDC     : ${USDC_ADDR}`);
  console.log(`    Network  : Sepolia`);

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const block    = await provider.getBlock("latest");
  console.log(`    Block    : ${block.number}`);

  // Wallets
  const issuer    = new ethers.Wallet(PRIVATE_KEY, provider);
  const agent     = new ethers.Wallet(AGENT_KEY, provider);
  // Use a deterministic throwaway holder derived from issuer key (no ETH needed — holder only receives)
  const holderWallet = ethers.Wallet.createRandom().connect(provider);

  console.log(`\n    Issuer   : ${issuer.address}`);
  console.log(`    Agent    : ${agent.address}`);
  console.log(`    Holder   : ${holderWallet.address} (random, receive-only)`);

  // Balances
  const issuerEth = await provider.getBalance(issuer.address);
  const agentEth  = await provider.getBalance(agent.address);
  log.info(`Issuer ETH: ${ethers.formatEther(issuerEth)}`);
  log.info(`Agent ETH : ${ethers.formatEther(agentEth)}`);

  if (issuerEth < ethers.parseEther("0.05")) {
    log.warn("Issuer ETH is low (<0.05). Some TXs may fail.");
  }
  if (agentEth < ethers.parseEther("0.01")) {
    log.warn("Agent ETH is low (<0.01). topUp calls may fail.");
  }

  // Contracts
  const flowcard     = new ethers.Contract(CONTRACT_ADDR, FLOWCARD_ABI, issuer);
  const flowcardAgent= new ethers.Contract(CONTRACT_ADDR, FLOWCARD_ABI, agent);
  const flowcardHolder = new ethers.Contract(CONTRACT_ADDR, FLOWCARD_ABI, holderWallet);
  const usdc         = new ethers.Contract(USDC_ADDR, USDC_ABI, issuer);

  // ──────────────────────────────────────────────────────────────────────────
  log.section("1. READ — Contract State");
  // ──────────────────────────────────────────────────────────────────────────

  log.step("Reading basic contract state");
  try {
    const owner       = await flowcard.owner();
    const agentAddr   = await flowcard.agentAddress();
    const interval    = await flowcard.topUpInterval();
    const isPaused    = await flowcard.paused();
    const totalCards  = await flowcard.totalCards();
    const totalTxns   = await flowcard.totalTransactions();

    log.info(`Owner         : ${owner}`);
    log.info(`Agent         : ${agentAddr}`);
    log.info(`topUpInterval : ${interval}s`);
    log.info(`Paused        : ${isPaused}`);
    log.info(`Total Cards   : ${totalCards}`);
    log.info(`Total Txns    : ${totalTxns}`);

    const ownerMatch = owner.toLowerCase() === issuer.address.toLowerCase();
    ownerMatch
      ? log.ok("owner() matches deployer")
      : log.fail(`owner() mismatch — got ${owner}`);

    const agentMatch = agentAddr.toLowerCase() === agent.address.toLowerCase();
    agentMatch
      ? log.ok("agentAddress() correct")
      : log.warn(`agentAddress is ${agentAddr}, not ${agent.address} — topUp tests may fail`);

    interval > 0n
      ? log.ok(`topUpInterval > 0 (${interval}s)`)
      : log.fail("topUpInterval is 0");

    !isPaused
      ? log.ok("Contract is not paused")
      : log.warn("Contract is paused — most write tests will fail");
  } catch (err) {
    log.fail(`Read state failed: ${err.message}`);
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("2. USDC — Balance & Approval Check");
  // ──────────────────────────────────────────────────────────────────────────

  log.step("Checking issuer USDC balance");
  let issuerUSDC = 0n;
  try {
    issuerUSDC = await usdc.balanceOf(issuer.address);
    log.info(`Issuer USDC balance: ${fromUSDC(issuerUSDC)} USDC`);
    issuerUSDC >= toUSDC(1)
      ? log.ok("Issuer has enough USDC for tests")
      : log.fail(`Issuer USDC too low: ${fromUSDC(issuerUSDC)} USDC — fund from Circle faucet`);
  } catch (err) {
    log.fail(`balanceOf failed: ${err.message}`);
  }

  log.step("Approving FlowCard to spend issuer USDC (large approval)");
  try {
    const currentAllowance = await usdc.allowance(issuer.address, CONTRACT_ADDR);
    log.info(`Current allowance: ${fromUSDC(currentAllowance)} USDC`);

    if (currentAllowance < toUSDC(100)) {
      const tx = await usdc.approve(CONTRACT_ADDR, toUSDC(10000));
      await gasReport(tx, "USDC approve");
      const newAllowance = await usdc.allowance(issuer.address, CONTRACT_ADDR);
      log.ok(`Approved — new allowance: ${fromUSDC(newAllowance)} USDC`);
    } else {
      log.ok(`Sufficient allowance already: ${fromUSDC(currentAllowance)} USDC`);
    }
  } catch (err) {
    log.fail(`USDC approve failed: ${err.message}`);
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("3. createCard — Happy Path");
  // ──────────────────────────────────────────────────────────────────────────

  let cardId = 0n;
  const MONTHLY = toUSDC(10);   // 10 USDC/month
  const INITIAL = toUSDC(5);    // 5 USDC initial fund

  log.step("Creating card for holder with 10 USDC/month, 5 USDC initial fund");
  if (issuerUSDC >= INITIAL) {
    try {
      const totalBefore = await flowcard.totalCards();
      const tx = await flowcard.createCard(
        holderWallet.address,
        "Test Salary Card",
        MONTHLY,
        INITIAL
      );
      const receipt = await gasReport(tx, "createCard");

      // Parse CardCreated event
      const cardCreatedTopic = flowcard.interface.getEvent("CardCreated").topicHash;
      const cardCreatedLog = receipt.logs.find(l => l.topics[0] === cardCreatedTopic);
      if (cardCreatedLog) {
        const parsed = flowcard.interface.parseLog(cardCreatedLog);
        cardId = parsed.args.cardId;
        log.ok(`CardCreated event — cardId: ${cardId}`);
      }

      const totalAfter = await flowcard.totalCards();
      totalAfter === totalBefore + 1n
        ? log.ok(`totalCards incremented: ${totalAfter}`)
        : log.fail(`totalCards not incremented correctly`);

      log.ok("createCard succeeded");
    } catch (err) {
      log.fail(`createCard failed: ${err.message}`);
    }
  } else {
    log.skip("createCard — insufficient USDC");
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("4. READ — Card State After Creation");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n) {
    log.step(`getCard(${cardId})`);
    try {
      const card = await flowcard.getCard(cardId);
      log.info(`  name          : ${card.name}`);
      log.info(`  issuer        : ${card.issuer}`);
      log.info(`  holder        : ${card.holder}`);
      log.info(`  monthlyAmount : ${fromUSDC(card.monthlyAmount)} USDC`);
      log.info(`  currentBalance: ${fromUSDC(card.currentBalance)} USDC`);
      log.info(`  status        : ${["ACTIVE","PAUSED","REVOKED"][card.status]}`);
      log.info(`  nextTopUpAt   : ${new Date(Number(card.nextTopUpAt) * 1000).toISOString()}`);

      card.issuer.toLowerCase() === issuer.address.toLowerCase()
        ? log.ok("issuer matches")
        : log.fail("issuer mismatch");

      card.holder.toLowerCase() === holderWallet.address.toLowerCase()
        ? log.ok("holder matches")
        : log.fail("holder mismatch");

      card.monthlyAmount === MONTHLY
        ? log.ok("monthlyAmount correct")
        : log.fail(`monthlyAmount wrong: ${card.monthlyAmount}`);

      card.currentBalance === INITIAL
        ? log.ok(`currentBalance = ${fromUSDC(INITIAL)} USDC (initial fund applied)`)
        : log.fail(`currentBalance wrong: ${fromUSDC(card.currentBalance)}`);

      card.status === 0n
        ? log.ok("status = ACTIVE")
        : log.fail(`status wrong: ${card.status}`);
    } catch (err) {
      log.fail(`getCard failed: ${err.message}`);
    }

    log.step("getCardBalance");
    try {
      const [bal, monthly, spent, pct, nextTopUp] = await flowcard.getCardBalance(cardId);
      log.info(`  balance         : ${fromUSDC(bal)}`);
      log.info(`  monthlyAmount   : ${fromUSDC(monthly)}`);
      log.info(`  spentThisInterval: ${fromUSDC(spent)}`);
      log.info(`  percentUsed     : ${pct} bps`);
      log.info(`  nextTopUpAt     : ${new Date(Number(nextTopUp) * 1000).toISOString()}`);
      log.ok("getCardBalance returned data");
    } catch (err) {
      log.fail(`getCardBalance failed: ${err.message}`);
    }

    log.step("hasCard / getHolderCardId / getIssuerCards");
    try {
      const has = await flowcard.hasCard(holderWallet.address);
      has ? log.ok("hasCard(holder) = true") : log.fail("hasCard returned false");

      const hcid = await flowcard.getHolderCardId(holderWallet.address);
      hcid === cardId
        ? log.ok(`getHolderCardId = ${hcid}`)
        : log.fail(`getHolderCardId mismatch: ${hcid}`);

      const issuerCards = await flowcard.getIssuerCards(issuer.address);
      issuerCards.includes(cardId)
        ? log.ok(`getIssuerCards includes cardId ${cardId}`)
        : log.fail("getIssuerCards missing new card");
    } catch (err) {
      log.fail(`Mapping reads failed: ${err.message}`);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("5. fundCard — Add More Balance");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n && issuerUSDC >= INITIAL + toUSDC(5)) {
    log.step("fundCard — add 5 more USDC");
    try {
      const cardBefore = await flowcard.getCard(cardId);
      const tx = await flowcard.fundCard(cardId, toUSDC(5));
      await gasReport(tx, "fundCard");
      const cardAfter = await flowcard.getCard(cardId);
      const expectedBal = cardBefore.currentBalance + toUSDC(5);
      cardAfter.currentBalance === expectedBal
        ? log.ok(`Balance increased to ${fromUSDC(cardAfter.currentBalance)} USDC`)
        : log.fail(`Balance mismatch after fundCard`);
    } catch (err) {
      log.fail(`fundCard failed: ${err.message}`);
    }
  } else {
    log.skip("fundCard — insufficient USDC");
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("6. spend — Cardholder Spends USDC");
  // ──────────────────────────────────────────────────────────────────────────

  // Fund holder with tiny ETH for gas to call spend()
  // Actually — holder doesn't need ETH because we call spend() from holderWallet
  // We need to send just a tiny bit for gas
  let holderHasGas = false;

  log.step("Sending 0.005 ETH to holder for gas");
  try {
    const tx = await issuer.sendTransaction({
      to: holderWallet.address,
      value: ethers.parseEther("0.005"),
    });
    await tx.wait();
    holderHasGas = true;
    log.ok("Holder funded with 0.005 ETH for gas");
  } catch (err) {
    log.fail(`Could not fund holder with gas: ${err.message}`);
  }

  if (cardId > 0n && holderHasGas) {
    log.step("spend() — holder sends 2 USDC to issuer with note");
    try {
      const cardBefore = await flowcard.getCard(cardId);
      const totalTxBefore = await flowcard.totalTransactions();

      const tx = await flowcardHolder.spend(
        issuer.address,
        toUSDC(2),
        "Test spend — coffee"
      );
      const receipt = await gasReport(tx, "spend");

      const cardAfter = await flowcard.getCard(cardId);
      const expectedBal = cardBefore.currentBalance - toUSDC(2);
      cardAfter.currentBalance === expectedBal
        ? log.ok(`Balance decreased correctly: ${fromUSDC(cardAfter.currentBalance)} USDC`)
        : log.fail(`Balance mismatch after spend`);

      cardAfter.totalSpentEver === toUSDC(2)
        ? log.ok("totalSpentEver updated")
        : log.fail("totalSpentEver not updated");

      const totalTxAfter = await flowcard.totalTransactions();
      totalTxAfter === totalTxBefore + 1n
        ? log.ok("totalTransactions incremented")
        : log.fail("totalTransactions not incremented");

      // Check Spent event
      const spentTopic = flowcard.interface.getEvent("Spent").topicHash;
      const spentLog   = receipt.logs.find(l => l.topics[0] === spentTopic);
      spentLog
        ? log.ok("Spent event emitted")
        : log.fail("Spent event missing");

      // Check BalanceWarning — 2/10 = 20%, below 80% threshold so no warning
      const warnTopic = flowcard.interface.getEvent("BalanceWarning").topicHash;
      const warnLog   = receipt.logs.find(l => l.topics[0] === warnTopic);
      !warnLog
        ? log.ok("No BalanceWarning at 20% usage (correct)")
        : log.info("BalanceWarning emitted (unexpected at 20%)");
    } catch (err) {
      log.fail(`spend() failed: ${err.message}`);
    }

    log.step("spend() — triggering 80% balance warning (spend 6 more USDC, total 8/10)");
    try {
      const card = await flowcard.getCard(cardId);
      const spendableToHit80 = toUSDC(6);
      if (card.currentBalance >= spendableToHit80) {
        const tx = await flowcardHolder.spend(
          issuer.address,
          spendableToHit80,
          "Big spend to trigger warning"
        );
        const receipt = await gasReport(tx, "spend (80% trigger)");

        const warnTopic = flowcard.interface.getEvent("BalanceWarning").topicHash;
        const warnLog   = receipt.logs.find(l => l.topics[0] === warnTopic);
        warnLog
          ? log.ok("BalanceWarning event emitted at 80%+ usage")
          : log.warn("BalanceWarning not emitted — check spentThisInterval vs monthlyAmount");
      } else {
        log.skip("Not enough balance to test 80% warning");
      }
    } catch (err) {
      log.fail(`spend (80% trigger) failed: ${err.message}`);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("7. Transaction Reads");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n) {
    log.step("getCardTransactionIds");
    let txIds = [];
    try {
      txIds = await flowcard.getCardTransactionIds(cardId);
      log.ok(`getCardTransactionIds returned ${txIds.length} tx(s)`);
    } catch (err) {
      log.fail(`getCardTransactionIds failed: ${err.message}`);
    }

    log.step("getTransaction on first tx");
    if (txIds.length > 0) {
      try {
        const tx = await flowcard.getTransaction(txIds[0]);
        log.info(`  txId    : ${tx.id}`);
        log.info(`  cardId  : ${tx.cardId}`);
        log.info(`  from    : ${tx.from}`);
        log.info(`  to      : ${tx.to}`);
        log.info(`  amount  : ${fromUSDC(tx.amount)} USDC`);
        log.info(`  note    : "${tx.note}"`);
        log.info(`  txType  : ${["TOPUP","SPEND"][tx.txType]}`);
        tx.cardId === cardId
          ? log.ok("getTransaction returned correct cardId")
          : log.fail("getTransaction cardId mismatch");
      } catch (err) {
        log.fail(`getTransaction failed: ${err.message}`);
      }
    }

    log.step("getCardTransactions paginated (offset=0, limit=10)");
    try {
      const txns = await flowcard.getCardTransactions(cardId, 0, 10);
      log.ok(`getCardTransactions returned ${txns.length} tx(s) (newest first)`);
    } catch (err) {
      log.fail(`getCardTransactions failed: ${err.message}`);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("8. updateNote");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n && holderHasGas) {
    log.step("updateNote — holder updates note on their tx");
    try {
      const txIds = await flowcard.getCardTransactionIds(cardId);
      // Find a SPEND tx
      let spendTxId = null;
      for (const id of txIds) {
        const tx = await flowcard.getTransaction(id);
        if (tx.txType === 1n) { spendTxId = id; break; }
      }

      if (spendTxId !== null) {
        const tx = await flowcardHolder.updateNote(spendTxId, "Updated: Team lunch");
        await gasReport(tx, "updateNote");
        const updated = await flowcard.getTransaction(spendTxId);
        updated.note === "Updated: Team lunch"
          ? log.ok("Note updated correctly")
          : log.fail(`Note not updated: "${updated.note}"`);
      } else {
        log.skip("No SPEND tx found to update note");
      }
    } catch (err) {
      log.fail(`updateNote failed: ${err.message}`);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("9. topUp — A2A Agent");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n) {
    log.step("isTopUpDue check");
    try {
      const isDue = await flowcard.isTopUpDue(cardId);
      log.info(`isTopUpDue: ${isDue}`);

      if (!isDue) {
        const card   = await flowcard.getCard(cardId);
        const now    = BigInt(Math.floor(Date.now() / 1000));
        const wait   = card.nextTopUpAt - now;
        const waitMs = Number(wait) * 1000 + 3000;
        log.info(`Top-up due in ${wait}s — waiting ${Number(wait) + 3}s...`);
        await new Promise(r => setTimeout(r, waitMs));
        // Re-check after wait
        const isDueNow = await flowcard.isTopUpDue(cardId);
        if (!isDueNow) {
          log.skip("topUp — still not due after wait (block time lag)");
        }
      }
      if (await flowcard.isTopUpDue(cardId)) {
        log.step("topUp() — agent executes top-up");
        try {
          const cardBefore = await flowcard.getCard(cardId);
          const tx = await flowcardAgent.topUp(cardId);
          const receipt = await gasReport(tx, "topUp");

          const cardAfter = await flowcard.getCard(cardId);
          const expectedBal = cardBefore.currentBalance + MONTHLY;
          cardAfter.currentBalance === expectedBal
            ? log.ok(`Balance increased by monthlyAmount: ${fromUSDC(cardAfter.currentBalance)} USDC`)
            : log.fail(`Balance mismatch after topUp`);

          cardAfter.spentThisInterval === 0n
            ? log.ok("spentThisInterval reset to 0")
            : log.fail("spentThisInterval not reset");

          const topUpTopic = flowcard.interface.getEvent("TopUpExecuted").topicHash;
          const topUpLog   = receipt.logs.find(l => l.topics[0] === topUpTopic);
          topUpLog
            ? log.ok("TopUpExecuted event emitted")
            : log.fail("TopUpExecuted event missing");
        } catch (err) {
          log.fail(`topUp() failed: ${err.message}`);
        }
      }
    } catch (err) {
      log.fail(`isTopUpDue failed: ${err.message}`);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("10. pauseCard / resumeCard");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n) {
    log.step("pauseCard");
    try {
      const tx = await flowcard.pauseCard(cardId);
      await gasReport(tx, "pauseCard");
      const card = await flowcard.getCard(cardId);
      card.status === 1n
        ? log.ok("Card status = PAUSED")
        : log.fail(`Unexpected status: ${card.status}`);
    } catch (err) {
      log.fail(`pauseCard failed: ${err.message}`);
    }

    log.step("resumeCard");
    try {
      const tx = await flowcard.resumeCard(cardId);
      await gasReport(tx, "resumeCard");
      const card = await flowcard.getCard(cardId);
      card.status === 0n
        ? log.ok("Card status = ACTIVE")
        : log.fail(`Unexpected status: ${card.status}`);
    } catch (err) {
      log.fail(`resumeCard failed: ${err.message}`);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("11. Admin Functions");
  // ──────────────────────────────────────────────────────────────────────────

  log.step("setTopUpInterval (owner only)");
  try {
    const tx = await flowcard.setTopUpInterval(180n);
    await gasReport(tx, "setTopUpInterval");
    const newInterval = await flowcard.topUpInterval();
    newInterval === 180n
      ? log.ok("topUpInterval updated to 180")
      : log.fail(`topUpInterval mismatch: ${newInterval}`);
    // Restore
    await (await flowcard.setTopUpInterval(120n)).wait();
    log.ok("topUpInterval restored to 120");
  } catch (err) {
    log.fail(`setTopUpInterval failed: ${err.message}`);
  }

  log.step("pause() / unpause() — contract level");
  try {
    const tx1 = await flowcard.pause();
    await gasReport(tx1, "pause");
    const isPaused = await flowcard.paused();
    isPaused ? log.ok("Contract paused") : log.fail("Contract not paused");

    const tx2 = await flowcard.unpause();
    await gasReport(tx2, "unpause");
    const isUnpaused = !(await flowcard.paused());
    isUnpaused ? log.ok("Contract unpaused") : log.fail("Contract still paused");
  } catch (err) {
    log.fail(`pause/unpause failed: ${err.message}`);
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("12. EXPECTED REVERTS");
  // ──────────────────────────────────────────────────────────────────────────

  // 12a. createCard for holder who already has one
  if (cardId > 0n) {
    await expectRevert(
      () => flowcard.createCard(holderWallet.address, "Dup Card", MONTHLY, 0),
      "HolderAlreadyHasCard",
      "createCard duplicate holder"
    );
  }

  // 12b. createCard with zero amount
  await expectRevert(
    () => flowcard.createCard(ethers.Wallet.createRandom().address, "Zero Card", 0, 0),
    "InvalidAmount",
    "createCard monthlyAmount=0"
  );

  // 12c. createCard issuer == holder
  await expectRevert(
    () => flowcard.createCard(issuer.address, "Self Card", MONTHLY, 0),
    "InvalidAddress",
    "createCard issuer == holder"
  );

  // 12d. getCard non-existent
  await expectRevert(
    () => flowcard.getCard(9999n),
    "CardNotFound",
    "getCard(9999) non-existent"
  );

  // 12e. fundCard by non-issuer
  if (cardId > 0n && holderHasGas) {
    await expectRevert(
      () => flowcardHolder.fundCard(cardId, toUSDC(1)),
      "NotIssuer",
      "fundCard by non-issuer"
    );
  }

  // 12f. topUp by non-agent
  if (cardId > 0n) {
    await expectRevert(
      () => flowcard.topUp(cardId),  // issuer calling, not agent
      "NotAgent",
      "topUp by non-agent"
    );
  }

  // 12g. topUp before interval elapsed (if we already confirmed top-up)
  if (cardId > 0n) {
    const isDue = await flowcard.isTopUpDue(cardId);
    if (!isDue) {
      await expectRevert(
        () => flowcardAgent.topUp(cardId),
        "TopUpNotDue",
        "topUp before interval elapsed"
      );
    }
  }

  // 12h. spend more than balance
  if (cardId > 0n && holderHasGas) {
    await expectRevert(
      () => flowcardHolder.spend(issuer.address, toUSDC(9999), "Overdraft"),
      "InsufficientBalance",
      "spend exceeding balance"
    );
  }

  // 12i. spend from non-holder
  await expectRevert(
    () => flowcard.spend(holderWallet.address, toUSDC(1), "Unauthorized"),
    "CardNotFound",
    "spend from address without card"
  );

  // 12j. setTopUpInterval(0)
  await expectRevert(
    () => flowcard.setTopUpInterval(0),
    "ZeroInterval",
    "setTopUpInterval(0)"
  );

  // 12k. setAgentAddress(zero)
  await expectRevert(
    () => flowcard.setAgentAddress(ethers.ZeroAddress),
    "InvalidAddress",
    "setAgentAddress(zero)"
  );

  // 12l. pause() by non-owner
  if (holderHasGas) {
    await expectRevert(
      () => flowcardHolder.pause(),
      "OwnableUnauthorizedAccount",
      "pause() by non-owner"
    );
  }

  // 12m. updateNote by wrong holder
  if (cardId > 0n) {
    const txIds = await flowcard.getCardTransactionIds(cardId);
    if (txIds.length > 0) {
      await expectRevert(
        () => flowcard.updateNote(txIds[0], "Hacker note"),
        "NotHolder",
        "updateNote by non-holder (issuer)"
      );
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("13. revokeCard — Last Resort (cleans up)");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n) {
    log.step("revokeCard — returns remaining balance to issuer");
    try {
      const cardBefore   = await flowcard.getCard(cardId);
      const issuerBefore = await usdc.balanceOf(issuer.address);
      log.info(`Card balance before revoke: ${fromUSDC(cardBefore.currentBalance)} USDC`);

      const tx = await flowcard.revokeCard(cardId);
      await gasReport(tx, "revokeCard");

      const cardAfter   = await flowcard.getCard(cardId);
      const issuerAfter = await usdc.balanceOf(issuer.address);

      cardAfter.status === 2n
        ? log.ok("Card status = REVOKED")
        : log.fail(`Status wrong after revoke: ${cardAfter.status}`);

      cardAfter.currentBalance === 0n
        ? log.ok("Card balance zeroed")
        : log.fail(`Balance not zeroed: ${cardAfter.currentBalance}`);

      const refunded = issuerAfter - issuerBefore;
      refunded === cardBefore.currentBalance
        ? log.ok(`Refunded ${fromUSDC(refunded)} USDC to issuer`)
        : log.fail(`Refund mismatch: got ${fromUSDC(refunded)}, expected ${fromUSDC(cardBefore.currentBalance)}`);

      // hasCard should be false now
      const stillHas = await flowcard.hasCard(holderWallet.address);
      !stillHas
        ? log.ok("hasCard(holder) = false after revoke")
        : log.fail("hasCard still true after revoke");
    } catch (err) {
      log.fail(`revokeCard failed: ${err.message}`);
    }

    // Reverts on already-revoked card
    await expectRevert(
      () => flowcard.revokeCard(cardId),
      "CardRevoked",
      "revokeCard on already-revoked card"
    );

    await expectRevert(
      () => flowcard.pauseCard(cardId),
      "CardRevoked",
      "pauseCard on revoked card"
    );
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("14. Edge Case — getCardTransactions out-of-range offset");
  // ──────────────────────────────────────────────────────────────────────────

  if (cardId > 0n) {
    log.step("getCardTransactions with offset > total (should return empty)");
    try {
      const txns = await flowcard.getCardTransactions(cardId, 9999, 10);
      txns.length === 0
        ? log.ok("Returns empty array for out-of-range offset")
        : log.fail(`Expected empty, got ${txns.length} txns`);
    } catch (err) {
      log.fail(`getCardTransactions out-of-range failed: ${err.message}`);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  log.section("SUMMARY");
  // ──────────────────────────────────────────────────────────────────────────

  const total = passed + failed + skipped;
  console.log(`\n  Total   : ${total}`);
  console.log(`  ✅ Pass : ${passed}`);
  console.log(`  ❌ Fail : ${failed}`);
  console.log(`  ⚠️  Skip : ${skipped}`);

  if (failed === 0) {
    console.log("\n  🎉  All checks passed!\n");
  } else {
    console.log(`\n  ⚠️   ${failed} check(s) failed — review output above\n`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\n💥 Fatal error:", err);
  process.exit(1);
});