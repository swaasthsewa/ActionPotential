# Reviving stalled deals

Revival at `/revival` lists deals that went quiet, ranks them by how worth reviving they are, and says why each one
stalled. Revive writes a short draft for your approval. Nothing is sent by the App.

## What it does

### Which deals are listed

A deal is listed when all of these hold:

- it is open, at the stage new, contacted, quoted or negotiating;
- nobody has written for longer than the stall window: 45 days unless the workspace sets its own;
- the last message from the person was assessed and was not a clear no.

A clear no is found by fixed English and Hinglish phrases, for example "not interested", "no thanks", "stop messaging",
"nahi chahiye" and "mat bhejo". When the last message was never assessed, or there is no message from the person at all,
the deal is treated as a clear no and is not listed. Revival fails closed.

### The score

Each deal gets a whole-number score from 0 to 100, the sum of six parts. "Why this score" on the page shows each part:

| Part | Up to | How |
|---|---|---|
| Depth of the conversation | 25 | messages (counted up to 20) and meetings (counted up to 3) |
| Stage | 20 | how far the deal got |
| Who went quiet | 10 | 10 if they wrote last, 4 if you did |
| Why it stalled | 20 | budget, timing, your follow-up stopped, or an unanswered question score highest; "chose another option" scores 0 |
| Time since the last contact | 15 | full points from 60 days to a year, then less |
| Value quoted | 10 | grows with the amount quoted |

A deal where they chose another option, or whose last message was a clear no, scores 0 and is not shown.

The reason a deal stalled comes from the AI purpose `stall_reason`, which must quote the message it is based on. An
answer without a quote becomes "unclear". The page shows up to three evidence lines per deal.

A daily job, once per UTC day, finds the stalled deals and saves their reason and score. It reads up to 500 open deals.

### Revive

On a listed deal, choose the channel (WhatsApp or email), write why you are getting in touch now (up to 500 characters),
and press Revive. The App:

1. checks the consent check for a follow-up on that channel, and refuses before any AI call if there is no basis;
2. asks the AI for a draft of 70 words or fewer, with your reason, one question about why the deal stalled, and a clear
   way to say no;
3. puts the draft on the [Approval desk](approvals.md), where the consent check runs again.

## Limits

- Revive does not yet read the person's stored "said no", minor flag or "revived in the last 90 days" values; it passes
  empty values for them. Clear-no deals are already left out of the list.
- Imports assess each message from the person for a clear no. A message with no assessment, for example one stored before
  this was added, counts as a clear no, so its deal is not listed.
- **The AI is simulated** unless the site runs with `AI_MODE=live`, Sandbox_Mode off and AWS credentials. The Simulator's
  stall reason and draft follow fixed rules. Live drafting with Amazon Bedrock has not been
  run.
- The score weights are fixed in code (`src/modules/revival/index.ts`); a workspace can change only the stall window.

## Troubleshooting

| What you see | What to do |
|---|---|
| "No stalled deals are worth reviving right now" | No deal is past the stall window, or all are a clear no. The Pipeline shows every open deal. |
| "Choose a channel and write why you are getting in touch now." | Both fields are needed. |
| "Keep the reason under 500 characters." | Shorten the reason. |
| "A draft was not made. Nothing was changed." | The consent check refused, or the draft failed its checks. Look at the person's consent on their page. |
| "Drafting is not available right now…" | The AI could not be reached or its daily budget is used up. Try later. |
| "That deal could not be found." | It was closed or changed. Reload the page. |
| A deal you expected is missing | Its last message may be unassessed or a clear no, or it is inside the stall window. |
| The scores look old | The Worker (`npm run start:worker`) must be running for the daily job. |

The demo copy holds one stalled deal: Kabir Mehta of Mehta Stationers, "Went quiet after the price, 4 months ago, score
82". All of its numbers are demo data. See [The demo](demo.md).
