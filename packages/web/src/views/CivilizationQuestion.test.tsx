// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PlayerView } from '../lib/api.js'
import { CivilizationQuestion } from './CivilizationQuestion.js'

const apiMocks = vi.hoisted(() => ({ chooseCivilizations: vi.fn(async () => ({})) }))
vi.mock('../lib/api.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/api.js')>()), api: apiMocks }))

const run = vi.fn((action: () => Promise<PlayerView>) => action())

function ask(): void {
  render(<CivilizationQuestion gameId="g" civilizations={['England', 'Spanish']} busy={false} run={run} />)
}

const select = (label: string): HTMLSelectElement => screen.getByLabelText(label)
const carryOn = (): void => { fireEvent.click(screen.getByRole('button', { name: 'Continue' })) }

describe('the civilization question', () => {
  afterEach(() => {
    cleanup()
    apiMocks.chooseCivilizations.mockClear()
  })

  it('leaves both to the usual draw when nothing is changed', () => {
    ask()
    carryOn()
    expect(apiMocks.chooseCivilizations).toHaveBeenCalledWith('g', {})
  })

  it('sends the civilizations named, and does not let both be the same', () => {
    ask()
    fireEvent.change(select('The computer plays'), { target: { value: 'Spanish' } })
    expect(screen.getAllByRole<HTMLOptionElement>('option', { name: 'Spanish' }).map((option) => option.disabled)).toEqual([false, true])
    fireEvent.change(select('You play'), { target: { value: 'England' } })
    carryOn()
    expect(apiMocks.chooseCivilizations).toHaveBeenCalledWith('g', { own: 'England', computer: 'Spanish' })
  })
})
