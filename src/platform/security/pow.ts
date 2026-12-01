// Lightweight proof of work for the Visitor_Form (task 15.2, AC-R30.1). It slows a script that posts the form many times; it is not
// a CAPTCHA. The server signs a challenge (time and random bytes); the browser finds a nonce so that SHA-256(challenge ":" nonce)
// starts with `bits` zero bits; the server checks the signature, the age and the hash.
// A solved challenge can be used again until it expires (MAX_AGE_MS); the per-IP rate limit bounds that (docs/decisions.md).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const POW_BITS = 16;
export const POW_MAX_AGE_MS = 30 * 60_000;

const mac = (secret: string, body: string): string => createHmac("sha256", secret).update(`pow:v1:${body}`).digest("base64url");

export function issueChallenge(secret: string, nowMs: number, random: (n: number) => Buffer = randomBytes): string {
  const body = `${nowMs}.${random(12).toString("base64url")}`;
  return `${body}.${mac(secret, body)}`;
}

export function leadingZeroBits(digest: Buffer): number {
  let n = 0;
  for (const byte of digest) {
    if (byte === 0) {
      n += 8;
      continue;
    }
    return n + Math.clz32(byte) - 24;
  }
  return n;
}

export type PowResult = { ok: true } | { ok: false; reason: "missing" | "forged" | "expired" | "weak" };

export function verifyPow(secret: string, challenge: unknown, nonce: unknown, nowMs: number, bits = POW_BITS, maxAgeMs = POW_MAX_AGE_MS): PowResult {
  if (typeof challenge !== "string" || typeof nonce !== "string" || challenge === "" || nonce === "" || nonce.length > 40) return { ok: false, reason: "missing" };
  const parts = challenge.split(".");
  if (parts.length !== 3 || !/^\d{1,16}$/.test(parts[0])) return { ok: false, reason: "forged" };
  const expected = Buffer.from(mac(secret, `${parts[0]}.${parts[1]}`));
  const given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "forged" };
  const age = nowMs - Number(parts[0]);
  if (age < -60_000 || age > maxAgeMs) return { ok: false, reason: "expired" };
  const digest = createHash("sha256").update(`${challenge}:${nonce}`, "utf8").digest();
  return leadingZeroBits(digest) >= bits ? { ok: true } : { ok: false, reason: "weak" };
}

/** Browser side: runs in the page under the CSP nonce. Finds the nonce, enables the button and writes the nonce to the hidden
 * field on submit. The script can finish before React hydrates the form, and hydration resets the hidden field to its server
 * value, so the field is filled at submit time rather than when the nonce is found. */
export const POW_SCRIPT = `(function(){
var f=document.getElementById("visitor-form");if(!f)return;
var c=f.elements["pow_challenge"],n=f.elements["pow_nonce"],b=document.getElementById("visitor-submit"),s=document.getElementById("pow-status");
if(!c||!n||!b||!window.crypto||!crypto.subtle){return;}
var bits=${POW_BITS},enc=new TextEncoder(),found="";
f.addEventListener("submit",function(){if(found)f.elements["pow_nonce"].value=found;});
function ok(h){var z=0,i=0;for(;i<h.length;i++){if(h[i]===0){z+=8;continue;}z+=Math.clz32(h[i])-24;break;}return z>=bits;}
async function run(){for(var i=0;;i++){var h=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(c.value+":"+i)));if(ok(h)){found=String(i);n.value=found;b.disabled=false;if(s)s.textContent="Ready to send.";return;}}}
run();
})();`;
