# Campaigns, exports and print pages

A campaign prepares one waiting draft for each person who agreed to a kind of message on a channel. Nothing is sent: each
draft waits on the Approval desk, and a person approves it and opens it in their own WhatsApp or email app. Campaigns,
exports and print pages are for the workspace owner.

## What it does

- **Audience.** On `/campaigns`, choose a purpose (marketing by email, marketing by WhatsApp, event updates, admissions
  updates or follow-up), a channel, and optionally an event, a card tag or a deal stage. The counts update as you choose,
  for example "28 eligible · 4 no marketing opt-in · 2 withdrawn". Each person left out has one reason: no basis for this
  purpose, withdrawn, under 18, no number or address for the channel, or they said no.
- **Message.** One template with an optional `{name}`. Every number in it must be one of your business's own numbers
  (Admin, Business details); a number that is not is named before you can save.
- **Waves.** Launching a wave checks the audience again, so anyone who withdrew since the preview is left out, and makes up
  to 100 waiting drafts, each with the person's own withdraw link. People already drafted by the campaign are not drafted
  again; the rest wait for the next wave. The campaign page shows each wave's drafts waiting, approved, opened and sent.
  "Open its drafts on the Approval desk" lists only that campaign's drafts.
- **CSV exports** of people, the pipeline and an audience: UTF-8 with a byte order mark so Excel reads it, at most 10,000
  rows a file. A cell that would start a formula is prefixed with `'`. Erased people show as "Erased person" with no
  details; withdrawn people show with their status and no phone or email. Each export is in the audit log, with its kind
  and row count only.
- **Print pages.** "Print this receipt" on the consent ledger and "Print the event packet" on an event page open pages made
  for the browser's own Save as PDF. The receipt shows its hashes, whether its signature checks out, and a QR to the
  signed-in Verify page. The event packet shows the recap, the staff table and the event's pipeline.

## Limits

- No campaign sends anything, and none reaches a person under 18.
- A campaign is not edited after it is saved; to change the message, save a new campaign.
- The verify QR on a printed receipt opens a page for signed-in members of this workspace only. Nothing is published.

## Troubleshooting

- **The counts say "no basis" for people you expected.** A basis is per purpose and channel: someone who agreed to a
  follow-up by email has not agreed to marketing on WhatsApp.
- **A wave made no drafts.** Everyone left was already drafted, or each draft was refused (the reason is listed per person).
- **The CSV looks wrong in Excel.** Open it with File, Open rather than a double click, and choose UTF-8 if asked.
