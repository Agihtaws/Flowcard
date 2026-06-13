import {
  Implementation,
  toMetaMaskSmartAccount,
} from '@metamask/smart-accounts-kit'
import { parseEther, formatEther, formatUnits } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  publicClient,
  bundlerClient,
  USDC_ADDRESS,
} from '../utils/config.js'
import { USDC_ABI } from '../contracts/FlowCard.abi.js'
import logger from '../utils/logger.js'

// ── Constants ──
const MIN_ETH_FOR_GAS    = 0.01   // minimum recommended ETH in smart account
const WARN_ETH_THRESHOLD = 0.005  // warn if below this

// ── Create a MetaMask Hybrid Smart Account from an EOA ──
// Deterministic — same EOA always produces the same smart account address
export async function getSmartAccount(eoaPrivateKey) {
  const eoaAccount = privateKeyToAccount(eoaPrivateKey)

  const smartAccount = await toMetaMaskSmartAccount({
    client:        publicClient,
    implementation: Implementation.Hybrid,
    deployParams:  [eoaAccount.address, [], [], []],
    deploySalt:    '0x',
    signer:        { account: eoaAccount },
  })

  return { smartAccount, eoaAccount }
}

// ── Get smart account from an already-created EOA account object ──
export async function getSmartAccountFromEOA(eoaAccount) {
  const smartAccount = await toMetaMaskSmartAccount({
    client:         publicClient,
    implementation: Implementation.Hybrid,
    deployParams:   [eoaAccount.address, [], [], []],
    deploySalt:     '0x',
    signer:         { account: eoaAccount },
  })
  return smartAccount
}

export async function getSmartAccountAddressFromEOA(eoaAddress) {
  const smartAccount = await toMetaMaskSmartAccount({
    client:         publicClient,
    implementation: Implementation.Hybrid,
    deployParams:   [eoaAddress, [], [], []],
    deploySalt:     '0x',
    signer: {
      account: {
        address:         eoaAddress,
        type:            'local',
        signMessage:     async () => '0x',
        signTypedData:   async () => '0x',
        signTransaction: async () => '0x',
      },
    },
  })
  return smartAccount.address
}

// ── Check if a smart account is deployed onchain ──
export async function isSmartAccountDeployed(address) {
  const bytecode = await publicClient.getBytecode({ address })
  return bytecode !== undefined && bytecode !== '0x'
}

// ── Get gas price from Pimlico bundler ──
export async function getGasPrice() {
  const gasPrice = await bundlerClient.request({
    method: 'pimlico_getUserOperationGasPrice',
    params: [],
  })
  return {
    maxFeePerGas:         BigInt(gasPrice.fast.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(gasPrice.fast.maxPriorityFeePerGas),
  }
}

// ── Deploy a smart account by sending a no-op UserOperation ──
// Smart accounts deploy on first UserOp — no separate deploy tx needed
export async function deploySmartAccount(eoaAccount) {
  logger.info('Deploying smart account', { eoa: eoaAccount.address })

  const smartAccount = await getSmartAccountFromEOA(eoaAccount)

  // Check already deployed
  const alreadyDeployed = await isSmartAccountDeployed(smartAccount.address)
  if (alreadyDeployed) {
    logger.info('Smart account already deployed', { address: smartAccount.address })
    return {
      alreadyDeployed: true,
      address: smartAccount.address,
      txHash:  null,
      etherscan: `https://sepolia.etherscan.io/address/${smartAccount.address}`,
    }
  }

  // Check EOA has enough ETH for gas
  const eoaBalance = await publicClient.getBalance({ address: eoaAccount.address })
  if (eoaBalance < parseEther('0.005')) {
    throw new Error(
      `EOA ${eoaAccount.address} has insufficient ETH for gas (${formatEther(eoaBalance)} ETH). ` +
      `Need at least 0.005 ETH. Get Sepolia ETH from a faucet first.`
    )
  }

  // Get gas fees from Pimlico
  const gasPrice = await getGasPrice()

  // Send no-op UserOperation — this deploys the smart account
  logger.info('Sending deploy UserOperation...')
  const userOpHash = await bundlerClient.sendUserOperation({
    account: smartAccount,
    calls: [{
      to:    smartAccount.address,
      value: parseEther('0'),
      data:  '0x',
    }],
    maxFeePerGas:         gasPrice.maxFeePerGas,
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
  })

  logger.info('UserOperation submitted', { userOpHash })

  // Wait for confirmation
  const receipt = await bundlerClient.waitForUserOperationReceipt({
    hash: userOpHash,
  })

  const txHash = receipt.receipt.transactionHash

  // Verify it actually deployed
  const nowDeployed = await isSmartAccountDeployed(smartAccount.address)
  if (!nowDeployed) {
    throw new Error(`Deploy transaction confirmed but bytecode not found at ${smartAccount.address}`)
  }

  logger.info('Smart account deployed successfully', {
    address:  smartAccount.address,
    txHash,
  })

  return {
    alreadyDeployed: false,
    address:   smartAccount.address,
    txHash,
    userOpHash,
    etherscan: `https://sepolia.etherscan.io/tx/${txHash}`,
  }
}

// ── Get full status for a given EOA address ──
// Computes smart account address, checks deployment, returns balances
export async function getAccountStatus(eoaAddress) {
  // Derive smart account address deterministically 
  const smartAccount = await toMetaMaskSmartAccount({
    client:         publicClient,
    implementation: Implementation.Hybrid,
    deployParams:   [eoaAddress, [], [], []],
    deploySalt:     '0x',
    // For address derivation only — no actual signing
    signer: {
      account: {
        address:   eoaAddress,
        type:      'local',
        signMessage:           async () => '0x',
        signTypedData:         async () => '0x',
        signTransaction:       async () => '0x',
      },
    },
  })

  const smartAccountAddress = smartAccount.address

  // Parallel fetches
  const [
    deployed,
    eoaEthBalance,
    smartEthBalance,
    smartUsdcBalance,
  ] = await Promise.all([
    isSmartAccountDeployed(smartAccountAddress),
    publicClient.getBalance({ address: eoaAddress }),
    publicClient.getBalance({ address: smartAccountAddress }),
    publicClient.readContract({
      address:      USDC_ADDRESS,
      abi:          USDC_ABI,
      functionName: 'balanceOf',
      args:         [smartAccountAddress],
    }),
  ])

  const smartEthNum = parseFloat(formatEther(smartEthBalance))

  // Gas readiness guidance
  let gasStatus = 'sufficient'
  let gasWarning = null
  if (!deployed) {
    gasStatus  = 'needs_funding'
    gasWarning = `Send at least ${MIN_ETH_FOR_GAS} ETH to your smart account address to activate it`
  } else if (smartEthNum < WARN_ETH_THRESHOLD) {
    gasStatus  = 'low'
    gasWarning = `Smart account ETH balance is low (${smartEthNum.toFixed(4)} ETH). Top up to avoid failed transactions.`
  }

  return {
    eoa: {
      address:    eoaAddress,
      ethBalance: formatEther(eoaEthBalance) + ' ETH',
    },
    smartAccount: {
      address:     smartAccountAddress,
      deployed,
      ethBalance:  formatEther(smartEthBalance) + ' ETH',
      usdcBalance: formatUnits(smartUsdcBalance, 6) + ' USDC',
      gasStatus,
      gasWarning,
      minimumEthRequired: MIN_ETH_FOR_GAS + ' ETH',
    },
    network: 'Ethereum Sepolia',
  }
}