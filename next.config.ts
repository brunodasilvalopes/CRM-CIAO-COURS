import type { NextConfig } from "next";

// cacheComponents et partialPrefetching (activés par défaut par create-next-app 16.5) sont désactivés :
// toutes les pages de l'app dépendent de la session (cookies) et de la base ; voir DECISIONS.md.
const nextConfig: NextConfig = {
  serverExternalPackages: ["@clickhouse/client"],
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
