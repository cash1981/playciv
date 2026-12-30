import type { Mailer } from './mail.js'
import { DEFAULT_APP_ORIGIN } from './notifications.js'
import type { Repository } from './store/types.js'

/** One durable claim per meeting. Ambiguous mail failures must not trigger duplicate sends. */
export async function remindLivePlans(
  repo: Repository, mailer: Mailer | null, now: number, origin = DEFAULT_APP_ORIGIN,
): Promise<void> {
  await repo.expirePlans(now)
  if (!mailer) return
  const base = origin.replace(/\/$/, '')
  // Limit each minute to two pairs to stay below the Worker's subrequest budget even with mail failover.
  const due = await repo.duePlans(now, now + 15 * 60_000)
  let attempts = 0
  for (const plan of due) {
    const booked = plan.booking
    if (!booked || !await repo.changePlan(plan, { ...plan, reminded: true })) continue
    for (const id of [plan.host, booked.player]) {
      if (attempts > 0) await new Promise((resolve) => setTimeout(resolve, 600))
      const user = await repo.findPlayerById(id)
      if (!user?.email?.trim() || user.disabled || user.disableEmail) continue
      attempts++
      try {
        await mailer.send({
          to: user.email,
          subject: 'Your Live duel starts soon',
          text: `Your Live duel starts at ${new Date(booked.start).toUTCString()}. Check the time in your time zone and meet your opponent here:\n` +
            `${base}/live#plan\n\nStop all emails: ${base}/api/admin/email/notification/${encodeURIComponent(id)}/stop`,
        })
      } catch {
        console.error('Could not deliver a Live duel reminder')
      }
    }
  }
}
