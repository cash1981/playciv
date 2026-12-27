import { describe, expect, it } from 'vitest'
import { raiderStep } from '../scripts/sparring.js'
import { playBenchmarkGame } from '../scripts/benchmark-computer.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'

const full = { effort: 'full', weights: DEFAULT_WEIGHTS } as const
const raider = { ...full, step: raiderStep } as const

describe('the sparring opponent', () => {
  it('plays a whole game without getting stuck, and the same one from the same seed', () => {
    const play = () => playBenchmarkGame({ seed: 'raider', seats: 'ab' }, [raider, full], 12)
    const first = play()
    expect(first.outcome.kind).not.toBe('stall')
    const again = play()
    expect([again.moves, again.turns, again.outcome]).toEqual([first.moves, first.turns, first.outcome])
  }, 120_000)
})
