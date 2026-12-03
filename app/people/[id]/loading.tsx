// Loading state for /people/[id] (ui.md rule 8): the AppPage head ("People: <name>") and skeletons shaped like the Stitch_Board,
// the person's actions and the Timeline. It was /people's loading state until the list moved into the (list) route group
// (CR-02 W2-C4), which keeps /people/new free of one so the quick lead works without script. UNVERIFIED under Next.js.
import { AppPage } from "../../../components/shell/app-page.tsx";
import { Skeleton } from "../../../components/shell.tsx";

export default function Loading() {
  return (
    <AppPage kicker="People" title="Loading this person" className="person-page">
      <Skeleton label="Loading this person" rows={4} />
    </AppPage>
  );
}
