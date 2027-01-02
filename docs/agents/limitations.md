# Known limitations

Observations, not an authorized backlog. Recheck the cited code before acting.

## Game behavior

- **Pyramids:** a government taken back after a hand-made disable is set by hand (assign the owner again, then change government).
  A blockade taken back by vote undo or a cancellation offers the choice instead of restoring the government by itself.
- **Engineering:** cancelling the first build of a split also takes back the second, which the cancel list does not say;
  cancelling only the second leaves the first. Remaining production comes from the first build's recorded cost and production,
  so a hand-set production changed between the two builds is not seen. Engineering is offered only when the build is the city's
  first action: a build that is itself an extra action (Atomic Theory, Lovelace, a confirmed repeat) cannot be split.
- **Setup phase:** a game revealed before the setup phase existed, and a civilization revealed after turn 1's Start of Turn,
  has no setup (no tab, no gate); the player places the capital by hand. Existing Greek players keep Despotism. Starting
  trade counts printed trade icons, plus The Great Lighthouse's bonus once the wonder stands on the map (no techs,
  policies or governments). The American great person needs a revealed
  policy before the draw. Setup checks a capital square with the founding rules, which cannot refuse on a fresh start tile. A player passes the turn only with End turn on the Setup tab (End turn in Your actions is held back
  while a step is missing); before any pass the holder is the start player.
