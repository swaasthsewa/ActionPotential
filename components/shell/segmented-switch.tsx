// A labelled group of aria-pressed buttons (task 14.2; CR1-R20.1, CR1-R21.1). Used by the theme and motion switch islands,
// which own the state. Each button is at least 44 px high (styles/chrome.css, CR1-R18.2).
import type { SwitchButton } from "../../src/platform/theme/switches.ts";

export function SegmentedSwitch<T extends string>({
  label,
  buttons,
  onChoose,
}: {
  label: string;
  buttons: SwitchButton<T>[];
  onChoose: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="ap-seg">
      {buttons.map((b) => (
        <button key={b.value} type="button" className="ap-seg-btn" aria-pressed={b.pressed} onClick={() => onChoose(b.value)}>
          {b.label}
        </button>
      ))}
    </div>
  );
}
