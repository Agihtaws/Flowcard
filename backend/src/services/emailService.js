// src/services/emailService.js
import nodemailer from 'nodemailer'
import { EMAIL_CONFIG } from '../utils/config.js'
import logger from '../utils/logger.js'

// ── Transporter — reused across all sends ──
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: EMAIL_CONFIG.user,
    pass: EMAIL_CONFIG.password,
  },
})

// ── Verify connection at startup (called from index.js) ──
export async function verifyEmailTransport() {
  try {
    await transporter.verify()
    logger.info('Email transport verified ✅', { user: EMAIL_CONFIG.user })
    return true
  } catch (err) {
    logger.warn('Email transport failed — emails will be skipped', { error: err.message })
    return false
  }
}

// ── Generic send — never throws, always logs ──
export async function sendEmail({ to, subject, html, text }) {
  if (!to) {
    logger.warn('sendEmail called with no recipient — skipping')
    return { skipped: true }
  }
  try {
    const info = await transporter.sendMail({
      from:    EMAIL_CONFIG.from,
      to,
      subject,
      html,
      text,
    })
    logger.info('Email sent', { to, subject, messageId: info.messageId })
    return { sent: true, messageId: info.messageId }
  } catch (err) {
    // Never crash the main flow because of email failure
    logger.error('Email send failed', { to, subject, error: err.message })
    return { sent: false, error: err.message }
  }
}

// ─────────────────────────────────────────────
//  Card Created — to issuer
// ─────────────────────────────────────────────
export async function sendCardCreatedEmail({ issuerEmail, cardName, holderAddress, monthlyAmount, cardId }) {
  return sendEmail({
    to:      issuerEmail,
    subject: `FlowCard — Card "${cardName}" created successfully`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#6366f1">✅ Card Created</h2>
        <p>Your FlowCard has been created and is now active on Ethereum Sepolia.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0">
          <tr><td style="padding:8px;color:#666">Card Name</td><td style="padding:8px;font-weight:bold">${cardName}</td></tr>
          <tr style="background:#f9f9f9"><td style="padding:8px;color:#666">Card ID</td><td style="padding:8px">${cardId}</td></tr>
          <tr><td style="padding:8px;color:#666">Holder</td><td style="padding:8px;font-family:monospace;font-size:12px">${holderAddress}</td></tr>
          <tr style="background:#f9f9f9"><td style="padding:8px;color:#666">Monthly Amount</td><td style="padding:8px;font-weight:bold">${monthlyAmount} USDC</td></tr>
        </table>
        <p style="color:#666;font-size:13px">The AI agent will automatically top up this card every cycle. You'll receive a report after each cycle.</p>
        <hr style="border:none;border-top:1px solid #eee;margin:24px 0"/>
        <p style="color:#999;font-size:12px">FlowCard · Ethereum Sepolia Testnet</p>
      </div>
    `,
    text: `Card "${cardName}" created. Holder: ${holderAddress}. Monthly: ${monthlyAmount} USDC. Card ID: ${cardId}.`,
  })
}

// ─────────────────────────────────────────────
//  Top-Up Received — to holder
// ─────────────────────────────────────────────
export async function sendTopUpEmail({ holderEmail, cardName, amount, newBalance, txHash, nextTopUpAt }) {
  return sendEmail({
    to:      holderEmail,
    subject: `FlowCard — ${amount} USDC added to "${cardName}"`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#22c55e">💰 Top-Up Received</h2>
        <p>Your FlowCard has been topped up automatically by the AI agent.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0">
          <tr><td style="padding:8px;color:#666">Card</td><td style="padding:8px;font-weight:bold">${cardName}</td></tr>
          <tr style="background:#f9f9f9"><td style="padding:8px;color:#666">Amount Added</td><td style="padding:8px;color:#22c55e;font-weight:bold">+${amount} USDC</td></tr>
          <tr><td style="padding:8px;color:#666">New Balance</td><td style="padding:8px;font-weight:bold">${newBalance} USDC</td></tr>
          <tr style="background:#f9f9f9"><td style="padding:8px;color:#666">Next Top-Up</td><td style="padding:8px">${new Date(nextTopUpAt * 1000).toLocaleString()}</td></tr>
          <tr><td style="padding:8px;color:#666">Transaction</td><td style="padding:8px;font-family:monospace;font-size:11px"><a href="https://sepolia.etherscan.io/tx/${txHash}">${txHash.slice(0,20)}...</a></td></tr>
        </table>
        <hr style="border:none;border-top:1px solid #eee;margin:24px 0"/>
        <p style="color:#999;font-size:12px">FlowCard · Ethereum Sepolia Testnet</p>
      </div>
    `,
    text: `${amount} USDC added to "${cardName}". New balance: ${newBalance} USDC. Tx: ${txHash}`,
  })
}

