// Next.js config. UNVERIFIED locally (Next.js is not installed here); the CI build job is the proof.
/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // pg uses Node-only modules; keep it out of the bundle (Next 15 already lists it, stated here so it stays true).
  serverExternalPackages: ["pg"],
  // `npm run lint` runs ESLint in its own CI step with the repo flat config, which has no Next.js plugin.
  eslint: { ignoreDuringBuilds: true },
  // Middleware runs on every route and buffers the request body; past this size Next cuts it off. Imports post a mailbox of up to
  // 200 MB to /api/imports (docs/decisions.md 2026-12-01), and the route checks each kind's own limit.
  experimental: { middlewareClientMaxBodySize: "210mb" },
};
export default nextConfig;
