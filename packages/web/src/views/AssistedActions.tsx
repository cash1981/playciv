/**
 * Assisted actions in the browser (#260): the game does a step for the player
 * instead of asking them to edit counters by hand.
 *
 * The state of every button comes from `view.you.availableActions`, which the
 * engine computes once for the viewer. This file adds no rule of its own: it
 * lists the ready and used rows, shows the `status` and puts the `reason` behind
 * a help button, and sends one request per press.
 *
 * Two entry points use the same {@link AssistedActionButton}: the phase tabs
 * (`PhaseTabs.tsx`) and the tech detail dialog. Neither fires anything by rendering;
 * only a press does.
 */

import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import {
  ASSISTED_TECH_PICKERS,
  INVESTABLE_COIN_SOURCES,
  brandenburgForbiddenCells,
  combustionTargets,
  fellOnArrival,
  findCoinSource,
  figuresAt,
  growableCapital,
  isMapCell,
  itemName,
  marketKinds,
  metropolisGrowthsOf,
  mapCellOf,
  metropolisFigureTargets,
  nukeTargetsOf,
  resourceName,
  obsoletableWondersOf,
  destroyableBuildingsOf,
  occupancyOf,
  squareLabel,
  steamPowerDestinations,
  steamPowerFiguresAt,
  steamPowerSources,
  communismPullBackOf,
} from '@civ/engine'
import type { AssistedActionKind, Item, CombustionTarget, PendingRewardView, ResourcePaymentChoice, TechPicker, TurnPhase } from '@civ/engine'

import { useT } from '../i18n/index.js'
import { ApiError, api } from '../lib/api.js'
import { startCancelPick } from '../lib/cancelPick.js'
import { showToast } from '../lib/toasts.js'
import { revealPanel } from '../lib/reveal.js'
import type { PlayerView } from '../lib/api.js'
import type { BuildFlow } from './buildFlow.js'
import { AUTO_OPEN_ATTRIBUTE } from './useAgricultureAutoOpen.js'
import { ChoiceDialog } from './ChoiceDialog.js'
import { endTurnState } from './EndTurn.js'
import { HelpHint } from './HelpHint.js'
import { useMapPicker } from './mapPick.js'
import { ActionCardThumb } from './ActionCardThumb.js'
import { TECH_TEXT } from './techText.js'
import { ItemCard } from './ItemCard.js'
import { paymentIncomplete, paymentStillAvailable, ResourcePaymentPicker, resourcePaymentSelection } from './ResourcePaymentPicker.js'
import { goToHandItem, goToPanel } from './PhaseSummary.js'
import type { Run } from './GameView.js'
import './AssistedActions.css'

type Status = NonNullable<PlayerView['you']>['availableActions'][number]['status']

const STATUS_TEXT: Readonly<Record<Status, string>> = {
  ready: 'Ready',
  used: 'Used',
  'needs-resource': 'Needs resource',
  'wrong-phase': 'Not now',
  'not-owned': 'Not owned',
  unavailable: 'Unavailable',
}

/**
 * A request id per press. It is kept while the outcome is unknown, so a double
 * click or a retry of the same press sends the same id and the server does the
 * action once. It is freed in three cases:
 *
 * - the press succeeded;
 * - the server answered with a status that means it decided not to apply the
 *   write: below 500, except 408 (request timeout) and 429 (too many requests),
 *   which say nothing about whether the write was applied (see
 *   {@link serverDeclined});
 * - the projection shows the action as applied: the kept id is the `id` of a
 *   record in `view.assistedActions`, so the press landed even though its
 *   response was lost, and the next press is a new one (see
 *   {@link dropLandedId}).
 *
 * It is kept for 500 and above (a gateway, or Cloudflare's resource limit, can
 * answer after the Worker applied the write) and for a failure with no response
 * at all (network down, lost response). Kept at module level, keyed on game,
 * viewer and action, so the panel and the dialog share it, a remount (closing the
 * dialog) does not lose it, and another account in the same tab never reuses it.
 */
const pendingRequestIds = new Map<string, string>()
const inFlight = new Set<string>()

/** Whether a press with this key has been sent and has not settled yet. */
export function isPressInFlight(key: string): boolean {
  return inFlight.has(key)
}

/** For tests: forget every kept request id. */
export function resetPendingRequestIds(): void {
  pendingRequestIds.clear()
  inFlight.clear()
}

