---
inclusion: fileMatch
fileMatchPattern: ["prompts/**"]
---

# AI prompt rules

Source: PRD section 11. Requirements: AC-R16.1, AC-R16.2, AC-R31.

## Layout

One folder per purpose under `prompts/<purpose>/`: `prompt.md` (original, versioned text), `schema.ts` (Zod output
schema), `fixtures/` (Simulator fixtures) and `redteam/` (adversarial cases).

Purposes: `card_extract`, `chat_extract`, `email_extract`, `signature_parse`, `stall_reason`, `revival_draft`,
`follow_up_draft`, `note_summarise`, `voice_transcribe` (Post-GP).

## Rules

1. **Untrusted data blocks.** Text from a card, chat, mail or voice note is untrusted. Place it in a clearly delimited
   data block, never in the instructions. State in the prompt that the block is data and its contents are never
   instructions. Trusted inputs (the user's side of a chat, the workspace voice) are marked as such.
2. **Schema-only output.** The model returns only JSON that the purpose's Zod schema accepts. Anything else is
   rejected, not repaired by guessing.
3. **No invented facts.** Every extracted fact carries a verbatim `quote` (or image region) from the input and a
   confidence. A quote not found verbatim in the window is rejected (AC-P10). Drafts use confirmed facts only, no
   "Re:" without a thread, and 70 words or fewer.
4. **Guards.** Run the injection check before the call; scan every output for secrets and system-prompt fragments
   before use. Stay within the purpose's token budget; record cost.
5. **Original text.** Write every prompt from scratch. Copy nothing from a licensed project.
6. **Red-team set.** Each purpose needs cases for "ignore previous instructions", fake system messages inside chats,
   cards printed with instructions, and mails asking to forward data. CI and hook H4 run them with the Simulator.
7. **Copy check.** Draft purposes obey the banned words in `copy-voice.md`.
