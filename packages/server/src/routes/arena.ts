/**
 * Battle arena routes — issue #63.
 *
 * All routes require authentication. The arena state is fully public (both
 * sides see everything once placed). `rev` is supplied by the client on
 * writes so concurrent edits can be detected with a 409 Conflict.
 */

import type { ArenaStatKey } from '@civ/engine'
import {
  chineseSaveAction,
  endBattleAction,
  endBattleTurn,
  initiateBattle,
  killArenaUnit,
  moveArenaUnit,
  placeUnitInArena,
  returnArenaUnitToHand,
  rotateArenaUnit,
  setArenaUnitStat,
  sunTzuPass,
  healUnits,
  techWound,
  zhukovWound,
  undoEndBattle,
} from '@civ/engine'

import type { App } from '../app.js'
import type { AppContext } from '../context.js'
import {
  applyToGame,
  asRecord,
  authenticateWith,
  currentPlayer,
  optionalNumber,
  requireString,
} from '../context.js'
import { sendError } from '../errors.js'

/** `targets` of a wound or heal assignment; `undefined` when it is not a list of `{ arenaUnitId, wounds }`. */
function woundTargets(body: ReturnType<typeof asRecord>): { arenaUnitId: string; wounds: number }[] | undefined {
  const list = body['targets']
  if (!Array.isArray(list)) return undefined
  const targets = list.map((entry: unknown) => {
    const record = asRecord(entry)
    const arenaUnitId = requireString(record, 'arenaUnitId')
    const wounds = optionalNumber(record, 'wounds')
    return arenaUnitId === undefined || wounds === undefined ? undefined : { arenaUnitId, wounds }
  })
  return targets.every((target) => target !== undefined) ? targets : undefined
}

