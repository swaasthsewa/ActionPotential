# The review queue

The review queue at `/review` holds what the App was not sure about, so that a person decides before it is used.

## What it does

The page has four parts.

- **Accept at once.** For each import, the number of high-confidence details not yet confirmed, with a button
  "Accept all N" that confirms them in one step.
- **Details to check.** Each item shows why it is there, the detail, the words it came from (under "Evidence") and a link
  to its import. The reasons are:
  - "Not sure about this detail": a detail extracted with low confidence. It is not treated as true until you confirm it.
  - "This item was held back": the source looked like it held instructions aimed at the assistant, so it was not read.
  - "This item could not be read": nothing could be taken from the source safely, or a detail did not match the words
    of the source and was dropped.
- **Possible duplicates.** Two people who may be the same person, with the reason they were not merged on their own:
  the same name at the same organisation with no shared address or number, a shared team address such as `info@`, or a
  phone number used by several names.
- **Merged.** The newest 50 merges, made automatically or by a reviewer, each with its rule, the matched value, the
  date and "Undo stitch / split source".

Actions:

| Action | Effect |
|---|---|
| Confirm | The detail is treated as true and is used to match people again. |
| Edit, then Save and confirm | You type the corrected detail (up to 500 characters); it is saved and confirmed. |
| Reject (or Dismiss for an item with no detail) | The item leaves the list and is not used. |
| Merge into one person | The two people become one person. The merge keeps both records, so it can be undone. |
| Keep as two people | The two stay separate people. |
| Undo stitch / split source | Both people are back as they were before the merge, and they are never merged again automatically. |

Every action writes one entry to the audit log, with personal values masked. A confirmed or edited detail starts a new
"resolve people" step for its import in the Worker.

## Undoing a merge

Every merge keeps both records, so it can be undone from two places: the "Merged" list on this page, and the merge audit
card on the person's page (`/people/<id>`, on the Stitch Board), which shows the merges that joined that person. Undo
restores the two people exactly as the merge found them and marks them to be kept apart, in one step with one audit row.
The matched value is shown to members on screen but never written to the audit log.

When a later merge changed one of the two people, undo that later merge first; the page says which one. Role addresses
and shared booth phones are never merged automatically.

Any signed-in member of the workspace, owner or staff, can act on the queue.

## Limits

- The page shows the newest 200 items and up to 100 possible duplicates.
- Card fields from Expo Mode are checked on their own capture page (`/captures/<id>`), where a field read with less than
  0.7 confidence is marked "needs check". They are not part of this list.
- The "Merged" list shows the newest 50 merges.
- The simulated extractor gives only high or medium confidence, so in Sandbox_Mode the "Not sure about this detail"
  items are rare. Live extraction with Amazon Bedrock has not been run.

## Troubleshooting

| What you see | What it means |
|---|---|
| "Someone already decided this item. Nothing was changed." | Another member acted first. Reload the page. |
| "This item is no longer in the list. Nothing was changed." | The item was resolved or removed. Reload the page. |
| "This item has no detail to confirm or edit. You can dismiss it." | Held-back and unreadable items have no detail. Check the source by hand, then dismiss. |
| "Type the corrected detail before you save it." | The edit box was empty. |
| "That import has no high-confidence details left to accept." | They were already accepted. |
| "This could not be done right now…" | Nothing was changed. Try again later. |
| "Undo the later merge first: it changed one of these people after this one. Nothing was changed." | Undo the newer merge named on the card, then this one. |
| "That merge was already undone. Nothing was changed." | Someone undid it first. Reload the page. |
| "Nothing is waiting for your review" | Nothing needs a decision. "See your imports" opens the list of imports. |

Where the details come from: [Imports](imports.md).
