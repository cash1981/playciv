/**
 * A cancellation takes back only the cancelled action when play went on after it; the action's owner is then asked
 * whether to undo what was played after it too (human 2026-12-16). Specification: `docs/agents/decisions.md`, "Cancellation".
 */
import { describe, expect, it } from 'vitest'

import { draw } from '../src/actions/draw.js'
import { initiateUndo } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { answerLaterUndo, applyCancellation, cancellationView, laterUndoBaselineRevision } from '../src/cancellation.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { settleVictory } from '../src/victory.js'

import { player, withCardInHand, withSheetCoins } from './assisted-fixture.js'
import { CASH1981 as A, KARANDRAS1 as B, ITCHI as C, firstCivGame } from './fixture.js'

const logOf = (state: GameState, id: string): string => {
  const logId = state.assistedActions.find((r) => r.id === id)?.logId
  if (logId === undefined) throw new Error('missing action')
  return logId
}

/** A plays Supply Drop; B holds Jousting Tourney and A holds Primetime TV to counter it. */
function scene() {
  let state = withSheetCoins(firstCivGame())
  const ids: Record<string, string> = {}
  for (const [key, name, owner] of [['event', 'Supply Drop', A], ['joust', 'Jousting Tourney', B], ['tv', 'Primetime TV', A]] as const) {
    const given = withCardInHand(state, name, owner)
    state = given.state
    ids[key] = given.itemId
  }
  const baseline = state
  const played = unwrap(performAssistedAction(state, { playerId: A, action: 'playCard', requestId: 'target', payload: { itemId: ids['event'] ?? '', targets: [] } }))
  return { baseline, played, ids }
}
const drawFor = (state: GameState, playerId: string): GameState =>
  unwrap(draw(state, { playerId, sheetName: 'CULTURE_1', confirmedOutOfTurn: true }))
const cancelWith = (state: GameState, baseline: GameState | undefined, itemId: string, id = 'cancel') =>
  applyCancellation(state, { playerId: B, requestId: id, command: { logId: logOf(state, 'target'), itemId } }, baseline)
const answer = (state: GameState, playerId: string, undo: boolean, baseline?: GameState, requestId = 'answer') =>
  answerLaterUndo(state, { playerId, requestId, undo }, baseline)

