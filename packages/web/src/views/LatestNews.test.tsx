// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import { LatestNews, excerpt } from './LatestNews.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('LatestNews', () => {
  it('shows the newest post only, and goes to the news', async () => {
    vi.spyOn(api, 'news').mockResolvedValue([
      { id: 'b', title: 'Newest', markdown: '## Hello\n\n- **Clocks**', publishedAt: '2026-12-23T12:00:00.000Z' },
      { id: 'a', title: 'Older', markdown: 'x', publishedAt: '2026-10-24T12:00:00.000Z' },
    ])
    const onNavigate = vi.fn()
    render(<LatestNews onNavigate={onNavigate} />)
    expect(await screen.findByRole('heading', { name: 'Newest' })).toBeTruthy()
    expect(screen.getByText('Hello Clocks')).toBeTruthy()
    expect(screen.queryByText('Older')).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: 'Read more' }))
    expect(onNavigate).toHaveBeenCalledWith('/news')
  })

  it('leaves underscores in names, unwraps autolinks, reads entities and cuts a single long word', () => {
    expect(excerpt('Hi Field_marshall and a_b_c, **bold** and _it_, mail <a@playciv.app>&nbsp;&amp; go'))
      .toBe('Hi Field_marshall and a_b_c, bold and it, mail a@playciv.app & go')
    expect(excerpt('x'.repeat(300))).toBe(`${'x'.repeat(220)} …`)
  })

  it('cuts a long post between words and keeps the words of a link', () => {
    expect(excerpt('See [the site](https://playciv.app/).\\\nBye')).toBe('See the site. Bye')
    const cut = excerpt('word '.repeat(100))
    expect(cut.endsWith('word …')).toBe(true)
    expect(cut.length).toBeLessThanOrEqual(222)
  })
})
