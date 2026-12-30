// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { GameRevisionSummary } from '../lib/api.js'
import { MOVES_PER_PAGE, MoveList } from './MoveList.js'

afterEach(cleanup)

const revisions = Array.from({ length: MOVES_PER_PAGE + 2 }, (_, index) =>
  ({ revision: index + 1, actor: { playerId: 'p', username: 'Computer' }, publicDescription: index === 0 ? 'Computer move 1' : `move ${index + 1}` }) as GameRevisionSummary)

const moves = (): string[] => screen.getAllByRole('listitem').map((item) => item.textContent ?? '')

describe('the list of moves', () => {
  it('shows a page at a time, newest or oldest first, and opens the move chosen', () => {
    const chosen = vi.fn()
    render(<MoveList revisions={revisions} selectedRevision={null} busy={false} onRevision={chosen} />)
    expect(moves()).toHaveLength(MOVES_PER_PAGE)
    expect(moves()[0]).toBe('Computer move 10')
    fireEvent.click(screen.getByText('Next page ›'))
    expect(moves()).toEqual(['Computer move 2', 'Computer move 1'])
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'oldest' } })
    expect(moves()[0]).toBe('Computer move 1')
    fireEvent.click(screen.getByTitle('move 3'))
    expect(chosen).toHaveBeenCalledWith(3)
  })

  it('turns to the page of the move that is shown', () => {
    render(<MoveList revisions={revisions} selectedRevision={1} busy={false} onRevision={vi.fn()} />)
    expect(screen.getByText('Page 2 of 2')).toBeTruthy()
  })
})
