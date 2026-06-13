import rateLimit from 'express-rate-limit'

export const writeLimiter = rateLimit({
  windowMs:        60 * 1000,
  max:             60,
  standardHeaders: true,
  legacyHeaders:   false,
  message: {
    success: false,
    error:   'TOO_MANY_REQUESTS',
    message: 'Too many write requests — slow down',
  },
})