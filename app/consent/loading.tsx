// Loading state for /consent (task 24): skeletons shaped like the check and the event list.
import { Skeleton } from "../../components/shell.tsx";

export default function Loading() {
  return (
    <main className="app-page">
      <h1>Consent ledger</h1>
      <Skeleton label="Checking the consent ledger" rows={4} />
    </main>
  );
}
