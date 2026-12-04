# Submission video: process flow, script and shots

The video is 3 minutes or less (PRD section 15.3; CR2-R47.3). The voice-over below is the PRD's, word for word: the PRD
keeps it unchanged. This page shows how each section is shown on the live site, which clip or picture carries it, and how
the clips are recorded.

Live site: <https://actionpotential.axontrigger.com>. Every product shot is a demo copy (sign in as the owner persona on `/demo`),
so all names, quotes and numbers on screen are sample data.

## The process flow (feature graph)

`docs/video/feature-graph.png` is the whole product on one screen, in the Kiroween theme: six lanes (Capture, Understand,
One person, Consent gate, Act, Hand over), the loop from an outcome back to Today, and the Kiro build layer underneath. Each
lane ends with one fact from the demo (600 messages and 140 mails, Priya Nair's three sources, Kabir Mehta's score of 82).

| File | Use in the video |
|---|---|
| `feature-graph.png` | The overview: hold it under the first line of the voice-over, and again before the end card |
| `feature-graph-step-1.png` to `-6.png` | A one-second bumper at the start of each section, with that section's lane lit |
| `feature-graph-step-7.png` | The Kiro section (the build layer lit) |
| `end-card.png` | 2:55 to 3:00: logo, URL and category |
| `video-out/feature-graph-reveal.webm` | About 9 seconds: the lanes draw in one after another (for the opening or the Kiro section) |

The source is `docs/video/feature-graph.html`. To change a word, edit the HTML and run:

```
node --experimental-strip-types scripts/video/feature-graph.ts
```

## Script and shot list

| Time | Voice-over (PRD 15.3, unchanged) | On screen | Clip or picture | Lane |
|---|---|---|---|---|
| 0:00–0:15 | "Indian businesses meet their buyers at events, on WhatsApp and in email. Almost none of it reaches a pipeline." | A desk drawer of cards and a phone full of WhatsApp chats, or the feature graph drawing in | Camera footage, or `feature-graph-reveal.webm` | — |
| 0:15–0:45 | "Upload a chat export. ActionPotential finds the people, the prices you quoted and the promises you made, with the exact line for each." | The sample Hinglish chat imported: People, Prices quoted (one opened to its line), Promises (the overdue one opened) | `shot-2-whatsapp.webm` | 1, 2 |
| 0:45–1:10 | "Add your mailbox. The same person from three places becomes one timeline." | The mailbox import (96 newsletters skipped), then Priya Nair: the Stitch board traces the card, the chat and the mail thread, then a Timeline Evidence | `shot-3-one-person.webm` | 3 |
| 1:10–1:40 | "It finds deals that went quiet, says why, and drafts a respectful way back in. Nothing is sent without you." | Time travel +30 days on `/demo`, Kabir Mehta's deal autopsy on Revival, the draft on the Approval desk, Approve, the pointer on "Open in WhatsApp" | `shot-4-revival-desk.webm` | 5, 6 |
| 1:40–2:10 | "At a booth, capture a card in three taps, even offline. Visitors can scan your QR code and agree themselves." | Expo Mode on a phone, offline: a card photo, Hot, Saved; back online; "Ask now" with the visitor QR | `shot-5-expo-phone.webm` (phone size, centred) | 1, 4 |
| 2:10–2:35 | "Every person gets a signed receipt of what they agreed to, and can withdraw in one tap. Change one record, and the check finds it." | The visitor's receipt, the withdrawal, the blocked draft on the desk, the tamper check naming the broken event | `shot-6-trust.webm` | 4 |
| 2:35–2:55 | "Built in Kiro, from specs, with hooks guarding every save, and an MCP server so your assistant can ask who to call first." | Kiro: the CR-02 spec (`.kiro/specs/action-potential-cr-02/tasks.md`), a hook running on save, the MCP prompt through the ActionPotential Power. Then the Kiro Lab page on the site | A Kiro screen recording, then `shot-7-lab.webm`; `feature-graph-step-7.png` as the bumper | Kiro |
| 2:55–3:00 | "ActionPotential. Frankenstein category." | Logo, URL, category | `end-card.png` | — |

Two notes on the voice-over:
- **AI in the clips.** The live site answers with the Simulators, so every AI value on screen carries the *Simulated*
  label. At the end of 0:15–0:45 the video says so in one line: "In the demo a Simulator stands in for the model; the same
  checks pass on Amazon Bedrock." Over it is the green `bedrock-smoke` run
  ([run 47367253895](https://github.com/swaasthsewa/ActionPotential/actions/runs/47367253895)), with its text and vision
  pass lines. Live model output is never shown as if the demo produced it (decision "Real AI on the public site during
  judging").
- **"Three taps" at 1:40.** The product takes two taps, and three at a college fair, where the age question is added. The
  line stays as the PRD wrote it, as an upper bound.

## Recording the product clips

The clips are recorded from the live site by Playwright, one fresh demo copy per shot, slowed down, with an orange pointer
that shows each click, and the Judge Mode panel hidden:

```
E2E_BASE_URL=https://actionpotential.axontrigger.com npx playwright test --config playwright.video.config.ts
```

- Output: `video-out/shots/shot-2-whatsapp.webm` to `shot-7-lab.webm` (WebM, 1920 x 1080; the phone shot 412 x 915).
  `video-out/` is not committed.
- Theme: Kiroween by default, to match the feature graph. `VIDEO_THEME=light` records the light theme instead.
- One shot again: add `-g "shot 4"`.
- Each clip runs longer than its section on purpose (between about 20 and 50 seconds), with holds for reading, so it can
  be trimmed at both ends.

## User journeys: more footage, and the manual

Four journeys play the product the way its users do, each person in their own browser, recorded on video:

| Journey | People | What they do |
|---|---|---|
| 1. The owner's morning | Sanjay, the owner | Import the chat and the mailbox, correct a finding, Priya Nair's three sources, move the clock 30 days, revive Kabir's deal, approve, hand over, "I sent it", the reminder on Today, a campaign wave, the ledger |
| 2. At the booth (phone) | Rohit, booth staff | Expo Mode, a card for a follow-up, offline, a not-asked card with the visitor QR, back online |
| 3. A visitor | Asha (phone) and Sanjay | The booth form on her own phone, her receipt, the draft on Sanjay's desk, her withdrawal, the draft blocked |
| 4. A college fair | Neha (admissions officer), Aarav (16, phone), Kavita (his mother, phone) | The age question, the guardian link, the mother agrees, the admissions update addressed to her |

```
E2E_BASE_URL=https://actionpotential.axontrigger.com npx playwright test --config playwright.video.config.ts --project=journeys --repeat-each=2
node --experimental-strip-types scripts/video/manual.ts
```

- Videos: `video-out/journeys/<journey>-<person>-run<k>.webm`, one per person per run. Journeys 3 and 4 give two or three
  views of the same moment (the visitor's phone and the owner's desk), which cut well side by side.
- The first run writes the screenshot book; later runs change the data (other cards, tags, channels and names), so each
  journey is also shown to repeat.
- The manual built from them: [`docs/manual/README.md`](../manual/README.md) and `docs/manual/ActionPotential-manual.pdf`.

## Screenshots

The [gallery](../gallery/README.md) holds every key page in the light, dark and Kiroween themes at 1440 px, and the phone
pages at 360 px, taken from the live site with:

```
node --experimental-strip-types scripts/gallery.ts https://actionpotential.axontrigger.com docs/gallery
```