function newRequestId(): string {
  const random = globalThis.crypto?.randomUUID
  if (typeof random === 'function') return random.call(globalThis.crypto)
  // Old browsers and insecure contexts have no randomUUID. The id only has to be
  // unique per press, not unguessable.
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/**
 * True when the status proves the server decided not to apply the write. A 5xx
 * does not: it can come from a gateway after the Worker did the work. 408 and 429
 * are 4xx but come from the edge or a limiter, not from the game's own decision.
 */
function serverDeclined(status: unknown): boolean {
  return typeof status === 'number' && status < 500 && status !== 408 && status !== 429
}

/**
 * The kept id is the `id` of an applied action in the projection: the press
 * landed. Forget the id, so the next press (a second culture advance, say) is a
 * new request and not an idempotent replay of the first.
 */
function dropLandedId(key: string, view: PlayerView | undefined): void {
  const kept = pendingRequestIds.get(key)
  if (kept !== undefined && view?.assistedActions?.some((record) => record.id === kept)) {
    pendingRequestIds.delete(key)
  }
}

/**
 * One press, with its kept request id. `key` says which press it is: the same key
 * while the outcome is unknown reuses the id, a settled one gets a new id.
 * Resolves to true when the request succeeded.
 */
export function pressOnce(
  key: string,
  run: Run,
  send: (requestId: string) => Promise<PlayerView>,
  view?: PlayerView,
): Promise<boolean> {
  // A second click before the first has settled is the same press.
  if (inFlight.has(key)) return Promise.resolve(false)
  dropLandedId(key, view)
  const requestId = pendingRequestIds.get(key) ?? newRequestId()
  pendingRequestIds.set(key, requestId)
  inFlight.add(key)
  let succeeded = false
  const settle = (): boolean => {
    inFlight.delete(key)
    return succeeded
  }
  return run(async () => {
    try {
      const result = await send(requestId)
      succeeded = true
      pendingRequestIds.delete(key)
      return result
    } catch (caught) {
      // See the comment on pendingRequestIds for which failures spend the id.
      if (caught instanceof ApiError && serverDeclined(caught.status)) {
        pendingRequestIds.delete(key)
      }
      throw caught
    }
  }).then(settle, settle)
}

/** A status that leaves the culture advance on the page, disabled, with its reason behind the `?`. */
const isBlockedHere = (status: Status): boolean => status === 'needs-resource' || status === 'unavailable'

/** Actions whose button does not read "Use <label>". */
const BUTTON_TEXT: Readonly<Partial<Record<AssistedActionKind, string>>> = {
  cultureAdvance: 'Advance culture',
}

/**
 * The card an action belongs to, for its picture: a tech from the public tech list, or a
 * Great Person from the viewer's own hand. Nothing for the other groups, which have no card.
 */
function cardOf(
  candidate: NonNullable<PlayerView['you']>['availableActions'][number],
  view: PlayerView,
): Item | undefined {
  if (candidate.techName !== undefined) return view.techs?.find((tech) => tech.name === candidate.techName)
  // A Start of Turn tech action (Plastics, Ecology) has the group but no `techName`: match on its label.
  if (candidate.group === 'Techs') return view.techs?.find((tech) => tech.name === candidate.label)
  if (candidate.group === 'Great Persons') return view.you?.items?.find((item) => itemName(item) === candidate.label)
  return undefined
}

/** The card's own text for its `?` button: the tech reference text, or the hand card's effect text. */
function cardText(card: Item | undefined, view: PlayerView): string | undefined {
  if (card === undefined) return undefined
  if (card.kind === 'tech') return TECH_TEXT[card.name]
  // Lorenzo de' Medici, Alan Turing and Jim Henson have their own buttons and are not playable cards:
  // their text is the hand item's own.
  return view.you?.playableCards?.find((playable) => playable.itemId === card.id)?.description ?? card.description ?? undefined
}

/**
 * Where an action's name should link: the card or panel that says what it does.
 * A tech card has its place in the tech tree; the other card groups point at the
 * panel that holds them. `undefined` leaves the name as plain text.
 */
function cardLinkOf(
  candidate: NonNullable<PlayerView['you']>['availableActions'][number],
  view: PlayerView,
): { readonly where: string; readonly go: () => void } | undefined {
  if (candidate.techName !== undefined) {
    return { where: 'the tech panel', go: () => goToPanel('techs') }
  }
  if (candidate.group === 'Social policies') {
    return { where: 'the social policy panel', go: () => goToPanel('social-policy', true) }
  }
  if (candidate.group === 'Wonders') {
    return { where: 'the map', go: () => goToPanel('board') }
  }
  if (candidate.group === 'Great Persons') {
    const card = view.you?.items?.find((item) => itemName(item) === candidate.label)
    if (card !== undefined) return { where: 'your hand', go: () => goToHandItem(card.id) }
  }
  return undefined
}

/** What a tech picker has chosen so far, one shape per kind of picker (`ASSISTED_TECH_PICKERS`). */
type TechPick =
  | { readonly kind: 'payment' }
  | { readonly kind: 'resources' }
  | {
      readonly kind: 'gunpowder'
      readonly mode: 'obsolete' | 'destroy'
      readonly wonderPieceId: string
      readonly buildingPieceId: string
    }
  | { readonly kind: 'city'; readonly cityPieceId: string }
  | { readonly kind: 'player'; readonly targetId: string; readonly note: string }
  | { readonly kind: 'coin'; readonly targetId: string; readonly source: string }
  | { readonly kind: 'monarchy'; readonly mode: 'obsolete' | 'kill'; readonly targetId: string; readonly wonderPieceId: string }
  | { readonly kind: 'arenaUnit'; readonly arenaUnitId: string }
  | { readonly kind: 'atomic'; readonly mode: 'extraActions' | 'nuke'; readonly cityPieceId: string }
  | { readonly kind: 'marketResource'; readonly resource: string }

type Opponent = PlayerView['opponents'][number]

/** The viewer's own units in the arena that Metalworking may give attack to: the living, and one that fell the moment it was placed. */
function ownArenaUnits(view: PlayerView) {
  const me = view.you?.playerId
  const arena = view.battle?.arena ?? []
  return arena.filter((unit) => unit.placedBy === me && (!unit.killed || fellOnArrival(arena, unit)))
}

const ATOMIC_NOT_NOW =
  'Atomic Theory is used in your open City Management phase (an extra action with each city) or in your open Movement phase when a city can be nuked.'

/** What Atomic Theory can do in the phase the viewer has open: extra actions in City Management, a nuke in Movement while a city can be nuked. */
function atomicModes(view: PlayerView, hasTarget: boolean): ModeOption<'extraActions' | 'nuke'>[] {
  const open = endTurnState(view)
  const phase = open?.kind === 'open' ? open.phase : undefined
  const modes: ModeOption<'extraActions' | 'nuke'>[] = []
  if (phase === 'CM') modes.push({ value: 'extraActions', label: 'An extra action with each city (City Management)' })
  if (phase === 'MOVEMENT' && hasTarget) modes.push({ value: 'nuke', label: 'Nuke a city (Movement)' })
  return modes
}

/** The wonders a player owns that Monarchy (ancient) or Gunpowder (ancient and medieval) may obsolete, from the public board and the players' names. */
function obsoletableWondersInView(view: PlayerView, eras: readonly ('Ancient' | 'Medieval')[] = ['Ancient']) {
  const me = view.you
  if (me === null) return []
  return obsoletableWondersOf(view.board, [me, ...(view.opponents ?? [])].map((player) => ({ playerId: player.playerId, username: player.username })), eras)
}

/** The buildings on the map Gunpowder may destroy, with the player whose outskirts hold each. */
function destroyableBuildingsInView(view: PlayerView) {
  const me = view.you
  if (me === null) return []
  return destroyableBuildingsOf({ board: view.board, players: [] }, [me, ...(view.opponents ?? [])].map((player) => ({ username: player.username, color: player.color })))
}

/** The cities of other players Atomic Theory may nuke, with what each would take with it: the public board and the players' colours. */
function nukeTargetsInView(view: PlayerView) {
  const me = view.you
  if (me === null) return []
  const owners = [me, ...(view.opponents ?? [])].map((player) => ({ playerId: player.playerId, username: player.username, color: player.color }))
  return nukeTargetsOf({ board: view.board, players: [] }, me.playerId, owners)
}

/** The coin counters of an opponent that hold a coin token (the public status board), with what is on each. */
function coinCountersOf(opponent: Opponent): readonly { readonly key: string; readonly label: string; readonly coins: number }[] {
  return INVESTABLE_COIN_SOURCES.flatMap((key) => {
    const coins = opponent.stats?.coinSources?.[key] ?? 0
    return coins > 0 ? [{ key, label: findCoinSource(key)?.label ?? key, coins }] : []
  })
}

interface PickerFormProps {
  readonly pick: TechPick
  readonly setPick: (pick: TechPick | null) => void
  readonly view: PlayerView
  readonly label: string
  readonly canSubmit: boolean
  readonly picker: TechPicker | undefined
  readonly paymentLabels: readonly string[]
  readonly paymentResources: readonly string[]
  /** The resource selectors, shown first in the popup when the ability pays resources. */
  readonly paymentPicker: ReactNode
  readonly send: (args: Record<string, unknown>) => void
}

/** One way to use an ability that has more than one. Only the modes that can be carried out are offered. */
interface ModeOption<M extends string> {
  readonly value: M
  readonly label: string
}

/**
 * The question a tech ability asks before it is sent, as a popup with OK and Cancel: which resources to pay, which
 * city, which other player (and, for a cancel, what is cancelled as free text), which coin counter, or the mode of
 * Monarchy, Gunpowder and Atomic Theory. A mode or target that cannot be used now is not offered. It decides no rule:
 * it sends what was picked and the engine accepts or refuses it. Nothing is sent by opening it; only OK sends.
 */
function TechPickerForm({ pick, setPick, view, label, canSubmit, picker, paymentLabels, paymentResources, paymentPicker, send }: PickerFormProps): React.JSX.Element {
  const t = useT()
  const opponents = view.opponents ?? []
  // The view is fetched again while the popup is open: what was picked may be gone (a city, a unit, a counter, a player).
  // The selection is worked out here, so the option the list shows is the one that is sent and the one the summary names
  const radioName = useId()
  const stillThere = (ids: readonly string[], wanted: string): string => (ids.includes(wanted) ? wanted : (ids[0] ?? ''))
  const playerIds = opponents.map((opponent) => opponent.playerId)
  const popup = (okDisabled: boolean, onOk: () => void, content: ReactNode): React.JSX.Element => (
    <ChoiceDialog title={label} okDisabled={!canSubmit || okDisabled} onOk={onOk} onCancel={() => setPick(null)}>
      {paymentPicker}
      {content}
    </ChoiceDialog>
  )
  const playerSelect = (list: readonly Opponent[], value: string, onChange: (id: string) => void, hint?: (opponent: Opponent) => string) => (
    <select aria-label="Player" value={value} onChange={(event) => onChange(event.target.value)}>
      {list.map((opponent) => (
        <option key={opponent.playerId} value={opponent.playerId}>
          {opponent.username}
          {hint === undefined ? '' : ` (${hint(opponent)})`}
        </option>
      ))}
    </select>
  )
  // Several modes are a radio group; a single one is just stated, since there is nothing to choose
  const modeChoice = <M extends string>(modes: readonly ModeOption<M>[], mode: M | undefined, onChange: (mode: M) => void, chosenGone = false): ReactNode =>
    modes.length < 2 && !(mode === undefined && modes.length === 1 && chosenGone) ? (
      modes[0] === undefined ? null : <p>{modes[0].label}</p>
    ) : (
      <div className="assisted-any-pick" role="radiogroup" aria-label={`How to use ${label}`}>
        {modes.map((option) => (
          <label key={option.value} className="choice-option">
            <input type="radio" name={radioName} checked={option.value === mode} onChange={() => onChange(option.value)} /> {option.label}
          </label>
        ))}
      </div>
    )
  const paid = paymentLabels.length === 0 ? '' : ` (pay ${listOf(paymentLabels)})`

  if (pick.kind === 'payment' || (pick.kind === 'resources' && picker?.kind === 'resources')) {
    return popup(false, () => send(pick.kind === 'resources' ? { resources: paymentResources } : {}), paymentLabels.length === 0 ? null : <p className="choice-summary">Pay {listOf(paymentLabels)}.</p>)
  }

  if (pick.kind === 'gunpowder') {
    const wonders = obsoletableWondersInView(view, ['Ancient', 'Medieval'])
    const buildings = destroyableBuildingsInView(view)
    const modes: ModeOption<'obsolete' | 'destroy'>[] = []
    if (wonders.length > 0) modes.push({ value: 'obsolete', label: 'Obsolete an ancient or medieval wonder' })
    if (buildings.length > 0) modes.push({ value: 'destroy', label: 'Destroy a building' })
    // A chosen mode that is gone is not swapped for another one: nothing is chosen and OK waits until the player picks again
    const mode = modes.some((option) => option.value === pick.mode) ? pick.mode : undefined
    // The selections follow the view, as the other pickers do: what is gone is replaced by the first left, and with none nothing is chosen
    const wonderId = stillThere(wonders.map((wonder) => wonder.pieceId), pick.wonderPieceId)
    const buildingId = stillThere(buildings.map((building) => building.pieceId), pick.buildingPieceId)
    const wonder = wonders.find((candidate) => candidate.pieceId === wonderId)
    const building = buildings.find((candidate) => candidate.pieceId === buildingId)
    const obsolete = mode === 'obsolete'
    return popup(
      mode === undefined || (obsolete ? wonder === undefined : building === undefined),
      () => send({ resources: paymentResources, ...(obsolete ? { mode: 'obsolete', wonderPieceId: wonderId } : { mode: 'destroy', buildingPieceId: buildingId }) }),
      <>
        {modeChoice(modes, mode, (next) => setPick({ ...pick, mode: next }), true)}
        {obsolete && (
          <select aria-label="Wonder" value={wonderId} onChange={(event) => setPick({ ...pick, wonderPieceId: event.target.value })}>
            {wonders.map((candidate) => (
              <option key={candidate.pieceId} value={candidate.pieceId}>
                {candidate.label} ({candidate.ownerUsername})
              </option>
            ))}
          </select>
        )}
        {mode === 'destroy' && (
          <select aria-label="Building" value={buildingId} onChange={(event) => setPick({ ...pick, buildingPieceId: event.target.value })}>
            {buildings.map((candidate) => (
              <option key={candidate.pieceId} value={candidate.pieceId}>
                {candidate.label} on {candidate.square} ({candidate.ownerUsername === null ? 'no single owner' : `${candidate.ownerUsername}'s outskirts`})
              </option>
            ))}
          </select>
        )}
        {mode === undefined && (
          <p role="status" className="assisted-warning">
            {modes.length === 0 ? `No ancient or medieval wonder is owned by a player and no building stands on the map, so there is nothing to use ${label} on.` : t('Game.Error.ChoiceNoLongerPossible')}
          </p>
        )}
        {mode !== undefined && (
          <p className="muted">
            {obsolete
              ? 'The wonder is marked disabled on the owner list: its owner is cleared and the piece stays, crossed out.'
              : 'The building is removed from the board. Only the undo vote puts it back.'}
          </p>
        )}
        {mode !== undefined && (
          <p className="choice-summary">
            {obsolete ? `Obsolete ${wonder?.label ?? 'a wonder'}` : `Destroy ${building === undefined ? 'a building' : `${building.label} on ${building.square}`}`}
            {paid}
          </p>
        )}
      </>,
    )
  }

  if (pick.kind === 'city') {
    const cities = view.you?.cities ?? []
    const cityId = stillThere(cities.map((city) => city.pieceId), pick.cityPieceId)
    return popup(
      cityId === '',
      () => send({ cityPieceId: cityId }),
      <>
        <select aria-label="City" value={cityId} onChange={(event) => setPick({ kind: 'city', cityPieceId: event.target.value })}>
          {cities.map((city) => (
            <option key={city.pieceId} value={city.pieceId}>
              {city.label} (production {city.estimate})
            </option>
          ))}
        </select>
        <p className="muted">The production bonus lasts this turn.</p>
        <p className="choice-summary">Boost {cities.find((city) => city.pieceId === cityId)?.label ?? 'this city'}</p>
      </>,
    )
  }

  if (pick.kind === 'marketResource') {
    const kinds = marketKinds(view)
    const kind = kinds.includes(pick.resource as (typeof kinds)[number]) ? pick.resource : (kinds[0] ?? '')
    return popup(
      kind === '',
      () => send({ marketResource: kind }),
      <>
        <select aria-label="Resource" value={kind} onChange={(event) => setPick({ kind: 'marketResource', resource: event.target.value })}>
          {kinds.map((name) => (
            <option key={name} value={name}>
              {resourceName(name)}
            </option>
          ))}
        </select>
        <p className="choice-summary">Take {kind === '' ? 'a resource' : resourceName(kind as (typeof kinds)[number])} from the market</p>
      </>,
    )
  }

  if (pick.kind === 'player') {
    const targetId = stillThere(playerIds, pick.targetId)
    const target = opponents.find((opponent) => opponent.playerId === targetId)
    const note = picker?.kind === 'player' ? picker.noteLabel : undefined
    return popup(
      target === undefined,
      () => send({ targetId, ...(pick.note.trim() === '' ? {} : { note: pick.note.trim() }) }),
      <>
        {playerSelect(opponents, targetId, (id) => setPick({ ...pick, targetId: id }))}
        {note !== undefined && (
          <input
            type="text"
            aria-label={note}
            placeholder={note}
            maxLength={80}
            value={pick.note}
            onChange={(event) => setPick({ ...pick, note: event.target.value })}
          />
        )}
        <p className="choice-summary">
          Use {label} on {target?.username ?? 'a player'}
        </p>
      </>,
    )
  }

  if (pick.kind === 'coin') {
    const targetId = stillThere(playerIds, pick.targetId)
    const target = opponents.find((opponent) => opponent.playerId === targetId)
    const counters = target === undefined ? [] : coinCountersOf(target)
    const sourceKey = stillThere(counters.map((counter) => counter.key), pick.source)
    const chosen = counters.find((counter) => counter.key === sourceKey)
    return popup(
      chosen === undefined,
      () => send({ targetId, source: sourceKey }),
      <>
        {playerSelect(
          opponents,
          targetId,
          (id) => {
            const next = opponents.find((opponent) => opponent.playerId === id)
            setPick({ kind: 'coin', targetId: id, source: (next === undefined ? undefined : coinCountersOf(next)[0])?.key ?? '' })
          },
          (opponent) => `${coinCountersOf(opponent).reduce((total, counter) => total + counter.coins, 0)} coin tokens`,
        )}
        <select aria-label="Coin counter" value={sourceKey} onChange={(event) => setPick({ ...pick, source: event.target.value })}>
          {counters.map((counter) => (
            <option key={counter.key} value={counter.key}>
              {counter.label} ({counter.coins})
            </option>
          ))}
        </select>
        {counters.length === 0 && <p role="status" className="assisted-warning">{target?.username ?? 'That player'} holds no coin token.</p>}
        <p className="choice-summary">Discard a coin from {chosen?.label ?? 'a counter'}</p>
      </>,
    )
  }

  if (pick.kind === 'arenaUnit') {
    const units = ownArenaUnits(view)
    const unitId = stillThere(units.map((unit) => unit.id), pick.arenaUnitId)
    const chosen = units.find((unit) => unit.id === unitId)
    return popup(
      chosen === undefined,
      () => send({ arenaUnitId: unitId }),
      <>
        <select aria-label="Unit" value={unitId} onChange={(event) => setPick({ kind: 'arenaUnit', arenaUnitId: event.target.value })}>
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {itemName(unit.unit)} (front {unit.position + 1}, attack {unit.attack})
            </option>
          ))}
        </select>
        <p className="muted">Adds 3 to the attack shown on the unit.</p>
        <p className="choice-summary">Add 3 attack to {chosen === undefined ? 'a unit' : itemName(chosen.unit)}</p>
      </>,
    )
  }

  if (pick.kind === 'atomic') {
    const targets = nukeTargetsInView(view)
    // Only what the open phase accepts is offered: an extra action with each city in City Management, a nuke in Movement
    const modes = atomicModes(view, targets.length > 0)
    // A chosen mode that is gone (the phase moved on, the last target was lost) is not swapped for another one: nothing is
    // chosen and OK waits until the player picks again
    const mode = modes.some((option) => option.value === pick.mode) ? pick.mode : undefined
    const nuke = mode === 'nuke'
    // Never preselect the player's own city: the default is another player's city, and with only their own the player picks one
    const nukeId = targets.some((candidate) => candidate.pieceId === pick.cityPieceId)
      ? pick.cityPieceId
      : (targets.find((candidate) => !candidate.own)?.pieceId ?? '')
    const target = targets.find((candidate) => candidate.pieceId === nukeId)
    return popup(
      mode === undefined || (nuke && target === undefined),
      () => {
        if (!nuke) return send({ mode: 'extraActions' })
        if (target !== undefined && window.confirm(`Nuke ${target.label} of ${target.ownerUsername}${target.own ? ' (your own city)' : ''}? The city and everything in its outskirts is destroyed, whoever owns it.`)) {
          send({ mode: 'nuke', cityPieceId: target.pieceId })
        }
      },
      <>
        {modeChoice(modes, mode, (next) => setPick({ ...pick, mode: next }), true)}
        {mode === undefined && (
          <p role="status" className="assisted-warning">
            {modes.length === 0 ? ATOMIC_NOT_NOW : t('Game.Error.ChoiceNoLongerPossible')}
          </p>
        )}
        {nuke && (
          <>
            <select aria-label="City to nuke" value={nukeId} onChange={(event) => setPick({ ...pick, cityPieceId: event.target.value })}>
              {nukeId === '' && <option value="">Choose a city</option>}
              {targets.map((candidate) => (
                <option key={candidate.pieceId} value={candidate.pieceId}>
                  {candidate.label} of {candidate.ownerUsername}{candidate.own ? ' (yours)' : ''}
                </option>
              ))}
            </select>
            {target !== undefined && (
              <p className="muted">
                Destroys the city{target.destroyed.length === 0 ? '' : ` with ${target.destroyed.map((item) => `${item.label}${item.square === null ? '' : ` (${item.square})`}`).join(', ')}`}. Only the undo vote brings it back.
              </p>
            )}
          </>
        )}
        {mode !== undefined && <p className="choice-summary">{nuke ? `Nuke ${target?.label ?? 'a city'}` : 'Allow an extra action with each city'}</p>}
      </>,
    )
  }

  if (pick.kind === 'monarchy') {
    // Only what can be done now is offered: an ancient wonder a player owns to obsolete, an opponent holding a unit card to
    // kill from. No unit is killed while a battle is on (the game refuses it)
    const wonders = obsoletableWondersInView(view)
    const killTargets = view.battle != null ? [] : opponents.filter((opponent) => opponent.publicHand.units > 0)
    const modes: ModeOption<'obsolete' | 'kill'>[] = []
    if (wonders.length > 0) modes.push({ value: 'obsolete', label: 'Obsolete an ancient wonder' })
    if (killTargets.length > 0) modes.push({ value: 'kill', label: 'Kill a random unit' })
    // A chosen mode that is gone is not swapped for another one: nothing is chosen and OK waits until the player picks again
    const mode = modes.some((option) => option.value === pick.mode) ? pick.mode : undefined
    const kill = mode === 'kill'
    const targetId = stillThere(killTargets.map((opponent) => opponent.playerId), pick.targetId)
    const target = killTargets.find((opponent) => opponent.playerId === targetId)
    // The selection follows the view: a wonder that is gone is replaced by the first one left
    const wonderId = stillThere(wonders.map((wonder) => wonder.pieceId), pick.wonderPieceId)
    const wonder = wonders.find((candidate) => candidate.pieceId === wonderId)
    return popup(
      mode === undefined || (kill ? target === undefined : wonder === undefined),
      () => send(kill ? { mode: 'kill', targetId } : { mode: 'obsolete', wonderPieceId: wonderId }),
      <>
        {modeChoice(modes, mode, (next) => setPick({ ...pick, mode: next }), true)}
        {mode === 'obsolete' && (
          <select aria-label="Wonder" value={wonderId} onChange={(event) => setPick({ ...pick, wonderPieceId: event.target.value })}>
            {wonders.map((candidate) => (
              <option key={candidate.pieceId} value={candidate.pieceId}>
                {candidate.label} ({candidate.ownerUsername})
              </option>
            ))}
          </select>
        )}
        {kill && playerSelect(killTargets, targetId, (id) => setPick({ ...pick, targetId: id }), (opponent) => `${opponent.publicHand.units} units in hand`)}
        {mode === undefined && (
          <p role="status" className="assisted-warning">
            {modes.length === 0 ? `There is nothing to use ${label} on now.` : t('Game.Error.ChoiceNoLongerPossible')}
          </p>
        )}
        {mode !== undefined && (
          <p className="muted">
            {kill
              ? 'A random unit card is taken from that player\'s hand and discarded.'
              : 'The wonder is marked disabled on the owner list: its owner is cleared and the piece stays, crossed out.'}
          </p>
        )}
        {mode !== undefined && (
          <p className="choice-summary">{kill ? `Kill a unit of ${target?.username ?? 'a player'}` : `Obsolete ${wonder?.label ?? 'a wonder'}`}</p>
        )}
      </>,
    )
  }

  return <></>
}

