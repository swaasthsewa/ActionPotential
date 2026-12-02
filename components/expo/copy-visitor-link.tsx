"use client";
// "Copy visitor link" on the post-event recap of /events/[id] (CR-01 task 40.2; CR1-R43.5, OD-Q = A). It copies the booth's
// public form link (/c/e/{token}, the Event's own token, also under the standee QR). It never issues or copies a receipt
// token: a visitor's receipt link appears only on the visitor's own screen. Copying confirms with a toast; when the browser
// refuses the clipboard, the toast says the link is printed under the QR.
import { toast } from "../../src/platform/ui/toast-bus.ts";
import { copyText } from "../../src/platform/ui/clipboard.ts";
import { isVisitorFormLink } from "../../src/views/event-recap.ts";

const COPIED = "Copied the booth form link";
const NOT_COPIED = "This browser did not allow copying. The link is printed under the standee QR: copy it from there.";

export function CopyVisitorLink({ link }: { link: string }) {
  return (
    <button
      type="button"
      className="btn line sm"
      onClick={async () => {
        // OD-Q = A: only a booth form link is ever copied from a staff device.
        if (isVisitorFormLink(link) && (await copyText(link, typeof navigator === "undefined" ? undefined : navigator.clipboard))) toast(COPIED);
        else toast(NOT_COPIED);
      }}
    >
      Copy visitor link
    </button>
  );
}
