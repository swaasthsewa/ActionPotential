// "Draft admissions update" (CR-02 task W2-F3; CR2-R25.1, CR2-R25.2, CR2-P5; decision D4 = A): a server component for the
// guardian card on the person page (zone ZC mounts it inside the card with id="guardian"). For a minor whose guardian
// confirmed, one button posts to /api/people/[id]/guardian/update, which makes an admissions_updates draft through
// composeDraft (origin guardian), addressed to the guardian's own contact. The draft waits on the Approval desk; the App sends
// nothing. No script, so it works without JavaScript.
//
// Props:
//   view    GuardianSectionView["update"] from guardianSectionView (src/views/guardian.ts): the form's action, the button label
//           and the plain note on who the draft goes to. Null renders nothing, so ZC may pass it unconditionally.
//   notice  the page's `?guardian_update=` query value. Only the fixed codes of GUARDIAN_UPDATE_NOTICES show text; anything else
//           shows nothing. "made" and "kept" are a status line, the refusals an alert.
import { guardianUpdateNotice, type GuardianUpdateView } from "../../src/views/guardian.ts";

export interface GuardianUpdateDraftProps {
  view: GuardianUpdateView | null;
  notice?: string | null;
}

export function GuardianUpdateDraft({ view, notice }: GuardianUpdateDraftProps) {
  const text = guardianUpdateNotice(notice ?? undefined);
  if (!view && !text) return null;
  const ok = notice === "made" || notice === "kept";
  return (
    <div className="guardian-update">
      {text ? (
        <p role={ok ? "status" : "alert"} className={ok ? "app-status" : "app-error"}>
          {text}
        </p>
      ) : null}
      {view ? (
        <form method="post" action={view.action} className="guardian-update-form">
          <button type="submit" className="btn primary">
            {view.label}
          </button>
          <p className="small muted">{view.note}</p>
        </form>
      ) : null}
    </div>
  );
}
