# Third-party notices

Every pre-existing item used in this repository, with its origin and licence (AC-R49.9).

| Item | Origin | Licence | Where used |
|---|---|---|---|
| Baloo 2 font, weight 800 (ExtraBold), Latin and Latin Extended subsets, WOFF2. Copyright 2019 The Baloo 2 Project Authors (https://github.com/EkType/Baloo2) | Google Fonts (https://github.com/google/fonts), files taken unchanged from the `@fontsource/baloo-2` 5.3.0 npm package | SIL Open Font License 1.1 (`OFL-1.1`); full text in `public/fonts/OFL.txt` | `public/fonts/baloo-2-*.woff2`, loaded by `styles/base.css` as the display font (CR1-R17.5) |
| Nunito font, weights 400, 600, 700, 800 and 900, Latin and Latin Extended subsets, WOFF2. Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito) | Google Fonts (https://github.com/google/fonts), files taken unchanged from the `@fontsource/nunito` 5.3.0 npm package | SIL Open Font License 1.1 (`OFL-1.1`); full text in `public/fonts/OFL.txt` | `public/fonts/nunito-*.woff2`, loaded by `styles/base.css` as the body font (CR1-R17.5) |

The fonts are served from this app's own origin (`/fonts/`), so no page makes a third-party font request. They are not
npm dependencies. The OFL lets them be used, bundled and redistributed with software; they are not sold on their own, and
the Reserved Font Names are not used for any modified version (the files are unmodified).

Runtime and build dependencies are listed by `package.json` and checked by `npm run check:licences`, which rejects
AGPL, GPL, LGPL, SSPL, BUSL, Commons Clause, unlicensed and proprietary licences.

Exception: Next.js lists `sharp` as an optional dependency. The `@img/sharp-<platform>` and `@img/sharp-libvips-<platform>`
packages bundle libvips (LGPL-3.0-or-later) and are exempt in `scripts/check-licences.ts`. The product does not use
`next/image`, so they are not shipped. See docs/decisions.md ("Sharp binaries in the licence gate").
