import type { SheetName } from './sheet-name.js'

/**
 * The errors the engine can return. Java threw `WebApplicationException` with
 * an HTTP status straight from the domain logic; here errors are plain data
 * and the HTTP mapping belongs in the server package.
 */
export type EngineError =
  /** Java: `PlayerAction.cannotFindPlayer()` — 404 */
  | { readonly kind: 'PLAYER_NOT_FOUND'; readonly playerId: string }
  /** Java: `BaseAction.cannotFindItem()` — 404 */
  | { readonly kind: 'ITEM_NOT_FOUND'; readonly sheetName?: SheetName }
  /** Java: `BaseAction.checkYourTurn` — 403 "Its not your turn!" */
  | { readonly kind: 'NOT_YOUR_TURN'; readonly playerId: string }
  /**
   * Java: `DrawAction.draw` returned `Optional.empty()` and logged a warning.
   * Techs are chosen, not drawn.
   */
  | { readonly kind: 'TECHS_ARE_CHOSEN_NOT_DRAWN'; readonly sheetName: SheetName }
  /** Java: `reshuffleItems` threw `IllegalArgumentException` */
  | { readonly kind: 'NOT_SHUFFLABLE'; readonly sheetName: SheetName }
  /** Java: `NoMoreItemsException` — 410 Gone */
  | { readonly kind: 'NO_MORE_ITEMS'; readonly what: string }
  /** Java: 412 "Cannot draw more barbarians until they are discarded" */
  | { readonly kind: 'BARBARIANS_NOT_DISCARDED'; readonly playerId: string }
  /** The barbarian units a player discarded cannot be taken back (anymore); `reason` is a sentence for the player. */
  | { readonly kind: 'BARBARIAN_DISCARD_NOT_UNDOABLE'; readonly reason: string }
  /**
   * No old-system counterpart: `discardRandomGreatPerson` found no Great Person
   * of the requested type in the acting player's hand.
   */
  | { readonly kind: 'NOTHING_TO_DISCARD'; readonly playerId: string; readonly type: string }
  /** Java: `SecurityCheck.hasUserAccess` was false — 403 */
  | { readonly kind: 'NO_ACCESS'; readonly playerId: string }
  /** Java logged a warning and returned null */
  | { readonly kind: 'TECH_ALREADY_CHOSEN'; readonly techName: string }
  /** Java logged a warning and returned null */
  | { readonly kind: 'SOCIAL_POLICY_ALREADY_CHOSEN'; readonly name: string }
  /** Java: 400 — you cannot hold both sides of the same card */
  | {
      readonly kind: 'SOCIAL_POLICY_FLIPSIDE_TAKEN'
      readonly name: string
      readonly flipside: string
    }
  /** Issue #378: the player holds as many social policies as they may (one per built city, one more for the French) */
  | { readonly kind: 'SOCIAL_POLICY_LIMIT'; readonly maximum: number; readonly held: number }
  /** Java: 304 Not Modified "Item already revealed" */
  | { readonly kind: 'ITEM_ALREADY_REVEALED'; readonly name: string }
  /** Java: 400 "Civilization already chosen" */
  | { readonly kind: 'CIVILIZATION_ALREADY_CHOSEN'; readonly playerId: string }
  | { readonly kind: 'LOG_ENTRY_NOT_FOUND'; readonly logId: string }
  /** Java: 400 "Cannot initiate a undo. Its already been initiated" */
  | { readonly kind: 'UNDO_ALREADY_INITIATED'; readonly logId: string }
  /** Java: 412 "This item cannot be undone. Nothing to undo." */
  | { readonly kind: 'UNDO_NOT_INITIATED'; readonly logId: string }
  /** The log entry carries no item, so there is nothing to undo */
  | { readonly kind: 'NOTHING_TO_UNDO'; readonly logId: string }
  /** The vote has already run, so a late vote cannot run the undo again */
  | { readonly kind: 'UNDO_ALREADY_DONE'; readonly logId: string }
  /** A civilization reveal whose setup cannot be told apart from the log, so it cannot be taken back */
  | { readonly kind: 'CIV_REVEAL_NOT_UNDOABLE'; readonly logId: string }
  /** Setup has begun for the player (a step is done), so the reveal cannot be taken back until the steps are undone */
  | { readonly kind: 'CIV_REVEAL_SETUP_STARTED'; readonly logId: string }
  /** A setup step was refused, with the sentence for the player (issue #374) */
  | { readonly kind: 'SETUP_REFUSED'; readonly step: string; readonly reason: string }
  /** Start of Turn cannot be marked done until the player has finished setup; `reason` names what is missing (issue #374) */
  | { readonly kind: 'SETUP_INCOMPLETE'; readonly reason: string }
  /** A chosen social policy is still face down: it is revealed before a phase is ended or setup is finished or passed. */
  | { readonly kind: 'SOCIAL_POLICY_HIDDEN'; readonly names: readonly string[] }
  /** "No research" is refused: a tech is already chosen this turn, or an earlier phase is still open (#414). */
  | { readonly kind: 'NO_RESEARCH_REFUSED'; readonly reason: string }
  /** A research is refused: one tech is already researched this turn, or the trade is too low (#461). */
  | { readonly kind: 'RESEARCH_REFUSED'; readonly reason: string }
  /** Start of Turn cannot be marked done while a figure stands on the centre of a city founded this turn; `reason` names it. */
  | { readonly kind: 'FIGURES_NOT_PLACED'; readonly reason: string }
  /** Java: 400 "Cannot join the game. Its full!" */
  | { readonly kind: 'GAME_IS_FULL'; readonly numOfPlayers: number }
  /** A private game (issue #348): only the invited players may join */
  | { readonly kind: 'NOT_INVITED'; readonly playerId: string }
  /** Java: 400 "Cannot join the game. You have already joined!" */
  | { readonly kind: 'ALREADY_JOINED'; readonly playerId: string }
  /** Java: 403 "As game creator, you must end game not withdraw from it" */
  | { readonly kind: 'GAME_CREATOR_MUST_END_GAME'; readonly playerId: string }
  /** Java: 403 "Only game creator can end game" */
  | { readonly kind: 'ONLY_GAME_CREATOR_CAN_END_GAME'; readonly playerId: string }
  /** A live-game step the game does not allow now (issue #473); `reason` is shown to the player */
  | { readonly kind: 'LIVE_REFUSED'; readonly reason: string }
  | { readonly kind: 'TURN_NOT_FOUND'; readonly turnNumber: number }
  /** Every colour is taken */
  | { readonly kind: 'NO_COLOR_AVAILABLE' }
  | { readonly kind: 'INVALID_PLAYER_COLOR'; readonly color: string }
  | { readonly kind: 'PLAYER_COLOR_TAKEN'; readonly color: string }
  | { readonly kind: 'WITHDRAWN_PLAYER_COLOR_MISMATCH'; readonly color: string | null }
  /** The piece does not exist in board-assets.json */
  | { readonly kind: 'BOARD_ASSET_NOT_FOUND'; readonly assetId: string }
  /** The physical supply for this board asset has been exhausted. */
  | { readonly kind: 'BOARD_ASSET_LIMIT_REACHED'; readonly assetId: string; readonly limit: number }
  /** A white figure belongs to one civilization: Russia's army (issue #204), Spain's scout */
  | { readonly kind: 'BOARD_ASSET_CIV_ONLY'; readonly assetId: string; readonly civilization: string }
  | { readonly kind: 'BOARD_PIECE_NOT_FOUND'; readonly pieceId: string }
  | { readonly kind: 'UNKNOWN_WONDER_OWNER'; readonly playerId: string }
  /** `setCityProductionOverride` was pointed at a piece that is not a city. */
  | { readonly kind: 'PIECE_NOT_A_CITY'; readonly pieceId: string }
  /** `setCityProductionOverride` got something other than a whole number from 0 to 99 (or `null` to clear). */
  | { readonly kind: 'INVALID_PRODUCTION_OVERRIDE'; readonly value: number }
  /** An enforced figure move (issue #302) is not allowed, with the sentence for the player. */
  | { readonly kind: 'FIGURE_MOVE_ILLEGAL'; readonly reason: string }
  /** The board history is empty, so there is nothing to take back */
  | { readonly kind: 'NOTHING_TO_UNDO_ON_BOARD' }
  /** The board's last change belongs to someone else, not the caller */
  | { readonly kind: 'BOARD_UNDO_NOT_YOURS' }
  /**
   * The board's last change is the removal of a piece an assisted action spent.
   * Only the undo vote on that action's log line may put it back.
   */
  | { readonly kind: 'BOARD_UNDO_ASSISTED' }
  /** The change is a piece that the end of a battle took off the board: only undoing the end of the battle brings it back. */
  | { readonly kind: 'BOARD_UNDO_BATTLE_END' }
  /** The change belongs to a phase its player has ended since, so Undo can no longer take it back (#406). */
  | { readonly kind: 'BOARD_UNDO_PHASE_ENDED' }
  /**
   * The Undo would write to the game log (a card or tile drawn, a token collected, a group move), so the player is
   * asked to confirm first: the line stays and a line saying it was taken back is added (#406).
   */
  | { readonly kind: 'BOARD_UNDO_LOGGED' }
  /** The card drawn from a hut or village token is no longer in the player's hand, so collecting it cannot be undone (issue #364). */
  | { readonly kind: 'BOARD_UNDO_TOKEN_CARD_GONE' }
  | { readonly kind: 'BOARD_UNDO_TOKEN_CULTURE_SPENT' }
  /** The free building the Spanish got for exploring that tile has been used, so the exploration cannot be undone. */
  | { readonly kind: 'BOARD_UNDO_SPANISH_BUILDING_USED' }
  /** A tech was learned with the free tech a Russian sacrifice gave, so the sacrifice cannot be undone before that tech is removed. */
  | { readonly kind: 'BOARD_UNDO_SACRIFICE_TECH_LEARNED' }
  /** Nothing has been undone since the last board change, so there is nothing to redo */
  | { readonly kind: 'NOTHING_TO_REDO_ON_BOARD' }
  /** The game has not started: there is no player to the left of the caller yet (barbarians) */
  | { readonly kind: 'GAME_NOT_STARTED' }
  /** The civilizations of a game against the computer were chosen already, or were never asked about */
  | { readonly kind: 'CIVILIZATIONS_NOT_ASKED' }
  /** A civilization card cannot be drawn while that question is open */
  | { readonly kind: 'CIVILIZATIONS_UNANSWERED' }
  /** The civilization asked for is not in the game, or both seats asked for the same one */
  | { readonly kind: 'CIVILIZATION_NOT_AVAILABLE'; readonly name: string }
  /** Java has no equivalent — `setPlayerStat` (issue #43) got a key outside `PlayerStats` */
  | { readonly kind: 'UNKNOWN_STAT'; readonly stat: string }
  /** `setPlayerStat` (issue #197) was asked to set a stat the engine calculates (Combat) */
  | { readonly kind: 'STAT_NOT_EDITABLE'; readonly stat: string }
  /**
   * `setPlayerStat` (issue #43) got a value the stat does not allow: a
   * non-integer or negative number, or — for Movement (issue #102) — a string
   * that is not a `base(+bonus)*` expression.
   */
  | { readonly kind: 'INVALID_STAT_VALUE'; readonly value: number | string | boolean }
  /** Trade is a track that ends at the ceiling, so a larger number cannot be written. */
  | { readonly kind: 'TRADE_ABOVE_CEILING'; readonly value: number; readonly ceiling: number }
  /** `setCoinSource` got a source key outside the reference sheet's rows */
  | { readonly kind: 'UNKNOWN_COIN_SOURCE'; readonly source: string }
  /** `setCoinSource` was asked to set a row derived from current game state. */
  | { readonly kind: 'COIN_SOURCE_NOT_EDITABLE'; readonly source: string }
  /**
   * `setCoinSource` got a value the source does not allow: not a whole number,
   * negative, or above the printed limit (`max` is `null` when unlimited).
   */
  | { readonly kind: 'INVALID_COIN_VALUE'; readonly value: number; readonly max: number | null }
  /** A once-per-turn coin purchase could not be completed atomically. */
  | {
      readonly kind: 'COIN_PURCHASE_REJECTED'
      readonly source: 'democracy' | 'printingPress'
      readonly reason: 'TECH_NOT_REVEALED' | 'PHASE_CLOSED' | 'ALREADY_USED' | 'INSUFFICIENT_RESOURCES' | 'AT_CAPACITY'
    }
  /**
   * An assisted action could not be performed. `status` is the same word the
   * projection shows (`used`, `needs-resource`, `wrong-phase`, `not-owned`,
   * `unavailable`) and `reason` is the sentence for the player.
   */
  | {
      readonly kind: 'ASSISTED_ACTION_REJECTED'
      readonly action: string
      readonly status: 'used' | 'needs-resource' | 'wrong-phase' | 'not-owned' | 'unavailable'
      readonly reason: string
    }
  /** The assisted action behind this log line has already been undone. */
  | { readonly kind: 'ASSISTED_ACTION_ALREADY_UNDONE'; readonly logId: string }
  /**
   * The undo vote on an assisted action passed but the board no longer allows the
   * reversal (the culture marker has been moved since). Nothing is changed.
   */
  | { readonly kind: 'ASSISTED_UNDO_BLOCKED'; readonly logId: string; readonly reason: string }
  /** `setPlayerGovernment` got a value outside the Wisdom and Warfare cards. */
  | { readonly kind: 'UNKNOWN_GOVERNMENT'; readonly government: string }
  /** A battle is already active — only one at a time is allowed */
  | { readonly kind: 'BATTLE_ALREADY_ACTIVE' }
  /** An arena action was attempted but no battle is active */
  | { readonly kind: 'NO_BATTLE_ACTIVE' }
  /** The player is not a participant in the current battle */
  | { readonly kind: 'NOT_IN_THIS_BATTLE'; readonly playerId: string }
  /** The unit is already in the arena (already `inBattle`) */
  | { readonly kind: 'UNIT_ALREADY_IN_BATTLE'; readonly unitId: string }
  /** No arena unit with the given id was found */
  | { readonly kind: 'ARENA_UNIT_NOT_FOUND'; readonly arenaUnitId: string }
  /** The unit the Chinese chose to save is not one of their killed units whose card End battle discarded and that is still on the pile */
  | { readonly kind: 'CHINESE_SAVE_INVALID'; readonly arenaUnitId: string }
  /**
   * Undoing End battle would take back what the Aztecs gained, and they no longer hold all of it (they spent it): the ender
   * alone may undo, so the take-back is refused instead of paying out a reward that was already used.
   */
  | { readonly kind: 'END_BATTLE_UNDO_AZTEC_SPENT' }
  /** The player has no killed unit to save as the Chinese now: not Chinese, not in the battle that has just ended, or one is already saved */
  | { readonly kind: 'CHINESE_SAVE_UNAVAILABLE' }
  /** An arena stat value is not a non-negative integer */
  | { readonly kind: 'INVALID_ARENA_STAT_VALUE'; readonly value: number }
  /** A player cannot initiate a battle against themselves */
  | { readonly kind: 'CANNOT_BATTLE_YOURSELF'; readonly playerId: string }
  /** That position is already occupied on this side */
  | { readonly kind: 'ARENA_POSITION_OCCUPIED' }
  /** A battle card (Sun Tzu) cannot be used now; `reason` is a sentence for the player. */
  | { readonly kind: 'BATTLE_CARD_REFUSED'; readonly reason: string }
  | { readonly kind: 'INVALID_TRADE_OFFER_TERMS'; readonly length: number }
  | { readonly kind: 'TRADE_OFFER_REQUEST_REUSED'; readonly requestId: string }
  | { readonly kind: 'TRADE_OFFER_RECIPIENT_NOT_FOUND'; readonly playerId: string }
  | { readonly kind: 'TRADE_OFFER_SELF' }
  | { readonly kind: 'TRADE_OFFER_NOT_FOUND'; readonly offerId: string }
  | { readonly kind: 'TRADE_OFFER_NOT_PENDING'; readonly offerId: string }
  | { readonly kind: 'TRADE_OFFER_NOT_ALLOWED'; readonly offerId: string }
  | { readonly kind: 'TRADE_OFFER_NO_RECIPIENT' }
  | { readonly kind: 'TRADE_OFFER_CHOICE_INVALID'; readonly offerId: string; readonly playerId: string }
  /** A culture card cannot come in while the hand holds more culture cards than its size. */
  | { readonly kind: 'CULTURE_HAND_OVER'; readonly playerId: string; readonly held: number; readonly size: number }
  /** No open loot claim has this id (never made, used up, dismissed or taken back with the battle). */
  | { readonly kind: 'LOOT_CLAIM_NOT_FOUND'; readonly claimId: string }
  /** Only the winner of a battle takes its loot. */
  | { readonly kind: 'LOOT_NOT_THE_WINNER'; readonly playerId: string; readonly claimId: string }
  /** The loot cannot be taken so: it does not fit what is left, the loser has none of it, or a choice is invalid. */
  | { readonly kind: 'LOOT_REFUSED'; readonly reason: string }
  /** A taking cannot be undone because something it moved has been used or moved on since. */
  | { readonly kind: 'LOOT_UNDO_BLOCKED'; readonly reason: string }

