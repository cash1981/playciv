/**
 * Issue #352: Migrants, Colonists and Immigrants in City Management switch one / up to 2 / up to 3 of the player's social
 * policies (W&W p. 10): flip a policy to its reverse side, or swap it for a card not in use. The whole switch is one action
 * (ruling 290), public, and the new policies are revealed at once. Undo and cancel put the old policies back.
 */

import { describe, expect, it } from 'vitest'

import { removePiece } from '../src/actions/board.js'
import { chooseSocialPolicy, revealSocialPolicy } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { applyCancellation } from '../src/cancellation.js'
import { ownCityPieces } from '../src/city-founding.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'
import { toPlayerView, withPlayer } from '../src/state.js'

import { player, withCardInHand } from './assisted-fixture.js'
import { CASH1981 as A, KARANDRAS1 as B, CHUL as D, firstCivGame } from './fixture.js'
import { put } from './sot-fixture.js'

const CITY = 'cities/redcity2'
const AT = '2026-12-11T10:00:00.000Z'

// The four physical cards of the catalogue: Rationalism/Patronage, Natural/Organized Religion, Expansionism/Urban Development
// (sic: the spelling of the data) and Pacifism/Military Tradition.

interface Options {
  /** Adopted by the player, in order. */
  readonly policies: readonly string[]
  /** Which of them are revealed; the others stay hidden. */
  readonly revealed?: readonly string[]
  /** Built cities, one policy each. Default: as many as the policies. */
  readonly cities?: number
  readonly card?: string
  readonly phase?: 'CM' | 'MOVEMENT'
  readonly government?: Playerhand['government']
}

function scene(options: Options): { readonly state: GameState; readonly itemId: string } {
  let state = firstCivGame()
  const cities = options.cities ?? Math.max(1, options.policies.length)
  for (let index = 0; index < cities; index += 1) state = put(state, A, CITY, 1 + index * 3, 1)
  if (options.government !== undefined) state = withPlayer(state, { ...player(state), government: options.government })
  // The phases are ended first: none can be ended once a policy lies face down
  state = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: options.phase === 'MOVEMENT' ? 'CM' : 'TRADE' }))
  for (const name of options.policies) {
    state = unwrap(chooseSocialPolicy(state, { playerId: A, name }))
    if (options.revealed?.includes(name) === true) state = unwrap(revealSocialPolicy(state, { playerId: A, name }))
  }
  return withCardInHand(state, options.card ?? 'Migrants', A)
}

const play = (state: GameState, itemId: string, switches?: readonly { from: string; to: string }[], requestId = 'req-1') =>
  performAssistedAction(state, {
    playerId: A,
    action: 'playCard',
    requestId,
    at: AT,
    payload: { itemId, targets: [], ...(switches === undefined ? {} : { policySwitches: switches }) },
  })

const reason = (result: ReturnType<typeof play>): string => {
  const error = unwrapErr(result)
  return 'reason' in error ? String(error.reason) : JSON.stringify(error)
}

const names = (state: GameState, playerId = A): string[] => player(state, playerId).socialPolicies.map((policy) => policy.name)
const policyOf = (state: GameState, name: string) => player(state, A).socialPolicies.find((policy) => policy.name === name)
const cardOf = (state: GameState, itemId: string) => playableCardsOf(state, player(state)).find((card) => card.itemId === itemId)

const undoByVote = (state: GameState, requestId = 'req-1'): GameState => {
  const logId = state.assistedActions.find((record) => record.id === requestId)?.logId ?? ''
  let current = unwrap(initiateUndo(state, { logId, playerId: A }))
  for (const voter of state.players.filter((candidate) => candidate.playerId !== A)) {
    current = unwrap(vote(current, { logId, playerId: voter.playerId, vote: true }))
  }
  return current
}
/** The refusal sentences an undo by vote runs into, or an empty list when it goes through. */
const undoRefusals = (state: GameState, requestId = 'req-1'): readonly string[] => {
  const logId = state.assistedActions.find((record) => record.id === requestId)?.logId ?? ''
  const asked = initiateUndo(state, { logId, playerId: A })
  if (!asked.ok) return [JSON.stringify(asked.error)]
  const refusals: string[] = []
  let current = asked.value
  for (const voter of state.players.filter((candidate) => candidate.playerId !== A)) {
    const voted = vote(current, { logId, playerId: voter.playerId, vote: true })
    if (voted.ok) current = voted.value
    else refusals.push(JSON.stringify(voted.error))
  }
  return refusals
}

