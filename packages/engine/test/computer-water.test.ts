/**
 * Navigation crosses water and never ends there, so it does not reach what lies on it. The position is from a game in which the
 * computer researched Navigation for Atlantis, on a water square with water all round (the human, 2026-12-30).
 */

import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { chooseComputerMove } from '../src/computer/choose.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { GameState } from '../src/state.js'

const atlantis = (): GameState =>
  JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/computer-atlantis.json.gz', import.meta.url))).toString()) as GameState

describe('what the computer expects from a water tech', () => {
  it('does not research Navigation for a relic on the water', () => {
    expect(chooseComputerMove(atlantis(), 'computer', DEFAULT_WEIGHTS, 'deep')).toEqual({ kind: 'research', techName: 'Metalworking' })
  })
})
