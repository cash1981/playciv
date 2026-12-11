/**
 * Migrants, Colonists and Immigrants, City Management half: "Switch one / up to 2 / up to 3 of your social policies."
 *
 * Rule (Wisdom and Warfare p. 10): a player switching policies either flips an adopted policy to its reverse side, or
 * swaps it for a card he is not using. Ruling 290: the new policies count only once the culture card has resolved, so the
 * whole switch is one action here: every old policy goes first, then every new one comes in, and nothing in between is
 * visible. Rulings 389-390: Anarchy keeps the policies.
 *
 * The switch is public (human, 2026-12-11): the new policies are revealed at once and the one public line names old and
 * new. The building blocks of `actions/player.ts` do the work, so the slot limit, the flipside rule, the Organized Religion
 * coin and Natural Religion's written +1 travel speed behave as for a hand-made remove, choose and reveal. Their own log
 * entries are dropped: each is a separate undoable line of its own kind, and the card's line says it all.
 */

import { chooseSocialPolicy, removeSocialPolicy, revealSocialPolicy } from './actions/player.js'
import { socialPolicyCoinSource } from './coins.js'
import { describeError } from './errors.js'
import type { SocialPolicyItem } from './item.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import { socialPolicySlots } from './social-policy-slots.js'
import type { GameState, Playerhand } from './state.js'
import { findPlayer, withPlayer } from './state.js'

/** The cards of this kind and the most policies each switches. */
export const POLICY_SWITCH_CARDS: ReadonlyMap<string, number> = new Map([
  ['Migrants', 1],
  ['Colonists', 2],
  ['Immigrants', 3],
])

/** One switch the player asks for: a held policy and the policy that takes its place. */
export interface PolicySwitch {
  readonly from: string
  readonly to: string
}

/** What the card offers the player now: each held policy with every policy it may be switched to. Own view only. */
export interface PolicySwitchChoice {
  readonly max: number
  readonly held: readonly { readonly name: string; readonly hidden: boolean; readonly replacements: readonly string[] }[]
}

/** What the card changed, kept on the record so an undo can put the old policies back exactly. Never projected. */
export interface PolicySwitchEffect {
  /** The policies that left, as they were, and the place each had among the player's policies. Ascending by place. */
  readonly removed: readonly { readonly item: SocialPolicyItem; readonly index: number }[]
  /** The policies that came in, as they stand once revealed. */
  readonly added: readonly { readonly name: string; readonly itemNumber: number }[]
  /** The Organized Religion counter before and after, when the card touched that policy. */
  readonly coin?: { readonly before: number; readonly after: number }
  /**
   * Whether the player was in Anarchy when the card touched Organized Religion (or any policy with a coin): Anarchy turns the
   * coin off, so the counter alone cannot tell that the government changed since. Absent when no such policy was touched.
   */
  readonly anarchy?: boolean
  /** Movement before and after, when Natural Religion's written bonus came off or went on. */
  readonly mvmt?: { readonly before: string; readonly after: string }
}

export interface AppliedPolicySwitch {
  readonly state: GameState
  readonly effect: PolicySwitchEffect
  /** The end of the public line. */
  readonly said: string
}

/** The names that make up the physical cards of the policies in `held`: each policy and its reverse side. */
function cardNamesOf(held: readonly SocialPolicyItem[]): ReadonlySet<string> {
  const names = new Set<string>()
  for (const policy of held) {
    names.add(policy.name)
    if (policy.flipside !== null) names.add(policy.flipside)
  }
  return names
}

/** The card a policy is on, identified by the pair of its two names. */
const cardKeyOf = (policy: { readonly name: string; readonly flipside: string | null }): string =>
  [policy.name, policy.flipside ?? ''].sort().join('|')

/**
 * Every policy that may take the place of `policy`: its reverse side, and either side of a card the player is not using at
 * all. The catalogue is the only source, and "not using" is judged before any switch of this card.
 */
function replacementsOf(state: GameState, player: Playerhand, policy: SocialPolicyItem): readonly string[] {
  const used = cardNamesOf(player.socialPolicies)
  const flipped = policy.flipside !== null && state.socialPolicies.some((candidate) => candidate.name === policy.flipside) ? [policy.flipside] : []
  const swaps = state.socialPolicies
    .filter((candidate) => !used.has(candidate.name) && (candidate.flipside === null || !used.has(candidate.flipside)))
    .map((candidate) => candidate.name)
  return [...flipped, ...swaps]
}

/** The policies the card may switch now, or none when the player holds no policy. */
export function policySwitchChoiceOf(state: GameState, player: Playerhand, name: string): PolicySwitchChoice | null {
  const max = POLICY_SWITCH_CARDS.get(name)
  if (max === undefined) return null
  return {
    max,
    held: player.socialPolicies.map((policy) => ({ name: policy.name, hidden: policy.hidden, replacements: replacementsOf(state, player, policy) })),
  }
}

