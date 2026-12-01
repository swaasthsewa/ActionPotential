# Permitted fixes

This is the change log of fixes that reach the judged branch (`main`) after the judged commit is tagged `submission` (norm
N14, AC-R49.14, AC-R48.7). All other work after the tag goes to the `develop` branch. The workflow
`.github/workflows/judged-branch.yml` runs `scripts/check-judged-branch.ts` and fails when a change breaks the rules below.

The categories are provisional. Confirm them against the hackathon rules page (VERIFY) before the `submission` tag.

## What counts as a permitted fix

| Category | Permitted | Examples |
|---|---|---|
| `hosting` | Keeps the Public_URL running for the judging period, with no change to what the App does | deploy scripts, `docker-compose.yml`, `Caddyfile`, `infra/`, a renewed certificate, an SSM parameter fix |
| `security` | Closes a security or personal-data defect | a missing access check, a leaked log field, a dependency with a known vulnerability |
| `broken` | Makes a feature that exists at the `submission` tag work as the README and the video show it | a crash on a demo path, a failing migration, a broken link in the App |
| `docs` | Corrects README or docs pages without describing new features | a wrong command, a dead link, a typo |

Not permitted on the judged branch: new features, unfinished [Post-GP] work, redesigns, refactors, and dependency upgrades
that no fix above needs.

## How to record a fix

1. Add an entry under Log, numbered in order (`PF-001`, `PF-002`, ...), in the same pull request as the fix. Never edit
   or remove an earlier entry; the check fails if a line of an entry present at the tag is removed or changed.
2. End every commit message of the fix with the trailer `Permitted-Fix: PF-<number>` (for example `Permitted-Fix: PF-001`).
3. Merge into `main`, then merge `main` into `develop` so the fix is not lost.

The check, for every commit after the `submission` tag (merge commits excepted): the tag is an ancestor of the branch, the
commit has a `Permitted-Fix` trailer, the trailer names an entry in this file, and the entry has one of the four categories.
Before the tag exists the check passes with a notice.

Entry format:

```
### PF-001
- Date: YYYY-MM-DD
- Category: broken
- What and why: one or two plain sentences.
- Commits: short hashes, added after the merge if needed.
```

## Log

No permitted fixes yet. Replace this line with the first entry.