export function registerArenaRoutes(app: App, context: AppContext): void {
  const auth = authenticateWith(context)

  /**
   * Initiate a battle. Body: `{ opponentId: string | 'barbarians', rev: number }`.
   * The caller becomes the attacker. Barbarians are initiated by sending
   * `opponentId: 'barbarians'`.
   */
  app.post('/api/games/:gameId/battle/arena/initiate', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const opponentId = requireString(body, 'opponentId')
    const clientRev = optionalNumber(body, 'rev')

    if (opponentId === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'opponentId is required')
    }

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        initiateBattle(state, {
          initiatorId: currentPlayer(c).id,
          opponentId,
        }),
      clientRev,
    )
  })

  /**
   * Place a unit from the battlehand (or barbarian list) into the arena.
   * Body: `{ unitId, side, position, attack, health, rev }`.
   */
  app.post('/api/games/:gameId/battle/arena/place', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))

    const unitId = requireString(body, 'unitId')
    const sideRaw = requireString(body, 'side')
    const position = optionalNumber(body, 'position')
    const attack = optionalNumber(body, 'attack')
    const health = optionalNumber(body, 'health')
    const clientRev = optionalNumber(body, 'rev')

    if (unitId === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'unitId is required')
    }
    if (sideRaw !== 'attacker' && sideRaw !== 'defender') {
      return sendError(c, 400, 'BAD_REQUEST', 'side must be "attacker" or "defender"')
    }
    if (position === undefined || !Number.isInteger(position) || position < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'position must be a non-negative integer')
    }
    if (attack === undefined || !Number.isInteger(attack) || attack < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'attack must be a non-negative integer')
    }
    if (health === undefined || !Number.isInteger(health) || health < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'health must be a non-negative integer')
    }

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        placeUnitInArena(state, {
          playerId: currentPlayer(c).id,
          unitId,
          side: sideRaw,
          position,
          attack,
          health,
        }),
      clientRev,
    )
  })

  /**
   * Update the attack or health of an arena unit.
   * Body: `{ key: 'attack' | 'health', value: number, rev: number }`.
   * Any game member may call this; the change is logged.
   */
  app.patch('/api/games/:gameId/battle/arena/:arenaUnitId', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const arenaUnitId = c.req.param('arenaUnitId')
    const body = asRecord(await c.req.json().catch(() => ({})))

    const keyRaw = requireString(body, 'key')
    const value = optionalNumber(body, 'value')
    const clientRev = optionalNumber(body, 'rev')

    if (keyRaw !== 'attack' && keyRaw !== 'health') {
      return sendError(c, 400, 'BAD_REQUEST', 'key must be "attack" or "health"')
    }
    if (value === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'value is required')
    }

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        setArenaUnitStat(state, {
          playerId: currentPlayer(c).id,
          arenaUnitId,
          key: keyRaw as ArenaStatKey,
          value,
        }),
      clientRev,
    )
  })

  /**
   * Move an already-placed unit to a different front on the same side.
   * Body: `{ position: number, rev: number }`.
   */
  app.post('/api/games/:gameId/battle/arena/:arenaUnitId/move', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const arenaUnitId = c.req.param('arenaUnitId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const position = optionalNumber(body, 'position')
    const clientRev = optionalNumber(body, 'rev')

    if (position === undefined || !Number.isInteger(position) || position < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'position must be a non-negative integer')
    }

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        moveArenaUnit(state, {
          playerId: currentPlayer(c).id,
          arenaUnitId,
          position,
        }),
      clientRev,
    )
  })

  /**
   * Pull a placed unit back out of the arena, undoing the placement — the "x"
   * button. Body: `{ rev: number }`.
   */
  app.post('/api/games/:gameId/battle/arena/:arenaUnitId/return', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const arenaUnitId = c.req.param('arenaUnitId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        returnArenaUnitToHand(state, {
          playerId: currentPlayer(c).id,
          arenaUnitId,
        }),
      clientRev,
    )
  })

  /**
   * Toggle `killed` on an arena unit. Body: `{ rev: number }`.
   * Undoable — call again to un-kill. The source card is only actually
   * discarded when the battle ends with the unit still marked killed.
   */
  app.post('/api/games/:gameId/battle/arena/:arenaUnitId/kill', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const arenaUnitId = c.req.param('arenaUnitId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        killArenaUnit(state, {
          playerId: currentPlayer(c).id,
          arenaUnitId,
        }),
      clientRev,
    )
  })

  /**
   * Rotate an arena unit's card 90°. Body: `{ rev: number }`.
   * Cosmetic — cycles which printed unit level reads right-side up. Any game
   * member may call this, same as the attack/health edit above.
   */
  app.post('/api/games/:gameId/battle/arena/:arenaUnitId/rotate', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const arenaUnitId = c.req.param('arenaUnitId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        rotateArenaUnit(state, {
          playerId: currentPlayer(c).id,
          arenaUnitId,
        }),
      clientRev,
    )
  })

  /**
   * End the current battle turn, flipping it to the other side.
   * Body: `{ rev: number }`.
   */
  app.post('/api/games/:gameId/battle/arena/turn/end', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')
    const player = currentPlayer(c)

    return applyToGame(
      context,
      c,
      gameId,
      (state) => endBattleTurn(state, { playerId: player.id }),
      clientRev,
      {
        after: ({ after }) =>
          context.notifications.battleTurnChanged(after, player.id),
      },
    )
  })

  /**
   * Sun Tzu: spend 3 trade to pass the battle turn, once per battle. Body: `{ rev: number }`.
   */
  app.post('/api/games/:gameId/battle/arena/sun-tzu', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')
    const player = currentPlayer(c)

    return applyToGame(
      context,
      c,
      gameId,
      (state) => sunTzuPass(state, { playerId: player.id }),
      clientRev,
      {
        after: ({ after }) =>
          context.notifications.battleTurnChanged(after, player.id),
      },
    )
  })

  /**
   * Georgy Zhukov: deal one of the wounds earned by a killed unit to an enemy unit.
   * Body: `{ arenaUnitId: string, rev: number }`.
   */
  app.post('/api/games/:gameId/battle/arena/zhukov', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')
    const arenaUnitId = requireString(body, 'arenaUnitId')
    if (arenaUnitId === undefined) return sendError(c, 400, 'BAD_REQUEST', 'arenaUnitId is required')
    const player = currentPlayer(c)

    return applyToGame(
      context,
      c,
      gameId,
      (state) => zhukovWound(state, { playerId: player.id, arenaUnitId }),
      clientRev,
    )
  })

  /**
   * Mathematics and Ballistics: assign the wounds paid for with Iron to enemy units, all in one go.
   * Body: `{ tech: 'Mathematics' | 'Ballistics', targets: { arenaUnitId: string, wounds: number }[], rev: number }`.
   */
  app.post('/api/games/:gameId/battle/arena/tech-wound', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')
    const tech = requireString(body, 'tech')
    if (tech === undefined) return sendError(c, 400, 'BAD_REQUEST', 'tech is required')
    const targets = woundTargets(body)
    if (targets === undefined) return sendError(c, 400, 'BAD_REQUEST', 'targets must be a list of arenaUnitId and wounds')
    const player = currentPlayer(c)

    return applyToGame(context, c, gameId, (state) => techWound(state, { playerId: player.id, tech, targets }), clientRev)
  })

  /**
   * Animal Husbandry: heal the wounds its button owes on the player's own units, all in one go.
   * Body: `{ tech: 'Animal Husbandry', targets: { arenaUnitId: string, wounds: number }[], rev: number }`.
   */
  app.post('/api/games/:gameId/battle/arena/heal', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')
    const tech = requireString(body, 'tech')
    if (tech === undefined) return sendError(c, 400, 'BAD_REQUEST', 'tech is required')
    const targets = woundTargets(body)
    if (targets === undefined) return sendError(c, 400, 'BAD_REQUEST', 'targets must be a list of arenaUnitId and wounds')
    const player = currentPlayer(c)

    return applyToGame(context, c, gameId, (state) => healUnits(state, { playerId: player.id, tech, targets }), clientRev)
  })

  /**
   * End the battle entirely. Body: `{ rev: number }`.
   * Clears the arena, resets `inBattle` on all involved units and discards the killed units' cards.
   * If no battle is active, falls back to clearing `inBattle` on the
   * caller's own hand (the existing standalone behaviour).
   */
  app.post('/api/games/:gameId/battle/arena/end', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')

    return applyToGame(
      context,
      c,
      gameId,
      (state) => endBattleAction(state, { playerId: currentPlayer(c).id, at: new Date().toISOString() }),
      clientRev,
    )
  })

  /**
   * The Chinese save one of their killed units after the battle: its card goes from the discard pile back to the hand.
   * Body: `{ rev: number, arenaUnitId: string }`, an id from `you.chineseSave`.
   */
  app.post('/api/games/:gameId/battle/arena/chinese-save', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')
    const arenaUnitId = requireString(body, 'arenaUnitId')
    if (arenaUnitId === undefined) return sendError(c, 400, 'BAD_REQUEST', 'arenaUnitId is required')

    return applyToGame(context, c, gameId, (state) => chineseSaveAction(state, { playerId: currentPlayer(c).id, arenaUnitId }), clientRev)
  })

  /**
   * Take back "End battle". Body: `{ rev: number }`. Only the player who ended
   * the battle may do it, and only until a new battle is initiated. No mail:
   * the battle is back where it was, nobody needs telling.
   */
  app.post('/api/games/:gameId/battle/arena/end/undo', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = optionalNumber(body, 'rev')

    return applyToGame(
      context,
      c,
      gameId,
      (state) => undoEndBattle(state, { playerId: currentPlayer(c).id, at: new Date().toISOString() }),
      clientRev,
    )
  })
}