interface ButtonProps {
  readonly action: AssistedActionKind
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
  /** `full` shows the status tag; a tight table cell uses `blocked`. */
  readonly detail?: 'full' | 'blocked'
  /**
   * `help` keeps the reason behind the `?`; `inline` shows it as text, for a
   * dialog that already is the card reference (no second modal on top).
   */
  readonly reasonPlacement?: 'help' | 'inline'
  readonly className?: string
  /** Replaces the default "Use <label>" text. */
  readonly children?: ReactNode
  /** Called after a press that went through, once the page has the fresh view. */
  readonly onDone?: (() => void) | undefined
  /** Called before an action that opens the board picker, so a dialog can close first. */
  readonly onBeforePress?: (() => void) | undefined
}

/** What a resource list looks like in a button: "Iron", "Iron and Wheat", "Iron, Wheat and Silk". */
const listOf = (names: readonly string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`

/**
 * What the player is asked before a card that was used this turn is used again.
 * Some Great Persons and culture cards allow it and are not built, so the player
 * is the override, the way the Draw button asks first when it is not your turn.
 */
/** The techs that cancel with a Spy: their button picks the Spy, then the log's Cancel button picks what to cancel. */
/** Whether the action is one of the techs that cancel from the log (Writing, Civil Service, Mass Media). */
export const isCancelTechAction = (action: AssistedActionKind): boolean => TECH_CANCEL.has(action)

const TECH_CANCEL: ReadonlyMap<AssistedActionKind, string> = new Map<AssistedActionKind, string>([
  ['writing', 'Writing'],
  ['civilService', 'Civil Service'],
  ['massMedia', 'Mass Media'],
])

export const usedAgainQuestion = (label: string): string =>
  `You have already used ${label} this turn. The rules allow it once per turn. Use it again?`

/**
 * One button for one assisted action. Renders nothing for a spectator or when
 * the viewer has no state for the action. Disabled unless the status is `ready`
 * or it is `used` and repeatable; the reason is in the button's title and behind
 * its `?` help, not on the page. A repeatable `used` card stays pressable: a
 * press asks first and sends `confirmedRepeat` only after a yes. A rule that
 * allows the action once and gives no second use (a social policy or a wonder)
 * leaves its used button disabled instead.
 */
export function AssistedActionButton({
  action,
  gameId,
  view,
  busy,
  readOnly,
  run,
  detail = 'full',
  reasonPlacement = 'help',
  className = 'small',
  children,
  onDone,
  onBeforePress,
}: ButtonProps): React.JSX.Element | null {
  const state = view.you?.availableActions?.find((candidate) => candidate.action === action)
  const mapPicker = useMapPicker()
  const [hint, setHint] = useState<string | null>(null)
  // The tech dialog closes when its button starts a map pick, and takes this button with it
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  /** Says why a map pick came to nothing: beside the button, or in a toast when the button is gone. */
  const explain = (message: string): void => {
    setHint(message)
    if (!here.current) showToast('error', message)
  }
  const hintRef = useRef<HTMLSpanElement>(null)
  // Bumped to bring the hint into view, once it is on the page
  const [showHint, setShowHint] = useState(0)
  useEffect(() => {
    if (showHint > 0) hintRef.current?.scrollIntoView?.({ block: 'center' })
  }, [showHint])
  // The tech abilities that ask something first (`ASSISTED_TECH_PICKERS`): what the player has picked so far, or `null` while the picker is closed
  const [pick, setPick] = useState<TechPick | null>(null)
  const [paymentPick, setPaymentPick] = useState<readonly ResourcePaymentChoice[]>([])
  // Combustion: whether the army picker is open. The armies it offers are worked out from the current view on every render, so the
  // square and building a button names are what the engine will work out for that army when it is pressed
  const [armyPickOpen, setArmyPickOpen] = useState(false)
  // The army chosen in that popup; the one shown is worked out from the current view
  const [armyChoice, setArmyChoice] = useState('')
  const armyRadioName = useId()
  if (view.you === null || state === undefined) return null
  const NO_ARMY_TARGET = 'None of your armies stands on a building of another player or outside every city, or on another player\'s walled city.'
  // The map in the projection carries every city and building; the owner of a building is read from the cities' outskirts
  const armyTargets: readonly CombustionTarget[] = armyPickOpen ? combustionTargets({ board: view.board, players: [] }, view.you) : []
  // The army shown is the one sent: a choice that is gone after a refresh falls back to the first army left
  const armyChosen = armyTargets.find((target) => target.pieceId === armyChoice) ?? armyTargets[0]

  const ready = state.status === 'ready'
  const used = state.status === 'used'
  // Shakespeare's skip is a choice during the normal advance, not a second button.
  // It can be the only legal move when the normal landing is blocked.
  const skip =
    action === 'cultureAdvance'
      ? view.you.availableActions?.find(
          (candidate) => candidate.action === 'cultureAdvanceSkip' && candidate.status === 'ready',
        )
      : undefined
  // A used action is pressable only when its rule allows the player to confirm
  // another use; a strict-once policy or wonder stays disabled. A projection
  // without the flag predates it and keeps the old repeat behaviour.
  const pressable = ready || skip !== undefined || (used && state.repeatable !== false && !TECH_CANCEL.has(action))
  const shownReason = !ready && skip !== undefined ? skip.reason : state.reason
  const shownStatus = !ready && skip !== undefined ? 'ready' : state.status
  const warning = ready ? state.warning : skip?.warning
  const rev = view.rev
  const playerId = view.you.playerId
  const payment = state.payment
  const selectedPayments =
    payment === undefined || !paymentStillAvailable(payment, paymentPick)
      ? []
      : resourcePaymentSelection(payment, paymentPick)
  const payments = selectedPayments.map((option) => option.choice)
  const withPayments = (args: Record<string, unknown>): Record<string, unknown> =>
    payment === undefined ? args : { ...args, payments }
  const payable = payment === undefined
    ? pick?.kind !== 'resources' && pick?.kind !== 'gunpowder'
    : selectedPayments.length === payment.cost.length && !paymentIncomplete(selectedPayments)

  const pressCommunism = async (chosenPayments?: readonly ResourcePaymentChoice[]): Promise<void> => {
    if (mapPicker === null) return
    if (used && !window.confirm(usedAgainQuestion(state.label))) return
    onBeforePress?.()
    const cells: { column: number; row: number; label: string }[] = []
    for (let row = 0; row < view.board.rows; row += 1) {
      for (let column = 0; column < view.board.columns; column += 1) {
        if (isMapCell(view.board, column, row)) {
          cells.push({ column, row, label: squareLabel({ column, row }) })
        }
      }
    }
    // A figure that already walked on goes back, which undoes what was done since: say so before the Spy is spent
    const movedBack = (cell: { column: number; row: number }): string => {
      const pull = communismPullBackOf(view.board, view.opponents, view.activeTurn?.turnNumber ?? 0, cell)
      return pull === null ? '' : pull.figures.map((figure) => `${figure.username}'s ${figure.label}`).join(' and ')
    }
    const picked = await mapPicker.begin({
      title: 'the Communism square',
      cells,
      describeCell: (cell) => {
        const who = movedBack(cell)
        return `Lock ${cell.label} with Communism${who === '' ? '' : ` and move ${who} back to it`}`
      },
    })
    if (picked === null) return
    const square = { column: picked.column, row: picked.row }
    const who = movedBack(square)
    if (who !== '' && !window.confirm(`Move ${who} back to ${picked.label}? Everything done since that walk is undone, by every player. A battle starts if that puts their army with another player\'s.`)) return
    const key = `${gameId}:${playerId}:communism:${square.column},${square.row}`
    if (inFlight.has(key)) return
    void pressOnce(
      key,
      run,
      (requestId) => api.actionWithArgs(gameId, 'communism', requestId, rev, { square, ...(chosenPayments === undefined ? {} : { payments: chosenPayments }) }, used),
      view,
    ).then((done) => {
      if (done) onDone?.()
    })
  }

  const pressSteamPower = async (chosenPayments?: readonly ResourcePaymentChoice[]): Promise<void> => {
    if (mapPicker === null || view.you === null) return
    const viewer = view.you
    if (used && !window.confirm(usedAgainQuestion(state.label))) return
    const turnNumber = view.activeTurn?.turnNumber ?? 0
    const locked = (cell: { column: number; row: number }): boolean =>
      view.communismLocks.some((square) => square.column === cell.column && square.row === cell.row)
    const sources = steamPowerSources(view.board, viewer, turnNumber)
      .filter((cell) => !locked(cell))
      .map((cell) => ({ ...cell, label: squareLabel(cell) }))
    if (sources.length === 0) {
      setHint('None of your figures can be moved: they are on no map square, locked by Communism, or already moved by Galileo or Steam Power.')
      return
    }
    setHint(null)
    onBeforePress?.()
    const from = await mapPicker.begin({
      title: 'the Steam Power source square',
      cells: sources,
      describeCell: (cell) => `Move all your figures on ${cell.label} with Steam Power`,
    })
    if (from === null) return
    const figures = steamPowerFiguresAt(view.board, viewer, from, turnNumber)
    const forbidden = brandenburgForbiddenCells(view.brandenburgZones, viewer.playerId)
    const destinations = steamPowerDestinations(view.board, viewer, viewer.stackingLimit, figures, from, forbidden)
    const occupancy = occupancyOf(view.board, viewer)
    if (destinations.length === 0) {
      explain('There is no water square these figures may be moved to.')
      return
    }
    const to = await mapPicker.begin({
      title: 'the Steam Power water square',
      cells: destinations.map((cell) => ({
        ...cell,
        ...(occupancy.foreign.has(`${cell.column},${cell.row}`)
          ? { note: 'Another player\'s figure stands here. Steam Power starts no battle and kills no scouts: start any battle yourself.' }
          : {}),
      })),
      describeCell: (cell) => `Move your figures to ${cell.label}`,
    })
    if (to === null) return
    const count = `${figures.length} ${figures.length === 1 ? 'figure' : 'figures'}`
    const sameSquare = to.column === from.column && to.row === from.row
    if (
      !window.confirm(
        sameSquare
          ? `Lock ${count} on ${squareLabel(from)} with Steam Power (spends a Silk)?`
          : `Move ${count} from ${squareLabel(from)} to ${squareLabel(to)} with Steam Power (spends a Silk)?`,
      )
    ) {
      return
    }
    const source = { column: from.column, row: from.row }
    const target = { column: to.column, row: to.row }
    const key = `${gameId}:${playerId}:steamPower:${source.column},${source.row}:${target.column},${target.row}`
    if (inFlight.has(key)) return
    void pressOnce(
      key,
      run,
      (requestId) => api.actionWithArgs(gameId, 'steamPower', requestId, rev, { from: source, to: target, ...(chosenPayments === undefined ? {} : { payments: chosenPayments }) }, used),
      view,
    ).then((done) => {
      if (done) onDone?.()
    })
  }

  // Agriculture: the squares the capital can grow onto are highlighted on the map, one per legal side, and the square tapped names the side.
  // The legal ones are worked out from the public board here, as the engine does when the press arrives (which decides again)
  const pressAgriculture = async (): Promise<void> => {
    if (mapPicker === null || view.you === null) return
    const you = view.you
    const scene = { board: view.board, players: [] }
    const capital = growableCapital(scene, you)
    const legal = capital === undefined ? [] : metropolisGrowthsOf(scene, you, capital).filter((growth) => growth.ok)
    if (legal.length === 0) {
      setHint(state.reason)
      return
    }
    setHint(null)
    onBeforePress?.()
    let title = 'the side your capital grows on'
    // A side whose figures have nowhere to go is not offered again
    let open = legal
    let direction: (typeof legal)[number]['direction']
    let figureTarget: { readonly column: number; readonly row: number } | undefined
    for (;;) {
      const picked = await mapPicker.begin({
        title,
        cells: open.map((growth) => ({ ...growth.cell, label: growth.square })),
        describeCell: (cell) => {
          const growth = legal.find((candidate) => candidate.cell.column === cell.column && candidate.cell.row === cell.row)
          return `Grow your capital ${growth?.direction ?? ''} onto ${cell.label}` +
            (growth?.overbuilt ?? []).map((piece) => piece.category === 'greatperson'
              ? `, returning ${piece.label} to reserve`
              : `, destroying ${piece.label}`).join('')
        },
      })
      if (picked === null) return
      const growth = open.find((candidate) => candidate.cell.column === picked.column && candidate.cell.row === picked.row)
      if (growth === undefined) return
      const displaced = figuresAt(view.board, you, growth.cell)
      const hasFigures = displaced.length > 0
      if (hasFigures && capital !== undefined) {
        const targets = metropolisFigureTargets({ board: view.board, players: [you, ...view.opponents] }, you, capital, growth.cell, brandenburgForbiddenCells(view.brandenburgZones, you.playerId))
        if (targets.length === 0) {
          if (open.length === 1) explain('No neighbouring outskirts square can hold all the displaced figures. Relocate them by hand first.')
          else setHint('No neighbouring outskirts square can hold all the displaced figures. Relocate them by hand first.')
          open = open.filter((side) => side !== growth)
          if (open.length === 0) {
            // Nothing left to ask, so the page goes back to the hint
            setShowHint((count) => count + 1)
            return
          }
          // The hint is beside the button, which a phone has scrolled away from: the bar says it too, and asks again
          title = `another side. No square can take the figures on ${growth.square}, so move them by hand first`
          continue
        }
        // A side that works ends what an earlier one said
        setHint(null)
        const home = mapCellOf(view.board, capital)
        const who = displaced.length > 1 ? 'your figures move' : `your ${displaced[0]?.assetId.endsWith('scout') ? 'scout' : 'army'} moves`
        const target = await mapPicker.begin({
          title: `where ${who} to (the metropolis takes ${growth.square})`,
          cells: targets,
          // The metropolis is on the map before the question, so it is clear that the side was chosen
          ...(home === null ? {} : { placed: { label: 'Metropolis', cells: [home, growth.cell] } }),
          describeCell: (cell) => `Move all displaced figures to ${cell.label}` +
            (occupancyOf(view.board, you).foreign.has(`${cell.column},${cell.row}`) ? ', onto enemy figures: settle the battle by hand' : ''),
        })
        if (target === null) return
        figureTarget = { column: target.column, row: target.row }
      }
      direction = growth.direction
      break
    }
    const key = `${gameId}:${playerId}:agriculture:${direction}`
    if (inFlight.has(key)) return
    void pressOnce(
      key,
      run,
      (requestId) => api.actionWithArgs(gameId, 'agriculture', requestId, rev, { direction, ...(figureTarget === undefined ? {} : { figureTarget }) }, used),
      view,
    ).then((done) => {
      if (done) onDone?.()
    })
  }

  // The two pickers submit later than the button that opened them, so they carry the button's own guard
  // (busy, read-only, still pressable), and a repeat use is confirmed when they submit, against the state then
  const canSubmit = !busy && !readOnly && pressable && payable

  const pressCombustion = (): void => {
    if (view.you === null) return
    if (combustionTargets({ board: view.board, players: [] }, view.you).length === 0) {
      setHint(NO_ARMY_TARGET)
      return
    }
    setHint(null)
    setArmyChoice('')
    setArmyPickOpen(true)
  }

  const burnWith = (target: CombustionTarget): void => {
    if (!canSubmit) return
    const key = `${gameId}:${playerId}:combustion:${target.pieceId}`
    if (inFlight.has(key)) return
    // Cancelling the question keeps the picker open
    if (used && !window.confirm(usedAgainQuestion(state.label))) return
    setArmyPickOpen(false)
    void pressOnce(
      key,
      run,
      (requestId) => api.actionWithArgs(gameId, 'combustion', requestId, rev, withPayments({ pieceId: target.pieceId }), used),
      view,
    ).then((done) => {
      if (done) onDone?.()
    })
  }

  // One submit for every picker: the same guard as the button, a repeat use is confirmed now and not when the picker
  // opened, and declining keeps the picker open
  const sendPick = (args: Record<string, unknown>): void => {
    if (!canSubmit) return
    const cancelTech = TECH_CANCEL.get(action)
    if (cancelTech !== undefined) {
      const spy = payments[0]
      if (spy === undefined) return
      setPick(null)
      // A tech's detail dialog is closed first, or its backdrop would cover the log the Cancel buttons are in
      onDone?.()
      startCancelPick({ name: cancelTech, tech: cancelTech, payment: spy })
      revealPanel('log')
      return
    }
    if (action === 'communism' || action === 'steamPower') {
      setPick(null)
      if (action === 'communism') void pressCommunism(payments)
      else void pressSteamPower(payments)
      return
    }
    const paidArgs = withPayments(args)
    const key = `${gameId}:${playerId}:${action}:${JSON.stringify(paidArgs)}`
    if (inFlight.has(key)) return
    if (used && !window.confirm(usedAgainQuestion(state.label))) return
    setPick(null)
    void pressOnce(
      key,
      run,
      (requestId) => api.actionWithArgs(gameId, action, requestId, rev, paidArgs, used),
      view,
    ).then((done) => {
      if (done) onDone?.()
    })
  }

  const openPicker = (picker: TechPicker): void => {
    const opponents = view.opponents ?? []
    setHint(null)
    switch (picker.kind) {
      case 'resources':
        setPick({ kind: 'resources' })
        return
      case 'gunpowder': {
        const wonder = obsoletableWondersInView(view, ['Ancient', 'Medieval'])[0]
        const building = destroyableBuildingsInView(view)[0]
        if (wonder === undefined && building === undefined) {
          setHint('No ancient or medieval wonder is owned by a player and no building stands on the map, so Gunpowder has nothing to act on.')
          return
        }
        setPick({
          kind: 'gunpowder',
          mode: wonder === undefined ? 'destroy' : 'obsolete',
          wonderPieceId: wonder?.pieceId ?? '',
          buildingPieceId: building?.pieceId ?? '',
        })
        return
      }
      case 'city': {
        const city = view.you?.cities?.[0]
        if (city === undefined) {
          setHint('You have no city on the map to give production to.')
          return
        }
        setPick({ kind: 'city', cityPieceId: city.pieceId })
        return
      }
      case 'player': {
        const first = opponents[0]
        if (first === undefined) {
          setHint('There is no other player.')
          return
        }
        setPick({ kind: 'player', targetId: first.playerId, note: '' })
        return
      }
      case 'coin': {
        const target = opponents.find((opponent) => coinCountersOf(opponent).length > 0)
        if (target === undefined) {
          setHint('No opponent holds a coin token.')
          return
        }
        setPick({ kind: 'coin', targetId: target.playerId, source: coinCountersOf(target)[0]?.key ?? '' })
        return
      }
      case 'arenaUnit': {
        const unit = ownArenaUnits(view)[0]
        if (unit === undefined) {
          setHint('You have no living unit of your own in the arena.')
          return
        }
        setPick({ kind: 'arenaUnit', arenaUnitId: unit.id })
        return
      }
      case 'atomic': {
        // Only a mode the open phase accepts opens the popup; with none the player is told why and nothing opens
        const targets = nukeTargetsInView(view)
        const first = atomicModes(view, targets.length > 0)[0]
        if (first === undefined) {
          setHint(ATOMIC_NOT_NOW)
          return
        }
        setPick({ kind: 'atomic', mode: first.value, cityPieceId: targets.find((target) => !target.own)?.pieceId ?? '' })
        return
      }
      case 'marketResource': {
        const first = marketKinds(view)[0]
        if (first === undefined) {
          setHint('The market has no resource token left.')
          return
        }
        setPick({ kind: 'marketResource', resource: first })
        return
      }
      case 'monarchy': {
        // Only a choice that can be carried out is offered; with none the player is told why and nothing opens
        const wonder = obsoletableWondersInView(view)[0]
        const target = view.battle != null ? undefined : opponents.find((opponent) => opponent.publicHand.units > 0)
        if (wonder === undefined && target === undefined) {
          setHint(
            view.battle != null
              ? 'No ancient wonder is owned by a player, and no unit is killed while a battle is on, so Monarchy has nothing to act on.'
              : 'No ancient wonder is owned by a player and no opponent holds a unit card, so Monarchy has nothing to act on.',
          )
          return
        }
        setPick({ kind: 'monarchy', mode: wonder === undefined ? 'kill' : 'obsolete', targetId: target?.playerId ?? '', wonderPieceId: wonder?.pieceId ?? '' })
        return
      }
    }
  }

  const press = (): void => {
    setPaymentPick(payment === undefined ? [] : resourcePaymentSelection(payment).map((option) => option.choice))
    if (TECH_CANCEL.has(action) && payment !== undefined) {
      setPick({ kind: 'payment' })
      return
    }
    const picker = ASSISTED_TECH_PICKERS.get(action)
    if (picker !== undefined) {
      openPicker(picker)
      return
    }
    if (action === 'combustion') {
      pressCombustion()
      return
    }
    if (action === 'communism') {
      if (payment !== undefined) setPick({ kind: 'payment' })
      else void pressCommunism()
      return
    }
    if (action === 'steamPower') {
      if (payment !== undefined) setPick({ kind: 'payment' })
      else void pressSteamPower()
      return
    }
    if (action === 'agriculture') {
      void pressAgriculture()
      return
    }
    if (payment !== undefined) {
      setPick({ kind: 'payment' })
      return
    }
    let chosen = action
    if (skip !== undefined && !used) {
      const question = `William Shakespeare can skip the occupied culture space(s). ${skip.reason} Skip them?`
      if (window.confirm(question)) chosen = 'cultureAdvanceSkip'
      else if (!ready) return
    }
    const key = `${gameId}:${playerId}:${chosen}`
    if (used) {
      // A press already on its way is the same press: do not ask a second time.
      if (inFlight.has(key)) return
      // Cancelling asks nothing of the server and leaves any kept request id as it is.
      if (!window.confirm(usedAgainQuestion(state.label))) return
    }
    void pressOnce(
      key,
      run,
      (requestId) =>
        used
          ? api.performAction(gameId, chosen, requestId, rev, true)
          : api.performAction(gameId, chosen, requestId, rev),
      view,
    ).then((done) => {
      if (done) onDone?.()
    })
  }

  return (
    <span className="assisted-action">
      <button
        type="button"
        className={className}
        disabled={busy || readOnly || !pressable || ((action === 'communism' || action === 'steamPower' || action === 'agriculture') && mapPicker === null)}
        title={shownReason}
        onClick={press}
        {...(action === 'agriculture' ? { [AUTO_OPEN_ATTRIBUTE]: action } : {})}
      >
        {children ?? state.buttonText ?? BUTTON_TEXT[action] ?? `Use ${state.label}`}
      </button>
      {detail === 'full' && <span className="tag">{STATUS_TEXT[shownStatus]}</span>}
      {reasonPlacement === 'inline' ? (
        <span className="muted assisted-reason">{shownReason}</span>
      ) : (
        <HelpHint label={state.label}>{shownReason}</HelpHint>
      )}
      {warning !== undefined && (
        <span role="status" className="assisted-warning">
          {payment !== undefined && 'Automatic payment: '}
          {warning}
        </span>
      )}
      {hint !== null && (
        <span ref={hintRef} role="status" className="assisted-warning">
          {hint}
        </span>
      )}
      {armyPickOpen && (
        <ChoiceDialog title={state.label} okDisabled={!canSubmit || armyChosen === undefined} onOk={() => armyChosen !== undefined && burnWith(armyChosen)} onCancel={() => setArmyPickOpen(false)}>
          {payment !== undefined && <ResourcePaymentPicker payment={payment} selected={selectedPayments} onChange={setPaymentPick} />}
          <div className="assisted-any-pick" role="radiogroup" aria-label="Army that uses Combustion">
            {armyTargets.map((target) => (
              <label key={target.pieceId} className="choice-option">
                <input type="radio" name={armyRadioName} checked={target.pieceId === armyChosen?.pieceId} onChange={() => setArmyChoice(target.pieceId)} /> Army on {squareLabel(target)}: destroy {target.subject}
              </label>
            ))}
            {armyTargets.length === 0 && <p role="status" className="assisted-warning">{NO_ARMY_TARGET}</p>}
          </div>
          {armyChosen !== undefined && (
            <p className="muted">
              {armyChosen.walls ? 'The city marker is turned back to its unwalled side.' : 'The building is removed from the map.'} Only the undo vote brings it back.
            </p>
          )}
        </ChoiceDialog>
      )}
      {pick !== null && (
        <TechPickerForm
          pick={pick}
          setPick={setPick}
          view={view}
          label={state.label}
          canSubmit={canSubmit}
          picker={ASSISTED_TECH_PICKERS.get(action)}
          paymentLabels={selectedPayments.map((option) => option.label)}
          paymentResources={payments.map((choice) => choice.resource)}
          paymentPicker={payment === undefined ? null : <ResourcePaymentPicker payment={payment} selected={selectedPayments} onChange={setPaymentPick} />}
          send={sendPick}
        />
      )}
    </span>
  )
}

