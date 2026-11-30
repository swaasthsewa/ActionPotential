# Third-party notices

Every pre-existing item used in this repository, with its origin and licence (AC-R49.9). The target is none.

| Item | Origin | Licence | Where used |
|---|---|---|---|
| None | n/a | n/a | n/a |

Runtime and build dependencies are listed by `package.json` and checked by `npm run check:licences`, which rejects
AGPL, GPL, LGPL, SSPL, BUSL, Commons Clause, unlicensed and proprietary licences.

Exception: Next.js lists `sharp` as an optional dependency. The `@img/sharp-<platform>` and `@img/sharp-libvips-<platform>`
packages bundle libvips (LGPL-3.0-or-later) and are exempt in `scripts/check-licences.ts`. The product does not use
`next/image`, so they are not shipped. See docs/decisions.md ("Sharp binaries in the licence gate").
