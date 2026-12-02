"use client";
// The Booth_QR on the printed poster of /events/[id] (task 15.1, AC-R2.2a, AC-R2.2b): one light square and one path for the
// dark modules (src/views/booth-qr.ts), with attributes and classes only. A client module with no hooks, still in the server
// HTML: React streams a late child of an <svg> drawn by a server component inside an inline-styled `<svg style="display:none">`,
// which the CSP (`style-src 'self'`) refuses (tests/unit/no-inline-style.test.ts).
// `className` sizes the code: the poster's by default, the recap's standee (CR-01 task 40.2) with "standee-qr-img".
export function BoothQrImage({ size, path, label, className = "poster-qr" }: { size: number; path: string; label: string; className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
      <rect className="poster-qr-light" x="0" y="0" width={size} height={size} />
      <path className="poster-qr-dark" d={path} />
    </svg>
  );
}