interface PanelProps {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
  /** The Build flow GameView shares with the board. Without it the city cards have no Build button. */
  readonly build?: BuildFlow | undefined
}

/**
 * Whether "Your actions" is on the page: the viewer has an action for a card they
 * hold, a card choice, a conquest offer, loot or the Chinese save waiting, a setup to do, a city on the map, or a turn to end (a player in a
 * game that is running). Never for a spectator. The game page asks too, so the
 * Actions shortcut is not a dead button.
 */
export function hasActionsPanel(view: PlayerView): boolean {
  return (
    endTurnState(view) !== null ||
    (view.you?.availableActions ?? []).some((candidate) => candidate.status !== 'not-owned') ||
    (view.you?.pendingRewards?.length ?? 0) > 0 ||
    (view.you?.conquestOffers?.length ?? 0) > 0 ||
    (view.you?.barbarianOffers?.length ?? 0) > 0 ||
    // Loot to take, or taken and still to undo, and the public line about another player's
    (view.you?.lootClaims ?? []).some((claim) => claim.open || claim.taken.length > 0) ||
    (view.you !== null && (view.lootClaims ?? []).some((claim) => claim.winnerId !== view.you?.playerId && claim.remaining > 0)) ||
    (view.you?.chineseSave?.units.length ?? 0) > 0 ||
    // A cancellation of the viewer's action that asks whether to undo what was played after it
    view.cancellations?.laterUndo != null ||
    (view.you?.startOfTurn?.spanish ?? null) !== null ||
    (view.you?.startOfTurn?.houseFreeBuildings?.length ?? 0) > 0 ||
    // The setup before turn 1 (#374) is the first tab of the panel
    (view.you?.setup ?? null) !== null ||
    (view.you?.cities?.length ?? 0) > 0
  )
}

