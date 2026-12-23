// @vitest-environment jsdom

/**
 * The front page's game list: the old list.html tabs (Active games / Finished
 * games), the search box and "Show my games", a sortable table on each tab, and
 * ten rows per page.
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import type { PlayerDto, PublicGameSummary } from '../lib/api.js'
import { GameList } from './GameList.js'

const player: PlayerDto = {
  id: 'player-cash1981',
  username: 'cash1981',
  email: null,
  role: 'user',
  disabled: false,
}

const noop = (): void => undefined

function game(
  overrides: Partial<PublicGameSummary> & { readonly id: string; readonly name: string },
): PublicGameSummary {
  return {
    gameType: 'WAW',
    createdAt: '2026-09-18T07:08:09.000Z',
    numOfPlayers: 4,
    active: true,
    winner: null,
    players: [{ username: 'cash1981', color: 'Red' }],
    nameOfUsersTurn: '',
    youAreIn: false,
    availableColors: ['Green', 'Yellow', 'Purple', 'Red', 'Blue'],
    placements: [],
    houseRules: [],
    ...overrides,
  }
}

/**
 * The Name cell of every body row, in render order. The Name renders as the
 * row's only link, so this works whichever tab is open — the two tabs now
 * order their columns differently (the active table leads with Action).
 */
function names(): (string | null)[] {
  return Array.from(document.querySelectorAll('tbody tr td a')).map((link) => link.textContent)
}

/** The currently rendered table's header text, in order, with any sort arrow stripped. */
function headers(): (string | null)[] {
  return Array.from(document.querySelectorAll('thead th')).map(
    (th) => th.textContent?.replace(/[▲▼]/g, '') ?? null,
  )
}

function withNarrowScreen(run: () => void): void {
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query === '(max-width: 600px)',
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia
  try {
    run()
  } finally {
    window.matchMedia = original
  }
}

afterEach(cleanup)

