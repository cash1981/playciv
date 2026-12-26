/**
 * The loot of a won battle, taken by the winner in "Your actions" (Fame and Fortune p. 7). Its own module so `PhaseTabs` and
 * `GameView` need not import each other.
 */

import { useState } from 'react'

import { COIN_SOURCES } from '@civ/engine'
import type { LootableCoinSource } from '@civ/engine'

import { api } from '../lib/api.js'
import { currentPhaseOf } from './PhaseTabs.js'
import type { LootClaimSummary, LootCultureLevel, LootEffect, LootEffectKind, PlayerView } from '../lib/api.js'
import { DigitInput } from './DigitInput.js'
import type { Run } from './GameView.js'

type LootClaimOfYou = NonNullable<PlayerView['you']>['lootClaims'][number]
type LootOptionOfYou = LootClaimOfYou['options'][number]

const LOOT_EFFECT_NAMES: Readonly<Record<LootEffectKind, string>> = {
  trade: 'Trade',
  culture: 'Culture',
  resource: 'Resource token',
  resourcePiece: 'Resource',
  coinDiscard: 'Coin discarded',
  tech: 'Tech',
  cultureCard: 'Culture card',
  coinSteal: 'Coin stolen',
}

const LOOT_LEVEL_NAMES: Readonly<Record<LootCultureLevel, string>> = {
  cultureI: 'Culture I',
  cultureII: 'Culture II',
  cultureIII: 'Culture III',
}

const lootCoinName = (key: string): string => COIN_SOURCES.find((source) => source.key === key)?.label ?? key

/** The question before a hidden item is taken: the winner sees it at once and cannot give it back. */
const isHiddenLootEffect = (effect: LootEffect): boolean => effect.kind === 'resource' || effect.kind === 'cultureCard'

export const hiddenLootQuestion = (effect: LootEffect, loser: string): string =>
  `${effect.kind === 'resource' ? (effect.item === 'hut' ? 'A hut' : 'A village') : 'A culture card'} is taken at random from ${loser}. You see it at once and it cannot be taken back. Take it?`

/** "Loot from Karandras1: 1 left of 2 (+1 Mongols)": what the winner sees above the effects. */
export const lootHeading = (claim: Pick<LootClaimOfYou, 'loser' | 'remaining' | 'total' | 'mongolBonus'>): string =>
  `Loot from ${claim.loser}: ${claim.remaining} left of ${claim.total}${claim.mongolBonus ? ' (+1 Mongols)' : ''}`

/** The line everyone but the winner reads: who took how much from whom. */
export const lootNotice = (claim: Pick<LootClaimSummary, 'winner' | 'loser' | 'total' | 'remaining'>): string =>
  `${claim.winner} has ${claim.total} loot from ${claim.loser} (${claim.remaining} left)`