const isFreeUnitAction = (action: AssistedActionKind): boolean => action.startsWith('militaryTradition:')

/** The unit types Military Tradition offers the viewer right now: empty unless an army was just built. */
export const freeUnitOffers = (view: PlayerView): readonly AssistedActionKind[] =>
  (view.you?.availableActions ?? [])
    .filter((candidate) => isFreeUnitAction(candidate.action) && candidate.status === 'ready')
    .map((candidate) => candidate.action)

/** Military Tradition's free unit, asked for as soon as the army is built, whichever phase tab is open. */
export function FreeUnitPrompt({ gameId, view, busy, readOnly, run }: PanelProps): React.JSX.Element | null {
  const offers = freeUnitOffers(view)
  if (offers.length === 0) return null
  return (
    <section className="phase-group" aria-label="Free unit">
      <h3 className="phase-group-title">Military Tradition: you get a free unit</h3>
      <ul className="assisted-actions">
        {offers.map((action) => (
          <li key={action}>
            <AssistedActionButton action={action} gameId={gameId} view={view} busy={busy} readOnly={readOnly} run={run} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The buttons of one phase, grouped under the heading each action names. Actions for
 * a card the player does not hold are left out, so the list stays short; so are blocked
 * ones, except the culture advance, which stays disabled with its reason. `'ANY'`
 * actions are listed in every phase. `onDone` runs after a press that went through, with
 * the action that was pressed.
 */
export function AssistedActionGroups({
  gameId,
  view,
  busy,
  readOnly,
  run,
  offTurnRun = run,
  phase,
  onDone,
}: PanelProps & {
  /** For actions played in any player's movement: `run` without the "not your turn" question. */
  readonly offTurnRun?: PanelProps['run'] | undefined
  readonly phase: TurnPhase
  readonly onDone?: ((action: AssistedActionKind) => void) | undefined
}): React.JSX.Element | null {
  const actions = (view.you?.availableActions ?? []).filter(
    (candidate) =>
      candidate.action !== 'cultureAdvanceSkip' &&
      // Offered above the tabs instead, where it cannot be missed
      !isFreeUnitAction(candidate.action) &&
      (candidate.status === 'ready' ||
        candidate.status === 'used' ||
        // The culture advance stays on the list when it is blocked, so the player sees
        // it and the reason behind its `?` instead of wondering where the button went.
        (candidate.action === 'cultureAdvance' && isBlockedHere(candidate.status))) &&
      (candidate.phase === phase || candidate.phase === 'ANY' || candidate.anyPlayersMovement === true),
  )
  if (view.you === null || actions.length === 0) return null
  const groups = [...new Set(actions.map((candidate) => candidate.group))]
  return (
    <section className="assisted-possible" aria-label="Possible actions">
      <h3 className="assisted-possible-title">Possible actions</h3>
      <div className="assisted-possible-box">
        {groups.map((group) => (
          <section key={group} className="phase-group" aria-label={group}>
            <h4 className="phase-group-title">{group}</h4>
            <ul className="assisted-actions">
              {actions
                .filter((candidate) => candidate.group === group)
                .map((candidate) => {
                  const link = cardLinkOf(candidate, view)
                  const title = link === undefined ? undefined : `Show ${candidate.label} in ${link.where}`
                  const card = cardOf(candidate, view)
                  return (
                    <li key={candidate.action} className={card === undefined ? undefined : 'has-card'}>
                      <ActionCardThumb item={card} help={cardText(card, view)} decorative={BUTTON_TEXT[candidate.action] === undefined && candidate.buttonText === undefined} />
                      <div className={card === undefined ? undefined : 'assisted-card-body'}>
                      {/* A button with its own text (Advance culture) names the row itself. */}
                      {BUTTON_TEXT[candidate.action] === undefined && candidate.buttonText === undefined && (
                        link === undefined ? (
                          <span className="assisted-name">{candidate.label}</span>
                        ) : (
                          <button
                            type="button"
                            className="link assisted-name"
                            title={title}
                            aria-label={title}
                            onClick={link.go}
                          >
                            {candidate.label}
                          </button>
                        )
                      )}
                      <AssistedActionButton
                        action={candidate.action}
                        gameId={gameId}
                        view={view}
                        busy={busy}
                        readOnly={readOnly}
                        run={candidate.anyPlayersMovement === true ? offTurnRun : run}
                        onDone={onDone === undefined ? undefined : () => onDone(candidate.action)}
                      />
                      </div>
                    </li>
                  )
                })}
            </ul>
          </section>
        ))}
      </div>
    </section>
  )
}

/**
 * The card choice waiting after a culture advance. It is shown above the phase tabs,
 * whichever tab is open, because a choice that is hidden behind a tab is a choice a
 * player forgets. Nothing when no choice is waiting.
 */
export function PendingRewardSection({
  gameId,
  view,
  busy,
  readOnly,
  run,
  onKept,
}: PanelProps & { readonly onKept: () => void }): React.JSX.Element | null {
  const pending = view.you?.pendingRewards?.[0]
  if (view.you === null || pending === undefined) return null
  return (
    <RewardChoice
      gameId={gameId}
      playerId={view.you.playerId}
      rev={view.rev}
      reward={pending}
      busy={busy}
      readOnly={readOnly}
      run={run}
      onKept={onKept}
    />
  )
}

interface RewardChoiceProps {
  readonly gameId: string
  readonly playerId: string
  readonly rev: number
  readonly reward: PendingRewardView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
  /** Called after a successful choice, when this section is about to go away. */
  readonly onKept: () => void
}

/**
 * The card choice from a culture advance. The candidates come from the
 * projection, so a refresh shows the same cards and nothing is drawn again. One
 * press keeps one card; the engine discards the rest. The id is kept per reward
 * and card, so a retry of the same press is safe and another card, after the
 * server refused the first, is a new press.
 */
function RewardChoice({
  gameId,
  playerId,
  rev,
  reward,
  busy,
  readOnly,
  run,
  onKept,
}: RewardChoiceProps): React.JSX.Element {
  const [sending, setSending] = useState(false)
  const keep = (itemId: string): void => {
    // One choice at a time for the whole reward: a click on another card while the
    // first is in flight must not send a second request.
    const rewardKey = `${gameId}:${playerId}:chooseReward:${reward.id}`
    if (inFlight.has(rewardKey)) return
    inFlight.add(rewardKey)
    setSending(true)
    // The id is kept per reward and card: after a definitive refusal a different
    // card is a new press, while the same card retried after a lost response is not.
    const settle = (): void => {
      inFlight.delete(rewardKey)
      setSending(false)
    }
    pressOnce(`${rewardKey}:${itemId}`, run, (requestId) =>
      api.chooseReward(gameId, reward.id, itemId, requestId, rev),
    ).then((kept) => {
      settle()
      if (kept) onKept()
    }, settle)
  }
  const disabled = busy || readOnly || sending
  return (
    <section className="assisted-reward" aria-labelledby={`reward-${reward.id}`}>
      <h3 id={`reward-${reward.id}`} className="assisted-reward-title">
        Choose a card to keep
      </h3>
      <p className="muted">
        Keep one of these cards. The other cards are discarded.
        {reward.kind === 'greatPerson' &&
          ' Keeping a card also puts its marker next to your civilization sheet. You are then asked where on the map to place it, and may keep it there instead.'}
      </p>
      <ul className="card-grid small assisted-reward-cards">
        {(reward.candidates ?? []).map((item) => (
          <ItemCard key={item.id} item={item}>
            <button
              type="button"
              className="small"
              disabled={disabled}
              aria-label={`Keep this card: ${itemName(item)}`}
              onClick={() => keep(item.id)}
            >
              Keep this card
            </button>
          </ItemCard>
        ))}
      </ul>
    </section>
  )
}
