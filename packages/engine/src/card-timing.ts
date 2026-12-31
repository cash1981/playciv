/**
 * When a culture event or Great Person card can be played, and what the log needs
 * to say about it (who is targeted, which resource it is played as).
 *
 * The timing is not typed in a second time: it is read from the first words of the
 * card's own effect text ("Start of Turn: ...", "Any Time: ...", or two of them
 * separated by a slash for a card that is played for one phase). So a card the
 * sheet gets later needs no entry here to be listed, and a typo in the sheet is
 * fixed in one place. Only the targets and the resource choices are a table,
 * because the text only says them in prose.
 *
 * A leaf module on purpose: the web reads it for labels, so it imports nothing
 * but types.
 */

import type { TurnPhase } from './turn.js'
import type { TeslaChoice } from './tesla.js'
import type { DefectionSquare } from './culture-defection.js'
import type { SabotageSquare } from './culture-sabotage.js'
import type { HordeSquare } from './culture-horde.js'

/** `ANY` is "Any Time"; `BATTLE` is played during a battle, which is no phase of the turn. */
export type CardTiming = TurnPhase | 'BATTLE' | 'ANY'

/** The words the card sheets use, and the timing each stands for. */
const TIMING_WORDS: readonly (readonly [string, CardTiming])[] = [
  ['Start of Any Phase', 'ANY'],
  ['Start of Turn', 'SOT'],
  ['Any Time', 'ANY'],
  ['City Management', 'CM'],
  ['Movement', 'MOVEMENT'],
  ['Research', 'RESEARCH'],
  ['Battle', 'BATTLE'],
]

/** Each word with the pattern for a segment that starts with it, made once. */
const TIMING_LABELS: readonly (readonly [RegExp, CardTiming])[] = TIMING_WORDS.map(
  ([word, timing]): readonly [RegExp, CardTiming] => [new RegExp(`^${word}\\s*:`, 'i'), timing],
)

/** How a timing reads in a log line and on a button. */
export const CARD_TIMING_TEXT: Readonly<Record<CardTiming, string>> = {
  SOT: 'start of turn',
  TRADE: 'trade',
  CM: 'city management',
  MOVEMENT: 'movement',
  RESEARCH: 'research',
  BATTLE: 'battle',
  ANY: 'any time',
}

/**
 * The timings a card's text names, in the order it names them, without repeats.
 * A segment counts only at the start of the text or right after a slash or a line
 * break (the sheets use both between two timings), so a word such as "Research:"
 * inside a sentence is not read as a timing. A card with no timing (a passive Great
 * Person such as Valmiki) has none.
 */
export function timingsOf(description: string | null | undefined): readonly CardTiming[] {
  if (description === null || description === undefined) return []
  const found: CardTiming[] = []
  for (const segment of description.split(/[/\n]/)) {
    const text = segment.trim()
    for (const [label, timing] of TIMING_LABELS) {
      if (label.test(text)) {
        if (!found.includes(timing)) found.push(timing)
        break
      }
    }
  }
  return found
}

/**
 * Who a card names when it is played. `players` is a choice among the other
 * players, `min` to `max` of them; `allOthers` is every other player and needs no
 * choice; `none` names nobody (a square, or the player themselves).
 */
export type CardTargets =
  | { readonly kind: 'none' }
  | { readonly kind: 'allOthers' }
  | { readonly kind: 'players'; readonly min: number; readonly max: number }

export interface CardPlayRule {
  readonly targets: CardTargets
  /** The question the target picker asks. */
  readonly prompt: string
  /** The resource the card can be played as; empty when it is not played as one. */
  readonly resources: readonly string[]
}

const none: CardPlayRule = { targets: { kind: 'none' }, prompt: '', resources: [] }
const one = (prompt: string): CardPlayRule => ({
  targets: { kind: 'players', min: 1, max: 1 },
  prompt,
  resources: [],
})
const optional = (prompt: string, max = 1): CardPlayRule => ({
  targets: { kind: 'players', min: 0, max },
  prompt,
  resources: [],
})
const asResource = (resources: readonly string[], base: CardPlayRule = none): CardPlayRule => ({
  ...base,
  resources,
})

