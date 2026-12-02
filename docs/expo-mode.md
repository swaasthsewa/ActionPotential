# Events, the booth poster and Expo Mode

An event in ActionPotential is a trade show, corporate event, school or college event, or any other place where you meet
people. Each event gets a booth poster with a QR code for visitors, and Expo Mode for capturing business cards on a phone.

## What it does

### Set up an event (owner only)

1. Save a grievance contact in Admin, on the Workspace tab, first. Without it, adding an event is refused.
2. On `/events/new`, enter the name (up to 120 characters), the kind, the venue (optional, up to 200 characters) and the
   dates (optional, written as year-month-day).
3. The notice visitors read is the workspace's own text from Admin, Workspace, or the standard text. The exact words and a
   version are saved with the event, so later changes there do not change what earlier visitors agreed to.

### Print the booth poster

The event page `/events/<id>` holds an A5 poster. Print the page and only the poster is printed. It shows the event name,
the venue, a QR code, the booth address in large type under it, the notice, the grievance contact and "Not legal advice."

- The QR code holds exactly the booth address, `<site address>/c/e/<token>`. It is drawn with error correction level M
  and a light margin of four modules, black on white in every colour theme.
- The token is derived from the event and the server's consent master key, so the poster shows the same address every
  time you open it. Only a hash of the token is stored.

### Visitors sign up at the booth

Scanning the QR code opens the visitor form. The visitor gives a name and a phone number or email address, and ticks what
they agree to. Every box starts unticked:

- Follow up with me about what we talked about
- Send me updates about this event
- Send me news and offers by email
- Send me news and offers on WhatsApp
- Send me updates about admissions (school or college events only)

Sending the form records one signed receipt per ticked purpose and channel, and opens the visitor's private receipt page,
where they can see what they agreed to and withdraw. See [Consent records and the ledger](consent.md).

### Capture cards in Expo Mode

Open Expo Mode from the event page ("Open Expo Mode"). Owner and staff can both use it.

1. Choose how the person agreed. The choice is remembered for the event on this phone:
   - "Not asked" (the default): nothing is recorded, and there is no basis to contact them yet.
   - "They gave me their card for a follow-up": a follow-up receipt (method "card given").
   - "They agreed verbally to updates": an event-updates receipt that names the staff member and the time.
2. Take the photo of the card, then tap Hot, Warm or Cold. The capture is saved on the phone at once. A note (up to 1000
   characters) can be added or changed while the capture waits to be sent.
3. Captures are sent when the phone is online: on load, when the network comes back, every 15 seconds and after each
   save. The same capture sent twice is stored once.
4. The Worker reads the card, creates or finds the person when the card has a name and an email or phone, records the
   receipt for the agreement you chose, and, for a card given for a follow-up, writes a follow-up draft to the Approval
   desk if the consent check allows it.
5. The event page then lists the captured cards with their fields, and an event summary names the gaps, for example
   "2 people were not asked, so there is no basis to contact them yet."
6. Open a captured card to check its fields next to the photo on `/captures/<id>`. Fields read with low confidence are
   marked "needs check". Confirming saves your corrections and deletes the photo.

## Limits

- **Offline:** Expo Mode keeps captures in the phone's browser storage and works without a network, but only after the page
  was opened once on that phone while online. Clearing the browser's site data deletes captures that were not sent.
- **Photos:** JPEG or PNG. HEIC photos are refused. A photo over 10 MB is scaled down on the phone before it is saved.
- **Photo retention:** a card that was read keeps its photo until a member confirms it on the card review screen. A card
  that could not be read, or is not a business card, has its photo deleted once processed.
- **Card reading is simulated** in Sandbox_Mode: a fixed reader picks one of six synthetic cards from the photo, so a real
  card shows a sample card, and every such card carries the *Simulated* label. Outside Sandbox_Mode the reader uses Amazon
  Bedrock vision, which has not been run live. Without either, a capture says "Card reading is not set up on this site yet."
- The capture time comes from the phone. A time in the future is replaced by the server time.
- The visitor form needs JavaScript (it solves a small proof-of-work before it can be sent) and is rate limited per
  network address.
- The poster's print layout has not been checked on paper yet.

## Troubleshooting

| What you see | What to do |
|---|---|
| "Add a grievance contact in Admin, on the Workspace tab…" | Open Admin, Workspace, and save the contact, then add the event. |
| "This photo is in HEIC format…" | Set the camera to JPEG ("Most Compatible" on iPhone) and take it again. |
| "Offline. N waiting to sync…" | Nothing is lost. The captures are sent when the phone is back online. |
| "You are signed out…" | Sign in again. The captures stay on the phone and are sent after sign-in. |
| "Refused" next to a capture | The server refused that photo with the reason shown. Remove it from the phone and take it again. |
| "You are offline, and this page has not been opened on this phone before." | Open Expo Mode once while online. |
| "Could not be read: take the photo again" | Retake the photo in better light, flat and in focus. |
| "Today's AI budget for this workspace is used up…" | The card is read again later, on its own. |
| "No follow-up drafted: they agreed to updates, not to a follow-up." | Expected: a verbal agreement covers event updates only. |
| A visitor sees "Wait a moment for the form to get ready…" | The form needs JavaScript on, and a few seconds after it opens. |
| The QR code does not scan | Print at full A5 size, keep the white margin around the code, and avoid glossy glare. The address under the code works too. |
