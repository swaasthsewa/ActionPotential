---
inclusion: fileMatch
fileMatchPattern: ["src/modules/consent/**", "src/modules/import-*/**", "src/modules/drafts/**"]
---

# Compliance rules

> **Not legal advice.** Before going live with real customers, this file and PRD section 10 need review by an Indian
> data protection lawyer (OWNER DECISION 5).

Source: PRD sections 10 and 13. Requirements: AC-R16.1, AC-R16.2, AC-R16.4, AC-R39.6.

## DPDP: lawful bases

| Situation | Basis | Method | Allows | Does not allow |
|---|---|---|---|---|
| Visitor fills the booth QR form and ticks purposes | `consent` | `self_qr` | Exactly the ticked purposes and channels | Anything not ticked |
| Person hands over a card, staff confirm | `voluntary_provision` | `card_given` | One-to-one follow-up about the conversation | Marketing lists, updates, broadcast |
| Staff record verbal agreement to updates | `consent` | `staff_verbal` (with staff member and time) | The named purpose | Other purposes |
| Existing one-to-one WhatsApp or email conversation imported | `voluntary_provision` | `import_existing_conversation` | Replies and follow-ups within that subject | Marketing, updates, other channels |
| CSV column says "opted in" | none | none | Nothing until a basis is recorded | Everything |
| Imported WhatsApp group chat (the user ticks the buyers, CR-02 W3-G7) | none | none | Nothing until a basis is recorded | Everything |

Keep the purpose narrow and ask for consent before any wider purpose. The consent gate has no off switch.

## Minors

- Under 18 needs verifiable parental consent under DPDP. Where the age rule ships (Post-GP), a minor gets only a
  guardian consent request until the guardian confirms through their own link.
- A person flagged `minor_flag` never gets a revival or marketing draft.
- Open for lawyer review: a self-declared age and a typed guardian contact may not be *verifiable*.

## Channels (India)

- **WhatsApp:** the App only prepares a message for the user's own WhatsApp and records the hand-over. It never uses
  WhatsApp's systems itself. The hand-over screen reminds the user that WhatsApp's policy expects people to have agreed
  to be contacted.
- **Calls and SMS:** not offered. A later version must follow TRAI rules (DLT registration for SMS, the
  do-not-disturb register, calling hours).
- **Email:** each drafted email names the sender and says how to stop further messages, linked to the receipt page.
- **Every channel:** each drafted message carries the receipt link and the line on how to stop further messages.

## What may never be done

- Send a message. The product drafts; a person approves and hands over.
- Draft or hand over for a person with no valid basis, a withdrawn basis, or a missing guardian receipt (minors).
- Create consent from a CSV column or a group chat.
- Update or delete `audit_log`, consent receipts, consent events or `ledger_checkpoints` (erasure function excepted).
- Put personal data in logs, fixtures or the seed outside reserved phone ranges and reserved email domains.
- Read a live WhatsApp or mailbox, scrape, or enrich contact data.

## Claims that may never be made (AC-R39.6)

"DPDP certified", "100% compliant", "legally verified" and "Consent Manager". Also avoid "legally compliant" and
"certified".

Allowed: "keeps signed records of what each person agreed to and lets them withdraw at any time".

Every compliance page carries "Not legal advice". Only claim that a changed event is detected until ledger checkpoints
ship.

## Retention (defaults)

Raw uploads 7 days after processing (90 days if kept); source item text 365 days; people, facts and interactions while
the basis is valid plus 365 days (deleted 30 days after withdrawal unless a legal hold); consent receipts and events
7 years with personal fields erased on request; audit log 2 years with personal fields masked at write.