const CANCEL = 'Whose card or action does it cancel?'
const BASIC_RESOURCES = ['Iron', 'Wheat', 'Spy', 'Silk'] as const

/**
 * What each card needs to be played, by the printed name on the sheet. The prompts
 * only decide what the picker asks; the card itself is never applied (see
 * `assisted-cards.ts`). A name not in the table gets an optional single player.
 */
const PLAY_RULES: ReadonlyMap<string, CardPlayRule> = new Map<string, CardPlayRule>([
  // Culture events, level I
  ['A Gift from Afar', asResource(BASIC_RESOURCES, one('Who receives the coin token?'))],
  ['Barbarian Encampment', none],
  ['Bread and Circuses', one(CANCEL)],
  ['Counterfeiters', one('Which player discards a coin token?')],
  ['Defection', optional('Whose figure is killed?')],
  ['Disoriented', none],
  ['Drought', none],
  ['Duty and Honor', none],
  ['Exchange of Ideas', one('Which player do you exchange a tech with?')],
  ['Migrants', none],
  ['Sabotage', optional('Whose building is destroyed? (optional)')],
  ['The Citizens are Revolting!', one('Whose government changes to anarchy?')],
  ['We Love the Despot Day!', none],
  // Level II
  ['A Generous Gift', asResource(BASIC_RESOURCES)],
  ['Catastrophe', optional('Whose building is destroyed? (optional)')],
  ['Colonists', none],
  ['Deforestation', none],
  ['Depression', { targets: { kind: 'players', min: 1, max: 2 }, prompt: 'Which players discard a coin token?', resources: [] }],
  ['Flooding', none],
  ['Jousting Tourney', one('Whose culture event does it cancel?')],
  ['Knowledge Shared', one('Which player do you exchange a tech with?')],
  ['Lost', none],
  ['Mass Defection', optional('Whose figures are killed?')],
  ['Nationalism', none],
  // The target is chosen on the map: the record names its owner (for Bread and Circuses and the United Nations), the player names nobody
  ['Roaming Horde', none],
  ['The Citizens are Revolting II!', one('Whose government changes to anarchy?')],
  ['We Love the Queen Day!', none],
  // Level III
  ['A Princely Gift', asResource(['Iron', 'Uranium', 'Spy', 'Wheat', 'Silk'])],
  ['Bank Scandal', { targets: { kind: 'allOthers' }, prompt: '', resources: [] }],
  ['Disaster', optional('Whose buildings are destroyed? (optional, up to two players)', 2)],
  ['Immigrants', none],
  ['Out of Position', none],
  ['Patriotism', none],
  ['Primetime TV', one(CANCEL)],
  ['Supply Drop', none],
  ['Think Tank', one('Which player do you exchange a tech with?')],
  ['We Love the President Day!', none],
  ['Wholesale Defection', optional('Whose figures are killed?')],
  // Great Persons that can be played
  ['Mark Twain', optional(CANCEL)],
  ['Frida Kahlo', none],
  ['Marco Polo', none],
  ['Zheng He', none],
  ['William Shakespeare', none],
  ['Archimedes', none],
  ['Marie Curie', none],
  ['Khalid ibn al-Walid', none],
  ['Jerry Garcia', none],
  ['Michelangelo', none],
  ['Akira Kurosawa', none],
  ['Ada Lovelace', none],
  ['Frank Lloyd Wright', none],
  ['Henry Ford', none],
  ['Nikola Tesla', none],
  ['Orville Wright', none],
  ['Georgy Zhukov', none],
  ['Gustavus Adolphus', none],
  ['Hannibal', none],
  ['Joan of Arc', none],
  ['Leonidas', none],
  ['Sun Tzu', none],
  ['Florence Nightingale', none],
  ['Jacques Cousteau', none],
  ['Jim Henson', none],
  ['St. Francis of Assisi', none],
  ['A. P. Giannini', none],
  ['Andrew Carnegie', none],
  ['Captain James Cook', none],
  ["Lorenzo de' Medici", none],
  ['Albert Einstein', none],
  ['Alan Turing', none],
  ['Charles Darwin', none],
  ['Galileo Galilei', none],
  ['Sir Isaac Newton', none],
  ['Thomas Edison', one('Whose learned tech do you research?')],
  ['Mother Teresa', one('Who receives the coin token?')],
  ['Valmiki', none],
  ['Adam Smith', none],
  ['Susan B. Anthony', none],
  ['Louis Pasteur', none],
  ['Archimedes', none],
  ['Dr. Martin Luther King', none],
])

