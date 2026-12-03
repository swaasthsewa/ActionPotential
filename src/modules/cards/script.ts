// Names in Devanagari and Tamil (CR-02 W3-E11, CR2-R43.1; original task 51). Pure: no imports, no Node built-ins, so the
// card review page, the capture job and the people search share it.
//
// A name read from a card is kept exactly as written, in its own script, as the person's name. Next to it the App shows a
// Latin transliteration, made here by fixed rules (never by the model, so nothing printed on a card can steer it), and people
// search matches it, so "Ravi" finds "रवि कुमार".
//
// The rules, stated so the output is predictable:
//   * Devanagari (Hindi, Marathi): consonants carry an inherent "a" unless a vowel sign or the virama follows. Long and short
//     vowels share one Latin letter (ā a, ī i, ū u), as names are usually spelt (Sunita, Kumar). The inherent "a" is dropped at
//     the end of a word of two or more syllables (कुमार kumar) and, reading right to left, between two single consonants when
//     a vowel comes before and after it (कमला kamla, अमरनाथ amarnath, but नमस्ते namaste), as Hindi is spoken. Anusvara is "m" before p, ph, b, bh and m,
//     else "n". Nukta letters are q, z, f and so on. Devanagari digits become 0 to 9.
//   * Tamil: every consonant without the pulli is pronounced with "a" (no dropping). Plosives follow the common spelling of
//     names: k, s, t, th and p at the start of a word, doubled or after another consonant; after a nasal g, j, d, d and b;
//     between vowels k, s, d, th and p (முருகன் murukan, பாண்டியன் pandiyan, அம்பிகா ambika, கார்த்திக் karthik). ற்ற is "tr"
//     (வெற்றி vetri), ச்ச "ch", ழ "zh". Tamil writes k and g with one letter, so the search key below treats them alike.
//   * Every word is capitalised; anything that is not Devanagari or Tamil (Latin letters, digits, punctuation) is kept.
// Other Indian scripts (Bengali, Telugu and so on) are kept as written with no transliteration yet.

export type NameScript = "latin" | "devanagari" | "tamil" | "other";

const isDevanagari = (c: number): boolean => (c >= 0x0900 && c <= 0x097f) || (c >= 0xa8e0 && c <= 0xa8ff);
const isTamil = (c: number): boolean => c >= 0x0b80 && c <= 0x0bff;
const isLatinLetter = (ch: string): boolean => /\p{Script=Latin}/u.test(ch);

/** The script most of a text's letters are in: Devanagari or Tamil when any of its letters are, else Latin, else other. */
export function scriptOf(text: string): NameScript {
  let dev = 0;
  let tam = 0;
  let lat = 0;
  let other = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (isDevanagari(c)) dev++;
    else if (isTamil(c)) tam++;
    else if (isLatinLetter(ch)) lat++;
    else if (/\p{L}/u.test(ch)) other++;
  }
  if (dev > 0 || tam > 0) return dev >= tam ? "devanagari" : "tamil";
  if (lat > 0) return "latin";
  return other > 0 ? "other" : "latin";
}

/** True when the text has a Devanagari or Tamil letter, so it has a transliteration. */
export const hasIndicName = (text: string): boolean => {
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (isDevanagari(c) || isTamil(c)) return true;
  }
  return false;
};

// ---------- Devanagari ----------

const DEV_CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n", "ऩ": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ऱ": "r", "ल": "l", "ळ": "l", "ऴ": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h",
  // Nukta letters, precomposed.
  "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f", "य़": "y",
};
/** A consonant followed by the nukta sign (U+093C) reads as its nukta letter. */
const DEV_NUKTA: Record<string, string> = { "क": "q", "ख": "kh", "ग": "gh", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f", "य": "y" };
const DEV_VOWELS: Record<string, string> = {
  "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ऋ": "ri", "ॠ": "ri", "ऌ": "li",
  "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऍ": "e", "ऑ": "o", "ऎ": "e", "ऒ": "o",
};
const DEV_SIGNS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "ॄ": "ri", "ॢ": "li",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॅ": "e", "ॉ": "o", "ॆ": "e", "ॊ": "o",
};
const DEV_VIRAMA = "्";
const DEV_NUKTA_SIGN = "़";
const LABIALS = new Set(["p", "ph", "b", "bh", "m"]);

/** One syllable of a Devanagari word: its consonants (in order), its vowel, and whether the vowel is the inherent "a". */
interface Akshara {
  consonants: string[];
  vowel: string;
  inherent: boolean;
  /** Anusvara, chandrabindu or visarga after the vowel. */
  coda: "" | "nasal" | "visarga";
}

