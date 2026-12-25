/**
 * Port of `resource/AuthResource.java`.
 *
 * `/newpassword` and `/verify/{token}` (issue #37) use a signed, expiring link
 * instead of Java's `verify/{playerId}` and its plaintext `Player.newPassword`.
 * See `docs/agents/decisions.md` ("Accounts, mail and ratings").
 */

import type { App } from '../app.js'
import { hashPassword, isSecurityAnswer, needsUpgrade, newId, verifyPassword } from '../auth.js'
import { decodeBase64, parseAvatarDataUrl } from '../avatar.js'
import type { AppContext } from '../context.js'
import { asRecord, authenticateWith, currentPlayer, requireString } from '../context.js'
import { sendError } from '../errors.js'
import { PLAUSIBLE_EMAIL } from '../notifications.js'
import type { StoredPlayer } from '../store/types.js'

/** The same shape the old client's `ng-pattern` accepted. */
const EMAIL_SHAPE = /\S+@\S+\.\S+/

const INVALID_RESET_HTML =
  '<html>This password reset link is invalid or has expired. ' +
  'Please request a new one.</html>'

/** Bounds for user profile fields (issue #124). */
export const PROFILE_NAME_MAX = 80
export const PROFILE_BIO_MAX = 500
const PROFILE_EMAIL_MAX = 254

/** The player as the client sees it. The password hash never leaves the server. */
export interface PlayerDto {
  readonly id: string
  readonly username: string
  readonly email: string | null
  readonly role: 'user' | 'admin'
  readonly disabled: boolean
  /** Opted out of notification email. Set through the unsubscribe link or profile page. */
  readonly disableEmail: boolean
  /** Opted in to emails when a new public game is created (issue #124). */
  readonly notifyNewGames: boolean
  /** Display name; defaults to `username` when unset. */
  readonly name: string
  /** Optional bio text. */
  readonly bio: string
  /** Versioned URL for the player's avatar image, or `null` when unset. */
  readonly avatarUrl: string | null
}

export const toPlayerDto = (player: StoredPlayer): PlayerDto => ({
  id: player.id,
  username: player.username,
  email: player.email,
  role: player.role ?? 'user',
  disabled: player.disabled === true,
  disableEmail: player.disableEmail === true,
  notifyNewGames: player.notifyNewGames === true,
  name: player.name ?? player.username,
  bio: player.bio ?? '',
  avatarUrl:
    player.avatarUpdatedAt !== undefined && player.avatarUpdatedAt !== null
      ? `/api/players/${encodeURIComponent(player.id)}/avatar?v=${encodeURIComponent(player.avatarUpdatedAt)}`
      : null,
})

