// Next.js config. UNVERIFIED locally (Next.js is not installed here); the CI build job is the proof.
/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // pg uses Node-only modules; keep it out of the bundle (Next 15 already lists it, stated here so it stays true).
  serverExternalPackages: ["pg"],
  // `npm run lint` runs ESLint in its own CI step with the repo flat config, which has no Next.js plugin.
  eslint: { ignoreDuringBuilds: true },
};
export default nextConfig;
