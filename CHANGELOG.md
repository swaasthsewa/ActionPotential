# Changelog

One entry per feature (AC-R32.12). Newest first.

## Entry template

```
## <feature name> (<date>)

- What changed, in plain words.
- Requirement ids: AC-R...
```

## Unreleased

## Email and password sign-in (2026-12-08)

- Added sign-up (creates the account, a Sandbox workspace and its owner), sign-in and sign-out with memory-hard scrypt password hashing, 14-day sessions stored as hashes in Postgres, the `/signin` and `/signup` pages and their route handlers. There is no magic link and no email reset. Own code is used instead of better-auth because it cannot be installed here; the pages, routes and migration 0011 are unrun. Requirement ids: AC-R1.1a, AC-R1.1b, AC-R33.7 (not met as worded), AC-R35.1.

## Worker loop, health route and middleware (2026-12-08)

- Added the Worker claim loop with graceful stop, the Scheduler tick loop, a lazy Postgres pool factory, the `/api/health` route (Web process and database reachability, no personal data) and `middleware.ts` (security headers on every response, rate limits on the visitor form, receipt and withdrawal routes with a Retry-After). The Next.js files and the Postgres pool are unrun; no process entry point starts the loops yet. Requirement ids: AC-R30.1, AC-R30.3, AC-R30.4, AC-R30.5, AC-R32.1, AC-R32.2, AC-R32.3, AC-R32.4.

## Mailbox parser gaps (2026-12-06)

- The mailbox parser now turns HTML-only mail into text and flags a mail with an empty body. It splits mbox files on real "From " separator lines even without a blank line before them, and no longer splits on body lines such as "From the desk". A closing line after "Thanks" stays in the body unless it looks like a name.
- Requirement ids: AC-R6.1, AC-R6.3a

- Review fixes for next action and revival: one shared rule decides why a person cannot be revived (said no, minor, revived in the last 90 days), so the next action and the revival draft cannot disagree; only follow up and revive are marked draftable; a revival for an unknown person is refused with a reason instead of throwing; a stall reason with an empty quote or source falls back to unclear; the withdrawal date is shown in the workspace offset. Requirement ids: AC-R9.2, AC-R10.2, AC-R10.5.
- Revival engine: finds stalled deals, names the likely reason with a quote, scores revival candidates 0 to 100 (0 for "chose another option" or a clear no), and drafts a short revival message of 70 words or fewer through the draft service. Refuses a person who said no, withdrew, has no basis, is a minor or was revived in the last 90 days. Not yet attached to a job or page. Requirement ids: AC-R10.1, AC-R10.2, AC-R10.3a, AC-R10.3b, AC-R10.4, AC-R10.5, AC-R10.6a, AC-R10.6b, AC-R10.6c.
- Next action rules: one next action per person (no contact, review, follow up, revive or nurture), first matching rule wins, times from the Clock. Not yet attached to the pipeline. Requirement ids: AC-R9.2, AC-R9.2.1, AC-R9.2.2, AC-R9.2.3, AC-R9.2.4, AC-R9.2.5, AC-R9.2.6, AC-R9.2.7, AC-R10.5.
- Consent core: signed receipts with salted field hashes, a hash-chained append-only ledger, a verifier and exporter that share one code path, a consent gate that fails closed, and basis recording for QR, card, verbal and imported conversations. Requirement ids: AC-R12.1, AC-R12.2a, AC-R12.2b, AC-R12.6a, AC-R12.6b, AC-R36.1, AC-R36.8, AC-R37.1, AC-R37.9.
- Job outcomes are guarded by a lease token, leases are renewable and configurable, and one attempt ceiling is shared by claim and run. Migration 0006. Requirement ids: AC-R33.4.

- WhatsApp parser: reads a `.txt` or `.zip` export (media never opened), Android and iPhone lines, 12 and 24-hour times, day-first and month-first dates (reports when both remain possible), multi-line messages, system lines, media and deleted placeholders, right-to-left and Indian-language text; never throws. Requirement ids: AC-R5.1, AC-R5.2, AC-R5.3a, AC-R5.6, AC-R5.14.

- Drafts and withdrawal: every draft checks the consent gate when created, approved and handed over, opens in the user's own WhatsApp or mail app and is recorded as handed over, never sent; each message carries the sender (email) and the stop line linked to the receipt page; withdrawing a purpose blocks its open drafts in one transaction. Also: the worker renews a job lease while its handler runs, QR consent is recorded all-or-nothing, and ledger verification reports whether keys were pinned. Requirement ids: AC-R11.2a, AC-R11.5, AC-R11.10, AC-R12.4b, AC-R12.4d, AC-R36.10, AC-R39.3, AC-R39.4.

## Kiro showcase scaffolding (2026-11-30)

- Added the repository scaffold, steering files, hooks H1 to H10, build-time MCP configuration, custom agents and the
  project logs.
- Requirement ids: AC-R15.1, AC-R16.1, AC-R17.1, AC-R18.1, AC-R21.1, AC-R49.3, AC-R49.4, AC-R49.5

- Identity resolution: people sharing a normalised email or phone merge automatically with a snapshot so a merge can be undone exactly; name and organisation matches, role addresses (info@, sales@ and similar) and phones held by 3 or more names are proposed for review instead. Import order does not change the result. Requirement ids: AC-R8.1, AC-R8.2, AC-R8.3, AC-R8.4, AC-R8.5, AC-R8.6.

- Review fixes: withdrawal no longer overwrites a draft that was handed over first, a lost race when blocking reports that the draft changed, a retyped footer is not duplicated on edit, and a merge you undid stays undone even when a third person links both. Requirement ids: AC-R8.3, AC-R11.10, AC-R12.4b.
- Review fixes: the WhatsApp parser no longer calls a file ambiguous because of one out-of-order line and lists only valid date orders, encrypted zip entries give a clear zip error, and withdrawal reports a draft handed over on its last retry. Requirement ids: AC-R5.2, AC-R5.3a, AC-R12.4b.
