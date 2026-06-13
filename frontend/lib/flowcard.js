
export const FLOWCARD_ADDRESS = process.env.NEXT_PUBLIC_FLOWCARD_ADDRESS

export const FLOWCARD_ABI = [
  {
    type: 'function', name: 'spend', stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'note', type: 'string' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function', name: 'updateNote', stateMutability: 'nonpayable',
    inputs: [{ name: 'txId', type: 'uint256' }, { name: 'note', type: 'string' }],
    outputs: [],
  },
  { type: 'function', name: 'pauseCard',  stateMutability: 'nonpayable', inputs: [{ name: 'cardId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'resumeCard', stateMutability: 'nonpayable', inputs: [{ name: 'cardId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'revokeCard', stateMutability: 'nonpayable', inputs: [{ name: 'cardId', type: 'uint256' }], outputs: [] },
  {
    type: 'function', name: 'createCard', stateMutability: 'nonpayable',
    inputs: [
      { name: 'holder', type: 'address' },
      { name: 'name', type: 'string' },
      { name: 'monthlyAmount', type: 'uint256' },
      { name: 'initialFund', type: 'uint256' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  // Custom errors — included so viem can decode reverts into names
  { type: 'error', name: 'NotIssuer', inputs: [] },
  { type: 'error', name: 'NotHolder', inputs: [] },
  { type: 'error', name: 'CardNotActive', inputs: [{ name: 'cardId', type: 'uint256' }] },
  { type: 'error', name: 'CardRevoked', inputs: [{ name: 'cardId', type: 'uint256' }] },
  { type: 'error', name: 'InsufficientBalance', inputs: [{ name: 'requested', type: 'uint256' }, { name: 'available', type: 'uint256' }] },
  { type: 'error', name: 'HolderAlreadyHasCard', inputs: [{ name: 'holder', type: 'address' }] },
  { type: 'error', name: 'CardNotFound', inputs: [{ name: 'cardId', type: 'uint256' }] },
  { type: 'error', name: 'NotTxOwner', inputs: [] },
  { type: 'error', name: 'InvalidAmount', inputs: [] },
  { type: 'error', name: 'InvalidAddress', inputs: [] },
]

export const USDC_DECIMALS = 6

/** Translate any wallet/bundler/contract failure into a sentence a person
 *  can act on. Used by every wallet-signed action. */
export function friendlyTxError(err) {
  const m = `${err?.shortMessage || ''} ${err?.message || ''} ${err?.details || ''}`
  if (/rejected|denied|user refused/i.test(m)) return 'You declined the signature in MetaMask — nothing was sent.'
  if (/CardNotActive|0x73c5d345/i.test(m))     return 'Your card is paused — ask the issuer to resume it.'
  if (/CardRevoked/i.test(m))                  return 'This card has been revoked.'
  if (/InsufficientBalance/i.test(m))          return 'Amount exceeds your card balance.'
  if (/HolderAlreadyHasCard|0xed4039ff/i.test(m)) return 'That person already has a card — one card per holder.'
  if (/InvalidAmount/i.test(m))                return 'The amount must be greater than zero.'
  if (/InvalidAddress/i.test(m))               return 'That address is not valid.'
  if (/AA21|prefund|insufficient funds/i.test(m)) return 'Your smart account needs a little more Sepolia ETH for gas.'
  if (/allowance/i.test(m))                    return 'USDC allowance is too low — increase the approval.'
  if (/exceeds balance/i.test(m))              return 'Not enough USDC in the funding account.'
  if (/timeout|timed out/i.test(m))            return 'The network is slow — the transaction may still confirm. Check history in a minute.'
  return err?.shortMessage || err?.message || 'Something went wrong onchain.'
}