/**
 * What the game does itself when these Great Persons are played (`assisted-cards.ts`),
 * said to the player before they confirm. Every other card is only logged.
 */
export const AUTOMATIC_EFFECTS: ReadonlyMap<string, string> = new Map([
  ['Marco Polo', 'gains 27 trade, up to the ceiling of 27'],
  ['St. Francis of Assisi', 'gains 3 culture for every army you have not built'],
  ['Orville Wright', 'draws an aircraft unit card into your hand'],
  ['Duty and Honor', 'draws one unlocked unit card of the type you choose into your hand'],
  ['Nationalism', 'draws up to 2 unlocked unit cards of the types you choose into your hand'],
  ['Patriotism', 'draws up to 3 unlocked unit cards of the types you choose into your hand'],
  ['Khalid ibn al-Walid', 'moves the start player marker to your area, so the next turn passes clockwise from you'],
  ['Michelangelo', 'takes 5 production off your next wonder'],
  ['Thomas Edison', 'grants a free research of a tech another player has revealed'],
  ['Exchange of Ideas', 'gives you a free level I tech the chosen player has revealed, and gives them one of yours (a revealed tech each; they learn it in their Start of Turn, reopening it if it is over)'],
  ['Knowledge Shared', 'gives you a free level I or II tech the chosen player has revealed, and gives them one of yours (a revealed tech each; they learn it in their Start of Turn, reopening it if it is over)'],
  ['Think Tank', 'gives you a free tech of level III or lower the chosen player has revealed, and gives them one of yours (a revealed tech each; they learn it in their Start of Turn, reopening it if it is over)'],
  ['Frank Lloyd Wright', 'gains trade and culture equal to the buildings in your cities'],
  ['Andrew Carnegie', 'earns one free culture advance for every 3 coins you have, made one space at a time with the Advance buttons'],
  ['Jacques Cousteau', 'builds up to 3 Harbors in your cities for free, on the squares you choose'],
  ['Zheng He', 'shows you, in your own log, what lies under every hut and village token on the map and what the other players hold; the tokens on the map keep what you saw'],
  ['Frida Kahlo', 'discards the culture cards you choose, then draws culture cards from the deck of the area your culture marker is in until your hand is full'],
  ['A. P. Giannini', 'lets you build an unlocked building for free in one of your cities each time you invest a coin, from the Start of Turn tab while the card is faceup'],
  ['Jerry Garcia', "devotes every one of your cities to the arts as your capital's action, for the culture each city's board gives, the other cities may still act"],
  ['Ada Lovelace', 'gives one extra city action this turn: a second action of a city is taken without the question'],
  ['Akira Kurosawa', 'gains you 1 culture each time another player devotes a city to the arts, while the card is faceup'],
  ['Charles Darwin', "lets you turn all of a devoted city's culture into trade, once each turn, with a box on Devote to the Arts while the card is faceup"],
  ['Albert Einstein', 'turns the trade or the unspent culture you choose into the same amount of the other'],
  ['Mother Teresa', 'gives one coin token to another player and advances one space for free'],
  ['Marie Curie', 'arms a substitution for your next Uranium spend'],
  ['Captain James Cook', 'doubles your travel speed until the end of the turn'],
  ['Galileo Galilei', 'moves every figure in the chosen outer-edge square to another outer-edge square and locks them for the turn'],
  ['Leonidas', 'adds 8 to your combat bonus until the battle ends; only the defender, with fewer units played than the opponent'],
  ['Joan of Arc', 'adds your unspent culture to your combat bonus until the battle ends; only the defender'],
  ['Florence Nightingale', 'saves your killed units, so they stay in your hand'],
  ['Georgy Zhukov', 'is revealed and stays faceup: for each of your units killed in this battle, also before this, you deal 1 wound to an enemy unit of your choice'],
  ['Gustavus Adolphus', 'discards the units you have drawn for a battle and not placed, and draws the same number of new units of the types you choose'],
  ['Nikola Tesla', 'places a tech you have just added to your pyramid one level lower, as you choose; it still costs the trade of its own level'],
  ['Counterfeiters', 'makes the player you choose discard a coin token, from the counter you choose'],
  ['Depression', 'makes each player you choose who holds a coin token discard one, from the counter you choose'],
  ['Bank Scandal', 'makes every other player who holds a coin token discard one, from the counter you choose'],
  ['Drought', 'places a desert disaster token on the map square you choose'],
  ['Deforestation', 'places a grassland disaster token on the forest square you choose'],
  ['Flooding', 'places a water disaster token on the map square you choose'],
  ['Roaming Horde', 'attacks the army or city you choose on the map with rank II barbarians: you draw and play the 3 barbarian units, the opponent places first except against a walled city'],
  ['Barbarian Encampment', 'places a village token on the empty land square you choose, outside the outskirts of every city'],
  ['Hannibal', 'moves any or all of your figures from one square to another square with your figures without exceeding your stacking limit'],
])