describe('GameList', () => {
  it('splits the games across the active and finished tabs', () => {
    const games = [
      game({ id: 'active-1', name: 'Alpha' }),
      game({ id: 'finished-1', name: 'Beta', active: false, winner: 'cash1981' }),
    ]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    // Active is selected first, and only its games show.
    expect(screen.getByRole('button', { name: 'Active games' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(names()).toEqual(['Alpha'])

    fireEvent.click(screen.getByRole('button', { name: 'Finished games' }))
    expect(names()).toEqual(['Beta'])
    expect(screen.getByText('Total number of games finished: 1')).toBeTruthy()
  })

  it('filters on the game name, the title of a house rule and a player username', () => {
    const games = [
      game({ id: 'a', name: 'Alpha' }),
      game({
        id: 'b',
        name: 'Beta',
        players: [{ username: 'Andrius', color: 'Blue' }],
        houseRules: [{ id: 'r1', title: 'No Relics', description: 'Map tiles with relics are not used.', catalogId: null }],
      }),
    ]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: 'andri' } })
    expect(names()).toEqual(['Beta'])

    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: 'relics' } })
    expect(names()).toEqual(['Beta'])

    // The type is no longer searchable: every game is Wisdom and Warfare.
    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: 'waw' } })
    expect(names()).toEqual([])
  })

  it('lists a private game for everyone but offers Join only to the invited (issue #348)', () => {
    const games = [
      game({ id: 'open', name: 'Open table' }),
      game({ id: 'closed', name: 'Closed table', private: true, mayJoin: false }),
      game({ id: 'invited', name: 'Invited table', private: true, mayJoin: true }),
      // A live table that anybody may join, except somebody its host has refused
      game({ id: 'refused', name: 'Refused table', mayJoin: false }),
    ]
    const joinFor = (name: string): HTMLElement | null => {
      const row = screen.getByRole('link', { name }).closest('tr')
      return row === null ? null : within(row).queryByRole('button', { name: 'Join' })
    }

    render(<GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />)
    expect(names()).toEqual(['Closed table', 'Invited table', 'Open table', 'Refused table'])
    expect(joinFor('Open table')).not.toBeNull()
    expect(joinFor('Invited table')).not.toBeNull()
    expect(joinFor('Closed table')).toBeNull()
    expect(joinFor('Refused table')).toBeNull()

    cleanup()
    render(<GameList games={games} player={null} busy={false} onOpenGame={noop} onJoin={noop} />)
    expect(names()).toEqual(['Closed table', 'Invited table', 'Open table', 'Refused table'])
    const closedRow = screen.getByRole('link', { name: 'Closed table' }).closest('tr')
    expect(closedRow?.textContent).not.toContain('Sign in to join')
  })

  it('keeps only games the player is in, and hides the checkbox when signed out', () => {
    const games = [
      game({ id: 'mine', name: 'Mine', youAreIn: true }),
      game({ id: 'other', name: 'Other' }),
    ]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    expect(names()).toEqual(['Mine', 'Other'])
    fireEvent.click(screen.getByLabelText('Show my games'))
    expect(names()).toEqual(['Mine'])

    cleanup()
    render(
      <GameList games={games} player={null} busy={false} onOpenGame={noop} onJoin={noop} />,
    )
    expect(screen.queryByLabelText('Show my games')).toBeNull()
  })

  it('clears "Show my games" when the player signs out', () => {
    const games = [
      game({ id: 'mine', name: 'Mine', youAreIn: true }),
      game({ id: 'other', name: 'Other' }),
    ]

    const { rerender } = render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )
    fireEvent.click(screen.getByLabelText('Show my games'))
    expect(names()).toEqual(['Mine'])

    rerender(<GameList games={games} player={null} busy={false} onOpenGame={noop} onJoin={noop} />)

    // The filter is cleared with the control, so the list is not left
    // silently filtered with no way back.
    expect(screen.queryByLabelText('Show my games')).toBeNull()
    expect(names()).toEqual(['Mine', 'Other'])
  })

  it('pages ten active games at a time', () => {
    const games = Array.from({ length: 12 }, (_, index) =>
      game({ id: `game-${index}`, name: `Game ${String(index).padStart(2, '0')}` }),
    )

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    expect(document.querySelectorAll('tbody tr')).toHaveLength(10)
    expect(screen.getByText('Page 1 of 2')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(document.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(screen.getByText('Page 2 of 2')).toBeTruthy()
  })

  it('sorts when a column header is clicked', () => {
    const games = [
      game({ id: 'a', name: 'Alpha', numOfPlayers: 2 }),
      game({ id: 'b', name: 'Beta', numOfPlayers: 5 }),
      game({ id: 'c', name: 'Gamma', numOfPlayers: 3 }),
    ]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    // Both tables open sorted by Name ascending, the order the server returns.
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma'])

    // Number of players is numeric, so it opens descending.
    fireEvent.click(screen.getByRole('button', { name: /number of players/i }))
    expect(names()).toEqual(['Beta', 'Gamma', 'Alpha'])
  })

  it('shows an empty Created cell for a game saved before the field existed', () => {
    const games = [game({ id: 'old', name: 'Old game', createdAt: null })]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    // Action, #, Created, Name, Rules, Number of players, Players.
    const cells = Array.from(document.querySelectorAll('tbody tr td'))
    expect(cells[2]?.textContent).toBe('')
  })

  it('puts the Action column first on the active tab and omits it on finished', () => {
    const games = [
      game({ id: 'mine', name: 'Mine', youAreIn: true }),
      game({ id: 'done', name: 'Done', active: false, winner: 'cash1981' }),
    ]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    // The active table leads with the action, so its buttons are reachable on a
    // narrow screen without scrolling sideways.
    expect(headers()).toEqual([
      'Action',
      '#',
      'Created',
      'Name',
      'Rules',
      'Number of players',
      'Players',
    ])
    expect(document.querySelector('tbody tr td')?.textContent).toBe('Open')

    fireEvent.click(screen.getByRole('button', { name: 'Finished games' }))

    // A finished game has nothing to open or join, so the column is gone and
    // the old order stands.
    expect(headers()).toEqual([
      '#',
      'Created',
      'Finished',
      'Name',
      'Rules',
      'Number of players',
      'Players',
      'Winner and placements',
    ])
  })

  it('numbers the games by creation, oldest first, and sorts on # with the newest first', () => {
    const games = [
      game({ id: 'a', name: 'Alpha', createdAt: '2026-03-01T10:00:00.000Z' }),
      game({ id: 'b', name: 'Beta', createdAt: '2026-01-01T10:00:00.000Z' }),
      game({ id: 'c', name: 'Gamma', createdAt: '2026-06-01T10:00:00.000Z' }),
    ]
    render(<GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />)

    const numberOf = (name: string): string | null | undefined =>
      Array.from(document.querySelectorAll('tbody tr'))
        .find((row) => row.textContent?.includes(name))
        ?.querySelectorAll('td')[1]?.textContent
    // The number is the game's own: it does not change with the order the rows are shown in
    expect(['Beta', 'Alpha', 'Gamma'].map(numberOf)).toEqual(['1', '2', '3'])

    fireEvent.click(screen.getByRole('button', { name: '#' }))
    expect(names()).toEqual(['Gamma', 'Alpha', 'Beta'])
    fireEvent.click(screen.getByRole('button', { name: /^#/ }))
    expect(names()).toEqual(['Beta', 'Alpha', 'Gamma'])
    // A search does not renumber the games
    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: 'gamma' } })
    expect(numberOf('Gamma')).toBe('3')
  })

  it('shows when a finished game ended and sorts on it, the latest first on the first click', () => {
    const ended = { active: false, winner: 'cash1981' }
    const games = [
      game({ id: 'a', name: 'Alpha', ...ended, finishedAt: '2026-05-02T10:00:00.000Z' }),
      game({ id: 'b', name: 'Beta', ...ended, finishedAt: '2026-08-09T10:00:00.000Z' }),
      game({ id: 'c', name: 'Gamma', ...ended, finishedAt: null }),
      game({ id: 'd', name: 'Delta', ...ended, finishedAt: '2026-06-01T10:00:00.000Z' }),
    ]
    render(<GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Finished games' }))

    fireEvent.click(screen.getByRole('button', { name: 'Finished' }))
    expect(names()).toEqual(['Beta', 'Delta', 'Alpha', 'Gamma'])
    fireEvent.click(screen.getByRole('button', { name: /^Finished(?! games)/ }))
    expect(names()).toEqual(['Gamma', 'Alpha', 'Delta', 'Beta'])

    const finishedCells = Array.from(document.querySelectorAll('tbody tr')).map(
      (row) => row.querySelectorAll('td')[2]?.textContent,
    )
    // The game with no end time has a blank cell; the others show a date
    expect(finishedCells[0]).toBe('')
    expect(finishedCells.slice(1).every((cell) => (cell ?? '') !== '')).toBe(true)
  })

  it('lists every placement of a finished game, sharing a rank on a tie', () => {
    const games = [
      game({
        id: 'done',
        name: 'Done',
        active: false,
        winner: 'a',
        placements: [
          { username: 'a', rank: 1 },
          { username: 'b', rank: 2 },
          { username: 'c', rank: 2 },
        ],
      }),
    ]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Finished games' }))

    const cell = Array.from(document.querySelectorAll('tbody tr td')).at(-1)
    expect(cell?.innerHTML).toBe('<span>1. a</span><span><br>2. b</span><span><br>2. c</span>')
  })

  it('colours Open teal and Join green, and leaves Full plain', () => {
    const games = [
      game({ id: 'mine', name: 'Mine', youAreIn: true }),
      game({
        id: 'joinable',
        name: 'Joinable',
        players: [{ username: 'Andrius', color: 'Blue' }],
      }),
      game({
        id: 'full',
        name: 'Full',
        numOfPlayers: 2,
        players: [
          { username: 'Andrius', color: 'Blue' },
          { username: 'Someone', color: 'Red' },
        ],
      }),
    ]

    render(
      <GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )

    // Open is the old `btn-info` teal; Join is the green the human asked for.
    expect(screen.getByRole('button', { name: 'Open' }).className).toContain('info')
    expect(screen.getByRole('button', { name: 'Join' }).className).toContain('success')
    // A non-action: no colour, and it cannot be clicked anyway.
    const full = screen.getByRole('button', { name: 'Full' })
    expect(full.className).not.toContain('info')
    expect(full.className).not.toContain('success')
  })

  it('shows only available colors in a dialog and submits the selected join color', () => {
    const onJoin = vi.fn()
    const { rerender } = render(
      <GameList
        games={[game({ id: 'joinable', name: 'Joinable', availableColors: ['Purple', 'Blue'] })]}
        player={player}
        busy={false}
        onOpenGame={noop}
        onJoin={onJoin}
      />,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    const joinButton = screen.getByRole('button', { name: 'Join' })
    fireEvent.click(joinButton)

    const dialog = screen.getByRole('dialog', { name: 'Join Joinable' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    const colors = screen.getAllByRole('radio')
    expect(colors.map((option) => option.getAttribute('value'))).toEqual(['Purple', 'Blue'])
    expect((colors[0] as HTMLInputElement | undefined)?.checked).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Blue/ }))
    expect((screen.getByRole('radio', { name: /Blue/ }) as HTMLInputElement).checked).toBe(true)

    rerender(
      <GameList
        games={[game({ id: 'joinable', name: 'Joinable', availableColors: ['Purple'] })]}
        player={player}
        busy={false}
        onOpenGame={noop}
        onJoin={onJoin}
      />,
    )
    expect(screen.queryByRole('radio', { name: /Blue/ })).toBeNull()
    expect((screen.getByRole('radio', { name: /Purple/ }) as HTMLInputElement).checked).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(joinButton)
    expect(onJoin).not.toHaveBeenCalled()

    fireEvent.click(joinButton)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(joinButton)
    expect(onJoin).not.toHaveBeenCalled()

    fireEvent.click(joinButton)
    fireEvent.click(screen.getByRole('button', { name: 'Join game' }))

    expect(onJoin).toHaveBeenCalledWith('joinable', 'Purple')
    expect(dialog.isConnected).toBe(false)
  })

  it('keeps the game list and action controls in the mobile layout hooks', () => {
    render(
      <GameList
        games={[game({ id: 'joinable', name: 'Joinable' })]}
        player={player}
        busy={false}
        onOpenGame={noop}
        onJoin={noop}
      />,
    )

    expect(document.querySelector('.game-list')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Join' }).className).toContain('small')
  })
})

describe('GameList house rules (issue #402)', () => {
  const RULES = [
    { id: 'r1', title: 'No Relics', description: 'Map tiles with relics are not used.', catalogId: 'c1' },
    { id: 'r2', title: 'Egypt Wonder', description: 'See https://example.com/egypt for the details.', catalogId: 'c2' },
    { id: 'r3', title: 'Nerf Arabs', description: 'Two optional resources instead of four.', catalogId: 'c3' },
  ]
  const ruled = (overrides: Partial<PublicGameSummary> = {}): PublicGameSummary =>
    game({ id: 'ruled', name: 'Ruled', houseRules: RULES, ...overrides })
  const renderList = (games: PublicGameSummary[], signedIn: PlayerDto | null = player, onJoin = noop): void => {
    render(<GameList games={games} player={signedIn} busy={false} onOpenGame={noop} onJoin={onJoin} />)
  }

  it('has no Type column; Rules takes its place after the name', () => {
    renderList([game({ id: 'a', name: 'Alpha' })])
    expect(headers()).not.toContain('Type')
    expect(headers()).toEqual(['Action', '#', 'Created', 'Name', 'Rules', 'Number of players', 'Players'])
    expect(screen.queryByText('WAW')).toBeNull()
  })

  it('shows an icon and a chip with the number of rules, and "Standard" for a game without', () => {
    renderList([ruled(), game({ id: 'plain', name: 'Plain' })])

    const rows = Array.from(document.querySelectorAll('tbody tr'))
    const ruledRow = rows.find((row) => row.textContent?.includes('Ruled')) as HTMLElement
    const plainRow = rows.find((row) => row.textContent?.includes('Plain')) as HTMLElement
    expect(within(ruledRow).getByRole('img', { name: 'This game has house rules' })).toBeTruthy()
    expect(within(ruledRow).getByRole('button', { name: /^3 rules/ }).textContent).toBe('3 rules')
    expect(within(ruledRow).queryByText('Standard')).toBeNull()
    expect(within(plainRow).getByText('Standard')).toBeTruthy()
    expect(within(plainRow).queryByRole('img')).toBeNull()
    expect(within(plainRow).queryByRole('button', { name: /rule/ })).toBeNull()
  })

  it('says "1 rule" for a single rule', () => {
    renderList([ruled({ houseRules: [RULES[0] as (typeof RULES)[number]] })])
    expect(screen.getByRole('button', { name: /^1 rule,/ }).textContent).toBe('1 rule')
  })

  it('opens the rules of the game from the chip, with a link that opens safely', () => {
    renderList([ruled()])
    fireEvent.click(screen.getByRole('button', { name: /^3 rules/ }))

    const dialog = screen.getByRole('dialog', { name: 'House rules' })
    expect(within(dialog).getByText('Ruled')).toBeTruthy()
    expect(within(dialog).getAllByRole('listitem').map((item) => item.querySelector('h3')?.textContent)).toEqual([
      'No Relics',
      'Egypt Wonder',
      'Nerf Arabs',
    ])
    expect(within(dialog).getByRole('link').getAttribute('rel')).toBe('noopener noreferrer')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('puts a View button beside Join for a signed-in player; it shows the rules without joining', () => {
    const onJoin = vi.fn()
    renderList([ruled()], player, onJoin)

    const cell = document.querySelector('tbody td.action-cell') as HTMLElement
    expect(within(cell).getByRole('button', { name: 'Join' })).toBeTruthy()
    fireEvent.click(within(cell).getByRole('button', { name: 'View the house rules of Ruled' }))

    expect(screen.getByRole('dialog', { name: 'House rules' })).toBeTruthy()
    expect(screen.queryByText('By joining you accept these rules.')).toBeNull()
    expect(onJoin).not.toHaveBeenCalled()
  })

  it('offers View to a signed-out visitor too, next to the sign-in hint', () => {
    renderList([ruled()], null)

    const cell = document.querySelector('tbody td.action-cell') as HTMLElement
    expect(within(cell).getByText('Sign in to join')).toBeTruthy()
    fireEvent.click(within(cell).getByRole('button', { name: 'View the house rules of Ruled' }))
    expect(screen.getByRole('dialog', { name: 'House rules' })).toBeTruthy()
  })

  it('has no View button for a game without rules', () => {
    renderList([game({ id: 'plain', name: 'Plain' })])
    expect(screen.queryByRole('button', { name: /^View/ })).toBeNull()
    expect(document.querySelector('tbody td.action-cell')?.textContent).toBe('Join')
  })

  it('shows the rules above the colours in the Join dialog, with the acceptance sentence and no checkbox', () => {
    const onJoin = vi.fn()
    renderList([ruled()], player, onJoin)
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))

    const dialog = screen.getByRole('dialog', { name: 'Join Ruled' })
    const rules = within(dialog).getByRole('region', { name: 'House rules of this game' })
    expect(within(rules).getByText('No Relics')).toBeTruthy()
    expect(within(rules).getByText('By joining you accept these rules.')).toBeTruthy()
    // Nothing to tick: joining is the acceptance
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    const colours = within(dialog).getByRole('group', { name: 'Available colors' })
    expect(rules.compareDocumentPosition(colours) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Join game' }))
    expect(onJoin).toHaveBeenCalledWith('ruled', 'Green')
  })

  it('lets the keyboard reach the rules list of the Join dialog, with rule titles one level below its heading', () => {
    renderList([ruled()])
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join Ruled' })
    const list = within(dialog).getByRole('list', { name: 'House rules' })
    expect(list.getAttribute('tabindex')).toBe('0')
    expect(within(dialog).getByRole('heading', { name: 'House rules', level: 3 })).toBeTruthy()
    expect(within(list).getAllByRole('heading').map((heading) => heading.tagName)).toEqual(['H4', 'H4', 'H4'])
  })

  it('treats a summary without houseRules as a standard game', () => {
    const { houseRules: _missing, ...legacy } = game({ id: 'old', name: 'Old' })
    render(
      <GameList games={[legacy as unknown as PublicGameSummary]} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )
    expect(screen.getByText('Standard')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^View/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: 'relics' } })
    expect(names()).toEqual([])
    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(screen.getByRole('dialog', { name: 'Join Old' })).toBeTruthy()
  })

  it('shows no rules section in the Join dialog of a standard game', () => {
    renderList([game({ id: 'plain', name: 'Plain' })])
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join Plain' })
    expect(within(dialog).queryByText('By joining you accept these rules.')).toBeNull()
    expect(within(dialog).queryByRole('region')).toBeNull()
  })

  it('sorts by the number of rules, most first on the first click', () => {
    renderList([
      game({ id: 'a', name: 'Alpha' }),
      ruled({ id: 'b', name: 'Beta', houseRules: RULES.slice(0, 1) }),
      ruled({ id: 'c', name: 'Gamma' }),
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Rules' }))
    expect(names()).toEqual(['Gamma', 'Beta', 'Alpha'])
    fireEvent.click(screen.getByRole('button', { name: /^Rules/ }))
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma'])
  })

  it('searches the titles of the rules, not their descriptions', () => {
    renderList([game({ id: 'a', name: 'Alpha' }), ruled({ name: 'Beta' })])
    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: 'nerf arabs' } })
    expect(names()).toEqual(['Beta'])
    fireEvent.change(screen.getByLabelText('Search games'), { target: { value: 'optional resources' } })
    expect(names()).toEqual([])
  })

  it('on a narrow screen puts the chip under the name instead of a Rules column', () => {
    withNarrowScreen(() => {
      renderList([ruled()])
      expect(headers()).not.toContain('Rules')
      const nameCell = document.querySelector('tbody tr td a')?.closest('td') as HTMLElement
      expect(within(nameCell).getByRole('button', { name: /^3 rules/ })).toBeTruthy()
      expect(within(nameCell).getByRole('img', { name: 'This game has house rules' })).toBeTruthy()
    })
  })
})

