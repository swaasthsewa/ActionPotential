"use client";
// Card review screen (task 21.1, AC-R4.5, AC-R34.13). Since CR-01 task 26.1 it is the shared card X-ray in review mode
// (components/cards/card-xray.tsx), so the capture page and the Person page show one component. Kept for its callers.
import type { ExtractedCard } from "../src/modules/cards/index.ts";
import { CardXray } from "./cards/card-xray.tsx";

export function CardReviewScreen({ captureId, card, imageSrc }: { captureId: string; card: ExtractedCard; imageSrc: string | null }) {
  return <CardXray captureId={captureId} card={card} fields={{}} imageSrc={imageSrc} simulated={false} mode="review" />;
}
