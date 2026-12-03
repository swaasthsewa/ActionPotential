// Loading state for /admin (ui.md rule 8; CR2-R8.3, W1-A3). The root loading state is gone, so public pages render without
// JavaScript; each signed-in route keeps its own skeleton. The shape is loadingView's neutral one, named for the page: the
// heading, the one sentence, the tab row and the chosen tab's card.
import { LoadingSkeleton } from "../../components/loading-skeleton.tsx";
import { loadingView } from "../../src/views/error-pages.ts";

export default function Loading() {
  return <LoadingSkeleton view={{ ...loadingView("root"), title: "Admin", label: "Loading the workspace admin", blocks: ["bar", "bar", "card"] }} />;
}
