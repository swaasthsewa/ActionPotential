"use client";
// "Print or save as PDF" on the export print pages (CR-02 W2-H4; CR2-R28.2): opens the browser's own print dialog, where Save
// as PDF is one of the printers. No PDF library. Without script the button does nothing and the page says to use the browser's
// Print command, which prints the same sheet.
export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <button type="button" className="btn primary export-no-print" onClick={() => window.print()}>
      {label}
    </button>
  );
}
