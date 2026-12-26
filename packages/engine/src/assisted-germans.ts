/**
 * The Germans' free resource (civilization card): the first reveal of a tech that upgrades or unlocks a unit also gives
 * one resource of their choice from the market. `tech-reveal-abilities.ts` records it as owed, and this button takes it
 * in any phase. An undo by vote puts the token back and the resource is owed again.
 */

import { blocked, lastLogId, rejected } from './assisted-core.js'
import type { AssistedActionDefinition, AssistedPayload } from './assisted-core.js'
import type { EngineError } from './errors.js'
import { appendLog } from './log.js'
import { marketCount, marketKindOf, marketKinds, returnToMarket, takeFromMarket, withLogLength } from './market-resources.js'
import { err, ok } from './result.js'
import type { GameState, TechRevealEffect } from './state.js'
import { RESOURCE_KINDS, resourceName } from './tile-icons.js'

const LABEL = 'Germans: free resource'

/** The oldest reveal whose resource the player has not taken yet. */
const owedTo = (state: GameState, playerId: string): TechRevealEffect | undefined =>
  (state.techRevealEffects ?? []).find((effect) => effect.playerId === playerId && effect.resourceOwed === true)

const replaceEffect = (state: GameState, from: TechRevealEffect, to: TechRevealEffect): GameState => ({
  ...state,
  techRevealEffects: (state.techRevealEffects ?? []).map((effect) => (effect === from ? to : effect)),
})

const namedResource = (payload: AssistedPayload | undefined): string | undefined =>
  payload !== undefined && 'marketResource' in payload ? String(payload.marketResource) : undefined

export const germanResource: AssistedActionDefinition = {
  kind: 'germanResource',
  techName: null,
  label: LABEL,
  button: true,
  usageKey: null,
  phase: 'ANY',
  group: 'Civilization',
  buttonText: 'Take a free resource',

  availability(state, playerId) {
    const owed = owedTo(state, playerId)
    // Nothing waiting reads as not owned, so no one else ever sees the button
    if (owed === undefined) return blocked('not-owned', 'No free resource is waiting.')
    if (marketKinds(state).length === 0) return blocked('unavailable', 'The market has no resource token left.')
    return { status: 'ready', reason: `Take one resource from the market, as the Germans (${owed.techName}).` }
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('germanResource', blocked('unavailable', reason))
    const owed = owedTo(state, player.playerId)
    if (owed === undefined) return err(failed('No free resource is waiting.'))
    const named = namedResource(context.payload)
    const kind = named === undefined ? undefined : marketKindOf(named)
    if (kind === undefined) return err(failed(`Choose a resource: ${RESOURCE_KINDS.map(resourceName).join(', ')}.`))
    if (marketCount(state, kind) <= 0) return err(failed(`The market has no ${resourceName(kind)} left.`))
    const taken = takeFromMarket(state, player.playerId, [kind], context.at)
    const [token] = taken?.tokens ?? []
    if (taken === undefined || token === undefined) return err(failed('The token could not be placed in your player area.'))
    const { resourceOwed: _claimed, ...rest } = owed
    const logged = appendLog(replaceEffect(taken.state, owed, { ...rest, resourceToken: token }), {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} took ${token.resource} from the market as the Germans (${owed.techName})`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: withLogLength(logged, taken.tokens),
      effect: { kind: 'marketResources', subject: LABEL, tokens: taken.tokens, germanTech: owed.techName },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'marketResources' || effect.germanTech === undefined) return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const back = returnToMarket(state, player.playerId, effect.tokens, at)
    if (typeof back === 'string') return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason: `${back} This cannot be undone.` })
    const claimed = (back.techRevealEffects ?? []).find(
      (entry) => entry.playerId === player.playerId && entry.techName === effect.germanTech && entry.resourceToken?.pieceId === effect.tokens[0]?.pieceId,
    )
    let next = back
    if (claimed !== undefined) {
      const { resourceToken: _returned, ...rest } = claimed
      next = replaceEffect(back, claimed, { ...rest, resourceOwed: true })
    }
    return ok({
      state: next,
      text: `${player.username}'s free German resource was undone: the ${effect.tokens[0]?.resource ?? 'resource'} token went back to the market`,
    })
  },
}