describe('GameList expected pace (issue #448)', () => {
  const RULES = [
    { id: 'r1', title: 'No Relics', description: 'Map tiles with relics are not used.', catalogId: 'c1' },
  ]
  const renderList = (games: PublicGameSummary[]): void => {
    render(<GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} />)
  }

  it('keeps the Rules header and renders the pace medallion next to Standard and next to N rules', () => {
    renderList([
      game({ id: 'std-paced', name: 'Calm standard', pace: 'relaxed' }),
      game({ id: 'ruled-paced', name: 'Quick ruled', houseRules: RULES, pace: 'fast' }),
      game({ id: 'plain', name: 'Unset standard', pace: null }),
    ])

    expect(headers()).toEqual(['Action', '#', 'Created', 'Name', 'Rules', 'Number of players', 'Players'])

    const rows = Array.from(document.querySelectorAll('tbody tr'))
    const stdRow = rows.find((row) => row.textContent?.includes('Calm standard')) as HTMLElement
    const ruledRow = rows.find((row) => row.textContent?.includes('Quick ruled')) as HTMLElement
    const plainRow = rows.find((row) => row.textContent?.includes('Unset standard')) as HTMLElement

    expect(within(stdRow).getByText('Standard')).toBeTruthy()
    // Named in visible text too, for touch screens that never show the tooltip
    expect(within(stdRow).getByText('Relaxed')).toBeTruthy()
    expect(
      within(stdRow).getByRole('img', { name: 'Expected pace: Relaxed — ~1 phase per day or a few moves per week' }),
    ).toBeTruthy()

    expect(within(ruledRow).getByRole('button', { name: /^1 rule,/ })).toBeTruthy()
    expect(
      within(ruledRow).getByRole('img', { name: 'Expected pace: Fast — Multiple rounds per day (finish in a few days)' }),
    ).toBeTruthy()

    expect(within(plainRow).getByText('Standard')).toBeTruthy()
    expect(within(plainRow).queryByRole('img')).toBeNull()
  })

  it('shows the pace medallion under the name on a narrow screen even for a standard-rules game', () => {
    withNarrowScreen(() => {
      renderList([game({ id: 'fast-std', name: 'Evening fast', pace: 'fast' })])
      expect(headers()).not.toContain('Rules')
      const nameCell = document.querySelector('tbody tr td a')?.closest('td') as HTMLElement
      expect(
        within(nameCell).getByRole('img', { name: 'Expected pace: Fast — Multiple rounds per day (finish in a few days)' }),
      ).toBeTruthy()
    })
  })

  it('shows the pace badge and description in the Join dialog when set', () => {
    renderList([game({ id: 'mod', name: 'Moderate table', pace: 'moderate' })])
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))

    const dialog = screen.getByRole('dialog', { name: 'Join Moderate table' })
    expect(within(dialog).getByText('Expected pace:')).toBeTruthy()
    expect(within(dialog).getByText('Moderate')).toBeTruthy()
    expect(within(dialog).getByText(/~1–2 rounds per day/)).toBeTruthy()
    expect(within(dialog).queryByRole('region')).toBeNull()
  })

  it('omits the pace block in the Join dialog when pace is null', () => {
    renderList([game({ id: 'nopace', name: 'Plain table', pace: null })])
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))

    const dialog = screen.getByRole('dialog', { name: 'Join Plain table' })
    expect(dialog.querySelector('.join-game-pace')).toBeNull()
  })

  it('renders the pace medallion on the Finished tab as well', () => {
    renderList([game({ id: 'done', name: 'Ended fast', active: false, winner: 'cash1981', pace: 'fast' })])
    fireEvent.click(screen.getByRole('button', { name: 'Finished games' }))

    const row = screen.getByRole('link', { name: 'Ended fast' }).closest('tr') as HTMLElement
    expect(
      within(row).getByRole('img', { name: 'Expected pace: Fast — Multiple rounds per day (finish in a few days)' }),
    ).toBeTruthy()
  })

  it('shows both the house rules chip and pace medallion under the name on a narrow screen', () => {
    withNarrowScreen(() => {
      renderList([game({ id: 'both', name: 'Both badges', houseRules: RULES, pace: 'relaxed' })])
      const nameCell = document.querySelector('tbody tr td a')?.closest('td') as HTMLElement
      expect(within(nameCell).getByRole('button', { name: /^1 rule,/ })).toBeTruthy()
      expect(
        within(nameCell).getByRole('img', { name: 'Expected pace: Relaxed — ~1 phase per day or a few moves per week' }),
      ).toBeTruthy()
    })
  })

  it('ignores an unknown pace value in both the table and Join dialog', () => {
    renderList([
      game({ id: 'unknown-pace', name: 'Unknown pace', pace: 'unknown' as unknown as NonNullable<PublicGameSummary['pace']> }),
    ])

    const row = screen.getByRole('link', { name: 'Unknown pace' }).closest('tr') as HTMLElement
    expect(within(row).getByText('Standard')).toBeTruthy()
    expect(within(row).queryByRole('img')).toBeNull()

    fireEvent.click(within(row).getByRole('button', { name: 'Join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join Unknown pace' })
    expect(dialog.querySelector('.join-game-pace')).toBeNull()
  })
})


