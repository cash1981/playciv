/**
 * Notre-Dame: a second research for 6 extra trade, of the same level or lower, once a turn (rulings 226-228, 234, 235).
 */

import { describe, expect, it } from 'vitest'

import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { assistedAvailability, performAssistedAction } from '../src/assisted.js'
import { describeError } from '../src/errors.js'
import type { TechItem } from '../src/item.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'
import { PORCELAIN_TOWER_ASSET_ID } from '../src/wonder-effects.js'

import { withOwnedWonder } from './assisted-fixture.js'
import { withCivilization, withStats } from './culture-advance-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-10-31T10:00:00.000Z'
const OTHERS = [KARANDRAS1, ITCHI, CHUL]
const NOTRE_DAME = 'wonders/notredame'

const me = (state: GameState): Playerhand => {
  const found = findPlayer(state, CASH1981)
  if (found === undefined) throw new Error('no player')
  return found
}

const techOfLevel = (state: GameState, level: number, skip = 0): TechItem => {
  const found = state.techs.filter((tech) => tech.level === level)[skip]
  if (found === undefined) throw new Error(`no level ${level} tech`)
  return found
}

/** The Research phase of turn 1 with the trade given. */
const research = (trade: number): GameState =>
  withStats(unwrap(markPhasesDone(firstCivGame(), { playerId: CASH1981, turnNumber: 1, upToPhase: 'MOVEMENT' })), { trade })

const learn = (state: GameState, tech: TechItem): GameState => unwrap(chooseTech(state, { playerId: CASH1981, techName: tech.name }))

const second = (state: GameState, tech: TechItem, requestId = 'nd-1') =>
  performAssistedAction(state, {
    playerId: CASH1981,
    action: 'notreDameResearch',
    requestId,
    at: AT,
    payload: { techName: tech.name },
  })

const status = (state: GameState) => assistedAvailability(state, CASH1981, 'notreDameResearch')
const view = (state: GameState) => toPlayerView(state, CASH1981).you?.notreDame

function undoByVote(state: GameState, requestId: string): GameState {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  for (const playerId of OTHERS) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return next
}

describe('Notre-Dame', () => {
  it('is not offered without the wonder, and an opponent sees nothing of it', () => {
    const state = learn(research(30), techOfLevel(firstCivGame(), 2))
    expect(view(state)).toBeNull()
    expect(status(state).status).toBe('not-owned')
    expect(toPlayerView(withOwnedWonder(state, NOTRE_DAME), KARANDRAS1).you?.notreDame).toBeNull()
  })

  it('needs a tech researched this turn and the trade for it plus 6', () => {
    const first = techOfLevel(firstCivGame(), 2)
    const none = withOwnedWonder(research(30), NOTRE_DAME)
    expect(view(none)).toMatchObject({ status: 'unavailable' })

    const short = withOwnedWonder(learn(research(16), first), NOTRE_DAME)
    expect(view(short)?.reason).toContain('17 in all')
    expect(status(short).status).toBe('unavailable')

    const enough = withOwnedWonder(learn(research(17), first), NOTRE_DAME)
    expect(view(enough)).toMatchObject({ status: 'ready', maxLevel: 2, tradeNeeded: 17 })
  })

  it('learns a second tech of the same or a lower level, once, and an undo takes it off', () => {
    const first = techOfLevel(firstCivGame(), 2)
    const state = withOwnedWonder(learn(research(17), first), NOTRE_DAME)
    const lower = techOfLevel(state, 1)
    const done = unwrap(second(state, lower))
    expect(me(done).techsChosen.map((tech) => tech.name)).toContain(lower.name)
    expect(me(done).researchTurns[lower.name]).toBe(me(done).researchTurns[first.name])
    expect(done.log.some((line) => line.publicLog === 'cash1981 spent 6 extra trade with Notre-Dame to research a second tech')).toBe(true)
    expect(status(done).status).toBe('used')
    expect(describeError(unwrapErr(second(done, techOfLevel(state, 1, 1), 'nd-2')))).toContain('already been used')

    const undone = undoByVote(done, 'nd-1')
    expect(me(undone).techsChosen.map((tech) => tech.name)).not.toContain(lower.name)
    expect(status(undone).status).toBe('ready')
  })

  it('refuses a higher level, a tech already chosen and an unknown tech', () => {
    const first = techOfLevel(firstCivGame(), 2)
    const state = withOwnedWonder(learn(research(30), first), NOTRE_DAME)
    expect(describeError(unwrapErr(second(state, techOfLevel(state, 3))))).toContain('level 2 or lower')
    expect(describeError(unwrapErr(second(state, first)))).toContain('already chosen')
    expect(unwrapErr(second(state, { ...first, name: 'No Such Tech' }))).toBeDefined()
  })

  it('counts the discount of the Japanese and the Porcelain Tower for the first research only', () => {
    const first = techOfLevel(firstCivGame(), 3)
    const japanese = withCivilization(learn(research(13 + 6), first), 'Japanese')
    const owned = withOwnedWonder(japanese, NOTRE_DAME)
    expect(view(owned)).toMatchObject({ status: 'ready', tradeNeeded: 19 })
    const porcelain = withOwnedWonder(owned, PORCELAIN_TOWER_ASSET_ID)
    expect(view(porcelain)).toMatchObject({ status: 'ready', tradeNeeded: 14 })
    const tooLittle = withOwnedWonder(withOwnedWonder(withStats(learn(research(16), first), { trade: 10 }), NOTRE_DAME), PORCELAIN_TOWER_ASSET_ID)
    expect(view(tooLittle)?.status).toBe('unavailable')
  })

  it('cannot be undone once the tech is revealed', () => {
    const first = techOfLevel(firstCivGame(), 2)
    const state = withOwnedWonder(learn(research(17), first), NOTRE_DAME)
    const lower = techOfLevel(state, 1)
    const done = unwrap(second(state, lower))
    const revealed = unwrap(revealTech(done, { playerId: CASH1981, techName: lower.name }))
    const entry = revealed.log.find((candidate) => candidate.assistedActionId === 'nd-1')
    if (entry === undefined) throw new Error('no log line')
    let next = unwrap(initiateUndo(revealed, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of OTHERS.slice(0, -1)) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
    const last = OTHERS.at(-1) ?? CHUL
    expect(vote(next, { logId: entry.id, playerId: last, vote: true, at: AT }).ok).toBe(false)
  })
})