// ─────────────────────────────────────────────
//  Card Revoked — to holder
// ─────────────────────────────────────────────
export async function sendCardRevokedEmail({ holderEmail, cardName, issuerAddress }) {
  return sendEmail({
    to:      holderEmail,
    subject: `FlowCard — Card "${cardName}" has been revoked`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#ef4444">🚫 Card Revoked</h2>
        <p>Your FlowCard <strong>${cardName}</strong> has been revoked by the issuer.</p>
        <p style="color:#666">Your remaining balance has been returned to the issuer.</p>
        <p style="color:#999;font-size:13px">Issuer: <code>${issuerAddress}</code></p>
        <hr style="border:none;border-top:1px solid #eee;margin:24px 0"/>
        <p style="color:#999;font-size:12px">FlowCard · Ethereum Sepolia Testnet</p>
      </div>
    `,
    text: `Your card "${cardName}" has been revoked by the issuer (${issuerAddress}).`,
  })
}

// ─────────────────────────────────────────────
//  Balance Warning — to issuer
// ─────────────────────────────────────────────
export async function sendBalanceWarningEmail({ issuerEmail, cardName, holderAddress, remainingBalance, percentUsed }) {
  const pct = Math.round(Number(percentUsed) / 100)
  return sendEmail({
    to:      issuerEmail,
    subject: `FlowCard — ⚠️ "${cardName}" is ${pct}% spent`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#f59e0b">⚠️ Balance Warning</h2>
        <p>Card <strong>${cardName}</strong> has used <strong>${pct}%</strong> of this month's budget.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0">
          <tr><td style="padding:8px;color:#666">Card</td><td style="padding:8px;font-weight:bold">${cardName}</td></tr>
          <tr style="background:#f9f9f9"><td style="padding:8px;color:#666">Remaining</td><td style="padding:8px;color:#f59e0b;font-weight:bold">${remainingBalance} USDC</td></tr>
          <tr><td style="padding:8px;color:#666">Percent Used</td><td style="padding:8px">${pct}%</td></tr>
          <tr style="background:#f9f9f9"><td style="padding:8px;color:#666">Holder</td><td style="padding:8px;font-family:monospace;font-size:12px">${holderAddress}</td></tr>
        </table>
        <hr style="border:none;border-top:1px solid #eee;margin:24px 0"/>
        <p style="color:#999;font-size:12px">FlowCard · Ethereum Sepolia Testnet</p>
      </div>
    `,
    text: `Card "${cardName}" is ${pct}% spent. Remaining: ${remainingBalance} USDC.`,
  })
}

// ─────────────────────────────────────────────
//  Monthly Report Ready — to issuer
// ─────────────────────────────────────────────
export async function sendMonthlyReportEmail({ issuerEmail, cardName, reportText, totalSpent, monthlyAmount }) {
  return sendEmail({
    to:      issuerEmail,
    subject: `FlowCard — Monthly report ready for "${cardName}"`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#6366f1">📊 Monthly Report</h2>
        <p>Your AI-generated spending summary for <strong>${cardName}</strong> is ready.</p>
        <div style="background:#f9f9f9;border-radius:8px;padding:16px;margin:16px 0">
          <p style="margin:0 0 8px;color:#666;font-size:13px">SPENT THIS CYCLE</p>
          <p style="margin:0;font-size:24px;font-weight:bold;color:#6366f1">${totalSpent} <span style="font-size:14px;color:#666">/ ${monthlyAmount} USDC</span></p>
        </div>
        <div style="background:#fff;border:1px solid #eee;border-radius:8px;padding:16px;margin:16px 0;line-height:1.6">
          ${reportText.replace(/\n/g, '<br/>')}
        </div>
        <hr style="border:none;border-top:1px solid #eee;margin:24px 0"/>
        <p style="color:#999;font-size:12px">FlowCard · Ethereum Sepolia Testnet</p>
      </div>
    `,
    text: `Monthly report for "${cardName}":\n\n${reportText}`,
  })
}