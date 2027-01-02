# Current decisions

Read only the relevant topic. This file records what the code cannot say by itself: the human's rulings, readings of the
rulebooks, deliberate manual paths, privacy reasons and save compatibility. It is not a rules specification or a tour of
the code. Code and tests are the reference, and together with the FFG references they take precedence over historical
plans; known gaps belong in [limitations](limitations.md).
"(human)" marks the human's ruling rather than a rulebook reading. Update superseded entries in place and keep a short
reason for each behavior change.

Dates of rulings, older logs, briefs and reversed decisions are retrievable through
[the Git history guide](../history/README.md); never apply an old entry without checking the current code.

## Architecture and authority

- Engine reducers are pure and return errors as values. Hono runs on Node with JSON storage locally and on a Cloudflare
  Worker with D1 in production; Render/Mongo hosting is retired.
- **Failed requests** (#479): the server's `{ error, message }` is shown as it is. Without it, an HTML body is never
  printed; 502–504 and Cloudflare's 52x read as a temporarily unavailable server, and a write asks the player to check
  whether it went through before repeating it.

Source: `packages/engine/src/`, `packages/server/src/app.ts`, `packages/server/src/store/`, `packages/worker/src/`.

## Privacy, projections and logs

- **Log paging** (#410): live game responses carry only the newest 30 log lines (`log`, which the page does not read), replays keep their full logs; `/log/public` and `/log/private` return one page (`?page=&size=`, default 30, newest first, with the total) when `page` is given, otherwise the whole list. The Log panel pages on the server.
- Only owners receive private hands, notes and logs; opponents see counts, card numbers and revealed information.
- Great Person placement exposes an anonymous slot, not the card name.
- Sir Isaac Newton has no Use button: the row choice and "Place in tech pyramid" stand in its place, in the hand and in
  the cards that can be played.
- **Numbers, levels and images on face-down cards** (human, 2026-12-24; #520): "Other players' hands" writes each card's
  item number under it (or on the striped card where no artwork is set), and a culture card's level (1 to 3). For hidden
  cards, the view carries only public card-back / marker metadata (`OpaquePlayerhand.handCards`: `category`, `itemNumber`,
  `cultureLevel`, `unitType`, and `greatPersonType`), ordered by number, with no id and nothing about the card's face. A
  number is random per game, a culture card's back shows its level, a unit card's back shows its type (`infantry`,
  `artillery`, `mounted`, `aircraft`), and a Great Person's marker type (`artist`, `builder`, `general`, `humanitarian`,
  `merchant`, `scientist`) is public from the draw log and matching marker on the board. While a multi-draw Great Person
  choice (`pendingRewards`, `kind: 'greatPerson'`) is unresolved, `greatPersonType` and all revealed fields are omitted
  because the public log withholds the marker type until one card is kept. A few public lines name no number (a built
  unit), so the hand is where others learn it. A card that has been shown (a unit that fought, a revealed card) and is
  face down in a hand again can be recognised by its number, as the log already allows. Which units are in a battlehand
  stays hidden: the list is the whole hand either way. Own culture cards say their level too. A game created before the
  numbers were shuffled (November 2026) numbered its cards in catalogue order, so there the view sends no number and
  sorts by category, level, unit type, Great Person marker type and revealed name (told by the technologies' numbers
  still rising in order). In `OpponentHandPanel`, culture cards use `/items/culture{1,2,3}_back.png` (cropped from
  `board/culture-track.png` and reproducible via `tools/item-assets.ps1`, sorted by level then item number, keeping the
  `Level N` caption underneath), huts and villages share one `Huts & villages` row using
  `/board/resources/{hut,village}.png` (huts first, then villages, each sorted by item number), units use
  `/status-icons/{infantry,artillery,mounted,aircraft}.png` (sorted by type then item number), and Great Persons use
  `/board/great%20people/<type>.png` (sorted by type then item number, falling back to `/items/greatperson_back.jpg`
  when `greatPersonType` is absent). Once a Great Person card in hand is revealed (`!item.hidden`, not in an unresolved
  choice), `OpaqueHandCard` also carries `revealedName`, `revealedImage` and `revealedDescription` (never `id` or
  `blockaded`), and `OpponentHandPanel` shows it face-up with its card art, name, `#itemNumber` and tooltip (card label
  plus printed effect), sorted before hidden cards of the same marker type. Tests:
  `engine/test/hidden-info.test.ts`, `draw-action.test.ts`, `assisted-units.test.ts`, `web/src/views/OpponentHandPanel.test.tsx`.
- Public totals (coins, combat, culture limits) are derived from revealed information only, even for the owner, so a total
  cannot leak private research.
- Undo descriptions must not reveal more than the original public action.
- Log-number keys are independent of the public RNG stream.
- Never reconstruct historical revealed cards by matching display names to a current hand: duplicate names and redraws can
  reveal private cards.
- **Item numbers** (human): a count shuffled once per game, so a number says nothing about catalogue order or deck position;
  later items continue from the end and existing games keep their numbers. Hidden tech and policy lines use a keyed
  per-player permutation, so the same card has a different number for each player.
- **Renumbering:** a card that goes back into a shuffled deck (reshuffled discard, undone draw or build, cancellation rewind) gets a new number,
  so a public discard cannot be matched to a later hidden draw, and so does every other card of that deck, so the new
  number range does not single it out (a game in play before 2026-12-24 keeps the numbers it has until then). The number is a keyed permutation of the item counter, not
  the next count, because players see the counter and could predict it. A reward choice keeps the cards it discarded, so
  renumbering does not rewrite the Revealed and Discarded history; older records are named only while the card is still in
  the pile.
- **Log lines (#337):** every line that moves a card carries its item number. A hidden card is named by number only in the
  public line and in full in the owner's private line; open information is named in full. The private log never falls back
  to the public line, so a line everyone may read is written to both.
- A gain or spend of trade, culture or coins gives the new total in parentheses ("gained 4 (14) trade"); conversions, undo
  and take-back lines do the same, a take-back giving the amount really taken.
- **Battlehand is hidden** (human): opponents and spectators see only how many units were drawn until a unit enters the
  arena or the hand is revealed. Redrawing without revealing is allowed, since a draw can have the wrong count; every draw
  and redraw, also of 0 units, is a public line so a redraw shows. Leonidas counts the number drawn.

Source: `state.ts`, `log.ts`, `coins.ts`, `combat-bonus.ts`, `culture-hand.ts` under `packages/engine/src/`; privacy and
projection tests.

## Revealed and Discarded history

`revealedFeed` starts from the current public set and keeps a row for every public discard, even after a reshuffle or a
hidden redraw: the discard was public, and the row does not reveal where the card is now.

- Assisted plays that discard without a discard line (Great Person and culture plays, reward choices) are kept the same way
  and sort with their play line.
- A resource hut spent into the discard pile shows from the pile; huts are never reshuffled.
- A revealed card that leaves the public set without a discard vanishes; technologies and social policies are never added
  from the log.

Source: `packages/engine/src/actions/game.ts` (`revealedFeed`), `revealed-feed.test.ts`.

## Saves, migrations and revision chains

- Saves use compare-and-swap revisions. Private notes are omitted from replay snapshots; note writes may advance `rev`
  without adding a visible revision.
- Full keyframes bound delta chains. Unrecorded non-note changes seal the prior chain; compaction validates reconstruction,
  and cleanup keeps a standalone final keyframe before removing older dependencies. The admin interface no longer exposes
  compaction, but server-side conversion and legacy read support stay for remaining historical revisions.
- `migrateGameState` must preserve an already-current state exactly, including JSON key order: stored deltas depend on it.
- Saved data outlives removed tools, so keep the board-change `clear` variant (replay and undo), `legacyOrdersCopied`,
  `legacyRevealsCopied`, classic load-time adoption and the started-state compatibility of `yourTurn`.
- Trade offers saved with one `recipientId` are read as a list of one.
- Do not rename the already-applied duplicate-numbered `0004` SQL migrations.

Source: `packages/engine/src/migrate.ts`, `board.ts`, `packages/server/src/store/revision-chain.ts`, `revision-delta.ts`,
Worker migrations.

## Timeline and turns

- The chat/orders timeline is the only mode, for running and finished games.
- Turn state derives from phase completion and the start marker.
- A game's start marker is placed in seat 1's area when the last player joins (`startIfAllPlayers`), and turn 1's starter
  is recorded then, so turn 1 keeps naming them as its starter even after a reopened Research puts the game back in turn 1;
  `startMissingTurns` only rotates it from turn 2. Games started before this have no marker until turn 2 or a manual placement.
- Out-of-turn draws require explicit confirmation.
- The order row that explains an action is posted after the game-state commit and can fail on its own; never roll back or
  blindly repeat the committed action.
- **Reopen** marks the viewer's latest ended phase of the active turn not done. It does not cascade: later ended phases stay
  ended and the waiting list follows from the done flags. Only the active turn is offered, since reopening a finished
  Research would pull the game back.
- Only the timeline is height-capped: a cap on the thread let the composer overflow and hide Send. Guarded by
  `ChatOrdersPanel.test.tsx`.
- **Floating chat (#436):** off by default (`floatingChat`, stored per browser in `localStorage` and controlled under
  Profile → Settings; preserved by Board Display settings' Reset to defaults), with a Pop out / Dock button on Chat for everyone. It keeps the
  single mounted `ChatOrdersPanel` instance (leaving `PanelStack` tabs while floating), opens as a full-width bottom sheet on phones,
  preserves draft and private note across transitions, moves focus across Pop out/Dock/collapse/expand, re-binds its scroll
  `ResizeObserver` when switching modes, supports corner flip and `Esc` collapse (yielding to `defaultPrevented`, `[aria-modal="true"]`,
  `.nav-sheet`, and `.board-focus`), steps behind Focus mode and modal backdrops (`z-index: 15` under `body:has(.board-focus, .ds-backdrop, .reference-backdrop)`),
  lifts clear of `.route-bar`, and counts only newly polled chat messages from other players while collapsed. `Ctrl+Enter` / `Cmd+Enter`
  submits the composer; in the floating window plain `Enter` does too and `Shift+Enter` is a new line (human
  2026-12-23). On a touch device (`pointer: coarse`) Return stays a new line there and Send sends. Arrow keys in the floating window (or already handled) never nudge the selected piece; the paged trade-deal
  turn survives Pop out / Dock; on phones and short landscape the sheet stands on `.route-bar`, leaving Move / Cancel visible.

Source: `packages/engine/src/turn.ts`, `packages/server/src/routes/play.ts`, `packages/web/src/views/ChatOrdersPanel.tsx`.

## Board and manual bookkeeping

- New-game geometry: two players 16×8, three a pyramid, five a holed 28×18. Pre-shape three-player saves with pieces, and
  all pre-shape five-player saves, keep their old rectangle so pieces do not move; see
  [legacy layout limitations](limitations.md#game-behavior).
- Culture track: 21 positions with freely placed markers.
- A civilization revealed before the table is full is laid out while every seat is still 0, so its tile lands in the first
  corner; when the game starts it moves to its owner's corner as a system change no Undo reverts. Otherwise a later tile was
  drawn underneath and looked missing.
- Board undo targets the caller's latest consecutive actions and does not undo game actions; a new board action clears redo.
- A moved piece keeps the pixel position where it is dropped, also in a player area; a new palette piece in a player area
  tidies into the next free slot.
- Each colour has six armies and two scouts. Russia gets an extra white army and Spain an extra white scout (human: the card
  only says "start with 2 scouts"); revealing the civ puts it in the player's area, only that player may place it, and in
  blockade and City-state 4 it counts as the civ's colour. Russia revealed before this rule gets no automatic army.
- Revealing a civilization does not need the turn (human): any seat may reveal in any order.
- Terrain checks are advisory client warnings for manual placement, not server restrictions (Build is binding).
- A disaster token decides its square's terrain (human): Drought desert, Forest forest, Grassland grassland, Water water,
  for building, production, founding, figures and warnings; the newest token wins. It also replaces the printed trade
  (Drought and Water 1, Forest and Grassland 0) unless a building or Great Person on it gives its own. A token on a facedown
  tile leaves the terrain unknown.
- Aircraft is unlocked by a status switch: the first reveal of Flight ticks it and anyone may toggle it; it is not cleared
  when Flight is removed nor enforced when drawing Aircraft.
- Metropolis sprites are 170×82 px to cover two map routes; keep image and manifest sizes aligned
  (`tools/board-assets.ps1`).
- Government selection and tech-pyramid placement are permissive bookkeeping unless an effect is automated. Change generated
  data (`board-assets.json`, artwork) through its generator, never by patching to encode a rule; card data lives in typed
  modules under `packages/engine/src/data/` where the Military Tradition/Pacifism pairing is fixed directly (old saves are
  still corrected by migration).
- The owner deliberately commits FFG artwork to this public repository. Deleting files would not remove published copies, so
  reversing this needs an explicit history-cleanup decision.
- **Player status sidebar (#342)** shows and edits every status value, built only from fields the old panel showed, so it
  adds nothing to `PlayerView`. Coins total, culture hand size and combat are read-only; the per-source coin counters live
  in the Coins panel. Spectators, replay and locked games get no edit controls, and an untouched editor never saves, so a
  value another member changed during a refresh is not overwritten. A hidden civilization shows a colour swatch, not a
  leader marker.
- **Display settings (#342)** are kept per browser in `localStorage`, never on the server; Show labels is on by default.
  Visible investment labels are abbreviations (EftA, Infra, MIC, PE); tooltips and accessible names use the full names.
- **Board layout settings:** Display settings also has a Layout group. Every setting has an Auto that is the layout from before
  it existed, and settings saved earlier load as Auto, so a browser that never touches them sees no change.
  - *Page width* (60-100 % of the window) lives under Profile → Settings (saved per browser in `localStorage`, preserved by
    Board Display settings' Reset to defaults; signed-out visitors get Auto unless already saved in that browser). It sets
    `--app-max-width` on the document, also at startup (`main.tsx`); Auto is `min(94vw, 2200px)`. The value is
    `max(1200px, N vw)`, so a window narrower than 1200px is unchanged. Turning Auto off keeps the width on screen (94 %,
    but at most 2200px, as a percentage).
  - *Board height* (50-100 % of the window height) sets `--board-max-height` on `.board-main`, read by the board box and the
    status sidebar beside it; Auto is 80vh. The phone rules (700px and below, short landscape) set their own height and never
    read it.
  - *Fit height too* (off by default): Auto zoom picks the largest 5 % step at which the whole board fits the box's pixel
    `max-height`, not only its width. It is ignored (switch disabled) when stacked (900px and below), on a phone or with a manual
    zoom, and re-fits on resize and when the board height or focus mode changes.
  - *Focus mode* (not saved; header toggle or Display settings switch): the board panel becomes fixed and window-filling, and
    Auto zoom fits the whole board at every width. The box is the window height minus the panel header; a Board height setting
    can make it shorter, never taller, except on a phone, which always fills the window. The page behind is `inert`, does not
    scroll and is put back at its scroll position. Escape leaves it, except an Escape that closes Display settings or any
    `aria-modal` dialog, cancels a pick or route, or belongs to a field. It cannot be entered while a square is being picked (the
    Build bar sits under the panel), and a pick that starts leaves it.
- **The Order mode of the chat panel is gone (human, #279):** the panel is titled Chat and sends chat only. Ending or reopening a
  phase is End turn and Reopen in Your actions, so the Order composer, its Turn and Phase pickers, its End turn / Not done
  button and the Orders filter are removed. Orders written earlier stay in the All timeline with their turn and phase tag
  (`replaced` still marks superseded ones). What the old panel could do and Your actions cannot: end phases of your *next* turn
  before the others finish the current one, mark or unmark a phase of an earlier turn, unmark a phase that is not the latest
  ended, and end a phase out of order. The engine still accepts all of these. The server's order route and the engine's `postOrder` stay for saved games and
  other clients; the web no longer calls them. Test: `ChatOrdersPanel.test.tsx` ("no Order mode").
- **Panel layout / tabs (#423):** the panels under Your actions (Your cards, Draw, Techs for a spectator, Chat, Other
  players' hands, Battle, Social policy, Coins, Wonders in play, Log, Revealed and Discarded Items) are either the vertical
  stack or one row of tabs showing one panel at a time (human). Display settings has *Panel layout*: Auto, Stacked or Tabs.
  Auto is tabs on a wide window and the stack at 900px and below and where `matchMedia` is missing; saves from before it
  existed load as Auto. Board and Your actions stay above the stack and are never tabs.
  - Panels register as tabs (`usePanelTab`) from inside `PanelStack`; the row follows `PANEL_TAB_ORDER`, a panel that is not
    on the page has no tab, and a remembered tab that is missing falls back to the first without being forgotten
    (`civ.panel-tab`). Hidden panels stay mounted, and both layouts share one element tree, so a draft survives a change of
    layout or tab. In tabs mode the collapse toggle is hidden and the content is open.
  - Every `goToPanel` / `goToHandItem` (shortcuts, "go to the hand" links, Social policy and Research prompts) selects the
    tab first, then scrolls to the row of tabs and focuses the tab. With the stack, the page shortcuts also get a button for each
    panel on the page; with tabs the tab row is the way to them.
- **Hand-made board changes are logged** (human, #406): placing, moving between squares or areas, turning and removing a piece,
  clearing a wonder's owner and typing a city's production each write a public line naming the player as "username - civilization", and an Undo or Redo of one says so. A nudge
  or re-drop that leaves a piece on its square, in its area or on its culture space, and front/back order, stay out of the log.
  The lines come from the board routes (`announceManualBoardChange`), not the reducers, so assisted actions that call them
  keep their own single line. Test: `board-manual-log.test.ts`.
- **Board Undo leaves no trace for simple changes** (human, #406): inside the phase it was made in, Undo deletes the log lines of a
  hand-made change or a plain figure move (`BoardHistoryEntry.announced` holds their ids, a start player line included), and
  Redo writes them again as they were. Ending a phase marks the player's entries `phaseEnded` and empties the Redo stack, so
  Undo refuses them (`BOARD_UNDO_PHASE_ENDED`) and nothing undone before comes back into the finished phase. An Undo that
  draws or gives back something from the system (a drawn tile, a collected token, a group move) keeps its lines and adds a
  "took back" line; the route refuses it with `BOARD_UNDO_LOGGED` until the body says `confirm: true`, which the web asks for
  with a warning. Open: lines already read by others, emails and anything that referred to the line are not recalled.

Source: `packages/engine/src/board.ts`, `actions/board.ts`, `terrain.ts`, `actions/player.ts`; tests
`white-figures.test.ts`, `undo-civ-reveal.test.ts`, `player-action.test.ts`.

- **A card asking for a square says so** (2026-12-22): while a card waits for a square on the map, a bar at the top of the
  page names what to tap and offers **Cancel selection**. Without it, the second question of a two-step pick (Agriculture:
  where the figures go) looked like nothing had happened. `GameView.mapPick.test.tsx`.
- **The metropolis shows before the figures are asked about** (human 2026-12-22): Agriculture outlines both city
  squares on the map once the side is tapped, and the second question names what has to move. The engine still takes
  side and destination in one action, so cancelling the second question cancels the growth.
  The tech card's dialog closes when the pick starts: it lay over the map and took the taps meant for a square.

## Coins, wonders and blockade

- Wonder ownership and bonuses do not depend on the piece staying in the shared Wonders area. Disabling a wonder (by hand,
  Gunpowder or Monarchy) clears its owner, keeps the piece crossed out and grants no owner benefits; assigning an owner
  re-enables it; its culture token is unaffected. Assigning and disabling are public lines.
- **Wonder effects** (`wonder-effects.ts`; interpretations of the card texts, not confirmed with the rulebook): a wonder
  counts for its explicit owner while it is not blockaded (`ownsActiveWonder`). A wonder made obsolete (Monarchy, Gunpowder or by hand) is disabled and has no owner, so every effect below stops (tests per family).
  Leonardo's Workshop caps the cost of every unit card, aircraft included, at 5 production. Himeji Samurai Castle adds 1 to
  the attack ("strength") of each of its owner's units when placed, as the Japanese infantry bonus does (they stack; a
  barbarian-controlled unit gets none). The Great Wall takes 1 off the loot its owner's opponent gains from a battle the
  owner loses (not a scout kill), before the Mongol bonus; with none left there is no claim and no bonus (ruling 217).
  The Porcelain Tower takes 5 off the trade to research a tech (display, the research check and Tesla) like the Japanese 3; the two stack
  (8 in all, floor 0; rulings 92, 233) and neither applies to Rationalism's learning or Notre-Dame's second research.
  The Pentagon makes its owner's units untrumpable: a unit placed while its owner has an active Pentagon carries
  `untrumpable`, so the unit facing it never gets the first strike over it and the round is an ordinary one; the owner's
  units still trump. Barbarian units the owner controls are not their army and get no flag; it is set at placement, like
  Himeji's bonus. No ruling was found for either wonder.
  The Oracle shows its owner the opponent's battlehand (the units drawn for the battle, `oracleBattlehand` on that
  opponent in the owner's view, listed above the battle arena) for every battle the owner is a side of, whichever side that is, until the units are
  placed (the arena is public anyway). Against the barbarians it shows the units of the player who controls them
  (`oracleBarbarians`), not that player's battlehand; controlling the barbarians is not being a side, so an owner who
  only does that sees nothing. Nobody else gets the field. Only the battlehand or the barbarians count as the hand: the
  cards in `items` stay hidden.
  Big Ben puts one token of every resource the market still holds (Wheat, Silk, Incense, Iron; a kind with none left is
  skipped) in its owner's player area; Machu Picchu puts one token of the chosen resource there, only after an invest
  this turn. Both are once a turn, need a token in the market, and undo by vote takes the tokens off again, refused when
  one has left the player area. The board Undo cannot take one back alone. No ruling was found for either wonder.
  Taj Mahal, The Great Wall and The Hanging Gardens each get a button in Start of Turn (once a turn; `assisted-wonder-free.ts`).
  Taj Mahal builds an unlocked building on a legal square like A. P. Giannini's free building (same choices, replacing a
  starred building or Great Person as Build does). The Great Wall turns one of the owner's unwalled city markers to its walled
  side. It needs no Masonry: the wonder does the work of the tech (human ruling; City Walls built the usual way still need it).
  The Hanging Gardens puts an army or a scout on the wonder's square, in the outskirts of the owner's city that holds it
  (ruling 219), with the usual stacking, water, blockade (scouts) and supply limits; declining is not pressing the button
  (ruling 220). An army is placed even where an enemy figure stands, with a note in the log line, as Build does. For all
  three the undo is by vote on the line only (the board Undo skips it); it takes the building, walls or figure off again
  and frees the use, refused when the piece has been replaced, moved off its square or removed.
  Angkor Wat's second harvest is a button on the Harvest panel of the same city (`assisted-angkor.ts`, kind
  `angkorWatHarvest`, once a turn). It is a separate record that needs an applied harvest of that city this turn, not a
  second city action; a harvest cancelled by Mark Twain does not count, so the ability stays free for another city. It may
  take the same square again. Undo is by vote and frees the use; the first harvest cannot be undone while the second stands.
  The two are one city action (ruling 201): Mark Twain or Writing on the first harvest takes the second back with it and
  gives Angkor Wat back, also when other play followed (only that other play is asked about). The second harvest records the
  harvest it followed (`pairedWith`), so a city that harvested twice (Atomic Theory) pairs only the later one. The second
  harvest is not a target of its own (`angkor-wat.test.ts`).
  Notre-Dame's second research is a button in the tech dialog (`assisted-notre-dame.ts`, kind `notreDameResearch`, once a
  turn). It needs a tech chosen this Research turn, a tech of the highest level researched this turn or lower, and
  `stats.trade` of at least the discounted cost of this turn's techs plus 6 (rulings 226-228, 234, 235: the Porcelain and
  Japanese discounts do not apply to the 6). Only one tech is researched normally (#461),
  and the button checks the trade without spending it. The public line names neither the tech nor its
  level. Undo is by vote only while the tech is hidden.
  The Kremlin ("spend any two resources instead of a spy") is a payment variant of the shared resource layer
  (`assisted-resources.ts`, choice kind `kremlin` with `id` and `second`), so every Spy payment gets it: Mysticism, Writing,
  Civil Service, Mass Media, Communism and ability slots. It is never chosen automatically: the player picks the pair, listed
  last, only when the cost has a Spy slot and no Any slot. Any held token or card counts except a Spy and A Gift from Afar
  (no ruling; the coin would need a recipient for each). It is once a turn, kept in `Playerhand.kremlinTurn` and not in the
  turn's `usedActions`, because actions that pay first write their turn record back whole. Undo of the line returns both and
  frees the use. Arabs gain culture for each of the two resources, as for any spend. The tech cancellations rewind and spend
  the Spy again, so there the pair may hold items only, never a piece on the map.
- Panama's coins belong to the physical wonder and count for its active, unblockaded owner.
- Bank, Great Person and Adam Smith effects derive from board ownership and revealed cards; `placedBy` is never city
  ownership.
- **Terrain coins** (human): the Terrain counter is the larger of its stored value and the printed coins the player controls
  (base p. 26): squares in their cities' outskirts and under their scouts, each once, none under an enemy figure. Only the
  civilization tiles carry coin data so far, so the stored number covers the rest; the setup economy dial does not use it. The counter has no limit: every controlled coin square gives 1, so a hand-entered value may exceed 1.
- Metropolis outskirts are the ten squares around both centres.
- A Great Person with no tracked matching token is not assumed blockaded (compatibility with existing games).
- **Great Person cards and blockade** (FAQ 2.0 p. 5; human, #418): a card's ability and passive bonuses work while the player
  has at least one token of its type on the map that is not blockaded, and are off for every card of the type when all of them
  are. The human adds that a player may hold only as many cards of a type as they have tokens of it, so with `c` cards in the hand,
  `n` tokens on the map and `b` of them blockaded, `max(0, b - max(0, n - c))` cards are out of play (one card + one free
  token: it works; two cards + one blockaded token of two: one card is out). The rulebook is silent on several cards of one type;
  this pairing is the human's rule. Which card is picked is random (the game's seeded RNG, `state.rng`), stored as
  `GreatPersonItem.blockaded` so it is stable between actions, replays and undos, and kept where possible when the count
  changes (`reconcileGreatPersonBlockades`, run by the server after every action, a cancellation's rewind included, before
  Henry Ford's Movement is reconciled). Every card in the hand counts, hidden ones too (human: the rule is about all the
  cards a player holds), so a hidden card can be the one picked: it carries the mark, only its owner sees it (opponents' views
  hold card counts, never types or marks), and the public log says what happened: a faceup card is named ("has Artist or Thinker Great Person card Valmiki disabled by a blockade",
  and "enabled again"), a hidden one is not but its type is ("has a random hidden Artist or Thinker Great Person card disabled by a
  blockade"; without "random" when every card of the type goes). A disabled card loses its abilities and bonuses alike. Trade-off, accepted by the
  human: a public effect of the pick (a faceup card out, Henry Ford's Movement point) says that the player holds more than
  one card of that type, which is what the rule implies. Marks are also settled before an action is checked and before a view
  is built (a save from before the marks has none), and again after a card leaves the hand mid-action (Frida Kahlo), so a card
  the blockade held out is back before the culture hand size is read. A mark is dropped when the card leaves the hand. A type
  with no token on the map is untouched.
  The player-facing text says the Great Person *tokens* are blockaded, not the figures. Every reader (card play, Twain, King,
  Adam Smith, Valmiki, Susan B. Anthony, Pasteur, Archimedes, Kurosawa, Darwin, Giannini, Shakespeare,
  Jim Henson, Sun Tzu, Zhukov, Henry Ford's Movement, the web hand and battle panels) asks `isGreatPersonBlockaded` / `activeGreatPerson`.
- **A General's +4 combat bonus** (human, 2026-12-26) counts only while its token stands on a map square, not while it
  waits in a player area. A blockade switches it off as before.
- **Defended city** (base p. 23, F&F p. 7 and 9; human): a battle is for a city when an attacking army stands on a centre of
  the defender's city. The defender adds +6 city or +12 capital (a metropolis is the capital), +4 walled, +2 metropolis and
  +2 fortification. End battle removes the fortification whoever won (human); Undo end battle restores it. The +3 hand size
  is out of scope.
- Fortification and caravan markers are read from the board, so hand-placed ones on a centre count in existing games too. An
  undo puts a used-up marker back only while its city has no other.
- **City-state 4** ("1 Culture & +2 Combat bonus"): +2 combat for the player whose figure stood in its square first, without
  holding the card; a later arrival does not get it. It passes only when that player has no figure left there, to the colour
  there longest, and is not regained by returning. Board history determines control, including after undo. Devote counts the
  culture icon as described under **Held city-states**.
- The palette has a single coin marker, `coin1`, named Coin.

Source: `packages/engine/src/coins.ts`, `blockade.ts`, `combat-bonus.ts`, `city-defence.ts` and related tests.

## Victories

- **Announced in every game** (human, 2026-12-25): 15 coins (Economic), Space Flight revealed (Tech), the Culture Victory space
  (Culture) and a defended capital taken (Military) each write a public line.
- **A military victory wins and ends every game at once** (human, 2026-12-25), also a live one, without the vote. It counts as a
  finished game for rating and reputation. A game already past one when this came is not ended by it. End battle asks first and
  says so when the totals as they stand take a capital. Either combatant may press it, as in any battle.
- **Between people, live or turn-based, the other three do not end the game or set a winner** (human, 2026-12-25): the players
  do that.
- **Against the computer a victory ends the game** (human, 2026-12-25; `GameState.vsComputer`, see "Computer opponent"). A
  military one ends it at once. The other three follow the official **Advanced Tiebreaker** (FAQ 2.0 p. 6; human,
  2027-01-01), always on: the turn is played out, and when it is over everybody who reached one of them counts a Victory
  Score of learned technologies, spaces advanced on the culture track, coins (also beyond 15) and wonders (obsoleted ones
  too, not destroyed ones). The highest wins; equal scores share the victory (`winners`). A 15th coin spent again before
  the turn is over still counts, unless an Undo took it back (`GameState.reachedVictories`). The variant's free level III
  culture card for reaching the Culture Victory space is not given. A victory reached in a live game before the computer
  took it over does not end the copy. `victory` and `victory-api` tests.
- **The line that ends the game says who won and how** (human, 2026-12-26), a military victory with the loser and their
  civilization: "testspiller destroyed the capital of Computer (Romans): the military victory Ended this game". It keeps
  ending in "Ended this game", which the finish time is read from.
- When a victory ends a game, the players get the usual "Game ended" mail (a live game or one against the computer sends none) and nobody is
  mailed that it is their turn.
- **Checked once, after every action**, by comparing the state before and after (`settleVictory`, called last in
  `applyToGame`). Coins change in many reducers and some are read from the board: an enemy leaving a coin square can give the
  15th (FAQ 2.0 p. 2). The coins are the public total of the status board, so invested coins (F&F p. 12) and a blockaded Panama
  Canal (FAQ p. 4) do not count. Changes made by hand count too.
- The Economic line is a System line with the time of the action that caused it, so a cancellation neither takes it for later play
  nor for the player playing on.
- A capital taken comes before the other victories of the same action: a table ruling, not in the rules.
- Only a victory the action reached counts: one that lasts is not announced again, and an undo that puts the ended battle for a
  capital back does not win it again.

Source: `packages/engine/src/victory.ts`; tests `victory.test.ts`, server `victory-api.test.ts`.

## Cancellation

Cancellation (#301, #336; human) takes effect at once, as an event that rewinds the game. There is no dispute, response
window, pass or pause: players are trusted to wait for each other (human), and gameplay, chat, notes and orders are never
blocked. The one question asked before something happens is the Great Person kill below, and it does not block play either.
Printed texts are in `packages/engine/src/data/`.

- **Great Person kill** (#470; human 2026-12-22): a killed Great Person card is discarded faceup, which makes it public, so a
  Defection, Mass Defection or Wholesale Defection that strikes a Great Person first asks those who might cancel it. Judged
  by the kind of card held, never its name: any culture card for the struck player (Bread and Circuses is level I and only
  stops what is aimed at its holder), a level II or III card for anyone else, an "Artist or Thinker" card (Mark Twain), or a
  revealed Civil Service with a hut, village or culture card to pay a Spy with. With nobody to ask, or a revealed Mass Media
  on the attacker, the kill happens at once. Each answers "No" or cancels as from the log. The marker stays and the card
  stays hidden until all have said no. Who is asked and who has said no are public (human). Play goes on meanwhile. A cancel
  takes the card play back and the question with it; a countered cancel restores the saved game, so those who had not said
  no are asked again. So does a full rewind of a later card, to before answers given after it was played. A player who is
  asked sees the question in the undo vote's green and gets a toast linking to it, and an email held like other
  game mail (human 2026-12-23). A marker that
  waits for its kill cannot be struck again. The kill is carried out in the System's name, so it never counts as the
  attacker playing on.
- **The killed card** (F&F p. 12): the owner discards a card of that type only if they then hold more of them than they have
  markers (map and player area), at random, faceup to the bottom of the Great Person deck. Undo gives back marker and card,
  and is refused once the discarded card has left the deck again or the owner has left.

- **Cards:** Twain targets another player's city action or culture event; Jousting Tourney and Primetime TV target culture
  events; Bread and Circuses needs actual targeting of its holder, a recorded moved figure of theirs, or a
  Drought, Deforestation or Flooding token on a square of one of their cities, centre or outskirts, as the card says
  (targeting a cancellation card does not target its owner). The cities are noted when the card is played; a play from
  before that is judged by the cities on the board.
- **Techs** (human): Writing (city action), Civil Service (culture event) and Mass Media (resource ability) cancel like
  Twain but pay with a Spy: a hand token or a culture card playable as one, never a board piece. The tech must be revealed
  and unused this turn, and the Spy held both before the target and now. They are usable in any open phase although
  Writing's card says City Management (human: players act at different paces and nothing is blocked). The real cancellation
  is made from the log; the assisted Writing, Civil Service and Mass Media buttons only pay the Spy and log what is
  cancelled, leaving the other player to undo or correct it.
- **Who stops what:** a culture event by Jousting Tourney, Primetime TV, Civil Service, Twain and Bread and Circuses (when
  aimed at the holder); a city action by Twain and Writing; a culture card's event by Jousting Tourney, Primetime TV, Civil
  Service and another player's Twain; a tech's event (resource ability) by Primetime TV, Mass Media and another player's
  Twain. A counter spends the cancelled event's Spy again, so a countered tech event loses the Spy.
- **Log wording** (human 2026-12-11): the line of a cancellation names a cancel *card* with its item number, "with Bread and Circuses item number #N", as a played card is named; a tech has no number. The picture of a card in "Cards you can play" opens the same text as its `?`.
- **Resource abilities** (human): every recorded tech ability that spent a resource (`resourceAbilityOf`) can be cancelled
  by another player's Twain, Primetime TV or Mass Media; a free ability (healing, Bureaucracy) is not one. A cancelled
  ability keeps its cost, as a cancelled culture card stays discarded (Mass Media: "the resources spent to activate that
  ability are lost"): the rewind returns the resources, they are spent again and the tech counts as used this turn. A
  cancelled use keeps its usage key, and a Marie Curie substitute it consumed is not armed again.
- **Mass Media's shield** (human text: "regardless of other game effects"): a revealed Mass Media makes its owner's
  culture-card events an invalid target for every canceller, with nothing paid. A hidden Mass Media does not shield (it is
  private and not in play), nor does it shield city actions or resource abilities. The legacy log-only plays of Jousting
  Tourney and Bread and Circuses also refuse a named player with Mass Media revealed. It covers every culture card its
  holder plays, so a cancellation they made with one cannot be countered (human 2027-01-02; unofficial ruling 173). A
  culture card spent as a resource is not a played card. Regression: `cancellation.test.ts`.
- **United Nations** (human): culture events cannot target its owner against their will. The game cannot ask, so a culture
  event that names an owner or moves their figures needs the player's confirmation that each owner agreed, and the log says
  so. A blockaded wonder protects nobody.
- **Counters** act on the latest event only, by an event of their own, and rewind to the saved state before it: Jousting
  Tourney and Primetime TV counter a culture cancellation; Twain counters another player's culture cancellation and cannot
  itself be culture-countered. Every card played is spent exactly once, except Twain when King protects. Bread and Circuses
  counters a cancellation only when it was aimed at something its holder did (a culture event, an ability such as Pottery
  even when a hut paid it, or an earlier cancellation of theirs), as it cancels a card only when the card is aimed at its
  holder (human 2026-12-11).
- **King** is protection: he undoes a cancellation of his holder's city action, is revealed and keeps Twain in hand (human).
  A city action taken while he was faceup and unblockaded stays protected even if he later left the hand or was blockaded,
  since the rewind would bring him back.
- **Exclusions:** Garcia's devotion and Ada Lovelace's extra actions keep their printed immunity. A Supply Drop action can
  be cancelled and still uses up its Supply Drop.
- **Rewind:** a cancellation restores the exact before-action revision, keeps the cancelled city's action spent (or discards
  the cancelled culture event), spends the cards played and reshuffles changed decks once. A counter reshuffles nothing, and
  since it rewinds to before the cancellation, a cancelled ability's cost is not spent twice. Later gameplay shows in the
  log as "Undone:", never deleted; current notes and orders survive. Turns before the target keep their completion flags,
  and a counter keeps what was written in earlier turns; from the target turn on, restored phase flags reopen affected work.
- **Play after the cancelled action** (human 2026-12-16): when play went on after the action (anything but cancellation
  events, undo requests and votes), a cancellation takes back only that action, as an undo vote would
  (`reverseAssistedAction`), keeps its cost spent as above, and leaves what was played after it. The action's owner is then
  asked, in "Your actions" (`LaterUndoPrompt`, `view.cancellations.laterUndo`, `POST /cancellations/answer`), whether to undo
  everything played after it too: Undo is the full rewind above from the saved revision before the action, Keep closes the
  question. It is a question to the owner only; nothing pauses. Playing on without answering is "keep": the question lapses
  in the engine as soon as the owner's own play follows (a log line, a record or a board change of theirs; votes and
  cancellation lines do not count), so it can never rewind new work, and the web asks first ("counts as keeping it").
  Another player's play does not lapse it. When the action cannot be taken back alone (the reversal or the kept cost is
  refused) the cancellation rewinds everything after it at once, as before, and asks nothing. With nothing after the action it
  is the plain rewind. Every event ends an open question. The sealing below still covers everything before the event, so
  an action played between the target and the cancellation cannot itself be cancelled later.
- **History is kept** (human 2026-12-16): a rewind never deletes what happened. The log lines after the saved game stay,
  marked "Undone:", and the event writes its own line. The board history stays too: the changes made after the saved
  game are taken back by one more System entry (`undoOf`, which holds those changes and reverts them when applied), so the map
  goes back and stepping through the history shows the moves and then their undoing. The board Undo cannot walk into it
  (`undoFloor`). Only when the history no longer extends the saved one, or reverting it does not give exactly the saved
  pieces (a board Undo changed it in between), the saved board and its history are used as they were.
  Because the board Undo is a stack, protecting the new entry also puts the moves before it out of its reach: after a rewind
  the board Undo cannot take back a move made before the cancelled action (intentional; the undo vote still can).
- **Open undo votes:** a request to undo the cancelled action is given up with it. A counter restores the game as it was
  before the cancellation, and the votes still open on the action's line and after it are withdrawn there, or the
  request would come back as a question to the owner of an action nobody wanted undone any more (2026-12-16: a player was
  asked to undo their own Mass Defection after a counter).
- **Sealing:** eligibility starts at the turn cancellation was adopted, and every event seals the log through itself, so a
  later rewind cannot refund its cards. There is no explicit history confirmation (human); older corrections and roster
  changes need table agreement. Board entries written after a rewind cannot be board-undone. Bread and Circuses reads the
  figure owners recorded when the card moved them, so later removal changes nothing. Saves from the time of disputes lose
  their cases and acknowledgements on load.
- **Validation:** cards are checked against the saved baseline and the live hand. Inactive games take no cancellation, admin
  participants included; committed retries are idempotent. Spectators are read-only, including game chat; admin chat
  moderation remains.
- **Log buttons** (human): playing a cancelling card scrolls to the log and starts a cancel mode in which only lines the
  card can act on get a Cancel button, after a confirmation; the mode ends after one use, on Stop or when the card is gone.
  King's holder sees Protect on the latest cancellation of their city action. There is no cancellation panel.
- **Storage:** events store revision references, never snapshots. Legacy targets are adopted only with an exact preceding
  revision, and missing history fails atomically. Fingerprints and selected inputs stay private; projections list only the
  viewer's own cancellation cards with the public lines each can act on.

Source: `packages/engine/src/cancellation.ts`, `twain.ts`, `assisted-core.ts`, `tech-cancellation.test.ts`.

## Arena and card handling

- Arena turn indicators are advisory; participation and edits have their own permissions. Do not enforce them.
- **Arena placement** (#409): a unit from the hand goes only on the player's own row (a barbarian unit on the barbarians' row); a drop on the other row is ignored and the row does not light up.
- **End battle reveals the battlehands** (#415, human): End battle asks first, then writes one public line per player combatant naming the whole battlehand, the killed units too (they are still in the hand until their cards are discarded), before the "ends the battle" line. The units named then leave the battlehand and turn face up in the hand, as with Reveal battlehand (the human, 2026-12-20), so there is nothing left to reveal and a new battle needs a new battlehand. Undo of End battle gives the battlehand back, face down as before, replacing one drawn since. Either combatant may end the battle; a third player may not. The reveal lines stay if End battle is undone.
- Kills are reversible flags during the battle. End battle discards the cards of the players' killed units, unless saved,
  each with a public discard line (human, #373). All barbarian units of the battle, killed or not, go to the discard pile
  too, named in the log (human 2027-01-01); Undo end battle takes them back, replacing ones drawn since. Loot
  and the loser's figures follow the end of the battle (see "Loot").
- Undo end battle returns those cards to their former places, locked, and supersedes their discard lines; a card that came
  back after End battle (the Chinese, Nightingale) supersedes its line too, so a vote undo cannot return it twice. Only the
  player who ended the battle may undo it, until another battle begins. Meanwhile everyone sees the final arena read-only,
  with card and battle ids scrubbed because the cards are back in hidden hands.
- **Placement log** (human): placing a unit is not logged until its player ends their battle turn or the battle ends, so a
  unit taken back first is never revealed. Units saved before this rule count as announced.
- **A read-only Tech tree panel** (the human, 2026-12-30): a player with Your actions reads every pyramid there without
  going to the Research tab, and the Tech tree shortcut opens it. Researching and changing the pyramid stay in Research.
- **Barbarians with every unit played take no more battle turns** (the human, 2026-12-30): ending a turn leaves it with the
  side that still plays. The computer otherwise waited, with cards in hand, for the person to pass the barbarians' turn. A
  player without units still gets turns, as they may use abilities (FAQ).
- Taking a unit off its front undoes that arrival: the fallen unit it replaced returns, and the unit and the opponent still
  facing it regain health and kill flag. A unit edited, moved or displaced since keeps its state. This is one arrival, not a
  battle-wide undo stack.
- Gifting is restricted to tradable cards; Great Persons and civilizations are not giftable. Owners may discard a Great
  Person from hand or revealed cards, with log wording matching what was already visible.
- Standalone barbarian drawing is supported; initiation reuses the prepared hand or draws automatically.
- Discard barbarians can be taken back ("Undo discard", `undoDiscardBarbarians`, human 2026-12-11): the player who discarded gets the same units back from the discard pile while they hold no new barbarians, no draw of theirs has happened since, the turn and the battle are those of the Discard, and no unit left the pile (a reshuffle). One server-only record per player (`barbarianDiscards`); another player's draw or discard leaves it alone. The view carries only `canUndoBarbarianDiscard`. It is a log line, not a vote.

**Undoing a civilization reveal.** The vote takes back what the reveal handed out, recorded server-side (opponents get the
public line only):

- Starting units and Egypt's wonder go back into the reshuffled deck, other civ cards to the hand. Starting tile, leader
  marker, starting tech (by the civ's own tech id, so a re-chosen copy stays), government and their coin counters are
  removed. Cards the player drew or chose stay.
- The start-of-game wonder deal is taken back whichever reveal triggered it and dealt again by the next reveal that
  completes the table.
- Board pieces are removed as system entries and board Undo is floored, so it cannot restore pieces whose cards are in the
  deck.
- An older reveal without that record is rebuilt from the log and board; refused for Egypt and once wonders are dealt, since
  those cannot be tied to the reveal. A vote that has run cannot be voted again.

**Battle Great Persons** (#301; human). A battle card is ready for a combatant of the active battle in any phase; outside a
battle it is out of phase, except Gustavus Adolphus. The barbarians' controller is no combatant. Undoing a card play takes
its bonus or mark back from the current battle or the one End battle set aside; once that battle is gone only the card
returns.

- **Leonidas:** defender only, with fewer units in the battle than the opponent (drawn, or put in the arena if more); ready
  as soon as the battlehands are drawn (human: 5 against 3). Playing reveals him; kept; +8 combat until battle end, once per
  battle.
- **Joan of Arc:** defender only, discarded; adds the player's unspent culture without spending it. "At the start of a
  battle" is not enforced, as the arena has no start.
- **Florence Nightingale:** discarded; every killed unit of the player is saved: it still counts as killed for the result,
  but End battle does not discard its card. Also playable "after a battle" (human), on the battle End battle just set aside
  and until the next one starts: the discarded cards return to the hand while still on the pile. A play made during the
  battle cannot be undone after End battle while the saved cards are in the hand.
- **Sun Tzu:** an arena button, not a card play: spends 3 trade, turns the card faceup, flips the battle turn, once per
  battle and only on the player's own battle turn.
- **Georgy Zhukov:** either combatant, once per battle; one wound is owed per own unit killed in that battle, also before
  he is played (human 2026-12-26: he may be revealed after the unit died), dealt to an enemy unit the player picks (human:
  manual activation). The play cannot be undone once a wound was dealt.
- **Gustavus Adolphus** (human: he acts before the battle, with no link to Zhukov): discards units drawn for the battle and
  not in the arena, and draws as many from the unit decks the player chooses. The public line names each discard in full and
  each new unit by type and item number only (human); the player's own log names them in full. Undo works while the new
  cards are free in the hand and the discards on the pile.

**Arena unit values.** The card label shows the unit's tier, never damage or hand edits; ATK/HP show current values.

- Placing or moving a unit onto a front facing a living unit resolves one round: Artillery trumps Infantry, Infantry trumps
  Mounted, Mounted trumps Artillery, Aircraft trump nothing. A trumper strikes first and, if lethal, takes no damage;
  otherwise both lose the other's attack from current HP. Later rounds and corrections stay manual. Rotating re-seeds the
  unit to its new tier.
- Taking an arrival back returns the HP its round took, also after a manual kill toggle (human).
- Metalworking's +3 fights the round again with the new attack while both units still have what the round left them; its
  undo restores the unboosted round where it still can, otherwise only the attack (human).
- Mathematics and Ballistics wounds kill a unit at 0 HP without a manual kill.

Source: `packages/engine/src/actions/arena.ts`, `actions/player.ts`, `actions/undo.ts`, arena tests and
`undo-civ-reveal.test.ts`.

### Loot (human 2026-12-15)

The winner takes the loot (Fame and Fortune p. 7, Wisdom and Warfare p. 6, FAQ 2.0, issues #420 and #368). The old loser-side
button, route and `loot()` that sent a random item are gone. Source: `engine/src/loot.ts`, `loot-board.ts`, `actions/arena.ts`,
`web/src/views/GameView.tsx` (`LootPanel`).

- **A claim, received at once.** A won battle between two players, or a scout kill, gives the winner a `LootClaim`; the winner
  takes it as effects, one at a time, or gives up the rest ("Done"). Nothing to take from the loser means no claim and no line.
  Barbarians neither give nor get loot.
- **Amount.** 1 loot. 2 when the attacker beats the defender of a city that is not the capital. A defender who wins at the
  capital gets 1. The Mongols get 1 more when they attack and gain loot (#368); a battle with no square known gives 1. A claim
  is made when something can be taken with the total (base and Mongol bonus): a Mongol attacker with 2 can take a revealed tech
  or a culture card from a loser who has nothing else, a winner with 1 gets no claim then.
- **Effects.** 1 loot: up to 3 trade from the loser's dial, up to 3 culture, one resource token (a hut or village from the
  loser's hand, picked at random: the winner never sees which), or an open resource piece (wheat, incense ... lying in the
  loser's player area, which the winner picks; it moves to the winner's area, and the undo moves it back while it lies in either
  player's area; human 2026-12-15), or the loser discards one coin token of the winner's choice
  (never an investment). 2 loot: a tech the loser has revealed and the winner has not (free: a button "Learn a free tech" gives a tech
  grant with phase `ANY` limited to those techs, and the usual free tech dialog opens, with the room on the tech pyramid judged
  there, as for Knowledge Shared (human 2026-12-15); it can be learned at once in any phase), a culture card of a level named (random, the winner sees only the back), or a coin
  token moved onto the winner's sheet. With 2 loot, two 1-loot effects (the same twice is allowed) or one 2-loot effect (human).
  The lootable coin counters are one constant, `LOOTABLE_COIN_SOURCES` (assumption: the counters that hold earned tokens, never
  the investments or the ones read from the board); to be confirmed.
- **Scouts alone** (#420): an army that ends its move on a square with only another player's scouts ends the move there, the
  scouts are killed at once (one board entry each, no battle) and the army's player gets 1 loot per owner. A square with an army
  keeps the battle, and the loser's scouts die with the armies. The Undo of the move puts the scouts back and takes the claim away.
  The kill needs no battle, so a battle that is on (between anyone) does not stop it, on the move or on a Redo.
- **Capital.** An attacker who beats a defended capital wins by a military victory: a public line and a banner, no loot, and the
  game ends (see "Victories").
- **Winner's armies** (base rules p. 25). On a known battle square or confirmed village, remove one army per two
  unsaved casualties of the winner, including replaced units. Always leave the last army. Nightingale spares saved
  units even when played just after the battle (table ruling). Only cards recovered from the discard pile count then,
  each one even while the cap keeps the armies off. Undoing a save counts its casualties again.
  Undo End battle before undoing a save that spared or restored an army. The Chinese save follows army losses (FAQ p. 2).
- **The loser's figures** in the square are killed when the battle ends, and a defended city that is not the capital is razed:
  its marker goes back to its owner's sheet, its buildings to the market, its wonders and Great Persons out of the game. Both
  are automatic (human) and need no prompt.
- **Taking back.** A taking of trade, culture, a coin or a tech can be undone, last first, until the winner has used what was
  taken (spent the trade, played the card, learned the tech) or the loser has gained trade up to the ceiling again: then it is
  refused and nothing changes. A taking of a hidden item (a hut, village or culture card) is FINAL: the winner has seen it, so
  taking it back would allow a peek and a re-roll; it is refused, and as the undo is last first, so is every taking before it.
  The panel asks before such a taking. Undoing the end of the battle (or the board Undo of the scout move) is refused while any
  taking stands, also after the claim was used up or closed and after another claim was made: a finished claim lives until its
  battle or move can no longer be undone (`lootClaimStillUndoable`). For a battle that is the ended battle, or the one a battle
  still on has replaced (`endedBattlesInPlay`: `startedBattles[].endedBefore`, the Roaming Horde record), which the Undo of the
  new battle's move or card restores; for a scout kill it is a move the board Undo can still take back (not `phaseEnded`, above
  the undo floor). The undo of the end removes the claim, the figures' removal and the razing with it. The figures and the razed
  city's pieces that the end took off the board are not given back one by one by the board Undo (`BOARD_UNDO_BATTLE_END`), only
  by undoing the end of the battle; nor are the entries that undo made to put them back. The mark is on the history entry
  (`BoardHistoryEntry.battleEnd`), so it holds also after a battle started by hand has discarded the ended one's record.
  Armies of the attacker on two of the defender's city centres make the square unknown: no city is defended (no city bonus,
  no military victory, the loot of a battle with no known square) and nothing is done to the board.
- **Where the winner takes it** (human 2026-12-15): in "Your actions", above the tabs (not in "Your hand"), and an open claim
  counts as a choice waiting in its title. A trade or culture amount starts at the most that may be taken, as nearly always all
  of it is taken, and follows that maximum until the winner types another number. Loot that is used up or given up
  stays in the panel with Undo last until the winner's Movement is over, and leaves it from Research on (human
  2026-12-26). Loot taken after the winner had already finished Movement, as a defender's can be, keeps its Undo until
  the next turn. The claim itself stays in the winner's view until the turn it was last taken in is over. Those takings are
  then final, so
  the end of the battle or the scout move that gave them can no longer be undone, and the refusal says so. A taking saved
  before its turn was recorded counts as made in the turn the game is loaded in (2026-12-31). A page without "Your actions" reads only the
  public line.
- **Privacy.** The public view of a claim names who has how much from whom and how much is left (`lootClaims`); the options and
  what was taken are the winner's (`you.lootClaims`) and the loser's items are named only in the winner's and the loser's
  private lines. A hut, village or culture card is never named in a public line.
- Roaming Horde battles give no loot (see "Civilization abilities", Roaming Horde).

## Assisted play

Cards, culture advances, Great Person markers and city and phase actions use one contract, `performAssistedAction`. Every
manual path stays (dragging pieces, editing counters, Draw buttons, the culture marker); assisted actions sit beside them
and keep the game's undo rules (human). The engine computes each action's phase, status and reason; the browser decides no
rule.

- **Once per turn** (human): each card is used once per turn. A second use asks and is then allowed, because cards can grant
  another use. Social policies, wonders, government changes and investments are strictly once.
- **Resources** (human): an automatic payment uses an unspent hut or village item of that name first, else a resource piece
  centred in the player's own area, which goes back to stock. A piece outside every area is never taken.
  - A culture card counts as a resource (human): with no token, a hand card whose rule lists the resource (A Gift from Afar,
    A Generous Gift, A Princely Gift) is played as it and discarded, and the action warns which card it will play. The card
    allowing the fewest resources goes first, keeping A Princely Gift, the only Uranium card, for last. A pending reward
    candidate never pays. A Gift from Afar needs a recipient, see below. The Indians pay Incense, Iron, Silk or Wheat with
    any of these cards (see their ability).
  - Explicit payments (human): one shared selector offers only the viewer's own usable tokens, pieces and cards, and each
    physical payment counts once. Server and engine validate the complete payment and use exactly those choices; callers
    without explicit payments keep the automatic token-first order. Choices are private to the viewer.
  - Spending a hut or village item also removes one matching hut or village icon centred in the player's own area (human;
    the item's kind decides, not the resource name). A missing icon neither blocks the spend nor takes another icon; undo
    restores it, and records without an icon stay compatible. Every hand payment is named publicly with its origin and item
    number; unrelated held items stay private.
- **Friendly Workers** (human, #421): the village item gives one city +4 production for the turn. It is a button in City
  Management with a city picker, and Build also offers it as a way to pay like a We Love card (`HammerCard`, embedded as its
  own `friendlyWorkers` record before the build, undone with it). Either way the village goes to the discard pile together
  with one `resources/village` icon in the player's own area, and an undo returns both. The bonus is derived from the record
  like the tech boosts. No token or culture card can stand in for it.
- **Undo** is the existing vote, extended to assisted lines. A reversal writes a System line and is refused, vote left open,
  when a marker or token moved or a card left the hand. Board Undo refuses every board change an assisted action made.
  Several vote undos that write their own board moves floor board Undo there (a free advance another action holds, a relic
  or Great Person marker taken back, removed or flipped pieces, movement cards, Agriculture, the nuke), so it cannot replay
  the forward moves, and so does a plain Advance (#369: Board Undo stops there, as for Philosophy, so an earlier manual board
  change can no longer be board-undone, but the marker never moves forward again with the price refunded); there is no
  general guard (see Not built). A player with an undo
  vote waiting gets a notice linking to it on every page load.
- **Culture advance:** 21 spaces in three levels of seven; Great Person spaces 3, 7, 12 and 18.
  - Cost by destination level: 3 culture; 5 culture and 3 trade; 7 culture and 6 trade. Endowment for the Arts takes 1
    culture off at 2 investments and 2 at 4; Ecology takes 1 trade off per 3 coins (printed card, not the human); never
    below 0.
  - Event spaces draw 1 (+1 Mysticism); Great Person spaces draw 1 (+1 Organized Religion, +1 Greeks). The player keeps one
    through a stored private choice, which a refresh resumes and never redraws. The advance may repeat in a turn, but not
    while a choice is pending.
  - Space 21 draws a level III card and logs Culture Victory; it does not end the game or set a winner (human). Space
    Flight's first reveal likewise only logs a Tech victory (human): a Military victory can still be won, also by another
    player in the same turn, so players name the winner when they end the game. Against the computer, see "Victories".
  - The phase is City Management, an assumption the human has not confirmed.
  - Undo moves the marker back, refunds and returns all drawn cards with a reshuffle; refused if a kept card left the hand.
- **Card choice publicity (#304):** the public line names the cards not kept, which are already on the public discard pile;
  the kept card stays secret.
- **Culture hand limit (#248):** a hand over its size takes no culture card by an event advance or a gift, and a culture
  Draw asks first. A hand exactly at its size may take one more. The count includes hidden culture cards but the size counts
  only revealed effects, so an unrevealed Pottery or Valmiki can block early. Great Person spaces and trade offers are not
  checked.
- **Culture deck level warning:** drawing a culture deck of another level than the leader marker's asks first, client-side
  only, since Draw is a manual path. Moving the leader marker by hand charges and awards nothing.
- **Great Person supply:** a card is valid only while its marker type has supply (3 per type); assisted and manual draws
  discard an invalid card faceup with a public line and draw again. The kept card stays hidden.
- **Turn focus and warning:** the header names the player furthest behind; ties go to the turn holder. A phase-tab action, a
  board figure move, an explore or a Build asks "It is not your turn…" when that player is someone else (Your actions
  also says so while the viewer has a phase open); navigation, Cancel, hints
  and End turn never ask, and neither does a Defection card while it is ready (`anyPlayersMovement`), since it is legal
  out of turn. The engine allows all of it. The engine's turn holder is unchanged and still drives the lobby
  and the out-of-turn Draw question.
- **Page layout** (human): board, Your actions, Your cards, then the rest, with the piece palette below the board
  (unconfirmed). The Chat and History shortcuts are removed on purpose.
- **Your actions** is shown to every player in a running game, never to a spectator. City Management holds "Your cities"
  (human: the old Cities panel was hard to find); the opponents' cities panel was removed (human), though the projection
  still carries their cities.
- **A city card says what it has used** (human, 2026-12-26): next to the name, "Action used" with the actions of this
  turn, or in green "used · extra action left" while the engine still offers an extra action. Nothing before it acts.
- **End turn** in Your actions ends the viewer's earliest open phase; ending Research for everyone starts the next turn.
- **Panel focus** (human): tabs show only ready and used actions; reasons live in the button title and a `?` dialog, never
  as paragraphs. A blocked Advance culture stays visible and disabled with its reason (human: players could not find it with
  a full hand).
- **Tech in the Research tab** (human): the pyramid and picker render in the Research tab, not in a collapsible panel. A
  spectator gets a plain Techs panel, since public pyramids are information.
- **Spectators** get read-only Board, Battle and Social policy controls, as replay and locked games do; server authorization
  is unchanged.
- **Card pictures (#367):** action rows show a small card picture, read only from public techs and the viewer's own hand, so
  nothing hidden is read; it is decorative when the row names the card.

Source: `engine/src/assisted.ts`, `assisted-core.ts`, `assisted-resources.ts`, `culture-track.ts`, `culture-hand.ts`,
`server/src/routes/play.ts`, `web/src/views/AssistedActions.tsx`, `PhaseTabs.tsx`, `turnFocus.ts` and the `assisted*` tests.

### Phase tabs and Start of Turn

Tabs: Start of Turn, Trade, City Management, Movement, Research; the viewer's open phase is selected first. Rules from base
rulebook p. 12–14 and 26–27, W&W p. 9–10, F&F p. 8–13, FAQ 2.0 and the card sheets.

- **Playing a card is a log line** (human): a culture event or Great Person card with a timing is listed in that phase ("Any
  Time" in every tab). Play discards the card, or turns a kept Great Person faceup in place, and logs who played it and whom
  it names. The effect is not applied, because other players can cancel it, except for the automated cards: Khalid ibn
  al-Walid (takes the start player marker), Marco Polo (trade up to the ceiling), St. Francis (3 culture per unbuilt army),
  Orville Wright (an aircraft card) and those under Great Person automation. A Great Person whose figures are all blockaded
  cannot be played.
- **Culture events that are applied** (#352; a cancel rewinds the card like any culture event):
  - We Love the Despot, Queen and President Day give a chosen own city 4, 6 or 8 extra hammers this turn (`hammerCityId`,
    derived from the card record into the city's boost like the tech boosts, so an undo removes them). Supply Drop in Start of
    Turn gains 7 trade up to the ceiling; in City Management it stays the extra city action.
  - The Citizens are Revolting! and II! (human, 2026-11-25) replace the named player's government with Anarchy at once: the old
    card's abilities and the social policies stop, what the player already did this turn stands, and the capital takes no city
    action (`earlierCityActions`; Engineering's second build skips the check). It lasts the turn: the target cannot change
    government in that Start of Turn (`anarchyFromCardThisTurn`), and in their next one any known government is direct. Undo
    restores the government and the coin counters (the Organized Religion coin only when that policy is unchanged).
  - **Coin discards** (`culture-coins.ts`): Counterfeiters (one player), Depression (1 to 2) and Bank Scandal (every other
    player) take one coin from each target holding a coin token, from the counter the card's player picks (`coinPicks`;
    automatic when one counter holds tokens), as Mysticism does. Only `INVESTABLE_COIN_SOURCES` count: printed coins, Great
    People, Panama Canal and investment markers are never touched. A target with no coin token is skipped; a card with no such
    target is not offered. The coins are stored on the record (`coinDiscard`), so undo and cancel give each back. The United
    Nations consent is asked of all named players, also one that holds no token.
  - **Coin marker and Sheet** (`coin-marker.ts`): a `coin1` marker put in a player's area adds 1 to that Sheet counter, taking
    it out or moving it away takes 1 off (never below 0), moving it to another player's area moves the coin, and moving it
    inside an area changes nothing. The change is stored on the history entry (`BoardHistoryEntry.sheet`), so board Undo and
    Redo give back or retake exactly that. A coin card that removes a coin from the Sheet also removes the topmost marker in the
    target's area (a board entry the board Undo cannot take alone); undo puts the same piece back at its old place. Markers
    already in an area in saved games are not migrated.
  - **Disasters** (`culture-disasters.ts`): Drought (desert token), Deforestation (grassland, forest squares only) and Flooding
    (water) put one token on a non-mountain map square the player picks and confirms in a popup (`disasterSquare`; legal squares
    are `PlayableCard.squares`, rechecked on submit; unofficial rulings 258-271). Drought and Deforestation are refused only by
    a building, wonder or relic token still on the map. Flooding is refused by a figure, hut, village, relic token, Great Person
    marker or any disaster token (ruling 271*, not 271**); buildings, wonders, cities and City-states do not block it. Resource
    tokens never block. The token goes below the lowest piece on the square in `board.pieces` (the `place` change carries an
    `index`) so it survives that piece being killed (ruling 259), and above older disaster tokens. Undo removes exactly it.
    Ruling 240 (outskirts protection) is not checked.
  - **Migrants, Colonists and Immigrants, City Management half** (#352, `culture-policy-switch.ts`, human 2026-12-11): a card is
    played in one phase only, so in City Management it switches up to 1, 2 or 3 of the player's social policies and in Movement
    it is the figure move. Play opens a dialog: tick the policies and choose each replacement (W&W p. 10: the reverse side, or a
    card the player does not hold). The switch is one atomic action (ruling 290: no chaining inside the card), and "a card not
    in use" is judged before the switch, so a policy cannot be swapped onto a card another switched policy is leaving, and two
    replacements cannot share a card. It is public: the new policies come in revealed (Organized Religion starts at 1 coin, 0
    under Anarchy; Natural Religion's +1 travel speed follows the policy) and one public line names old and new. The card is not
    playable with no policy to switch, and not while the player holds more policies than cities (#378: choosing is blocked
    until one is returned by hand, even for a count-neutral switch). Undo vote and cancel put the same items back at their
    places with the coin and movement; the undo is refused when a new policy was switched away since, an old one (or its other
    side) was adopted again, or the coin or movement no longer holds what the switch left.
  - **A Gift from Afar as a resource** (#352, `culture-gift.ts`, human 2026-12-11): the payer must choose another player of the
    game (`giftTo` on the payment choice; the payment options list `giftRecipients`). The engine puts a `markers/coin1` in that
    player's area, so the Coins panel rises by 1 through the usual coin-marker rule, and one public line names the card, the
    resource and the recipient. Automatic payments never pick the card: an action that only a Gift can pay is ready with a
    warning, and the payment choice must name the recipient. Played from the card list the target is the recipient. Undo vote
    takes exactly that coin off, refused when it has left the recipient's area; a board Undo cannot take it alone.
    - Cancelling (ruling 249): Bread and Circuses stays limited to a culture card aimed at the canceller, so it reaches an
      action or tech event paid with a Gift only when the coin went to the canceller, never a Generous Gift, a Princely Gift
      or a Gift given to another player. Jousting Tourney, Primetime TV and Civil Service stop any card played as a resource,
      whoever got the coin. Every cancel or counter rewinds the whole action: the card stays discarded (the cost stays
      spent), the coin or coins are returned and are never given again by a later re-spend.
  - **Roaming Horde** (#352, `culture-horde.ts` on the arena of `initiateBarbarianAttack`, human 2026-12-11): played from the map
    like Defection, in the player's own Movement phase only. A village is a `resources/village` token or a printed village icon
    of a faceup tile with no building, wonder or Great Person marker on its square (a figure there is fine, unofficial rulings summary). The
    target is another player's army group (all the armies of one owner on a square; never scouts or Great Persons) or city
    centre square within 4 squares of a village, counted along rows and columns. Play is disabled with a reason when no target
    is legal, a battle is on, or the player still holds barbarian units. The card names no player: the owner of the chosen army
    or city is the record's target, so Bread and Circuses by the target and the United Nations consent work. Playing it opens a
    battle in which the card's player is the **attacker** and controls three rank II barbarians drawn into their hand
    (`Battle.barbarianRank: 2`: placed one level up, +1 attack and health, a rotate press goes on to level III); the target
    places first, except against a walled city, where the card's player does (ruling 292); a city target gets its defence bonus
    (`Battle.defendedCityId`). No loot. Code of Laws goes to the target who wins or ties (the defender wins ties), never to the
    barbarians (existing end-battle code). A horde battle neither uses up nor offers a village conquest (a pending Roman or
    Chinese conquest of the target stays). Killing the army or razing the city stays by hand; the barbarians are discarded by End
    battle. One public line names owner and square; the reshuffle or substitution lines of the barbarian draw
    stay public. Undo vote: only while the battle is exactly as the card opened it (nothing placed or edited) and the three
    barbarian cards are still in the hand; they return to their decks with new item numbers and the decks are shuffled twice, and
    an ended battle that the card had closed is restored. A cancel card rewinds from the saved revision and renumbers them too.
    The arena helpers `barbarianSideOf`/`controlsBarbarians` replaced the "barbarians are the defender" assumptions.
  - **Barbarian Encampment** (#352, `culture-encampment.ts`, human 2026-12-11): Start of Turn. Play highlights the legal squares
    on the map (the disaster picker and its `disasterSquare` payload) and puts a `resources/village` piece on top of the chosen
    one. Legal: a map square with known terrain that is not water (ruling 245), empty by `empty-square.ts` (a disaster or
    resource token does not block; an earlier village, a relic or any city, building, figure or Great Person does) and outside
    the centre and outskirts of every city, own or another player's (a metropolis counts both squares). **Mountains are
    allowed**: the card text excludes none, so a village may stand where no figure can enter (it still counts as a village for
    Roaming Horde). Undo vote and cancel take exactly that piece off; the undo is refused when the token was collected (undo the
    collection on the board first), has left its square or is gone. The board Undo cannot take the placement back alone.
  - **Defection, Mass Defection and Wholesale Defection** (#352, #362; `culture-defection.ts`, human 2026-12-08, replacing the
    log-line picker): Play highlights on the map every square that holds a figure of another player in reach, the player clicks
    one, and a popup says what dies and asks to confirm (a stack lists its figures to tick). The board is read as it stands, so
    a figure that stood still counts, and a move is not needed. Reach follows the card texts: within 4 (Defection) or 6 (Mass
    Defection) squares of one of the player's own figures or cities, counted along rows and columns as if the figure could walk
    there: water, huts, buildings and other figures do not matter (`card-reach.ts`, shared with the cards that need "within N
    squares", Sabotage and Catastrophe). Wholesale Defection has no limit. Own figures never count.
  - **When** (game owner, 2026-12-23): all three are played in **every** player's Movement phase, not only the owner's own,
    whatever phase the owner is in (also after finishing the turn). Players work through their phases on their own, so this
    means some active player's open phase is Movement, or (game owner, 2026-12-26) another player has ended their movement
    this turn, so a player who moves and ends the turn at once (the computer) cannot shut the card out. Otherwise the card
    is `wrong-phase`. Ready cards are listed
    under every phase tab (`anyPlayersMovement`), and the public line says "(movement)". Every other rule of the cards is
    unchanged, and other Movement cards (Sabotage, Roaming Horde and the rest) stay in the owner's own Movement.
  - **After the fact** (human, 2026-12-24; `pull-back.ts`): a square another player's figure walked through this turn may be
    picked. The game rewinds to the saved state before that walk, the figure walks as far as the square and is struck
    there, and **everything done since is undone**. It need not be a square it could have stopped on. Reach is measured
    from where the player's figures stood then, those killed or disbanded since included. A figure still on its square is
    struck as the board stands, unless its arrival started a battle (a village fight too), killed scouts or took a hut,
    village or relic (`eventful` on the move's board entry): then that walk is taken back too, so the next bullet covers
    only battles started some other way. Going back only adds to what the card can do: a figure still standing on the
    square is struck as the board stands when the card was not in hand before the walk, the player was out of reach then
    or the saved state is missing or does not match (a saved state that fails to load refuses the play, with nothing
    changed). A passed square needs both, and is not listed for a figure that has come back and stands on it: that one is
    struck as the board stands. Cancelling a play that went back rewinds to before it,
    also after others have played on; an undo vote puts the figure back on the struck square. Figures that walked with a
    struck one are back where they started, with their movement (the rules summary, 253, would leave them one square
    short). Tests: `engine/test/defection-pull-back.test.ts`, `server/test/communism-pull-back-api.test.ts`,
    `web/src/views/PlayableCards.test.tsx`.
  - **A figure in a battle can be struck** (game owner, 2026-12-23): another player may have started a battle before a third
    player had time to respond, so the strike is still allowed. The battle itself goes on unchanged (limitations.md).
  - Defection kills one figure (an army or a scout, chosen by the player when a stack is struck). Mass and Wholesale Defection
    kill a Great Person or up to two figures in the square, as the card text says (Wholesale Defection does not take a whole
    group). They must be of one player, because the card names one target; that player's United Nations consent applies. The figures
    leave the board at once, each a board entry of its own; the pieces and their places in the stack are kept on the record
    (`effect.defection.removed`). An undo vote puts them back; a cancel card rewinds the game, so they come back, and a
    counter of that cancel brings the card back with them gone again. The board Undo cannot take them back alone. What a
    figure did before it was struck is rewound only as under **After the fact** above. With no figure in reach the card is not playable, and there is no "Play by hand" (human 2026-12-09: Play on the map is enough).
  - **Sabotage, Catastrophe and Disaster** (#352; `culture-sabotage.ts`, human 2026-12-09, the same reach as Defection): Play
    highlights on the map every square that holds a building of another player in reach, the player clicks one, and a popup
    confirms (a square with several buildings lists them to tick). Sabotage reaches 4 and Catastrophe 6 squares from the
    player's own figures or cities (`card-reach.ts`) and destroys one building. Disaster has no limit and destroys up to two
    buildings, in different squares and of different players if the player likes (the popup adds a second pick). With no building
    in reach the card is not playable (`unavailable`, with the reach in the reason; human 2026-12-09: Play must not open a form
    that asks whom to hit), and there is no "Play by hand" button (human 2026-12-09: Play on the map is enough). The Defection cards follow the same rule. The server refuses a play of a Sabotage, Catastrophe, Disaster or Defection card with no building or figure chosen (it would only log the card), and the web keeps Play disabled where there is no map to click on. Only buildings
    count, not wonders, and never one of the player's own (Disaster's text says "belonging to any other player"; Sabotage and
    Catastrophe do not say, so this follows Defection, where own figures never count). A building's owner is the owner of the city whose outskirts it stands in, else who placed it; a building with
    no owner (nobody's outskirts, nobody placed it, or its owner has withdrawn) cannot be picked from the map and does not count as in reach, so it cannot be hit with these cards. The owners are the card's targets, and their United Nations
    consent applies. The building leaves the board at once, a board entry of its own, so it is back in the market (the supply is
    counted from the board); the pieces and their places in the stack are kept on the record (`effect.sabotage.removed`,
    shared with Defection in `card-removal.ts`). An undo vote, a cancel card and a counter of that cancel work as for Defection,
    and the board Undo cannot take the destruction back alone. An undo vote of Sabotage or Defection is refused when another
    building that was not on the square when the card was played now stands there (square-mates that were there all along, kept as
    `sharedWith`, do not block) or another build or placement has used the freed place in the supply (`putBackBlock`). What the building did before it was destroyed (a build, a
    production) is not rewound.
  - **Duty and Honor, Nationalism and Patriotism** (#352; `culture-unit-cards.ts`, human 2026-12-09: "the ones that give you
    unit cards"): "Battle: Before drawing your battle force, build 1 / up to 2 / up to 3 unlocked units for free." The popup has
    a count (not for Duty and Honor) and a unit deck for each unit, as Gustavus Adolphus has (the same `units` payload; aircraft
    only with Flight). Each unit is a unit card drawn into the hand, like Orville Wright's. The battlehand is not touched, since
    the units are built before the battle force is drawn; the draw may pick them (if the force was drawn already, they wait in the hand for the next draw). Played only in a battle that has started, by a player
    who fights in it (human 2026-12-09; not before a battle, unlike Gustavus); "before drawing" is not enforced, as the battlehand
    stays after a battle and cannot tell a stale hand from a drawn one. The public line names type and item number only, the player's own log the card. An undo vote and a cancel
    card put the cards back in their decks (renumbered and shuffled twice); the vote is refused once a built unit has been revealed (as the
    Reveal of the battlehand does), is in the battlehand or an arena, or has left the hand. A cancel rewind renumbers every deck it puts
    cards back into, which covers the cards of every cancelled play. The web always sends units; a play without them (API only) just logs the card.
  - **Exchange of Ideas, Knowledge Shared and Think Tank** (#352; `culture-tech-exchange.ts`, human 2026-12-10: the other player
    gets a free tech like Thomas Edison's): "Start of Turn: Choose another player. Learn a level I (I or II, III or less) tech of
    your choice belonging to that player for free. That player then learns [...] one belonging to you for free." The play names the
    player; each side gets a free tech grant (`TechGrant`, level `null`, `allowedTechNames`) limited to the other's **revealed**
    techs of the allowed levels that the receiver has not revealed (a hidden tech is private, so never offered or named; Thomas Edison is
    limited the same way). A tech the receiver holds hidden is still offered, since leaving it out would tell everyone, through the
    log and the card's status, that they hold it; revealing it then spends the grant on a tech they had paid for. The lists are taken when the card is played, so a tech either side learns with its grant afterwards does not
    enter the other list. A grant is spent by revealing a tech that fits in a Start of Turn of the same turn, so one who has
    ended it reopens it. The two techs are learned together (human 2026-12-11), so the card is playable, and accepted, only when both sides have
    something to give: with nothing to learn on one side, nothing is learned on the other either, and the refusal names the side. A partner already past their Start of Turn when the card is played reopens it to use their grant (tested 2026-12-31; the log line says so). An undo vote takes both grants away (the other player's is found by its id, so it is still found when a replacement took over the seat of a player who withdrew) and is refused while the other player has learned a tech with theirs; a cancel card
    rewinds both with the baseline. The grant shows on the other player's own Start of Turn tab and in the public line.
    Every free tech waiting in the Start of Turn tab has a **Choose a tech** button (`FreeTechPicker.tsx`, human 2026-12-10): a
    popup shows the techs that fit as cards, as the Research tab does, with a `?` per card for what the tech does; the player picks
    one and **Learn** chooses it and reveals it (a tech already held hidden is only revealed), and the reveal uses up the free tech.
    This is for every free tech (Rationalism, Thomas Edison, the exchange cards), not only the exchange cards; the tech tree still works.
    The button is disabled, with the reason, for a free tech that cannot be used up now (`usableNow` in the Start of Turn view: the player's open
    phase is not the phase it is learned in, e.g. the exchange partner who has left Start of Turn, or Education before City Management),
    since the tech would be taken for nothing.
    A free tech that arrives and can be used now opens that popup by itself, wherever the page is (human 2026-12-10), instead of taking the
    page to the tech tree as before; **Go to the tech tree** is still there.
    The exchange cards judge a tech's level by the level printed on its card (`printedTechLevel`, from the game data), not by the item in the
    tree: a civ's starting tech is listed there as level 1 whatever it is, so the Russians' Communism (level III) is offered by Think Tank only,
    not by Exchange of Ideas or Knowledge Shared (human 2026-12-10).
    The Start of Turn tab lists a free tech only while some tech of its list can still be learned (human 2026-12-11): the list is taken
    when the card is played, and a tech the receiver has revealed since (outside the Start of Turn, say) leaves it, a grant with none left
    is not shown. A tech held hidden stays, so the list never tells anyone what the receiver holds.
    **Room on the tech pyramid** (`tech-pyramid.ts`; rulebook p. 21, "The Tech Pyramid", human 2026-12-10): a level I tech always has room;
    a level N tech goes above two level N-1 techs already in the pyramid, so it has room only while level N-1 has two more techs than level
    N has (3 level I hold 2 level II, which hold 1 level III), and the rows hold 5, 4, 3, 2 and 1. A civ's starting tech sits in the bottom
    row. The exchange cards leave out a tech the receiver has no room for, as they leave out one that is too high; for that list only the
    receiver's revealed techs and blank occupants count, so a hidden tech never changes what is offered (a face-down card is in the pyramid
    too, so the list can be stricter than the rule). The free tech popup offers only techs with room (human 2026-12-30; rulebook F&F p. 9 for
    Atlantis: "must have a legal space in their tech pyramid"), and a tech already held hidden. Elsewhere placement stays
    bookkeeping: researching a tech in the Research tab asks "Add it anyway?" when there is no room and goes on after a yes
    (as the Draw button does out of turn); the player's own view counts all their techs, hidden ones too. So the question can come for a tech an exchange card
    offered (the player has a hidden tech in that row that the public list did not count), and for a tech Tesla will place one row lower
    (the question is about the tech's own row); both are overridable and left as they are.
  Tests: `culture-hammers-trade`, `culture-anarchy`, `culture-coins`, `coin-marker`, `culture-disasters`, `culture-defection`,
  `culture-sabotage`, `culture-unit-cards`, `tech-exchange`, `tech-pyramid`.
- **Social policies** (none under Anarchy): Expansionism 1 trade per city plus 1 per city-state with the player's figure on
  it (human); Pacifism 1 culture, 2 with a scout on the map; Patronage spends 1 culture, draws an event of the marker's
  level and keeps one, and needs one advance first (human: the start space has no level); Rationalism spends 6 or 11 trade
  for a level I or II tech grant. Learning is not researching: no coins keep trade.
- **Military Tradition** (#311): once an army was built this turn with Build or with the Hanging Gardens' free figure, one
  free unit card per turn; an army placed by hand does not count, and the army's undo is refused while the free unit stands
  on it. The offer is a prompt above the phase tabs (human 2026-12-23): in Start of Turn for the Hanging Gardens' army, and
  in City Management.
- **Mysticism's** extra card applies to every culture draw: advance, Patronage, Cristo Redentor (human).
- **Government:** one change per Start of Turn. A government whose tech was revealed last turn or this Start of Turn is
  direct; anything else goes through Anarchy, and from Anarchy any known government is direct. The Pyramids and Dr. Martin
  Luther King avoid Anarchy. Losing the Pyramids (ruling 236): when they are made obsolete (Gunpowder, Monarchy) or
  disabled by hand, an owner whose government is not unlocked by a revealed tech goes into Anarchy at once, with a note in
  the line; with a revealed Martin Luther King they stay out of Anarchy and the line says they must take a government they
  unlocked (a hidden King is not revealed for them; that is done by hand). Only the Pyramids do this, no other wonder. The vote undo of the obsolete gives the government back while the owner is still in Anarchy; the board Undo
  cannot, so a hand-made disable that caused Anarchy is locked against it (`assisted-gunpowder.test.ts`,
  `board-api.test.ts`). A blockade does the same (`pyramids-blockade.ts`, run by the server after every
  action): Anarchy at once, and when it lifts the owner takes any government through a button (`pyramidsGovernment`, any phase,
  not the turn's change, undone by vote); if the board Undo takes back the change that made the blockade, the old government
  returns by itself (`pyramids-blockade.test.ts`). Democracy +2 trade, Fundamentalism 1 culture per army on the map, Feudalism harvests a resource
  chosen from around a city (human).
- **Invest** (F&F p. 13): one coin per turn, only coin tokens, never printed or wonder coins (human). The Arabs advance one
  space free; a Public Education threshold gives a free tech grant.
- **Founding a city:** by a scout (an army under the Republic). At most 2 cities, 3 with Irrigation; not water; all eight
  neighbours revealed; no hut, village, relic or enemy figure adjacent (the Zulu may found next to huts); no city closer
  than three squares, diagonals included. A city-state on the square is destroyed for 3 culture; one adjacent forbids
  founding. The Romans advance one space free.
- **Scouts and cities cards** (human 2026-12-23): an army has a card in Start of Turn only when it can found a city there or
  send its square; otherwise it is left out.
- **Scouts send squares** (human): a scout sends its square to one city for the turn, to the capital when not sent. That
  city counts it for production, trade, Devote and Harvest, read with no blockade (p. 26); coin icons stay manual. With no
  capital an unsent scout is offered to every city.
  - A square goes to one city only (#319): sending a square another scout sends is refused, and if two sends meet anyway the
    latest keeps it.
  - A scout or English army on an own city centre never sends its square (#319). An English army sends only when sent by
    hand, and then gathers for that city only.
- **Start of Turn abilities:** Stonehenge, Colossus, Louvre, Lorenzo de' Medici and Alan Turing add their numbers (Turing
  counts Russia's white army, human); Sydney Opera House advances free; Panama Canal adds a coin to the wonder that cannot
  be invested; Cristo Redentor draws two events of a chosen level. Statue of Liberty, the Teacher hut and Atlantis grant a
  free tech; Seven Cities of Gold put 2 markers on a chosen investment, with no coin and no free Arab advance (human). Plastics
  and Ecology only log, once per turn; Great Wall, Hanging Gardens and Taj Mahal build for free (see "Wonder effects"). Big Ben and Machu Picchu move tokens
  (see "Wonder effects"). A wonder made obsolete is disabled and loses its effects (see "Wonder effects").
- **Judgements not settled with the human:** a card over the hand size can still be played (base p. 18 says discard first);
  a passive Great Person with a timing word is listed and only turned faceup by "use"; a tech grant is spent by the first
  matching-level hidden tech revealed in Start of Turn; "a scout placed this turn gathers next turn" is told, not enforced.
- **Not built:** Great Person abilities needing a map marker, killing markers, map tile 16a, effects of played cards on
  other players, metropolis growth, and a guard for the owner's board Undo against changes a vote undo made itself.

Source: `assisted-sot.ts`, `assisted-abilities.ts`, `assisted-city.ts`, `assisted-cards.ts`, `card-timing.ts`,
`city-founding.ts`, `web/src/views/PhaseTabs.tsx`.

### Setup phase (#374)

Human, in issue #374. One-time per player, steps in any order, in a Setup tab first in "Your actions" (not a turn phase and
not part of Start of Turn).

- Only a civilization revealed before the player's turn-1 Start of Turn is done gets setup; later reveals and saves from
  before setup have no tab and no gate.
- Step status is derived from the board and hand, so manual board edits cannot desync it.
- **Capital:** one of the four central squares of the player's own starting tile, not water, nothing on it. The Chinese get
  the walled capital and the Indians the metropolis on two central squares. It can be moved until setup is over; moving it
  lifts the steps that depend on it. Setup only moves or undoes a capital it placed itself.
- **Figures:** one army and one scout on legal squares of the capital's outskirts; the Russians and Spanish place their
  white figure.
- **Social policy:** one, two for the French (see Social policy slots), chosen and revealed. A French player who finished setup with one policy
  is not reopened.
- **Great person (Americans):** a random draw of 1, or 2 with a revealed Organized Religion, keep one. It needs a policy and
  none hidden, since the draw count must not leak a hidden policy. The public line names no card. Undo is the vote, never
  solo, so a draw cannot be re-rolled.
- **Starting trade:** the trade icons in the capital's outskirts, plus The Great Lighthouse's bonus once Egypt has placed it, capped at the track; turn 1's Trade collection adds more.
- **Civ cards at the start** (human 2026-12-22, a house ruling): when a game starts, turn-based or live, every player
  without a civilization is dealt up to two civ cards and keeps one with **Choose civ**, which discards the other. The
  base rulebook deals one at random and lets players choose only if all agree; the human chose two after being told. The
  page takes the player to the cards. Games already started are not dealt anything. `deal-civs.test.ts`.
- **Government:** forced by the civilization; the Greeks start in Democracy. Existing Greek players are not migrated.
- **Egypt's wonder** is placed on an empty legal square of the capital's outskirts.
- **Gate:** Start of Turn cannot be marked done until the steps are done, and the other End turn buttons are disabled
  meanwhile; with every step done, that press finishes setup. Finish setup logs once and removes the tab. A finished setup
  is recorded, so removing the capital by hand later does not close the gate again.
- **Passing the turn on:** civilizations are chosen in turn order, so End turn on the Setup tab passes the turn without
  marking a phase. In turn 1, while a player who passed has not marked Start of Turn done, the turn holder follows the
  passes: the first player from the start player who has not marked Start of Turn done and has no civilization yet or a
  setup neither finished nor passed. Finishing a setup after passing does not end this, since the pass was made so the next
  player could choose. That holder drives the out-of-turn draw warning, the turn reminders and the "choose your
  civilization" mail; setup steps never mail the player who pressed.
- **Undo:** each step has a solo undo, refused while a later step needs it; setup pieces are sealed from board Undo; undoing
  the civ reveal is refused after setup progress.
- The viewer's setup is private; opponents and spectators see only the public setup lines.
- The Start of Turn tab shows no "Still to do" before the game starts, and asks for no social policy before the
  civilization is chosen: the starting policy is asked for by setup. The Social policy panel is disabled and says why
  in both cases, and no government change is offered in either case, also not in the board's status blocks.

Source: `engine/src/setup.ts`, `assisted-setup.ts`, `turn.ts`.

### Social policy slots (#378)

Human: keep the flow (the player is taken to the Social policy panel and chooses there), and add the French extra policy,
the pick after a new city and a limit. Rule: W&W p. 10, "Social Policies".

- **Derived, never stored:** the maximum is the player's cities on the map, plus one for the French. Until setup is finished
  at least one city counts, so the starting policy can be chosen before the capital is placed (a game saved before setup
  existed keeps that floor). A manual city, a conquest, a nuke or an undo moves the maximum with no bookkeeping.
- **Enforced on choosing only:** removing is unchanged, so a switch is remove then choose. Anarchy keeps the policies
  (rulings 389-390), and they still count.
- **Revealed when chosen** (human 2027-01-01): while a player holds a policy face down, no phase of theirs can be ended
  (End turn and No research) and setup can be neither finished nor passed on (`SOCIAL_POLICY_HIDDEN`, 409). The page says
  so before sending, and on OK reveals it and goes on. The computer chooses and reveals as one move. A game saved with a hidden policy
  meets the same question at its next End turn. Source also `actions/turn.ts`, `social-policy-reveal.test.ts`.
- **Over the cap is shown, not enforced:** after a city is lost the rulebook has the player return a policy of their choice;
  the panel says so and choosing is blocked until they do.
- The viewer's slot counts are private; opponents keep only the number of policies. The page scrolls to the panel when a new
  slot opens in this session.

Source: `engine/src/social-policy-slots.ts`, `actions/player.ts` (`chooseSocialPolicy`).

### Great Person automation

A Great Person kept after use is used once: while it is faceup and in effect the hand shows "In effect" and a second play is
refused; undoing the play brings Use back. Valmiki, Adam Smith, Susan B. Anthony, Louis Pasteur and Archimedes get a Use
button that reveals the card, and the effect lasts while faceup. Unimplemented passive cards get no button. Discarding a
Great Person from the hand asks first: it does not use the card, and a killed Great Person is discarded unused (human).

**Figures stay in front** (human 2026-12-22): a building, wonder or Great Person marker that is placed or moved where it
would cover a figure goes under that figure in the stack. "Send to back" and "Bring to front" still do what they say, and
pieces already on a saved board keep their order.

**Marker placement** (#474): every way of gaining a Great Person puts its marker in the player's area, the Draw button
included (undoing that draw takes the marker back). A page that sees a new marker appear in its player's own area
highlights the outskirts squares it may go on and moves it to the picked one; "Keep in player area" leaves it. A marker the
player put there by hand, or one returned from the map, is not offered that way. While its owner is in Start of Turn, the
Start of turn tab lists every marker in their area with a button that does the same offer. The computer puts its own back
at its Start of Turn, on an empty square only.

- **Archimedes:** after every player finished Research, 3 culture per tech researched that turn that no other player has
  revealed. Hidden research is ignored so the public total cannot reveal it.
- **William Shakespeare:** in effect as soon as he is faceup; Advance culture offers to skip every consecutive space holding
  another player's marker.
- **Louis Pasteur:** +1 stacking for rule checks; the typed stacking value is never rewritten.
- **Michelangelo:** a one-shot 5-production discount on the next wonder; undoing the build re-arms it.
- **Thomas Edison:** a free tech limited to the named player's revealed techs.
- **Mother Teresa:** stays faceup; once per turn moves a chosen coin token to the named player and makes a free culture
  advance; both undo together.
- **Marie Curie:** arms a chosen resource as the next Uranium spend; returning the token restores the arm.
- **Captain James Cook and Henry Ford** change travel speed (see Figure movement; Ford's point is written into Movement).
- **Frank Lloyd Wright** counts building pieces in the outskirts of the player's own cities; trade is capped at the track
  ceiling, as for Marco Polo, and undo clamps at zero.
- **Albert Einstein** converts a chosen amount either way; culture into trade only up to the ceiling. Undo is refused when
  the resource he gave was spent or giving back would pass the track.
- **Andrew Carnegie** banks (in the owner's view only) one free advance per 3 coins, capped by the spaces left, for that
  turn's City Management only. The Advance and Shakespeare buttons spend them one space at a time, so the usual stops apply;
  unspent advances lapse with the turn, and an undone advance returns to its own turn's bank. Refused without a leader
  marker; the card cannot be undone once an advance is spent.
- **Jim Henson** keeps wound markers: a wonder built while he is faceup and his type unblockaded adds one, and his Start of
  Turn button gives that much culture and trade.
- **Jacques Cousteau** builds 1 to 3 free Harbors in Start of Turn on empty water squares of the player's outskirts: no
  unlock, no production, no per-city limit (the card names none), no replacement. One undo removes them.
- **Jerry Garcia** devotes every city in one play as the capital's city action: the capital counts as having acted, other
  cities may still act. He needs a capital (marker or metropolis). A card play has no second-action question, so outside
  Monarchy a play on a capital that already acted is allowed with a note (human; see Extra city actions).
- **Ada Lovelace** is an extra-city-action credit (see Extra city actions); her play cannot be undone while an action using
  its credit stands. Anarchy is not enforced for the capital, so her anarchy clause needs nothing.
- **Akira Kurosawa:** 1 culture to his holder for every city another player devotes, Garcia's included. Undo takes back what
  is still there and says when it was spent.
- **A Great Person revealed late counts for the whole phase** (human, 2027-01-02; `late-reveal.ts`): they are kept secret
  until needed, so revealing or playing one also counts what happened earlier in that phase, also when the holder's own turn
  of it is over. Akira Kurosawa is paid for the cities already devoted in this City Management (each payment is written on
  its devotion, and goes back with the devotion, or with the reveal or play that showed him); Jim Henson takes a wound for
  each wonder already built in this City Management; A. P. Giannini owes the free building for a coin already invested in
  this Start of Turn, which can be built while anyone is still in that phase. Nothing is counted once everyone has left the
  phase, or for a card that is blockaded when revealed and freed later. Charles Darwin is a choice made on the devotion
  itself and is not applied afterwards. Undoing that reveal or card play takes all of it back; the reveal cannot be
  undone while the free building it gave stands. Regression: `late-reveal.test.ts`, `great-person-giannini.test.ts`.
- **Charles Darwin:** once per turn, Devote may turn the city's culture into as much trade, up to the track end. A devotion
  changed by Darwin or Kurosawa blocks undoing that card play until the devotion is undone.
- **A. P. Giannini:** faceup and unblockaded when a coin is invested, or revealed later in that Start of Turn, he gives one
  free building in Start of Turn (investing is once per turn, so at most one a turn). Choice and placement follow Build; no
  cost, and it is not a city action. Undoing the investment or the card play that revealed him is refused while the building
  stands; undoing the building restores what it replaced when that can stand again.
- **Frida Kahlo** discards the culture cards the player ticks (none allowed) and draws up to the hand size from the deck of
  the area the culture marker is in; refused on the start space. With Mysticism each place is a draw of two, keep one. The
  public line names discards in full and draws by number only, and the private log repeats both, so an opponent can later
  check nothing was swapped (human). Undo is refused when a kept card left the hand or a discard left the pile.
- **Nikola Tesla** (human, #301) is played in Research on a level II–IV tech added this Research phase and shows it one
  pyramid row lower; it still costs its own level's trade. Not stated by the human: the lower row must have a free place,
  and a tech already moved by hand is not offered. The public line does not say which tech, since it may be hidden.
- **Zheng He** (human, #301) writes a private line for each hut or village piece on the map and each hut or village item
  another player holds. Map pieces are anonymous and a draw takes the top card, so the look fixes the items: each unread
  piece gets the item seen under it, never projected, and shuffles cannot change what was seen.
  - Draw Hut and Draw Village then ask which token the draw is from, with a last choice of a random hut not from a token. A
    draw with no piece never takes an item still under a piece on the board, and takes one under a deleted piece first.
  - Undoing the card puts the items still under pieces back into the deck and reshuffles; an item a draw already took stays.

Source: `packages/engine/src/great-person-effects.ts`, `actions/player.ts`, `assisted-cards.ts`, `assisted-culture.ts`,
`assisted-resources.ts`, `build-options.ts`.

### Figure movement (#302)

Own map figures move by `travelFigure`, a walk up to the travel speed that checks path, water and ownership and writes
position and spent movement in one board entry, so board Undo restores both. Loot and the removal of the loser's figures follow the battle ("Loot" under Arena and card handling). The battle is started by the move (human 2026-12-09, `travelFigureCollecting`): an army that ends on another player's
figures is in a battle with them, attacker the mover, defender the owner, as the fight for a village starts one at once; the web
opens the Battle panel. Scouts alone on the square are killed at once without a battle ("Loot"), so only armies on the square start one: scouts alone
start none, and a scout never starts a battle by attacking (human 2026-12-09). No battle starts for a disbanding move, while
a battle is on, or when armies of two other players share the square (then the players start it by hand). A scout cannot
enter such a square. A group move starts one battle, when
its lead army is on the square. The board Undo of the move calls the battle off again while nothing has happened in it (empty arena, no unit departed, no battle card, wound, heal or pass, no assisted action logged since) and brings back the window of the battle that had just ended (`endedBattle`, kept server only in `startedBattles`, never projected), and a Redo of the move starts it again, but only while the army still meets exactly that player (the other army may have left, or another player's army may now stand there too); once the battle has begun it stays on, and so does a village fight's battle.
    A square with only enemy scouts is no contact (`Occupancy.foreignArmies`): the move still ends there, but the village, hut and relic are offered as on any square, and an own city centre may be disbanded onto (an army's arrival kills them, "Loot").

- **Speed** (human): the base is the larger of the typed Movement base and the best revealed tech speed (Horseback Riding 3,
  Sailing 4, Steam Power 5, Flight 6; they do not add up), so a higher typed base wins; typed `+` terms are bonuses on top.
  Natural Religion and Captain James Cook (doubles it for the turn) apply on top of the tech
  speed; Henry Ford's point is in the typed Movement (below). Spain's +1 is part of its base but stays above a tech speed (Spain with Sailing travels 5). The sidebar shows a
  tech speed above the typed value.
  - **Henry Ford** (human): his +1 is part of the typed Movement, not added on top, and it follows whether he is active (card
    faceup and not put out of play by a blockade, see "Great Person cards and blockade"). `reconcileHenryFordMovement` (applied by the server after every action, so it
    follows the card and the board however they change) moves the first term of Movement by 1 when he becomes active (reveal,
    Undo of a discard, a blockade ends) or stops being (discard, killed, an enemy figure now stands on every Builder or
    Inventor token), with a public line. `stats.henryFordInMovement` is `written` or `blockaded` (faceup, point out): only a
    written point is taken off a tech speed's base or subtracted, and a cancellation's snapshot rewind restores card,
    Movement and marker together. Saves from before this change carry no marker and are left as typed: a player who has
    Henry Ford revealed and never typed his point must add it by hand, and one who typed it must take it off by hand when he
    is blockaded or goes. The sidebar's Movement tooltip lists what the number contains.
  - Natural Religion's +1 is only for an army that moves alone (rulings 392 to 394, reported by the human 2027-01-02): a
    group travels without it, as does any figure that has travelled or explored in a group this turn
    (`PieceMovement.grouped`; a group moved by a culture card is not marked). A figure that explores with a group has moved,
    also when another paid the movement. The player
    panel writes it after a plus sign, "3+1", also when a tech raised the base. Regression: `group-natural-religion.test.ts`.
  - Revealed Natural Religion gives an army +1 outside Anarchy unless Movement already has a `+` term; while it is active
    any `+` term is read as its bonus, so a scout with a typed `+1` loses a point. Its first reveal, not under Anarchy,
    writes the bonus into Movement (`2` becomes `2+1`; a typed `+` is left alone).
- **Stacking** (human, #360): the limit is the larger of the typed stat and the best revealed tech (Masonry 3, Printing
  Press 4, Biology 5, Replacement Parts 6); Russia's printed +1 and an active Pasteur's +1 are added on top. The typed stat
  is a base override, not a total; existing saves are not rewritten, so players who typed Russia's bonus must remove it.
  Projections expose the effective limit from public information only. The limit is absolute (rule 50) and counts only the
  player's own figures (rule 51).
- **Pool** (human): moves draw on a pool shared with exploring, and a figure may move again while speed is left. It locks
  when the pool is spent or the move ends on a hut, village or another player's figures. Board Undo takes moves back one at
  a time.
- **In one go** (human, 2026-12-26): once another of the player's figures travels or explores, a figure that had started
  moving loses the rest of its movement for the turn. Figures that move together as a stack count as one move; one of them
  going on alone ends the others'. The lock is part of the later move's board entry (`stilled`), so Undo gives it back
  with that move (after an exploration that takes two: the tile, then the movement). A Communism or Defection rewind keeps
  it, and a card can still be undone for a figure stopped this way. Movement cards and placing by hand neither lose nor
  cause it.
- **Routes (#362):** the preview sends the explicit squares to enter. The engine checks each square with the travel rules,
  allows no repeated square and charges the route's own length, so a detour costs more; the server re-checks against the
  current board. A move without a route is charged the shortest distance and records none. Waypoint planning is greedy: a
  first leg can take squares a later leg needs.
  - **A route with stops is not dropped by a stray tap** (human, 2026-12-25): a destination that cannot follow them (the
    last stop is locked by Communism, the movement is used, the walk cannot go on from there, or there is no legal way)
    leaves the route and the bar says why; a route of one stop is still replaced. While adding a waypoint, a square that
    cannot be walked through on the way (such a last-stop square) is offered as the next stop instead. With stops drawn or a
    waypoint being picked, a tap on a tile or on any map piece but a figure does nothing; a tap on another figure still
    picks it, and Cancel or Escape drops the route. Tests: `web/src/views/BoardView.test.tsx`.
  - A group with a scout can end on a hut or village the scout may not enter: the armies go on, the scouts stay.
  - The route is shown in board history and the public log, which is public because positions are on the board anyway. Undo
    and Redo of a move write their own lines, so the log never claims a figure stands where it does not.
  - **Explore ahead:** fog the figure could reach is also marked Explore; "Move and explore" travels and then explores, so a
    refused exploration leaves the figure moved. The walk never stops on a square that ends a move or asks a question.
- **Stacks** (human): an arriving figure takes the first free spot on its square, so figures on one square can be tapped one
  by one; standing figures do not move.
  - **Group travel:** the viewer's figures on one square go along one route, each checked and charged as if alone (the
    slowest sets the range; a square one figure reaches only by a detour longer than the least movement any figure has left
    is not offered), all or nothing; the web offers it only in the Movement phase. The group stops where any figure
    would end its move and then acts as one figure through its army: a token is drawn once, a relic taken, a battle settled
    by hand. It needs stacking room for all its figures.
  - **Choosing who goes** (human, 2026-12-07): a stack is selected as a group; each further tap on any figure of it, or the
    stack button ("Moving all n" / "Moving Red army only (k of n)"), steps on: the tapped figure alone, then the others
    alone in the board's order, then the whole group again. Any spot of the stack can be tapped, so figures lying close
    together or under one another are reachable on a touch screen.
  - On an own city centre the whole group may disband, army first, so a mixed group leaves a fortification (the
    orchestrator's tie-break, not yet confirmed by the human).
  - Exploring as a group draws one tile and only one figure spends 1 movement (human, 2027-01-01, as the rulebook has it;
    it replaces an earlier ruling that charged every figure): the army if it can, else another. The figure that should open
    instead is picked by moving it alone. From water the figures may not end on, each of them must still be able to get back
    to land. One public line names every figure and the one that paid; one Undo or Redo takes the whole group.
- **Route playback** (#362): when a newer board arrives each recorded route is walked square by square before figures rest.
  Display only; undo and jumps back never animate, and it is off for `prefers-reduced-motion`. It plays the newest 4 route
  moves (a group the cutoff falls in plays whole); figures of a group keep their slot in every square they pass, so they stay
  apart, and a walking figure cannot be moved, grabbed or nudged with the arrow keys until it arrives.
- **Water:** Sailing, Steam Power and Flight allow crossing and ending in water; England crosses but cannot end there, and
  so does Navigation (human). Exception: a figure may stop in water that touches fog to explore, if it has the movement to
  explore (1) and then to walk to land it may end on (human, 2026-12-26). The same holds for exploring from such water. Only
  land already on the map counts, not what the new tile may bring. Leaving the water is not enforced. An unknown square is not
  water.
- **Huts and villages:** a move must stop on one; with Flight it may fly over or land on it, and landing ends the move
  (human). An army may not walk past a relic without Flight either (human 2026-12-15: taking it ends the move); landing on
  one still ends the move only when the player confirms the taking. A scout is never stopped by one, as it may only stand on a relic with an army of its player. The movement
  culture cards (`cardRulesOf`) are not changed. Ruling 283 ("cross but not end on a hut or village with Flight") belongs to the Migrants, Colonists and
  Immigrants cards, not ordinary travel. An army that ends its move on a village fights the barbarians for it (see Village
  fight below); the Zulu take villages free (ruling 113).
- **Scouts** may not enter a hut or village square, not even crossing (base p. 15 and 20), except huts under a revealed
  Pacifism, nor a relic square unless one of the owner's armies stands there. A Republic makes no difference.
- **Other players' figures** (human): an army may end on them, asked first, and the battle starts at once ("Figure movement" below), the winner takes the loot ("Loot"); without Flight
  they cannot be crossed (rule 52). A scout never attacks (rule 431): it never lands on them and crosses only with Flight.
- **Exploring:** fog is never walked onto nor a card destination. A figure next to fog spends 1 movement to draw the next
  tile and lay it with its arrow facing the side explored from; it can still be turned by hand. Exploring neither moves nor
  locks the figure, and any lock forbids it. A drawn tile card never enters a hand: it goes to the discard pile and the
  Revealed history (#373). Board Undo of a drawn tile returns its card to the tile deck and reshuffles that deck.
- **Tile choice (Live opt-in):** a built-in automated house rule (#497), off by default. Text alone never enables it.
  Each player privately sees two tiles on every legal Explore in Movement, even with another figure in the same phase.
  The saved offer fixes the figures, destination and rotation. Only the explorer sees it, even after reload. Confirmation applies
  the ordinary exploration once, charges the movement once and shuffles only the remaining tiles, including the rejected one.
  With one tile left, place it normally. Board Undo takes the whole exploration back and reopens the choice between the
  same two tiles (human), so a pair cannot be rerolled; it is refused once that choice could no longer be made. Each
  reply names the offer revision so a stale click cannot place a later tile. Manual tile draws cannot bypass the choice. While somebody chooses, the explorer may not change the board; others may, unless it would
  spoil the offer (turn, offered cards, the exploring figures or the target square). This optional house variant requires
  the active Movement player for exploration, and the board offers none otherwise. The standard shared board is unchanged.
- **Standard games:** travel and explore have no phase or turn check, matching the shared board. The movement overlay shows only in
  the viewer's Movement phase (human).
- **Placing a figure by hand** (human, 2026-12-23; replaces the ban of 2026-11-30): outside their Movement phase a player can
  drag their own figure to another square. No movement is spent, nothing happens on the square (no hut, village or battle)
  and the public log says "placed ... by hand (from ...), without using movement". `movePiece` refuses it with
  `FIGURE_MOVE_ILLEGAL` in the owner's Movement phase (the figure travels then: `travelFigure`, `travelGroup`, the route
  preview), for another player's figure, onto a city centre, out of a square Communism has locked, into outskirts the
  Brandenburg Gate guards, and while the figure still has to be put next to a new city. It may take a figure built this
  turn away from the squares the build offered: its blue squares then go, and undoing the build may be refused, until it is back. Taps and arrow keys never change the square, and the web
  shows no Move button. Arranging inside its own square (`arrangeWithinSquare`) stays free; moving it to or from a player
  area is still accepted (Build and disband need that). Tests that need a figure on another square use `moveByHand`
  (`engine/test/free-move.ts`).
- **Figures on a new city** (human, 2026-12-08): a figure of the founder's that stands on the square of a city founded this
  turn (the founding scout, or Republic army, is spent) must be put on a legal square of the new city's outskirts, under the
  Build placement rules (`figureSquaresFor`). It reuses `repositionBuiltFigure`: free of movement, one board history entry, a
  public log line, and the city's record keeps the entry (`effect.placed`) so the board Undo cannot take it back to the centre.
  It stays open for the rest of the turn (a player who has already passed Start of Turn still has it on the centre, and the
  Movement range is hidden for it meanwhile), and for re-placing, but only for a figure that has not moved this turn and still
  stands on the square it was put on (Start of Turn can be reopened after Movement). Not after the turn: a figure on the centre
  of a city from an earlier turn may stand there legitimately. Undoing the city by vote puts such a figure back on
  the city's square with the scout; one that has since left its square stays where it is. The city counts as still on its square
  while its piece lies anywhere inside that square (a piece nudged by hand), not only on the exact founding spot. `markPhasesDone` refuses Start of Turn with `FIGURES_NOT_PLACED`
  while one still waits and a square can take it. The Start of Turn tab lists it, and the free social policy the city allows,
  under "Still to do" with buttons to the board and the Social policy panel. A figure that still waits cannot be placed by
  hand (the entry above). Test: `engine/test/found-city-placement.test.ts`.
- **Scout gathering** (rules 198, 257, 334, 341, 422–424) reads the scout's current square, so a scout moved in City
  Management gathers where it ended. The Trade phase is not re-run.
- **Communism** (Spy, Movement): locks a chosen square for the turn, derived from the records and public; figures may enter
  but not leave it. A confirmed second use with another Spy is allowed.
  - **Played after the fact** (human, 2026-12-24; `pull-back.ts`): it can be played while **any** player's open
    phase is Movement, and is listed under every phase tab. On a square another player's figure has walked out of this
    turn, that figure goes back: the game rewinds to the saved state before the first such walk (`rev` on the walk's board
    entry), **everything done since is undone** (every player's; orders, notes and the log stay), and each figure that
    left the square walks again only as far as it, the movement spent counted. Then the Spy is paid and the square locked.
    The player's own figures are never walked back to the square. A replayed walk has no saved state behind it, and the
    board Undo cannot take it back. Cancelling this Communism always rewinds to before it, also after others have played on
    (unlike other actions), which restores the walks; an undo vote only frees the square and returns the Spy. A figure
    whose walk cannot be made again (built or explored since, or it may not end on the square, as at the stacking limit)
    is not put there, and the log names it, as long as another figure can be.
    Communism revealed after the walk stays revealed. The Spy and the tech must have been the player's before the walk,
    and a Spy spent since cannot be used, although going back would return it (the button says so).
    It is refused, with nothing changed, when they were not, when no figure that has to go back can be put on the square, when the saved state is
    missing or no longer matches, or when a player or a cancellation came in between. Tests:
    `engine/test/communism-pull-back.test.ts`, `server/test/communism-pull-back-api.test.ts`,
    `web/src/views/Communism.test.tsx`.
  - **Forced to stop** (rules 281 and 283): the figure takes a hut or relic on the square. A village is left where it is.
  - **A figure that came back** and stands on the square is only locked: it asks for no rewind. When another figure has to
    go back, it walks all its walks again.
  - **It can force a battle** (human, 2026-12-24): an army brought back onto other players' armies, or their city, after
    flying over is in a battle with them, attacker the mover, and lone scouts there are killed, as for an ordinary move. A
    battle already on is not replaced; the log says to start this one by hand. Arrivals are settled in the order they
    walked, so of two rivals brought to an empty square the later one attacks. This goes against the unofficial rulings
    152, 153, 155 and 283 of the rules summary (Communism never forces a battle); the human's ruling is what the app does.
    A village reached this way starts no fight, and a scout is never put on another player's army.
- **Brandenburg Gate** (rules 209–214, 333): the outskirts of the owner's cities (human) and held city-states cannot be an
  ending square for other players' figures; crossing is allowed, and the centre is not outskirts. No effect when disabled,
  unowned or blockaded. Not modelled: the Spy exception (rule 214) and the obligation to leave.
- **Disbanding** (F&F p. 7–8, human; mandatory since 2026-12-14): no figure stands on the centre of a city (a metropolis has two
  centres). Travel onto an own city centre asks Disband or Cancel (Cancel moves nothing) and the engine refuses the move without
  `disband`. It then removes the figure and puts a
  fortification (army) or caravan (scout) there. One marker per city of either kind; the shared pool of 15 is not limited.
- **Hut and village tokens** (#364): `tile-icons.json` records each exploration tile's hut and village squares, read by eye.
  A tile laid on a map slot gets a token on each, once; tokens move and turn with their tile. Board Undo takes the tokens
  off, then the tile, then refunds the movement. Hut and village pieces are not a limited supply (#116).
  - A figure that ends its move on a token is asked whether to draw it. The draw takes the item under that piece (what Zheng
    He saw), and the token moves into the player's area; the collection record names the card, so it is never projected.
  - Board Undo returns token and card, binding the card back under the piece so the player's knowledge never becomes the
    next card anyone draws; refused once the card left the hand. Without confirmation, or with another player's figures on
    the square (the battle comes first), the token stays.
  - **Native Art** (Fame and Fortune p. 7) resolves on collection or manual draw. The public discard gives the holder
    3 culture for a hut or 6 for a village in addition to any civilization bonus. A known source token leaves the board.
    The reward is final, like other immediate token rewards. An older hand can still use Discard to resolve the card.
    Past discards are unchanged. Regression tests cover collection, conquest and manual draws in `village-reward.test.ts`,
    `conquest.test.ts` and the server's `api.test.ts`.
  - **Villages that resolve themselves** (#411): a drawn village that is a City-state or a Great person is not left in the hand.
    City-state: the next city-state card is drawn and its piece is put on the village's square in the stack just above the
    village token, so the figures standing there lie on top; its card goes to the discard pile. Great person: drawn with
    `gainGreatPerson`, as a Great Person space or the School of Confucius does (a Greek or a revealed Organized Religion draws
    more cards, one is kept, an exhausted marker type is discarded faceup). In both the village card is discarded and the
    village token is removed from the map (not moved to the player's area); each step has a public line, and the card
    drawn stays private. It is final: the card has been seen, so the board Undo is refused (`BOARD_UNDO_TOKEN_CARD_GONE`).
    If no city-state card or no Great Person can be had, the village stays a card in the hand as before. Applies wherever a
    village is collected (a move, a conquest offer). Regression: `village-reward.test.ts`.
  - **Huts** (#411): a City-state hut resolves like the village. **Friendly Barbarian** (hut) opens an offer (`barbarianOffers`,
    `you.barbarianOffers`) and the hut card is discarded and its token removed at once; the player answers with
    `claimBarbarian`: a free unit card of any unlocked type (aircraft need Flight), or a free army or scout placed on the hut's
    square. A figure is refused when the square is at the stacking limit, no such figure is left in the supply or another
    player's army stands there; the player then takes a unit. The answer has an undo (card back in its deck, or figure removed;
    it is not offered if the figure has moved) which reopens the offer. The Chinese still gain 3 culture for the hut. "No thanks" declines it (also undoable).
    A figure taken in the turn the hut was found cannot move until the next turn (official FAQ; human 2027-01-02): travel,
    exploring, Galileo, Steam Power and Hannibal are refused, Migrants, Colonists and Immigrants may move it (unofficial rulings 286 and
    403). Another player's Disoriented, Lost or Out of Position still moves it: the rulings speak of the owner's own moves.
    The Zulu who find the hut with a Start of Turn city may move it at once (404). Regression: `village-reward.test.ts`.
    The Draw buttons resolve Native Art and Great Person villages immediately (`drawResolvingVillage`). A City-state or
    Friendly Barbarian from a Draw button stays in the hand. The Teacher hut remains a Start of Turn action (`sot:teacher`).
- **Relic markers** (F&F p. 9, W&W): tiles 15a, 16a, 17a, 22b and 23b carry Atlantis, the School of Confucius, the Seven
  Cities of Gold (on forest, as the rulebook says), Attila's Village and the Ark of the Covenant. A laid tile gets its relic
  marker like a hut token, unless that relic is already on the map.
  - An army that ends its move on a relic square takes the marker after the player confirms, and its movement is over.
    Passing through, declining or moving onto another player's figures leaves the marker.
  - A relic is claimed once per game, in any later Start of Turn or with its Relics button, by the player whose board
    history removed the marker (human). Atlantis (a free tech) and the Seven Cities of Gold (two free investment markers)
    are Start of Turn buttons. The Ark gives two free culture advances with the usual stops, the first when the marker is
    taken. Attila's Village gives two free units of chosen types; the public line names the type, the private line the card.
    The School of Confucius draws two Great Persons, one more for the Greeks and one more for a revealed Organized Religion,
    and the player keeps one (human; the rulebook's draw-two-then-two-more reading for the Greeks is not used); it is
    claimed at once.
  - A claim is undone by vote; while it stands board Undo cannot put the marker back. Once a vote took back the Ark's
    advance or a School of Confucius marker, board Undo stops there, and the army and marker are put back by hand.

Source: `engine/src/movement.ts`, `actions/board.ts` (`travelFigure`), `actions/travel-group.ts`, `actions/tile-tokens.ts`,
`actions/token-collection.ts`, `assisted-relics.ts`, `explore.ts`, `communism.ts`, `brandenburg.ts`, `disband.ts`,
`web/src/views/BoardView.tsx`, `web/src/lib/moveReplay.ts`; `undo-tile-draw.test.ts`.

### Movement cards: Galileo, culture cards, Hannibal and Steam Power

All use the shared card map picker. The card and every moved figure are one assisted action: board Undo refuses the moves,
and the vote restores positions and is refused once a moved figure has moved or explored since. "Empty" follows unofficial
rules 61-63: no figure, building, Great Person, wonder, city-state, city, hut, village or relic; a disaster or other
resource token does not block.

- **Galileo Galilei:** all the player's figures in a square move to an empty outer-edge square; a source on the edge may
  name itself (rule 332). No terrain or stacking gate. Moved figures are locked.
- **Steam Power** (City Management, a Silk; text from the card art): all figures in one square move to an explored water
  square and are locked; a water source may name itself (rule 193+). The stacking limit applies; armies may land on other
  players' figures, a group with a scout may not (rule 196). Communism-locked sources and Brandenburg outskirts are refused.
- Galileo and Steam Power refuse a source holding a figure already moved this turn, or new from Friendly Barbarians,
  rather than leave it behind. Hannibal leaves such a figure and may move the others.
- **Movement culture cards:** Migrants (2), Colonists (4) and Immigrants (6) move one own figure by travel rules;
  Disoriented (2), Lost (3) and Out of Position (4) move every figure of another player in a square (never water, as
  printed). Destinations must be empty. They cross like travel, other players' figures only with Flight (human), skip the
  scout restrictions on crossed squares, ignore and do not set the travel pool (rule 276), and cannot target figures locked
  by Galileo or Steam Power (rules 255, 287, 330). A group stands on every own square it passes, so all its figures plus
  those already there must fit the stacking limit, or the squares beyond are not offered (human 2026-12-11).
  The figures do not jump: like ordinary travel (#362) the player chooses the path (waypoints in the web, `route` in the
  `playCard` args), every square is checked with the same per-square rules the destination search uses, the route's own length
  must fit the card's allowance, and the route is recorded with each figure's move in board history and in the public log
  ("moved Army C3 → C4 → C5 (2 squares)"; a group card records the same route for every figure). Without a route the shortest
  legal one is used and recorded. Undo works from the recorded moves, so it does not need the route. Hannibal and Galileo
  move figures without a path and keep their endpoints only (human 2026-12-11). Their City Management half switches social policies (see "Culture events that are applied").
- **Hannibal** (City Management): moves figures from one square to another holding one of the player's figures, within the
  stacking limit; the travel pool is untouched, and Galileo-locked figures are not offered.

Source: `engine/src/galileo.ts`, `card-movement.ts`, `empty-square.ts`, `steam-power.ts`, `web/src/views/mapPick.ts`.

### Unit tech abilities (#327)

Mathematics, Ballistics, Gunpowder and Combustion (human). A unit level raised on reveal is never lowered.

Undo votes return what was paid (Mathematics and Ballistics do not refund their Iron) and refuse when the board no longer
matches what the action did. A removed or flipped piece cannot be board-undone alone; the vote puts it back exactly, and is
refused when its square or freed supply place has been used since. A disabled wonder is restored the same way.

- **Mathematics (3 wounds) and Ballistics (6), Iron:** only in a battle the player fights in, once per battle and once per
  turn. The player assigns all the wounds to enemy units in one go; what is not assigned is void (human, #455). Wounds
  never assigned are also lost when that player passes the battle turn. Undo is refused once a wound was dealt or the
  battle is gone.
- **Gunpowder** (any 2, City Management): the named resources are a preference: each is paid by its own token, else by any
  other token, and culture cards cover only the shortfall, so a card is never burned while a token could pay. Effect
  (human): obsolete an ancient or medieval wonder another player owns, or destroy a building on a map square, never a wonder
  or a city. The player's own wonders and buildings are not targets (human 2026-12-26); a building in no single player's
  outskirts is one. Targets come from the public board, so the web lists what the engine accepts. Explicit payments are authoritative;
  the named `resources` stay for compatibility.
- **Combustion** (passive, Movement): the engine has no end-of-move trigger, so it is a free once-per-turn action naming one
  of the player's armies. It destroys the walls (the city marker turns back) or a building there that is not the player's
  own (human). Judging that the army really ended its move there or attacked the city stays manual. Records made before the
  automation only free the use.
- **Tech coins** (Education, Code of Laws; human): each adds its own coin (at most 4, or 6 with an active Internet) once per
  game turn, so a defender who wins during another player's turn earns it then. Education earns one by building a wonder;
  Code of Laws by winning at End battle (a draw goes to the defender, a barbarian side wins for nobody). Undoing the build
  or End battle takes it off.
- **Animal Husbandry and Biology heal** (human, #354): free, once per battle, on own living units up to the health the card
  has at its level. They are not resource abilities, so nothing can cancel them. Animal Husbandry heals 3 wounds, assigned
  in one go; what is not assigned is void (human, #455). Biology heals every wounded unit.
- **Once per turn** (human): every tech card, Mathematics and Ballistics included, is once per turn. Mathematics and
  Ballistics are also never used twice in one battle (#455), and the heals are limited only per battle.
- **Tokens follow what is used** (human, #456, #457): a coin taken from a Sheet by loot or Mysticism takes the owner's coin
  marker off the board. A hut or village card takes its token with it: off the board when it is spent, discarded or the
  Teacher hut is used, and to the new owner's area when it is given or taken as loot. A card spent as it is drawn
  (Native Art, a Great Person village) takes a token only when the area holds more than the player's cards account for.
  The board Undo steps past a
  discard, give or loot move, so earlier moves stay undoable. Only the undo of that action gives
  them back (`loot.ts`, `assisted-resources.ts`, `assisted-abilities.ts`, `actions/player.ts`).

Source: `engine/src/assisted-tech-wounds.ts`, `assisted-gunpowder.ts`, `assisted-combustion.ts`, `tech-coins.ts`,
`battle-cards.ts`, `web/src/views/GameView.tsx` (Battle panel).

### Tech resource abilities (#327)

Animal Husbandry, Construction, Banking, Plastics, Pottery, Philosophy, Education, Horseback Riding, Mysticism, Writing,
Civil Service, Mass Media, Monarchy, Metalworking, Engineering, Atomic Theory, Bureaucracy and Agriculture (human);
Democracy and Printing Press were already automated.

- **One shape:** the tech is revealed, the phase open, and it is once per turn with the confirmed repeat. The choice is
  checked before anything is paid, every payment goes through the shared layer, then the ability's own part runs. Undo takes
  that part back or refuses with a reason, then returns exactly what was paid. The engine decides legality.
- **Choices are a popup** (human): one OK/Cancel popup offering only choices that can be carried out; with none it does not
  open and a hint says why.
- **Production boosts** (Wheat, City Management; +3, +5, +7, +10): not stored on the city but summed from this turn's
  records, so the undo vote removes a boost and it ends with the turn. It counts after the Building Program doubling and on
  top of a hand-set production, and a Build does not use it up.
- **Pottery** (any 2): one coin on its counter.
- **Philosophy** (any 3): gains a Great Person as a Great Person space does (+1 Organized Religion except under Anarchy, +1
  Greeks); the public line names only the marker type and item number. Undo shuffles the card back instead of returning it
  to its place, since the owner has seen it and a known top card would leak.
- **Education** (one each of Incense, Iron, Silk and Wheat; human): no other kind stands in, and no card can be played as
  Incense. Its free tech is a City Management grant; a grant is spent only in its own phase.
- **Horseback Riding** (Silk, Trade): +9 trade for the player and +6 for a player they name, each capped at the track.
- **Mysticism** (Spy): an opponent loses one coin token from a counter the player names; printed and wonder coins are not
  tokens.
- **Monarchy** (Silk, City Management): obsolete an ancient wonder another player owns, never the player's own (human, 2026-12-26), or
  discard a random unit card from another player's hand. The kill is refused while any battle is on (human); a battle End
  battle set aside is over. The discarded unit is open information and named in full.
- **Metalworking** (Iron, Battle): +3 to the attack of one own living arena unit, once per turn; a unit not yet announced is
  not named publicly. A unit that fell in the round of its own arrival and is untouched since may still take it, and the
  round is fought again (human).
- **Engineering** (#354; human): no button. With Engineering revealed and unused, the player makes two ordinary builds in
  one city, the second with the production the first left (ruling 80: a simultaneous split, so the first item's hammers do
  not help and the marker, caravan and boosts are not counted twice). A first build recorded without cost and production
  offers no second build.
  - The second build is not a city action of its own, so Engineering stays once per turn even with Atomic Theory (ruling
    166). The second build must be undone before the first.
  - A cancel of the first build takes back both; a cancel of only the second lets the split be made again at once (ruling
    165). Only a cancelled second whose first build was undone afterwards still counts as the city's action.
  - The other allowance wins (human): when Atomic Theory, Monarchy's extra action (a different action only, so never a
    second build), a Lovelace or Supply Drop credit or a confirmed repeat covers the second build, it is a whole action with
    full production and Engineering stays unused.
- **Atomic Theory** (Uranium; Marie Curie applies): one use per turn, two modes.
  - Extra actions (City Management): every city may take one more action without the question. Undo is refused while any
    city took two actions that turn, because the records cannot tell what made the second possible.
  - Nuke (Movement): any city that is not a capital (marker or metropolis), the player's own included (human: the point may
    be to kill the enemy figures around it). It destroys every building, wonder, figure and Great Person in the outskirts,
    the markers on the centre and the city; a figure on the centre, resource tokens, huts and city-states stay. The web
    never preselects the player's own city and asks first. Undo is refused when a city now stands on a centre square or the
    shared supply lacks the pieces. After nuking an own city, undo the nuke before the extra actions.
- **Bureaucracy** (Research): the engine never limits policy switches, so the action is a free logged note and the switch
  stays manual; its coin is the flat coin on reveal.
- **Agriculture** (#354; human) grows the capital into a metropolis at any time (the card says "immediately", and ruling 128
  allows another player's Start of Turn); the player taps the side. The piece keeps its id, so records naming the capital
  survive, and a walled capital becomes the walled metropolis. Revealing Agriculture opens the side pick at once (human),
  but only for a reveal seen in this session. "Once per game" follows from the capital marker being gone.
  - Legality (rulings 116-128 and the founding rules): the new square may be water (F&F p. 10, human) and is then land for
    all movement, "a makeshift bridge"; all eight squares around it are revealed; no village, hut (the Zulu may, ruling
    108), city-state or unclaimed relic (human) in the new outskirts or on the new square; no other city centre within three
    squares (118); no enemy figure on the new square (120), while enemy figures in the outskirts do not matter (121).
  - Overbuilding (human, #359): buildings and wonders on the new square are destroyed and a Great Person goes to reserve
    (rulings 125-127). Friendly figures there move together to a chosen adjacent outskirts square (122) under the water,
    stacking (after overbuilding) and Brandenburg rules, spending no movement; an army moved onto enemies starts a manual
    battle (124). Ruling 123's centre disbanding and partial-group displacement stay manual.
  - The undo vote restores everything exactly, and is refused when the metropolis changed or a city action used it since.

Source: `engine/src/assisted-tech-abilities.ts`, `assisted-atomic-theory.ts`, `assisted-agriculture.ts`, `metropolis.ts`,
`city-production.ts`, `build-options.ts`, `assisted-techs.ts`, `web/src/views/AssistedActions.tsx`.

### Civilization abilities (#368)

- **Romans:** a wonder build also advances the leader marker one space free, as a city does; the wonder is refused before
  placement while that advance is stopped.
- **Village fight** (human 2026-12-26, replacing the choice to just move there): an army that is not Zulu cannot end its
  move on a village without fighting the barbarians for it. The battle starts at once and the token is not drawn. The
  engine refuses such a move without the fight, and therefore also while another battle is on. The web asks Fight the
  barbarians or Cancel. The Zulu keep "Draw the village now?". Card moves that leave the village where it is start no fight.
  The board Undo of the move calls the fight off while nothing has happened in it (the barbarians drawn stay with their
  controller), and the Redo starts it again; that Redo is refused while another battle is on.
- **Conquest offers** (human: always a prompt, never an automatic gain): after a won battle, every civ may take the village
  token and card; the Romans also advance one space free per village or city conquered, the Chinese gain 3 culture per
  village. A decline leaves the token on the map. The game has no conquest event, so `conquest.ts` infers it from the army's
  last qualifying move and the battle result (heuristic limits in [limitations](limitations.md#game-behavior)). Only the
  owner sees the offer; the pending conquest is never projected.
  - Undoing the answer reopens the offer, so it is refused, not clamped, while the gain is no longer all there. Undoing End
    battle withdraws an open offer and is refused once it is answered.
- **Chinese:** a figure that collects a hut gives +3 culture at once; a village or relic gives nothing (the village's 3
  comes through the conquest offer). Board Undo of the hut is refused once that culture is spent, deliberately not clamped.
  The walled capital is placed in setup.
  - Saving a killed unit (human design): after End battle and until the next battle starts, the Chinese combatant may return
    one own killed unit's card from the pile to the hand, once per battle. Only the Chinese player sees the choices; only
    Undo end battle takes the save back.
- **Spanish** (human): the reveal sets Movement from `2` to `3`, because Spain's +1 is part of the base and `+1` stays
  Natural Religion's on an army. With Natural Religion the army travels 4 and a scout 3; a tech replaces only the base under
  Spain's +1, and Anarchy turns off Natural Religion, not Spain's +1. A value the player typed is left alone, and the reveal
  undo restores Movement only while it still holds what the reveal set. Earlier saves are migrated once per game; new games
  never are.
- **Spanish free building:** each tile the Spanish explore gives one credit for a free basic building (no upgrade, walls or
  wonder; no unlock needed), placed by Build's rules. Board Undo of the tile takes an unspent credit back and is refused
  once it is spent.
- **Unit level in the arena** (human 2026-12-09): a unit is placed at the level its owner's techs give (`stats` level or revealed unit techs, e.g. Chivalry for mounted): printed attack and health plus level minus one, the card already turned that many steps, so a rotate press goes on to the next tier. Hidden techs and barbarian units count nothing, aircraft have no levels. The Himeji Samurai Castle's +1 is added at placement (see "Wonder effects").
- **Japanese starting Chivalry** raises Mounted to at least II on the player sheet when Japan is revealed.
  Undo restores the previous level only if the value still matches the upgrade, respecting other revealed techs.
- **Japanese strength** (human): infantry has +1 attack, fixed at placement (so it is not in the combat bonus) and kept
  through rotation; Metalworking stacks; barbarian units they control get none; a hand edit wins until the next rotation.
- **Japanese research discount** (human): 3 less trade at every level, Space Flight included, shown in the tech tree and
  used by the research and Tesla checks. Excluded by unofficial rulings 91-93, 233 and 398: Rationalism's costs and
  Notre-Dame's second research.
- **Research cost and limit** (#461, rulebook p. 20-21; human): a tech chosen in an open Research phase needs 6, 11, 16,
  21 or 26 trade (level V was 27, from the old client's tooltips; 26 is the rulebook's), less the discounts. One tech per
  Research phase; Notre-Dame's second is the exception. Trade is checked, not spent: it still drops to coins when the next
  turn starts, and each player whose trade changes then gets a public log line with the amount and the new total
  (human 2026-12-23), followed by any city trade collected ahead so the line ends on what the dial shows. A free tech usable now needs no trade and is not the phase's research; one grant covers one hidden tech, matched one to one so
  that the order of choosing or revealing does not lose or add a free tech. A reveal spends the grant that leaves the most
  other hidden free techs covered; on a tie the narrowest, and one of a single level before one of any level. A tech
  researched with trade takes no grant they need.
  Outside Research nothing is checked. Correction: remove the tech, or edit the trade by hand.
  The Research button is disabled with the reason as visible text, from the engine's own answer (`researchRefusals`, own
  view only), so a free tech stays enabled.
- **Aztecs:** winning a battle as a player (not as the barbarians' controller) gives 3 trade and 1 culture per unit killed
  on either side, the trade capped at the track. The End battle undo is refused once the reward is no longer all there,
  since the ender undoes alone. Each Great Person gained through an assisted gain gives 2 free unit credits, modelled like
  Attila's Village (the public line names the type, the private line the card); undoing a use is refused once the card left
  the hand or the Great Person behind it was undone.
- **Russian sacrifice** (human 2026-12-14): a Russian army or scout that enters another player's city is asked in a dialog with
  Steal a tech first (it has the focus), Attack (armies only) and Cancel. Cancel sends nothing, so the figure stays where it stands.
  Attack is the ordinary move (a battle against the defenders). Steal moves it there without a battle, removes it to the supply and
  gives a free tech limited to the revealed techs of the city's owner that the Russians have not revealed. Steal is only offered in
  Movement, once per turn and while there is something to steal (the web checks; the engine refuses otherwise); a scout with nothing
  to steal does not move at all, an army just attacks. A scout never enters another player's city otherwise: other civs' scouts may
  not, and a Russian scout only to be sacrificed (`movement.ts`, `travelFigureCollecting`). The tech is learned in the same popup as
  Thomas Edison's and Think Tank's, only in the Movement phase of that turn (`TechGrant.phase` `MOVEMENT`; not in Research, not later).
  Once per turn: the grant is the use. Board Undo takes the removal back first and the move second. If the tech was already learned,
  the Undo removes it too (a tech held hidden before goes back to hidden, `TechGrant.heldHidden`) while the player is still in that
  Movement phase and nothing but choosing and revealing that tech was logged since; otherwise it is refused. A group move cannot
  sacrifice. Cancel (or Escape) in the tech popup of a sacrifice is a map Undo, two steps back: the figure returns to where it stood
  before the move and the free tech is gone, so the player can choose again (human 2026-12-14). The card says "enemy army city"; any other player's city counts, as that is how the human described it.
- **Attacking a city** (human 2026-12-14): nobody stands inside a city, so a city is never "defended by a figure on its square".
  An army that enters the centre of another player's city attacks it: the move ends there (a city is not crossed, Flight apart) and
  the battle starts against the city's owner, whoever else is on the square. A scout never attacks, so it does not enter. Only the
  centre squares are meant: a Brandenburg Gate keeps figures from ending in the outskirts, but they can still be crossed, and the
  centre can still be attacked.
- **Move questions** (human 2026-12-14): Cancel never moves the army. In a city, "just move" is not an answer: it is Attack
  or Steal.
- **Thomas Edison's list** (human 2026-12-14): taken when Play is pressed, techs of the chosen player that the player has not
  revealed and has room for on the pyramid (no level limit); the card is unavailable when no player has one. A tech learned earlier
  in the Start of Turn has made room by then.
- **Germans:** the first reveal of a unit tech or Flight draws one free unit card per unit type it upgrades or unlocks, with
  no cap (human: Logistics gives three). The free market resource is taken with its own button (`assisted-germans.ts`,
  human 2026-12-26): one for each unit type the tech really upgrades or unlocks (Logistics after Chivalry gives 2, alone
  3), while free unit cards still come for every type it lists. Offered in any phase from the reveal until taken, one at a
  time, the player picks the kind. An undo by vote makes one owed again, and taking the tech back takes the tokens back or
  cancels what is still owed.
- **Greeks:** a first reveal gives 1 culture per other player without the tech revealed, counted from public information
  only so it never reveals another player's research. The Greeks' extra draw applies to every assisted Great Person gain.
- German and Greek rewards come with a first reveal, never for the starting tech, and are taken back with the tech. A
  take-back that cannot recover all of the reward leaves a paid record, so revealing again pays nothing more, except the
  German resources the player does not have (never taken, or given back), which are owed again at the next reveal (2026-12-31).
- **Zulu:** a city founded next to or on huts collects them at once; the undo vote returns them. Metropolis growth next to
  huts is by hand.
- **Arabs:** the reveal adds one token of each resource kind. Each resource spent gives +1 culture: the human chose the FAQ
  2.0 ("Advanced Arabia") value; the printed card says 2. Every spend path counts once, and a resource a cancelled ability
  spent stays spent with its culture. Taking a token off the board by hand, a hut used as a hut and coin investments are not
  spends.
- **Indians:** the capital is a metropolis placed in setup. A token of any other resource pays a request for Incense, Iron,
  Silk or Wheat, after the real resource and before a culture card (a card is lost, a token is not). A culture card that
  can be played as a resource pays any of the four too, Incense included: FAQ 2.0 counts such a card as spending a
  resource for the ability. Spy and Uranium requests get no wildcard.
- **Americans:** the free Great Person is drawn in setup.
- **An army built onto another player's army fights it at once** (FAQ: "the battle takes place immediately"; rulings 19,
  167 and 190; reported by the human 2027-01-02; `built-army.ts`), the builder attacking; onto their scouts alone, the
  scouts are destroyed and looted. The same goes for a built figure moved there while City Management is open, and for one
  put next to a city just founded. A figure that has fought where it was put stays there. While another battle is on the
  build is refused, except onto the square of the builder's own battle (Engineering's second army). Taking the build back
  calls off a battle nothing has been played in; once it has been fought, or the army killed scouts, there is no refund (a
  culture card that cancels the action still rewinds the game). Such an army can still be removed by hand, as any piece, with nothing
  refunded, and no undo vote is opened on it. Where armies of more than one other player stand, no battle starts by itself
  and the build note says so. Regression: `built-army.test.ts`.
- **Egyptians' free build** (FAQ, rulings 80, 81, 164): once per turn in City Management, a free unlocked building or City
  Walls. It takes the city's action and the Building Program marker but uses no production, trade or caravan, is never split
  with Engineering, and refuses wonders, figures and units.
- **Undo of a gain that may be spent** (Greek, Aztec and Arab culture, Aztec trade, German unit cards): a vote take-back
  takes back what is still there, says how much, never refuses and never goes below 0. Refused instead, because a clamped
  take-back would let the player earn it again: the Chinese hut culture and the Aztec reward (each undone by one player
  alone) and a conquest answer. Removing a tech by hand cannot be refused, so it keeps the paid record.
- Walled-capital and metropolis markers lying in a player area are not cities, so they do not block founding.

Source: `assisted.ts`, `assisted-city.ts`, `assisted-aztecs.ts`, `assisted-conquest.ts`, `conquest.ts`,
`tech-reveal-abilities.ts`, `research-cost.ts`, `actions/collect-token.ts` under `packages/engine/src/`;
`web/src/views/ConquestPrompt.tsx`.

## Toasts

- Every game-page action ends in a toast: green success (7 s, human), red failure; hover holds it. Both live regions stay
  mounted for screen readers.
- The success text is the player's own private log text for revisions they made, else the public line, else "Done".
  Revisions by others never count, so another player's action is never shown as theirs; the route reads by caller id, so no
  other player's private text can be returned. It is separate because the history list keeps public naming even for the
  owner.

Source: `packages/web/src/lib/toasts.ts`, `views/ToastRegion.tsx`, `packages/server/src/routes/games.ts`.

## Trade offers (#265)

**Offers** are explicit records in the Trade tab, not chat. Terms are free prose, never parsed or executed: accepting
records an agreement only, and players settle with the existing trade controls.

- Only the intended sender or recipients may make each transition; revision checks and request ids make retries
  deterministic.
- Deals are public to every viewer, spectators included, without request ids or effect data.
- An offer goes to one, several or all other players. With several, each acceptance means "I would" and the sender chooses
  among acceptors. A counteroffer is a new offer in the same thread.
- Pending offers expire when a later turn is observed; accepted offers never expire.

- **Automatic Research reveal** (#414, human): when the last player ends Research and the next turn starts, every tech chosen in that Research is revealed at once, in seat order, with no manual reveal. The reveal counts in the ending turn (so a government unlock stays direct in the next Start of Turn), spends no free-tech grant, and Archimedes pays after all reveals, so a tech two players researched together pays neither, and the Germans' and Greeks' reveal rewards come after every choice is face up, so the Greeks' count does not depend on seats. A Research reopened and ended again after the next turn started still reveals its choices (no second roll-over). Only choices made in Research are revealed this way; a free tech learned in Start of Turn still needs Reveal. A hidden tech chosen earlier or learned in Start of Turn is not touched. The reveal is final: un-marking Research afterwards does not hide a tech again, since the turn has already started.
- **No research** (#414, human): the first thing in the Research tab is a choice between learning a tech and a "No research, keep N trade" button. It logs publicly "Turn N - X chose no research and retains N trade" and ends the viewer's Research in the same step, so End turn is not needed; Reopen Research takes it back. It shows only while Research is the viewer's open phase and no tech is chosen this turn; the engine (`markNoResearch`) refuses it after a choice or while an earlier phase is open. The hidden-tech list says that revealing is not needed (the Reveal button reads "Reveal now").
- **End turn with nothing researched** (human 2027-01-01): End turn in Research with no tech chosen this turn asks "do you really want to end without researching and keep your N trade?". OK ends it as No research, with that log line; Cancel does nothing. Only the page asks; the engine still lets Research end without either.

**Trade number.** The Trade tab and Status share one value; Status is the master. The engine sets it at the rules' moments:

- When the next turn starts, a player who chose a tech during the ending turn's Research drops to their coin total, capped
  at the track. Revealing is not required; ending Research without choosing keeps the trade. A free tech learned in Start of
  Turn is not research.
- When Start of Turn is marked done, the trade around the cities is added once, capped, and recorded so undoing Start of
  Turn subtracts exactly that. Marking Trade done or reopening never counts again.
- A hand-set trade is the override: before collection it skips the addition, after it clears the record.
- A turn saved before these rules and not yet collected gets an estimate instead of the recorded collection.
- The track ends at 27, 25 for the Japanese (human). A hand-set value above it is refused; other gains are not trimmed yet.

**Trade around cities** uses the production walk of the outskirts: printed trade icons, read by eye, or a building's or
Great Person marker's trade in their place; nothing for a blockaded or wonder square. A scout's sent square counts for the
receiving city (#292), never twice. **The Great Lighthouse** adds 1 trade per empty water square in the outskirts of
every city the player owns (Wonders sheet, “the outskirts of your cities”). It must stand in the outskirts of one of those
cities and be free of blockade. A wonder in the player's area or outside all owned outskirts adds nothing.
"Empty" is the shared empty-square rule (unofficial rulings 61 to 63): a friendly figure, a building, a Harbor or a
Shipyard fills a square (ruling 215). A water square a scout gathers counts as empty and as part of the city it
is sent to, although the scout stands on it (ruling 216, which also names the English army). The bonus is part of normal
Trade collection and of Egypt's starting trade once the wonder is placed. Governments, techs, policies, other wonders and
card abilities are not counted here.

**The log** (human, 2027-01-02): the line that marks the Trade phase done ends with the trade collected for that turn, as
"(6 trade)", although the collection was made when Start of Turn ended. It is what went in (the track's ceiling counts), and
nothing is said once the player has set the number by hand. Regression: `trade-phase-log.test.ts`.

Source: `packages/engine/src/trade-offers.ts`, `trade-collection.ts`, `trade-estimate.ts`, `city-production.ts`,
`limits.ts`, `actions/new-turn.ts`, `web/src/views/TradeOffers.tsx`.

## City production

The estimate reads the board and revealed cards only, so every viewer gets the same figures. It is never a complete count,
and a hand-set production (any player, board-undoable) wins over it, except as Communism shares (below).

- Outskirts: forest 2, mountain 1, else 0 (human; forest matches base p. 26). A building replaces every icon on its square
  (p. 16) with the human's table; a Great Person marker replaces terrain; a wonder square counts 0. Enemy figures blockade.
- Per city: Infrastructure (max 3), Despotism +1, Chichen Itza +3, Susan B. Anthony +2, Military Science +1 per 3 coins. A
  Building Program marker doubles only the outskirts (W&W p. 7), except under Communism (below). One-turn cards are noted,
  not computed.
- **Urban Development** adds 3 to each city that meets its two-different-buildings condition (the card; the same condition as
  for its culture, under **Urban Development** below).
- Communism (#494, W&W government card): every city produces what the player's most productive city does. The highest
  total counts, Urban Development included, and it is not added again in any city (human, 2026-12-26). A hand-set number
  is that city's figure and takes part in the maximum; one that is lower than, or only equals, a counted city's figure is
  not used. One-turn boosts and the caravan stay with their city. In the city with the marker the Building Program doubles
  the whole shared figure, not only outskirts and never the city's own (human, 2026-12-26). Tests:
  `engine/test/city-production.test.ts`, `assisted-build.test.ts`, `CityCard.test.tsx`.
- A square in two own cities counts for each, noted (legacy data; new cities cannot overlap).

Source: `engine/src/city-production.ts`, `building-data.ts`, `web/src/views/CityCard.tsx`.

## Assisted build

The engine lists, for the viewer only, what each city may build and where; a build places, pays and logs in one step, and
the vote undo reverses it. It covers buildings, wonders, figures and unit cards.

**Costs and legality**

- Only legal choices are listed; the rest are explained. A cost above production is such a reason, and the way out is a
  hand-set production (human). Rush (p. 15): 3 trade per production (Americans 2 per 3), never more than needed.
- **Unit cost** (p. 15-17): 5/7/9/11 by level, aircraft 12 with revealed Flight; army 4, scout 6. The level is the higher of
  the status value and the revealed techs; unrevealed techs count for nothing. Leonardo's Workshop caps a unit card's cost at
  5 (see "Wonder effects" under Coins, wonders and blockade).
- A building needs a revealed tech (the human's sheet); once its upgrade is unlocked only the upgrade is built, and its tech
  alone suffices (p. 22).
- Squares: own outskirts, never a centre or city-state, allowed terrain, nothing built (see Replacing), no enemy figure
  (p. 27). One starred building per city, whoever built it (pp. 16-17). The stars on the markers put Shipyard/Military Dock
  in the same limit as Market/Bank, Temple/Cathedral and Barracks/Academy. Harbor has no star.
  A shared square of two own cities may allow a second; no ruling was found, so it is not handled.
- Production used: hand-set, then doubled, then the estimate (under Communism the shared figure, see City production). A Building Program marker is used up by any build and restored
  by undo. A caravan (F&F p. 7, human) adds 2, never doubled, and every Build in the city uses it up, needed or not (except
  the Egyptians' free build); Devote and Harvest keep it.
- **Ways to pay: We Love cards and tech boosts** (#352, human, 2026-11-27; `build-sources.ts`): a build offers how to make up
  the production: the city alone (rush with trade as before), We Love the Despot, Queen and President Day cards of the player's
  own hand (4, 6, 8 hammers) and the tech boosts (Animal Husbandry 3, Construction 5, Banking 7, Plastics 10, each for a Wheat,
  once a turn). Each choice has `payOptions`: the plain way first when the trade covers it, then the sets of cards and boosts
  that each lower the trade (every member needed, cheapest in cards first; two cards of one name are one option);
  `tradeToPay` is the first option's. An item only a card or boost makes affordable is a choice, not "unavailable".
  - The payload carries `playCards` (item ids) and `boosts` (tech names). The build plays each as the same action as its
    own button before the build, in one reducer call, as a record of its own (`<request id>:c1`, `<request id>:b1`) with its
    own public line, so an opponent can still cancel it. All records share the revision before the step: a cancel of any of
    them rewinds the build too, the cancelled card is spent and the others return to the hand.
  - `effect.embedded` lists them. The vote undo of the build takes them back newest first (refused as a whole if one cannot
    come back); an undo of a card or boost alone is refused ("undo the build instead"). The hammers stay the city's for the
    turn through `productionBoostsOf`, like cards played by hand, which keep working.
  - Which Wheat pays an embedded boost is the player's choice: each `boosts` entry may carry `payments` (the boost button's
    shape, exactly one Wheat); the picker lists the same options as the button when more than one can pay, else the automatic
    Wheat is spent. The boost's record keeps what was spent, so undo returns that one.
  - Not with a free (Egyptian) build and not for Engineering's second build (its production is the first's leftover): the
    picker says so for a city with Engineering unused (`engineeringAvailable`); the cards and boosts are played first with
    their own buttons, then the build (see limitations).
  - The cards and boosts listed are the viewer's own; spectators and opponents see nothing, and a card is public only once
    played. A culture card played as Wheat is a payment of the boost, not a hammer card.
- Placement is a tap on the square without Confirm (human), except a square with a note (enemy figure, replacement); units
  keep Confirm.
- **Take-back** (human): while City Management is not marked done, the owner removing a piece a build or Start Building
  Program placed, even if moved, runs the vote undo's effect and a System line; the build line stays, since deleting log
  lines would renumber board history. Otherwise removal is plain, with no refund. Upgrades and units are not taken back.

**One action per city per turn** (p. 15, human): Build, Start Building Program, Devote and Harvest count; Upgrade does not.
A second action asks first and the engine refuses it without that confirmation. The player ends City Management themselves
(human).

- **Extra city actions** come in this order: Atomic Theory, Monarchy, then the cards. Atomic Theory and Monarchy cover only
  a city's second action and do not add up; because they come first, that action uses no credit, and an unused Ada Lovelace
  or Supply Drop credit covers a further action.
  - **Monarchy** (human): the capital takes one more action each turn with no question, but not the same action as its first
    (a Garcia devotion counts as a devotion); the same action again is refused outright, since the card forbids it. Jerry
    Garcia is refused by the same rule in either order. Monarchy is derived from the government (no record, no undo).
  - **Ada Lovelace** gives a credit: while a play of hers this turn has no extra action, a city's second action needs no
    question and the log names her. A second action confirmed before she was played uses no credit; undoing an action frees
    only its own credit.
  - **Supply Drop** (human) is a credit like Ada's, but only when played in City Management (in Start of Turn it gains 7
    trade) and only for a city that is not the capital; such a city uses a Supply Drop credit before an Ada one.

**Wonders** (p. 17)

- Any city may build a faceup market wonder. Its cost, printed or discounted by a revealed tech, is enforced like a building
  (human): rush trade is paid and refunded on undo; hammers from cards and Great Persons count through a hand-set
  production. Angkor Wat is 15 with Theology (fixed directly in `packages/engine/src/data/wonders.ts`); Philosophy on the tech sheet is from later rules and
  gives no discount (human).
- Placed in the outskirts on a non-water square that is empty or holds the player's own building, wonder or Great Person,
  with no enemy figure; one per city, not counted as the limited building.
- **Next market wonder** (human): a build draws the next wonder: ancient until four ancient are out, then medieval, then
  modern, nothing after twelve; removing a piece from the board frees nothing. The vote undo and take-back return the wonder
  to the market and the drawn wonder to the top of its deck; the undo is refused once the drawn wonder left the market.

**Replacing** (p. 17-18, human)

- A building or wonder may be built on the player's own building, wonder or Great Person; the old piece is removed first. A
  building returns to supply, a wonder is destroyed for the game, a Great Person goes to reserve. Another player's wonder or
  a city-state blocks the square. With one wonder or limited building already in a city, a new one may only replace it; with
  no supply left, a building may replace one of the same supply group. Building the very same building over itself is not
  offered, as it changes nothing (human 2026-12-26); the basic or upgraded form of the same supply still replaces it.
- **A Great Person replaces, not covers** (p. 18, the human's choice): placed on a building or wonder it removes it, also
  when dropped by hand in the placer's outskirts (never another player's wonder; destroying a wonder is confirmed first). A
  replaced Great Person waits in the player area in reserve, without effect,
to be placed again by hand at a start of turn (the Start of turn tab has a button for it, see Marker placement).
  A building dropped by hand on a Great Person is not automated.
- The vote undo and take-back restore the replaced piece exactly; board Undo cannot undo the removal alone. Known gap: a
  take-back restores the old piece even if another was placed there by hand since.
- **City Walls** (p. 17, Masonry, 7 production) flip the city marker to its walled side, one per city; the +4 counts in a
  battle for the city. There is no take-back by removal; the vote undo flips back.

**Figures and units**

- Figures go in the outskirts, never a centre or city-state except held ones, water only with Sailing, Steam Power or
  Flight, within stacking. A scout is not offered a blockaded square; an army is, with a note that the outcome is manual.
  Hut and village squares are never offered (human).
- **Held city-states** (W&W p. 9, human, #319): a city-state the player holds is part of their capital's outskirts, so the
  capital may build a figure on it (other cities, buildings and wonders may not), and its printed trade and production count
  for the capital. There is no base +1 trade per city-state.
  On Devote, City-state 2 adds 3 culture and City-state 4 adds 1. On Harvest, City-state 5 offers one available market
  resource of the player's choice (human ruling for the sheet's "Random Resource"). Its icon counts as one resource
  square for the Indians. The marker replaces the terrain. A scout left there by default counts the marker only once. Sending the square
  to another city transfers the icons to that city under the usual scout rule. Without a marked capital the usual
  scout fallback still applies.
- **The metropolis is the capital** (human, #319): only the capital can grow into one.
- **Navy** (#354; human; rulings 186-189): with Navy revealed, an army built by a city action may go in the outskirts of any
  own city with a Shipyard; the building city pays and uses its action. Water still needs Sailing, Steam Power or Flight,
  and a capital's held city-states count as its outskirts here too (rulings 39, 188). Ruling 189 (an army may be placed on
  enemy figures and a battle follows, except on an enemy-held Shipyard square) is applied only to squares reached through
  another city; the battle stays manual. **House rule** (human): a Military Dock counts as a Shipyard.
- A unit card is drawn hidden into the hand; the public line names only the type. Undo returns it and reshuffles that deck
  so the next card is unknown (human); a build, undo, build may draw differently, which is accepted.
- **Reposition a built figure** (human): while that City Management is open, an army or scout a Build placed can be moved
  free to another legal square of the same city, unless it has travelled, been dragged off or been used by a later action.
  The build stays one action and its undo still removes the figure; a public line names the move.

**Other city actions**

- **Start a Building Program** (W&W p. 7): a free city action in open City Management, one marker per city; its undo is
  refused while the marker is used.
- **Upgrade** (p. 22) automatically flips matching buildings in all the player's cities on first tech reveal, including
  simultaneous Research. Each family gets its own free assisted action and Undo vote. Removing the tech alone leaves the
  board unchanged. The button still handles manual placements and older games in any phase. City outskirts determine
  eligibility independently of `placedBy`. A flip in either direction keeps the building's stack position or moves it
  below the lowest figure on its square if needed. Known gaps include overlapping outskirts (the first upgrade wins)
  and the record's phase reading City Management when every phase is done.

Source: `engine/src/build-options.ts`, `build-reposition.ts`, `city-actions.ts`, `assisted-core.ts`
(`extraCityActionFor`), `building-data.ts`, `wonder-data.ts`, `assisted.ts`, `web/src/views/BuildPicker.tsx`.

## Devote to the Arts and Harvest

City actions on the assisted contract, reading only the board.

- **Icon data:** resource icons and natural-wonder culture in `engine/data/tile-icons.json` are read by eye from the tile
  images (base p. 7 key), unchecked against a printed list; manual paths remain. A tile with no entry is unknown, not empty.
- **Devote** (p. 17; metropolis base 2 from F&F): 1 culture (2 for a metropolis) plus each outskirts square's culture from a
  building (the human's table), a wonder (1/2/3 by era, also when obsolete) or a Great Person marker, each replacing printed
  icons, else a natural wonder icon. Enemy-occupied squares give nothing. Civ, government, tech and card effects are not
  counted, and the panel names them. The player may type another number, logged against the estimate.
- **Urban Development** (the human's reading): +2 culture when the outskirts hold at least two different kinds of buildings
  or wonders (two Temples count once, a wonder always counts, Great Persons and blockaded squares do not). Only a revealed
  policy counts, none under Anarchy (human). Its production half uses the same condition (see "City production").
- **Indians:** +1 culture per outskirts square with an uncovered, unblockaded resource icon.
- **Harvest** (p. 18): one token of a resource whose icon is in the outskirts; blockaded squares give nothing. A resource
  under a building, wonder, Great Person or disaster token is covered (human, also for scouts), and a disaster token also
  covers culture (human). Market supply is as many as players, at most five. Angkor Wat's second harvest is a button
  (see "Wonder effects").
- **Each resource icon once a turn** (human, 2026-12-26), by Feudalism or by a city, also not by two cities
  (`harvest-squares.ts`). Exceptions: the extra action of Ada Lovelace or Supply Drop, taken after the city's first
  action, may take again what any earlier harvest took, and Angkor Wat's second harvest what its own city's took. Atomic Theory's and Monarchy's extra actions are no
  exception. A record keeps every square its choice covered and the player never picks one: a harvest fits while all of
  the turn's harvests can still have an icon each. Tokens placed by hand are not counted.
- **Undo:** Devote is refused when the culture was spent, Harvest when the token left the player's area.

Source: `engine/src/city-gather.ts`, `tile-icons.ts`, `wonder-data.ts`, `great-person-data.ts`,
`web/src/views/CityGather.tsx`.

## Accounts, mail and ratings

- Password reset uses a separate derived signing key and an expiring token; unknown-email responses must not enumerate
  accounts.
- Registration's fixed Writing answer is a spam speed bump, not a security boundary.
- **Sign in in a dialog:** Sign in (top menu or lobby) opens sign-in, register and forgot password in a modal over the
  current page; it does not navigate. After a successful sign-in or registration the dialog closes and the visitor stays
  on the same page and URL, which fetches its data again as the signed-in player. Signing out (or a 401 session
  expiry) likewise keeps the visitor on the current page and URL, except `/admin` and `/profile`, which a signed-out visitor cannot
  see: it goes to the lobby at `/`. `GameView` remounts and scopes its in-flight requests and toast cleanup to `(gameId, viewerId)` (and `LogPanel` invalidates its
  request epoch on unmount) so no private hand, historical revision, draft, or toast leaks across viewer changes. Source:
  `packages/web/src/App.tsx`, `views/LoginView.tsx`, `views/GameView.tsx`, `views/LogPanel.tsx`; tests in `App.test.tsx`,
  `views/LoginView.test.tsx`, `views/ReferenceDialog.test.tsx`, `views/GameView.test.tsx`, and `views/LogPanel.test.tsx`.
- **User profile (#124):** Private authenticated `/profile` page with four sections: `Public` (avatar, optional display name,
  bio), `Settings` (per-browser theme, page width, and floating chat), `Notifications` (`disableEmail` and opt-in public
  new-game emails), and `Credentials` (self-service username, email, and password updates). Avatar binaries live in a
  separate `player_avatar` table (`0012_user_profile.sql`, PNG/JPEG/WebP up to 100 KB, default `/items/Spy.png`, served with
  `nosniff` and `default-src 'none'` CSP) so normal player queries never read image blobs. Wrong current password returns
  `403 INVALID_PASSWORD` (never `401`) so typos do not sign the user out. Lobby and in-game views continue showing
  canonical `username`.
- **Renames (#124):** atomic and case-insensitively unique (`Repository.renamePlayer`), `'admin'` reserved for
  non-admins, and registration takes the same limits as a rename (one line, at most 80 characters). A name given up
  stays with the account that had it (`former_username`): standings and reputation lists are read by name, so nobody
  else may register or take it; its owner may take it back. A game stores names, and the engine's `renameSeats` changes
  all of them together (seats, turns, public turns, turn starters, log and board-history actor, winner). Every write
  through `applyToGame` saves the current names, read before anything is saved, so a new line, turn or winner never uses
  an old name; reads of a game not written since show them without saving. Wording of log and chat lines already written
  is left as it was, and a seat's hidden techs and policies stay numbered under the name it had first (`numberName`), so
  a card keeps its number. Source: `engine/src/rename-seats.ts`, `server/src/context.ts`; tests in
  `rename-seats.test.ts`, `profile.test.ts`.
- **Password change ends sessions (#124):** a change or a reset raises `player.session_version`, which every token
  carries; the profile route answers with a new token so the player changing it stays signed in. A reset request for an
  address several accounts carry sends one mail with a named link for each.
- **New-game mail (#124)** (human 2026-12-25): opt-in, off by default. Creating a public game emails those who
  turned it on (`notifications.gameCreated`), within `NEW_GAME_REQUEST_BUDGET = 5` provider requests to stay under
  Cloudflare Workers' subrequest limit. Private games only mail their invitees.
- **Queued broadcast:** 50 a day by default, at most 300 (human). Above what the default provider allows, the rest needs
  the mail failover's other provider.
- **News** (human 2026-12-23): `/news` is public and shows every email sent to all players as a post. A direct send is
  stored in the `broadcast` table as `done` with `per_run` 0, so it is not a queue. A queued one appears as soon as it
  is queued, and goes away if cancelled before any mail is out; the same subject and text sent again is one post. Direct sends from before this were not stored.
  A direct send has a "Publish on the News page" box, off by default when addresses are skipped; a queued mail is
  always published.
- **Top menu** (human 2026-12-23): from 1000px the links are spread across the top bar (Docs, Help, Actions and the
  account are drop-downs); narrower screens have the hamburger, grouped Play, Read and Account. Both include the user's
  avatar and a `Profile` link alongside the theme toggle. The newest news post is also shown under the lobby chat on the
  front page.
- **Admin email opt-in** (human 2026-12-23): the user list has "Receives email" per player. Turning it on asks first, as
  the player may have unsubscribed. An already queued mail keeps the recipients it was queued with.
- **Admin page** (issue #484): tabs Users (accounts, reputation), Email (write, mail provider) and Games (house rules,
  clean up), one section at a time. A section loads when first opened and stays mounted, so drafts survive a tab change.
  One email form serves both ways of sending; "Over several days" is chosen first, "Now" skips the queue.
- Idle-turn reminders target a holder waiting over 72 hours, once per unchanged activity version; opening the game does not
  reset activity.
- **Mail failover (#384):** Resend and Mailjet both send through one mailer. Per call it follows the admin's default
  provider and daily limit (UTC day, stored counter): the default's room is reserved atomically before sending and given
  back on failure, and a batch crossing the limit is split between the providers. The other provider has no limit in the
  app.
  - A 429 always retries that call with the other provider, but only a 429 that names a quota fills the default's count for
    the day; a plain rate limit does not. If the counter cannot be read, mail goes with Resend, uncounted.
  - A partly accepted batch is deliberately not a mail error: notifications treat it as uncertain and do not resend, so
    nobody is mailed twice. When the default provider's part of a split batch is partial, the other part is not tried.
  - The admin settings route reports only which providers are configured, never a key.
- Historical ratings use conservative available evidence; current results use board culture position and coins. Display
  scaling by 100 does not change the stored rating.

Source: `packages/server/src/auth.ts`, `routes/auth.ts`, `notifications.ts`, `turn-reminders.ts`, `mail.ts`,
`mail-failover.ts`, `store/rating.ts`.

### Caching and new deploys

- Content-hashed `/assets/` files are cached for a year; `index.html` keeps the host default (`max-age=0, must-revalidate`).
- The build writes a build id and `/version.json`; the page offers, never forces, a reload when the deployed id differs.
- **Pages are read at `https://www.playciv.app`** (human, 2027-01-02): a browser stores the games played on the device and
  the session apart for each address, and Chrome shows both as `playciv.app`. A page opened at `playciv.app`, or over
  http, is sent there with a 302; the API and a page's own files are not. Games saved on the device at `playciv.app` are
  not moved. A Cloudflare rule sending `www` the other way would make a loop. Regression: `worker/test/redirect.test.ts`.
- Unverified until deployed: that `_headers` applies to the Worker's asset responses.
- In development the web app imports the engine from `packages/engine/dist`; engine changes need
  `pnpm --filter @civ/engine build` (or `tsc --watch`) and a reload.

## Private games and board area colour (#347, #348)

- A game created with invitations is private: only the creator and the invited accounts may join, a withdrawn player's seat
  included, and the invite list cannot be changed afterwards. A game without an invite list is public, so older games need
  no migration.
- The creator must name exactly one fewer distinct, existing, enabled account than the number of players, since fewer would
  leave a game that never starts. A malformed list is an error, never a quietly public game. Each invitee of a turn-based game is mailed the game
  link once, without the per-game hold. The invite field's search returns usernames only.
- A private game stays listed for everyone, without a Join button for those not invited. Anyone with the link can still
  spectate, and a finished game still counts in the highscore; the invitation only controls who may play.
- **In-game Join (#430):** `PlayerView` projects `private`, `mayJoin`, and `availableColors` (derived via shared engine helpers
  `mayJoinGame` and `availablePlayerColors`, never exposing `invitedPlayerIds`), so an invited or public viewer inside an
  active open game gets a green outlined **Join** button (`small good`) immediately after the Auto-refresh switch in `GameView`,
  opening the shared `JoinGameDialog` color picker and transitioning into the game in place. Signed-out visitors on an open
  public game see **Sign in to join** in the same slot (hidden on private games), and joinability is judged from the live view
  with the button disabled while replaying. Both `availablePlayerColors` and `joinGame` lock a replacement seat to a withdrawn
  player's color once the game has started (`gameHasStarted`) or while the withdrawn hand carries color-bound state (a revealed
  civilization or any board piece it placed: the leader marker and the culture track are found by color); before the start, and
  with a pristine hand, any untaken color may be chosen (`withdrawnSeatLocksColor`). Withdrawn seats store `gameCreator: false`
  and a replacement never inherits the creator role, so a creator's withdrawal cannot leave two creators.
  A replacement also never inherits the withdrawn player's private note (`gamenote`); it takes over the cards, not the notes.
- On the board, a player's area is filled with their colour and the shared Wonders area with the wonder accent, in every
  theme.

## House rules (#402)

- In Live, House rules offers “Every exploration: choose 1 of 2 tiles” under “Automated by the game”.
  The server accepts `{ automation: 'tileChoice' }` in `houseRules` and supplies the public wording. Only this
  identifier enables the behavior described under “Tile choice” above. The Join dialog and game show the
  automation label. The rule uses the same duplicate checks, usage tracking and creation-time snapshot as other rules.
- Catalog and custom house rules are a title (1-60 characters) and a description (1-500), any number of them (human: no limit).
  They are fixed when the game is created and nothing edits them afterwards (human). A rule has no effect in the engine
  unless it carries an `automation` identifier.
- Eight catalog rules are enforced (#477; the rules are the human's, the edge cases below that the issue does not
  name are the implementation's): No Tile 13, No Relics, City next to city state, Nerf Spain, No Marie Curie, Free
  building, Nerf Arabs and Indian starting tech. The server stamps `automation` when one is picked by its catalog id
  and words it from the engine (`AUTOMATED_CATALOG_RULES`), whatever the stored catalog text says; an admin can hide
  or move them but not edit their text, so the accepted text cannot disagree with the game. No other catalog rule
  can be given that wording, and a text-only one already stored with it is not offered while the enforced one is.
  Games created before this keep the rules as text only, and an own rule with the same wording is text only too.
  - No Tile 13 and No Relics leave exploration tiles 13, and 15, 16, 17, 22 and 23, out of the deck. No Marie Curie
    leaves her out. Cards are numbered and shuffled first, so the seed gives the rest unchanged.
  - City next to city state: founding is allowed beside city-states, and each one around the new city is disbanded for
    3 culture, as one on its square already is. Undo stands them up again, and the board Undo cannot then step back past
    it (in every game, rule or not). Growing into a metropolis is unchanged.
  - Nerf Spain: the Spanish exploration credit can be spent only in the capital.
  - Nerf Arabs: two different random resources from those in supply (issue #477 says random; the old catalog text said
    "optional"). They are seeded from the game's secret, so undoing and repeating the reveal gives the same two.
  - Indian starting tech: Mysticism replaces Agriculture; the starting metropolis is unchanged.
  - Free building: each revealed tech that unlocks a building without a star gives that building once, unpaid, on a
    square the player picks with Build's placement rules (or its upgrade once that is unlocked). The starting tech gives
    none (implementation's reading of "learns"), and neither does a hidden tech. The credit waits until used. A tech whose free building stands cannot be
    removed until the build is undone, or a player could swap techs and collect a second building.
    Navy and Military Science unlock only starred buildings. Old free builds from either tech can still be undone
    by vote, without granting a new credit.
- Joining is the acceptance (human; the BoardGameArena model): the Join dialog shows the rules with "By joining you
  accept these rules.", there is no checkbox and nothing about acceptance is stored. A View button beside Join, also for
  signed-out visitors, shows them without joining. The games table lost its Type column (every game is Wisdom and
  Warfare); a Rules column with an icon and a chip took its place, "Standard" meaning no rules.
- A creator picks rules from a catalog the admin manages (`house_rule_catalog`, seeded by migration 0009, edited in the
  admin panel) and writes their own. A catalog rule is copied into the game, so editing or disabling it later never
  changes a game that has it. A game cannot list the same rule twice, compared on title and description folded for case
  and spacing, a catalog rule and an own rule included. Control, zero-width and bidirectional characters are removed from
  rule text when it is stored, and two catalog entries cannot have the same text. Only a catalog rule's web addresses are
  shown as links; a player's own text never is, since it is public and unreviewed.
- Every rule used is stored with the raw text typed (`house_rule_use`, one row per rule per game, kept when a game is
  deleted) and counted, catalog or own. `normalized_key` groups identical text; `cluster_id` is left empty for a later
  pass by the human that groups similar wording with a language model. The admin panel lists the most used texts but
  nothing is promoted to the catalog by itself (human).
- Source: `packages/engine/src/state.ts` (`HouseRule`), `packages/server/src/routes/games.ts` (`readHouseRules`),
  `store/house-rules.ts`, `packages/worker/migrations/0009_house_rules.sql`, `packages/web/src/views/HouseRules*.tsx`.

## Games list numbers and end time

- `#` is a game's own number: its place in the order the games were created (the oldest is 1), counted over every listed
  game, so it does not change with the filter, the sort or the tab. It is sortable and opens descending, so the newest
  game is one click away (human). The old client showed the row's position.
- The Finished tab has a **Finished** column, sortable and opening with the latest first (human). A game has no stored end
  time: the list takes the newest time in its log, whose last line is the one that ends it (`finishedAtOf` in
  `packages/server/src/routes/games.ts`). A game that ended before log lines were stamped has none and shows a blank cell.

## Site menu and Docs references (#428)

- The hamburger menu's **Docs** submenu (alongside **Rules**) holds **Great persons**, **Culture cards**, **Wonders**,
  and **Huts & villages** (`GreatPersonsDialog`, `CultureCardsDialog`, `WondersDialog`, `HutsVillagesDialog`).
- Great persons, Culture cards, and Wonders are text-only reference dialogs; **Huts & villages** tabs across Huts,
  Villages, and City-states with token artwork from `/items/` (`ReferenceCard` `imageSize="token"`) and rulebook text
  from Base p. 20, *Fame and Fortune* p. 7, and *Wisdom and Warfare* pp. 9–10, 12.
- All four dialogs read only static deck catalogues (`GREAT_PERSON_REFERENCE`, `CULTURE_EVENT_REFERENCE`,
  `WONDER_REFERENCE`, `HUT_REFERENCE`, `VILLAGE_REFERENCE`, `CITY_STATE_REFERENCE`) exported from
  `packages/engine/src/create-game.ts` (backed by `packages/engine/src/data/`) and the engine's `WONDER_DATA` table
  (so Angkor Wat displays its corrected 15-hammer Theology discount); they take no game state or player props. Live
  `HutItem.description` and `VillageItem.description` remain `null`.
- Source: `packages/engine/src/data/`, `packages/engine/src/gamedata.ts`, `packages/engine/src/create-game.ts`,
  `packages/web/src/views/Navigation.tsx`, `CultureCardsDialog.tsx`, `WondersDialog.tsx`, `HutsVillagesDialog.tsx`,
  `ReferenceCard.tsx`.

## Expected game pace (#448)

- A game may carry an optional expected play pace (`relaxed`, `moderate`, `fast`), fixed at creation with no
  enforced timers or clock mechanics. Both existing migrated games (including any with an unknown value) and newly
  created games default to `null` (unspecified).
- Descriptions: `relaxed` ("~1 phase per day or a few moves per week"), `moderate` ("~1–2 rounds per day"), and `fast`
  ("Multiple rounds per day (finish in a few days)").
- Icons are unit-ring SVG medallions mirroring the board game's unit rings: 1 upward chevron (Artillery green),
  2 upward chevrons (Mounted blue), and 3 upward chevrons (Infantry red).
- Shown as public metadata in: the New game form (`Expected pace` select defaulting to `Not specified`, with a `?` help
  dialog listing all tiers), the games table inside the `Rules` column (header unchanged) on both Active and Finished
  tabs and under the name on narrow screens (`<= 600px`), with the tier's name beside the medallion (touch screens
  show no tooltip), the Join dialog (both lobby and in-game, which also now shows
  `houseRules`), and the game header next to the game name.
- Source: `packages/engine/src/game-pace.ts`, `packages/engine/src/state.ts` (`GameState.pace`, `PlayerView.pace`),
  `packages/server/src/routes/games.ts` (`readPace`), `packages/web/src/views/PaceBadge.tsx`.

## Live games (#473)

- **A separate kind of game.** `GameState.live` is fixed at creation and absent on a turn-based game, whose state and views
  carry no live field at all. Live and turn-based games are listed on separate pages (`/live`, `/turn-based`); `/` is a
  front page with the two choices, who is online and the running live games.
- **No name** (human 2026-12-22, as on Board Game Arena): the form asks for none. The server names a live table
  "<host>'s game", with a number when that is taken. Turn-based games are still named by their creator.
- **Phone layout** (human 2026-12-22, mobile first): up to 600 px a live table in the lobby is a card with its
  buttons last and no header row, so there is no sorting there. The turn-based lobby keeps its table.
- **An idle unstarted table lasts an hour** (human 2026-12-23): one that has not started, and where nothing has happened
  for 60 minutes (no join, ready press, other log line or chat message; an open page is not activity), is
  deleted, by a cron every ten minutes on Cloudflare and a timer on the Node server. A running ready check finishes
  first, started games are never touched, and nobody is mailed. A missed ready check still counts for reputation.
  A page open on the deleted table says it is gone and links to the live games. `table-expiry`, `scheduled` and
  `GameView` tests.
- **Age in the lists** (human 2026-12-23): running games, live and turn-based, say how long ago they were created
  ("2 min ago"), with the date and time in the tooltip; finished games keep the date. The age follows the server's clock, taken from the
  `Date` header. `timeAgo`, `serverClock` and `HomeView` tests.
- **Ready check.** A live game does not start when the last seat is taken. Everybody has 60 seconds to confirm; after the
  deadline the silent players lose their seats and the table is open again (the creator keeps it when nobody answered).
  Nothing runs on a timer: any signed-in client may ask to expire a check, and a join expires a stale one first. A seat
  holding nothing is dropped, one holding cards waits for a successor like any withdrawn seat.
- **The host may refuse a player** (human 2026-12-22, for bad reputation) until the game starts, in the ready check or
  before the table is full. The seat is freed as after a missed ready check, but costs no reputation. That account cannot
  take a seat at that table again: its view says so (`refusedYou`, `mayJoin: false`), and nobody else is told who was
  refused: the public line only says that the player is no longer at the table, and the history records it as "System", not
  under the host's name. There is no separate accept: the game cannot start until the host presses ready. The host keeps the usual 60
  seconds to do either. `live-games` and `LivePanel` tests.
- **Ending needs everybody** (human 2026-12-21: the creator must not be able to end the game and declare themself the winner). A
  military victory is the exception: it ends the game at once (see "Victories"). Once a live game has started, any player may
  propose ending it, with or without a winner; it ends when every player agrees, and one vote against closes the proposal.
  Withdrawing is refused (leaving is its own action), also after the end, and deleting is for an admin who is not playing. Such
  an admin may also end it; a playing admin has no more say than the others. Admin means the account's role, never its name. An
  answer to an end proposal names the winner it saw, so it cannot land on a proposal that replaced it. Deleting a live table
  that has not started is refused if it changed since it was read. Before the start the creator may call the table off, without
  a winner. Turn-based games are unchanged.
- **Votes, clocks and kicks are not gameplay.** A cancellation rewind keeps the current ready check, end vote, clock and
  kick, so time is never given back.
- **Clock** (#473, "Express 60+1" from #433): chosen at creation, a starting bank plus time for each phase a player marks
  done for the first time; default 60 min + 1 min. Only the player the game waits for spends time: whoever has to answer
  about a cancelled action, else the side to act in a battle (the barbarians' controller for them), else the turn holder.
  It lives in `GameState` so it is saved with the action under the same `rev` guard, and `applyToGame` charges it.
- **No pause** (human 2026-12-22): the clocks of a live game cannot be stopped, not even when everybody agrees.
- **A phase marked ahead** of the table gives its time when the table reaches that turn, not before.
- **Kick:** nothing happens at 0:00. Another player may then start a 30-second countdown, called off when the game stops
  waiting for that same thing (the late player ends the phase or battle turn). If they take that back themselves within two
  minutes while still out of time, the same countdown goes on where it stopped. There is no timer: the countdown is
  completed by a player's client or by the next request that would change the game, which is then refused. A private note
  changes no game, so it is still saved after the deadline and leaves the countdown to whatever comes next.
- **In a battle** the sides are waited for in turn, so the same wait comes round again. When the other side's move
  brings it back, the called-off kick is forgotten; only the late player's own take-back resumes it.
- **A lost game** (human 2026-12-21): a completed kick, or leaving a started live game, ends it at once. That player loses
  and all the others win: each gets a highscore win, and in the rating they share first place with the loser behind them.
  `winners` and `forfeit` record it; `winner` holds the names joined for display. Continuing to play is a later step.
- **The computer takes over a leaver** (human 2027-01-01, issue #522): the leaver loses and every other player wins, as
  before, and the play goes on in a new **unrated** copy of the finished game with the computer in the leaver's seat, all
  its cards and pieces included. The finished game keeps the result, so rating, highscore and reputation are untouched.
  Players who see it end are taken to the copy; later it has a "Play on" button. The leaver is not in the copy. Only
  leaving does this, not a kick, and only once: a second leaver ends the copy. 2 to 5 players, though the computer was
  built and trained for two; it does not trade or talk. In the copy it cannot be kicked, needs no say in ending the
  game, answers an open tile choice by taking the first tile, and moves only while a player has the page open. It plays
  under the computer rules: a culture, tech or economic victory ends the game by itself, when the turn is over. One that
  somebody still there had already reached in the live game counts in the copy: the current turn is played out and the
  winner decided then; the leaver's own does not pass to the computer, which reaches it itself if it loses and regains it (a 15th coin, say). "Play on" is offered only once the copy is found, so
  a copy that failed to save gives no dead button. Earlier turns and their saved
  games stay with the finished game, so nothing from before the takeover can be cancelled in the copy. The engine,
  `live-takeover`, `live-games`, `LivePanel` and `takeover` tests.
- **Presence** is one row per player, written by a heartbeat every two minutes while the page is visible (each is a
  database write, and the Free plan counts them); a player counts as online for 300 seconds. "In the lobby" means on `/live` or at a live table that has not started. Signed-out visitors are
  not counted, and only the two totals are public, never names.
- **Refresh** (kept low for the Workers Free plan): a live game is polled regardless of the auto-refresh switch, every
  3 seconds, every 5 after 30 quiet seconds, every 10 after 2 quiet minutes and every 15 while the page is hidden. It
  stays at 3 during a ready check or kick countdown, and for the player whose running clock has a minute or less, until it
  has been out for five minutes. A change,
  or showing the page again, makes it fast again. The live lobby is refreshed every 10 seconds and the front page every 20.
  A hidden turn-based game is not polled; it is checked when shown again. The chat timeline is not polled on a hidden page
  either, and a line announced to a hidden page is fetched when it is shown. The server sends its own time with a live view, and the page measures the difference when the view arrives, so
  the countdown ignores the device clock. The live lobby fetches the whole list when a running table drops out of it.
- **Sockets** (human 2026-12-22): a live game page keeps a WebSocket to `/api/games/:id/socket`. Every saved change to
  a live game (not a private note) sends `{ "type": "changed", "rev": n }`, and every new chat, order or done row of its
  timeline sends `{ "type": "chat" }`. Nothing else travels: the page then asks as before, so no hidden information goes
  this way and no sign-in is needed. While the socket is open the chat timeline too is asked for only every 60 seconds
  (every 10 without one, or after a failed load), and
  the page checks only every 60 seconds (10 when urgent); without one it polls as above. A socket layer that fails never
  fails the action, and an action waits at most 1 second for each announcement. A change that fails to load is asked for
  again at the pace used without a socket; one announced while the page's own action is out waits for that action's reload. Only a live game
  that is on has sockets, and one that says anything but a ping is closed. On Cloudflare each game has a Durable Object (`GameRoom`, SQLite class, hibernating sockets, so it
  stays on the Free plan); the Node server does the same with `ws`. At most 100 sockets a game. Turn-based games and the
  lobby still poll. The first deploy creates the Durable Object class (migration `v1` in `wrangler.jsonc`).
  `live-socket`, `liveSocket`, `polling` and `GameView` tests.
- **No game mail at the table** (human 2026-12-23): a live game sends no game email at all: no invitation,
  join, "your turn", battle turn, chat, Great Person kill vote, game ended or deleted mail, and no daily
  reminder. Password reset and admin mail to all players are account mail and are unchanged.
- **Alerts:** a seated player is told by a short tone and a mark in the tab title when the ready check waits for them,
  when the game waits for them (the running clock) and when they are being kicked. The ready check and the kick are
  repeated until answered. What is already so when the page opens makes no sound at once.
  The turn tone also sounds when the player's own action hands them the turn. Sound is on unless switched
  off, per browser, and the switch says when the browser has not allowed it yet.
- **Reputation** (human 2026-12-22, "inspired by Board Game Arena", their news article 304): a percentage, 100 is
  "Perfect", only from live rated games. Events are stored and the score worked out from them. Start 75; finished +1;
  finished after the clock had ever run out 0; missed ready check -4; left or kicked -10, the first ever 0, -20 within 30
  days of the previous one. A vote to end without a winner records nothing. Unlike BGA, penalties count in full for 180
  days, half until 365, then not at all (#473), and there are no thumbs. "New" until the first event. A host may ask for
  50, 65, 75, 80 or 90 to join; a new player counts as 75; a missed ready check is dated at its deadline, however late
  somebody sees it; the host is not held to it. An admin can remove an event.
  Recording never fails a game action. The FAQ tells players the same. `reputation` and `ReputationBadge` tests.
  It is shown where one chooses whom to play with (lobby, waiting table, ready check), not on the clocks during play
  (human 2026-12-22).
- **Small things on the game page:** the chips that say what each player has done are left out while the game waits for
  players (they all read "Done"), and the replay bar says "Live" once, with the button only while looking at the past.
  `GameView` tests.
- **Editor formatting bar:** Crepe's top bar never redrew after rendering once while read-only, which every action causes.
  `patches/@milkdown__crepe@7.22.1.patch` fixes it; keep it when upgrading Crepe unless `MarkdownEditor.topbar` passes
  without it.
- **House rule, not FFG:** none of this changes a game rule.

Source: `packages/engine/src/clock.ts`, `actions/live.ts`, `packages/server/src/routes/live.ts`, `packages/web/src/views/LivePanel.tsx`,
`views/HomeView.tsx`, `lib/presence.ts`, `lib/reputation.ts`, `views/ReputationBadge.tsx`, `engine/src/reputation.ts`, `server/src/reputation.ts`, `lib/polling.ts`, `lib/liveSocket.ts`, `server/src/live-changes.ts`, `live-node.ts`, `worker/src/game-room.ts`, `lib/alertSound.ts`, `lib/liveAlerts.ts`; tests named `polling`, `liveAlerts`, `AlertSoundSwitch`, `live-games`, `live-clock`, `LivePanel` and `HomeView`.

## Web bundle

- **Pages downloaded when opened:** the game, admin and FAQ pages are separate files (`views/LazyPages.tsx`), so the
  front page does not wait for the board; before, one file passed Vite's 500 kB warning. "Loading …" shows while one
  arrives. If it cannot (a new build removed the old files, or the connection dropped), the page says so and offers a
  reload instead of going blank.
- **Styles stay in one file, in a fixed order** (`pageStyles.ts`): a style sheet that came with its page would apply
  after the site's rules instead of before. Add a new style sheet to that list; `pageStyles.test.ts` fails otherwise.

## Computer opponent

Asked for by the human (issue #195, 2026-12-25): one person against the computer, turn-based.

- **The lobby only offers the game on the device** (the human, 2027-01-01): its own "Play against the computer" panel
  below New game, and no saving to the account, so a game does not follow the player to another device. The panel says
  so, and a `?` beside the game's badge explains it. The server still accepts and plays the games already made there.
- **Your hand comes forward when a civilization is to be chosen** (the human, 2027-01-01), in every game: its tab is
  selected, or it is opened, over what was remembered, also while the person is on another tab. The page does not
  scroll, and looking at an earlier revision changes nothing.
- **It can be played on the device** (issue #506, the human, 2026-12-30: wanted, also for a coming mobile app): "Play on
  this device" (the button's name then) runs the server's own app in a Web Worker (`web/src/local/`), one repository for each game, saved in
  IndexedDB after every request that changes something. `api.ts` sends a request for such a game there, so every screen is
  the same as for a hosted game, and the computer's thinking stops neither the page nor the Cloudflare CPU limit. The
  server is never told of the game. A version number on the saved record keeps two tabs from writing over each other.
- **The site installs and plays offline** (#506, the human, 2026-12-30). The download is a button, never automatic: the
  pictures are most of its 83 MB. `public/sw.js` answers only from that download, so without one nothing changes; a page
  comes from the network first. A start without a connection shows who was signed in last, which gives no access.
- **A game on this device can be handed over** (the human, 2026-12-30): "Save game for feedback" saves the data to a file,
  in the form of the server's data file, so it opens with `DATA_FILE`. It holds the computer's hidden cards: the game is
  the player's own, unrated, and already in their browser.
- **The person can follow what it does** (issue #512, the human, 2026-12-30): five speeds from very slow to instant,
  kept in the browser, with Normal (1.5 s before each move) the default and Instant the old behaviour. Below Instant the
  pieces the computer moved or placed are ringed, and each of its lines from the public history is a popup that stays
  longer the slower the speed (10, 7, 5 or 3 s). In a game against the computer the log stands above the board, with
  Back, Forward and Live inside it and its lines in a box of one height, in place of the history bar. It can be
  minimized, as every panel can. Nothing scrolls the page or the map by itself (the human, 2026-12-30).
- **Water it may only cross is never its goal** (the human, 2026-12-30): the computer plans its routes by the movement
  rules' water rule. It had treated Navigation as Sailing, and researched it for Atlantis on a water square. It still does
  not check that the water is narrow enough to cross in one move.
- **It cannot cheat.** Before each decision `imagine` replaces everything the computer's seat cannot see (the opponent's hidden
  cards, techs and policies, which units they drew for a battle, the order of the decks, private notes, orders and log lines, the
  seed) with a guess shuffled from the same pool, seeded by public facts only. Everything after that sees the guess and never the
  real game. Tests change the hidden parts and expect the same decision.
- **It gets no rules of its own.** A `ComputerMove` names an existing reducer and its input. A move the real game refuses because
  the guess was wrong is replaced by the simplest legal one, such as ending the phase.
- **How it decides:** each legal move of the phase is tried on the imagined game, `evaluate` scores where it leads, and the best
  one is made if it beats leaving it; otherwise the phase ends. Distances to huts, villages, city sites and enemy cities stand in
  for later turns. Battles are searched properly (alpha-beta over eight imagined hands).
- **It takes a win it can reach** (human, 2026-12-26; `finish.ts`): close to an Economic or Culture Victory it tries up to three
  moves in a row of the phase for one that wins, such as devoting to the arts and then advancing on the culture track (easy
  tries far fewer), and it researches Space Flight as soon as it may.
- **It holds back an opponent who is about to win:** `nearnessToVictory` rises steeply as their coins, culture marker or level 4
  techs near the end. The `threat` weight counts it against the computer, and their capital is worth more to reach. Where
  `victoryInReach` says their next turn may win (13 coins, two culture steps short, or room and trade for Space Flight), what
  can reach them counts several times over (2026-12-30).
- **It defends with what it builds** (2026-12-30): where something is at risk already, a build is scored with the change in
  `replyRisk`, like a figure's move, so units, walls and armies in a threatened city count for what they stop. A capital more
  likely than not to fall counts up to four times a capital that is merely in reach. With this and the planning below, normal
  won 124 of 280 games against the raider, up from 104 without them on the same maps (109 with the defence alone).
- **Levels** (human, 2026-12-26; `level.ts`): easy and normal, chosen when the game is created and kept in
  `GameState.computerLevel`, absent for normal. Normal is the strongest the computer can play: it looks at all its options,
  looks further ahead and counts what the opponent can do in reply. Easy looks at 24 of its options, searches a battle only
  briefly and does neither. Neither sees anything the other does not. A move that fails on the server is made again with less
  thought: full (no look-ahead), then little, then least.
- **It counts the reply to a figure's move** (human, 2026-12-26): a move or exploration is scored less what it newly puts in
  reach of an enemy army (`replyRisk`), so it does not give away a scout for a small gain, and still takes a risk that is
  worth more than it costs. It counts who moves when (the human, 2026-12-26: the other player may move now and again first
  in the next turn): with two moves in a row their armies gather, up to the stacking limit, and then attack, on figures and on
  cities. Against the computer without it, this wins less (90 and 98 of 216 looking ahead, 102 of 224 without, against 106
  and 110 counting one move), which is near the margin of chance; its copy does not attack that way, a person does. Against the raider (`scripts/sparring.ts`,
  2026-12-26) it did not help either: of 280 games the computer without it won 133, with it 123, and counting one move and no
  cities 131.
- **It looks further ahead** (`plan.ts`, effort `deep`): it follows up to three of its best moves up to two moves further, and
  on into its own next phase as if the opponent passed in between (2026-12-30), and makes one only when its line, compared
  with ending the phase at once on each of three guesses of what is hidden (those where the line can be played), ends better
  on average. `replyRisk` is counted where the phase ends, not after that imagined next phase, so a figure is never moved
  into reach on the hope of moving it away again. A move that gains nothing by itself is followed
  only when it spends something of the turn (movement, a city's action, the research), so no free move can be repeated for
  ever. A figure already on its way, and the city-first rule, are decided without planning. Against itself this has not been
  measurably stronger than without: the human asked for it because a person punishes what the computer's copy does not.
- **A tree search exists but no level uses it** (2026-12-30; `search.ts`): each round guesses the hidden part anew and walks
  one tree of moves, the opponent's included, judged by the evaluation. It is deterministic (a number of rounds, no clock) and
  is run by `benchmark:computer --a search`. It gets into a level only when it is shown to play better: on 42 games it won
  20 against the raider and normal 21, at many times the thinking time.
- **Changes are measured on a mirrored match** (human, 2027-01-02; `scripts/mirror.ts`, `benchmark:computer --mirror`): both
  seats play the same civilization, each map tile lies on two squares that mirror each other, with the same in its huts and
  villages, and every seed gives other tiles. A tile with a relic is not dealt, as a relic exists once. Cards drawn into a hand
  are still luck, so a seed is also played with the strategies swapped.
- **A white figure may name its owner** (2027-01-02; `whiteFigureIsOf`): it belongs to its civilization's player, and where two
  players have that civilization, which only the mirrored match does, to the one in its `ownerId`, with a supply of one each.
  No real game sets it on a figure, so nothing changes there. The mirrored match sets it, which lets Russia and Spain play
  themselves.
- **It switches a social policy with Bureaucracy** (human, 2027-01-02): the button and the switch are one move, weighed like
  any other, once in a turn, and the other side of the same card is among the choices.
- **Training per civilization** adjusts a factor on the plain numbers and points on each tech and social policy, within a
  factor of 0.5 to 2 and 12 points (2026-12-30). What no training found, as the Greek opening, stays when a civilization's
  trained numbers are checked and dropped: the check compares the numbers with and without it (2026-12-31).
- **Expansionism** was spelled `Expansionsim` in the card data until 2026-12-30. `migrate.ts` corrects a saved game's copy.
- **It follows a player's advice** (human, 2026-12-26; `strategy.ts`): trade early (a capital with 3, then Agriculture and its
  metropolis, else Expansionism or Organized Religion), a second city in turn 2 and a third in turn 3, Irrigation as the first
  level 2 tech, Metalworking, then Chivalry and Metal Casting (more with incense), less faith in coins that can be looted, a level 3
  tech before the culture steps that cost trade, and more care for defence on the way to a culture victory. Each is something
  `evaluate` values, with its own number in the weights: 0 switches it off, and training tunes it. It is advice, not a rule, so
  a better move elsewhere can outweigh it.
- **Irrigation waits for its city** (human, 2027-01-02; `strategy.ts`): the computer researches it only when the third city
  can be founded at the next Start of Turn, and no longer waits once the whole map is uncovered with no place left. While
  there is a place, another level II tech does not take the only free level II room of the pyramid, so that a level I tech it
  can use is bought meanwhile; the fourth and last room of that row is never reserved. With two cities it sends a figure to a
  third place before it has the tech. This is a rule for research, not a value: a free tech is chosen as before.
  Regression: `computer-irrigation.test.ts`.
- **Trade is saved for a level III tech** (human, 2027-01-02; `strategy.ts`): when the pyramid has room for one and the
  trade in hand pays for it, now or with one more turn's collection, the computer buys no cheaper tech before it has it
  (Irrigation with its city ready excepted) and spends no trade that would put it out of reach: not on a hurried building,
  unit, figure or wonder, a culture step or an ability. It does spend it when someone is about to win, on a culture step
  once it owns a level III tech, and on what makes it much safer (by more than an army is worth; the easy computer does
  not look at danger, so it does not). Its scoring also
  counts a level III tech one collection away, so that gaining trade is not marked down. This applies to every level III
  tech the pyramid has room for, not only the first. Regression: `computer-saving.test.ts`.
- **While a city is missing in turns 1 to 3, its armies move before its scout** (`citiesFirst`): first what an army can
  uncover (human, 2026-12-30: there may be a better place under it, and a second city early matters much). An army that can
  open a tile does, else one army steps to where it can and opens it. Only then does a scout that can reach a place for a
  city go there and stay; otherwise the armies move first. Exploring and the step to it are made even when they score below
  staying, unlike the advice above. A value cannot say this, as it is about order. It too is off when `earlyCity` is 0.
- **The computer says when it learns nothing**: ending Research without a tech logs "chose no research", as for a person
  (human, 2026-12-30: the empty log looked like a tech that was never revealed).
- **It goes on with a figure it has started**, while that still gains something, before it moves another, which would end
  the first one's move.
- **It gives back a policy when a lost city leaves it one too many** (W&W p. 10), the one it values least.
- **A Great Person goes on the map at once** (human, 2026-12-26), on the empty square the evaluation likes best; nothing is
  destroyed for it. One there was no square for, or that a building of its own has pushed off again, waits for a Start of Turn,
  as the rule says. Where it may choose between Great Persons it keeps a General.
- **Incense counts for the advised techs only when a city has it beside it**, never a token in hand: the techs would lose value
  when the token was spent, and the computer would hoard it.
- **Its chance in a battle** (`winChance`) is fitted to 178,000 battles it played out against itself, not a rule of the game.
- **A resource in hand is worth a little** (human, 2026-12-26; the `resource` weight, one for each kind of token). Without
  it a harvest scored the same as doing nothing, so the computer never used Feudalism. Keep it small, so that spending the
  token still pays. Test: `computer-governments.test.ts`.
- **It values things differently with each civilization** (human, 2026-12-26). `data/computer-civilizations.json` holds, by
  civilization, a factor on some of the plain numbers and points added to the tables; `weightsFor` applies them for the
  civilization the computer plays. They started from what each card says, and `pnpm train:computer --civilizations`
  checks and trains them on pairs of the same game, so they are estimates, not rules.
- **The Greeks open with Rationalism** (human, 2026-12-26): the capital goes where setup gives 4 trade, the policy is
  Rationalism, and in the first Start of Turn, after Democracy's 2 trade, its free tech is Horseback Riding, for the movement of
  3 that gets a second city out, or Agriculture when that cannot be had (`keptToOpening`, `openingMove`; the `opening` entry in
  `data/computer-civilizations.json`). It buys nothing more with Rationalism (`withoutLaterRationalism`). On 200 deals it won as
  often as without the opening (135 to 132), so it is the player's start, not a proven gain.
- **Measured and left out** (human, 2026-12-26: a suggestion that is not good is not implemented). On the same 200 deals: the
  opening for the Egyptians with 6 trade won 92 with Agriculture and 83 with Horseback Riding, against 108 without; saving for a
  level I and a level II tech together at 17 trade, with level III and higher still researched, won 70 for the Greeks and 53
  for the Egyptians (15 and 8 with nothing researched); buying with Rationalism whenever the values liked it won 109 and 68.
- **With three cities it takes no more scouts** (human, 2026-12-26: a spare scout is there to be looted; `wantsNoScout`): it
  builds none, nor takes a free one from the Hanging Gardens or, when something else is offered, from Friendly Barbarians. The
  exception the human named, a scout for a resource or for production, is not made: it could not protect one. Not building one
  won 213 to 187 on 400 deals, a margin luck could give; building as before built one in 315 of 350 such games.
- **Against an opponent racing to a culture or economic victory it goes after them** (the human, 2027-01-01, after winning on
  culture without being attacked): from 7 culture steps or coins on, their figures outside their cities become targets for
  the loot (`raid`; no attack on them had been seen when this was made, and self-play rarely reaches a culture race), and
  units and combat bonus count for more (`arm`). A first marker on the Military-Industrial Complex counts although the
  bonus starts at two, and no marker goes on an investment card that can use no more while another can (a fourth coin went
  on Infrastructure). A city with under 4 production from the terrain of its outskirts counts for less, as a site and once
  founded (`weakCity`). Each weight at 0 switches its piece off. Devoting to the arts is not marked down: its cities
  devoted when they could afford nothing else.
- **It invests in a set order and hunts figures** (the human, 2027-01-01): the Military-Industrial Complex and Endowment
  for the Arts first (`arts` says what a marker on the latter counts as), then Public Education, and Infrastructure only when
  nothing else can use a marker. Any opponent's figures outside their cities draw its armies when it would likely win
  (`attrit`), racing or not: the units they lose make their cities easier to take.
- **A new game against it asks which civilizations to play** (the human, 2027-01-01): the computer's and the person's own,
  each either named or left to the usual draw of two. No civilization card is dealt and the computer does not move until
  the answer (`askCivilizations`, which the page sends; `chooseCivilizations`). A named civilization is dealt alone and
  still chosen by its seat, and the two cannot be the same.
- **It learns only when it is trained**, never from games people play. `pnpm train:computer [minutes]` nudges all the numbers
  of `data/computer-weights.json` at once in paired self-play, and writes the file only when the new version beats the saved one in
  a separate match, with at least 100 seat-swapped pairs counted and no dispatched game stuck. The statistical threshold is
  40 to 1 against luck per exam. The file is reviewed and committed like code.
- **Strategy comparisons are read-only.** `pnpm benchmark:computer` uses the self-play step hook, swaps the complete
  strategies across seats on each seed, and reports turn-limit draws separately from stalls. Unlike the trainer, it
  reports the observed results without a statistical promotion gate and never changes profiles.
- **One move for each request** (`POST /api/games/:id/computer`), asked for by the open page of the person playing, so each move is
  saved, logged and seen. The same position gives the same move and the same work, so the page tells how often the move has
  failed, and each failure takes it one step down (`effortFor`): from what its level thinks (`full`, or `easy`) to a few of
  its options (`little`), then none (`least`: the first legal answer, or the end of the phase). A move too heavy for the
  server cannot hold the game.
- **Unrated, always**, and it mails nobody, daily reminders included: the result says nothing about the person's play against
  people. It cannot be withdrawn from, only ended or deleted. The computer agrees to every undo that can still be carried out, its own
  actions included, votes no to the others, and declines every trade offer.
- A person who takes the name "Computer" makes the computer "The computer": the log tells the two apart by name.

Source: `packages/engine/src/computer/`, `packages/server/src/routes/computer.ts`, `packages/web/src/lib/computerOpponent.ts`; tests
`computer.test.ts`, `computer-strategy.test.ts`, `computer-civilizations.test.ts`, `computer-wins.test.ts`, `computer-openings.test.ts`,
`computer-plan.test.ts`, `computer-level.test.ts`, server `computer-games.test.ts`, web `computerOpponent.test.ts`.
- **Training plays like against like** (human 2026-12-31): civilizations differ greatly in strength, so each training
  game is between two of the same tier, from the two-player win rates on the highscore
  (`packages/engine/data/computer-civilization-tiers.json`). The tiers are updated by hand. The Spanish are in a league of
  their own: the general training leaves them out, and their own training meets the tier below.
- **The computer, Monarchy and Military Science** (human 2026-12-31): it obsoletes a rival's ancient wonder with
  Monarchy, not only kills units, and counts a rival's wonder against itself. It values Military Science higher the more
  Barracks and Shipyards it would upgrade. Incense and Silk are the resources the human rates highest.
- **The computer and Incense** (human 2026-12-30): with Incense beside a city it values Chivalry and Metal Casting for
  the culture they give turn after turn, and Feudalism for feeding them for free. Currency is not aimed for.
- **The computer's battles** (human 2026-12-30): when its opponent has played every unit and has no card, Great
  Person or tech ability to use in the battle, the computer keeps the battle turn and plays on, without waiting for
  their End turn (players without units still get turns otherwise, per the FAQ). It plays Duty and Honor, Nationalism
  and Patriotism before it draws.
- **The computer's cards and Great Persons** (human 2026-12-31): it names the square, figure or building a card needs. A
  card aimed at something is played by rule, not weighed, and kept until a target is worth it (a full culture hand takes
  a lesser one): Defection for a scout about to found or an army that can reach; Drought, Deforestation and Flooding on
  the square that gives a rival city the most, Incense and Silk first; Sabotage for Barracks and the big buildings (when
  it moves last, it comes within reach first, so it strikes before anyone can answer); Roaming Horde for an army or an
  unwalled city; Barbarian Encampment to stop a scout's city, else for an easy village (Code of Laws pays a coin);
  Disoriented and Lost to send an army or scout away. Migrants and the like switch Military Tradition for another policy
  once no army is left to build. Gift cards pay for Pottery and Philosophy. Khalid ibn al-Walid is played in City
  Management when a rival goes first in Movement and being first would let the computer strike, or get away, before it
  does. Exchange of Ideas, Knowledge Shared and Think Tank are played only when the best tech it can take is better than
  the best the other could take from it (also when the other has ended Start of Turn, as they can reopen it; the
  computer does the same to learn a tech a card gives it), and before Rationalism, so the other has less to choose from.
  Zheng He is played as soon as every tile is face up, the computer remembers what its own look set aside under the huts
  and villages (not the huts others hold, nor what an earlier look of another player had set aside), and goes for a
  village it saw a Great Person under. A card that only helps something else (Michelangelo, Ada Lovelace, Supply Drop,
  James Cook, Andrew Carnegie, the "Day!" cards) is weighed with what it helps. Out of its own turn it plays only the
  Defection cards and Florence Nightingale.
- **The computer cancels** what is aimed at it (human 2026-12-31) with the cheapest card or Spy that can. It keeps a
  single one for more than a lost coin, and spends Writing or Mark Twain on a rival's wonder. It cancels only what it has
  not acted since, as a card drawn later is not in the game a cancellation goes back to. A cancellation the game refuses is
  noted in the game (`computerDeclined`, in no view) and not tried again.
- **Great Persons in the computer's battles** (human 2026-12-31): Leonidas and Zhukov as soon as they may be, Joan of
  Arc when it turns the battle or a city is being lost, Nightingale once two of its units have fallen, Gustavus when the
  drawn units lack its best upgrades, Sun Tzu when passing looks better than any unit.
- **Loot that stops research** (human 2026-12-31): when taking trade leaves the loser short of the highest tech they have
  room for, the computer takes the trade and nothing else.

## Unrated games

- Asked for by the human 2026-12-22, for trying things out. Chosen when a game is created, live or turn-based, and never
  changed afterwards, so a result cannot be taken out of the highscore once it is known. Rated unless chosen.
- An unrated game counts nowhere in the highscore: no wins, games played, civilization wins or rating. Everything else is
  as in a rated game, including the winner's name in the title and the list, and the end-of-game mail of a turn-based game.
- `GameState.unrated` is set only on such a game, so existing saves and views are unchanged and no migration is needed.
- The lobby list, the front page, the Join dialog and the game header say "Unrated". House rule, not FFG.

Source: `packages/engine/src/create-game.ts`, `packages/server/src/store/{json-file,d1}.ts`; tests named `unrated-games`.

## UI strings (#467)

- **Zero-dependency typed helper:** `packages/web/src/i18n/` provides `createTranslator`, `formatMessage`, `t`, `tPlural`,
  and React bindings (`I18nProvider`, `useI18n`, `useT`, `useTPlural`) with no external runtime library, so a different
  backend can be swapped behind the same API later if #468 needs one.
- **Flat catalog and strict types:** `en.ts` stores flat dot-namespaced `<Section>.<Kind>.<Name>` strings (`as const`).
  Template literal types check keys and `{param}` placeholders at compile time; module-level label tables translated at
  render time use `PlainMessageKey` (parameterless keys only). Lookup helpers use `Object.hasOwn` to block prototype
  property leaks.
- **Plurals and fallback:** `tPlural()` selects categories with `Intl.PluralRules` (bounded cache, supporting all
  `Intl.LDMLPluralRule` suffixes for future locales). When a partial locale falls back to the default catalog for a plural
  key, category selection uses `defaultLocale`'s rules (e.g. Russian `21` falling back to English picks `other`, not
  `one`). `I18nContext` defaults to the English `defaultTranslator`, so standalone component tests need no provider wrapper.
- **Semantic boundaries and scope:** share `General.*` only for semantically identical labels; never merge homonyms that
  translate differently in other languages (e.g. UI `General.Button.Cancel` vs game-event `Log.Button.CancelAction`).
  Scope is static web UI strings only: engine assisted reasons/summaries, `describeError()`, `gamedata-faf-waw.json` card
  descriptions (`card-timing.ts` parses English prefixes from them), persisted game logs, and server emails remain
  canonical English.
- **Intentional copy normalizations:** `'Working …'` (spaced ellipsis matching `'Loading …'` and `'Saving …'`, replacing
  `'Working…'` in `GlobalSpinner.tsx`) and `'1 character left'` via `tPlural` (replacing `'1 characters left'` in
  `HouseRulesAdmin.tsx` and `HouseRulesDialog.tsx`).

Source: `packages/web/src/i18n/en.ts`, `packages/web/src/i18n/translator.ts`, `packages/web/src/i18n/context.tsx`,
`packages/web/src/i18n/index.ts`, `packages/web/src/main.tsx`, and 51 migrated web views/tests; tests in
`packages/web/src/i18n/i18n.test.tsx`, `packages/web/src/views/ChoiceDialog.test.tsx`, and
`packages/web/src/views/HouseRulesDialog.test.tsx`.