export function registerAuthRoutes(app: App, context: AppContext): void {
  const authenticate = authenticateWith(context)

  app.post('/api/auth/register', async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const username = requireString(body, 'username')
    const password = requireString(body, 'password')
    const email = requireString(body, 'email') ?? null

    if (username === undefined || password === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'username and password are required')
    }
    // The same limits as a rename (#124): a name is shown on one line, in pages and in mail
    if (/[\r\n]/.test(username)) {
      return sendError(c, 400, 'BAD_REQUEST', 'username must be a single line')
    }
    if (username.length > PROFILE_NAME_MAX) {
      return sendError(c, 400, 'BAD_REQUEST', `username must be at most ${PROFILE_NAME_MAX} characters`)
    }
    if (password.length < 4) {
      return sendError(c, 400, 'BAD_REQUEST', 'password must be at least 4 characters')
    }

    // Issue #40: the old gate lived only in the AngularJS client, so a direct
    // POST skipped it. Old client: growl.error('Wrong answer to the security
    // question')
    if (!isSecurityAnswer(body['securityAnswer'])) {
      return sendError(c, 400, 'WRONG_SECURITY_ANSWER', 'Wrong answer to the security question')
    }

    // Java: PlayerExistException, which became a 409 Conflict
    // In this order: a rename that lands between the two checks has already reserved the name it left
    if (
      (await context.repo.findPlayerByUsername(username)) !== undefined ||
      (await context.repo.isUsernameReserved(username))
    ) {
      return sendError(c, 409, 'PLAYER_EXISTS', `Username ${username} is taken`)
    }

    const player: StoredPlayer = {
      id: newId(),
      username,
      email,
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString(),
      role: 'user',
      disabled: false,
    }
    await context.repo.createPlayer(player)

    return c.json(
      {
        token: context.tokens.sign(player.id),
        player: toPlayerDto(player),
      },
      201,
    )
  })

  app.post('/api/auth/login', async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const username = requireString(body, 'username')
    const password = requireString(body, 'password')

    if (username === undefined || password === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'username and password are required')
    }

    const player = await context.repo.findPlayerByUsername(username)
    // Check the password either way, so the timing does not reveal whether
    // the user exists
    const stored = player?.passwordHash ?? (await hashPassword('placeholder'))
    const valid = await verifyPassword(password, stored)

    if (player === undefined || !valid) {
      return sendError(c, 401, 'UNAUTHORIZED', 'Wrong username or password')
    }

    if (player.disabled === true) {
      return sendError(c, 403, 'ACCOUNT_DISABLED', 'This account is disabled')
    }

    // Old `playciv` accounts still carry an unsalted SHA-1 hash. Upgrade it to
    // scrypt now that we have the plaintext password, without ever failing the
    // login on a write error.
    if (needsUpgrade(player.passwordHash)) {
      try {
        await context.repo.updatePlayerPassword(player.id, await hashPassword(password))
      } catch (error) {
        console.warn('Failed to upgrade legacy password hash', error)
      }
    }

    return c.json({
      token: context.tokens.sign(player.id, undefined, player.sessionVersion),
      player: toPlayerDto(player),
    })
  })

  /** Java: `/register/check/username`. */
  app.get('/api/auth/username-available', async (c) => {
    const username = c.req.query('username')
    if (typeof username !== 'string' || username.trim() === '') {
      return sendError(c, 400, 'BAD_REQUEST', 'username query parameter is required')
    }
    const existing = await context.repo.findPlayerByUsername(username)
    return c.json({ available: existing === undefined && !(await context.repo.isUsernameReserved(username)) })
  })

  app.get('/api/auth/me', authenticate, async (c) => c.json(toPlayerDto(currentPlayer(c))))

  /**
   * Updates the signed-in player's own profile and notification preferences
   * (issue #124). Account identity and privilege fields are ignored.
   */
  app.patch('/api/auth/me', authenticate, async (c) => {
    const me = currentPlayer(c)
    const body = asRecord(await c.req.json().catch(() => ({})))
    const changes: {
      name?: string | null
      bio?: string | null
      notifyNewGames?: boolean
      disableEmail?: boolean
    } = {}
    let hasChanges = false

    if (Object.hasOwn(body, 'name')) {
      const rawName = body['name']
      if (typeof rawName !== 'string') {
        return sendError(c, 400, 'BAD_REQUEST', 'name must be a string')
      }
      const trimmed = rawName.trim()
      if (/[\r\n]/.test(trimmed)) {
        return sendError(c, 400, 'BAD_REQUEST', 'name must be a single line')
      }
      if (trimmed.length > PROFILE_NAME_MAX) {
        return sendError(c, 400, 'BAD_REQUEST', `name must be at most ${PROFILE_NAME_MAX} characters`)
      }
      changes.name = trimmed === '' || trimmed === me.username ? null : trimmed
      hasChanges = true
    }

    if (Object.hasOwn(body, 'bio')) {
      const rawBio = body['bio']
      if (typeof rawBio !== 'string') {
        return sendError(c, 400, 'BAD_REQUEST', 'bio must be a string')
      }
      const normalized = rawBio.replace(/\r\n?/g, '\n').trim()
      if (normalized.length > PROFILE_BIO_MAX) {
        return sendError(c, 400, 'BAD_REQUEST', `bio must be at most ${PROFILE_BIO_MAX} characters`)
      }
      changes.bio = normalized === '' ? null : normalized
      hasChanges = true
    }

    if (Object.hasOwn(body, 'notifyNewGames')) {
      const value = body['notifyNewGames']
      if (typeof value !== 'boolean') {
        return sendError(c, 400, 'BAD_REQUEST', 'notifyNewGames must be a boolean')
      }
      changes.notifyNewGames = value
      hasChanges = true
    }

    if (Object.hasOwn(body, 'disableEmail')) {
      const value = body['disableEmail']
      if (typeof value !== 'boolean') {
        return sendError(c, 400, 'BAD_REQUEST', 'disableEmail must be a boolean')
      }
      changes.disableEmail = value
      hasChanges = true
    }

    if (!hasChanges) {
      return c.json(toPlayerDto(me))
    }

    const updated = await context.repo.updatePlayer(me.id, changes)
    if (updated === undefined) {
      return sendError(c, 404, 'USER_NOT_FOUND', 'Account not found')
    }
    return c.json(toPlayerDto(updated))
  })

  app.put('/api/auth/me/avatar', authenticate, async (c) => {
    const me = currentPlayer(c)
    const body = asRecord(await c.req.json().catch(() => ({})))
    const dataUrl = body['dataUrl']
    if (typeof dataUrl !== 'string') {
      return sendError(c, 400, 'BAD_REQUEST', 'dataUrl is required')
    }

    const parsed = parseAvatarDataUrl(dataUrl)
    if (!parsed.ok) {
      return sendError(c, 400, 'BAD_REQUEST', parsed.message)
    }

    const updated = await context.repo.savePlayerAvatar({
      playerId: me.id,
      contentType: parsed.contentType,
      data: parsed.data,
      updatedAt: `${context.now().toISOString()}-${newId().slice(0, 8)}`,
    })
    if (updated === undefined) {
      return sendError(c, 404, 'USER_NOT_FOUND', 'Account not found')
    }
    return c.json(toPlayerDto(updated))
  })

  app.delete('/api/auth/me/avatar', authenticate, async (c) => {
    const me = currentPlayer(c)
    const updated = await context.repo.deletePlayerAvatar(me.id)
    if (updated === undefined) {
      return sendError(c, 404, 'USER_NOT_FOUND', 'Account not found')
    }
    return c.json(toPlayerDto(updated))
  })

  app.get('/api/players/:playerId/avatar', async (c) => {
    const playerId = c.req.param('playerId')
    const player = await context.repo.findPlayerById(playerId)
    if (player === undefined || player.disabled === true) {
      return c.body(null, 404)
    }
    const avatar = await context.repo.findPlayerAvatar(playerId)
    if (avatar === undefined) {
      return c.body(null, 404)
    }

    const bytes = decodeBase64(avatar.data)
    const isCurrentVersion = c.req.query('v') === avatar.updatedAt
    return new Response(bytes, {
      status: 200,
      headers: {
        'content-type': avatar.contentType,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'",
        // Versioned URLs are immutable; old CDN entries may linger briefly after deletion or disable.
        'cache-control': isCurrentVersion
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=60',
      },
    })
  })

  app.put('/api/auth/me/username', authenticate, async (c) => {
    const me = currentPlayer(c)
    const body = asRecord(await c.req.json().catch(() => ({})))
    const rawUsername = body['username']
    const currentPassword = body['currentPassword']

    if (typeof currentPassword !== 'string' || currentPassword === '') {
      return sendError(c, 400, 'BAD_REQUEST', 'currentPassword is required')
    }
    if (typeof rawUsername !== 'string') {
      return sendError(c, 400, 'BAD_REQUEST', 'username must be a string')
    }
    const trimmed = rawUsername.trim()
    if (trimmed === '') {
      return sendError(c, 400, 'BAD_REQUEST', 'username must not be empty')
    }
    if (/[\r\n]/.test(trimmed)) {
      return sendError(c, 400, 'BAD_REQUEST', 'username must be a single line')
    }
    if (trimmed.length > PROFILE_NAME_MAX) {
      return sendError(c, 400, 'BAD_REQUEST', `username must be at most ${PROFILE_NAME_MAX} characters`)
    }
    if (trimmed.toLowerCase() === 'admin' && me.role !== 'admin') {
      return sendError(c, 400, 'BAD_REQUEST', 'Username "admin" is reserved')
    }
    if (!(await verifyPassword(currentPassword, me.passwordHash))) {
      return sendError(c, 403, 'INVALID_PASSWORD', 'Current password is incorrect')
    }

    const renamed = await context.repo.renamePlayer(me.id, trimmed)
    if (renamed.status === 'conflict') {
      return sendError(c, 409, 'USERNAME_TAKEN', `Username ${trimmed} is already in use`)
    }
    if (renamed.status === 'not-found') {
      return sendError(c, 404, 'USER_NOT_FOUND', 'Account not found')
    }
    return c.json(toPlayerDto(renamed.player))
  })

  app.put('/api/auth/me/email', authenticate, async (c) => {
    const me = currentPlayer(c)
    const body = asRecord(await c.req.json().catch(() => ({})))
    const rawEmail = body['email']
    const currentPassword = body['currentPassword']

    if (typeof currentPassword !== 'string' || currentPassword === '') {
      return sendError(c, 400, 'BAD_REQUEST', 'currentPassword is required')
    }
    if (typeof rawEmail !== 'string') {
      return sendError(c, 400, 'BAD_REQUEST', 'email must be a string')
    }
    const trimmed = rawEmail.trim()
    if (trimmed !== '' && (trimmed.length > PROFILE_EMAIL_MAX || !PLAUSIBLE_EMAIL.test(trimmed))) {
      return sendError(c, 400, 'BAD_REQUEST', 'email is not a valid address')
    }
    if (!(await verifyPassword(currentPassword, me.passwordHash))) {
      return sendError(c, 403, 'INVALID_PASSWORD', 'Current password is incorrect')
    }

    const updated = await context.repo.updatePlayer(me.id, { email: trimmed === '' ? null : trimmed })
    if (updated === undefined) {
      return sendError(c, 404, 'USER_NOT_FOUND', 'Account not found')
    }
    return c.json(toPlayerDto(updated))
  })

  app.put('/api/auth/me/password', authenticate, async (c) => {
    const me = currentPlayer(c)
    const body = asRecord(await c.req.json().catch(() => ({})))
    const currentPassword = body['currentPassword']
    const newPassword = body['newPassword']

    if (typeof currentPassword !== 'string' || currentPassword === '') {
      return sendError(c, 400, 'BAD_REQUEST', 'currentPassword is required')
    }
    if (typeof newPassword !== 'string') {
      return sendError(c, 400, 'BAD_REQUEST', 'newPassword must be a string')
    }
    if (newPassword.length < 4) {
      return sendError(c, 400, 'BAD_REQUEST', 'password must be at least 4 characters')
    }
    if (!(await verifyPassword(currentPassword, me.passwordHash))) {
      return sendError(c, 403, 'INVALID_PASSWORD', 'Current password is incorrect')
    }

    const passwordHash = await hashPassword(newPassword)
    // Signs out every session, then gives this one a new token so that the player changing it stays signed in
    await context.repo.updatePlayerPassword(me.id, passwordHash, { endSessions: true })
    const updated = await context.repo.findPlayerById(me.id)
    return c.json({ ok: true, token: context.tokens.sign(me.id, undefined, updated?.sessionVersion) })
  })

  /**
   * Java `AuthResource.newPassword` / `PlayerAction.newPassword(ForgotpassDTO)`.
   *
   * The link carries a signed hash of the wanted password instead of Java's
   * plaintext `Player.newPassword`, and it expires. A known and an unknown
   * address answer identically, so the endpoint cannot be used to enumerate
   * accounts (Java answered 404 for an unknown email).
   */
  app.put('/api/auth/newpassword', async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const email = requireString(body, 'email')
    const newpassword = requireString(body, 'newpassword')

    if (email === undefined || newpassword === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'email and newpassword are required')
    }
    if (!EMAIL_SHAPE.test(email)) {
      return sendError(c, 400, 'BAD_REQUEST', 'email is not a valid address')
    }
    if (newpassword.length < 4) {
      return sendError(c, 400, 'BAD_REQUEST', 'password must be at least 4 characters')
    }

    const wanted = email.trim().toLowerCase()
    // Addresses are not verified, so several accounts can carry one: the mail has a named link for each, and none of
    // them can take the reset away from another
    const accounts = (await context.repo.allPlayers()).filter(
      (candidate) => candidate.email !== null && candidate.email.toLowerCase() === wanted,
    )

    if (accounts.length > 0) {
      const passwordHash = await hashPassword(newpassword)
      await context.notifications.passwordReset(
        accounts[0]?.email ?? wanted,
        accounts.map((account) => ({
          username: account.username,
          link: `${context.appOrigin}/api/auth/verify/${context.resetTokens.sign({ playerId: account.id, passwordHash })}`,
        })),
      )
    }

    // Deliberately the same answer either way.
    return c.json({ ok: true })
  })

  /**
   * Java `AuthResource.verifyPassword`. The token carries the hash to install,
   * so there is no stored pending password to consume.
   */
  app.get('/api/auth/verify/:token', async (c) => {
    const payload = context.resetTokens.verify(c.req.param('token'))
    if (payload === undefined) {
      return c.html(INVALID_RESET_HTML, 404)
    }

    const player = await context.repo.findPlayerById(payload.playerId)
    if (player === undefined) {
      return c.html(INVALID_RESET_HTML, 404)
    }

    await context.repo.updatePlayerPassword(payload.playerId, payload.passwordHash, { endSessions: true })
    // Java's confirmation page, on our own origin.
    return c.html(
      '<html>Your password was correctly changed. ' +
        `<a href="${context.appOrigin}">Try to login again </a></html>`,
    )
  })
}