describe('what the card offers', () => {
  it('offers the held policies with their replacements in City Management, and only there', () => {
    const { state, itemId } = scene({ policies: ['Rationalism', 'Natural Religion'], revealed: ['Natural Religion'] })
    const card = cardOf(state, itemId)
    expect(card?.status).toBe('ready')
    expect(card?.policySwitch?.max).toBe(1)
    // The reverse side first, then both sides of the card not in use at all (Expansionism/Urban Development and Pacifism/Military Tradition)
    expect(card?.policySwitch?.held).toEqual([
      { name: 'Rationalism', hidden: true, replacements: ['Patronage', 'Expansionism', 'Pacifism', 'Urban Development', 'Military Tradition'] },
      { name: 'Natural Religion', hidden: false, replacements: ['Organized Religion', 'Expansionism', 'Pacifism', 'Urban Development', 'Military Tradition'] },
    ])
    expect(card?.automatic).toContain('switches one of your social policies')
    expect(card?.mapMove ?? null).toBeNull()

    const moving = scene({ policies: ['Rationalism'], phase: 'MOVEMENT' })
    const movement = cardOf(moving.state, moving.itemId)
    expect(movement?.policySwitch ?? null).toBeNull()
    expect(movement?.mapMove).toEqual({ kind: 'one', allowance: 2 })
  })

  it.each([['Migrants', 1], ['Colonists', 2], ['Immigrants', 3]])('%s switches up to %i', (name, max) => {
    const { state, itemId } = scene({ policies: ['Rationalism'], card: name })
    expect(cardOf(state, itemId)?.policySwitch?.max).toBe(max)
  })

  it('is not playable with no policy, with a reason', () => {
    const { state, itemId } = scene({ policies: [], cities: 1 })
    expect(cardOf(state, itemId)).toMatchObject({ status: 'unavailable' })
    expect(cardOf(state, itemId)?.reason).toContain('hold no social policy')
    expect(reason(play(state, itemId, [{ from: 'Rationalism', to: 'Patronage' }]))).toContain('hold no social policy')
  })

  it('is not playable while the player holds more policies than the cities allow', () => {
    const { state, itemId } = scene({ policies: ['Rationalism', 'Natural Religion'] })
    const city = ownCityPieces(state, player(state))[0]
    if (city === undefined) throw new Error('no city')
    const lost = unwrap(removePiece(state, { playerId: A, pieceId: city.id }))
    expect(cardOf(lost, itemId)?.status).toBe('unavailable')
    expect(cardOf(lost, itemId)?.reason).toContain('Return one by hand')
    expect(reason(play(lost, itemId, [{ from: 'Rationalism', to: 'Patronage' }]))).toContain('Return one by hand')
  })
})

