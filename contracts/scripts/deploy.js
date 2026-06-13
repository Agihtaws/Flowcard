// scripts/deploy.js
const hre = require("hardhat");
const { ethers } = require("hardhat");
require("dotenv").config();

// Sepolia USDC: 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238
const USDC_SEPOLIA = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";

// demo: 120s (2 min = "1 month") | prod: 2592000s (30 days)
const DEMO_INTERVAL = process.env.DEMO_INTERVAL_SECONDS
  ? parseInt(process.env.DEMO_INTERVAL_SECONDS)
  : 120;

async function main() {
  console.log("\n🚀 Deploying FlowCard to", hre.network.name, "...\n");

  const [deployer] = await ethers.getSigners();
  console.log("📋 Deployer address :", deployer.address);

  const deployerBalance = await ethers.provider.getBalance(deployer.address);
  console.log("💰 Deployer balance :", ethers.formatEther(deployerBalance), "ETH");

  if (deployerBalance === 0n) {
    throw new Error("❌ Deployer has no ETH! Fund it first.");
  }

  // prod: dedicated agent wallet | demo: deployer as fallback
  const agentAddress = process.env.AGENT_PRIVATE_KEY
    ? new ethers.Wallet(process.env.AGENT_PRIVATE_KEY).address
    : deployer.address;

  console.log("🤖 Agent address    :", agentAddress);
  console.log("⏱️  Top-up interval  :", DEMO_INTERVAL, "seconds");
  console.log(
    "   (",
    DEMO_INTERVAL < 3600
      ? `${DEMO_INTERVAL}s — DEMO MODE (${DEMO_INTERVAL / 60} min = '1 month')`
      : `${DEMO_INTERVAL / 86400} days — PRODUCTION MODE`,
    ")"
  );
  console.log("💵 USDC address     :", USDC_SEPOLIA);
  console.log();

  console.log("⚙️  Deploying FlowCard contract...");
  const FlowCard = await ethers.getContractFactory("FlowCard");
  const flowCard = await FlowCard.deploy(USDC_SEPOLIA, agentAddress, DEMO_INTERVAL);

  await flowCard.waitForDeployment();
  const contractAddress = await flowCard.getAddress();

  console.log("✅ FlowCard deployed!");
  console.log("📍 Contract address :", contractAddress);

  console.log("\n⏳ Waiting for 5 block confirmations...");
  const deployTx = flowCard.deploymentTransaction();
  await deployTx.wait(5);
  console.log("✅ 5 confirmations done!");

  if (hre.network.name !== "hardhat" && hre.network.name !== "localhost") {
    console.log("\n🔍 Verifying on Etherscan (API v2)...");
    try {
      await hre.run("verify:verify", {
        address: contractAddress,
        constructorArguments: [USDC_SEPOLIA, agentAddress, DEMO_INTERVAL],
        contract: "contracts/FlowCard.sol:FlowCard",
      });
      console.log("✅ Verified on Etherscan!");
    } catch (err) {
      if (err.message.includes("Already Verified")) {
        console.log("✅ Already verified!");
      } else {
        console.warn("⚠️  Verification failed:", err.message);
        console.log("   Run manually:");
        console.log(
          `   npx hardhat verify --network ${hre.network.name} ${contractAddress} "${USDC_SEPOLIA}" "${agentAddress}" ${DEMO_INTERVAL}`
        );
      }
    }
  }

  const fs = require("fs");
  const path = require("path");

  const deploymentInfo = {
    network: hre.network.name,
    chainId: hre.network.config.chainId,
    contractAddress,
    usdc: USDC_SEPOLIA,
    agentAddress,
    topUpInterval: DEMO_INTERVAL,
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
    txHash: deployTx.hash,
    etherscan: `https://sepolia.etherscan.io/address/${contractAddress}`,
  };

  const outDir = path.join(__dirname, "../deployments");
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  const outFile = path.join(outDir, `${hre.network.name}.json`);
  fs.writeFileSync(outFile, JSON.stringify(deploymentInfo, null, 2));

  const artifactPath = path.join(
    __dirname,
    "../artifacts/contracts/FlowCard.sol/FlowCard.json"
  );
  if (fs.existsSync(artifactPath)) {
    const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
    const abiOut = path.join(outDir, "FlowCard.abi.json");
    fs.writeFileSync(abiOut, JSON.stringify(artifact.abi, null, 2));
    console.log("\n📄 ABI saved to    :", abiOut);
  }

  console.log("\n" + "═".repeat(55));
  console.log("🎉 DEPLOYMENT COMPLETE!");
  console.log("═".repeat(55));
  console.log("Network    :", hre.network.name);
  console.log("Contract   :", contractAddress);
  console.log("USDC       :", USDC_SEPOLIA);
  console.log("Agent      :", agentAddress);
  console.log("Interval   :", DEMO_INTERVAL, "seconds");
  console.log("Etherscan  :", `https://sepolia.etherscan.io/address/${contractAddress}`);
  console.log("Info saved :", outFile);
  console.log("═".repeat(55));
  console.log();
  console.log("📋 Add to your backend .env:");
  console.log(`   FLOWCARD_CONTRACT_ADDRESS=${contractAddress}`);
  console.log(`   AGENT_ADDRESS=${agentAddress}`);
  console.log(`   TOP_UP_INTERVAL_SECONDS=${DEMO_INTERVAL}`);
  console.log();
}

main().catch((err) => {
  console.error("❌ Deployment failed:", err);
  process.exit(1);
});