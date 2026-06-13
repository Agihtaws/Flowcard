import 'dotenv/config'
import { printConfig, PORT } from './utils/config.js'
import { testSupabaseConnection } from './utils/supabase.js'
import { verifyEmailTransport } from './services/emailService.js'
import { startEventListener } from './listeners/eventListener.js'
import { startCronScheduler } from './scheduler/cronScheduler.js'
import logger from './utils/logger.js'
import app from './api/app.js'

async function start() {
  logger.info('Starting FlowCard Backend...')

  printConfig()

  // ── Supabase ──
  try {
    await testSupabaseConnection()
  } catch {
    logger.warn('Supabase not ready — run schema SQL first')
  }

  // ── Email ──
  await verifyEmailTransport()

  // ── HTTP server ──
  const server = app.listen(PORT, () => {
    logger.info(`FlowCard API running on http://localhost:${PORT}`)
    logger.info(`Health check: http://localhost:${PORT}/health`)
    logger.info('─────────────────────────────────────────────')
    logger.info('Phase 1 checkpoint: server started ✅')
    logger.info('Run: curl http://localhost:3001/health')
    logger.info('─────────────────────────────────────────────')
  })

  // ── Event listener ──
  try {
    await startEventListener()
  } catch (err) {
    logger.error('Event listener failed to start', { error: err.message })
    logger.warn('Continuing without event listener')
  }

  // ── Cron scheduler ──
  try {
    startCronScheduler()
  } catch (err) {
    logger.error('Cron scheduler failed to start', { error: err.message })
    logger.warn('Continuing without cron scheduler')
  }

  // ── Graceful shutdown ──
  const shutdown = (signal) => {
    logger.info(`${signal} — shutting down`)
    server.close(() => {
      logger.info('HTTP server closed')
      process.exit(0)
    })
    setTimeout(() => process.exit(1), 10_000)
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT',  () => shutdown('SIGINT'))
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection', { reason: String(reason) })
  })
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', { error: err.message })
  })
}

start().catch((err) => {
  console.error('❌ Fatal:', err.message)
  process.exit(1)
})