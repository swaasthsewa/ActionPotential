# Changelog

One entry per feature (AC-R32.12). Newest first.

## Entry template

```
## <feature name> (<date>)

- What changed, in plain words.
- Requirement ids: AC-R...
```

## Unreleased

- Consent core: signed receipts with salted field hashes, a hash-chained append-only ledger, a verifier and exporter that share one code path, a consent gate that fails closed, and basis recording for QR, card, verbal and imported conversations. Requirement ids: AC-R12.1, AC-R12.2a, AC-R12.2b, AC-R12.6a, AC-R12.6b, AC-R36.1, AC-R36.8, AC-R37.1, AC-R37.9.
- Job outcomes are guarded by a lease token, leases are renewable and configurable, and one attempt ceiling is shared by claim and run. Migration 0006. Requirement ids: AC-R33.4.

## Kiro showcase scaffolding (2026-11-30)

- Added the repository scaffold, steering files, hooks H1 to H10, build-time MCP configuration, custom agents and the
  project logs.
- Requirement ids: AC-R15.1, AC-R16.1, AC-R17.1, AC-R18.1, AC-R21.1, AC-R49.3, AC-R49.4, AC-R49.5
