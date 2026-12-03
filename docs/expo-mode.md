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
2. Take the photo of the card ("Capture"), then tap Hot, Warm or Cold; or tap the tag first and then take the photo. The
   second tap saves the capture on the phone at once. Type the optional quick note (up to 1000 characters) before that
   tap; it can still be changed while the capture waits to be sent, and on the card review page after it is sent.
   Two more modes sit next to Card photo:
   - **Badge QR:** point the camera at the visitor's badge. When its QR code holds a vCard or MECARD, the details come
     from the code, no photo is sent and no AI reads anything. The card review page says "From the badge QR". A code that
     holds only a link keeps the photo path and says so.
   - **Voice note:** take the card photo, then record a note of up to 60 seconds instead of typing one. After the sync,
     speech to text and the `voice_transcribe` purpose turn it into the note, and the recording is deleted whatever the
     outcome. In Sandbox_Mode the text comes from the Simulator and is labelled *Simulated*. A minor at a college fair
     gets no voice note; the chip says why.
   A chip the phone cannot run (no camera QR reading, no microphone) is disabled with "Coming soon" and the reason.
3. Captures are sent when the phone is online: on load, when the network comes back, every 15 seconds and after each
   save. The same capture sent twice is stored once.
4. The Worker reads the card, creates or finds the person when the card has a name and an email or phone, records the
   receipt for the agreement you chose, and, for a card given for a follow-up, writes a follow-up draft to the Approval
   desk if the consent check allows it.
5. The event page then lists the captured cards with their fields, and an event summary names the gaps, for example
   "2 people were not asked, so there is no basis to contact them yet."
6. Open a captured card to check its fields next to the photo on `/captures/<id>`. Fields read with low confidence are
   marked "needs check". Confirming saves your corrections and deletes the photo. The booth note can be edited there at
   any time; the audit log records that it changed, not what it says.
7. The event page's "Post-event recap" shows the median capture time (from opening Expo Mode, or the previous save, to
   the save), the cards captured, and the visitor QR self-consent share: the people who filled in the booth form
   themselves, out of everyone reached at the event (those people plus the people read from cards). Each says "Not
   measured yet" until there is data. "Copy visitor link" copies the booth form address, never a visitor's receipt link.
   The standee QR beside it is the same booth code, black on white, to show on a tablet or a lock screen.

The network pill at the top follows the phone's connection: "Online", or "Offline: saving on this phone". In a demo copy,
tapping it simulates offline, so captures stay in the queue until you tap it again. The queue card lists each capture with
"Queued offline" or "Synced once". The capture button reads "Capture in under 10 seconds" only when the median of the last
20 timed captures (this phone's own, or the workspace's when the phone has none) is under 10 seconds.

## Limits

- **Offline:** Expo Mode keeps captures in the phone's browser storage and works without a network, but only after the page
  was opened once on that phone while online. Clearing the browser's site data deletes captures that were not sent.
- **Photos:** JPEG or PNG. A HEIC photo is converted to JPEG on the phone when its browser can decode HEIC (not yet checked
  on a real iPhone); otherwise Expo Mode asks for a JPEG photo. A photo over 10 MB is scaled down on the phone before it is saved.
- **Capture times** come from the phone's clock. A start and save more than 10 minutes apart, or in the wrong order, are
  not counted.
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
| "Use a JPEG photo…" | This browser cannot read HEIC. Set the camera to JPEG ("Most Compatible" on iPhone) and take it again. |
| "Offline. N waiting to sync…" | Nothing is lost. The captures are sent when the phone is back online. |
| "You are signed out…" | Sign in again. The captures stay on the phone and are sent after sign-in. |
| "Refused" next to a capture | The server refused that photo with the reason shown. Remove it from the phone and take it again. |
| "You are offline, and this page has not been opened on this phone before." | Open Expo Mode once while online. |
| "Could not be read: take the photo again" | Retake the photo in better light, flat and in focus. |
| "Today's AI budget for this workspace is used up…" | The card is read again later, on its own. |
| "No follow-up drafted: they agreed to updates, not to a follow-up." | Expected: a verbal agreement covers event updates only. |
| A visitor sees "Wait a moment for the form to get ready…" | The form needs JavaScript on, and a few seconds after it opens. |
| The QR code does not scan | Print at full A5 size, keep the white margin around the code, and avoid glossy glare. The address under the code works too. |

## Since CR-02

- **No silent "Not asked".** Nothing is preselected for how the person agreed. A save with no answer, or with "Not asked",
  shows "No follow-up will be drafted. Ask now" with two buttons: "Show a QR linked to this card" and "Show the visitor QR".
  The event page counts not-asked captures with an "Ask via QR" link.
- **The handshake QR.** "Show a QR linked to this card" opens a full-screen QR once the card has reached the server. The
  visitor scans it, answers the booth form on their own phone, and their own agreement and receipt are linked to that card,
  with a draft waiting on the desk. The QR works once and lasts 30 minutes; offline, the booth QR is shown instead. No QR is
  made for a visitor under 18. The booth form also offers "Save our contact": your business name and its own phones and
  emails from Admin, Business details.
- **Sync problems are shown.** If you are signed out, the page says "Sign in again to sync N cards" with a link that brings
  you back; if the server is busy, it says "Will retry". Cards stay on the phone until they are sent.
- **The installed app opens offline** on the event list, and the capture screens you opened before still work.
- **Cards with no readable name** are kept for review with their photo instead of being dropped; for a student under 18 only
  the photo and the guardian contact are kept until review.
- **Card batches.** "Upload a card batch" on an event page takes up to 200 photos. It shows the estimated AI cost first
  (₹0 in Sandbox mode) and reads nothing until you confirm. Each card then goes to card review. Tick "These people gave me
  their cards for a follow-up" only if they did. In a demo copy, "Upload 12 sample cards" does the same with sample cards.
- **Staff recap (owner only).** Per staff member: captures, consent rate and drafts approved, plus the event's quoted
  pipeline. "Print the event packet" opens a page for the browser's Save as PDF.
