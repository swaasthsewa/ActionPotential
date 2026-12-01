// Signed-in navigation bar (server component). Rendered by app/layout.tsx on product pages only (components/nav-model.ts).
// The session is read here; with no session (for example a 404 page after sign-out) nothing is shown.
import { requireSession } from "../src/auth-server.ts";
import { navLinks } from "./nav-model.ts";

export async function AppNav({ path }: { path: string }) {
  let gate;
  try {
    gate = await requireSession();
  } catch {
    return null;
  }
  if (!gate.ok) return null;
  const links = navLinks(gate.session.role, path);
  return (
    <header className="app-nav">
      <a className="app-nav-skip" href="#main">
        Skip to content
      </a>
      <nav aria-label="Main">
        <ul>
          {links.map((l) => (
            <li key={l.href}>
              <a href={l.href} aria-current={l.current ? "page" : undefined}>
                {l.label}
              </a>
            </li>
          ))}
          <li>
            <form method="post" action="/api/auth/signout">
              <button type="submit">Sign out</button>
            </form>
          </li>
        </ul>
      </nav>
    </header>
  );
}