describe('GameList live tables', () => {
  // The phone layout is CSS, which a test DOM does not apply: this pins what the styles hang on
  it('marks a live list and names its cells, so a phone can show cards', () => {
    const { container } = render(
      <GameList live games={[game({ id: 'a', name: 'Table' })]} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )
    expect(container.querySelector('.game-list.live-tables td[data-column="name"]')?.textContent).toContain('Table')
    expect(container.querySelector('td[data-column="action"]')).not.toBeNull()
  })

  it('leaves the turn-based list a table', () => {
    const { container } = render(
      <GameList games={[game({ id: 'a', name: 'Table' })]} player={player} busy={false} onOpenGame={noop} onJoin={noop} />,
    )
    expect(container.querySelector('.live-tables')).toBeNull()
  })
})

describe('GameList unrated games', () => {
  it('says which games are unrated, in the list and before joining', () => {
    render(
      <GameList
        games={[game({ id: 'a', name: 'Trial', unrated: true, mayJoin: true }), game({ id: 'b', name: 'Match' })]}
        player={{ ...player, username: 'newcomer' }}
        busy={false}
        onOpenGame={noop}
        onJoin={noop}
      />,
    )
    expect(screen.getAllByText('Unrated')).toHaveLength(1)
    const row = screen.getByRole('link', { name: 'Trial' }).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: /Join/ }))
    expect(screen.getByRole('dialog').textContent).toContain('does not count in the highscore or the rating')
  })
})

