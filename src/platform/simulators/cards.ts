// Simulated card photos (Sandbox_Mode only; docs/decisions.md 2026-12-01). The Vision Simulator answers `card_read` with one of
// these synthetic cards, picked by the photo's hash so the same photo always reads the same way. Reserved .example.com domains
// and the 99999 0xxxx phone range used by the seed.
import { createHash } from "node:crypto";

export interface SimRegion {
  id: string;
  text: string;
  box: { x: number; y: number; width: number; height: number };
}

export const SIMULATED_CARDS: string[][] = [
  ["Kavya Reddy", "Head of Purchase", "Reddy International School", "+91 99999 01101", "kavya@reddy-school.example.com", "www.reddy-school.example.com"],
  ["Arjun Nair", "Principal", "Nair Public School", "+91 99999 01102", "arjun.nair@nair-school.example.com"],
  ["Farah Khan", "Store Manager", "Khan Stationers", "+91 99999 01103", "farah@khan-stationers.example.com"],
  ["Vikram Joshi", "Administrator", "Joshi Academy", "+91 99999 01104", "vikram@joshi-academy.example.com"],
  ["Ananya Das", "Coordinator", "Das College of Arts", "+91 99999 01105", "ananya.das@das-college.example.com"],
  ["Suresh Pillai", "Owner", "Pillai Book Depot", "+91 99999 01106"],
];

export function simulatedCardRegions(image: Uint8Array): SimRegion[] {
  const h = createHash("sha256").update(image).digest();
  const card = SIMULATED_CARDS[h[0] % SIMULATED_CARDS.length];
  return card.map((text, i) => ({ id: `r${i + 1}`, text, box: { x: 0.08, y: 0.12 + i * 0.13, width: 0.8, height: 0.1 } }));
}
