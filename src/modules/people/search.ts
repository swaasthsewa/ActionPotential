// People search (AC-R9.5): by name, organisation, Event or tag. A withdrawn or erased Person is found but only their
// status is returned, nothing else (AC-R9.5, AC-R12.4a). Pure over a store port; the Postgres store is not built yet.
// CR-02 W3-E11 (CR2-R43.1): a name kept as written in Devanagari or Tamil is also found by its Latin transliteration and its
// common spellings ("ravi" finds "रवि कुमार"; src/modules/cards/script.ts). Latin names are matched as before.
import { matchesTransliteration } from "../cards/script.ts";

export type PersonStatus = "active" | "withdrawn" | "erased";

export interface SearchablePerson {
  personId: string;
  status: PersonStatus;
  name: string;
  organisation: string | null;
  /** Names of Events the Person was met at. */
  events: string[];
  tags: string[];
}

export interface PeopleSearchStore {
  people(workspaceId: string): Promise<SearchablePerson[]>;
}

export type PersonHit =
  | { status: "active"; personId: string; name: string; organisation: string | null; events: string[]; tags: string[]; matched: Array<"name" | "organisation" | "event" | "tag"> }
  | { status: "withdrawn" | "erased" };

export const MAX_QUERY_CHARS = 200;
export const MAX_HITS = 50;

const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

export async function searchPeople(store: PeopleSearchStore, workspaceId: string, query: string): Promise<PersonHit[]> {
  const q = fold(query.slice(0, MAX_QUERY_CHARS));
  if (q === "") return [];
  const hits: PersonHit[] = [];
  for (const p of await store.people(workspaceId)) {
    const matched: Array<"name" | "organisation" | "event" | "tag"> = [];
    if (fold(p.name).includes(q) || matchesTransliteration(p.name, query.slice(0, MAX_QUERY_CHARS))) matched.push("name");
    if (p.organisation && fold(p.organisation).includes(q)) matched.push("organisation");
    if (p.events.some((e) => fold(e).includes(q))) matched.push("event");
    if (p.tags.some((t) => fold(t).includes(q))) matched.push("tag");
    if (matched.length === 0) continue;
    // Withdrawn and erased people return the status alone: no id, name, organisation, Events or tags.
    if (p.status !== "active") hits.push({ status: p.status });
    else hits.push({ status: "active", personId: p.personId, name: p.name, organisation: p.organisation, events: [...p.events], tags: [...p.tags], matched });
    if (hits.length >= MAX_HITS) break;
  }
  return hits;
}
