// リアルタイム遅延の動作確認: npx tsx scripts/rt-check.ts [--sample <dir>]
import fs from "node:fs";
import path from "node:path";
import { loadNetwork } from "../lib/data/network";
import { computeSnapshot, decodeFeed, FEED_NAMES, getRealtimeSnapshot, type FeedName } from "../lib/realtime/feeds";
import { feedTimestamp, tripLookup, type FeedLike } from "../lib/realtime/delays";
import type { RealtimeSnapshot } from "../lib/types";

const FILES: Record<FeedName, string> = {
  trainTripUpdate: "toei_odpt_train_trip_update.pb",
  trainVehicle: "toei_odpt_train_vehicle.pb",
  trainAlert: "toei_odpt_train_alert.pb",
  busVehicle: "ToeiBus.pb",
};

async function main() {
  const t0 = Date.now();
  const net = loadNetwork();
  const si = process.argv.indexOf("--sample");
  let snap: RealtimeSnapshot;
  if (si >= 0) {
    const dir = process.argv[si + 1];
    const feeds: Partial<Record<FeedName, FeedLike>> = {};
    const errors: string[] = [];
    for (const n of FEED_NAMES) {
      try {
        feeds[n] = decodeFeed(new Uint8Array(fs.readFileSync(path.join(dir, FILES[n]))));
      } catch {
        errors.push(n);
      }
    }
    const nowSec = (feeds.trainTripUpdate && feedTimestamp(feeds.trainTripUpdate)) || Math.floor(Date.now() / 1000);
    console.log("nowSec:", new Date(nowSec * 1000).toISOString());
    snap = computeSnapshot(net, feeds, errors, nowSec);
  } else {
    snap = await getRealtimeSnapshot(net);
  }
  const train = snap.trips.filter((t) => t.source === "train");
  const bus = snap.trips.filter((t) => t.source === "bus");
  console.log(`遅延 鉄道: ${train.length} 便（うち運休 ${train.filter((t) => t.canceled).length}） / バス: ${bus.length} 便`);
  const hist = new Map<number, number>();
  for (const t of snap.trips) {
    if (t.canceled) continue;
    const m = Math.floor(t.delay / 60);
    hist.set(m, (hist.get(m) ?? 0) + 1);
  }
  console.log("遅延ヒストグラム(分):");
  for (const [m, c] of [...hist.entries()].sort((a, b) => a[0] - b[0])) {
    console.log(`  ${String(m).padStart(3)} 分: ${"#".repeat(Math.min(c, 60))} ${c}`);
  }
  const lk = tripLookup(net);
  console.log("上位 5 件:");
  for (const t of [...snap.trips].sort((a, b) => b.delay - a.delay).slice(0, 5)) {
    const r = lk.get(t.tripId);
    const p = r && net.patterns[r.pi];
    const name = p ? `${net.routes[p.route].name} ${p.headsign}` : t.tripId;
    console.log(`  ${Math.round(t.delay / 60)} 分 [${t.source}] ${name} (${t.tripId}, fromPos ${t.fromPos})`);
  }
  console.log("運行情報:", snap.alerts.length ? JSON.stringify(snap.alerts, null, 1) : "なし");
  console.log("errors:", snap.errors.join(",") || "なし");
  console.log("elapsed:", Date.now() - t0, "ms");
}
main();
