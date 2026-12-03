// The X-ray curtain's range input words (CR-02 W1-K2; CR2-R17.2, CR1-R27.3). Pure and import-free, so the browser island
// (components/showcase/xray-curtain.tsx) bundles it as is. Below 640 px and at the off motion level the handle and the divider
// are hidden and this labelled range input is the curtain's control, so its label and hint are always shown.

/** The range input's visible label (its accessible name). */
export const RANGE_LABEL = "X-ray split position";
/** The line under the range, tied to it with aria-describedby. */
export const RANGE_HINT = "Move the slider, or use the arrow keys, to show more of the raw input or more of the stitched card.";
