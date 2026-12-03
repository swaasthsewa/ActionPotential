// Loading state for /people (ui.md rule 8): the AppPage head ("People: <sentence>") and skeletons shaped like the person
// cards. In the (list) route group so it covers /people only: /people/new (the quick lead without script) and /people/[id]
// render whole on the server, so they work with script off (as /imports/[id] does, W1-G3). UNVERIFIED under Next.js.
import { AppPage } from "../../../components/shell/app-page.tsx";
import { Skeleton } from "../../../components/shell.tsx";

export default function Loading() {
  return (
    <AppPage kicker="People" title="Loading your people" className="people-page">
      <Skeleton label="Loading your people" rows={3} />
    </AppPage>
  );
}