/** Why the card cannot switch anything now, or `undefined`. */
export function policySwitchBlock(state: GameState, player: Playerhand): string | undefined {
  if (player.socialPolicies.length === 0) return 'You hold no social policy to switch. Choose one in the Social policy panel first.'
  if (!player.socialPolicies.some((policy) => replacementsOf(state, player, policy).length > 0)) {
    return 'None of your social policies has anything to be switched to.'
  }
  // Over the cap (a city was lost): choosing is blocked until one is returned by hand, and a switch chooses
  const slots = socialPolicySlots(state, player)
  if (slots.held > slots.maximum) {
    return `You hold ${slots.held} social policies and may hold ${slots.maximum}. Return one by hand before you switch policies.`
  }
  return undefined
}

const joinNames = (names: readonly string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`

/** Checks the request against fresh state and returns the policies it replaces, or a sentence. */
function checkSwitches(
  state: GameState,
  player: Playerhand,
  name: string,
  switches: readonly PolicySwitch[] | undefined,
): Result<readonly { readonly policy: SocialPolicyItem; readonly to: string }[], string> {
  const max = POLICY_SWITCH_CARDS.get(name) ?? 0
  const block = policySwitchBlock(state, player)
  if (block !== undefined) return err(block)
  if (switches === undefined || !Array.isArray(switches) || switches.length === 0) {
    return err('Choose the social policies to switch and what each becomes.')
  }
  if (switches.length > max) {
    return err(`${name} switches ${max === 1 ? 'one social policy' : `up to ${max} social policies`}, not ${switches.length}.`)
  }
  if (switches.some((entry) => typeof entry !== 'object' || entry === null || typeof entry.from !== 'string' || typeof entry.to !== 'string')) {
    return err('Choose the social policies to switch and what each becomes.')
  }
  if (new Set(switches.map((entry) => entry.from)).size !== switches.length) {
    return err('Switch each social policy only once.')
  }
  if (new Set(switches.map((entry) => entry.to)).size !== switches.length) {
    return err('Choose a different policy for each switch.')
  }
  const picked: { policy: SocialPolicyItem; to: string }[] = []
  for (const entry of switches) {
    const policy = player.socialPolicies.find((candidate) => candidate.name === entry.from)
    if (policy === undefined) return err(`You do not hold ${entry.from}.`)
    if (!replacementsOf(state, player, policy).includes(entry.to)) {
      return err(
        player.socialPolicies.some((held) => held.name === entry.to)
          ? `${entry.to} is already one of your policies.`
          : `${entry.from} cannot be switched to ${entry.to}: choose its reverse side or a policy on a card you are not using.`,
      )
    }
    picked.push({ policy, to: entry.to })
  }
  // Two new policies on one card (both sides of it) cannot both be adopted
  const cards = picked.map((entry) => {
    const target = state.socialPolicies.find((candidate) => candidate.name === entry.to)
    return target === undefined ? entry.to : cardKeyOf(target)
  })
  if (new Set(cards).size !== cards.length) return err('Two of the new policies are on the same card. Choose a different card for one of them.')
  return ok(picked)
}

/** The Organized Religion counter of a hand: the one coin a policy switch can change. */
const religionCoinOf = (player: Playerhand): number => player.stats.coinSources.organizedReligion

/**
 * Switches the chosen policies at once, or says why not (then nothing has changed). The new policies are revealed.
 */
export function applyPolicySwitch(
  state: GameState,
  player: Playerhand,
  name: string,
  switches: readonly PolicySwitch[] | undefined,
): Result<AppliedPolicySwitch, string> {
  const checked = checkSwitches(state, player, name, switches)
  if (!checked.ok) return err(checked.error)
  const picked = checked.value

  // The place of each old policy, for an undo that puts it back where it stood
  const removed = picked
    .map((entry) => ({ item: entry.policy, index: player.socialPolicies.findIndex((policy) => policy.name === entry.policy.name) }))
    .sort((a, b) => a.index - b.index)

  // The building blocks write their own log lines and use the random stream for them: take the game as they leave it,
  // with the log and the stream as they were
  let working = state
  const run = (step: (current: GameState) => ReturnType<typeof removeSocialPolicy>): Result<null, string> => {
    const next = step(working)
    if (!next.ok) return err(describeError(next.error))
    working = next.value
    return ok(null)
  }
  for (const entry of picked) {
    const done = run((current) => removeSocialPolicy(current, { playerId: player.playerId, name: entry.policy.name }))
    if (!done.ok) return err(done.error)
  }
  for (const entry of picked) {
    const done = run((current) => chooseSocialPolicy(current, { playerId: player.playerId, name: entry.to }))
    if (!done.ok) return err(done.error)
  }
  for (const entry of picked) {
    const done = run((current) => revealSocialPolicy(current, { playerId: player.playerId, name: entry.to }))
    if (!done.ok) return err(done.error)
  }
  const after = findPlayer(working, player.playerId)
  if (after === undefined) return err('You are not a player in this game.')

  const added = picked.flatMap((entry) => {
    const item = after.socialPolicies.find((policy) => policy.name === entry.to)
    return item === undefined ? [] : [{ name: item.name, itemNumber: item.itemNumber }]
  })
  const touchesReligion = [...picked.map((entry) => entry.policy.name), ...picked.map((entry) => entry.to)].some(
    (policy) => socialPolicyCoinSource(policy) !== undefined,
  )
  const coinChanged = touchesReligion && religionCoinOf(player) !== religionCoinOf(after)
  const effect: PolicySwitchEffect = {
    removed,
    added,
    ...(coinChanged ? { coin: { before: religionCoinOf(player), after: religionCoinOf(after) } } : {}),
    ...(touchesReligion ? { anarchy: player.government === 'Anarchy' } : {}),
    ...(player.stats.mvmt === after.stats.mvmt ? {} : { mvmt: { before: player.stats.mvmt, after: after.stats.mvmt } }),
  }
  const clean = withPlayer({ ...working, log: state.log, rng: state.rng }, after)
  return ok({
    state: clean,
    effect,
    said:
      ', switching ' +
      joinNames(
        picked.map((entry) =>
          entry.policy.flipside === entry.to ? `${entry.policy.name} to its other side (${entry.to})` : `${entry.policy.name} to ${entry.to}`,
        ),
      ),
  })
}

/**
 * Why the switch cannot be taken back, or `undefined`: a new policy is gone, an old one (or its reverse side) has been adopted
 * since, or a value the switch set was changed afterwards, so putting the old state back would be wrong.
 */
export function policySwitchUndoBlock(player: Playerhand, name: string, effect: PolicySwitchEffect): string | undefined {
  const addedNumbers = new Set(effect.added.map((policy) => policy.itemNumber))
  for (const policy of effect.added) {
    const held = player.socialPolicies.find((candidate) => candidate.itemNumber === policy.itemNumber && candidate.name === policy.name)
    if (held === undefined) return `${policy.name} is no longer one of ${player.username}'s policies, so ${name} cannot be undone.`
  }
  const rest = player.socialPolicies.filter((policy) => !addedNumbers.has(policy.itemNumber))
  for (const { item } of effect.removed) {
    const taken = rest.find((policy) => policy.name === item.name || (item.flipside !== null && policy.name === item.flipside))
    if (taken !== undefined) {
      return `${player.username} has adopted ${taken.name} since, so ${item.name} cannot be put back and ${name} cannot be undone.`
    }
  }
  if (effect.anarchy !== undefined && (player.government === 'Anarchy') !== effect.anarchy) {
    return `${player.username}'s government has ${effect.anarchy ? 'left' : 'changed to'} Anarchy since ${name}, which turns the Organized Religion coin on or off, so ${name} cannot be undone.`
  }
  if (effect.coin !== undefined && religionCoinOf(player) !== effect.coin.after) {
    return `The Organized Religion coin counter has changed since ${name}, so ${name} cannot be undone. Set it back by hand first.`
  }
  if (effect.mvmt !== undefined && player.stats.mvmt !== effect.mvmt.after) {
    return `Movement has changed since ${name}, so ${name} cannot be undone. Set it back by hand first.`
  }
  return undefined
}

/** Puts the old policies back, exactly as they were, and the counters the switch changed. Call after `policySwitchUndoBlock` found nothing. */
export function undoPolicySwitch(state: GameState, player: Playerhand, effect: PolicySwitchEffect): GameState {
  const addedNumbers = new Set(effect.added.map((policy) => policy.itemNumber))
  const policies: SocialPolicyItem[] = player.socialPolicies.filter((policy) => !addedNumbers.has(policy.itemNumber))
  for (const { item, index } of effect.removed) policies.splice(Math.min(index, policies.length), 0, item)
  return withPlayer(state, {
    ...player,
    socialPolicies: policies,
    stats: {
      ...player.stats,
      ...(effect.mvmt === undefined ? {} : { mvmt: effect.mvmt.before }),
      ...(effect.coin === undefined
        ? {}
        : { coinSources: { ...player.stats.coinSources, organizedReligion: effect.coin.before } }),
    },
  })
}

/** The old and new names for the undo line. */
export const policySwitchUndoText = (effect: PolicySwitchEffect): string =>
  `the social polic${effect.removed.length === 1 ? 'y is' : 'ies are'} back as before (${joinNames(effect.removed.map((entry) => entry.item.name))})`
