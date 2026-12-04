import type { NextConfig } from "next";

// The secret-hygiene test builds into a throwaway directory so it does not
// disturb a running dev server.
const distDir = process.env.GAUNTLET_STUDIO_DIST_DIR?.trim();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@agent-gauntlet/contracts"],
  ...(distDir === undefined || distDir.length === 0 ? {} : { distDir }),
};

export default nextConfig;