function devanagariWord(word: string): string {
  const chars = [...word];
  const out: Akshara[] = [];
  let cluster: string[] = [];
  let halant = false;
  // The pending consonants become a syllable: with the virama after the last one it has no vowel, else the inherent "a".
  const flush = () => {
    if (cluster.length === 0) return;
    out.push({ consonants: cluster, vowel: halant ? "" : "a", inherent: !halant, coda: "" });
    cluster = [];
    halant = false;
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const consonant = DEV_CONSONANTS[ch];
    if (consonant !== undefined) {
      // A consonant after one without the virama starts a new syllable; after the virama it joins the cluster.
      if (!halant) flush();
      halant = false;
      const nukta = chars[i + 1] === DEV_NUKTA_SIGN;
      if (nukta) i++;
      cluster.push(nukta ? (DEV_NUKTA[ch] ?? consonant) : consonant);
    } else if (ch === DEV_VIRAMA) halant = true;
    else if (DEV_SIGNS[ch] !== undefined) {
      out.push({ consonants: cluster, vowel: DEV_SIGNS[ch]!, inherent: false, coda: "" });
      cluster = [];
      halant = false;
    } else if (DEV_VOWELS[ch] !== undefined) {
      flush();
      out.push({ consonants: [], vowel: DEV_VOWELS[ch]!, inherent: false, coda: "" });
    } else if (ch === "ं" || ch === "ँ" || ch === "ः") {
      flush();
      const last = out[out.length - 1];
      if (last) last.coda = ch === "ः" ? "visarga" : "nasal";
    }
  }
  flush();
  // Schwa deletion: the last syllable's inherent "a" in a word of two or more syllables, then, right to left, an inherent "a"
  // after a single consonant with a vowel before it and a single consonant and a vowel after it (never before a conjunct:
  // नमस्ते stays namaste).
  const last = out[out.length - 1];
  if (out.length > 1 && last && last.inherent && last.coda === "") last.vowel = "";
  for (let k = out.length - 2; k >= 1; k--) {
    const a = out[k]!;
    const before = out[k - 1]!;
    const after = out[k + 1]!;
    if (a.inherent && a.coda === "" && a.consonants.length === 1 && before.vowel !== "" && after.vowel !== "" && after.consonants.length === 1) a.vowel = "";
  }
  let s = "";
  out.forEach((a, k) => {
    s += a.consonants.join("") + a.vowel;
    if (a.coda === "nasal") s += LABIALS.has(out[k + 1]?.consonants[0] ?? "") ? "m" : "n";
    else if (a.coda === "visarga") s += "h";
  });
  return s;
}

// ---------- Tamil ----------

/** Tamil consonants with their Latin forms: [at the start, doubled or after another consonant; after a nasal; between vowels]. */
const TA_CONSONANTS: Record<string, [string, string, string]> = {
  "க": ["k", "g", "k"], "ச": ["s", "j", "s"], "ட": ["t", "d", "d"], "த": ["th", "d", "th"], "ப": ["p", "b", "p"], "ற": ["r", "dr", "r"],
  "ங": ["ng", "ng", "ng"], "ஞ": ["nj", "nj", "nj"], "ண": ["n", "n", "n"], "ந": ["n", "n", "n"], "ம": ["m", "m", "m"], "ன": ["n", "n", "n"],
  "ய": ["y", "y", "y"], "ர": ["r", "r", "r"], "ல": ["l", "l", "l"], "வ": ["v", "v", "v"], "ழ": ["zh", "zh", "zh"], "ள": ["l", "l", "l"],
  "ஜ": ["j", "j", "j"], "ஷ": ["sh", "sh", "sh"], "ஸ": ["s", "s", "s"], "ஹ": ["h", "h", "h"], "ஶ": ["sh", "sh", "sh"],
};
const TA_NASALS = new Set(["ங", "ஞ", "ண", "ந", "ம", "ன"]);
const TA_VOWELS: Record<string, string> = { "அ": "a", "ஆ": "a", "இ": "i", "ஈ": "i", "உ": "u", "ஊ": "u", "எ": "e", "ஏ": "e", "ஐ": "ai", "ஒ": "o", "ஓ": "o", "ஔ": "au" };
const TA_SIGNS: Record<string, string> = { "ா": "a", "ி": "i", "ீ": "i", "ு": "u", "ூ": "u", "ெ": "e", "ே": "e", "ை": "ai", "ொ": "o", "ோ": "o", "ௌ": "au" };
const TA_PULLI = "்";

interface TamilUnit {
  consonant: string | null;
  /** "" when the consonant has the pulli (no vowel). */
  vowel: string;
}

