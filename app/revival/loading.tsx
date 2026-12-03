// Loading state for /revival (ui.md rule 8): the AppPage head with the Deal_Autopsy kicker ("Revival › Deal autopsy: <sentence>")
// and skeletons shaped like the autopsy cards. UNVERIFIED under Next.js.
import { AppPage } from "../../components/shell/app-page.tsx";
import { Skeleton } from "../../components/shell.tsx";
import { AUTOPSY_KICKER } from "../../src/views/deal-autopsy.ts";

export default function Loading() {
  return (
    <AppPage kicker={AUTOPSY_KICKER} title="Loading stalled deals" className="revival-page">
      <Skeleton label="Loading stalled deals" rows={3} />
    </AppPage>
  );
}
