// Loading state for /verify (CR-02 W2-I2; CR2-R29.1): the AppPage head ("Verify an export: <sentence>") and skeletons shaped like
// the form and the key card. /verify is a signed-in page (decision D2), so it has its own loading state (CR2-R8.3). UNVERIFIED
// under Next.js.
import { AppPage } from "../../components/shell/app-page.tsx";
import { Skeleton } from "../../components/shell.tsx";

export default function Loading() {
  return (
    <AppPage kicker="Verify an export" title="Loading this workspace's signing key" className="verify-page">
      <Skeleton label="Loading the export check" rows={3} />
    </AppPage>
  );
}