describe('a cancellation when play went on after the action', () => {
  it('takes back only that action, spends the cards and asks its owner about the rest', () => {
    const { baseline, played, ids } = scene()
    const later = drawFor(drawFor(played, C), A)
    const done = unwrap(cancelWith(later, baseline, ids['joust'] ?? ''))
    const target = done.assistedActions.find((r) => r.id === 'target')
    expect(target?.status).toBe('cancelled')
    // The cancelled event is spent and the canceller's card too; both are discarded
    expect(done.discardedItems.map((i) => i.id)).toEqual(expect.arrayContaining([ids['event'], ids['joust']]))
    expect(player(done, A).items.some((i) => i.id === ids['event'])).toBe(false)
    expect(player(done, B).items.some((i) => i.id === ids['joust'])).toBe(false)
    // What was drawn afterwards is still in the hands: nothing was rewound
    expect(player(done, C).items.length).toBe(player(later, C).items.length)
    expect(player(done, A).items.length).toBe(player(later, A).items.length)
    expect(done.log.find((l) => l.id === target?.logId)).toMatchObject({ superseded: true })
    expect(done.log.at(-1)?.publicLog).toContain('Only that action is taken back')
    expect(done.cancellations?.pending).toMatchObject({ ownerId: A, targetLogId: target?.logId })
  })

  it('shows the question to the owner of the action only', () => {
    const { baseline, played, ids } = scene()
    const done = unwrap(cancelWith(drawFor(played, C), baseline, ids['joust'] ?? ''))
    expect(cancellationView(done, A).laterUndo).toMatchObject({ by: player(done, B).username, card: 'Jousting Tourney' })
    expect(cancellationView(done, B).laterUndo).toBeNull()
    expect(cancellationView(done, C).laterUndo).toBeNull()
  })

  it('keeps everything on an answer of keep, and closes the question', () => {
    const { baseline, played, ids } = scene()
    const done = unwrap(cancelWith(drawFor(played, C), baseline, ids['joust'] ?? ''))
    const kept = unwrap(answer(done, A, false))
    expect(kept.cancellations?.pending).toBeUndefined()
    expect(kept.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
    expect(player(kept, C).items.length).toBe(player(done, C).items.length)
    expect(kept.log.at(-1)?.publicLog).toContain('chose to keep')
    expect(cancellationView(kept, A).laterUndo).toBeNull()
  })

  it('undoes everything after it on an answer of undo, as a cancellation without later answers does', () => {
    const { baseline, played, ids } = scene()
    const later = drawFor(played, C)
    const done = unwrap(cancelWith(later, baseline, ids['joust'] ?? ''))
    expect(laterUndoBaselineRevision(done)).toBe(done.assistedActions[0]?.beforeRevision)
    const undone = unwrap(answer(done, A, true, baseline))
    expect(undone.cancellations?.pending).toBeUndefined()
    expect(player(undone, C).items.length).toBe(player(baseline, C).items.length)
    expect(undone.assistedActions[0]?.status).toBe('cancelled')
    expect(undone.log.at(-1)?.publicLog).toContain('chose to undo everything played after')
    // The cards stay spent after the second step too
    expect(undone.discardedItems.map((i) => i.id)).toEqual(expect.arrayContaining([ids['event'], ids['joust']]))
    expect(player(undone, B).items.some((i) => i.id === ids['joust'])).toBe(false)
  })

  it('numbers the whole deck anew when a full rewind puts a drawn card back', () => {
    const { baseline, played, ids } = scene()
    const later = drawFor(played, C)
    const drawn = player(later, C).items.find((item) => !player(played, C).items.some((held) => held.id === item.id))
    if (drawn === undefined) throw new Error('no card drawn')
    const undone = unwrap(answer(unwrap(cancelWith(later, baseline, ids['joust'] ?? '')), A, true, baseline))

    const back = undone.items.find((item) => item.id === drawn.id)
    expect(back?.itemNumber).not.toBe(drawn.itemNumber)
    const deck = undone.items.filter((item) => item.sheetName === drawn.sheetName)
    expect(deck.every((item) => item.itemNumber >= 100_000)).toBe(true)
  })

  it('rewinds nothing and asks nothing when nothing was played after the action', () => {
    const { baseline, played, ids } = scene()
    const done = unwrap(cancelWith(played, baseline, ids['joust'] ?? ''))
    expect(done.cancellations?.pending).toBeUndefined()
    expect(done.log.at(-1)?.publicLog).toContain('Everything played after it is undone')
  })

  it('lets only the owner answer, and only once', () => {
    const { baseline, played, ids } = scene()
    const done = unwrap(cancelWith(drawFor(played, C), baseline, ids['joust'] ?? ''))
    expect(answer(done, C, true, baseline).ok).toBe(false)
    expect(answer(done, B, false).ok).toBe(false)
    const kept = unwrap(answer(done, A, false))
    expect(answer(kept, A, true, baseline, 'again')).toMatchObject({ ok: false })
    // A retry with the same id and answer changes nothing
    expect(unwrap(answer(kept, A, false))).toBe(kept)
  })

  it('treats playing on as keep: the question lapses and cannot rewind new work', () => {
    const { baseline, played, ids } = scene()
    const done = unwrap(cancelWith(drawFor(played, C), baseline, ids['joust'] ?? ''))
    const onward = drawFor(done, A)
    expect(cancellationView(onward, A).laterUndo).toBeNull()
    expect(answer(onward, A, true, baseline)).toMatchObject({ ok: false, error: { reason: expect.stringContaining('played on') } })
    // Another player's play does not lapse it
    expect(cancellationView(drawFor(done, C), A).laterUndo).not.toBeNull()
    // Keep is still accepted afterwards, so the question can be closed
    expect(unwrap(answer(onward, A, false)).cancellations?.pending).toBeUndefined()
  })

  it('cannot be undone by a vote on the cancelled action', () => {
    const { baseline, played, ids } = scene()
    const done = unwrap(cancelWith(drawFor(played, C), baseline, ids['joust'] ?? ''))
    expect(initiateUndo(done, { playerId: A, logId: logOf(done, 'target') }).ok).toBe(false)
  })
})

describe('a request to undo the action that was open when it was cancelled', () => {
  it('does not come back as a question to its owner when the cancellation is countered', () => {
    const { baseline, played, ids } = scene()
    // B asks for an undo of A's action, then cancels it instead; A counters with Primetime TV
    const asked = unwrap(initiateUndo(played, { playerId: B, logId: logOf(played, 'target') }))
    expect(asked.log.find((l) => l.id === logOf(asked, 'target'))?.undo).not.toBeNull()
    const cancelled = unwrap(cancelWith(asked, baseline, ids['joust'] ?? ''))
    const countered = unwrap(applyCancellation(cancelled,
      { playerId: A, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: ids['tv'] ?? '' } }, asked))
    const line = countered.log.find((l) => l.id === logOf(countered, 'target'))
    expect(line?.undo ?? null).toBeNull()
    expect(countered.assistedActions[0]?.status).toBe('applied')
    expect(player(countered, A).items.some((i) => i.id === ids['tv'])).toBe(false)
  })

  it('does not come back on a counter after play went on and the owner answered undo', () => {
    const { baseline, played, ids } = scene()
    const asked = unwrap(initiateUndo(played, { playerId: B, logId: logOf(played, 'target') }))
    const later = drawFor(asked, C)
    const done = unwrap(cancelWith(later, baseline, ids['joust'] ?? ''))
    const countered = unwrap(applyCancellation(done,
      { playerId: A, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: ids['tv'] ?? '' } }, later))
    expect(countered.log.find((l) => l.id === logOf(countered, 'target'))?.undo ?? null).toBeNull()
    expect(countered.cancellations?.pending).toBeUndefined()
  })
})

