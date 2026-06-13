
import { Mistral } from '@mistralai/mistralai'
import { MISTRAL_API_KEY } from '../utils/config.js'
import { sendEmail } from './emailService.js'
import supabase from '../utils/supabase.js'
import logger from '../utils/logger.js'

const mistral = new Mistral({ apiKey: MISTRAL_API_KEY })
const MODEL   = process.env.MISTRAL_MODEL || 'mistral-small-latest'

// ── Pull the transactions of the interval that just closed ──
async function getIntervalTransactions(cardId) {
  // The interval that just closed: between the two most recent TOPUP rows
  // (or card creation → now for the first cycle).
  const { data: topups } = await supabase
    .from('transactions')
    .select('timestamp')
    .eq('card_id', parseInt(cardId))
    .eq('tx_type', 'TOPUP')
    .order('timestamp', { ascending: false })
    .limit(2)

  const periodEnd   = topups?.[0]?.timestamp || new Date().toISOString()
  const periodStart = topups?.[1]?.timestamp || new Date(0).toISOString()

  const { data: spends, error } = await supabase
    .from('transactions')
    .select('amount, to_addr, note, timestamp')
    .eq('card_id', parseInt(cardId))
    .eq('tx_type', 'SPEND')
    .gte('timestamp', periodStart)
    .lt('timestamp', periodEnd)
    .order('timestamp', { ascending: true })

  if (error) throw new Error(`Supabase error: ${error.message}`)
  return { spends: spends || [], periodStart, periodEnd }
}

// ═══════════════════════════════════════════════════════
//  GENERATE MONTHLY REPORT
// ═══════════════════════════════════════════════════════
export async function generateMonthlyReport({ cardId, issuerEmail = null }) {
  const { data: card } = await supabase
    .from('cards')
    .select('name, issuer, monthly_amount')
    .eq('id', parseInt(cardId))
    .single()

  if (!card) throw new Error(`Card ${cardId} not found`)

  const { spends, periodStart, periodEnd } = await getIntervalTransactions(cardId)

  const totalSpent = spends.reduce((s, t) => s + parseFloat(t.amount), 0)
  const largest    = spends.reduce((m, t) => parseFloat(t.amount) > parseFloat(m?.amount || 0) ? t : m, null)

  const stats = {
    budget:       card.monthly_amount,
    totalSpent:   parseFloat(totalSpent.toFixed(2)),
    txCount:      spends.length,
    largestTx:    largest ? { amount: largest.amount, note: largest.note } : null,
  }

  // ── Ask Mistral for the human-readable summary ──
  const txLines = spends.map((t) =>
    `${t.timestamp} | ${t.amount} USDC | to ${t.to_addr} | note: "${t.note || '(none)'}"`
  ).join('\n') || '(no spending this interval)'

  const prompt = `You are the Summary Agent for FlowCard, a programmable USDC salary card.
Write a monthly spending report for the card ISSUER.

Card: "${card.name}"
Monthly budget: ${card.monthly_amount} USDC
Total spent this interval: ${stats.totalSpent} USDC across ${stats.txCount} transactions.

Transactions:
${txLines}

Respond ONLY with JSON, no markdown, in this exact shape:
{
  "summary": "<3-5 sentence readable report: total spent vs budget, spending pattern, largest transaction, one actionable insight or anomaly note. Say CYCLE, not month. If there were ZERO transactions, state in ONE calm sentence that the card was unused this cycle — this is completely normal; do NOT speculate about problems, pauses, or recommend any verification>",
  "categories": {"<category inferred from notes, e.g. food/tools/transport/misc>": <percent as number>}
}`

  let summary = null
  let categories = {}
  try {
    const res = await mistral.chat.complete({
      model:          MODEL,
      messages:       [{ role: 'user', content: prompt }],
      responseFormat: { type: 'json_object' },
      temperature:    0.4,
    })
    const raw    = res.choices?.[0]?.message?.content || '{}'
    const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim())
    summary    = parsed.summary
    categories = parsed.categories || {}
  } catch (err) {
    logger.warn('Mistral call failed — storing stats-only report', { cardId, error: err.message })
    summary = `${stats.totalSpent} USDC of ${card.monthly_amount} USDC budget spent across ${stats.txCount} transactions this interval. (AI summary unavailable.)`
  }

  // ── Store report ──
  const { data: report, error } = await supabase
    .from('reports')
    .insert({
      card_id:      parseInt(cardId),
      period_start: periodStart === new Date(0).toISOString() ? null : periodStart,
      period_end:   periodEnd,
      summary,
      categories,
      stats,
    })
    .select()
    .single()

  if (error) {
    logger.error('Report insert failed — did you create the reports table?', { error: error.message })
    throw new Error(`Report insert failed: ${error.message}`)
  }

  // ── Notify issuer (in-app) ──
  await supabase.from('notifications').insert({
    recipient_address: card.issuer.toLowerCase(),
    type:    'REPORT_READY',
    message: `📊 Monthly report ready for "${card.name}"`,
    card_id: parseInt(cardId),
  })

  // ── Notify issuer (email, best-effort) ──
  if (issuerEmail) {
    sendEmail({
      to:      issuerEmail,
      subject: `FlowCard monthly report — ${card.name}`,
      text:    summary,
    }).catch((err) => logger.warn('Report email failed', { error: err.message }))
  }

  logger.info('Monthly report stored', { cardId, reportId: report.id })
  return report
}

// ── List reports for a card, newest first ──
export async function getCardReports(cardId, limit = 12) {
  const { data, error } = await supabase
    .from('reports')
    .select('*')
    .eq('card_id', parseInt(cardId))
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw new Error(`Supabase error: ${error.message}`)
  return data || []
}