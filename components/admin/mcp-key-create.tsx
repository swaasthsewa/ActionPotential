"use client";
// "Create key" on the /admin Integrations tab (CR-01 task 52.3, original task 34, CR-U07). The form posts to
// /api/settings/mcp-key; with script, the island asks for JSON and shows the new key once, in a read-only box with a Copy
// button that confirms with a toast. The key lives only in this island's state: it is never put in a URL, never stored in the
// browser, and a reload shows it no more. After a create the server list is refreshed, so the new key's row appears.
// Without script the form post makes no key: the route sends it back to this tab with a notice (CR2-R30.4: the key is shown
// only here, never on a bare page). Styles: styles/pages/admin-tabs.css (.mcp-*).
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../../src/platform/ui/toast-bus.ts";
import { copyText } from "../../src/platform/ui/clipboard.ts";
import { COPY_REFUSED, CREATE_ACCEPT, CREATE_FAILED, KEY_COPIED, REPLACE_WARNING, createKeyLabel, createKeyOutcome, type CreateKeyOutcome } from "../../src/views/mcp-key-client.ts";

export function McpKeyCreate({ action, hasActiveKey }: { action: string; hasActiveKey: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<CreateKeyOutcome | null>(null);
  const [manual, setManual] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  // The new key's box takes focus, so a keyboard or screen-reader user lands on it.
  useEffect(() => {
    if (outcome?.ok) box.current?.focus();
  }, [outcome]);

  const onSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setManual(false);
    try {
      const res = await fetch(action, { method: "POST", credentials: "same-origin", headers: { Accept: CREATE_ACCEPT } });
      const next = createKeyOutcome(res.status, await res.json().catch(() => null));
      setOutcome(next);
      if (next.ok) router.refresh();
      else if (next.href) window.location.assign(next.href);
    } catch {
      setOutcome({ ok: false, message: CREATE_FAILED });
    } finally {
      setBusy(false);
    }
  };

  const onCopy = async (): Promise<void> => {
    if (!outcome?.ok) return;
    if (await copyText(outcome.key, typeof navigator === "undefined" ? undefined : navigator.clipboard)) {
      setManual(false);
      toast(KEY_COPIED);
    } else {
      setManual(true);
      box.current?.select();
    }
  };

  return (
    <div className="stack mcp-create">
      <form method="post" action={action} onSubmit={onSubmit} className="cluster">
        <button type="submit" className="btn primary" disabled={busy} aria-describedby={hasActiveKey ? "mcp-replace-note" : undefined}>
          {busy ? "Creating the key" : createKeyLabel(hasActiveKey)}
        </button>
        {hasActiveKey ? (
          <span id="mcp-replace-note" className="small muted">
            {REPLACE_WARNING}
          </span>
        ) : null}
      </form>
      {outcome && !outcome.ok ? (
        <p role="alert" className="card pad tint-coral small">
          {outcome.message}
        </p>
      ) : null}
      {outcome?.ok ? (
        <section className="card pad tint-sun mcp-new-key" aria-labelledby="mcp-new-key-h">
          <h3 id="mcp-new-key-h">Your new MCP key</h3>
          <p className="small" role="status">
            {outcome.notice}
          </p>
          <div className="field">
            <label htmlFor="mcp-new-key-value">Key</label>
            <div className="mcp-key-row">
              <input id="mcp-new-key-value" ref={box} className="mono mcp-key-value" readOnly value={outcome.key} spellCheck={false} autoComplete="off" onFocus={(ev) => ev.currentTarget.select()} />
              <button type="button" className="btn line" onClick={onCopy}>
                Copy key
              </button>
            </div>
          </div>
          {manual ? <p className="small muted">{COPY_REFUSED}</p> : null}
        </section>
      ) : null}
    </div>
  );
}
