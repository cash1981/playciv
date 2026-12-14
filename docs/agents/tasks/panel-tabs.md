# Panel tabs (#423, on top of PR 392)

## Goal

The panels under "Your actions" (Your cards, Draw, Techs for a spectator, Chat and orders, Other players' hands, Battle,
Social policy, Coins, Wonders in play, Log, Revealed and Discarded Items) can be shown as one row of tabs, one panel at a
time, instead of one long vertical stack.

## Decisions from the human

- Only the panel stack becomes tabs. Board and Your actions stay where they are.
- New Display setting "Panel layout": Auto / Stacked / Tabs. Auto = tabs on a wide window, stacked at 900px and below
  (the existing stacked breakpoint) and where `matchMedia` is missing.
- The page shortcuts (Board, Actions, Your cards, Tech tree) stay and get the other panels as shortcuts when stacked; in
  tabs mode every shortcut and every `goToPanel` selects the tab first.
- One tab at a time; the chosen tab is remembered per browser.

## Acceptance

- Mobile first: tab buttons are at least 44px tall, the row scrolls sideways at 900px and below.
- A panel that is not shown (no opponents, no social policy) has no tab; a remembered tab that is missing falls back to the
  first one without forgetting the choice.
- Inactive panels stay mounted (hidden), so drafts and fetched data survive a tab change.
- Existing stacked behaviour is unchanged.
