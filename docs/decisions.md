# Decisions log

Append-only. Add new entries at the end. Never edit or remove an earlier entry.

## Entry template

```
### <date> | <decision>

- **Status:** default taken / confirmed by owner / reversed
- **Context:** ...
- **Decision:** ...
- **Consequence:** ...
```

## Entries

### 2026-11-30 | OWNER DECISION 2: licence

- **Status:** default taken, awaiting owner confirmation
- **Context:** The repository needs an unmodified OSI-approved licence at its root (AC-R49.4). The owner has not yet
  chosen between MIT and Apache-2.0. Task 1.1 needs one to proceed.
- **Decision:** Use MIT, the same licence as AxonsGTM, as the default. The text is the standard MIT text, unmodified.
  The copyright line reads "ActionPotential contributors".
- **Consequence:** If the owner picks Apache-2.0, replace `LICENSE` with the unmodified Apache-2.0 text, update the
  `license` field in `package.json`, and append a new entry here. Do not edit this one.
