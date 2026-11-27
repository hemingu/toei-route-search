// 探索エンジンの性能確認：npx tsx scripts/bench-engine.ts
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "fflate";
import { buildIndex } from "../lib/engine/index";
import { search } from "../lib/engine/search";
import type { Network, Place, SearchRequest } from "../lib/types";

const file = "data/network.json.gz";
if (!existsSync(file)) {
  console.log(`${file} がないためスキップします`);
  process.exit(0);
}
const net = JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(readFileSync(file))))) as Network;
console.log(`stops=${net.stops.length} patterns=${net.patterns.length}`);

let t0 = performance.now();
const idx = buildIndex(net);
console.log(`buildIndex: ${(performance.now() - t0).toFixed(0)} ms (walk edges=${idx.wTo.length})`);

function station(name: string, kind: "rail" | "bus"): Place {
  const s = net.stations.find((x) => x.name === name && x.kind === kind) ?? net.stations.find((x) => x.name.includes(name) && x.kind === kind);
  if (!s) throw new Error(`駅が見つかりません: ${name}`);
  return { type: "station", key: s.key, name: s.name };
}

const base: Omit<SearchRequest, "from" | "to"> = {
  date: "2026-12-01",
  time: "08:00",
  timeType: "depart",
  mode: "fastest",
  modes: ["subway", "bus", "toden", "nippori_toneri"],
  walkLimit: { type: "distance", value: 500 },
  walkSpeed: 80,
  accessLimit: 1000,
};

function bench(label: string, req: SearchRequest) {
  t0 = performance.now();
  try {
    const r = search(net, idx, req);
    const ms = performance.now() - t0;
    const f = r.itineraries[0];
    console.log(
      `${label}: ${ms.toFixed(0)} ms, ${r.itineraries.length} 件` +
        (f ? ` 先頭 ${Math.floor(f.departure / 3600)}:${String(Math.floor((f.departure % 3600) / 60)).padStart(2, "0")} -> 乗換${f.transfers}` : ` ${r.message}`),
    );
  } catch (e) {
    console.log(`${label}: エラー ${(e as Error).message}`);
  }
}

try {
  bench("新宿→大門 depart", { ...base, from: station("新宿", "rail"), to: station("大門", "rail") });
  bench("新宿→大門 arrive", { ...base, timeType: "arrive", time: "09:00", from: station("新宿", "rail"), to: station("大門", "rail") });
  bench("新宿→大門 最小乗換", { ...base, mode: "fewest_transfers", from: station("新宿", "rail"), to: station("大門", "rail") });
  bench("バス 渋谷→新橋(地点)", {
    ...base,
    from: { type: "point", lat: 35.659, lon: 139.7016, name: "渋谷付近" },
    to: { type: "point", lat: 35.666, lon: 139.758, name: "新橋付近" },
  });
  bench("バス停 depart", { ...base, from: station("渋谷駅前", "bus"), to: station("新橋駅前", "bus") });
} catch (e) {
  console.log((e as Error).message);
}
