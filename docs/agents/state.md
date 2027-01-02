# Current state

Orientation, not a release history. Keep it under 60 lines. Old test counts and
deployment reports do not establish present health.

## Development

- Four workspace packages: pure engine, Hono server, React/Vite web and Worker;
  see [repo-map.md](repo-map.md).
- Node >=24 and the pnpm version pinned in root `package.json`. `.node-version`
  still says 22; follow the manifest.
- Local development uses Node and JSON-file storage; production uses a
  Cloudflare Worker and D1.
- Verify with `pnpm -r typecheck && pnpm -r test && pnpm -r build` from the root.

## Current behavior

- Every game uses the chat/orders timeline. Classic saves are adopted on load
  (`legacyOrdersCopied` / `legacyRevealsCopied`); archived Mongo games are not
  playable.
- Public views filter hidden information. Spectators get a read-only board,
  Battle panel and Social policy panel.
- Revisions use keyframes and deltas; only the supported cleanup/compaction may
  remove rows.
- Email notifications, broadcast queues and idle-turn reminders exist. Mail goes through
  Resend or Mailjet with a daily limit and failover set in the admin panel (#384). Check the
  target environment's configuration and migrations before deploying.
- Assisted play (#260, #264): "Your actions" has a tab per phase with possible
  actions, playable cards, Start of Turn abilities, Research (with the tech tree)
  and City Management (city cards, production estimate, Build (a Friendly Workers village, #421, is a button and a way to pay: +4 production in one city), Start Building
  Program, Upgrades, Devote to the Arts and Harvest). End turn ends the viewer's
  open phase. Used policies and wonders are disabled; a repeat of a Great Person
  or culture card asks first.
- Panel tabs (#423): Display settings > Panel layout (Auto, Stacked, Tabs) turns the panels under Your actions into a row of
  tabs; Auto is tabs on a wide window and the stack at 900px and below. Builds on the board layout settings (PR 392).
- Floating chat (#436): Profile > Settings > Floating chat (off by default, saved per browser) or Pop out in the Chat header moves the same Chat view
  into a collapsible corner window (full-width bottom sheet on phones) with corner flip, Esc collapse, unread badge, and Ctrl/Cmd+Enter send.
- User profile (#124): private `/profile` page opened from the header avatar menu with `Public` (avatar, name, bio), `Settings` (theme, page width, floating chat — saved per browser), `Notifications` (`disableEmail`, opt-in public new-game emails), and `Credentials` (change username, email, password). Lobby and in-game views continue showing canonical `username` with live rename hydration. Migration `0012_user_profile.sql` must be applied before the Worker is deployed.
- Player status sidebar (#342): a per-player overview with icons sits beside the
  map and edits every status value (government select included). It replaced the
  old Player status table; the Coins panel is what is left of that panel.
- Display settings (#342): a gear in the Board header opens sliders for map zoom,
  status icon size, status panel width and icons per row plus a Show labels switch (on by
  default), saved per browser, plus a Layout group (board height, fit height too;
  Auto is the old layout) and an unsaved Focus mode that fills the window with the
  board. Theme, page width, and floating chat live in Profile > Settings. The sidebar
  can be minimised under the map.
- Tech resource abilities (#327): every tech on the issue's checklist has an assisted button with undo. The parts
  that stay manual (Bureaucracy's policy switch, judging that an army ended its move for Combustion) are in
  limitations.md. Shared resource-payment selectors offer only usable held tokens
  and culture cards, with explicit card choice and no reuse across payment slots.
- Great Person automation: Archimedes, Shakespeare, Pasteur, Michelangelo,
  Edison, Mother Teresa, Marie Curie, Cook, Ford, Frank Lloyd Wright, Einstein, Carnegie, Jim Henson, Jacques Cousteau, Jerry Garcia, Ada Lovelace, Akira
  Kurosawa, Charles Darwin, A. P. Giannini, Frida Kahlo, Zheng He, Leonidas, Joan of Arc, Florence Nightingale, Sun Tzu, Georgy Zhukov and Gustavus Adolphus apply through the engine.
  A gained marker is offered on the map (#474); a struck one dies once those who might cancel have said no (#470).
- Russian sacrifice (#368): a Russian army or scout that enters another player's city is asked Steal a tech / Attack / Cancel
  (Cancel moves nothing); a stolen tech is learned in the free-tech popup in Movement only, once per turn.
- Setup (#374): a Setup tab first in "Your actions" until turn 1 (capital, figures, policy, American great person, starting trade, Egypt's wonder); Start of Turn is refused until it is done. French policy and the cap are #378.
- House rules (#402): an admin catalog plus the creator's own text, fixed at creation, shown in the table, Join dialog and game.
  Eight catalog rules are enforced by the game (#477).
- Live games (#473, first part): a front page with Live and Turn-based choices, who is online, a live lobby, a 60-second
  ready check, a vote to end, clocks, kick and leaving (all others win). Sound and tab alerts, changes pushed over a WebSocket, and a reputation percentage a table can ask a minimum of. Needs migrations `0010_presence.sql` and `0011_reputation.sql`. An unstarted table idle for an hour is deleted (ten-minute cron).
- Unrated games: chosen at creation, counted nowhere in the highscore.
- Expected pace (#448): optional creation-time play pace (Relaxed, Moderate, Fast, or unset), shown as unit-ring icons in the lobby Rules column, Join dialog, and game header.
- Computer opponent (#195): the "Play against the computer" panel in the turn-based lobby starts an unrated 1v1 game, which first asks which civilizations to play; the engine plays the other
  seat (`packages/engine/src/computer/`) one move for each request, at the level chosen for the game (easy, normal),
  and `pnpm train:computer` tunes it. The game runs in the browser and is saved only there (#506).
- Live takeover (#522): when somebody leaves a live game the others win it, and the computer plays on in their seat in an
  unrated copy. A kick ends the game without this.
- Victories: Economic (15 coins), Tech, Culture and Military are announced; Military ends every game, the others only a game against the computer, when the turn is over (`victory.ts`).
- Trade: free-text trade offers (#265); trade resets to coins at turn start for
  a player who researched, and city trade is collected once when Trade starts.
- Cancellation (#301, #336): Twain and the culture cancellations act at once;
  nothing pauses. The action is picked with a Cancel button in the log, and a
  culture cancellation can be countered the same way, unless its player has Mass Media. Writing, Civil Service and
  Mass Media cancel with a Spy, and can be countered; Twain, Primetime TV and
  Mass Media also cancel a recorded resource ability, whose cost stays spent. King's Protect button
  undoes a cancellation of his holder's city action and keeps Twain in hand.
  A culture event naming a United Nations owner needs the owner's agreement.
  Order versions are preserved and each cancellation seals the history before it.
- Figure movement (#302): enforced speed, water, stacking and stops; movement is
  a pool shared with exploring; card map picker for Galileo, Steam Power,
  Hannibal and movement culture cards; Communism and Brandenburg Gate.
  Disbanding on an own city centre leaves a caravan or fortification (F&F), and
  a battle for a city counts its defence bonus. Battle resolution stays
  manual by the human's choice; the end of a battle then gives the winner the loot to take, kills the loser's figures and razes a
  defeated city that is not the capital (capital: a military victory, which ends the game). The winner's own army
  losses are still by hand. Hut and village tokens (#364): a tile laid on the map gets a token on each hut or
  village icon, turning with the tile; a figure that ends its move on one is asked whether to draw it, and Undo returns the card.
  Nobody stands on a city centre: a figure arriving on its own centre is disbanded there (asked), and an army entering another
  player's city is asked first, then attacks it (the move ends and the owner fights); scouts may not enter other players'
  cities (a Russian one only to be sacrificed). Movement is previewed as a tapped route with waypoints and recorded in board history and the public log (#362); an army that ends on another player's figures starts the battle against them; Defection, Mass and Wholesale Defection are played from the map: the squares in reach (4, 6 or none) that hold figures of other players are highlighted, and the chosen figures are taken off the board. Sabotage, Catastrophe and Disaster work the same way on buildings of other players, which return to the market. Duty and Honor, Nationalism and Patriotism, played in a battle that has started by a player who fights in it, draw the chosen free unit cards into the hand.
  Fog out of reach can be explored by walking next to it ("Move and explore"); figures arriving on a square take separate spots; figures on one
  square travel, explore and undo as a group (Movement phase; stack selection by tapping the selected figure again).

The matching topics in [decisions.md](decisions.md) give the rules and
reasons; [limitations.md](limitations.md) lists known gaps.
