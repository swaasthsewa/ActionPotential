---
name: consent-audit
description: Verify the workspace's Consent Ledger and list the people with no basis to contact them. Use it when the user asks to check consent, audit the ledger, or find who cannot be contacted.
---

# Audit consent

Use only the ActionPotential MCP tools. This skill reads only: it never creates, changes or withdraws consent, and it
creates no drafts. Not legal advice.

## Step 1: Verify the Consent Ledger

Call `verify_ledger`.

- `ok: true`: the consent chain is intact. Say so.
- `ok: false`: report `firstBreakSeq` (the first broken event) and the `message`. Say that the stored ledger is unchanged
  and that the owner should look at the Consent page in the App. Then go on with step 2.

## Step 2: List the people with no basis

Call `people_without_basis`. It returns every active person with no consent in force for any purpose, whether or not they
have a tag or an Event, newest first (at most 100), with the `total`.

- `reason` `no_record`: there is no consent record for the person. Note "no consent record".
- `reason` `none_in_force`: there are records, but none is in force (withdrawn for every purpose, or a minor without a
  guardian's agreement). Note "no consent in force".
- When `shown` is less than `total`, say how many more there are and that the App's People page lists them all.

Withdrawn and erased people are not in this list. Do not look them up any other way.

## Step 3: Explain one person on request

If the user asks why one listed person has no basis, call `explain_consent` with their `personId` and give its
`explanation`. `explain_consent` changes nothing, so it is safe to call.

## Step 4: Report

1. **Ledger**: intact, or the first broken event with the reason.
2. **People with no basis**: the `sentence`, then a list of name, organisation, Events and the reason from step 2. Say
   that the App will block any draft to them, and that consent can be recorded only in the App, never through this server.
3. **Counts**: the `total` of people with no basis, and how many are listed.

End with: "Not legal advice."
