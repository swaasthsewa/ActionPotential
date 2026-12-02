// The root loading state (task 16.2, CR1-R13.2). It also shows while a public page streams, so it names no page: "Loading…"
// with a skeleton. Routes with their own loading.tsx show a skeleton shaped like their content instead.
import { LoadingSkeleton } from "../components/loading-skeleton.tsx";
import { loadingView } from "../src/views/error-pages.ts";

export default function Loading() {
  return <LoadingSkeleton view={loadingView("root")} />;
}
