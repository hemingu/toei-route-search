// 全停留所の外接矩形（0.03° 拡張）を "minLon,minLat,maxLon,maxLat" で出力する（osmium extract 用）
import fs from "node:fs";
import { gunzipSync } from "fflate";
import type { Network } from "../../lib/types";

const file = process.argv[2] ?? "data/network.json.gz";
const net = JSON.parse(
  new TextDecoder().decode(gunzipSync(new Uint8Array(fs.readFileSync(file)))),
) as Network;
let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
for (const s of net.stops) {
  minLon = Math.min(minLon, s.lon);
  maxLon = Math.max(maxLon, s.lon);
  minLat = Math.min(minLat, s.lat);
  maxLat = Math.max(maxLat, s.lat);
}
const pad = 0.03;
console.log([minLon - pad, minLat - pad, maxLon + pad, maxLat + pad].map((v) => v.toFixed(5)).join(","));
