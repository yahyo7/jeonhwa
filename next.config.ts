import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // No dev "N" badge in screen recordings of /replay.
  devIndicators: false,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