- **Build with cards and boosts (#352):** Engineering's second build cannot be funded through the picker: it offers no cards
  or boosts, and a card sent with the first build is accepted only when that build needs it. The plain Play button on a We Love
  card, or a boost button, still adds hammers for the second build. The ways to pay offer up to 12 options per item, so a rarely
  useful set can be cut off. Cancelling one embedded card rewinds the other cards of the same build too. A Great Person's
  hammers are counted only through a hand-set production.
- **Disaster cards (#352):** Drought, Deforestation and Flooding do not check ruling 240 (protection of a square in a city's
  outskirts from disasters).
- **Social policy cap:** a lost city does not force a policy back: the panel prompts and blocks choosing until the player
  removes one. The cap counts city pieces on the map, so a city placed by hand counts.
- **Research trade (#461):** the check runs when the tech is chosen, so trade lowered afterwards is not re-checked. A tech
  given by an effect with no free-tech grant counts as the phase's research if chosen by hand in Research. Research marked
  ahead of the table checks no trade (the turn's trade is not known yet). A tech left hidden from an earlier turn that was
  not researched can use up a free tech that covers it. A grant spent by a reveal is not moved for a tech chosen later.
- **Loot (human 2026-12-15):** the hut and village icons lying in the loser's player area are not moved when a hut or village is
  taken from the hand. An unlocated battle needs manual army losses. A wonder or Great Person razed with a city may become placeable again (not verified against the
  rulebook). A battle with several candidate squares or no map context has no board effects (no figures removed, no razing, 1 loot).
  The figures in a razed city's outskirts are not killed. A scout of a civilization nobody plays (the white scout) is not killed.
  The coin counters that can be taken are an assumption (`LOOTABLE_COIN_SOURCES`).
  A hidden item taken as loot cannot be taken back (the winner has seen it), and no earlier taking of that claim either.
- **Civilization abilities not automated:**
  - Not modelled: Zulu metropolis hut exploring. The Russian sacrifice takes any other player's city (the card says "army city") and a single figure, not a group move. The German free
    resource is a log line only.
  - Arab culture covers resource spends only; taking a token off the board by hand is not a spend.
  - A Chinese board Undo of a hut collection is refused once the culture it gave is spent (deliberate: it is one player alone,
    and a clamped take-back would let them collect the hut again for 3 more); correct the culture counter by hand. The same
    refusal applies to the End battle undo of a spent Aztec reward.
  - Chinese casualties that may still be saved stay out of every discard reshuffle until the Chinese save or the next battle
    (there is no decline action), so an empty unit deck can answer `NO_MORE_ITEMS` meanwhile.
  - The Spanish migration cannot tell an old save from a player who typed `2` on purpose when no reveal setup records the
    choice: that `2` becomes `2+1` on load. A `3+1` saved by an earlier build (no migration marker) loads as `4`. The Spanish
    free-building credit counts every tile explored, including ones the players later move or remove by hand.
  - A great person drawn by hand in the Draw panel, or gained outside an assisted action, gives the Greeks and Aztecs nothing
    extra: the player draws the units by hand. A free Aztec unit drawn before its Great Person was undone stays in the hand.
- **Killed units and the Chinese save:** End battle discards the players' killed units and every barbarian unit of the
  battle. The Chinese save has no undo of its own (only Undo end battle, by the player who
  ended the battle), and its window closes when the next battle starts.
- **Conquests:** the offer (a village for every civ, with the Roman free advance or the Chinese 3 culture; a city for the
  Romans) comes from a heuristic, not from a conquest the game knows: an own army ended its last qualifying move on a village
  or (Romans) another player's city, and that player then won an arena battle against the barbarians (village) or the city's
  owner (city) with the army still on that square.
  - It cannot tell what the battle was fought for, so a win elsewhere with the army on the square counts. A battle settled by
    hand outside the arena, or a city walked into with no defender, makes no offer (take the reward by hand). A city that
    changes owner is not modelled.
  - Only each player's last qualifying move is pending. A board Undo of that move leaves it in place; it counts only while the
    army stands on the recorded square, and a newer move or the next battle replaces or uses it up.
  - The village fight question is asked by the web client from what it sees. With another player's figures on the square the
    engine starts the battle against them instead; with a battle already on it refuses the move.
- **Legacy board layouts:** pre-shape three- and five-player saves that already hold pieces keep 16×16 rectangular slots; only
  an empty three-player board moves into the pyramid. On the legacy five-player rectangle, player 5 shares player 1's starting
  corner. `engine/test/board.test.ts` pins this; reshaping would move existing pieces.
- **Legacy wonder hands:** older saves may keep wonder cards in `player.items`. Migration counts them for `wondersDealt` but
  does not move them to the board.
- **Legacy Egypt setup:** older saves backfill `wondersDealt` from `hasWonder || setupComplete`, so an Egypt revealed earlier
  never gets the three-ancient/one-medieval deal. Deliberately forward-only (`migrate.ts`).
- **A square another scout sends:** the Start of Turn panel still offers the second scout's city choice; choosing a city is
  refused with a reason.
- **Scout-held Bank coins:** board derivation does not model scout transfers; the Sheet is the manual correction.
- **Ending on an own city centre:** F&F p. 7 lets figures cross friendly centres "as long as they don't end their movement
  there"; travel still lets a figure that is not disbanded stop there (the centre-scout rule assumes it). Ask the human before
  forbidding it.
- **Who opens the arena:** the defended city is found from the battle's attacker (the initiator) standing on the defender's
  city. If the city's owner initiates against the army in their city, no city bonus is counted and the fortification stays. Ask
  the human whether to look both ways.
- **Arena edits:** `runBattleAction` in `GameView.tsx` returns early while busy, so a debounced stat save can be dropped (found
  by inspection, not reproduced).
- **Revealed feed:** the history fetch is capped at 100 items; there is no full pagination.
- **Trade offer retries:** the chat panel keeps one request id per offer until a send succeeds. If the server stored an offer
  but the response was lost and the player never retried, sending the same words later returns the old outcome.

- **Great Person placement:** the squares are offered only to a page that was open when the marker arrived; after a reload,
  or with no city, the marker is dragged out by hand.
  An offer that a Build or a replay interrupts is not made again.

### Cancellation

- What counts as play after a cancelled action is read from the log (and the owner's records and board changes for a lapsed
  question). A change that writes no log line does not count: with only such changes after it, the cancellation rewinds as
  before and asks nothing. Taking the action back alone uses the undo vote's reversal, so what that refuses (see the
  per-card undo limits) falls back to the full rewind without a question.
- Only structured assisted city actions, culture events and resource abilities can be selected for cancellation. Abilities
  without records stay manual; Bread and Circuses does not infer targeting from a card's owner.
- Reaction choices show the current hand; the server also checks historical availability on submission. King is tested only
  against the saved state just before the cancellation he undoes.
- Only recorded abilities that spent a resource can be selected (a note-only or free ability cannot). A Spy that is only a
  piece on the board (no item) cannot pay a cancel. Mass Media's immunity of its holder's culture events is not enforced.
- The United Nations is the player's own confirmation that its owner agreed, not an in-game approval request, and it is asked
  only for a named player or the figures a group move takes; a culture event aimed at an unstructured building or square
  stays manual.
- Missing exact legacy baselines cannot be guessed from a log prefix. A cancellation cannot cross roster changes or reach behind
  an earlier cancellation (each seals the history through itself). These corrections need table agreement: there is no
  automatic command replay, speculative draw or timeout, and nothing stops players from playing on before a cancellation.
- The public log records each cancellation, counter and King protection; the Revealed and Discarded feed does not yet
  synthesize entries for the cards they spent.
- Village draw (#411): a drawn City-state, Great person and Friendly Barbarian resolve themselves (see decisions). The Draw Village button resolves a Great person only; a
  City-state or Friendly Barbarian from a Draw button stays in the hand (no square is known). An auto-resolved token cannot be undone with the board Undo.

## Storage and delivery

- Archived Mongo `pbf` data is for historical statistics only.
- Manually deleting a middle revision delta is unsafe; use cleanup/compaction.
- Broadcast recipient claims and `lastRunAt` are separate writes in `notifications.ts` (a small release-stuck race). Never
  auto-retry an indeterminate send to work around it.
- Mail failover (#384): apply migration `0008_mail_settings.sql` with the deploy. Until it is, or when the counter cannot
  be read, mail goes with Resend uncounted (logged as "Mail counter unavailable") and the admin card fails. The count is
  of mails the app sent, not what the provider reports, so mail sent another way or a provider's own limit change is only
  noticed through a 429.
- Mail failover: each call costs D1 subrequests (one read, one reservation, one count for the other provider) on top of
  the provider request, so a direct broadcast of many batches can reach the free plan's 50 subrequests; use the queue.
  With one provider configured nothing is counted, so the admin card shows 0.
- Mail failover: Mailjet reports a bad address per message, so a batch with one bad address is a `PartialSendError` (the
  rest was sent) and the broadcast treats its group as uncertain and stops instead of splitting it as it does for Resend.
  The broadcast's 100-recipient groups become two Mailjet requests, which the broadcast's request budget does not count.
  A 429 on a later chunk is not retried with the other provider. Mailjet's real HTTP status for a partly failed request
  is not documented; the mailer reads the per-message `Status` whatever it is. Its HTTP status for a fully failed request
  is likewise unverified: the `MailError` takes the HTTP code of the response. Mailjet's 429 body is unverified too: a 429
  from it counts as a used-up quota only if its body names a quota, otherwise as a rate limit.
- Mail failover: the turn reminders send at most 5 a day per run (`TURN_REMINDER_SCAN_LIMIT`), because one send through
  the failover costs 3 to 6 subrequests (6 on a 429 fallback) and the free plan allows 50; the worst case is
  2 + 5 * 9 = 47.
- House rules (#402): apply migration `0009_house_rules.sql` with the deploy. Until then a game without rules is created
  as before, but the create dialog's catalog list and creating a game with rules fail. Nothing is promoted from usage to
  the catalog and no grouping of similar wording is done (the human does that later). The usage list holds the newest
  1000 different texts. Only the tile choice and the eight catalog rules of #477 are enforced; every other rule is an
  agreement between players. The enforced ones govern the deck and the assisted actions: a banned tile, a relic marker
  or a building can still be placed by hand from the board palette. Only a catalog rule's web addresses become links; a
  player's own wording is plain text.
- Production deployment, D1 migration and scheduled-mail status must be checked in the target environment.

## Live games

- No system notification or web push yet (#473), and no continuing after a kick.
- Apply migration `0011_reputation.sql` with the deploy. Until then nothing is recorded and no reputation is shown.
- Reputation is looked up by name, and a game keeps the name a player joined with: after an admin renames an account, the
  tables it already sits at show New (or the score of whoever takes the old name). Joining is checked correctly.
- A reputation event lost to a database error is not retried. Two accounts can raise each other by ending games at once;
  a finished game is worth one point. An admin ending a game and naming a winner counts as finished.
- Alerts work only while the game page is open. A locked phone or a discarded tab gets none, a silenced phone may play no
  sound, and after a reload the browser allows no sound until the page has been clicked.
- The clock follows the turn holder and the battle turn, which players move by hand: moving the start player marker or a
  forgotten battle turn can put the wrong clock on. Kicking is a player's choice for that reason: a player can be made to
  wait (by a cancellation's question, or a moved marker) and then be kicked if their time is already used up. Work after a
  battle (loot) runs on the turn holder's clock.
- A kick shaken off by marking a phase done is brought back only if the late player reopens it within two minutes. Reopening
  later needs a new kick: a slow way to drag a game. Without the limit, an honest late correction would lose the game at once.
- A player who disappears while the game is not waiting for them cannot be kicked until it is.
- Deleting an idle table leaves its chat rows behind, as deleting one by hand does. A chat message sent in the moment
  between the check and the delete goes with the table.
- Only a table that has not started is deleted when idle. A started game everybody leaves stays until somebody returns.
- A kick countdown that runs out with every client closed is completed by the next visitor of the live lobby.
- Apply migration `0010_presence.sql` with the deploy. Until then the site works, without the online and lobby counts.
- Where a socket cannot be had, a quiet live game can be 10 seconds behind (15 while hidden), so a kick may be seen that
  late. Browsers may slow a long-hidden page's timers further, and a phone that sleeps can miss the ready check.
- The live lobby, the front page and turn-based games still poll. The Durable Object side has only been run locally
  (`wrangler dev`) until the first deploy.
- A socket that still answers pings while announcements fail (a used-up Durable Object quota, perhaps) leaves a page on
  the 60 second safety poll. Anybody can open the 100 sockets of a game, which puts its players back on polling.
- The front page and the live lobby parse the full state of each running live game on every refresh, and index every active
  game to count the turn-based ones.

## Computer opponent

- **It plays only while the person has the game open:** there is no job behind it.
- **Offline play is a download the player asks for** (#506), about 83 MB, without the rulebooks. It needs a sign-in
  first. A game on this device is only in that browser and for the account that started it, with no notifications and no
  cancelling across devices. The whole game is saved after each move, which grows with it. A new deploy is fetched the next
  time the site is opened with a connection. It has not been tried on a real phone.
- **CPU time on Cloudflare:** on a laptop an easy decision takes about 2 ms, and 95% under 20 ms (2026-12-26). Normal looks
  ahead and averaged 73 ms, with the slowest at 1.5 seconds (six games, one at a time, 2026-12-30). The Workers Free plan
  allows 10 ms for each request, so there many moves fail and are made with less thought, and the computer plays worse. The
  Paid plan has room enough.
- **At the same moment:** when the person acts while the computer moves (only possible while both have something to do), one of the
  two is refused. The page asks the person to do it again.
- One person against one computer. It does not trade or talk, and leaves some tech abilities alone (`LEFT_ALONE` in
  `candidates.ts`).
- **A free tech given late is lost to it:** it reopens Start of Turn only while in Trade with its collected trade unspent.
- **Its cards are played by simple rules:** the first target worth it is taken, with no waiting for a better one. After a
  Sabotage it gets away only as far as it sees itself in danger.
- It looks only a few moves ahead: within its phase, and into its next one as if the opponent did nothing in between. As a
  reply it sees only what enemy armies can reach and win, not the rest of the opponent's turn. It has no plan against a
  culture or tech victory beyond attacking.
- **It does not foresee the opponent's research:** their trade is not weighed for what they can learn next, so it does not get
  ready for a likely tech, such as by upgrading the unit that beats what Metalworking or Metal Casting would give them. Their
  face-down techs are guessed at random among those that fit their pyramid.
- **The tree search (`search.ts`) is a prototype:** it does not decide battles, setup or choices, and no level uses it.
- **Unmeasured:** time per decision on the Workers Paid plan and in a browser, and play against a person.
- **The advice's strength is unmeasured:** no finished match shows that the computer with it beats the computer without it.
- **Advice it cannot show to work:** games against itself end in a military victory, so what it was told about culture, coins and
  defence has not been measured. A third city needs Irrigation, a level 2 tech, so it is hardly ever founded in turn 3.

## Scope

- No tournaments or websockets; refresh polls.
- Bearer tokens cannot be revoked individually; disabled accounts are checked per request.
- Some card images exceed 1 MB.
- Asset regeneration needs untracked source material. Check that local Military Science artwork is the intended replacement
  before running the generator.
- **Player status sidebar:** the per-source Coins counters can only be edited in the Coins panel below the map (the sidebar
  shows the read-only total), so that panel cannot be retired. With an editor open, tapping another stat saves the open one
  first; the editor row closes and the grid shifts, so that tap can miss and a second tap may be needed.
- **Display settings** are per browser (`localStorage`), syncing across open tabs via `storage` events (last write wins).
  Theme, Page width, and Floating chat live under Profile → Settings; signed-out visitors cannot open `/profile`, though Chat
  keeps its Pop out / Dock button for everyone. Auto zoom still uses the old fitting steps.
- **User profile / username rename:** Apply migration `0012_user_profile.sql` before deploying the Worker, because
  `PLAYER_SELECT` reads the new profile columns unconditionally and `deletePlayer` touches `player_avatar`. Historical
  chat messages and log text lines keep the username written at the time, and highscores/ratings remain keyed by
  `username` rather than `playerId`, so a renamed player's earlier results stay listed under the earlier name. Email
  addresses are not verified. Public profiles (`/profile/:username`) and showing avatars outside `/profile` and the header are
  deferred to later slices.
- **Group travel:** which figures drop out as the selection shrinks follows the order on the square after the tapped one; tap
  another figure to start from it. A group's Undo also takes back a token or relic collected in the same move, which a Redo
  does not give again (as for one figure). The cost of a group exploration (1 movement for each figure) is the human's decision,
  not the rulebook's.
- **Defection cards:**
  - A Great Person kill waits for everyone asked: there is no timeout, so a player who never answers holds it open. That a
    kill waits shows that somebody holds something that might cancel, and an immediate kill shows that nobody does. A
    player asked may hold nothing that can. A Great Person's owner is the one whose city has it in its outskirts (else who placed
    it); one without an owner cannot be struck from the map, so these cards cannot hit it.
  - A battle already started goes on when a card strikes a figure in it. Its map square is read from the figures still
    standing when it ends, so with one side's armies all gone from a square without a city, no loser's figure is removed
    from the board and no other board follow-up happens: the players sort it out by hand.
- **Sabotage, Catastrophe and Disaster:** a building with no owner (no city has it in its outskirts and nobody placed it, or whose owner has
  withdrawn) cannot be picked from the map and does not count as in reach, so these cards cannot hit it. What a building did before it was destroyed is not rewound, and a city whose building
  was destroyed is not told (its production estimate follows the board). Wonders are not buildings and are not offered.
- **Duty and Honor, Nationalism and Patriotism:** "before drawing your battle force" is not enforced, so the card can be played after the
  force was drawn (the new units then wait in the hand for the next draw). With a unit deck empty the card cannot build from it,
  and there is no hand play in the web; the card must be played with the decks that have cards.
- **Tech exchange cards:** the other player's free tech is a grant for this turn's Start of Turn: a player who has left theirs
  cannot use it (it ends with the turn), and the players agree by hand to play the card in time. Only revealed techs are offered;
  a hidden tech is never named, so a player who wants to give one reveals it first.
- **Free-unit cards and Gustavus Adolphus undo:** a draw that had to reshuffle a unit discard pile into an empty deck is not reversed by an
  undo, so those discards stay in the deck.
- **Culture event cards (#352):**
  - Roaming Horde: the battle result is taken by
    hand; a conquest pending from an earlier move is not used up by a Horde battle. Its undo does not reverse a reshuffle of the
    barbarian discard pile. Undoing Barbarian Encampment is not refused because of a Horde that used its village.
  - The Indians: abilities take a resource card as Incense, but playing such a card from the hand by itself offers only the
    resources printed on it.
  - A Gift from Afar given as a resource: its undo checks that the coin marker is still in the recipient's area, not that the
    recipient's Coins counter still holds it (Mother Teresa moves counters, not markers). No United Nations consent is asked when
    the recipient holds that card, and Mass Media's shield does not cover a card paid as a resource. A boost paid with a Gift
    goes back to the hand when its build is cancelled, with the other costs of that build.
- **Battle started by a move:** the board Undo of an army's move onto another player's figures calls the battle off only while
  nothing has happened in it; after that End battle (with nothing killed) closes it. With armies of two other players on the
  square no battle is started. An enemy scout alone on a village or relic square is no obstacle (`contested()` counts armies and
  Great Persons only): the army fights for the village or takes the token, and the scout is removed by hand (the movement options mark only a
  square with armies or Great Persons as a contact, `Occupancy.foreignArmies`; a scout-only square still ends the move).
- **Communism and hand-set production** (#494): a typed number is shared as it is. One that includes a Building Program
  doubling or a one-turn card therefore raises every city, and the city it was typed for is not doubled again.
- **Communism and Defection after the fact** take back walks of ordinary travel only: a move by a movement card, Galileo,
  Steam Power or a hand drag is not (Communism then only locks the square). Walks made before this was added record no
  saved state and are not taken back either, nor is a walk already replayed by an earlier one.
- **Movement routes:**
  - Waypoint planning is greedy (see `decisions.md`), so a narrow corridor can report no way although one exists; add the
    squares as extra waypoints. Desktop drag along a route is not built.
  - The route bar sits at the end of the page for keyboard users (Escape cancels); a rejected Move clears the preview.
  - Checked in headless Chrome at 360 px and, for the route preview and group playback, in a desktop browser harness; not on a
    real touch device.
- **Route playback:** not checked on a real device; it only follows the figure; a battle or loot that happened on the way is not shown. Going back one revision
  does not play the route in reverse. When more than 4 moves arrive at once, the newest 4 play and a group can be cut in half.
- **UI string centralization (#467):** the `packages/web/src/i18n/` helper and 91 shared/pilot keys are in place across 51
  web files; remaining hardcoded web UI strings (~1,400 sites, including `packages/web/src/views/GameView.tsx` which was
  skipped while claimed by `oracle-battlehand`) and inline link-slot interpolation for multi-link prose sentences
  (`AboutView`, `Footer`) are deferred to follow-up PRs before #468. Engine-authored strings, `gamedata-faf-waw.json`,
  persisted logs, and server emails stay canonical English.

## Per-card and per-tech gaps

- **Jim Henson:** wound markers are kept on the hand (`hensonWounds`), not on the card, so the count stays with the player if the
  card changes hands or is discarded and drawn again. Wonders put on the board by hand add no wound.
- **A. P. Giannini / Frida Kahlo:** Giannini's Start of Turn section stays hidden, unexplained, when no building can be placed.
  Frida Kahlo is listed as ready on the culture start space and refuses only when played.
- **Zheng He:** his look is a list in the private log; the map shows no marker on the squares it read. A token drawn from keeps
  its piece on the map, so a later look gives that piece a new item. An undone draw puts the item in the shuffled deck, so
  earlier lines can go stale. A piece collected into an area is not listed by a later look.
- **Jerry Garcia:** the all-city devotion counts no scout's square and offers no Charles Darwin conversion; correct a figure on
  the culture counter by hand.
- **Unit techs:**
  - Wounds dealt by Mathematics or Ballistics cannot be undone (correct health by hand).
  - Combustion removes the building or turns the walls back itself (like Gunpowder's destroy) and its undo restores them, but
    the engine cannot tell that the army really ended its move there or attacked the city. It never targets the player's own
    walls or buildings in the outskirts of their own city; a building in the outskirts of cities of two colours has no owner
    and is a target.
  - Marie Curie's armed substitute still replaces a real Uranium token in a payment, so Gunpowder naming Uranium while she is
    armed pays the substitute. With the substitute and a real Uranium token both in hand, Gunpowder's warning (or its
    needs-resource block) can disagree with what a payment would spend; the hand-set tokens decide.
- **Tech resource abilities:**
  - A production boost is derived from its record and a Build does not consume it, so undoing the boost after a Build used it
    does not refund that Build.
  - The cancels (Writing, Civil Service, Mass Media) are made from the log and rewind the game (see `decisions.md`).
    Education's and Code of Laws' coins are automatic once per turn, and the undo of a build or of End battle takes them off. If
    two wonders are built in one turn and the first (the one that earned Education's coin) is undone, the second is not
    credited: type the coin in by hand.
  - Writing is available in any open phase (human), although its card says City Management. Education's free tech is not
    listed in the City Management tab: the page goes to the tech tree when it arrives and the Start of Turn view lists it.
  - Monarchy's kill is refused while a battle is on; Philosophy's undo reshuffles the Great Person deck. Unverified: killing a
    unit with Monarchy after End battle, undoing End battle, then undoing Monarchy puts the card back in the hand without its
    `inBattle` flag while its unit stands in the live arena again.
- **Metalworking, Atomic Theory, Bureaucracy:**
  - Metalworking adds to the typed attack and cannot tell a unit "played from hand" from one already in the arena.
  - A nuke leaves a figure on the city's centre square, resource tokens, huts and city-states, and does not touch records that
    refer to destroyed pieces (undoing an earlier build of a destroyed building may refuse). Its undo refuses only when a piece
    of the city is on the board again or a city now stands on one of its centre squares, so a figure or building that moved onto
    an outskirts square is stacked on by the restore. A nuke of a capital (marker or metropolis) is refused.
  - Gunpowder's destroy has similar caveats: its undo refuses when the piece is on the board again or a building, wonder, city
    or city-state now stands on the square, and an assisted Build or Upgrade record that points to the destroyed piece refuses
    its own undo until the Gunpowder is undone.
  - Atomic Theory's extra action is per city and not tracked against the cities' production. Bureaucracy only logs: the policy
    switch is by hand and not limited.
- **Navy:** a battle begun by placing the army where an enemy figure stands (ruling 189) is resolved by hand, as for any army
  placed on an enemy square. A Military Dock counts as a Shipyard under the confirmed house rule.
- **Agriculture:**
  - Friendly figures move together into a chosen neighbouring outskirts square, with buildings/wonders destroyed and Great
    Persons reserved automatically. Ruling 123's exceptional centre disbanding and partial-group displacement stay manual; if
    no neighbouring outskirts square fits the whole group, relocate it by hand first.
  - A Zulu hut in the new outskirts is allowed and noted in the log line but not explored (ruling 108), and cannot be the
    displacement destination until explored. An unclaimed relic in the new outskirts blocks growth (confirmed by the human).
  - A capital that cannot grow yet may grow in a later Start of Turn (ruling 119): nothing remembers that, the button simply
    stays until a side is legal. Undo is refused after a city action was taken with the metropolis (a build in its new outskirts
    goes first).
  - The button shows in every phase tab and also in the Start of Turn tab's own Metropolis section, so it can appear twice there.
- **Space Flight:** the Tech victory line is a separate log entry, so undoing the reveal by vote removes the tech but leaves the
  line, and revealing it again writes a second line. Between people the
  game never ends by itself on it; the players name the winner.
- **Victories** (`victory.ts`): the Economic line stays when the coins drop again or the action is undone, and reaching 15 anew
  writes another. A 15th coin that comes while a seat is empty is not announced for the player who takes the seat over. A
  victory that ends the game is final for the players: an End battle pressed by mistake after a capital fell cannot be undone.
  Only an admin can change it.
- **Advanced Tiebreaker** (FAQ 2.0 p. 6, used against the computer only): the free level III culture card at the Culture
  Victory space is not given. A coin typed by mistake and corrected on the sheet still counts as reaching 15; a board Undo
  or an undo vote takes it back. When the 15th coin has been spent and the action that gave it is undone afterwards, the
  victory stays. The other way round, a player who has spent down and gained back to 15 loses it by undoing that last gain.
- **Animal Husbandry and Biology heal:** the cap is the health the card has at its level, so a unit whose health was typed
  higher by hand is not healed, and a unit whose card was not rotated to its level is capped at the lower figure. Units
  reinforced away are no longer in play and are not healed. A used heal cannot be undone after Animal Husbandry healed a wound
  or a healed unit's health was edited; correct it by hand.
- **Hut and village tokens:** the village prompt offers the draw at once. If the rulebook has a battle for the village, settle
  it by hand first and confirm afterwards; the engine does not model it. Tokens follow a tile only while their centres lie on
  it, so a token dragged off its tile by hand stays where it was put.
- **Relics:** taking one removes the marker. The Ark's first advance and the School of Confucius are claimed at once; the Ark's
  second advance and Attila's two units are "Relics" buttons, Atlantis and Seven Cities of Gold are Start of Turn buttons. A
  claim blocked at the moment of the move (a full culture hand, a waiting card choice) stays as a button with its reason. A
  scout and an army cannot be moved together, so a scout joins an army on a relic square after it; a movement card moving a
  scout can still cross hut, village and relic squares (it cannot end on them).

## Battle cards

- Leonidas and Joan of Arc cannot be played after End battle (Florence Nightingale can); the ender can Undo end battle, play the
  card and end again. Sun Tzu's pass has no undo (correct the trade by hand).
- Florence Nightingale marks the units killed at the time she is played; a unit killed later is not saved.
- Zhukov's wound has no undo, and a kill taken back after a wound was dealt leaves that wound dealt (the next real kill then
  earns none). He counts from the moment he is played; units dead before are not owed.
- Gustavus Adolphus counts "unlocked" as the unit decks infantry, mounted and artillery, and aircraft with Flight; unit levels
  are not checked. End battle does not empty the battlehand (only Reveal battlehand or a new draw does), so with no battle on he
  also counts units that fought and came back to it; reveal the battlehand first.

## Tokens left from before #456 and #457

A coin marker or hut token left on the board by an earlier loot, Mysticism, Teacher use, discard or give is not removed or moved. Removing a
stale coin marker by hand also lowers the Sheet counter, so raise it back by 1.

## Computer takeover in a live game (#522)

- For the rest of the turn it happens in, a square a figure left before the takeover can still refuse Communism or a
  pull-back after a Defection in the new game.
- If saving the new game fails (it is logged), the finished game's "Play on" leads to a game that does not exist.
- The computer was built and trained for two players.
- Against the computer, a 15th coin whose figure is then struck by a Defection still counts as an economic victory.
