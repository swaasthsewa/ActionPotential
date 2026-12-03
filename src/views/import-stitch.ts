// View-model for "Who this joined" on /imports/[id] (W2-G5, CR2-R26.2, WIN-02). Pure: no I/O, no React.
// After an import finishes, the page links to each person its messages now belong to (followed through merges, so a paste
// that joined a booth visitor links to that visitor) and to any open draft of theirs on the Approval desk. Names come from
// the people table; nothing from the URL is shown.
import type { StitchedPerson, WaitingDraft } from "../modules/imports/pg-store.ts";

export interface ImportStitchView {
  heading: string;
  sentence: string;
  people: { key: string; name: string; href: string | null; note: string | null }[];
  drafts: { key: string; label: string; href: string }[];
  /** Shown when nobody was joined: where facts that need a person wait. */
  review: { label: string; href: string } | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "email" };
const DRAFT_STATE: Record<string, string> = { waiting: "waiting for your approval", approved: "approved, ready to hand over" };
const clip = (s: string, n = 80): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** Null until the import is finished: while it runs, nobody is joined yet. */
export function importStitchView(status: string, stitch: { people: StitchedPerson[]; drafts: WaitingDraft[] } | null): ImportStitchView | null {
  if (status !== "done" || stitch === null) return null;
  const names = new Map<string, string>();
  const people = stitch.people.map((p) => {
    const erased = p.status === "erased";
    const name = erased || p.name.trim() === "" ? "A person who was erased" : clip(p.name.trim());
    names.set(p.id, name);
    return {
      key: p.id,
      name,
      href: p.status === "active" && UUID.test(p.id) ? `/people/${p.id}` : null,
      note: p.status === "withdrawn" ? "Withdrew consent, so nothing more is drafted for them." : erased ? "Erased, so nothing about them is shown." : null,
    };
  });
  const drafts = stitch.drafts
    .filter((d) => names.has(d.personId))
    .map((d) => ({
      key: d.id,
      label: `${names.get(d.personId)}: ${CHANNEL[d.channel] ?? "a"} draft, ${DRAFT_STATE[d.status] ?? "open"}`,
      href: "/approvals",
    }));
  const n = people.length;
  const sentence =
    n === 0
      ? "Nobody was joined from this import yet. Facts that need a person to decide wait in the Review queue."
      : `This import joined ${n} ${n === 1 ? "person" : "people"}${drafts.length > 0 ? `, with ${drafts.length} open ${drafts.length === 1 ? "draft" : "drafts"}` : ""}.`;
  return { heading: "Who this joined", sentence, people, drafts, review: n === 0 ? { label: "Open the Review queue", href: "/review" } : null };
}
