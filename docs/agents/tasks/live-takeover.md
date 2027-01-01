# Computer takes over when a player leaves a live game (issue #522)

The human's answers, 2027-01-01:

- Leaving ends the game as today (the leaver loses, every remaining player wins), **and** the computer then takes the
  leaver's seat automatically so the others can play on, unrated.
- All live games, 2 to 5 players.
- Only leaving. A kick ends the game as before.

Design: the finished game is left as it is; the play goes on in a new unrated copy of it, so highscore, rating and
reputation need no change.

Added by the human the same day: against the computer a culture, tech or economic victory is decided when the turn is
over, by the Advanced Tiebreaker (FAQ 2.0 p. 6). See "Victories" in `decisions.md`.

Done when tests cover the engine copy, the server route and the page's move to the copy, computer-only games with 3 to 5
players finish, and a review finds nothing above a nit. Delivered on `computer-live-takeover`.
