/**
 * Sends one test mail through Mailjet (or Resend) to check keys, sender and DNS.
 * It does not touch the database or the daily counter.
 *
 *   MAILJET_API_KEY=... MAILJET_SECRET_KEY=... pnpm --filter @civ/server mail:test you@example.com
 *   RESEND_API_KEY=... pnpm --filter @civ/server mail:test you@example.com resend
 *
 * `MAIL_FROM` defaults to noreply@playciv.app and must be validated at the provider.
 */

import { MailError, createMailjetMailer, createResendMailer } from './mail.js'
import type { Mailer } from './mail.js'

const [to, provider = 'mailjet'] = process.argv.slice(2)
const from = process.env['MAIL_FROM']?.trim() || 'noreply@playciv.app'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

if (to === undefined || !to.includes('@')) {
  fail('Usage: mail:test <recipient address> [mailjet|resend]')
}

let mailer: Mailer
if (provider === 'mailjet') {
  const apiKey = process.env['MAILJET_API_KEY']?.trim()
  const secretKey = process.env['MAILJET_SECRET_KEY']?.trim()
  if (!apiKey || !secretKey) fail('Set MAILJET_API_KEY and MAILJET_SECRET_KEY in the environment.')
  mailer = createMailjetMailer({ apiKey, secretKey, from })
} else if (provider === 'resend') {
  const apiKey = process.env['RESEND_API_KEY']?.trim()
  if (!apiKey) fail('Set RESEND_API_KEY in the environment.')
  mailer = createResendMailer({ apiKey, from })
} else {
  fail(`Unknown provider "${provider}"; use mailjet or resend.`)
}

try {
  await mailer.send({
    to,
    subject: `Playciv test mail via ${provider}`,
    text: `This is a test mail sent through ${provider} from ${from} at ${new Date().toISOString()}.\n\nIf you can read this, the provider, sender and DNS records work.`,
  })
  console.log(`Sent a test mail to ${to} through ${provider} (from ${from}). Check the inbox and the spam folder.`)
} catch (error) {
  if (error instanceof MailError) {
    fail(`${provider} rejected the mail (HTTP ${error.status}): ${error.detail}`)
  }
  fail(`Could not send: ${error instanceof Error ? error.message : String(error)}`)
}
