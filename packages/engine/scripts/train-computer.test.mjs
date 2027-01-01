import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'

import { CIVILIZATION_LIMITS, TIERS, adjusted, civilizationParameters, exam, main, matchup, rivalOf, untrained } from './train-computer.mjs'

const candidate = Symbol('candidate')
const saved = Symbol('saved')
const players = (play) => ({ all: [null], play })
const candidateWin = (first) => ({ winner: first === candidate ? 0 : 1, stuck: null })

test('even uninterrupted wins need 100 counted seat-swapped pairs', async () => {
  const winners = players((_seed, [first]) => candidateWin(first))
  assert.deepEqual(await exam(winners, candidate, saved, { pairs: 99, unclearAfter: 60 }), {
    verdict: 'unclear', games: 198, share: 1,
  })
  assert.deepEqual(await exam(winners, candidate, saved), { verdict: 'better', games: 200, share: 1 })
})

test('clear losses can end a training exam before 100 pairs', async () => {
  const losers = players((_seed, [first]) => ({ winner: first === candidate ? 1 : 0, stuck: null }))
  const result = await exam(losers, candidate, saved)
  assert.equal(result.verdict, 'worse')
  assert.ok(result.games < 200)
})

test.each([
  [true, '100%', 'They are better.'],
  [false, '0%', 'They are worse.'],
])('--against waits for 100 pairs when the saved weights win: %s', async (savedWins, percent, verdict) => {
  const dir = await mkdtemp(join(tmpdir(), 'civ-trainer-'))
  const against = join(dir, 'weights.json')
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await writeFile(against, JSON.stringify({ comparison: true }))
    const fakePlayers = players((_seed, [first]) => ({
      winner: (first.comparison !== true) === savedWins ? 0 : 1,
      stuck: null,
    }))
    await main(['--against', against, '--processes', '1'], () => ({ ...fakePlayers, close: async () => {} }))
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining(`The saved weights won ${percent} of 200 games. ${verdict}`))
  } finally {
    log.mockRestore()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a late stall invalidates a provisional win before the exam can return it', async () => {
  const stalledGame = Promise.withResolvers()
  let stalledSeed
  let dispatched = 0
  const sometimesStuck = players((seed, [first]) => {
    dispatched++
    if (seed.endsWith('-100') && first === candidate) {
      stalledSeed = seed
      return stalledGame.promise
    }
    return candidateWin(first)
  })

  const result = exam(sometimesStuck, candidate, saved)
  let settled = false
  void result.then(() => { settled = true })
  // All faked games complete in microtasks except the held game from pair 101.
  await new Promise(setImmediate)
  assert.ok(stalledSeed)
  assert.equal(dispatched, 202)
  assert.equal(settled, false)

  stalledGame.resolve({ winner: null, stuck: 'nobody can move in turn 3' })
  assert.deepEqual(await result, { verdict: 'invalid', stuck: [`${stalledSeed}: nobody can move in turn 3`] })
  assert.equal(dispatched, 202)
})

test('ordinary turn-limit draws count as ties and respect the 300-pair cap', async () => {
  let dispatched = 0
  const draws = players(() => {
    dispatched++
    return { winner: null, stuck: null }
  })
  assert.deepEqual(await exam(draws, candidate, saved), { verdict: 'unclear', games: 600, share: 0.5 })
  assert.equal(dispatched, 600)
})

test('a civilization adjustment covers techs and policies, stays within limits and keeps what it does not train', () => {
  const parameters = civilizationParameters(['Pottery'], ['Pacifism'])
  const push = (direction) => parameters.map(([, name]) => (name === 'coin' || name === 'Pottery' || name === 'Pacifism' ? direction * 100 : 0))
  const opening = { capitalTrade: 6, policy: 'Rationalism', techs: [] }
  const up = adjusted({ opening, governments: { Republic: 2 } }, parameters, push(1))
  assert.deepEqual(up, {
    opening,
    governments: { Republic: 2 },
    scale: { coin: CIVILIZATION_LIMITS.factor[1] },
    techs: { Pottery: CIVILIZATION_LIMITS.points },
    policies: { Pacifism: CIVILIZATION_LIMITS.points },
  })
  const down = adjusted({}, parameters, push(-1))
  assert.equal(down.scale.coin, CIVILIZATION_LIMITS.factor[0])
  assert.equal(down.techs.Pottery, -CIVILIZATION_LIMITS.points)
  // Too small to matter
  assert.deepEqual(adjusted({}, parameters, parameters.map(([table]) => (table === 'scale' ? 0 : 0.5))), {})
})

test('civilizations only meet others of their tier', async () => {
  const { createGame } = await import('../dist/src/index.js')
  const { selfPlay } = await import('../dist/src/computer/self-play.js')
  const names = createGame({ name: 'n', numOfPlayers: 2, seed: 'n', players: [] }).items.filter((item) => item.kind === 'civ').map((item) => item.name)
  expect([...TIERS.flat()].sort()).toEqual([...names].sort())
  const tierOf = (name) => TIERS.findIndex((tier) => tier.includes(name))
  for (let n = 0; n < 200; n++) {
    const [first, second] = matchup(`seed-${n}`)
    expect(first).not.toBe(second)
    expect(tierOf(second)).toBe(tierOf(first))
    expect([first, second]).not.toContain('Spanish')
    // Alone in its tier, it meets the one below
    expect(tierOf(rivalOf('Spanish', `seed-${n}`))).toBe(tierOf('Spanish') + 1)
  }
  // The dealt game really holds the two that were asked for, in their seats
  for (const tier of TIERS) {
    for (const first of tier) {
      for (const second of tier.length > 1 ? tier.filter((name) => name !== first) : TIERS[1]) {
        const { state } = selfPlay({ seed: `${first}-${second}`, weights: [], maxTurns: 0, civilizations: [first, second] })
        const held = state.players.map((player) => player.items.filter((item) => item.kind === 'civ').map((item) => item.name))
        expect(held).toEqual([[first], [second]])
      }
    }
  }
}, 60_000)

test('what no training found stays when the trained numbers of a civilization are dropped', () => {
  const opening = { capitalTrade: 4, policy: 'Rationalism' }
  expect(untrained({ opening, scale: { coin: 2 }, techs: { Pottery: 3 }, policies: { Pacifism: 1 } })).toEqual({ opening })
  expect(untrained({ scale: { coin: 2 } })).toEqual({})
  expect(untrained(undefined)).toEqual({})
})
