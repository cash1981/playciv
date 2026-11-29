# Mail failover between Resend and Mailjet

- **Slug:** `mail-failover-384` · **Branch:** `feat/mail-failover-384` · **Owner:** orchestrator + coder (Claude Sonnet 5.5) · **Status:** in progress

## Goal

Issue #384 "Mail improvement". Resend's free plan allows 100 mails a day, Mailjet's 200.
The human's words (translated): count the mails sent per day and store the counter in the
database so it survives restarts; reset it every day. Send with the default provider until
the daily limit is used up, then send the rest of the day with the other provider; the next
day the default provider is used again. An admin-panel option lets the human choose the
default provider (Resend or Mailjet) and the daily limit (e.g. Mailjet as default with 200,
or Resend with 50 before switching to Mailjet). It works both ways: with Mailjet as default,
Resend takes over once the limit is reached.

Agreed with the human:

- The day is the **UTC calendar day**; the counter resets at 00:00 UTC.
- A batch that crosses the limit is **split**: the mails the default provider still has room
  for go to it, the rest to the other provider in the same call.
- A **429 (quota)** answer from the default provider, before the counter reached the limit,
  also falls back to the other provider (the counter may be behind). Other errors fail as
  they do today.
- Mailjet has no limit of its own in the app ("we will not care about that").

## Scope

**In:** D1 tables for the settings and the daily counter; a Mailjet mailer (Send API v3.1) with
`sendBatch`; a failover mailer that wraps both and reads the settings and counter; admin API
and an admin-panel card to read and change default provider and daily limit and to see today's
counts; wiring in the Worker (fetch and both crons) and the Node server entry; tests; docs.

**Out:** unsubscribe handling, Mailjet webhooks or templates, a per-provider limit for the
non-default provider, retrying failed mails, changing the broadcast queue's per-run size
(still 50 by default; the admin can raise it later).

## Reference

- Current code: `packages/server/src/mail.ts` (`Mailer`, `MailError`, `createResendMailer`),
  `packages/worker/src/index.ts` (`buildMailer`, `enabled` flag of the turn reminders),
  `packages/server/src/notifications.ts` (`sendBatch` use, `BROADCAST_BATCH_SIZE`),
  `packages/server/src/routes/admin.ts`, `packages/server/src/store/{types,d1,json-file}.ts`,
  `packages/web/src/views/AdminView.tsx`, `packages/web/src/lib/api.ts`.
- Migrations live in `packages/worker/migrations/` (next number is 0008).
- Secrets already set on the Worker: `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`;
  `RESEND_API_KEY`, `MAIL_FROM` exist. `noreply@playciv.app` is validated at Mailjet and the
  domain passes SPF and DKIM.
- Mailjet Send API v3.1: `POST https://api.mailjet.com/v3.1/send`, HTTP Basic auth
  (`API key:Secret key`), body `{ Messages: [{ From: {Email}, To: [{Email}], Subject,
  TextPart, HTMLPart? }] }`, at most 50 messages per call. A 200 response carries a `Status`
  per message (`success` or `error`); a 4xx carries `ErrorMessage`/`Messages[].Errors`.
  Verify against Mailjet's documentation before relying on this shape.

## Approach

1. **Storage** (migration `0008_mail_settings.sql`, `Repository` interface, D1 and JSON-file
   stores): `mail_settings` (one row: `default_provider` `resend|mailjet`, `daily_limit`
   integer, default `resend` and `100`) and `mail_usage` (`day` UTC `YYYY-MM-DD`, `provider`,
   `count`; primary key `(day, provider)`). The default-provider count is reserved atomically
   (one `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`-style statement, or the nearest D1
   equivalent) so two concurrent sends cannot both take the last slot; release the reservation
   when the send throws.
2. **`createMailjetMailer`** in `mail.ts` next to the Resend one, same `Mailer` shape, own
   timeouts, `MailError` with status and detail, `sendBatch` chunked to 50 per request.
3. **`createFailoverMailer`** (new `mail-failover.ts`, pure over an injected clock and
   repository): per call reads settings and today's count, picks default or other, splits a
   batch at the limit, falls back on a 429 from the default provider and sets today's default
   count to the limit so later calls skip it. With only one provider configured it uses that
   one without counting limits; with none it is `noopMailer`.
4. **Admin API** `GET /api/admin/mail-settings` (settings, today's counts, which providers are
   configured) and `PUT /api/admin/mail-settings` (provider and limit, limit an integer
   1..10000), both admin-only and validated like the neighbouring routes.
5. **Admin panel**: a "Mail provider" card in `AdminView` with a provider select, a daily-limit
   number input, Save, and today's counts. Mobile first: one finger, large targets, no
   horizontal scroll.
6. **Wiring**: `buildMailer` in the Worker and the Node server entry build both providers from
   the environment. The turn-reminder `enabled` flag is true when either provider is
   configured. `.env.example` and the comments in `wrangler.jsonc` are updated.

## Claimed paths

- `packages/server/src/mail.ts`, `packages/server/src/mail-failover.ts`,
  `packages/server/src/routes/admin.ts`, `packages/server/src/store/types.ts`,
  `packages/server/src/store/d1.ts`, `packages/server/src/store/json-file.ts`,
  `packages/server/src/index.ts`, `packages/server/src/lib.ts`, `packages/server/.env.example`
- `packages/server/test/` (new and touched mail, admin and store tests only)
- `packages/worker/src/index.ts`, `packages/worker/migrations/0008_mail_settings.sql`,
  `wrangler.jsonc`
- `packages/web/src/views/AdminView.tsx`, `packages/web/src/views/AdminView.test.tsx`,
  `packages/web/src/lib/api.ts`
- `docs/agents/decisions.md`, `docs/agents/limitations.md`

## Acceptance criteria

- [ ] Counter, settings and the default provider survive restarts (stored in D1 and the JSON
      store); the counter is per UTC day and a new day starts at zero.
- [ ] With Resend as default and limit N: mail N+1 of the day goes to Mailjet; the next UTC day
      starts on Resend again. With Mailjet as default, the mirror image.
- [ ] A batch crossing the limit is split between the providers; none is sent twice or lost.
- [ ] A 429 from the default provider falls back to the other; any other provider error is
      thrown as before (`MailError`), and the counter is not left inflated by a failed send.
- [ ] Only one provider configured: that one is used; none: no-op, as today.
- [ ] Admin can read and change provider and limit; non-admins get 403; bad input is rejected.
- [ ] Mailer tests use an injected `fetch` and clock; no test talks to a provider.
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass
- [ ] Hidden information: the settings route exposes no API keys or secrets, only whether each
      provider is configured; a test proves it.
- [ ] Browser check: the admin card on a phone-width viewport (or disclose that it was not
      checked).

## Open questions

None blocking. The live claim `civ-review-373` lists `api.ts` and `decisions.md`, but its PR
#373 is merged, so the claim looks stale; this task claims only the files it needs.
