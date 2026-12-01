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

## Step 2: Find the people to check

The server has no "list everyone" tool, so search for them:

1. If the user named an Event, an organisation or a name, call `search_people` with it.
2. Otherwise call `search_people` once for each tag: `hot`, `warm` and `cold`, and once for each Event name the hits show.
   Tell the user that people with no tag and no Event may be missing from the audit, and offer to search by name.
3. Merge the hits by `personId`. Count the hits that hold only a `status` (`withdrawn` or `erased`); report the count, with
   no names, and do not look them up any other way.

## Step 3: Check each person's basis

For each active person, call `explain_consent` with their `personId`.

- No receipts: the person has no basis. Note "no consent record".
- Receipts, but every one has a `withdrawn` entry in `history`: no basis left. Note "withdrawn for every purpose".
- At least one receipt in force: the person has a basis. Note its purpose and channel.

`explain_consent` changes nothing, so it is safe to call for everyone.

## Step 4: Report

1. **Ledger**: intact, or the first broken event with the reason.
2. **People with no basis**: a list of name, organisation and the reason from step 3. Say that the App will block any
   draft to them, and that consent can be recorded only in the App, never through this server.
3. **Checked**: how many people were checked, how many have a basis, and how many are withdrawn or erased.

End with: "Not legal advice."
