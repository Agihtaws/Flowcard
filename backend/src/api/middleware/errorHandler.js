import logger from '../../utils/logger.js'

const CONTRACT_ERRORS = {
  NotIssuer:            'You are not the issuer of this card',
  NotHolder:            'You are not the holder of this card',
  NotAgent:             'Only the authorized agent can perform this action',
  CardNotActive:        'This card is not active',
  CardRevoked:          'This card has been revoked',
  InsufficientBalance:  'Insufficient card balance',
  HolderAlreadyHasCard: 'This address already has a card',
  CardNotFound:         'Card not found',
  TopUpNotDue:          'Top-up is not due yet',
  InvalidAmount:        'Invalid amount — must be greater than zero',
  InvalidAddress:       'Invalid address provided',
  ZeroInterval:         'Interval cannot be zero',
  EnforcedPause:        'Contract is paused',
}

const SERVICE_ERRORS = {
  NO_CARD:              { status: 404, message: 'No active card found for this address' },
  CARD_NOT_ACTIVE:      { status: 400, message: 'This card is not active' },
  INSUFFICIENT_BALANCE: { status: 400, message: 'Insufficient card balance' },
}

function parseContractError(err) {
  const msg = err.message || ''
  for (const [name, friendly] of Object.entries(CONTRACT_ERRORS)) {
    if (msg.includes(name)) return { code: name, message: friendly }
  }
  return null
}


export function errorHandler(err, req, res, next) {
  logger.error('Request error', { method: req.method, path: req.path, error: err.message })

  if (err.code && SERVICE_ERRORS[err.code]) {
    const mapped = SERVICE_ERRORS[err.code]
    const body = { success: false, error: err.code, message: err.message || mapped.message }
    if (err.available) body.available = err.available + ' USDC'
    if (err.requested) body.requested = err.requested + ' USDC'
    return res.status(mapped.status).json(body)
  }

  const contractErr = parseContractError(err)
  if (contractErr) {
    return res.status(400).json({ success: false, error: contractErr.code, message: contractErr.message })
  }

  if (err.name === 'ZodError') {
    return res.status(422).json({
      success: false,
      error:   'VALIDATION_ERROR',
      message: 'Invalid request data',
      details: err.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
    })
  }

  if (err.status === 404 || err.statusCode === 404) {
    return res.status(404).json({ success: false, error: 'NOT_FOUND', message: err.message || 'Resource not found' })
  }

  // Never expose stack in 500s
  return res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: 'An unexpected error occurred. Please try again.' })
}

export function notFoundHandler(req, res) {
  res.status(404).json({ success: false, error: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` })
}

export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}