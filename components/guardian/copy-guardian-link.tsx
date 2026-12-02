"use client";
// "Copy guardian link" (CR-01 task 44.1; AC-R12.9, AC-R38.3): on the student's page after the college fair form and on the
// person page for staff. It copies the Guardian_Request link (/c/g/{token}) and nothing else; the App sends nothing, so the
// student or a member of staff hands it over from their own WhatsApp or mail app. When the browser refuses the clipboard, the
// toast says where the link is shown.
import { toast } from "../../src/platform/ui/toast-bus.ts";
import { copyText } from "../../src/platform/ui/clipboard.ts";
import { isGuardianLink } from "../../src/views/guardian-link.ts";

const COPIED = "Copied the guardian link";
const NOT_COPIED = "This browser did not allow copying. Select the link shown above and copy it from there.";

export function CopyGuardianLink({ link }: { link: string }) {
  return (
    <button
      type="button"
      className="btn line sm"
      onClick={async () => {
        if (isGuardianLink(link) && (await copyText(link, typeof navigator === "undefined" ? undefined : navigator.clipboard))) toast(COPIED);
        else toast(NOT_COPIED);
      }}
    >
      Copy guardian link
    </button>
  );
}
