"use client";
// Live counts on /campaigns/new (CR-02 W2-H1; CR2-R27.1): when a filter select marked data-counts changes, the form is
// submitted through its "Update counts" button (a GET to the same page), so the counts from eligibleAudience follow the
// choice. Renders nothing. Without script the button is there to press; nothing is lost either way, because the GET keeps
// every field of the form.
import { useEffect } from "react";

export function AutoCounts({ formId, buttonId }: { formId: string; buttonId: string }) {
  useEffect(() => {
    const form = document.getElementById(formId);
    const button = document.getElementById(buttonId);
    if (!(form instanceof HTMLFormElement) || !(button instanceof HTMLButtonElement)) return;
    const onChange = (e: Event) => {
      if (e.target instanceof HTMLSelectElement && e.target.dataset.counts !== undefined) form.requestSubmit(button);
    };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, [formId, buttonId]);
  return null;
}
