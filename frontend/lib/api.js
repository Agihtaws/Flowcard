
const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'

export class ApiError extends Error {
  constructor(code, message, details = null, status = 0) {
    super(message)
    this.code = code
    this.details = details
    this.status = status
  }
}

async function request(method, path, body, { timeoutMs = 120_000 } = {}) {
  let res
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw new ApiError(
      'NETWORK',
      err.name === 'TimeoutError'
        ? 'The request took too long. Onchain actions can take a minute — try again.'
        : 'Cannot reach the FlowCard server. Is the backend running?'
    )
  }

  let json = null
  try { json = await res.json() } catch { /* non-JSON body */ }

  if (!res.ok) {
    throw new ApiError(
      json?.error || `HTTP_${res.status}`,
      json?.message || 'Something went wrong. Try again.',
      json?.details || json?.safetyReason || null,
      res.status
    )
  }
  return json
}

// ── Health ─────────────────────────────────────────────
export const getHealth = () => request('GET', '/health', null, { timeoutMs: 15_000 })

// ── Accounts / smart account activation (Feature 6) ───
export const getAccountStatus = (address) =>
  request('GET', `/api/accounts/status/${address}`, null, { timeoutMs: 20_000 })

export const deploySmartAccount = (privateKey) =>
  request('POST', '/api/accounts/deploy', { privateKey })

export const getFaucets = () => request('GET', '/api/accounts/faucets', null, { timeoutMs: 10_000 })

// ── Cards ──────────────────────────────────────────────
export const createCard = ({ issuerPrivateKey, holderAddress, cardName, monthlyAmount, initialFund, issuerEmail }) =>
  request('POST', '/api/cards/create', {
    issuerPrivateKey, holderAddress, cardName,
    monthlyAmount: Number(monthlyAmount),
    initialFund: Number(initialFund),
    ...(issuerEmail ? { issuerEmail } : {}),
  }, { timeoutMs: 180_000 })

export const getCard = (cardId) =>
  request('GET', `/api/cards/${cardId}`, null, { timeoutMs: 20_000 })

export const getIssuerCards = (address) =>
  request('GET', `/api/cards/issuer/${address}`, null, { timeoutMs: 20_000 })

export const getHolderCard = (address) =>
  request('GET', `/api/cards/holder/${address}`, null, { timeoutMs: 20_000 })

export const pauseCard  = (cardId, issuerPrivateKey) =>
  request('POST', `/api/cards/${cardId}/pause`,  { issuerPrivateKey })
export const resumeCard = (cardId, issuerPrivateKey) =>
  request('POST', `/api/cards/${cardId}/resume`, { issuerPrivateKey })
export const revokeCard = (cardId, issuerPrivateKey) =>
  request('POST', `/api/cards/${cardId}/revoke`, { issuerPrivateKey })

// ── Transactions ───────────────────────────────────────
// Wallet-mode safety check: backend pays the x402 fee, returns the verdict
// BEFORE the user signs anything. { verdict, reason, payment: { txHash } }
export const getCardHealth = (cardId) => request('GET', `/api/cards/${cardId}/health`)

export const precheckAddress = (toAddress) =>
  request('POST', '/api/transactions/precheck', { toAddress }, { timeoutMs: 60_000 })

// spend(): on FLAGGED without force, backend replies 403 ADDRESS_FLAGGED —
// catch ApiError, show the warning dialog, retry with force: true.
export const spend = ({ holderPrivateKey, toAddress, amount, note, force = false }) =>
  request('POST', '/api/transactions/spend', {
    holderPrivateKey, toAddress, amount: Number(amount), note: note || '', force,
  }, { timeoutMs: 180_000 })

export const getTransactions = (cardId, { page = 1, limit = 20, type = null } = {}) =>
  request('GET',
    `/api/transactions/${cardId}?page=${page}&limit=${limit}${type ? `&type=${type}` : ''}`,
    null, { timeoutMs: 20_000 })

export const getTransaction = (txId) =>
  request('GET', `/api/transactions/tx/${txId}`, null, { timeoutMs: 20_000 })

export const updateNote = (txId, holderPrivateKey, note) =>
  request('PATCH', `/api/transactions/${txId}/note`, { holderPrivateKey, note })

// ── Notifications ──────────────────────────────────────
export const getNotifications = (address, { unreadOnly = false } = {}) =>
  request('GET', `/api/notifications/${address}${unreadOnly ? '?unread=true' : ''}`,
    null, { timeoutMs: 15_000 })

export const getUnreadCount = (address) =>
  request('GET', `/api/notifications/${address}/count`, null, { timeoutMs: 15_000 })

export const markNotificationRead = (id) =>
  request('PATCH', `/api/notifications/${id}/read`)

export const markAllNotificationsRead = (address) =>
  request('PATCH', `/api/notifications/${address}/read-all`)

// ── Reports (Mistral) ──────────────────────────────────
export const getReports = (cardId) =>
  request('GET', `/api/reports/${cardId}`, null, { timeoutMs: 20_000 })

export const generateReport = (cardId, issuerEmail = null) =>
  request('POST', `/api/reports/${cardId}/generate`,
    issuerEmail ? { issuerEmail } : {}, { timeoutMs: 60_000 })