/**
 * Passive Great Persons the engine applies while the card is faceup. They have no
 * timing on the sheet; the Use button is their activation, and the text is what
 * the player is told before confirming.
 */
export const PASSIVE_GREAT_PERSONS: ReadonlyMap<string, string> = new Map([
  ['Valmiki', 'your culture hand size is increased by 2 while Valmiki is faceup'],
  ['Adam Smith', 'you have 1 extra coin while Adam Smith is faceup'],
  ['Susan B. Anthony', 'all of your cities produce 2 more hammers while Susan B. Anthony is faceup'],
  ['Louis Pasteur', 'your stacking limit is increased by 1 while Louis Pasteur is faceup'],
  ['Dr. Martin Luther King', 'your city actions cannot be canceled, and you are immune to Anarchy, while Dr. Martin Luther King is faceup'],
  ['Archimedes', 'pays 3 culture after Research for each tech no other player has revealed'],
  ['Henry Ford', 'your travel speed is increased by 1 while Henry Ford is faceup'],
])

const DEFAULT_RULE: CardPlayRule = optional('Who is targeted? (optional)')

export const cardPlayRuleOf = (name: string): CardPlayRule => PLAY_RULES.get(name) ?? DEFAULT_RULE

/**
 * Great Person cards that have a Start of Turn button of their own (`assisted-abilities.ts`),
 * so the list of cards to play leaves them out: playing one there would log it without
 * the gain the button gives.
 */
export const CARDS_WITH_OWN_BUTTON: ReadonlySet<string> = new Set(["Lorenzo de' Medici", 'Alan Turing', 'Jim Henson', 'Sun Tzu'])

/** Whether using a Great Person card discards it: its text says "discard this card". */
export const discardsWhenUsed = (description: string | null | undefined): boolean =>
  description !== null && description !== undefined && /discard this card/i.test(description)

/** Why a card cannot be played now, or that it can. */
export type PlayableCardStatus = 'ready' | 'wrong-phase' | 'unavailable' | 'used'

/** A square in the outskirts of one of the player's cities where Jacques Cousteau can build a free Harbor. */
export interface HarborChoice {
  readonly cityPieceId: string
  readonly cityLabel: string
  readonly column: number
  readonly row: number
  readonly label: string
}

/**
 * One card of the viewer's hand that can be played at some time, with whether it
 * can be played right now. Own view only: it names a card from the hand.
 */
