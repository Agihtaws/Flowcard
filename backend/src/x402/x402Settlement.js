import { encodeFunctionData, erc20Abi } from 'viem'
import { ExecutionMode, createExecution } from '@metamask/smart-accounts-kit'
import { DelegationManager } from '@metamask/smart-accounts-kit/contracts'
import { bundlerClient } from '../utils/config.js'
import logger from '../utils/logger.js'

export function build402Response(res, paymentRequirements) {
  const encoded = Buffer.from(JSON.stringify({ accepts: [paymentRequirements] })).toString('base64')

  return res
    .status(402)
    .set('PAYMENT-REQUIRED', encoded)
    .set('Access-Control-Expose-Headers', 'PAYMENT-REQUIRED, PAYMENT-RESPONSE')
    .json({
      error:    'Payment required',
      protocol: 'x402 + ERC-7710',
      message:  'Include PAYMENT-SIGNATURE header with ERC-7710 delegation payload',
    })
}

export function parsePaymentHeader(header) {
  return JSON.parse(Buffer.from(header, 'base64').toString('utf-8'))
}

// Facilitator (seller) redeems buyer's delegation to transfer USDC buyer → seller
export async function settlePayment({
  paymentPayload,
  priceUsdc,           // BigInt — raw USDC units (6 decimals)
  sellerSmartAccount,
  usdcAddress,
}) {
  const { permissionContext, delegator } = paymentPayload.payload

  logger.info('Settling x402 payment onchain', {
    delegator,
    amount: priceUsdc.toString(),
    seller: sellerSmartAccount.address,
  })

  const transferCalldata = encodeFunctionData({
    abi:          erc20Abi,
    functionName: 'transfer',
    args:         [sellerSmartAccount.address, priceUsdc],
  })

  const execution = createExecution({ target: usdcAddress, callData: transferCalldata, value: 0n })

  const redeemCalldata = DelegationManager.encode.redeemDelegations({
    delegations: [permissionContext],
    modes:       [ExecutionMode.SingleDefault],
    executions:  [[execution]],
  })

  const gasPrice = await bundlerClient.request({
    method: 'pimlico_getUserOperationGasPrice',
    params: [],
  })

  const userOpHash = await bundlerClient.sendUserOperation({
    account: sellerSmartAccount,
    calls: [{
      to:    sellerSmartAccount.environment.DelegationManager,
      data:  redeemCalldata,
      value: 0n,
    }],
    maxFeePerGas:         BigInt(gasPrice.fast.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(gasPrice.fast.maxPriorityFeePerGas),
  })

  logger.info('x402 settlement UserOp submitted', { userOpHash })

  const receipt = await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
  const txHash  = receipt.receipt.transactionHash

  logger.info('x402 payment settled onchain', { txHash, delegator, seller: sellerSmartAccount.address })

  return {
    txHash,
    userOpHash,
    etherscan: `https://sepolia.etherscan.io/tx/${txHash}`,
    delegator,
    seller:    sellerSmartAccount.address,
  }
}

export function buildPaymentResponseHeader(txHash) {
  return Buffer.from(JSON.stringify({ success: true, txHash })).toString('base64')
}