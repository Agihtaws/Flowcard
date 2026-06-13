import logger from '../../utils/logger.js'

export function requestLogger(req, res, next) {
  const start = Date.now()
  const { method, path, ip } = req

  res.on('finish', () => {
    const duration = Date.now() - start
    const level = res.statusCode >= 500 ? 'error'
                : res.statusCode >= 400 ? 'warn'
                : 'info'

    const logFn = logger[level] || logger.info
    logFn.call(logger, `${method} ${path} ${res.statusCode} ${duration}ms`, {
      method,
      path,
      status:   res.statusCode,
      duration: `${duration}ms`,
      ip,
    })
  })

  next()
}