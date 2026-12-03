"use client";
// The import form's upload step (CR-02 W3-L3; CR2-R37.1). With S3, the chosen file goes straight to the bucket with a
// presigned PUT (src/platform/storage/browser-upload.ts) and the form then posts only the kind and the file's key, so the Web
// process never receives the file. Without S3 (the ticket route answers not_direct) the form posts the file as before. With
// JavaScript off the form posts the file too; on a site with S3 the route then asks to send it again with JavaScript on.
import { useEffect } from "react";
import { createUploader } from "../../../../src/platform/storage/browser-upload.ts";

const SENDING = "Sending the file. Keep this page open.";
const NOT_SENT = "The file could not be sent. Check the connection and try again.";

export function DirectUpload({ formId, statusId }: { formId: string; statusId: string }) {
  useEffect(() => {
    const form = document.getElementById(formId);
    const status = document.getElementById(statusId);
    if (!(form instanceof HTMLFormElement) || !status) return;
    const uploader = createUploader("/api/imports/upload", (u, i) => fetch(u, i));
    let busy = false;
    const onSubmit = async (e: SubmitEvent) => {
      const input = form.elements.namedItem("file");
      const file = input instanceof HTMLInputElement ? input.files?.[0] : undefined;
      // A second submit while the first is sending, or a form ready to post the key, goes as it is.
      if (form.dataset.direct === "ready" || !file || !(input instanceof HTMLInputElement)) return;
      e.preventDefault();
      if (busy) return;
      busy = true;
      status.textContent = SENDING;
      const kind = (form.elements.namedItem("kind") as RadioNodeList | null)?.value ?? "";
      const r = await uploader.upload(file, { kind });
      busy = false;
      if (!r.ok) {
        status.textContent = r.reason === "signed_out" ? "You are signed out. Sign in again and send the file." : r.reason === "refused" ? (r.message ?? NOT_SENT) : NOT_SENT;
        return;
      }
      if (r.key) {
        const key = document.createElement("input");
        key.type = "hidden";
        key.name = "key";
        key.value = r.key;
        form.append(key);
        // The file stays chosen on the page but is not posted: it is in the bucket already.
        input.removeAttribute("name");
        input.required = false;
        form.encType = "application/x-www-form-urlencoded";
      }
      status.textContent = "";
      form.dataset.direct = "ready";
      form.requestSubmit();
    };
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, [formId, statusId]);
  return null;
}
