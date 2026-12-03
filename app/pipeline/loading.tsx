// Loading state for /pipeline (ui.md rule 8): the AppPage head ("Pipeline: <sentence>") and skeletons shaped like the funnel and
// the board's columns. UNVERIFIED under Next.js.
import { AppPage } from "../../components/shell/app-page.tsx";
import { Skeleton } from "../../components/shell.tsx";

export default function Loading() {
  return (
    <AppPage kicker="Pipeline" title="Loading your pipeline" className="pipeline-page">
      <Skeleton label="Loading your pipeline" rows={4} />
    </AppPage>
  );
}
