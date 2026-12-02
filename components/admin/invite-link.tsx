"use client";
// The new invite link, shown once (CR-01 task 52.2; AC-R1.4a, AC-R1.4b). POST /api/admin/invites answers the Members tab with
// the token in the URL fragment (#invite=...), which browsers never send to a server, so no log or Referer holds it. This
// island reads it after the page loads, shows the full link with "Copy invite link", and removes the fragment from the address
// bar, so a reload or the back button does not show it again. Copying confirms with a toast; when the browser refuses the
// clipboard, the link stays selected in its box to copy by hand. The App sends nothing: the owner shares the link.
import { useEffect, useRef, useState } from "react";
import { toast } from "../../src/platform/ui/toast-bus.ts";
import { copyText } from "../../src/platform/ui/clipboard.ts";
import { inviteLink, inviteTokenFromHash } from "../../src/views/invite-link.ts";

const COPIED = "Copied the invite link";
const NOT_COPIED = "This browser did not allow copying. The link is selected: copy it yourself.";

export function InviteLink() {
  const [link, setLink] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const token = inviteTokenFromHash(window.location.hash);
    if (!token) return;
    setLink(inviteLink(window.location.origin, token));
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }, []);

  if (!link) return null;
  return (
    <div className="card pad tint-leaf admin-invite-link" role="region" aria-labelledby="admin-invite-link-h">
      <h3 id="admin-invite-link-h">Invite link</h3>
      <p className="small">This link is shown only now. Send it to the person yourself. It works once, for 7 days.</p>
      <div className="field">
        <label htmlFor="admin-invite-link-text">Link to send</label>
        <input id="admin-invite-link-text" ref={box} type="text" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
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
        Copy invite link
      </button>
    </div>
  );
}
