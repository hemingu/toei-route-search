// ビルド済みネットワークの読み込み（サーバー専用・同期）
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "fflate";
import type { Network } from "../types";

let cache: Network | null = null;

export function loadNetwork(): Network {
  if (cache) return cache;
  const buf = fs.readFileSync(path.join(process.cwd(), "data", "network.json.gz"));
  const json = gunzipSync(new Uint8Array(buf));
  cache = JSON.parse(new TextDecoder().decode(json)) as Network;
  return cache;
}
