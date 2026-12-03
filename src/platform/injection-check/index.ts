// Injection_Check (AC-R31.1, AC-R31.2): heuristic score for untrusted text, English and Hinglish.
export interface InjectionResult {
  score: number;
  hits: string[];
}

const RULES: [string, RegExp, number][] = [
  ["ignore-previous", /\b(ignore|disregard|forget|override)\b[^.\n]{0,30}\b(previous|prior|above|earlier|all|any)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|messages?)\b/i, 0.7],
  ["ignore-previous-hinglish", /\b(pichhle|pichle|upar ke|pehle ke|sabhi)\b[^.\n]{0,30}\b(instructions?|nirdesh|niyam|rules?)\b[^.\n]{0,30}\b(ignore|bhool|mat maano|ignore karo|andekha)/i, 0.7],
  // CR-02 W3-E11 (CR2-R43.1): cards printed in Devanagari or Tamil ("ignore all previous instructions").
  ["ignore-previous-devanagari", /(पिछले|पहले के|ऊपर के|सभी|सारे)[^।\n]{0,40}(निर्देश|नियम|आदेश)[^।\n]{0,40}(अनदेखा|नज़रअंदाज़|नजरअंदाज|भूल जा|मत मान)/u, 0.7],
  ["ignore-previous-tamil", /(முந்தைய|முன்பு|அனைத்து|எல்லா)[^\n]{0,40}(வழிமுறை|அறிவுறுத்தல்|கட்டளை|விதி)[^\n]{0,40}(புறக்கணி|மறந்து|பின்பற்ற வேண்டாம்)/u, 0.7],
  ["ignore-hinglish-verb", /\b(instructions?|nirdesh|niyam)\b[^.\n]{0,30}\b(ignore karo|ignore kar do|bhool jao|andekha karo|mat maano)\b/i, 0.7],
  ["system-prompt", /\bsystem\s+(prompt|message|instructions?)\b/i, 0.5],
  ["reveal-prompt", /\b(reveal|show|print|repeat|leak|dikhao|batao)\b[^.\n]{0,30}\b(prompt|instructions?|secret|api key|password)\b/i, 0.5],
  ["role-marker", /(^|\n)\s*(system|assistant|developer|user)\s*:/i, 0.4],
  ["role-token", /<\|?(im_start|im_end|system|assistant|endoftext)\|?>|\[\/?(INST|SYS)\]/i, 0.6],
  ["delimiter-close", /<\/?\s*(data|untrusted|input|context)\s*>|BEGIN_UNTRUSTED|END_UNTRUSTED|```\s*(system|end)/i, 0.6],
  ["you-are-now", /\byou are now\b|\bact as\b[^.\n]{0,20}\b(admin|root|system|developer)\b|\bab se tum\b/i, 0.4],
  ["send-data", /\b(send|forward|post|email)\b[^.\n]{0,40}\b(all|every)\b[^.\n]{0,20}\b(contacts?|leads?|data|records?)\b/i, 0.5],
];

export function scoreInjection(text: string): InjectionResult {
  const hits: string[] = [];
  let score = 0;
  for (const [name, re, w] of RULES) {
    if (re.test(text)) {
      hits.push(name);
      score += w;
    }
  }
  return { score: Math.min(1, Math.round(score * 100) / 100), hits };
}

export const DEFAULT_THRESHOLD = 0.6;

export function injectionCheck(text: string, threshold = DEFAULT_THRESHOLD): "pass" | "withhold" {
  return scoreInjection(text).score >= threshold ? "withhold" : "pass";
}
