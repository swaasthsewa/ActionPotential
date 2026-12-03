// Loading state for /capture/[eventId], Expo Mode (ui.md rule 8; CR2-R8.3, W1-A3). The root loading state is gone, so public
// pages render without JavaScript; this keeps the skeleton Expo Mode had under it, named for the page: the heading (the event's
// name is what loads, so it is not guessed), the mode buttons and the capture card.
import { LoadingSkeleton } from "../../components/loading-skeleton.tsx";
import { loadingView } from "../../src/views/error-pages.ts";

export default function Loading() {
  return <LoadingSkeleton view={{ ...loadingView("root"), title: "Expo Mode", label: "Loading Expo Mode", blocks: ["bar", "card", "card"] }} />;
}