export function describeError(error: EngineError): string {
  switch (error.kind) {
    case 'PLAYER_NOT_FOUND':
      return 'Could not find player'
    case 'ITEM_NOT_FOUND':
      return 'Could not find item'
    case 'NOT_YOUR_TURN':
      return 'Its not your turn!'
    case 'TECHS_ARE_CHOSEN_NOT_DRAWN':
      return 'Drawing of techs is not possible. Techs are supposed to be chosen, not drawn.'
    case 'NOT_SHUFFLABLE':
      return `Tried to reshuffle ${error.sheetName} but not a shufflable type`
    case 'NO_MORE_ITEMS':
      return `No more ${error.what} to draw`
    case 'BARBARIANS_NOT_DISCARDED':
      return 'Cannot draw more barbarians until they are discarded'
    case 'BARBARIAN_DISCARD_NOT_UNDOABLE':
      return error.reason
    case 'NOTHING_TO_DISCARD':
      return `You have no ${error.type} great person to discard`
    case 'NO_ACCESS':
      return 'User is not player of this game'
    case 'TECH_ALREADY_CHOSEN':
      return `Player tried to add same tech as they had: ${error.techName}`
    case 'SOCIAL_POLICY_ALREADY_CHOSEN':
      return `Player tried to add same social policy as they had: ${error.name}`
    case 'SOCIAL_POLICY_FLIPSIDE_TAKEN':
      return `Player tried to add a social policy on same flipside: ${error.flipside}`
    case 'SOCIAL_POLICY_LIMIT':
      return `You may hold ${error.maximum} social ${error.maximum === 1 ? 'policy' : 'policies'} (one per built city, one more for the French) and hold ${error.held}: remove one to choose another`
    case 'ITEM_ALREADY_REVEALED':
      return 'Item already revealed'
    case 'CIVILIZATION_ALREADY_CHOSEN':
      return 'Civilization already chosen'
    case 'LOG_ENTRY_NOT_FOUND':
      return 'Could not find game log entry'
    case 'UNDO_ALREADY_INITIATED':
      return 'Cannot initiate a undo. Its already been initiated'
    case 'UNDO_NOT_INITIATED':
      return 'This item cannot be undone. Nothing to undo.'
    case 'NOTHING_TO_UNDO':
      return 'The log entry has no item to undo'
    case 'UNDO_ALREADY_DONE':
      return 'This undo has already been carried out'
    case 'CIV_REVEAL_NOT_UNDOABLE':
      return 'This civilization reveal cannot be undone'
    case 'CIV_REVEAL_SETUP_STARTED':
      return 'Setup has started for this civilization: undo its setup steps before taking the reveal back'
    case 'SETUP_REFUSED':
      return error.reason
    case 'SETUP_INCOMPLETE':
      return error.reason
    case 'SOCIAL_POLICY_HIDDEN':
      return `Your social policy ${error.names.join(' and ')} is not revealed. You have to reveal it before you can end your turn`
    case 'NO_RESEARCH_REFUSED':
      return error.reason
    case 'RESEARCH_REFUSED':
      return error.reason
    case 'FIGURES_NOT_PLACED':
      return error.reason
    case 'GAME_IS_FULL':
      return 'Cannot join the game. Its full!'
    case 'NOT_INVITED':
      return 'This is a private game. Only invited players can join'
    case 'ALREADY_JOINED':
      return 'Cannot join the game. You have already joined!'
    case 'GAME_CREATOR_MUST_END_GAME':
      return 'As game creator, you must end game not withdraw from it'
    case 'LIVE_REFUSED':
      return error.reason
    case 'ONLY_GAME_CREATOR_CAN_END_GAME':
      return 'Only game creator can end game'
    case 'TURN_NOT_FOUND':
      return `Could not find turn ${error.turnNumber}`
    case 'NO_COLOR_AVAILABLE':
      return 'No colors left to assign'
    case 'INVALID_PLAYER_COLOR':
      return `Unsupported player color: ${error.color}`
    case 'PLAYER_COLOR_TAKEN':
      return `Player color is already taken: ${error.color}`
    case 'WITHDRAWN_PLAYER_COLOR_MISMATCH':
      return `A replacement player must keep the withdrawn player's color: ${error.color}`
    case 'BOARD_ASSET_NOT_FOUND':
      return `Unknown board piece: ${error.assetId}`
    case 'BOARD_ASSET_LIMIT_REACHED':
      return `No ${error.assetId} pieces remain available`
    case 'BOARD_ASSET_CIV_ONLY':
      return `The white figure belongs to the ${error.civilization}; only their player can place it`
    case 'BOARD_PIECE_NOT_FOUND':
      return `No piece on the board with id ${error.pieceId}`
    case 'UNKNOWN_WONDER_OWNER':
      return `No player in this game with id ${error.playerId}`
    case 'PIECE_NOT_A_CITY':
      return `Piece ${error.pieceId} is not a city`
    case 'INVALID_PRODUCTION_OVERRIDE':
      return `Production must be a whole number between 0 and 99, got ${error.value}`
    case 'FIGURE_MOVE_ILLEGAL':
      return error.reason
    case 'NOTHING_TO_UNDO_ON_BOARD':
      return 'There is no board change to undo'
    case 'BOARD_UNDO_NOT_YOURS':
      return 'The last board change was made by someone else'
    case 'BOARD_UNDO_ASSISTED':
      return 'The last board change was made by an assisted action. Ask for an undo vote on its log line instead'
    case 'BOARD_UNDO_BATTLE_END':
      return 'That piece was taken off or put back by the end of a battle or its undo: it moves only with the end of its battle or the undo of that end, not with the board Undo'
    case 'BOARD_UNDO_PHASE_ENDED':
      return 'That change was made in a phase you have ended, so it can no longer be undone'
    case 'BOARD_UNDO_LOGGED':
      return 'Undoing this will be written in the game log: the log keeps what you did and says you took it back'
    case 'BOARD_UNDO_TOKEN_CARD_GONE':
      return 'The card drawn from that token has left the hand, so collecting it cannot be undone'
    case 'BOARD_UNDO_TOKEN_CULTURE_SPENT':
      return 'The culture the hut gave has been spent, so collecting it cannot be undone'
    case 'BOARD_UNDO_SPANISH_BUILDING_USED':
      return 'The free building that tile gave has been used, so exploring it cannot be undone. Undo the building first'
    case 'BOARD_UNDO_SACRIFICE_TECH_LEARNED':
      return 'A tech was learned with the free tech that sacrifice gave, and it can only be taken back during that Movement phase, before anything else is done. Remove the tech first, then undo the sacrifice'
    case 'NOTHING_TO_REDO_ON_BOARD':
      return 'There is no undone board change to redo'
    case 'GAME_NOT_STARTED':
      return 'The game has not started yet'
    case 'CIVILIZATIONS_UNANSWERED':
      return 'Choose the civilizations of this game first'
    case 'CIVILIZATIONS_NOT_ASKED':
      return 'The civilizations of this game are settled already'
    case 'CIVILIZATION_NOT_AVAILABLE':
      return `${error.name} cannot be chosen: pick a civilization in the game, and not the same one for both`
    case 'UNKNOWN_STAT':
      return `Unknown player stat: ${error.stat}`
    case 'STAT_NOT_EDITABLE':
      return `The ${error.stat} stat is calculated automatically and cannot be edited`
    case 'INVALID_STAT_VALUE':
      return `Player stat must be a whole number of zero or more (or true/false for Aircraft), got ${error.value}`
    case 'TRADE_ABOVE_CEILING':
      return `Trade cannot be more than ${error.ceiling}, got ${error.value}`
    case 'UNKNOWN_COIN_SOURCE':
      return `Unknown coin source: ${error.source}`
    case 'COIN_SOURCE_NOT_EDITABLE':
      return `The ${error.source} coin source is calculated from the board and cannot be edited`
    case 'INVALID_COIN_VALUE':
      return error.max === null
        ? `Coin count must be a whole number of zero or more, got ${error.value}`
        : `Coin count must be a whole number between 0 and ${error.max}, got ${error.value}`
    case 'COIN_PURCHASE_REJECTED':
      return {
        TECH_NOT_REVEALED: 'Reveal the matching technology before using this purchase.',
        PHASE_CLOSED: 'This purchase is only available during your open City Management phase.',
        ALREADY_USED: 'This purchase has already been used this turn.',
        INSUFFICIENT_RESOURCES: 'You do not have enough trade or culture for this purchase.',
        AT_CAPACITY: 'This coin source is already at its capacity.',
      }[error.reason]
    case 'ASSISTED_ACTION_REJECTED':
      return error.reason
    case 'CULTURE_HAND_OVER':
      return `The culture hand holds ${error.held} culture cards, over the culture hand size of ${error.size}. Discard down to ${error.size} or increase the culture hand size before another culture card can be received.`
    case 'ASSISTED_ACTION_ALREADY_UNDONE':
      return 'This action has already been undone'
    case 'ASSISTED_UNDO_BLOCKED':
      return error.reason
    case 'UNKNOWN_GOVERNMENT':
      return `Unknown government: ${error.government}`
    case 'BATTLE_ALREADY_ACTIVE':
      return 'A battle is already in progress'
    case 'NO_BATTLE_ACTIVE':
      return 'No battle is currently active'
    case 'NOT_IN_THIS_BATTLE':
      return 'Player is not a participant in the current battle'
    case 'UNIT_ALREADY_IN_BATTLE':
      return 'This unit is already in the arena'
    case 'ARENA_UNIT_NOT_FOUND':
      return `No arena unit with id ${error.arenaUnitId}`
    case 'CHINESE_SAVE_INVALID':
      return `The unit ${error.arenaUnitId} cannot be saved: only a killed unit of yours from the battle that has just ended, still on the discard pile, can`
    case 'END_BATTLE_UNDO_AZTEC_SPENT':
      return 'The trade or culture the Aztecs gained for that battle has been spent, so ending it cannot be undone'
    case 'LOOT_CLAIM_NOT_FOUND':
      return 'That loot is not open'
    case 'LOOT_NOT_THE_WINNER':
      return 'Only the winner of the battle takes its loot'
    case 'LOOT_REFUSED':
      return error.reason
    case 'LOOT_UNDO_BLOCKED':
      return error.reason
    case 'CHINESE_SAVE_UNAVAILABLE':
      return 'There is no killed unit to save as the Chinese: one can be saved after each battle, until the next one starts'
    case 'INVALID_ARENA_STAT_VALUE':
      return `Arena stat must be a non-negative whole number, got ${error.value}`
    case 'CANNOT_BATTLE_YOURSELF':
      return 'You cannot initiate a battle against yourself'
    case 'ARENA_POSITION_OCCUPIED':
      return 'That position is already occupied on this side'
    case 'BATTLE_CARD_REFUSED':
      return error.reason
    case 'INVALID_TRADE_OFFER_TERMS':
      return `Trade offer terms must contain 1 to 2,000 characters (got ${error.length})`
    case 'TRADE_OFFER_REQUEST_REUSED':
      return 'This trade-offer request id belongs to another offer'
    case 'TRADE_OFFER_RECIPIENT_NOT_FOUND':
      return 'The selected recipient is not a player in this game'
    case 'TRADE_OFFER_SELF':
      return 'Choose another player as the recipient'
    case 'TRADE_OFFER_NOT_FOUND':
      return 'Trade offer not found'
    case 'TRADE_OFFER_NOT_PENDING':
      return 'This trade offer is no longer pending'
    case 'TRADE_OFFER_NOT_ALLOWED':
      return 'You are not allowed to perform that action on this trade offer'
    case 'TRADE_OFFER_NO_RECIPIENT':
      return 'Choose at least one player to send the offer to, or make it an open deal'
    case 'TRADE_OFFER_CHOICE_INVALID':
      return 'You can only choose a player who has accepted this offer'
  }
}
