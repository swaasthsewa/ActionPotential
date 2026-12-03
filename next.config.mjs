// Next.js config (Next.js 16 since CR-02 W3-Z3). `next build` no longer lints; `npm run lint` runs ESLint with the repo flat
// config in its own CI step.
/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // pg uses Node-only modules; keep it out of the bundle (Next already lists it, stated here so it stays true).
  serverExternalPackages: ["pg"],
  // The proxy (proxy.ts) runs on every route and buffers the request body; past this size Next cuts it off. Without S3 (local,
  // tests, Sandbox) imports post a mailbox of up to 200 MB to /api/imports (docs/decisions.md 2026-12-01), and the route checks
  // each kind's own limit. With S3 the browser puts files straight in the bucket (CR2-R37.1) and Caddy caps bodies at 1 MiB.
  experimental: { proxyClientMaxBodySize: "210mb" },
};
export default nextConfig;