describe('a live table that asks for a reputation (issue #473)', () => {
  const counts = { finished: 0, overtime: 0, missedReady: 0, left: 0, kicked: 0 }

  it('shows everybody’s reputation and offers no seat below the minimum', async () => {
    const asked = vi.spyOn(api, 'reputation').mockResolvedValue({
      anna: { score: 92, counts }, cash1981: { score: null, counts },
    })
    const games = [game({
      id: 'g', name: 'Evening', live: true, minReputation: 80, players: [{ username: 'anna', color: 'Red' }],
    })]
    render(<GameList games={games} player={player} busy={false} onOpenGame={noop} onJoin={noop} live />)

    // A player nothing is known about counts as 75
    expect(await screen.findByText('Needs 80% reputation (yours: 75%)')).toBeDefined()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Join' }).disabled).toBe(true)
    expect(screen.getByLabelText('Reputation of anna: 92%, Excellent')).toBeDefined()
    expect(asked).toHaveBeenCalledWith(['anna', 'cash1981'])
    asked.mockRestore()
  })
})

describe('GameList creation time', () => {
  const createdAt = new Date(Date.now() - 2 * 60_000).toISOString()
  const list = (): void => {
    render(<GameList
      games={[
        game({ id: 'running', name: 'Running', createdAt }),
        game({ id: 'done', name: 'Done', createdAt: '2026-09-18T07:08:09.000Z', active: false }),
      ]}
      player={null}
      busy={false}
      onOpenGame={noop}
      onJoin={noop}
    />)
  }

  it('says how old a running turn-based game is, and keeps the date of a finished one', () => {
    list()
    expect(screen.getByText('2 min ago').getAttribute('datetime')).toBe(createdAt)

    fireEvent.click(screen.getByRole('button', { name: 'Finished games' }))
    expect(screen.getByText(/18\.09\.2026/).tagName).toBe('TD')
    expect(document.querySelector('tbody time')).toBeNull()
  })
})
