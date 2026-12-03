# Adding people and the person page

People come from cards, imports and the visitor form. You can also add someone by hand.

## What it does

- **Add a person** (the quick lead): on People, the Pipeline and Today, or from the command palette (Ctrl K or Cmd K,
  "Add a person"). Give a name, a phone or an email, and optionally the organisation, a quoted value in ₹, a note, and how
  they agreed:
  - "They gave me their card for a follow-up" records a basis for a follow-up, as a card capture does;
  - "They agreed out loud to event updates" records their spoken agreement, with your name and the time;
  - "Ask them to scan the booth QR" records nothing and shows the booth QR, so they agree themselves.
  Tick "Draft a follow-up now" to put a short draft on the Approval desk. Everything works by keyboard: the name has focus
  and Enter saves. Without JavaScript, the same form is at `/people/new`.
- **Possible duplicates.** When the phone or email is already someone's, a new person is made with only the details no one
  else holds, nothing is recorded, and the match waits on `/review` under "Added by hand". "Same person: merge into the one you had"
  merges the two (it can be undone); "Keep as two people" closes it. A match with a person who withdrew is shown as "A person who
  withdrew", never by name.
- **On a person's page:** Draft message (only the kinds of message they agreed to are offered, and numbers are checked as
  you type), Add reminder, Edit deal value (with an audit row), and for a student under 18 whose guardian agreed, "Draft
  admissions update", which drafts a message to the guardian.

## Limits

- A quoted value is digits with commas and up to two decimals; "5 lakh" or "50k" is refused with the reason.
- Won or lost deals cannot have their value edited.
- Adding someone never adds details to an existing person or brings back a person who withdrew.

## Troubleshooting

- **The follow-up was refused.** "They agreed out loud to event updates" covers event updates, not a follow-up; ask them to
  scan the booth QR, or choose "They gave me their card for a follow-up" if they did.
- **The person I added is on Review.** Their phone or email matched someone already listed; decide on `/review`.
