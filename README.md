# FlowCard — Programmable Salary Cards on USDC

![FlowCard banner](./frontend/public/banner.png)

**Issue a salary card with one signature. An autonomous agent network handles every payment cycle after that — verified rates, fraud-checked spending, AI reports. Everything onchain.**

| | |
|---|---|
| 🌐 **Live app** | https://flowcard-two.vercel.app |
| ⚙️ **Backend API** | https://flowcard.onrender.com |
| 🎬 **Demo video** | https://youtu.be/-JfcXxJzgr0 |
| 📦 **Repository** | https://github.com/Agihtaws/Flowcard |
| 🐦 **Project post** | https://x.com/Swathiga581/status/2066148091967984100 |
| 📜 **FlowCard contract (Sepolia)** | `0x68cae613587D142278031a9a232a9b2583261B59` ([Etherscan](https://sepolia.etherscan.io/address/0x68cae613587D142278031a9a232a9b2583261B59)) |

---

## What it is

FlowCard turns USDC payroll into a self-driving system. An issuer (employer) creates a card for a holder (employee), signs **one ERC-7710 delegation**, and never signs again. From then on, an agent network tops the card up every cycle, the holder spends with a GPay-style flow where every recipient is fraud-checked through a **paid x402 API**, and **Mistral AI** writes a spending report after every cycle. Users sign everything in MetaMask — **no private key ever enters the application**.

---

## For judges — track by track

### 🔑 ERC-7710 Delegations (MetaMask Smart Accounts Kit)
- The issuer signs **one root delegation** in MetaMask (typed data, in the browser): *Bob the orchestrator may call `topUp(uint256)` on the FlowCard contract — nothing else, zero ETH value.*
- Every cycle, Bob creates a **redelegation chain**: Bob → Carol, scoped to one card, **single-use**. Carol redeems the chain onchain to execute the top-up.
- The delegation is integrity-checked server-side before the agents accept it: delegator must equal the card's onchain issuer, delegate must equal Bob's smart account.
- **The card number printed on every card is derived from its delegation hash** — the card's identity literally *is* its permission.
- All accounts are MetaMask Smart Accounts (Hybrid implementation, ERC-4337) — issuers, holders, and both agents.

### 💸 x402 — paid APIs, used twice per cycle
1. **Price feed** (`:4401`) — Bob pays 0.001 USDC per call to fetch a verified rate before every top-up. Sold by the Carol service.
2. **Address safety** (`:4402`) — before a holder signs any payment, the backend pays 0.001 USDC for a fraud verdict on the recipient. Sold by the Bob service.
- Both payments settle onchain; the UI links to the **settlement transaction** next to the verdict, and the success screen shows both the payment tx and the fraud-check tx.
- Degrades gracefully: if the paid API is unreachable, the spend flow falls back to a free check and never blocks the user.

### 🤖 Agent-to-Agent (A2A) — autonomous top-up pipeline
- **Bob (Orchestrator)**: discovers due cards, buys the verified rate (x402), signs single-use redelegations.
- **Carol (Specialist)**: redeems the delegation chain onchain, paying gas, executing `topUp`.
- A cron triggers the pipeline every cycle (120 s in demo mode = one "month"); every step is written to a live **Agent Activity feed** visible in the dashboard in realtime.
- The agents run forever without any human signature after card creation.

### 🧠 Mistral AI — automatic spending reports
- After every completed cycle, the backend generates a Mistral-written report: total spent, category breakdown, anomaly notes, recommendations.
- Reports render in the issuer dashboard (AI Report tab) and can be generated on demand.
- If the issuer provides an email at card creation, reports are also delivered by email.

### 🔒 Production security model
- **Zero keys in the app**: every user action — account activation, card creation, the delegation, spending, pause/resume/revoke, note edits, approval renewal — is a MetaMask signature. The backend holds only its own service keys (agents), like any company's infrastructure.
- **Bundler proxy**: browsers submit *signed* UserOps through the backend, keeping the Pimlico API key server-side; the proxy is method-whitelisted.
- **Two onchain hard limits**: holders can never spend beyond the card balance; agents can never pull more than the issuer's USDC allowance.
- **Issuer controls**: pause (freezes spending + top-ups), resume, revoke (returns remaining funds in the same transaction), extend approval.
- **Health surfacing**: if top-ups stall for a fundable reason (approval used up, funding low, agent gas low), the issuer dashboard shows a plain-language banner with the address to fund and a one-click fix — never a silent failure.

---

## How it works

```
ISSUER (MetaMask)                    AGENT NETWORK (backend)              HOLDER (MetaMask)
─────────────────                    ───────────────────────              ─────────────────
1. sign ERC-7710 delegation   ──►    Bob stores it (integrity-checked)
2. approve USDC (12 cycles)          every cycle:
3. createCard onchain                  Bob pays x402 → verified rate
        │                              Bob → Carol single-use redelegation
        ▼                              Carol redeems chain → topUp() ───►  balance +monthly
   dashboard: live cards,              Mistral writes cycle report          spend(to, amount, note)
   agent feed, AI reports,             notifications + email                 └─ x402 fraud check first
   pause / resume / revoke           event listener syncs chain → Supabase → realtime UI
```

---

## Features

- **One-signature payroll** — ERC-7710 delegation signed once; agents handle every cycle after.
- **Virtual card UI** — proportional design with live balance, cycle-usage bar, top-up countdown, and a card number derived from the delegation hash.
- **GPay-style spending** — recipient auto-checked (paid x402) with SAFE / UNKNOWN / FLAGGED verdicts; flagged addresses require explicit risk acknowledgement.
- **Onchain payment notes** — set at spend time, editable later (a signed `updateNote` transaction).
- **Live everything** — balances, agent feed, notifications, and history update in realtime (Supabase realtime + polling reconciliation).
- **AI reports** — Mistral writes one per cycle; on-demand generation; optional email delivery.
- **Full issuer console** — totals, per-card detail with Overview / Transactions / AI Report tabs, pause / resume / revoke / extend-approval, all wallet-signed.
- **Guided onboarding** — `/setup` walks a new wallet from connection to funded, deployed smart account with live balance polling.
- **Responsive** — desktop nav + phone bottom tab bar; the card renders identically at every size via CSS container queries.

---

## Tech stack

| Layer | Technology |
|---|---|
| Contract | Solidity (FlowCard v2), Sepolia, USDC (`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`) |
| Accounts | MetaMask Smart Accounts Kit (ERC-4337 Hybrid), ERC-7710 delegations, Pimlico bundler |
| Agents & API | Node.js, Express, viem, x402 (two paid endpoints), node-cron, chain event listener |
| AI | Mistral (cycle reports) |
| Data / realtime | Supabase (Postgres + realtime) |
| Email | Nodemailer (report delivery) |
| Frontend | Next.js (App Router), Tailwind CSS v4, wagmi, Supabase realtime |

---

## Project structure

```
flowcard/
├── contracts/                  # FlowCard v2 Solidity + deploy scripts
├── backend/
│   ├── src/
│   │   ├── index.js            # boot: API + agents + listener + cron
│   │   ├── agents/
│   │   │   ├── orchestrator.js # Bob — x402 rate purchase, redelegation
│   │   │   └── cronScheduler.js
│   │   ├── api/
│   │   │   ├── app.js          # Express app, CORS, rate limits
│   │   │   ├── routes/
│   │   │   │   ├── accounts.js       # smart-account status / derivation
│   │   │   │   ├── cards.js          # card reads
│   │   │   │   ├── cardHealth.js     # fuel-gauge health (allowance/usdc/gas)
│   │   │   │   ├── transactions.js   # history reads
│   │   │   │   ├── notifications.js
│   │   │   │   ├── reports.js        # Mistral reports
│   │   │   │   └── walletMode.js     # bundler proxy · x402 precheck ·
│   │   │   │                         # keyless card registration · agent info
│   │   │   └── middleware/
│   │   ├── services/
│   │   │   ├── smartAccountService.js
│   │   │   ├── delegationService.js  # ERC-7710 create / sign / redeem chain
│   │   │   ├── cardService.js
│   │   │   ├── transactionService.js
│   │   │   ├── reportService.js      # Mistral cycle reports
│   │   │   └── emailService.js
│   │   ├── x402/
│   │   │   ├── priceFeedServer.js    # paid API :4401
│   │   │   ├── addressSafetyServer.js# paid API :4402
│   │   │   ├── x402Client.js         # buyer side
│   │   │   └── x402Settlement.js     # onchain settlement
│   │   ├── listeners/eventListener.js # chain → Supabase sync
│   │   ├── scheduler/cronScheduler.js # top-up cron
│   │   └── utils/                    # config, logger, supabase
│   └── scripts/                # ops: balances, eth/usdc transfer, allowance
└── frontend/
    ├── app/
    │   ├── page.js             # landing + role detection
    │   ├── setup/              # guided smart-account activation
    │   ├── card/               # holder: my card · send/ · history/
    │   ├── issuer/             # issuer: dashboard · new/ · card/[id]/
    │   └── notifications/
    ├── components/             # VirtualCard, AgentFeed, CardHealthBanner, Nav, …
    ├── hooks/                  # useCard, useRole, useTransactions, …
    └── lib/                    # walletAccount (browser signing),
                                # issuerFlow (delegation ceremony),
                                # flowcard (ABI + error translation), api
```

---

## Run locally

**Prerequisites:** Node 18+, a Supabase project, a Pimlico API key, a Mistral API key, funded Sepolia test accounts.

```bash
# 1. Contract (optional — a deployed address is provided above)
cd contracts && npm install && npx hardhat run scripts/deploy.js --network sepolia

# 2. Backend
cd backend && npm install
cp .env.example .env        # fill: keys, FLOWCARD_ADDRESS, Supabase, Pimlico, Mistral
# run supabase_schema.sql in the Supabase SQL editor
npm start                   # API :3001 · price feed :4401 · safety :4402

# 3. Frontend
cd frontend && npm install
cp .env.local.example .env.local   # fill: API URL, Supabase, FLOWCARD address
npm run dev                 # http://localhost:3000
```

---

## Try it in 3 minutes (judge walkthrough)

1. **Connect** MetaMask (Sepolia) on the landing page → visit **/setup** → fund the derived smart account with the faucet links → **Activate with MetaMask**.
2. **Issue a card** (/issuer/new): enter any holder address, name, monthly amount → three MetaMask prompts (the **delegation**, the approval, the card) → done. You will never sign for this card again.
3. **Watch the agents** (/issuer): within one cycle the Agent Activity feed streams the A2A pipeline and the card balance jumps — no human input.
4. **Spend as the holder** (/card/send): paste any recipient → the **paid x402 fraud check** runs automatically (verdict + onchain settlement link) → sign the payment in MetaMask.
5. **Open the AI Report tab** on the card detail page → Mistral's cycle report, generated automatically (or on demand).

> Demo note: one "month" is compressed to **120 seconds** so the full lifecycle is visible live.

---

## License

MIT