import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { requestLogger } from './middleware/requestLogger.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import healthRouter        from './routes/health.js'
import accountsRouter      from './routes/accounts.js'
import delegationRouter    from './routes/delegation.js'
import cardsRouter         from './routes/cards.js'
import transactionsRouter  from './routes/transactions.js'
import notificationsRouter from './routes/notifications.js'
import reportsRouter       from './routes/reports.js'
import walletModeRouter    from './routes/walletMode.js'
import cardHealthRouter    from './routes/cardHealth.js'

const app = express()

app.use(helmet())
app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:3001',
    /\.vercel\.app$/,
    process.env.FRONTEND_URL,
  ].filter(Boolean),
  methods:        ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials:    true,
}))
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true }))
app.use(requestLogger)

const globalLimiter = rateLimit({
  windowMs:        60 * 1000,
  max:             600,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { success: false, error: 'TOO_MANY_REQUESTS', message: 'Too many requests' },
})
app.use(globalLimiter)

// ── Routes ──
app.use('/health',              healthRouter)
app.use('/api/accounts',        accountsRouter)
app.use('/api/delegation',      delegationRouter)
app.use('/api/cards',           cardHealthRouter)   // /:id/health (before generic card reads)
app.use('/api/cards',           cardsRouter)
app.use('/api/transactions',    transactionsRouter)
app.use('/api/notifications',   notificationsRouter)
app.use('/api/reports',         reportsRouter)
app.use('/api',                 walletModeRouter)   // wallet-signing mode: /api/bundler, /api/transactions/precheck, /api/cards/register

app.use(notFoundHandler)
app.use(errorHandler)

export default app