function tamilWord(word: string): string {
  const units: TamilUnit[] = [];
  for (const ch of word) {
    const u = units[units.length - 1];
    if (TA_CONSONANTS[ch]) units.push({ consonant: ch, vowel: "a" });
    else if (ch === TA_PULLI && u?.consonant) u.vowel = "";
    else if (TA_SIGNS[ch] !== undefined && u?.consonant) u.vowel = TA_SIGNS[ch]!;
    else if (TA_VOWELS[ch] !== undefined) units.push({ consonant: null, vowel: TA_VOWELS[ch]! });
  }
  let s = "";
  // How many letters the previous consonant was written with, so a doubled one can rewrite it.
  let lastLen = 0;
  units.forEach((u, i) => {
    if (!u.consonant) {
      s += u.vowel;
      lastLen = 0;
      return;
    }
    const forms = TA_CONSONANTS[u.consonant]!;
    const prev = units[i - 1];
    const next = units[i + 1];
    const prevBare = !!prev?.consonant && prev.vowel === "";
    const doubled = prevBare && prev?.consonant === u.consonant;
    const afterNasal = prevBare && !doubled && TA_NASALS.has(prev?.consonant ?? "");
    let latin = i === 0 || prevBare ? forms[0] : forms[2];
    if (afterNasal) latin = forms[1];
    // A consonant with the pulli before another consonant opens a cluster, and is never voiced (லட்சுமி latchumi).
    else if (u.vowel === "" && next?.consonant) latin = forms[0];
    // ச doubled or after ட் or ற் is "ch" (பச்சை pachai).
    if (u.consonant === "ச" && prevBare && !afterNasal) latin = "ch";
    if (doubled) {
      // ற்ற is "tr"; a digraph (th, ch) is written once; a single letter is doubled (அக்கா akka).
      if (u.consonant === "ற") s = s.slice(0, s.length - lastLen) + "t";
      else if (latin.length > 1) s = s.slice(0, s.length - lastLen);
    }
    // ங and ஞ before their voiced partner are a plain "n" (தங்கம் thangam, அஞ்சலி anjali).
    if (afterNasal && (prev?.consonant === "ங" || prev?.consonant === "ஞ")) s = s.slice(0, s.length - lastLen) + "n";
    s += latin + u.vowel;
    lastLen = latin.length;
  });
  return s;
}

// ---------- the text ----------

const capitalise = (w: string): string => (w === "" ? w : w[0]!.toUpperCase() + w.slice(1));
const DIGITS = "०१२३४५६७८९";
const TA_DIGITS = "௦௧௨௩௪௫௬௭௮௯";

/** The Latin transliteration of a text: each Devanagari or Tamil word by the rules above, every other character kept. */
export function toLatin(text: string): string {
  let out = "";
  let run = "";
  let runScript: "devanagari" | "tamil" | null = null;
  const flush = () => {
    if (run !== "") out += capitalise(runScript === "tamil" ? tamilWord(run) : devanagariWord(run));
    run = "";
    runScript = null;
  };
  for (const ch of text.normalize("NFC")) {
    const c = ch.codePointAt(0) ?? 0;
    // Joiners inside a word shape its letters and carry no sound.
    if ((ch === "\u200c" || ch === "\u200d") && runScript !== null) continue;
    const d = DIGITS.indexOf(ch);
    const t = TA_DIGITS.indexOf(ch);
    if (d >= 0 || t >= 0) {
      flush();
      out += String(d >= 0 ? d : t);
    } else if (ch === "।" || ch === "॥") {
      flush();
      out += ".";
    } else if (isDevanagari(c) || isTamil(c)) {
      const script = isTamil(c) ? "tamil" : "devanagari";
      if (runScript !== null && runScript !== script) flush();
      runScript = script;
      run += ch;
    } else {
      flush();
      out += ch;
    }
  }
  flush();
  return out.replace(/\s+/g, " ").trim();
}

/** The Latin form of a name in Devanagari or Tamil, or null for a name with neither (a Latin name needs none). */
export function latinName(name: string | null | undefined): string | null {
  if (!name || !hasIndicName(name)) return null;
  const latin = toLatin(name);
  return latin === "" ? null : latin;
}

/**
 * A loose search key for a transliterated name: lower case, letters only; "ee" and "oo" read as "i" and "u"; the "h" of th,
 * dh, kh, gh, ph, bh and ch dropped; g, d, b and w read as k, t, p and v (Tamil writes each pair with one letter); doubled
 * letters once. So "Sunita", "Suneeta" and "Sunitha" meet, and so do "Murugan" and "Murukan". Used only for names in
 * Devanagari or Tamil: a Latin name is searched as before.
 */
export function looseKey(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z ]/g, "")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/([tdkgpbc])h/g, "$1")
    .replace(/g/g, "k")
    .replace(/d/g, "t")
    .replace(/b/g, "p")
    .replace(/w/g, "v")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when a search query finds a name in Devanagari or Tamil by its transliteration ("ravi" finds "रवि कुमार"). The query may be
 * typed in Latin letters or in the name's own script. A Latin name never matches here: it is searched as before.
 */
export function matchesTransliteration(name: string, query: string): boolean {
  const latin = latinName(name);
  if (!latin) return false;
  const q = looseKey(hasIndicName(query) ? toLatin(query) : query);
  return q !== "" && looseKey(latin).includes(q);
}
