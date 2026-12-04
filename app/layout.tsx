// Root layout (tasks 11.1, 15.1). UNVERIFIED: Next.js is not installed here.
// Applies the remembered theme before first paint with an inline script that carries the per-request nonce from proxy.ts (AC-R34).
// Reading headers() makes every page dynamic, which the nonce needs anyway.
import type { ReactNode } from "react";
import { headers } from "next/headers";
// Style layers, in order: tokens (generated), base, components, motion, chrome (shell), then the page styles.
import "../styles/tokens.css";
import "../styles/base.css";
import "../styles/components.css";
import "../styles/motion.css";
import "../styles/chrome.css";
import "./auth.css";
import "../components/shell.css";
import "../styles/shell.css";
import "../components/public.css";
import { INIT_SCRIPT } from "../src/platform/theme/init-script.ts";
import { TopBar } from "../components/shell/top-bar.tsx";
import { LegalStrip } from "../components/shell/legal-strip.tsx";
import { Toaster } from "../components/shell/toast.tsx";
import { ParallaxDriver } from "../components/shell/parallax-driver.tsx";
import { JudgeTour } from "../components/shell/judge-tour.tsx";
import { CommandPalette } from "../components/shell/command-palette.tsx";
import { HashTarget } from "../components/shell/hash-target.tsx";
import { shellInput } from "../components/shell/shell-context.ts";
import { paletteView, showsJudgeTour, tourMayStartOpen } from "../components/shell/chrome-model.ts";
import { MAIN_ID } from "../src/platform/ui/bar.ts";
import { OPS_ZONE_HEADER } from "../src/ops/zone.ts";

// PNG app icons beside the SVG mark (CR2-R41.1, CR-U07): browsers and phones that do not take an SVG icon use the PNGs.
export const metadata = {
  title: "ActionPotential",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

// The shell (task 15.1, CR1-R19, CR1-R22): the top bar, the page, the legal strip, then the toast region, the Judge_Tour (CR-01
// task 38.1), the command palette for a signed-in member (CR-01 task 46.1, CR1-R47.1) and the parallax island. Pages render their own <main>, so the skip link target #main is a focusable div around
// them (one main landmark).
// The init script changes data-theme and data-motion on <html> before React hydrates, so <html> skips the attribute check.
// data-scroll-behavior="smooth" keeps route changes instant while in-page links scroll smoothly (styles/motion.css): Next.js 16
// no longer switches smooth scrolling off during a navigation unless this attribute is set (CR-02 W3-Z3).
export default async function RootLayout({ children }: { children: ReactNode }) {
  const h = await headers();
  const nonce = h.get("x-nonce") ?? undefined;
  const path = h.get("x-ap-path");
  // CR1-R53.7: the operator zone (set only by proxy.ts) gets no workspace chrome and never reads the workspace session.
  // app/ops/layout.tsx brings its own minimal header, the skip link target and the tab navigation.
  if (h.get(OPS_ZONE_HEADER) === "ops") {
    return (
      <html lang="en" data-theme="system" data-scroll-behavior="smooth" suppressHydrationWarning>
        <head>
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: INIT_SCRIPT }} />
        </head>
        <body className="ops-zone">{children}</body>
      </html>
    );
  }
  // CR1-R24.1, CR1-R24.4: the Judge_Tour on showcase pages for a visitor and in a demo copy, never in a real workspace. The
  // shell input is the one TopBar and LegalStrip read (cached per request). W5-03 (CR2-R32.7): it may start open on /demo and
  // Today only.
  const shell = await shellInput(path);
  const tour = showsJudgeTour(shell);
  const palette = paletteView(shell);
  return (
    <html lang="en" data-theme="system" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: INIT_SCRIPT }} />
      </head>
      <body className={tour ? "has-judge-tour" : undefined}>
        <TopBar path={path} />
        <div id={MAIN_ID} className="ap-main" tabIndex={-1}>
          {children}
        </div>
        <LegalStrip path={path} />
        <Toaster />
        <HashTarget />
        {tour ? <JudgeTour mode={shell.demo ? "copy" : "visitor"} mayOpen={tourMayStartOpen(shell)} /> : null}
        {palette ? <CommandPalette entries={palette} /> : null}
        <ParallaxDriver />
      </body>
    </html>
  );
}
