import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Vercel の関数に探索用データを同梱する
  outputFileTracingIncludes: {
    "/api/route": ["./data/network.json.gz"],
  },
};

export default nextConfig;