export interface PlayableCard {
  readonly itemId: string
  readonly name: string
  readonly kind: 'culture' | 'greatPerson'
  /** The card's own effect text. */
  readonly description: string
  /**
   * A Great Person that is kept after use and has been used: it stays faceup and its effect
   * stands, so there is nothing to press again. The status is then `used`.
   */
  readonly inEffect: boolean
  readonly timings: readonly CardTiming[]
  readonly targets: CardTargets
  readonly prompt: string
  readonly resources: readonly string[]
  /** Culture events only: the other players who own the United Nations, whose agreement the player must have to name them. */
  readonly unitedNations?: readonly string[]
  /** What the game does for the card when it is played, or null when it only logs it. */
  readonly automatic: string | null
  /**
   * The movement ability available now: a one-figure card in Movement or a group
   * card in City Management. Absent or null when this play is only the card's
   * other ability or no automation.
   */
  readonly mapMove?: { readonly kind: 'one' | 'group' | 'hannibal'; readonly allowance: number } | null
  /** A passive effect that is active while the card stays faceup; Use only reveals it. */
  readonly passive: boolean
  /** Playing it discards the card; otherwise a Great Person turns faceup and stays. */
  readonly discards: boolean
  /** Coin tokens the card can move (Mother Teresa), empty for every other card. */
  readonly coinSources: readonly { readonly key: string; readonly label: string; readonly coins: number }[]
  /** The most Albert Einstein can turn each way now, or null for every other card. */
  readonly conversion?: { readonly trade: number; readonly culture: number } | null
  /** Gustavus Adolphus: how many units are drawn for a battle and the unit decks that can be built from, null for every other card. */
  readonly gustavus?: { readonly count: number; readonly sheets: readonly string[] } | null
  /** Duty and Honor, Nationalism and Patriotism: the most units the card builds and the unit decks to build from, null for every other card. */
  readonly freeUnits?: { readonly max: number; readonly sheets: readonly string[] } | null
  /**
   * Migrants, Colonists and Immigrants in City Management: the most policies the card switches and each held policy with what it can
   * be switched to, null in any other phase and for every other card. Own view only: it names the viewer's hidden policies.
   */
  readonly policySwitch?: {
    readonly max: number
    readonly held: readonly { readonly name: string; readonly hidden: boolean; readonly replacements: readonly string[] }[]
  } | null
  /** The techs Nikola Tesla can place one level lower now, null for every other card. Own view only. */
  readonly tesla?: readonly TeslaChoice[] | null
  /** The squares Jacques Cousteau can put a free Harbor on, null for every other card. */
  readonly harbors?: readonly HarborChoice[] | null
  /** The cities that can produce the extra hammers of We Love the ... Day!, null for every other card. */
  readonly cities?: readonly { readonly cityPieceId: string; readonly cityLabel: string }[] | null
  /** The culture cards in the viewer's own hand that Frida Kahlo may discard, null for every other card. Own view only. */
  readonly cultureHand?: readonly { readonly itemId: string; readonly name: string }[] | null
  /**
   * Counterfeiters, Depression and Bank Scandal: every other player who holds a coin token, with the counters that
   * hold them (public status board data), null for every other card. The player of the card picks one counter for each.
   */
  readonly coinTargets?: readonly {
    readonly playerId: string
    readonly username: string
    readonly counters: readonly { readonly key: string; readonly label: string; readonly coins: number }[]
  }[] | null
  /** Drought, Deforestation and Flooding: the map squares the token may go on now, null for every other card. */
  readonly squares?: readonly { readonly column: number; readonly row: number; readonly label: string }[] | null
  /** Defection, Mass Defection and Wholesale Defection: the squares in reach that hold figures of other players, null for every other card. */
  readonly defection?: {
    readonly range: number | null
    readonly kills: number
    /** Whether a Great Person may be killed instead of figures. */
    readonly greatPerson: boolean
    readonly squares: readonly DefectionSquare[]
  } | null
  /** Sabotage, Catastrophe and Disaster: the squares in reach that hold buildings of other players, null for every other card. */
  readonly sabotage?: {
    readonly range: number | null
    /** The most buildings it destroys. */
    readonly destroys: number
    readonly squares: readonly SabotageSquare[]
  } | null
  /**
   * Roaming Horde: the squares holding an army or city of another player within `range` squares of a village token or revealed
   * village icon, null for every other card. Own view only; everything in it is on the public board.
   */
  readonly horde?: {
    readonly range: number
    readonly squares: readonly HordeSquare[]
  } | null
  /** Resources the card can substitute for Uranium (Marie Curie), empty for every other card. */
  readonly substituteResources: readonly string[]
  readonly status: PlayableCardStatus
  /** Ready because some player is in Movement (the Defection cards), so it is listed under every phase tab. */
  readonly anyPlayersMovement?: boolean
  /** A readable sentence, also when the card is ready. */
  readonly reason: string
}
