// Loading state for /review (ui.md rule 8): the AppPage head ("Review: <sentence>") and skeletons shaped like the review cards.
// UNVERIFIED under Next.js.
import { AppPage } from "../../components/shell/app-page.tsx";
import { Skeleton } from "../../components/shell.tsx";

export default function Loading() {
  return (
    <AppPage kicker="Review" title="Loading the items to review" className="review-page">
      <Skeleton label="Loading the items to review" rows={3} />
    </AppPage>
  );
}
