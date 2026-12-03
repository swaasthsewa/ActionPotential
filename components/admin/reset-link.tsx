"use client";
// The new reset link, shown once (CR-02 task W2-A6; CR2-R18.2). POST /api/auth/reset/issue (owner, /admin Members) and
// POST /api/ops/workspaces action=reset_link (Operator, /ops Workspaces) answer the page with the token in the URL fragment
// (#reset=...), which browsers never send to a server. This island reads it after the page loads, shows the full link with
// "Copy reset link", and removes the fragment from the address bar, so a reload or the back button does not show it again.
// The App sends nothing here: the issuer gives the link to the person.
import { useEffect, useRef, useState } from "react";
import { toast } from "../../src/platform/ui/toast-bus.ts";
import { copyText } from "../../src/platform/ui/clipboard.ts";
import { resetLink, resetTokenFromHash } from "../../src/platform/auth/reset-link.ts";

const COPIED = "Copied the reset link";
const NOT_COPIED = "This browser did not allow copying. The link is selected: copy it yourself.";

export function ResetLink() {
  const [link, setLink] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const token = resetTokenFromHash(window.location.hash);
    if (!token) return;
    setLink(resetLink(window.location.origin, token));
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }, []);

  if (!link) return null;
  return (
    <div className="card pad tint-leaf admin-invite-link" role="region" aria-labelledby="reset-link-h">
      <h3 id="reset-link-h">Reset link</h3>
      <p className="small">This link is shown only now. Give it to the person yourself. It works once, for 30 minutes, and signs their account out everywhere.</p>
      <div className="field">
        <label htmlFor="reset-link-text">Reset link to send</label>
        <input id="reset-link-text" ref={box} type="text" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </div>
      <button
        type="button"
        className="btn primary"
        onClick={async () => {
          if (await copyText(link, typeof navigator === "undefined" ? undefined : navigator.clipboard)) {
            toast(COPIED);
          } else {
            box.current?.focus();
            box.current?.select();
            toast(NOT_COPIED);
          }
        }}
      >
        Copy reset link
      </button>
    </div>
  );
}
