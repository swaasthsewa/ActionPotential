// Loading state for /c/e/[eventToken], the public sign-up form (task 16.2, CR1-R13.2): a skeleton shaped like the page, from loadingView in src/views/error-pages.ts.
import { LoadingSkeleton } from "../../../../components/loading-skeleton.tsx";
import { loadingView } from "../../../../src/views/error-pages.ts";

export default function Loading() {
  return <LoadingSkeleton view={loadingView("event_signup")} />;
}
