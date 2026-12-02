"use client";
// Shows a page's fixed notice as a toast once, after a redirect such as `?unstitched=1` (CR1-R33.6, CR1-R18.4). The same
// words are on the page as text, so nothing depends on the toast. Renders nothing.
import { useEffect } from "react";
import { toast } from "../../src/platform/ui/toast-bus.ts";

export function NoticeToast({ message }: { message: string | null }) {
  useEffect(() => {
    if (message) toast(message);
  }, [message]);
  return null;
}
