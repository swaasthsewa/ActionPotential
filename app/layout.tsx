// Root layout (task 11.1, minimal). UNVERIFIED: Next.js is not installed here.
// Applies the remembered theme before first paint with an inline script that carries the per-request nonce from middleware.ts (AC-R34).
// Reading headers() makes every page dynamic, which the nonce needs anyway.
import type { ReactNode } from "react";
import { headers } from "next/headers";
import "../styles/tokens.css";
import "./auth.css";
import "../components/shell.css";
import "../components/public.css";
import { INIT_SCRIPT } from "../src/platform/theme/init-script.ts";
import { AppNav } from "../components/app-nav.tsx";
import { showsNav } from "../components/nav-model.ts";

export const metadata = { title: "ActionPotential", manifest: "/manifest.webmanifest" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const h = await headers();
  const nonce = h.get("x-nonce") ?? undefined;
  const path = h.get("x-ap-path");
  return (
    <html lang="en" data-theme="system">
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: INIT_SCRIPT }} />
      </head>
      <body>
        {showsNav(path) && path ? <AppNav path={path} /> : null}
        <div id="main">{children}</div>
      </body>
    </html>
  );
}
