---
name: event-follow-up
description: After an Event (an expo, trade show or open day), list the hot leads in follow-up order, draft a follow-up for each person who can be contacted, for the owner's approval, and report the consent gaps. Use it for prompts like "who from yesterday's expo should I follow up first".
---

# Follow up an Event

Use only the ActionPotential MCP tools. You read and draft. You never approve, hand over or send: those are clicks in the App.

## Step 1: Find the Event's people

1. Call `search_people` with the Event's name. If the user gave only a description ("yesterday's expo"), search with the
   main word (for example `expo`) and use the Event names in the `events` field of the hits. If more than one Event fits
   and the user did not say which, ask before going on.
2. Keep the hits whose `events` list holds that Event. A hit with only a `status` (`withdrawn` or `erased`) is a person
   you must not contact: count them, and do not look them up any other way.

## Step 2: Put them in follow-up order

Order the active people by their tag: `hot` first, then `warm`, then `cold`, then people with no tag. Within one tag keep
the order `search_people` returned (newest first). This order is the answer to "who should I follow up first".

## Step 3: Check consent for each person

For each active person, in order, call `explain_consent` with their `personId`.

- A receipt with purpose `follow_up` whose id has no `withdrawn` entry in `history` is in force. Its `channel` (`email` or
  `whatsapp`) is a channel you may draft on. If both are in force, use the one they last used in `get_timeline`, else email.
- No such receipt is a consent gap. Do not draft for that person. Note the plain reason from `explanation`.

## Step 4: Draft for approval

For each person with a channel from step 3:

1. Call `get_timeline` and read the most recent entries and their `evidence`, so the message refers to what was said.
2. Call `draft_follow_up` with `personId`, `channel`, `purpose` `follow_up`, a `subject` for email, and a short `body`:
   two to four plain sentences, thank them for visiting, name the one thing they asked about, and offer a next step. No
   exclamation marks, no claims or promises the timeline does not support, no pressure. Do not add a footer or an
   unsubscribe line: the App adds the sender, the stop line and the receipt link.
3. Read the answer. `status` `waiting` means the draft is on the Approval desk. `status` `blocked` means the consent check
   refused it: report the `blockedReason` as a consent gap. A blocked answer with an empty `id` was not saved.

## Step 5: Report

Answer in this shape, in plain words:

1. **Follow up first**: a numbered list in the order of step 2, each line with the name, organisation, tag, the channel,
   and the draft status (`waiting` or `blocked`).
2. **Drafts waiting for your approval**: how many, and that they are on the Approval desk in the App (`/approvals`). Say
   that nothing was sent and that approving and handing over are clicks in the App.
3. **Consent gaps**: each person with no basis for a follow-up, with the reason. Then the number of withdrawn people, with
   no names.

If any value carries `"label": "Simulated"`, add a line that those values are *Simulated* because the workspace is in
Sandbox mode. If a call is refused, show the server's reason and stop.