describe('what counts as play after the cancelled action', () => {
  const extraLine = (id: string, createdAt: string | null) => ({
    id, publicLog: `System: ${id}`, privateLog: '', username: 'System', playerId: A, item: null, undo: null, logType: null, createdAt,
  })

  it('does not count the lines the action itself wrote after its primary line', () => {
    const { baseline, played, ids } = scene()
    const stamped = { ...played, log: [...played.log.map((l) => l.id === logOf(played, 'target') ? { ...l, createdAt: '2026-12-16T10:00:00Z' } : l),
      extraLine('own-extra', '2026-12-16T10:00:00Z')] }
    const done = unwrap(cancelWith(stamped, baseline, ids['joust'] ?? ''))
    expect(done.cancellations?.pending).toBeUndefined()
    expect(done.log.at(-1)?.publicLog).toContain('Everything played after it is undone')
  })

  it('counts a line from another request as later play', () => {
    const { baseline, played, ids } = scene()
    const stamped = { ...played, log: [...played.log.map((l) => l.id === logOf(played, 'target') ? { ...l, createdAt: '2026-12-16T10:00:00Z' } : l),
      extraLine('later', '2026-12-16T10:05:00Z')] }
    expect(unwrap(cancelWith(stamped, baseline, ids['joust'] ?? '')).cancellations?.pending).toMatchObject({ ownerId: A })
  })

  /** A's coins on the sheet are the only ones they have. */
  const coins = (state: GameState, sheet: number): GameState => ({
    ...state,
    players: state.players.map((p) => p.playerId === A ? { ...p, stats: { ...p.stats, coinSources: { ...p.stats.coinSources, sheet } } } : p),
  })
  const announced = (state: GameState) => state.log.filter((l) => l.publicLog.endsWith('an Economic victory'))

  it('does not count the Economic victory the action itself reached', () => {
    const { baseline, played, ids } = scene()
    const target = logOf(played, 'target')
    const stamped = { ...played, log: played.log.map((l, i) => i >= baseline.log.length ? { ...l, createdAt: '2026-12-25T10:00:00Z' } : l) }
    const won = settleVictory(coins(baseline, 14), coins(stamped, 15))
    expect(announced(won)).toHaveLength(1)
    // The server stamps what has no time yet with the time it saves
    const saved = { ...won, log: won.log.map((l) => ({ ...l, createdAt: l.createdAt ?? '2026-12-25T10:00:01Z' })) }
    expect(announced(saved)[0]?.createdAt).toBe(saved.log.find((l) => l.id === target)?.createdAt)
    expect(unwrap(cancelWith(saved, coins(baseline, 14), ids['joust'] ?? '')).cancellations?.pending).toBeUndefined()
  })

  it("does not take an Economic victory another player's move gave the owner for their answer", () => {
    const { baseline, played, ids } = scene()
    const asked = coins(unwrap(cancelWith(drawFor(played, C), baseline, ids['joust'] ?? '')), 14)
    expect(cancellationView(asked, A).laterUndo).not.toBeNull()
    const won = settleVictory(asked, coins(drawFor(asked, C), 15))
    expect(announced(won)).toHaveLength(1)
    expect(cancellationView(won, A).laterUndo).not.toBeNull()
  })

  it('writes the cancelled mark on the action line once, also after the owner undoes the rest', () => {
    const { baseline, played, ids } = scene()
    const done = unwrap(cancelWith(drawFor(played, C), baseline, ids['joust'] ?? ''))
    const undone = unwrap(answer(done, A, true, baseline))
    expect(undone.log.find((l) => l.id === logOf(undone, 'target'))?.publicLog).toMatch(/^Cancelled: (?!Cancelled: )/)
  })

  it('withdraws only the vote on the countered action, not one on a later line', () => {
    const { baseline, played, ids } = scene()
    const asked = unwrap(initiateUndo(played, { playerId: B, logId: logOf(played, 'target') }))
    const drawn = drawFor(asked, C)
    const drawLog = [...drawn.log].reverse().find((l) => l.item !== null)
    if (drawLog === undefined) throw new Error('no draw line')
    const voted = unwrap(initiateUndo(drawn, { playerId: B, logId: drawLog.id }))
    const done = unwrap(cancelWith(voted, baseline, ids['joust'] ?? ''))
    const countered = unwrap(applyCancellation(done,
      { playerId: A, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: ids['tv'] ?? '' } }, voted))
    expect(countered.log.find((l) => l.id === logOf(countered, 'target'))?.undo ?? null).toBeNull()
    expect(countered.log.find((l) => l.id === drawLog.id)?.undo).not.toBeNull()
  })
})

