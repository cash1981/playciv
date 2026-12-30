/**
 * The great persons menu reference. The data lives in `src/data/great-persons.ts`:
 * 42 entries, seven per type.
 */

import { describe, expect, it } from 'vitest'

import { GREAT_PERSON_REFERENCE } from '../src/create-game.js'

describe('GREAT_PERSON_REFERENCE', () => {
  it('lists 42 great persons, seven for each of six types', () => {
    expect(GREAT_PERSON_REFERENCE).toHaveLength(42)
    const counts = new Map<string, number>()
    for (const person of GREAT_PERSON_REFERENCE) {
      counts.set(person.type, (counts.get(person.type) ?? 0) + 1)
    }
    expect(counts.size).toBe(6)
    expect([...counts.values()]).toEqual([7, 7, 7, 7, 7, 7])
  })

  it('knows Marie Curie is a Scientist with her printed text', () => {
    const curie = GREAT_PERSON_REFERENCE.find((person) => person.name === 'Marie Curie')
    expect(curie?.type).toBe('Scientist')
    expect(curie?.description).toContain('uranium')
  })

  it('keeps print order rather than shuffling', () => {
    const names = GREAT_PERSON_REFERENCE.map((person) => person.name)
    const pasteur = names.indexOf('Louis Pasteur')
    expect(pasteur).toBeGreaterThanOrEqual(0)
    expect(names[pasteur + 1]).toBe('Marie Curie')
  })

  it('has unique non-empty trimmed names, types and descriptions', () => {
    const names = new Set<string>()
    for (const person of GREAT_PERSON_REFERENCE) {
      expect(person.name).toBe(person.name.trim())
      expect(person.name.length).toBeGreaterThan(0)
      expect(names.has(person.name), person.name).toBe(false)
      names.add(person.name)

      expect(person.type).toBe(person.type.trim())
      expect(person.type.length).toBeGreaterThan(0)

      expect(person.description).toBe(person.description.trim())
      expect(person.description.length).toBeGreaterThan(0)
    }
  })
})
