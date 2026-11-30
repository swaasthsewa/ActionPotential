// Root layout (task 11.1, minimal). UNVERIFIED: Next.js is not installed here.
// Applies the remembered theme before first paint with the hashed script that middleware.ts allows (AC-R34).
import type { ReactNode } from "react";
import "../styles/tokens.css";
import "./auth.css";
import { INIT_SCRIPT } from "../src/platform/theme/init-script.ts";

export const metadata = { title: "ActionPotential" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="system">
      <head>
        <script dangerouslySetInnerHTML={{ __html: INIT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
