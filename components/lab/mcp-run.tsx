"use client";
// The Kiro privacy check on /lab (CR-01 task 42.2; CR1-R45.2, CR1-R45.3, Addendum 15.14 D6). "Run the Kiro power prompt" posts
// to /api/lab/mcp-run, which calls the MCP tools on the sandbox workspace, and shows the JSON answer as text in a <pre>
// (React escapes every string; nothing is inserted as HTML). Until then the <pre> holds a placeholder. The status line is a
// live region, so the result is announced. Logic in src/views/lab-mcp-client.ts.
import { useState } from "react";
import { LAB_CLIENT_ERRORS, LAB_PLACEHOLDER, LAB_RUN_ENDPOINT, readLabAnswer } from "../../src/views/lab-mcp-client.ts";

interface Props {
  prompt: string;
  note: string;
}

export function McpRun({ prompt, note }: Props) {
  const [busy, setBusy] = useState(false);
  const [json, setJson] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setProblem(null);
    setStatus("Running the prompt through the MCP server.");
    try {
      const res = await fetch(LAB_RUN_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body: unknown = await res.json().catch(() => null);
      const a = readLabAnswer(res.status, body);
      if (a.ok) {
        setJson(a.json);
        setStatus(`The answer is below: ${a.summary}`);
      } else {
        setProblem(a.message);
        setStatus("");
      }
    } catch {
      setProblem(LAB_CLIENT_ERRORS.network);
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="klab-privacy-body stack">
      <p className="small muted klab-prompt" id="klab-prompt">
        &ldquo;{prompt}&rdquo;
      </p>
      <div className="flex-wrap">
        <button type="button" className="btn primary sm" onClick={() => void run()} disabled={busy} aria-describedby="klab-prompt">
          {busy ? "Running the prompt" : "Run the Kiro power prompt"}
        </button>
      </div>
      <p className="small">{note}</p>
      <p className="klab-status klab-summary" role="status" aria-live="polite">
        {status}
      </p>
      {problem ? (
        <p role="alert" className="card pad tint-coral small">
          {problem}
        </p>
      ) : null}
      <pre className="klab-json" tabIndex={0} aria-label="What the Kiro power receives through MCP, as JSON" data-testid="klab-json">
        {json ?? LAB_PLACEHOLDER}
      </pre>
    </div>
  );
}
