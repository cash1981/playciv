// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api, ApiError } from '../lib/api.js'
import { MessagesView } from './MessagesView.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const bob = { thread: 'a', username: 'Bob', unread: 1, latest: 3, sentAt: '2026-12-28T12:00:00Z' }
const message = { id: 3, sentAt: bob.sentAt, mine: false, unread: true, body: 'Up for a game?' }

it('opens a linked conversation, acknowledges only the displayed snapshot and keeps a failed reply', async () => {
  vi.spyOn(api, 'conversations').mockResolvedValue([bob])
  vi.spyOn(api, 'directMessages').mockResolvedValue({ messages: [message], more: false })
  const read = vi.spyOn(api, 'readMessages').mockResolvedValue()
  const send = vi.spyOn(api, 'sendMessage').mockRejectedValue(new Error('Please retry'))
  render(<MessagesView thread="a" onNavigate={vi.fn()} onUnauthorized={vi.fn()} />)
  expect(await screen.findByText(message.body)).toBeTruthy()
  expect(read).toHaveBeenCalledWith('a', 3)
  const input = screen.getByLabelText('Private message') as HTMLTextAreaElement
  fireEvent.change(input, { target: { value: 'Tonight?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(await screen.findByText('Please retry')).toBeTruthy()
  expect(send).toHaveBeenCalledWith({ thread: 'a' }, 'Tonight?')
  expect(input.value).toBe('Tonight?')
})

it('starts a private conversation from a username search without creating a game', async () => {
  vi.spyOn(api, 'conversations').mockResolvedValue([])
  vi.spyOn(api, 'searchPlayers').mockResolvedValue([{ username: 'Bob' }])
  const send = vi.spyOn(api, 'sendMessage').mockResolvedValue({ thread: 'a' })
  const navigate = vi.fn()
  render(<MessagesView thread={null} onNavigate={navigate} onUnauthorized={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Search by username'), { target: { value: 'bo' } })
  fireEvent.mouseDown(await screen.findByRole('option', { name: 'Bob' }))
  fireEvent.change(screen.getByLabelText('Private message'), { target: { value: ' Hi ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('/messages/a'))
  expect(send).toHaveBeenCalledWith({ username: 'Bob' }, 'Hi')
})

it('leaves a private inbox when the session expires', async () => {
  vi.spyOn(api, 'conversations').mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Sign in'))
  const expired = vi.fn()
  render(<MessagesView thread="a" onNavigate={vi.fn()} onUnauthorized={expired} />)
  await waitFor(() => expect(expired).toHaveBeenCalled())
})
