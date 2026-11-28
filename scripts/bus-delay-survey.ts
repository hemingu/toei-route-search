// バス推定遅延の実態調査（上限なし）: npx tsx scripts/bus-delay-survey.ts [回数] [間隔秒] [出力dir]
import fs from "node:fs";
import path from "node:path";
import { loadNetwork } from "../lib/data/network";
import { fetchFeed } from "../lib/realtime/feeds";
import { tripLookup } from "../lib/realtime/delays";
import { activeServices } from "../lib/engine/calendar";

const JST = 9 * 3600;
const num = (v: unknown): number | undefined =>
  v == null ? undefined : typeof v === "number" ? v : (v as { toNumber(): number }).toNumber();
function hav(aLat: number, aLon: number, bLat: number, bLon: number) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

async function main() {
  const rounds = Number(process.argv[2] ?? 1), gap = Number(process.argv[3] ?? 120), out = process.argv[4];
  const net = loadNetwork();
  const lk = tripLookup(net);
  const rows: Record<string, unknown>[] = [];
  for (let r = 0; r < rounds; r++) {
    if (r > 0) await new Promise((res) => setTimeout(res, gap * 1000));
    const feed = await fetchFeed("busVehicle");
    const nowSec = num(feed.header?.timestamp) ?? Math.floor(Date.now() / 1000);
    const todayMid = Math.floor((nowSec + JST) / 86400) * 86400 - JST;
    const ymd = new Date((todayMid + JST) * 1000).toISOString().slice(0, 10).replace(/-/g, "");
    const act = activeServices(net, ymd);
    let total = 0, noRef = 0, stale = 0;
    for (const e of feed.entity ?? []) {
      const v = e.vehicle;
      if (!v?.trip?.tripId) continue;
      total++;
      const ts = num(v.timestamp);
      if (ts == null || nowSec - ts > 600) { stale++; continue; }
      const ref = lk.get("B:" + v.trip.tripId);
      if (!ref) { noRef++; continue; }
      const pat = net.patterns[ref.pi];
      const times = pat.trips[ref.ti].times;
      const n = pat.stops.length;
      const seqPos = v.currentStopSequence != null ? v.currentStopSequence - 1 : -1;
      let k = -1;
      if (v.stopId) {
        const want = "B:" + v.stopId;
        for (let i = 0; i < n; i++) {
          if (net.stops[pat.stops[i]].id !== want) continue;
          if (k < 0 || Math.abs(i - seqPos) < Math.abs(k - seqPos)) k = i;
        }
      }
      const stopMatched = k >= 0;
      if (k < 0) k = seqPos;
      if (k < 0 || k >= n) continue;
      const lat = v.position?.latitude, lon = v.position?.longitude;
      // 車両位置と停留所 k の距離（便 ID 正しさの目安）
      const st = net.stops[pat.stops[k]];
      const distToStop = lat != null && lon != null ? Math.round(hav(st.lat, st.lon, lat, lon)) : null;
      const expAt = (ti: number) => {
        const t = pat.trips[ti].times;
        if (v.currentStatus === 1 || k === 0) return t[2 * k];
        const a = net.stops[pat.stops[k - 1]], b = net.stops[pat.stops[k]];
        const seg = hav(a.lat, a.lon, b.lat, b.lon);
        const f = lat != null && lon != null && seg > 0 ? Math.min(1, Math.max(0, hav(a.lat, a.lon, lat, lon) / seg)) : 1;
        const dep = t[2 * (k - 1) + 1];
        return dep + f * (t[2 * k] - dep);
      };
      const sec = ts - todayMid;
      const delay = Math.round(sec - expAt(ref.ti));
      // 同じパターンで今日運行する便のうち、いちばん時刻が合う便
      let best = -1, bestD = Infinity;
      pat.trips.forEach((t, ti) => {
        if (!act[t.service]) return;
        const d = sec - expAt(ti);
        if (Math.abs(d) < Math.abs(bestD)) { bestD = d; best = ti; }
      });
      // 前後の便との間隔
      const prevHeadway = ref.ti > 0 ? Math.round((times[0] - pat.trips[ref.ti - 1].times[0]) / 60) : null;
      rows.push({
        round: r, at: new Date(nowSec * 1000).toISOString(), vehicle: (v as { vehicle?: { id?: string } }).vehicle?.id ?? e.id,
        route: net.routes[pat.route].name, headsign: pat.headsign, tripId: v.trip.tripId,
        delayMin: +(delay / 60).toFixed(1), status: v.currentStatus, k, n, stopMatched, distToStop,
        serviceActiveToday: !!act[pat.trips[ref.ti].service],
        bestTripSame: best === ref.ti, bestDelayMin: +(bestD / 60).toFixed(1),
        prevHeadwayMin: prevHeadway, ageSec: nowSec - ts,
      });
    }
    console.error(`round ${r}: total ${total} stale ${stale} noRef ${noRef}`);
  }
  const f = path.join(out ?? ".", `bus-survey-${Date.now()}.json`);
  fs.writeFileSync(f, JSON.stringify(rows));
  console.log(f);
}
main();
