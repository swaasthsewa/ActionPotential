"use client";
// "Upload a Ledger_Export to check it" on `/trust#verify` (CR-01 task 31.2; CR1-R40.2, original task 44, AC-R12.11). The file is
// read in the browser and posted as JSON to /api/trust/verify, which checks it against the published sample key and stores
// nothing. The page shows only hashes, counts and the result: never an event's content. Every value is a React text node.
import { useState } from "react";
import { copySummary, readAnswer, NETWORK_ANSWER, type CopySummary, type LabAnswer } from "../../src/views/tamper-lab.ts";

/** The route's own limit (TRUST_MAX_BYTES in src/views/trust.ts), checked here first so a large file is never sent. */
const MAX_BYTES = 256 * 1024;

interface Checked {
  fileHash: string | null;
  summary: CopySummary | null;
  answer: LabAnswer;
}

async function sha256Hex(text: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export function VerifyUpload() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Checked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function check(file: File | null) {
    setResult(null);
    setProblem(null);
    if (!file) {
      setProblem("Choose a ledger export file first.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setProblem("That file is larger than 256 KB, so it was not sent. This public check is for the sample ledger and small exports.");
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      const [fileHash, answer] = await Promise.all([
        sha256Hex(text),
        fetch("/api/trust/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: text })
          .then(async (res) => readAnswer(res.status, await res.json().catch(() => null)))
          .catch(() => NETWORK_ANSWER),
      ]);
      setResult({ fileHash, summary: copySummary(parsed), answer });
    } catch {
      setProblem("The file could not be read. Choose it again.");
    } finally {
      setBusy(false);
    }
  }

  const a = result?.answer;
  const title = !a ? "" : a.ok ? "Passed: the file verifies against the sample key" : a.brokenAt !== null ? `Verification failed at seq #${a.brokenAt}` : "The file was not checked";
  return (
    <div className="verify-upload">
      <form
        className="verify-form"
        onSubmit={(e) => {
          e.preventDefault();
          const input = e.currentTarget.elements.namedItem("ledger");
          void check(input instanceof HTMLInputElement ? (input.files?.[0] ?? null) : null);
        }}
      >
        <div className="field">
          <label htmlFor="verify-file">Ledger export file (.json, up to 256 KB)</label>
          <input id="verify-file" name="ledger" type="file" accept="application/json,.json" />
        </div>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Checking the file" : "Check this file"}
        </button>
      </form>
      <noscript>
        <p className="small">Checking a file here needs JavaScript. The owner can check an export without it on the consent page.</p>
      </noscript>
      <div className="verify-result" role="status" aria-live="polite" aria-label="Uploaded file result">
        {problem ? <p className="card pad tint-coral">{problem}</p> : null}
        {result && a ? (
          <div className={`card pad ${a.ok ? "tint-leaf" : "tint-coral"}`}>
            <p className="lab-banner-title">{title}</p>
            <p>{a.reason}</p>
            <dl className="verify-hashes">
              <dt>File SHA-256</dt>
              <dd className="mono">{result.fileHash ?? "Not computed in this browser"}</dd>
              {result.summary ? (
                <>
                  <dt>Events and receipts</dt>
                  <dd>
                    {`${result.summary.events} ${result.summary.events === 1 ? "event" : "events"}, ${result.summary.receipts} ${result.summary.receipts === 1 ? "receipt" : "receipts"}`}
                  </dd>
                  <dt>Head</dt>
                  <dd className="mono">{result.summary.headSeq !== null ? `seq #${result.summary.headSeq} · ${result.summary.headHash ?? ""}` : "No events"}</dd>
                  <dt>Latest checkpoint</dt>
                  <dd className="mono">{result.summary.checkpoint ? `seq #${result.summary.checkpoint.seq} · ${result.summary.checkpoint.hash}` : "None in the file"}</dd>
                </>
              ) : null}
            </dl>
          </div>
        ) : null}
      </div>
    </div>
  );
}
