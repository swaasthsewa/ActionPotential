# The Approval desk

Every message ActionPotential writes waits on the Approval desk at `/approvals` until a person approves it. The App never
sends a message itself: an approved draft is handed over to your own WhatsApp or email app, and you press send there.

## What it does

Drafts come from three places: a follow-up after a card given in Expo Mode, a Revive on a stalled deal, and the
`draft_follow_up` tool of the MCP server. Each draft card shows the person, the channel, the text, the evidence it is
based on (up to 10 references) and the result of the consent check:

- "Allowed: they agreed to this kind of message on this channel", or
- "Blocked: this message cannot go out", with the reason.

The steps of a draft:

| Status | Shown as | What you can do |
|---|---|---|
| waiting | "Waiting for you" | Approve, Edit, Skip |
| approved | "Approved" | Open in WhatsApp or Open in email (hand over), Edit, Skip |
| blocked | "Blocked" | Nothing: the reason is shown |
| handed over | not listed | The draft was opened in your own app |
| skipped | not listed | The draft is set aside |

- **Approve** runs the consent check again. If it refuses now, the draft becomes blocked with the reason.
- **Hand over** runs the consent check again, then opens a `wa.me` link (WhatsApp) or a `mailto:` link (email) with the text
  filled in. The draft is marked "Handed over to your own app, not sent". WhatsApp drafts carry the reminder that
  WhatsApp's own policy expects people to have agreed to be contacted.
- **Edit** (up to 5000 characters, subject up to 200) runs the check again and puts the draft back to waiting, so it needs
  a new approval.
- **Skip** sets the draft aside.

Every draft ends with a footer the App adds: the sender line (email only), and a link to the person's receipt page with
the words "To stop further messages, open your receipt and withdraw". A person who agreed verbally also gets a link to
their signed receipt on their first draft.

When a person withdraws, their waiting and approved drafts become blocked at once, with the date and time of the
withdrawal as the reason. Drafts already handed over stay as they are.

Any signed-in member, owner or staff, can approve and hand over.

## Limits

- Nothing is sent by the App. Whether the message was really sent is not tracked after the hand-over.
- A draft written by the AI is checked before it reaches the desk: it must cite its sources, stay within its word limit,
  pass the copy check, and every number in it must appear in the source text. Drafts you edit, and drafts made through
  the MCP server, do not go through this check (the consent check still applies).
- The desk shows the newest 100 open drafts.
- Draft status changes are kept on the draft (who approved it, when it was handed over) but are not written to the audit
  log yet.
- When two people act on one draft at the same time, the second one is refused and nothing is changed.

## Troubleshooting

| What you see | What to do |
|---|---|
| "This draft changed while you were working on it. Reload it and try again." | Someone else acted on it first. Reload. |
| "This was not allowed. The reason is shown on the draft." | The consent check refused. Read the reason on the draft. |
| "A link to your own app could not be made for this person." | The link did not pass the safety check (a WhatsApp number must have 6 to 15 digits). Check the person's number. |
| "This could not be done right now…" on hand over | Often the person has no phone number (WhatsApp) or email address on record. Add it, then try again. |
| "The message needs some text." | The edit was empty. |
| "Keep the message under 5000 characters." | Shorten the text. |
| "This could not be done right now. Nothing was changed. Try again later." | A temporary problem, or an edit of a draft with no footer, which the Web process cannot rebuild yet. Nothing changed. |
| "No drafts are waiting for you" | Nothing to approve. "See stalled deals" opens [Revival](revival.md). |
| A draft says "Withdrawn on …" | The person withdrew through their receipt link. The draft cannot go out. |

How the consent check decides: [Consent records and the ledger](consent.md).

## Since CR-02

- **Opened is not sent.** "Open in WhatsApp" or "Open in email" hands the draft over. Choose "I sent it" once you have sent
  it; only that counts as sent, and it offers a reminder to check for their reply (1, 3 or 7 days, or a day you choose).
- **Write a draft yourself** from a person's page ("Draft message"): only the kinds of message they agreed to are offered,
  with the reason for the others, and numbers are checked as you type. Saving puts it on the desk; nothing is sent.
- **Numbers.** A number in a draft must come from its sources or be one of your business's own (Admin, Business details).
  "500" no longer counts as found inside "15000", and Indian digits are read as numbers.
- **Keyboard shortcuts.** J and K move between drafts, A approves, E edits and S skips. They work once focus is on the desk,
  never while you type or with Ctrl, Alt, Shift or Cmd held. Screen reader users switch to focus mode first.
- **Campaign drafts** can be listed on their own from the campaign page.
