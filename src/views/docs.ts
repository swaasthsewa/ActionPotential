// View-models for /docs and /docs/[slug] (task 10.4, AC-R32.9; task 30.1). Pure: the Markdown file is read by the caller's
// loader, and only a file named on this allow-list is ever asked for, so no part of the URL becomes a path.
import { parseMarkdown, plainText, type Block } from "./markdown.ts";

export interface DocPage {
  slug: string;
  /** File name under docs/. Fixed here; never built from the request. */
  file: string;
  title: string;
  /** The one plain sentence shown on top of the page and in the index. */
  summary: string;
}

/** One Docs_Page per [GP] feature, plus the build log (task 10.4 "Done when: the build-log page renders"). */
export const DOC_PAGES: readonly DocPage[] = [
  { slug: "imports", file: "imports.md", title: "Imports: WhatsApp chats and mailboxes", summary: "How to bring a WhatsApp chat export or a mailbox file in, what is read from it, and what to do when a file is refused." },
  { slug: "expo-mode", file: "expo-mode.md", title: "Events, the booth poster and Expo Mode", summary: "How to set up an event, print its booth poster with the QR code, and capture business cards on a phone, also offline." },
  { slug: "consent", file: "consent.md", title: "Consent records and the ledger", summary: "How each agreement becomes a signed receipt, how people withdraw, and how to check the ledger." },
  { slug: "review-queue", file: "review-queue.md", title: "The review queue", summary: "Which extracted details wait for a person to look at them, and why." },
  { slug: "approvals", file: "approvals.md", title: "The Approval desk", summary: "How drafts wait for you, how the consent check runs at every step, and how a draft is handed over to your own app." },
  { slug: "revival", file: "revival.md", title: "Reviving stalled deals", summary: "How stalled deals are found and scored, and how a revival draft is made." },
  { slug: "people", file: "people.md", title: "Adding people and the person page", summary: "How to add someone by hand, how possible duplicates go to review, and what the person page lets you do." },
  { slug: "reminders", file: "reminders.md", title: "Reminders, calendar files and the morning brief", summary: "How reminders work next to the next action, how to download them for a calendar, and the opt-in morning brief." },
  { slug: "campaigns", file: "campaigns.md", title: "Campaigns, exports and print pages", summary: "How a campaign prepares one waiting draft per eligible person, and how to export CSV files and print receipts and event packets." },
  { slug: "account", file: "account.md", title: "Your account: sign-up, password reset, business details and going live", summary: "How sign-up and password reset work, what business details do, and how a workspace leaves Sandbox mode." },
  { slug: "demo", file: "demo.md", title: "The demo", summary: "How the three demo roles work, what sample data each copy holds, and what the demo buttons do." },
  { slug: "mcp-and-power", file: "mcp-and-power.md", title: "The MCP server and the Kiro Power", summary: "What the MCP server can read and draft, how its key works, and what is not built yet." },
  { slug: "kiro-usage", file: "kiro-usage.md", title: "How Kiro built ActionPotential", summary: "The specs, steering files, hooks, MCP servers, Kiro power and custom agents behind the build, with links to each file." },
  { slug: "security-and-privacy", file: "security-and-privacy.md", title: "Security and privacy", summary: "How data is kept apart per workspace, how sign-in and public pages are protected, and what is not done yet." },
  { slug: "build-log", file: "build-log.md", title: "Build log", summary: "The build log: what each task and session produced and which tests ran." },
];

export const DOC_SLUGS: readonly string[] = DOC_PAGES.map((p) => p.slug);

/** Ids used by the layout, so a heading id never repeats one. */
const RESERVED_IDS = ["main"];

export function findDoc(slug: unknown): DocPage | null {
  if (typeof slug !== "string") return null;
  return DOC_PAGES.find((p) => p.slug === slug) ?? null;
}

export interface DocsIndexView {
  heading: string;
  sentence: string;
  items: { href: string; title: string; summary: string }[];
}

export function docsIndexView(): DocsIndexView {
  return {
    heading: "ActionPotential docs",
    sentence: "One page per feature: what it does, its limits, and what to do when something goes wrong.",
    items: DOC_PAGES.map((p) => ({ href: `/docs/${p.slug}`, title: p.title, summary: p.summary })),
  };
}

export type DocPageView =
  | { state: "not_found" }
  | { state: "error"; heading: string; sentence: string; message: string }
  | { state: "ready"; slug: string; heading: string; sentence: string; blocks: Block[] };

/** Files over this size are not rendered (the largest page, the build log, is far smaller). */
export const DOC_MAX_BYTES = 1_000_000;

/**
 * Builds a Docs_Page. `load` is called with a file name from DOC_PAGES only. The first level-1 heading of the file becomes
 * the page heading, so the page has exactly one h1.
 */
export function docPageView(slug: unknown, load: (file: string) => string): DocPageView {
  const page = findDoc(slug);
  if (!page) return { state: "not_found" };
  let source: string;
  try {
    source = load(page.file);
  } catch {
    return { state: "error", heading: page.title, sentence: page.summary, message: "This page could not be loaded right now. Try again in a moment." };
  }
  if (Buffer.byteLength(source, "utf8") > DOC_MAX_BYTES) {
    return { state: "error", heading: page.title, sentence: page.summary, message: "This page is too long to show here." };
  }
  const blocks = parseMarkdown(source, { docSlugs: DOC_SLUGS, reservedIds: RESERVED_IDS });
  const h1 = blocks.findIndex((b) => b.type === "heading" && b.level === 1);
  const heading = h1 >= 0 ? plainText((blocks[h1] as Extract<Block, { type: "heading" }>).children) || page.title : page.title;
  return { state: "ready", slug: page.slug, heading, sentence: page.summary, blocks: h1 >= 0 ? blocks.filter((_, k) => k !== h1) : blocks };
}
