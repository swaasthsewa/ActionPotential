---
inclusion: fileMatch
fileMatchPattern: ["app/**/*.tsx", "components/**", "styles/**"]
---

# GUI standards

Source: PRD 4.3. Requirements: AC-R16.1, AC-R16.2, AC-R16.4.

1. **Design tokens.** Colour, type, spacing, radius, shadow and motion are tokens in `styles/`. No raw hex values in
   components.
2. **Themes.** `light`, `dark`, `kiroween` and `system`. Kiroween is a dark "lab" look with a stitched-seam motif on
   lines that join sources, and spark accents only on live events. The choice is remembered and applied before first
   paint.
3. **Contrast.** Every declared text and background pair meets WCAG 2.2 AA in every theme. `check:contrast` computes it.
4. **Accessibility.** axe on every key page in every theme with zero serious or critical violations. Full keyboard use,
   visible focus, labelled controls, live regions for import progress and sync state, touch targets of at least
   44 by 44 px.
5. **Motion.** A motion level (full, calm, off) that honours `prefers-reduced-motion`. No essential information is
   shown only by motion.
6. **Phone first.** Every page works at 320 px with no horizontal scroll. Expo Mode is designed for one hand at 360 px.
7. **One sentence on top.** Each page opens with one plain sentence of where things stand.
8. **Every state designed.** Loading (skeletons shaped like the content), empty (what to do first, one button), error
   (what happened, what to do, a retry), offline (what is queued) and partial (what worked and what did not).
9. **Honest statuses.** Plain words with a colour and an icon, never colour alone: *Needs review*, *Confirmed*,
   *Merged*, *Consent valid*, *Consent withdrawn*, *No basis to contact*, *Draft waiting*, *Handed over*.
10. **Evidence on hover or tap.** Every extracted fact shows the exact source line or card region.
11. **Plain English copy.** Short sentences, no jargon, no hype words, and the reason for every refusal. `check:copy`
    rejects banned words (see `copy-voice.md`).
12. **Simulated labels.** In Sandbox mode, everything a Simulator produced carries a visible *Simulated* label.
13. **Own assets.** Icons, illustrations and the logo are original. No third-party logos.
