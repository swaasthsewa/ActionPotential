// Renders marketing copy in which "*Simulated*" marks the Simulated label (copy-voice.md): each mark becomes the same
// .sim-tag the product shows on simulated output. The rest stays plain text; nothing is parsed as HTML.
import { Fragment, type ReactNode } from "react";

const MARK = "*Simulated*";

export function SimText({ text }: { text: string }): ReactNode {
  const parts = text.split(MARK);
  return parts.map((part, i) => (
    <Fragment key={i}>
      {part}
      {i < parts.length - 1 ? <span className="sim-tag">Simulated</span> : null}
    </Fragment>
  ));
}
