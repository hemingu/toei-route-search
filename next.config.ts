import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Vercel の関数に探索用データを同梱する
  outputFileTracingIncludes: {
    "/api/route": ["./data/network.json.gz", "./data/walk.json.gz", "./data/walkgraph.bin.gz"],
    "/api/address": ["./data/address.json.gz"],
    "/api/vehicles": ["./data/network.json.gz"],
  },
};

export default nextConfig;
