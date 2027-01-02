/**
 * Cloudflare Worker for playciv.app.
 *
 * Serves the built SPA (`packages/web/dist`) as static assets, and runs the
 * Hono API itself against the D1 binding for every `/api/*` request, so
 * the site stays a single origin with no CORS and no second host. This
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
  CHAT_MESSAGE,
  changedMessage,
  createNotifications,
  expireIdleTables,
  liveSocketGameId,
  runDailyBroadcast,
  runDailyTurnReminders,
} from '@civ/server'

import { GameRoom, ROOM_CHANGED_URL } from './game-room.js'

export { GameRoom }

interface Env {
  /** The built SPA (packages/web/dist), bound in wrangler.jsonc. */
  readonly ASSETS: Fetcher
  /** The D1 database, bound in wrangler.jsonc. */
  readonly DB: D1Database
  /** One room per live game, for its open pages. Without it pages only poll. */
  readonly GAME_ROOMS?: DurableObjectNamespace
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

/** The one address pages are read at: a browser keeps the games saved on the device apart for each address. */
const SITE_ORIGIN = 'https://www.playciv.app'

/**
 * Sends a page asked for at `playciv.app`, or over plain http, on to {@link SITE_ORIGIN}. Only a page being opened: the
 * API and the files of a page already open there are still answered, as a redirect to another origin would break it. A
 * 302, which no browser remembers, so that it can be taken back.
 */
function toSiteOrigin(request: Request, url: URL): Response | undefined {
  const elsewhere = url.hostname === 'playciv.app' || (url.hostname === 'www.playciv.app' && url.protocol === 'http:')
  if (!elsewhere || (request.method !== 'GET' && request.method !== 'HEAD')) return undefined
  const opened = request.headers.get('sec-fetch-mode') === 'navigate' || (request.headers.get('accept') ?? '').includes('text/html')
  return opened ? Response.redirect(`${SITE_ORIGIN}${url.pathname}${url.search}`, 302) : undefined
}

// One app per binding. An isolate handles many requests, and the routes are
// stateless, so rebuilding the Hono app on every request is wasted work. Keyed
// by the binding object because `env` itself is not guaranteed to be stable.
const apps = new WeakMap<D1Database, App>()

const room = (rooms: DurableObjectNamespace, gameId: string): DurableObjectStub => rooms.get(rooms.idFromName(gameId))

/** Passes a message to the pages watching a game. */
async function tell(env: Env, gameId: string, message: string): Promise<void> {
  if (env.GAME_ROOMS === undefined) return
  await room(env.GAME_ROOMS, gameId).fetch(ROOM_CHANGED_URL, { method: 'POST', body: message })
}

/** A page asking to watch a game. Only a live game that is on has a room. */
async function watchGame(request: Request, env: Env, gameId: string): Promise<Response> {
  if (env.GAME_ROOMS === undefined) return new Response('No live sockets here', { status: 404 })
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Expected a WebSocket', { status: 426 })
  }
  if (!await new D1Repository(env.DB).isActiveLiveGame(gameId)) {
    return new Response('No such live game', { status: 404 })
  }
  return room(env.GAME_ROOMS, gameId).fetch(request)
}

// The failover mailer counts mails in the repository the app uses, so both share one.
function buildApp(env: Env): App {
  const repo = new D1Repository(env.DB)
  const mail = buildMail(env, repo)
  return createApp({
    repo,
    tokenSecret: env.TOKEN_SECRET ?? '',
    mailer: mail.mailer,
    mailProviders: mail.providers,
    liveChanges: {
      changed: (gameId, rev) => tell(env, gameId, changedMessage(rev)),
      chatted: (gameId) => tell(env, gameId, CHAT_MESSAGE),
    },
    ...(env.APP_ORIGIN !== undefined ? { appOrigin: env.APP_ORIGIN } : {}),
  })
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    if (!url.pathname.startsWith('/api/')) {
      return toSiteOrigin(request, url) ?? env.ASSETS.fetch(request)
    }

    const watched = liveSocketGameId(url.pathname)
    if (watched !== undefined) return watchGame(request, env, watched)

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
   * Separate crons keep each job within its D1/provider budget.
   * Every ten minutes delete idle live tables that have not started. At
   * 16:00 UTC remind idle turn holders; at 17:00 send the next batch of the
   * queued admin broadcast. It builds the same repository and mailer as
   * `fetch`; there is no request to carry them, so nothing else is shared.
   * `runDailyBroadcast` catches and logs its own errors.
   */
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const repo = new D1Repository(env.DB)
    if (controller.cron === '*/10 * * * *') {
      const deleted = await expireIdleTables({
        repo,
        liveChanges: {
          changed: (gameId, rev) => tell(env, gameId, changedMessage(rev)),
          chatted: (gameId) => tell(env, gameId, CHAT_MESSAGE),
        },
      }, new Date(controller.scheduledTime))
      if (deleted > 0) console.log('Deleted idle live tables', deleted)
      return
    }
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
    if (controller.cron !== '0 17 * * *') {
      console.error('No job for this cron', controller.cron)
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