describe('the switch', () => {
  it('Migrants flips a hidden policy: the new one is revealed, the old one gone, the card discarded, one public line', () => {
    const { state, itemId } = scene({ policies: ['Rationalism'] })
    const done = unwrap(play(state, itemId, [{ from: 'Rationalism', to: 'Patronage' }]))
    expect(names(done)).toEqual(['Patronage'])
    expect(policyOf(done, 'Patronage')?.hidden).toBe(false)
    expect(policyOf(done, 'Patronage')?.itemNumber).toBeGreaterThan(policyOf(state, 'Rationalism')?.itemNumber ?? 0)
    expect(player(done).items.some((item) => item.id === itemId)).toBe(false)
    expect(done.discardedItems.some((item) => item.id === itemId)).toBe(true)
    const line = done.log.at(-1)
    expect(line?.publicLog).toContain('played Migrants')
    expect(line?.publicLog).toContain('(city management)')
    expect(line?.publicLog).toContain(', switching Rationalism to its other side (Patronage)')
    // One line for the card: the building blocks' own entries (each a separate undoable item line) are not in the log
    expect(done.log.length).toBe(state.log.length + 1)
    expect(done.log.slice(state.log.length).every((entry) => entry.logType === null)).toBe(true)
  })

  it('Migrants swaps a policy for one on a card not in use', () => {
    const { state, itemId } = scene({ policies: ['Rationalism'], revealed: ['Rationalism'] })
    const done = unwrap(play(state, itemId, [{ from: 'Rationalism', to: 'Urban Development' }]))
    expect(names(done)).toEqual(['Urban Development'])
    expect(done.log.at(-1)?.publicLog).toContain(', switching Rationalism to Urban Development')
    expect(done.log.at(-1)?.publicLog).not.toContain('other side')
  })

  it('keeps the place of the switched policy among the others', () => {
    const { state, itemId } = scene({ policies: ['Rationalism', 'Natural Religion', 'Pacifism'], card: 'Colonists' })
    const done = unwrap(play(state, itemId, [{ from: 'Rationalism', to: 'Urban Development' }]))
    // Removed first, new one after the others, as a hand-made remove and choose would do
    expect(names(done)).toEqual(['Natural Religion', 'Pacifism', 'Urban Development'])
  })

  it('Colonists switches two at once: a flip and a swap', () => {
    const { state, itemId } = scene({ policies: ['Rationalism', 'Natural Religion'], card: 'Colonists' })
    const done = unwrap(play(state, itemId, [{ from: 'Rationalism', to: 'Patronage' }, { from: 'Natural Religion', to: 'Pacifism' }]))
    expect(names(done).sort()).toEqual(['Pacifism', 'Patronage'])
    expect(player(done).socialPolicies.every((policy) => !policy.hidden)).toBe(true)
    expect(done.log.at(-1)?.publicLog).toContain(', switching Rationalism to its other side (Patronage) and Natural Religion to Pacifism')
  })

  it('Colonists may switch only one, Immigrants three', () => {
    const one = scene({ policies: ['Rationalism', 'Pacifism'], card: 'Colonists' })
    expect(names(unwrap(play(one.state, one.itemId, [{ from: 'Pacifism', to: 'Military Tradition' }])))).toEqual(['Rationalism', 'Military Tradition'])
    const three = scene({ policies: ['Rationalism', 'Natural Religion', 'Pacifism'], card: 'Immigrants' })
    const done = unwrap(
      play(three.state, three.itemId, [
        { from: 'Rationalism', to: 'Patronage' },
        { from: 'Natural Religion', to: 'Urban Development' },
        { from: 'Pacifism', to: 'Military Tradition' },
      ]),
    )
    expect(names(done).sort()).toEqual(['Military Tradition', 'Patronage', 'Urban Development'])
  })

  it('with all four cards held only flips are possible', () => {
    // Four cities, all four cards held: only flips are possible
    const { state, itemId } = scene({ policies: ['Rationalism', 'Natural Religion', 'Expansionism', 'Pacifism'], card: 'Immigrants' })
    expect(cardOf(state, itemId)?.policySwitch?.held.map((held) => held.replacements)).toEqual([['Patronage'], ['Organized Religion'], ['Urban Development'], ['Military Tradition']])
    const done = unwrap(
      play(state, itemId, [
        { from: 'Rationalism', to: 'Patronage' },
        { from: 'Natural Religion', to: 'Organized Religion' },
        { from: 'Expansionism', to: 'Urban Development' },
      ]),
    )
    expect(names(done).sort()).toEqual(['Organized Religion', 'Pacifism', 'Patronage', 'Urban Development'])
  })
})

