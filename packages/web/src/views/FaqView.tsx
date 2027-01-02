import { CollapsiblePanel } from './CollapsiblePanel.js'

/** Public answers for the common questions from the original client FAQ. */
export function FaqView(): React.JSX.Element {
  return (
    <main className="faq-page">
      <h1>Frequently asked questions</h1>
      <p className="muted faq-intro">
        A quick guide to creating games, taking turns and using the virtual board.
      </p>

      <div className="panel-stack faq-list">
        <CollapsiblePanel id="faq-account-game" title="How do I create an account and a game?">
          <p className="faq-answer">
            Create an account and sign in. On the games page, enter a name, choose two to five
            players and select <strong>Create</strong>.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-join-game" title="How do I join a game?" defaultOpen={false}>
          <p className="faq-answer">
            Sign in, find the active game in the list and select <strong>Join</strong>. The game
            opens automatically after you join.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-first-draw"
          title="I created a game. Why can&apos;t I draw any items?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            Every player must join before the game can begin drawing. After everyone has joined,
            you can draw at any time. On your own turn the draw happens at once; out of turn the
            game asks you first.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-turn-draw"
          title="All players joined, but I cannot draw items, only choose tech?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            Check the turn indicator at the top of the game. The Draw buttons work for every
            player. When it is not your turn, the game asks &ldquo;Draw anyway?&rdquo; before it
            draws, so a draw out of turn is never an accident. When you have finished a phase,
            select <strong>End turn</strong> in Your actions so the next player can continue
            in it. Ending Research starts the next turn once every player has done it. If you
            forgot something, select <strong>Reopen</strong> to take your last ended phase
            back, make the change and end it again. Nobody else is moved while you do.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-computer" title="Can I play against the computer?" defaultOpen={false}>
          <p className="faq-answer">
            Yes. Open Turn-based games, find the <strong>Play against the computer</strong> panel, choose Easy or Normal, and press <strong>Start game</strong>. Easy looks at only some of what it could do, Normal at all of it. The game starts at once, for you alone against the computer, and first asks which civilizations to play: name the computer&apos;s and your own, or leave either to the usual draw. A military victory ends it at once. After a culture, tech or economic victory the turn is played out, and among those who reached one the highest sum of techs, culture steps, coins and wonders wins; equal sums share the victory. It counts neither in the highscore nor in the rating.{' '}
            The computer thinks in your own browser and the game is saved only there; clearing the site data removes it. Under <strong>Offline play</strong> you can download the site, so those games work without a
            connection, and install it as an app.
          </p>
          <p className="faq-answer">
            The computer follows the same rules as you and sees only what a player in its seat would see: never your hidden cards, techs or notes. It plays while you have the game open, accepts every undo that is still possible, and turns down every trade.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-native-art" title="Where did my Native Art token go?" defaultOpen={false}>
          <p className="faq-answer">
            Native Art is revealed and discarded immediately. Your culture goes up by 3 for a hut or
            6 for a village. The log shows the gain and your new total. If an older game still has
            Native Art in your hand, press <strong>Discard</strong> to collect the culture once.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-board" title="How do I add a new map?" defaultOpen={false}>
          <p className="faq-answer">
            The board sits near the top of the game page, with the <strong>Pieces</strong> palette
            just below it. Choose a category in the palette, then drag a piece onto the map or into
            a player area, or tap the piece and then tap the map. Dropping in a player
            area tidies pieces into the next available slot; dropping on the map keeps the exact
            position. Everyone in the game can see and move the pieces.
          </p>
          <p className="faq-answer">
            Use <strong>Zoom</strong> to change the board size. Select a piece to rotate it, move
            it to the front or back, or remove it. <strong>Undo</strong> takes back your own last
            change — it is disabled once someone else has acted since — and <strong>Redo</strong>{' '}
            brings it straight back, until any further change clears it. The board history also
            lets you replay earlier positions; the board is read-only while replaying.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-map-assets"
          title="How do I add a new asset?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            Open the game board and choose <strong>Map tiles</strong> or another category from the
            palette. Drag the asset onto the board, then select it to rotate or reposition it.
            Exploration tiles are placed in the first free map slot as a convenience, and starting
            tiles are placed automatically when a civilization is chosen.
          </p>
          <p className="faq-answer">
            You do not need a Google account, a spreadsheet or an external map link. The current
            board and its assets are part of the game page.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-cities"
          title="Where do I see what my cities produce?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            Your cities are in <strong>Your actions</strong>, the panel right under the board, in
            the section <strong>Your cities</strong>. Each city shows an estimate of its
            production and a link that shows how the number was counted. The estimate is not a
            complete count, because the map data does not hold every icon, and a number you type
            in by hand always wins.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-build"
          title="How do I build with a city?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            In your open City Management phase, press <strong>Build</strong> on your city in
            Your actions and pick what to build. A city can build a building, a wonder from the
            wonders market, an army or a scout figure, or a military unit. A building, a wonder
            or a figure is placed as soon as you tap one of the highlighted squares around the
            city, with no Confirm. A military unit is not placed. It draws a private card into your hand, so there is no square, and
            Confirm is ready at once; the log names only the type of unit. An army put on a
            square where another player's army stands fights it at once, with you as the attacker, and their scouts alone there are destroyed for loot: the bar says so. With armies of more than one other player there, start the battle yourself.{' '}
            <strong>Cancel</strong> or Escape changes nothing. What is built, any trade you pay and
            the log line happen together. If you change your mind before you press{' '}
            <strong>End turn</strong>, remove the piece from the board: the build is taken back, the
            trade is returned and a new line in the log says so. After End turn, removing it is an
            ordinary removal, and so is removing a wonder after another player has taken the wonder
            that was drawn into the market after yours. The Undo vote takes a build back like your other actions. On a phone
            the squares are small at the default zoom, so zoom the board in to tap one.
          </p>
          <p className="faq-answer">
            Build opens with a button for each kind of thing the city can build now: buildings,
            wonders, figures and units, with no button for a kind that has nothing to pick. Press
            one to see its list, and <strong>Back</strong> to return to the buttons. Only what you
            can really build is listed. A wonder costs the printed amount, or less if you have revealed the tech on its
            card, and is paid like a building: with the city&rsquo;s production and trade for what is missing. Cards and Great
            Persons can add hammers; count them by setting the production by hand. A city holds one wonder, and a second one can only go on the
            first one&rsquo;s square and takes its place. The reasons for the others are behind the link{' '}
            <strong>Why not the others</strong>. If the estimate of the city&rsquo;s production is
            too low, set the production by hand in the same card. When production is short but the
            trade covers it, the list says how much trade you pay. When you build a wonder, the next
            one is drawn into the market for you: four wonders of each era, the ancient ones
            first, then the medieval ones, then the modern ones.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-replace"
          title="Can I build on top of a building or a wonder? What about City Walls?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            Yes, on your own. When you pick a square for a building or a wonder, a square that holds
            one of your buildings, wonders or Great People is marked <strong>Replace</strong>, and the note
            says what goes. The old piece is taken off the board first: a building goes back to the
            supply, a wonder is destroyed and cannot be built again for the rest of the game, and a Great
            Person goes back to your player area. A wonder can replace a building and the other way round. A city holds one wonder and one limited building, so a
            second one can only take the place of the first. When the supply of a building is empty you can
            still build it on one of your own from the same supply, for example an Aqueduct on a Granary. You cannot replace
            another player&rsquo;s wonder, and a square with a city-state is taken.
            Because a replacement cannot be taken for granted, it needs <strong>Confirm</strong>, and the
            Undo vote puts the old piece back.
          </p>
          <p className="faq-answer">
            A Great Person replaces too. When you place a Great Person marker on a square in the
            outskirts of one of your cities, the building or wonder there is removed (a wonder is
            destroyed), and a Great Person already there goes back to your player area. Each is a step of
            its own in the board history, so <strong>Undo</strong> gives them back one at a time. A drop
            that would destroy a wonder asks first. A Great
            Person that has been replaced has no effect until you place it again at the start of a
            turn. A building you drag onto a Great Person by hand does not replace it: use Build.
          </p>
          <p className="faq-answer">
            When you gain a Great Person, the map highlights the squares where it can go. Pick one, or
            press <strong>Keep in player area</strong> and drag the marker out later.
          </p>
          <p className="faq-answer">
            When a Defection card strikes a Great Person and somebody might be able to cancel it, those
            players are asked first, and the Great Person card is not shown to anyone. Once all of them
            have said no, the marker is killed, and its owner discards the card if they then hold more
            cards of that type than markers. Play goes on while the question is open.
          </p>
          <p className="faq-answer">
            <strong>City Walls</strong> need the Masonry tech and cost 7 production. They are listed
            with the buildings in Build, and a city can have only one. No square is picked: the city
            marker is turned over to its walled side. The Undo vote turns it back. The +4 for defending a
            walled city is not counted anywhere. Buildings such as Granaries upgrade automatically
            when you reveal the corresponding tech.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-city-actions"
          title="How do I start a Building Program or upgrade buildings?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            In your open City Management phase, press <strong>Start Building Program</strong> on
            your city in Your actions. The marker is put on the city centre, so the next build
            in that city doubles its outskirts production. Under Communism it doubles the production all your cities share. A city can have only one marker, and the
            build removes it. The button is greyed out, with the reason shown on the city card, when the phase is
            not open or the marker is already there.
          </p>
          <p className="faq-answer">
            When you reveal a tech, matching buildings in all your cities upgrade for free on their
            own squares. For example, Military Science turns Barracks into Academies and Shipyards
            into Military Docks. A hidden choice leaves the board unchanged until the reveal.
          </p>
          <p className="faq-answer">
            If a basic building is still on the board after the reveal, choose its family or press{' '}
            <strong>Upgrade all</strong> under <strong>Upgrades</strong> in Your cities. To take back
            an upgrade, call an Undo vote on its log entry. Removing the tech alone leaves the
            buildings as they are.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel
          id="faq-gather"
          title="How do I devote a city to the arts or harvest a resource?"
          defaultOpen={false}
        >
          <p className="faq-answer">
            In your open City Management phase, press <strong>Devote to the Arts</strong> on your
            city in Your actions. The panel adds up the culture: one for the city (two for a
            metropolis), what the buildings, wonders and Great People in the outskirts give, and
            the culture icon of a natural wonder. If you have revealed Urban Development and the city
            has two different buildings or wonders in its outskirts, it adds two more, and the
            Indians get one more for each outskirts square with a resource. A scout of
            yours on another square, for example on a building in another city, can be sent to the
            city with a tick. Press <strong>Devote and take N culture</strong> and the culture is
            added to your status. The effects of your civilization, government, techs and cards are
            not counted, nor is the culture a Great Person card gives when you reveal or discard
            it, so you can type another number: the log then says the estimate was something
            else.
          </p>
          <p className="faq-answer">
            <strong>Harvest</strong> lists the resources whose icon is in the city&rsquo;s
            outskirts, or under one of your scouts. Press <strong>Take</strong> next to one and the
            token is put in your player area, ready to pay for a card. A resource the market has
            run out of is greyed out. An enemy figure on a square blockades it, and a building, wonder, Great Person or disaster token on a square covers its resource, so it cannot be harvested. A disaster token also covers the square's culture icon. A resource
            icon is harvested once a turn, also not by two cities or by Feudalism and a city: the game
            refuses a second time, except for an extra action (Ada Lovelace, Supply Drop) and
            Angkor Wat. A city takes one action each
            turn: Build, Start Building Program, Devote to the Arts or Harvest. If the city has
            already acted, the game asks whether you are sure, and you can say yes. The map
            icons were read by eye from the tile images and may be wrong; if so, place the token or
            change the culture by hand as before. Both can be taken back with the same Undo vote as
            your other actions, as long as the culture is not spent and the token is still in your
            area.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation" title="What is reputation?" defaultOpen={false}>
          <p className="faq-answer">
            A percentage that shows how reliably a player sits through live games. <strong>100%</strong> is perfect.
            You see it next to names in the live lobby and at a live table until the game starts, and everybody sees the same number. Tap it to see
            what it is made of: games finished, games left, kicks, missed ready checks and games finished over time.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-points" title="How do reputation points work?" defaultOpen={false}>
          <p className="faq-answer">
            Everybody starts at <strong>75%</strong>. After that:
          </p>
          <ul className="faq-answer">
            <li><strong>+1</strong> for finishing a live game, whether it ends with a military victory, with a winner agreed by all or with somebody else leaving or being kicked.</li>
            <li><strong>0</strong> for finishing a game in which your clock had run out.</li>
            <li><strong>&minus;4</strong> for not answering the ready check in time.</li>
            <li><strong>&minus;10</strong> for leaving a running game, or being kicked. The first time ever is only a warning.</li>
            <li><strong>&minus;20</strong> instead if the previous time was less than 30 days ago.</li>
          </ul>
          <p className="faq-answer">
            Agreeing to stop a game without a winner changes nothing for anybody.
          </p>
          <p className="faq-answer">
            When somebody leaves a running live game, everybody else wins it, and the computer takes the leaver&apos;s seat in
            an unrated copy of the game so that you can play on. It thinks less than a person does, does not trade, and moves
            only while one of you has the game open. A kick ends the game without this.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-old" title="Do old penalties stay forever?" defaultOpen={false}>
          <p className="faq-answer">
            No. A penalty counts in full for six months, half for the next six, and not at all after a year. Finished games keep counting.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-levels" title="What are the reputation levels?" defaultOpen={false}>
          <ul className="faq-answer">
            <li>100%: Perfect</li>
            <li>90% or more: Excellent</li>
            <li>80% or more: Very good</li>
            <li>75% or more: Good</li>
            <li>65% or more: Average</li>
            <li>50% or more: Not good</li>
            <li>25% or more: Bad</li>
            <li>Below 25%: Very bad</li>
          </ul>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-new" title="What does &ldquo;New&rdquo; mean?" defaultOpen={false}>
          <p className="faq-answer">
            The player has no finished, left or missed live game yet, so there is nothing to judge. A new player counts as 75% where a table asks for a minimum.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-minimum" title="Can I play with reliable players only?" defaultOpen={false}>
          <p className="faq-answer">
            Yes. When you create a live game you can ask for a minimum of 50, 65, 75, 80 or 90%. A player below it cannot join. Without a minimum, reputation keeps nobody out. The host can also refuse anybody seated at the table before the game starts; that player cannot take a seat there again, and loses no reputation.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-counts" title="Which games count?" defaultOpen={false}>
          <p className="faq-answer">
            Only live games. Turn-based games and unrated games never change anybody&rsquo;s reputation, so an unrated game is the place to try things out.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-mistake" title="Something went wrong. Can it be corrected?" defaultOpen={false}>
          <p className="faq-answer">
            Yes. The site keeps what happened, not just the number, so an admin can remove an entry that should not be there and the percentage is worked out again.
          </p>
        </CollapsiblePanel>

        <CollapsiblePanel id="faq-reputation-thumbs" title="Can I give other players thumbs up or down?" defaultOpen={false}>
          <p className="faq-answer">
            No. Reputation only reflects what happened in games, never what somebody thinks of you.
          </p>
        </CollapsiblePanel>
      </div>
    </main>
  )
}
