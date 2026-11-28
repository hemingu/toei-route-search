// OSM の道路ネットワーク（geojsonseq）から停留所間の道なり距離表 data/walk.json.gz を作る
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { gunzipSync, gzipSync } from "fflate";
import type { Network } from "../../lib/types";
import { GraphBuilder, computeTable, snapStops } from "../../lib/walk/graph";
import { compactGraph, encodeCompact } from "../../lib/walk/compact";

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const input = arg("input");
const networkPath = arg("network", "data/network.json.gz")!;
const out = arg("out", "data/walk.json.gz")!;
const graphOut = arg("graph-out", "data/walkgraph.bin.gz")!;
const maxDistance = Number(arg("max", "2000"));
const source = arg("source", "Geofabrik kanto-latest.osm.pbf")!;
const osmTimestamp = arg("osm-timestamp") || undefined;
if (!input) {
  console.error("使い方: compute-walk.ts --input <ways.geojsonseq> [--network ..] [--out ..] [--max 2000]");
  process.exit(1);
}

const t0 = Date.now();
const lap = (label: string, since: number) => console.log(`${label}: ${((Date.now() - since) / 1000).toFixed(1)} 秒`);

async function main() {
  // 1. グラフ構築（1 行ずつ読む）
  let t = Date.now();
  const builder = new GraphBuilder();
  const rl = readline.createInterface({ input: fs.createReadStream(input!), crlfDelay: Infinity });
  let lines = 0;
  for await (const raw of rl) {
    const line = raw.replace(/^\x1e/, "").trim();
    if (!line) continue;
    lines++;
    try {
      builder.addFeature(JSON.parse(line));
    } catch {
      // 壊れた行は無視
    }
  }
  const g = builder.finish();
  console.log(`道: ${lines} 件中 ${builder.accepted} 件採用 / ノード ${g.nodeCount} / 辺 ${g.edgeCount}`);
  lap("グラフ構築", t);

  // 2. 停留所のスナップ
  t = Date.now();
  const net = JSON.parse(
    new TextDecoder().decode(gunzipSync(new Uint8Array(fs.readFileSync(networkPath)))),
  ) as Network;
  const stops = net.stops.map((s) => ({ id: s.id, lat: s.lat, lon: s.lon }));
  const snap = snapStops(g, stops);
  const snapped = snap.node.filter((x) => x >= 0).length;
  console.log(`スナップ: 成功 ${snapped} / 失敗 ${stops.length - snapped}`);
  lap("スナップ", t);

  // 3. 距離計算
  t = Date.now();
  const table = computeTable(g, stops, snap, { maxDistance, source, osmTimestamp });
  console.log(`組み合わせ（片方向）: ${table.to.length} / 2 = ${table.to.length / 2} ペア`);
  lap("ダイクストラ", t);

  // 4. 書き出し
  t = Date.now();
  const gz = gzipSync(new TextEncoder().encode(JSON.stringify(table)), { level: 9 });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, gz);
  console.log(`${out}: ${(gz.length / 1e6).toFixed(2)}MB`);
  lap("書き出し", t);

  // 5. 地図に道なりの線を描くための道路網（停留所から最大距離＋余裕の範囲だけ）
  t = Date.now();
  const seeds = Int32Array.from([...snap.node].filter((x) => x >= 0));
  const cg = compactGraph(g, seeds, { keepWithin: maxDistance + 300, source, osmTimestamp });
  const bin = encodeCompact(cg);
  const cgz = gzipSync(bin, { level: 9 });
  fs.writeFileSync(graphOut, cgz);
  console.log(
    `${graphOut}: ノード ${cg.nodeCount} / 辺 ${cg.edgeCount} / 途中の点 ${cg.gpt.length / 2} / ` +
      `${(bin.length / 1e6).toFixed(2)}MB → gzip ${(cgz.length / 1e6).toFixed(2)}MB`,
  );
  lap("道路網の書き出し", t);
  lap("合計", t0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