describe('what is refused', () => {
  const refused = (options: Options, switches: readonly { from: string; to: string }[] | undefined) => {
    const { state, itemId } = scene(options)
    const result = play(state, itemId, switches)
    expect(unwrapErr(result).kind).toBe('ASSISTED_ACTION_REJECTED')
    return { text: reason(result), state, itemId }
  }

  it('a play with no switch, an empty list or too many', () => {
    expect(refused({ policies: ['Rationalism'] }, undefined).text).toContain('Choose the social policies to switch')
    expect(refused({ policies: ['Rationalism'] }, []).text).toContain('Choose the social policies to switch')
    expect(
      refused({ policies: ['Rationalism', 'Natural Religion'] }, [{ from: 'Rationalism', to: 'Patronage' }, { from: 'Natural Religion', to: 'Organized Religion' }]).text,
    ).toContain('Migrants switches one social policy, not 2')
    expect(
      refused(
        { policies: ['Rationalism', 'Natural Religion', 'Pacifism'], card: 'Colonists' },
        [{ from: 'Rationalism', to: 'Patronage' }, { from: 'Natural Religion', to: 'Organized Religion' }, { from: 'Pacifism', to: 'Military Tradition' }],
      ).text,
    ).toContain('Colonists switches up to 2')
  })

  it('the same policy twice, or the same replacement twice', () => {
    expect(
      refused({ policies: ['Rationalism', 'Natural Religion'], card: 'Colonists' }, [{ from: 'Rationalism', to: 'Patronage' }, { from: 'Rationalism', to: 'Pacifism' }]).text,
    ).toContain('only once')
    expect(
      refused({ policies: ['Rationalism', 'Natural Religion'], card: 'Colonists' }, [{ from: 'Rationalism', to: 'Pacifism' }, { from: 'Natural Religion', to: 'Pacifism' }]).text,
    ).toContain('different policy for each')
  })

  it('a replacement on a card the player holds, even one that another switch gives up', () => {
    expect(refused({ policies: ['Rationalism', 'Pacifism'], card: 'Colonists' }, [{ from: 'Rationalism', to: 'Military Tradition' }]).text).toContain('cannot be switched to Military Tradition')
    // Rationalism goes to the reverse of Natural Religion while Natural Religion is switched too: still a held card at the start
    expect(
      refused({ policies: ['Rationalism', 'Natural Religion'], card: 'Colonists' }, [{ from: 'Rationalism', to: 'Organized Religion' }, { from: 'Natural Religion', to: 'Pacifism' }]).text,
    ).toContain('cannot be switched to Organized Religion')
    expect(refused({ policies: ['Rationalism', 'Pacifism'] }, [{ from: 'Rationalism', to: 'Pacifism' }]).text).toContain('already one of your policies')
    expect(refused({ policies: ['Rationalism'] }, [{ from: 'Rationalism', to: 'Rationalism' }]).text).toContain('already one of your policies')
  })

  it('a replacement that is the flipside of a held policy (the flipside-taken rule)', () => {
    expect(refused({ policies: ['Rationalism', 'Natural Religion'], card: 'Colonists' }, [{ from: 'Rationalism', to: 'Organized Religion' }]).text).toContain('cannot be switched to Organized Religion')
  })

  it('two replacements on the same card', () => {
    expect(
      refused({ policies: ['Rationalism', 'Natural Religion'], card: 'Colonists' }, [{ from: 'Rationalism', to: 'Pacifism' }, { from: 'Natural Religion', to: 'Military Tradition' }]).text,
    ).toContain('on the same card')
  })

  it('a policy that is not held, one that is not in the catalogue, and a replacement that is not a policy', () => {
    expect(refused({ policies: ['Rationalism'] }, [{ from: 'Pacifism', to: 'Military Tradition' }]).text).toContain('You do not hold Pacifism')
    expect(refused({ policies: ['Rationalism'] }, [{ from: 'Rationalism', to: 'Despotism' }]).text).toContain('cannot be switched to Despotism')
    expect(refused({ policies: ['Rationalism'] }, [{ from: 'Rationalism', to: '' }]).text).toContain('cannot be switched to ')
    expect(refused({ policies: ['Rationalism'] }, [{ from: 'Rationalism' } as unknown as { from: string; to: string }]).text).toContain('Choose the social policies')
  })

  it('a switch in the Movement phase, where the card is the move', () => {
    const { state, itemId } = scene({ policies: ['Rationalism'], phase: 'MOVEMENT' })
    expect(reason(play(state, itemId, [{ from: 'Rationalism', to: 'Patronage' }]))).toContain('only in City Management')
    expect(names(state)).toEqual(['Rationalism'])
    // Without a list it is the ordinary move, which needs a square
    expect(unwrapErr(play(state, itemId)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('a list sent with another card', () => {
    const { state, itemId } = scene({ policies: ['Rationalism'], card: 'Supply Drop' })
    expect(reason(play(state, itemId, [{ from: 'Rationalism', to: 'Patronage' }]))).toContain('does not switch social policies')
  })

  it('changes nothing when refused', () => {
    const { state, itemId } = scene({ policies: ['Rationalism'] })
    const result = play(state, itemId, [{ from: 'Rationalism', to: 'Pacifism' }, { from: 'Pacifism', to: 'Patronage' }])
    expect(result.ok).toBe(false)
    expect(names(state)).toEqual(['Rationalism'])
    expect(player(state).items.some((item) => item.id === itemId)).toBe(true)
  })
})

describe('the policies that do something when they come or go', () => {
  it('Organized Religion starts with its reveal coin, and Natural Religion switched away takes its +1 travel speed off', () => {
    const { state, itemId } = scene({ policies: ['Natural Religion'], revealed: ['Natural Religion'] })
    expect(player(state).stats.mvmt).toBe('2+1')
    const done = unwrap(play(state, itemId, [{ from: 'Natural Religion', to: 'Organized Religion' }]))
    expect(player(done).stats.coinSources.organizedReligion).toBe(1)
    expect(player(done).stats.mvmt).toBe('2')
  })

  it('Natural Religion switched in writes the +1 and Organized Religion switched out takes the coin', () => {
    const { state, itemId } = scene({ policies: ['Organized Religion'], revealed: ['Organized Religion'] })
    expect(player(state).stats.coinSources.organizedReligion).toBe(1)
    const done = unwrap(play(state, itemId, [{ from: 'Organized Religion', to: 'Natural Religion' }]))
    expect(player(done).stats.coinSources.organizedReligion).toBe(0)
    expect(player(done).stats.mvmt).toBe('2+1')
    expect(policyOf(done, 'Natural Religion')?.hidden).toBe(false)
  })

  it('a hidden Natural Religion has no bonus to take off; the new one is revealed with its own', () => {
    const { state, itemId } = scene({ policies: ['Natural Religion'] })
    expect(player(state).stats.mvmt).toBe('2')
    const done = unwrap(play(state, itemId, [{ from: 'Natural Religion', to: 'Organized Religion' }]))
    expect(player(done).stats.mvmt).toBe('2')
    expect(player(done).stats.coinSources.organizedReligion).toBe(1)
  })

  it('under Anarchy the policies are kept, the new Organized Religion has no coin and Natural Religion no bonus', () => {
    const base = scene({ policies: ['Rationalism', 'Pacifism'], government: 'Anarchy', card: 'Colonists' })
    const done = unwrap(play(base.state, base.itemId, [{ from: 'Rationalism', to: 'Organized Religion' }]))
    expect(names(done)).toContain('Organized Religion')
    expect(player(done).stats.coinSources.organizedReligion).toBe(0)
    const natural = unwrap(play(base.state, base.itemId, [{ from: 'Pacifism', to: 'Natural Religion' }]))
    expect(player(natural).stats.mvmt).toBe('2')
    expect(policyOf(natural, 'Natural Religion')?.hidden).toBe(false)
  })

  it('the slot count is unchanged by a switch', () => {
    const { state, itemId } = scene({ policies: ['Rationalism', 'Natural Religion'], card: 'Colonists' })
    const done = unwrap(play(state, itemId, [{ from: 'Rationalism', to: 'Patronage' }, { from: 'Natural Religion', to: 'Organized Religion' }]))
    expect(player(done).socialPolicies).toHaveLength(2)
    expect(toPlayerView(done, A).you?.socialPolicySlots).toEqual({ maximum: 2, held: 2, free: 0 })
  })
})

describe('hidden information', () => {
  it('an opponent sees neither the hidden policies before the play nor more than the switch afterwards', () => {
    const { state, itemId } = scene({ policies: ['Rationalism', 'Pacifism', 'Expansionism'], revealed: ['Expansionism'], card: 'Colonists' })
    // What B can learn about A: the opponents, the log and the action records (B's own action list names every policy as not adopted)
    const seenBy = (view: ReturnType<typeof toPlayerView>): string => JSON.stringify({ opponents: view.opponents, log: view.log, assistedActions: view.assistedActions })
    const before = seenBy(toPlayerView(state, B))
    // Rationalism and Pacifism are hidden: only the count is public, and the revealed one by name
    expect(before).not.toContain('Rationalism')
    expect(before).not.toContain('Pacifism')
    expect(before).not.toContain('Military Tradition')
    expect(toPlayerView(state, B).opponents.find((opponent) => opponent.playerId === A)?.numberOfSocialPolicies).toBe(3)

    const done = unwrap(play(state, itemId, [{ from: 'Rationalism', to: 'Patronage' }]))
    const after = toPlayerView(done, B)
    // The switch is public by the human's decision; the policy the card did not touch stays hidden
    const lines = after.log.map((entry) => entry.publicLog).join('\n')
    expect(lines).toContain('Rationalism')
    expect(lines).toContain('Patronage')
    expect(lines).not.toContain('Pacifism')
    expect(seenBy(after)).not.toContain('Pacifism')
    expect(after.opponents.find((opponent) => opponent.playerId === A)?.revealedSocialPolicies.map((policy) => policy.name).sort()).toEqual(['Expansionism', 'Patronage'])
    expect(after.opponents.find((opponent) => opponent.playerId === A)?.numberOfSocialPolicies).toBe(3)
    // The record's own contents (the old items) are never projected
    expect(JSON.stringify(after.assistedActions)).not.toContain('itemNumber')
  })

  it('the choices go to the owner only', () => {
    const { state } = scene({ policies: ['Rationalism'] })
    expect(JSON.stringify(toPlayerView(state, B))).not.toContain('replacements')
    expect(toPlayerView(state, A).you?.playableCards.some((card) => card.policySwitch != null)).toBe(true)
    expect(toPlayerView(state, B).you?.playableCards.some((card) => card.policySwitch != null)).toBe(false)
  })
})

describe('taking the switch back', () => {
  const full = () => scene({ policies: ['Rationalism', 'Natural Religion', 'Pacifism'], revealed: ['Natural Religion'], card: 'Immigrants' })
  const switches = [
    { from: 'Rationalism', to: 'Patronage' },
    { from: 'Natural Religion', to: 'Organized Religion' },
    { from: 'Pacifism', to: 'Urban Development' },
  ]

  it('an undo by vote puts the very same items back, in their places, with the coin and Movement', () => {
    const { state, itemId } = full()
    const done = unwrap(play(state, itemId, switches))
    expect(player(done).stats.coinSources.organizedReligion).toBe(1)
    expect(player(done).stats.mvmt).toBe('2')
    const back = undoByVote(done)
    expect(player(back).socialPolicies).toEqual(player(state).socialPolicies)
    expect(player(back).stats.mvmt).toBe('2+1')
    expect(player(back).stats.coinSources.organizedReligion).toBe(player(state).stats.coinSources.organizedReligion)
    expect(player(back).items.some((item) => item.id === itemId)).toBe(true)
    expect(back.assistedActions.find((record) => record.id === 'req-1')?.status).toBe('undone')
    expect(back.log.at(-1)?.publicLog).toContain('back as before (Rationalism, Natural Religion and Pacifism)')
  })

  it('an undo restores a revealed Organized Religion coin that the switch zeroed', () => {
    const { state, itemId } = scene({ policies: ['Organized Religion'], revealed: ['Organized Religion'] })
    const typed = withPlayer(state, { ...player(state), stats: { ...player(state).stats, coinSources: { ...player(state).stats.coinSources, organizedReligion: 3 } } })
    const done = unwrap(play(typed, itemId, [{ from: 'Organized Religion', to: 'Natural Religion' }]))
    expect(player(done).stats.coinSources.organizedReligion).toBe(0)
    const back = undoByVote(done)
    expect(player(back).stats.coinSources.organizedReligion).toBe(3)
    expect(player(back).stats.mvmt).toBe('2')
    expect(player(back).socialPolicies).toEqual(player(typed).socialPolicies)
  })

  it('refuses the undo when a new policy has been removed or switched since', () => {
    const { state, itemId } = full()
    const done = unwrap(play(state, itemId, switches))
    const gone = withPlayer(done, { ...player(done), socialPolicies: player(done).socialPolicies.filter((policy) => policy.name !== 'Patronage') })
    expect(undoRefusals(gone).join(' ')).toContain('Patronage is no longer one of cash1981')
  })

  it('refuses the undo when an old policy has been adopted again since', () => {
    const { state, itemId } = scene({ policies: ['Rationalism'], cities: 2 })
    const done = unwrap(play(state, itemId, [{ from: 'Rationalism', to: 'Urban Development' }]))
    const again = unwrap(chooseSocialPolicy(done, { playerId: A, name: 'Rationalism' }))
    expect(undoRefusals(again).join(' ')).toContain('has adopted Rationalism since')
  })

  it('refuses the undo when the government went to Anarchy after the switch, although the coin counter still reads zero', () => {
    const { state, itemId } = scene({ policies: ['Organized Religion'], revealed: ['Organized Religion'] })
    const typed = withPlayer(state, { ...player(state), stats: { ...player(state).stats, coinSources: { ...player(state).stats.coinSources, organizedReligion: 3 } } })
    const done = unwrap(play(typed, itemId, [{ from: 'Organized Religion', to: 'Natural Religion' }]))
    expect(player(done).stats.coinSources.organizedReligion).toBe(0)
    const anarchy = withPlayer(done, { ...player(done), government: 'Anarchy' })
    expect(undoRefusals(anarchy).join(' ')).toContain('Anarchy')
    expect(undoRefusals(done)).toEqual([])
  })

  it('refuses the undo when the Organized Religion coin or Movement was changed since', () => {
    const { state, itemId } = full()
    const done = unwrap(play(state, itemId, switches))
    const coin = withPlayer(done, { ...player(done), stats: { ...player(done).stats, coinSources: { ...player(done).stats.coinSources, organizedReligion: 2 } } })
    expect(undoRefusals(coin).join(' ')).toContain('Organized Religion coin counter has changed')
    const moved = withPlayer(done, { ...player(done), stats: { ...player(done).stats, mvmt: '3' } })
    expect(undoRefusals(moved).join(' ')).toContain('Movement has changed')
    // Both untouched: the undo goes through
    expect(undoRefusals(done)).toEqual([])
  })

  it('a cancel (Jousting Tourney) rewinds the switch to the saved state', () => {
    const joust = withCardInHand(full().state, 'Jousting Tourney', D)
    const target = withCardInHand(joust.state, 'Migrants', A)
    const baseline = target.state
    const done = unwrap(play(baseline, target.itemId, [{ from: 'Rationalism', to: 'Patronage' }], 'target'))
    expect(names(done)).toContain('Patronage')
    const logId = done.assistedActions.find((record) => record.id === 'target')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(done, { playerId: D, requestId: 'cancel', command: { logId, itemId: joust.itemId } }, baseline))
    expect(player(cancelled).socialPolicies).toEqual(player(baseline).socialPolicies)
    expect(player(cancelled).stats).toEqual(player(baseline).stats)
  })
})
