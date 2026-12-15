// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api, storeToken } from '../lib/api.js'
import { LoginView } from './LoginView.js'

vi.mock('../lib/api.js', () => ({
  api: {
    login: vi.fn(),
    register: vi.fn().mockResolvedValue({
      token: 'token',
      player: { id: 'p1', username: 'cash1981', email: null, role: 'user', disabled: false },
    }),
    forgotPassword: vi.fn().mockResolvedValue({ ok: true }),
  },
  storeToken: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('LoginView forgot password (issue #37)', () => {
  it('sends the email and the new password and shows the confirmation', async () => {
    render(<LoginView onSignedIn={vi.fn()} onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'cash@playciv.com' },
    })
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'hemmelig' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => {
      expect(vi.mocked(api.forgotPassword)).toHaveBeenCalledWith('cash@playciv.com', 'hemmelig')
    })
    expect(await screen.findByText(/Email verification is sent/)).toBeTruthy()
  })
})

/** Fill the register form; `answer` is typed into the security-question field. */
function fillRegisterForm(answer: string): void {
  fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'cash1981' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hemmelig' } })
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'cash@playciv.com' },
  })
  fireEvent.change(
    screen.getByLabelText("Security Question: What is China's starting tech?"),
    { target: { value: answer } },
  )
  fireEvent.click(screen.getByRole('button', { name: 'Register' }))
}

describe('LoginView register security question (issue #40)', () => {
  it('refuses a wrong answer without calling the API', async () => {
    render(<LoginView onSignedIn={vi.fn()} onClose={vi.fn()} />)
    fillRegisterForm('the wheel')

    expect(await screen.findByText('Wrong answer to the security question')).toBeTruthy()
    expect(vi.mocked(api.register)).not.toHaveBeenCalled()
  })

  it('sends the answer to the API when it is right', async () => {
    const onSignedIn = vi.fn()
    render(<LoginView onSignedIn={onSignedIn} onClose={vi.fn()} />)
    fillRegisterForm('writing')

    await waitFor(() => {
      expect(vi.mocked(api.register)).toHaveBeenCalledWith(
        'cash1981',
        'hemmelig',
        'cash@playciv.com',
        'writing',
      )
    })
    expect(onSignedIn).toHaveBeenCalled()
  })
})

describe('LoginView dialog', () => {
  it('is a modal named after the mode, with focus on the username', () => {
    render(<LoginView onSignedIn={vi.fn()} onClose={vi.fn()} />)

    const dialog = screen.getByRole('dialog', { name: 'Sign in' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(screen.getByLabelText('Username'))

    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(screen.getByRole('dialog', { name: 'Create an account' })).not.toBeNull()
  })

  it('closes with Close and with Escape', () => {
    const onClose = vi.fn()
    render(<LoginView onSignedIn={vi.fn()} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('closes when clicking the backdrop', () => {
    const onClose = vi.fn()
    render(<LoginView onSignedIn={vi.fn()} onClose={onClose} />)

    fireEvent.click(document.querySelector('.reference-backdrop') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('moves focus to the first field when switching modes', () => {
    render(<LoginView onSignedIn={vi.fn()} onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Email'))

    fireEvent.click(screen.getByRole('button', { name: 'I have an account' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Username'))

    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Username'))
  })

  it('ignores an in-flight login resolution after the dialog closes', async () => {
    let resolveLogin!: (value: { token: string; player: { id: string; username: string; email: null; role: 'user'; disabled: false } }) => void
    vi.mocked(api.login).mockReturnValue(
      new Promise((resolve) => {
        resolveLogin = resolve
      }),
    )
    const onSignedIn = vi.fn()
    const rendered = render(<LoginView onSignedIn={onSignedIn} onClose={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'cash1981' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hemmelig' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    rendered.unmount()

    await act(async () => {
      resolveLogin({
        token: 'late-token',
        player: { id: 'p1', username: 'cash1981', email: null, role: 'user', disabled: false },
      })
      await Promise.resolve()
    })

    expect(storeToken).not.toHaveBeenCalled()
    expect(onSignedIn).not.toHaveBeenCalled()
  })
})
