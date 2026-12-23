# Tidy the admin page (issue #484)

- Group the admin page into tabs: Users (accounts, reputation), Email (write,
  mail provider), Games (house rules, clean up). One section shown at a time.
- A section is mounted when first opened and then kept, so drafts, results and
  open edits survive a tab change, and it loads its data when opened.
- One email form for both ways of sending: "Over several days" (default) or "Now".
- Nothing that works today is lost; touch-sized controls, no sideways scroll at 360px.
- No server, API or engine change.
