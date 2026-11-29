/**
 * Cloudflare Worker for playciv.app.
 *
 * Serves the built SPA (`packages/web/dist`) as static assets, and runs the
 * Hono API itself against the D1 binding for every `/api/*` request, so
 * `playciv.app` stays a single origin with no CORS and no second host. This
 * replaced the Render proxy when MongoDB was dropped — D1 queries run on
 * workerd, the MongoDB cursor queries never did. See `docs/agents/decisions.md`.
 *
 * `TOKEN_SECRET` is a runtime secret and required; without it the Worker fails
 * closed rather than handing every isolate a different random secret, which
 * would invalidate sessions on every request. Optional secrets:
 * `RESEND_API_KEY`, `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `MAIL_FROM`,
 * `APP_ORIGIN`.
 */

import type { App } from '@civ/server'
import {
  D1Repository,
  createApp,
  buildMail,
  createNotifications,
  runDailyBroadcast,
  runDailyTurnReminders,
} from '@civ/server'

interface Env {
  /** The built SPA (packages/web/dist), bound in wrangler.jsonc. */
  readonly ASSETS: Fetcher
  /** The D1 database, bound in wrangler.jsonc. */
  readonly DB: D1Database
  /** HMAC secret for session tokens. Required. */
  readonly TOKEN_SECRET?: string
  /**
   * Mail providers (issue #384). With neither configured, notification email is
   * off, as Java's missing key did; with both, the admin's settings (default
   * provider and daily limit) decide which one sends.
   */
  readonly RESEND_API_KEY?: string
  readonly MAILJET_API_KEY?: string
  readonly MAILJET_SECRET_KEY?: string
  readonly MAIL_FROM?: string
  readonly APP_ORIGIN?: string
}

// One app per binding. An isolate handles many requests, and the routes are
// stateless, so rebuilding the Hono app on every request is wasted work. Keyed
// by the binding object because `env` itself is not guaranteed to be stable.
const apps = new WeakMap<D1Database, App>()

// The failover mailer counts mails in the repository the app uses, so both share one.
function buildApp(env: Env): App {
  const repo = new D1Repository(env.DB)
  const mail = buildMail(env, repo)
  return createApp({
    repo,
    tokenSecret: env.TOKEN_SECRET ?? '',
    mailer: mail.mailer,
    mailProviders: mail.providers,
    ...(env.APP_ORIGIN !== undefined ? { appOrigin: env.APP_ORIGIN } : {}),
  })
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    if (env.TOKEN_SECRET === undefined || env.TOKEN_SECRET === '') {
      return Response.json(
        {
          error: 'TOKEN_SECRET_NOT_CONFIGURED',
          message: 'The Worker is missing its TOKEN_SECRET secret',
        },
        { status: 503 },
      )
    }

    let app = apps.get(env.DB)
    if (app === undefined) {
      app = buildApp(env)
      apps.set(env.DB, app)
    }
    return app.fetch(request, env, ctx)
  },
  /**
   * Separate daily crons keep each job within its D1/provider budget.
   * At 16:00 UTC remind idle turn holders; at 17:00 send the next batch of the
   * queued admin broadcast. It builds the same repository and mailer as
   * `fetch`; there is no request to carry them, so nothing else is shared.
   * `runDailyBroadcast` catches and logs its own errors.
   */
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const repo = new D1Repository(env.DB)
    const mail = buildMail(env, repo)
    if (controller.cron === '0 16 * * *') {
      const result = await runDailyTurnReminders({
        repo,
        mailer: mail.mailer,
        enabled: mail.providers.length > 0,
        ...(env.APP_ORIGIN !== undefined ? { appOrigin: env.APP_ORIGIN } : {}),
      }, new Date(controller.scheduledTime))
      console.log('Daily turn reminders', result)
      return
    }
    const notifications = createNotifications({
      repo,
      mailer: mail.mailer,
      ...(env.APP_ORIGIN !== undefined ? { appOrigin: env.APP_ORIGIN } : {}),
    })
    await runDailyBroadcast(notifications, new Date(controller.scheduledTime))
  },
}
