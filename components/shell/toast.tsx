"use client";
// Toaster island (task 15.2, CR1-R18.4, Addendum 15.3). Rendered once by app/layout.tsx. The live region is always in the
// page, empty until a message arrives, so screen readers announce each new message politely. One message shows at a time,
// for 2.6 seconds, on the plum bar at the bottom centre; it slides in with --ease-bounce, and styles/motion.css stops the
// slide at off. Messages come from toast() in src/platform/ui/toast-bus.ts.
import { useEffect, useState } from "react";
import { EMPTY_TOAST_QUEUE, TOAST_MS, advanceToast, enqueueToast, onToast, type ToastQueue } from "../../src/platform/ui/toast-bus.ts";

export function Toaster() {
  const [queue, setQueue] = useState<ToastQueue>(EMPTY_TOAST_QUEUE);

  useEffect(() => onToast(window, (text) => setQueue((q) => enqueueToast(q, text))), []);

  const currentId = queue.current?.id;
  useEffect(() => {
    if (currentId === undefined) return;
    const timer = window.setTimeout(() => setQueue(advanceToast), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [currentId]);

  return (
    <div className="ap-toast-region" role="status" aria-live="polite">
      {queue.current ? (
        <p key={queue.current.id} className="ap-toast">
          {queue.current.text}
        </p>
      ) : null}
    </div>
  );
}