/** One effect the winner may take, with the choice it needs (an amount, a coin, a tech, a level). */
function LootOptionControl({
  option,
  loser,
  disabled,
  tradeRoom,
  onTake,
}: {
  readonly option: LootOptionOfYou
  readonly loser: string
  readonly disabled: boolean
  /** How much trade the winner can still hold under their ceiling, when known. */
  readonly tradeRoom?: number | undefined
  readonly onTake: (effect: LootEffect) => void
}): React.JSX.Element {
  // Almost always the winner takes all there is to take, so the amount starts at the most that may be taken (and follows it
  // while the winner has not typed another number)
  const [typed, setTyped] = useState<number | null>(null)
  const [choice, setChoice] = useState('')
  const picked = (names: readonly string[]): string => (names.includes(choice) ? choice : (names[0] ?? ''))

  switch (option.kind) {
    case 'trade':
    case 'culture': {
      const kind = option.kind
      // Starts at the most that may be taken; for trade no more than the winner has room for under the ceiling, as the rest would
      // only be lost to the loser. The field itself shows what was typed (clamping it here would fight the typing)
      const start = kind === 'trade' && tradeRoom !== undefined ? Math.max(1, Math.min(option.max, tradeRoom)) : option.max
      const count = Math.min(option.max, Math.max(1, typed ?? start))
      return (
        <div className="assisted-action">
          <DigitInput
            aria-label={`Amount of ${kind} to take`}
            value={typed ?? start}
            min={1}
            max={option.max}
            onValueChange={setTyped}
            disabled={disabled}
            style={{ width: '4rem' }}
          />
          <button type="button" className="small" disabled={disabled} onClick={() => onTake({ kind, amount: count })}>
            Take {count} {kind}
          </button>
          <span className="muted">{loser} holds {option.max}</span>
        </div>
      )
    }
    case 'resource':
      return (
        <div className="assisted-action">
          {option.items.map((item) => (
            <button
              key={item}
              type="button"
              className="small"
              disabled={disabled}
              title="Chosen at random from the hand: you do not see which one"
              onClick={() => onTake({ kind: 'resource', item })}
            >
              Take a {item}
            </button>
          ))}
        </div>
      )
    case 'resourcePiece': {
      // The winner picks which open resource; pieces of one kind are the same, so one button each
      const kinds = option.pieces.filter((piece, index) => option.pieces.findIndex((other) => other.label === piece.label) === index)
      return (
        <div className="assisted-action">
          {kinds.map((piece) => (
            <button
              key={piece.id}
              type="button"
              className="small"
              disabled={disabled}
              title={`A resource lying in ${loser}'s area moves to yours`}
              onClick={() => onTake({ kind: 'resourcePiece', pieceId: piece.id })}
            >
              Take {piece.label}
            </button>
          ))}
        </div>
      )
    }
    case 'coinDiscard':
    case 'coinSteal': {
      const kind = option.kind
      const source = picked(option.sources)
      return (
        <div className="assisted-action">
          <select
            aria-label={kind === 'coinDiscard' ? 'Coin to discard' : 'Coin to steal'}
            value={source}
            disabled={disabled}
            onChange={(event) => setChoice(event.target.value)}
            style={{ width: 'auto' }}
          >
            {option.sources.map((key) => (
              <option key={key} value={key}>{lootCoinName(key)}</option>
            ))}
          </select>
          <button
            type="button"
            className="small"
            disabled={disabled || source === ''}
            onClick={() => onTake({ kind, source: source as LootableCoinSource })}
          >
            {kind === 'coinDiscard' ? `Make ${loser} discard a coin` : 'Steal a coin'}
          </button>
        </div>
      )
    }
    case 'tech': {
      return (
        <div className="assisted-action">
          <button
            type="button"
            className="small"
            disabled={disabled}
            title={`Opens the free tech dialog, limited to what ${loser} has revealed and you have room for`}
            onClick={() => onTake({ kind: 'tech' })}
          >
            Learn a free tech
          </button>
        </div>
      )
    }
    case 'cultureCard': {
      const level = picked(option.levels)
      return (
        <div className="assisted-action">
          <select aria-label="Culture card level" value={level} disabled={disabled} onChange={(event) => setChoice(event.target.value)} style={{ width: 'auto' }}>
            {option.levels.map((key) => (
              <option key={key} value={key}>{LOOT_LEVEL_NAMES[key]}</option>
            ))}
          </select>
          <button
            type="button"
            className="small"
            disabled={disabled || level === ''}
            title="Chosen at random from that level in the hand: you do not see which one"
            onClick={() => onTake({ kind: 'cultureCard', level: level as LootCultureLevel })}
          >
            Steal a culture card
          </button>
        </div>
      )
    }
  }
}

/**
 * The loot of a won battle (Fame and Fortune p. 7). The winner has received it and takes it here, one effect at a time:
 * `view.you.lootClaims` says what is open, so the panel offers exactly that, grouped by what it costs. A taking can be undone
 * until the end of the battle is undone or the winner has used what was taken. Everyone else reads one line from the public
 * `view.lootClaims`: who has how much from whom. Nothing is shown when there is no loot. A hidden item (a hut, a village, a culture
 * card) is seen by the winner at once, so it is asked for first and its taking is final: Undo last is off while it is the last
 * one (and so are the takings before it).
 */
