// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import { NewsView } from './NewsView.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('NewsView', () => {
  it('shows each mail as a post with its date and formatted text', async () => {
    vi.spyOn(api, 'news').mockResolvedValue([
      { id: 'a', title: 'Updates', markdown: '## Live games\n\n- **Clocks**', publishedAt: '2026-10-24T12:00:00.000Z' },
    ])
    render(<NewsView />)
    expect(await screen.findByRole('heading', { name: 'Updates' })).toBeTruthy()
    expect(screen.getByText('24 October 2026')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Live games' })).toBeTruthy()
    expect(screen.getByRole('listitem').textContent).toBe('Clocks')
  })

  it('says so when there is none, and when it cannot be loaded', async () => {
    vi.spyOn(api, 'news').mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('down'))
    render(<NewsView />)
    expect(await screen.findByText('No news yet.')).toBeTruthy()
    cleanup()
    render(<NewsView />)
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded')
  })
})