export function LootPanel({
  gameId,
  view,
  busy,
  readOnly = false,
  noticesOnly = false,
  run,
}: {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly?: boolean
  /** Only the public line about other players' loot, for a page that has no Your actions panel to take loot in. */
  readonly noticesOnly?: boolean
  readonly run: Run
}): React.JSX.Element | null {
  // Used-up loot keeps its Undo last until the viewer's Movement is over; taken after that, until the next turn
  const phase = currentPhaseOf(view)
  const moved = view.activeTurn != null && (phase === 'RESEARCH' || phase === null)
  const own = noticesOnly ? [] : (view.you?.lootClaims ?? []).filter((claim) => claim.open || (claim.taken.length > 0 && (!moved || claim.taken.some((taking) => taking.afterMovement === true))))
  const viewerId = view.you?.playerId
  const others = (view.lootClaims ?? []).filter((claim) => claim.winnerId !== viewerId && claim.remaining > 0)
  if (own.length === 0 && others.length === 0) return null
  const frozen = busy || readOnly
  const ceiling = view.you?.tradeEstimate?.ceiling
  const held = view.you?.stats?.trade
  const tradeRoom = ceiling === undefined || held === undefined ? undefined : Math.max(0, ceiling - held)

  return (
    <section aria-label="Loot" className="assisted-conquest" style={{ marginBottom: '1rem' }}>
      {own.map((claim) => {
        const lastIsFinal = claim.taken.at(-1)?.final === true
        return (
        <div key={claim.id} className="assisted-conquest-offer" aria-label={`Loot from ${claim.loser}`}>
          <p className="assisted-conquest-text">
            <strong>{lootHeading(claim)}</strong>
            {claim.square !== '' && <span className="muted"> — won on {claim.square}</span>}
          </p>
          {claim.taken.length > 0 && (
            <div className="assisted-action">
              <span className="muted">
                Taken: {claim.taken.map((taking) => LOOT_EFFECT_NAMES[taking.effect]).join(', ')}
              </span>
              <button
                type="button"
                className="small"
                disabled={frozen || lastIsFinal}
                title={lastIsFinal ? 'The last taking is a hidden item the winner has seen: it cannot be taken back' : undefined}
                onClick={() => void run(() => api.undoLoot(gameId, claim.id))}
              >
                Undo last
              </button>
            </div>
          )}
          {claim.open &&
            ([1, 2] as const).map((cost) => {
              const options = claim.options.filter((option) => option.cost === cost)
              if (options.length === 0) return null
              return (
                <div key={cost} role="group" aria-label={`${cost} loot`}>
                  <p className="muted" style={{ margin: '0.4rem 0 0.2rem' }}>{cost} loot</p>
                  {options.map((option) => (
                    <LootOptionControl
                      key={option.kind}
                      option={option}
                      loser={claim.loser}
                      disabled={frozen || option.cost > claim.remaining}
                      tradeRoom={tradeRoom}
                      onTake={(effect) => {
                        if (isHiddenLootEffect(effect) && !window.confirm(hiddenLootQuestion(effect, claim.loser))) return
                        void run(() => api.takeLoot(gameId, claim.id, effect))
                      }}
                    />
                  ))}
                </div>
              )
            })}
          {claim.open && claim.options.length === 0 && (
            <p className="muted">There is nothing left to take from {claim.loser}.</p>
          )}
          {claim.open && (
            <div className="assisted-action">
              <button
                type="button"
                className="small"
                disabled={frozen}
                title="Give up what is left of this loot"
                onClick={() => void run(() => api.dismissLoot(gameId, claim.id))}
              >
                Done
              </button>
            </div>
          )}
        </div>
        )
      })}
      {others.map((claim) => (
        <p key={claim.id} className="muted" style={{ margin: 0 }}>{lootNotice(claim)}</p>
      ))}
    </section>
  )
}

