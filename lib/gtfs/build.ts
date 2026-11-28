// GTFS（鉄道・バス）→ Network への変換（純関数）
import type {
  FeedInfo,
  Mode,
  NetPattern,
  NetRoute,
  NetService,
  NetStop,
  NetTrip,
  Network,
  StationGroup,
} from "../types";
import { parseTime, type GtfsFeed, type Row } from "./parse";

const DEFAULT_COLORS: Record<Mode, string> = {
  subway: "#666666",
  bus: "#2E8B57",
  toden: "#E4007F",
  nippori_toneri: "#E85298",
};
const DEFAULT_TEXT = "#FFFFFF";
const SAME_STATION_METERS = 500;
/** 名前の末尾の（…）だけが違うバス停を同じ停留所とみなす距離 */
const SAME_BUS_STOP_METERS = 300;

const r6 = (n: number) => Number(n.toFixed(6));
const r5 = (n: number) => Number(n.toFixed(5));

function normColor(c: string | undefined, def: string): string {
  const s = (c ?? "").trim().replace(/^#/, "");
  return /^[0-9a-fA-F]{6}$/.test(s) ? `#${s.toUpperCase()}` : def;
}

/** 2 点間の直線距離（m） */
function distM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function railMode(r: Row): Mode {
  const name = `${r.route_short_name ?? ""}${r.route_long_name ?? ""}`;
  if (name.includes("舎人")) return "nippori_toneri";
  if (r.route_type === "0") return "toden";
  return "subway";
}

interface RawTrip {
  id: string; // 接頭辞つき
  route: number;
  service: string; // 接頭辞つき
  headsign: string;
  shapeId: string; // 接頭辞つき or ""
  stops: string[]; // 接頭辞つき stop_id
  times: number[];
}

export function buildNetwork(rail: GtfsFeed, bus: GtfsFeed): Network {
  const feeds: { prefix: string; feed: GtfsFeed; isBus: boolean; name: string }[] = [
    { prefix: "T:", feed: rail, isBus: false, name: "鉄道" },
    { prefix: "B:", feed: bus, isBus: true, name: "バス" },
  ];

  // ---- routes ----
  const routes: NetRoute[] = [];
  const routeIdx = new Map<string, number>();
  for (const { prefix, feed, isBus } of feeds) {
    for (const r of feed.routes) {
      const mode: Mode = isBus ? "bus" : railMode(r);
      const name = r.route_short_name || r.route_long_name || r.route_id;
      routeIdx.set(prefix + r.route_id, routes.length);
      routes.push({
        id: prefix + r.route_id,
        name,
        mode,
        color: normColor(r.route_color, DEFAULT_COLORS[mode]),
        textColor: normColor(r.route_text_color, DEFAULT_TEXT),
      });
    }
  }

  // ---- shapes ----
  const shapes: [number, number][][] = [];
  const shapeIdx = new Map<string, number>();
  {
    const b = feeds[1];
    const tmp = new Map<string, { seq: number; p: [number, number] }[]>();
    for (const s of b.feed.shapes) {
      const id = b.prefix + s.shape_id;
      let arr = tmp.get(id);
      if (!arr) tmp.set(id, (arr = []));
      arr.push({
        seq: Number(s.shape_pt_sequence),
        p: [r5(Number(s.shape_pt_lon)), r5(Number(s.shape_pt_lat))],
      });
    }
    for (const [id, arr] of tmp) {
      arr.sort((a, b2) => a.seq - b2.seq);
      shapeIdx.set(id, shapes.length);
      shapes.push(arr.map((x) => x.p));
    }
  }

  // ---- services ----
  const services: NetService[] = [];
  const serviceIdx = new Map<string, number>();
  for (const { prefix, feed } of feeds) {
    const getOrAdd = (rawId: string, init: () => NetService): NetService => {
      const id = prefix + rawId;
      const i = serviceIdx.get(id);
      if (i !== undefined) return services[i];
      const s = init();
      serviceIdx.set(id, services.length);
      services.push(s);
      return s;
    };
    for (const c of feed.calendar) {
      getOrAdd(c.service_id, () => ({
        id: prefix + c.service_id,
        days: [c.monday, c.tuesday, c.wednesday, c.thursday, c.friday, c.saturday, c.sunday].map((v) =>
          v === "1" ? 1 : 0,
        ),
        start: c.start_date,
        end: c.end_date,
        added: [],
        removed: [],
      }));
    }
    // calendar_dates のみのサービスは日付範囲を例外日から決める
    const dateOnly = new Set<string>();
    for (const d of feed.calendar_dates) {
      const s = getOrAdd(d.service_id, () => {
        dateOnly.add(d.service_id);
        return {
          id: prefix + d.service_id,
          days: [0, 0, 0, 0, 0, 0, 0],
          start: d.date,
          end: d.date,
          added: [],
          removed: [],
        };
      });
      if (d.exception_type === "1") s.added.push(d.date);
      else if (d.exception_type === "2") s.removed.push(d.date);
      if (dateOnly.has(d.service_id)) {
        if (d.date < s.start) s.start = d.date;
        if (d.date > s.end) s.end = d.date;
      }
    }
  }

  // ---- trips（stop_times を便ごとにまとめる） ----
  const rawTrips: RawTrip[] = [];
  for (const { prefix, feed } of feeds) {
    const tripMeta = new Map<string, Row>();
    for (const t of feed.trips) tripMeta.set(t.trip_id, t);
    const byTrip = new Map<string, { seq: number; r: Row }[]>();
    for (const st of feed.stop_times) {
      let arr = byTrip.get(st.trip_id);
      if (!arr) byTrip.set(st.trip_id, (arr = []));
      arr.push({ seq: Number(st.stop_sequence), r: st });
    }
    for (const [tid, arr] of byTrip) {
      const meta = tripMeta.get(tid);
      if (!meta) continue;
      const ri = routeIdx.get(prefix + meta.route_id);
      if (ri === undefined || !serviceIdx.has(prefix + meta.service_id)) continue;
      arr.sort((a, b) => a.seq - b.seq);
      const stops: string[] = [];
      const times: number[] = [];
      let prev = 0;
      for (const { r } of arr) {
        let a = parseTime(r.arrival_time);
        let d = parseTime(r.departure_time);
        if (a === null) a = d ?? prev;
        if (d === null) d = a;
        stops.push(prefix + r.stop_id);
        times.push(a, d);
        prev = d;
      }
      if (stops.length < 2) continue;
      rawTrips.push({
        id: prefix + tid,
        route: ri,
        service: prefix + meta.service_id,
        headsign: meta.trip_headsign ?? "",
        shapeId: meta.shape_id ? prefix + meta.shape_id : "",
        stops,
        times,
      });
    }
  }

  // ---- stops（実際に停車するものだけ） ----
  const stopRoutes = new Map<string, Set<number>>();
  for (const t of rawTrips) {
    for (const s of t.stops) {
      let set = stopRoutes.get(s);
      if (!set) stopRoutes.set(s, (set = new Set()));
      set.add(t.route);
    }
  }

  const stops: NetStop[] = [];
  const stopIdx = new Map<string, number>();
  const parentName = new Map<string, string>();
  for (const s of feeds[1].feed.stops) if (s.location_type === "1") parentName.set(s.stop_id, s.stop_name);

  // 鉄道の駅グループ：同名かつ 500m 以内を同一駅とする
  const railClusters = new Map<string, { lat: number; lon: number }[][]>();
  const railKeyOf = (name: string, lat: number, lon: number): string => {
    let clusters = railClusters.get(name);
    if (!clusters) railClusters.set(name, (clusters = []));
    for (let i = 0; i < clusters.length; i++) {
      if (clusters[i].some((p) => distM(p.lat, p.lon, lat, lon) <= SAME_STATION_METERS)) {
        clusters[i].push({ lat, lon });
        return i === 0 ? `R:${name}` : `R:${name}#${i + 1}`;
      }
    }
    clusters.push([{ lat, lon }]);
    return clusters.length === 1 ? `R:${name}` : `R:${name}#${clusters.length}`;
  };

  for (const { prefix, feed, isBus } of feeds) {
    for (const s of feed.stops) {
      const lt = s.location_type;
      if (lt !== "" && lt !== "0" && lt !== undefined) continue;
      const id = prefix + s.stop_id;
      const rts = stopRoutes.get(id);
      if (!rts) continue;
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      const mode: Mode = isBus ? "bus" : routes[[...rts][0]].mode;
      const stationKey = isBus ? `B:${s.parent_station || s.stop_id}` : railKeyOf(s.stop_name, lat, lon);
      const stop: NetStop = { id, name: s.stop_name, lat: r6(lat), lon: r6(lon), mode, stationKey };
      if (s.stop_code) stop.code = s.stop_code;
      stopIdx.set(id, stops.length);
      stops.push(stop);
    }
  }

  // ---- patterns ----
  const groups = new Map<string, RawTrip[]>();
  for (const t of rawTrips) {
    const k = `${t.route}|${t.stops.join(",")}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(t);
  }
  const patterns: NetPattern[] = [];
  for (const g of groups.values()) {
    if (g[0].stops.some((s) => !stopIdx.has(s))) continue; // 未定義の停留所を含む便は除外
    g.sort((a, b) => a.times[1] - b.times[1] || a.times[0] - b.times[0]);
    // 追い越しのない列（全時刻が直前の便以上）に貪欲に振り分ける
    const lanes: RawTrip[][] = [];
    for (const t of g) {
      let placed = false;
      for (const lane of lanes) {
        const last = lane[lane.length - 1].times;
        let ok = true;
        for (let i = 0; i < t.times.length; i++) {
          if (t.times[i] < last[i]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          lane.push(t);
          placed = true;
          break;
        }
      }
      if (!placed) lanes.push([t]);
    }
    const stopIndices = g[0].stops.map((s) => stopIdx.get(s)!);
    for (const lane of lanes) {
      const first = lane[0];
      const trips: NetTrip[] = lane.map((t) => ({
        id: t.id,
        service: serviceIdx.get(t.service)!,
        times: t.times,
      }));
      const pat: NetPattern = {
        route: first.route,
        headsign: first.headsign || stops[stopIndices[stopIndices.length - 1]].name,
        stops: stopIndices,
        trips,
      };
      const si = first.shapeId ? shapeIdx.get(first.shapeId) : undefined;
      if (si !== undefined) pat.shape = si;
      patterns.push(pat);
    }
  }

  // ---- 同じ停留所の別のりば（バス）----
  // 「池袋駅東口」と「池袋駅東口（⑩のりば）」、「新木場駅前（構内）」と「新木場駅前（明治通り）」のように、
  // 末尾の（…）を除いた名前が同じで別の親停留所になっているものを、近く（SAME_BUS_STOP_METERS 以内）にあれば
  // 同じ停留所グループにまとめる（名前が完全に同じで親停留所が別のものも含む）。
  // まとめないと、のりばの間を 0 分で走るバスに「乗り換える」経路が出ることがある。
  // 読みで区別している同名の別の場所（千石一丁目（文京区）と（江東区）など）は遠いのでまとめない
  const mergedName = new Map<string, string>(); // まとめたグループの表示名（末尾の（…）を除いた名前）
  {
    const groupOf = new Map<string, { name: string; pts: { lat: number; lon: number }[] }>();
    for (const s of stops) {
      if (s.mode !== "bus") continue;
      const g = groupOf.get(s.stationKey);
      if (g) g.pts.push({ lat: s.lat, lon: s.lon });
      else groupOf.set(s.stationKey, { name: parentName.get(s.stationKey.slice(2)) ?? s.name, pts: [{ lat: s.lat, lon: s.lon }] });
    }
    // 2 つのグループで最も近いのりばどうしの距離（大きなターミナルはのりばが広く散らばっているため）
    const near = (a: { lat: number; lon: number }[], b: { lat: number; lon: number }[]) =>
      a.some((p) => b.some((q) => distM(p.lat, p.lon, q.lat, q.lon) <= SAME_BUS_STOP_METERS));
    const baseName = (n: string) => n.replace(/[（(].*[）)]$/, "");
    const byBase = new Map<string, string[]>();
    for (const [key, g] of groupOf) {
      const b = baseName(g.name);
      const a = byBase.get(b);
      if (a) a.push(key);
      else byBase.set(b, [key]);
    }
    const remap = new Map<string, string>();
    for (const keys of byBase.values()) {
      // 名前の短い（括弧のない）グループを代表にして、近いものをまとめる（代表のキーは変わらない）
      keys.sort((x, y) => groupOf.get(x)!.name.length - groupOf.get(y)!.name.length);
      for (let i = 0; i < keys.length; i++) {
        if (remap.has(keys[i])) continue;
        const a = groupOf.get(keys[i])!;
        for (let j = i + 1; j < keys.length; j++) {
          if (remap.has(keys[j])) continue;
          const b = groupOf.get(keys[j])!;
          if (near(a.pts, b.pts)) {
            remap.set(keys[j], keys[i]);
            mergedName.set(keys[i], baseName(a.name));
          }
        }
      }
    }
    for (const s of stops) {
      const to = remap.get(s.stationKey);
      if (to) s.stationKey = to;
    }
  }

  // ---- stations ----
  const stationMap = new Map<string, number[]>();
  stops.forEach((s, i) => {
    let a = stationMap.get(s.stationKey);
    if (!a) stationMap.set(s.stationKey, (a = []));
    a.push(i);
  });
  const stations: StationGroup[] = [];
  for (const [key, idxs] of stationMap) {
    const kind = key.startsWith("R:") ? "rail" : "bus";
    const modes: Mode[] = [...new Set(idxs.map((i) => stops[i].mode))];
    const routeSet = new Set<number>();
    for (const i of idxs) for (const r of stopRoutes.get(stops[i].id) ?? []) routeSet.add(r);
    const names = [...new Set([...routeSet].sort((a, b) => a - b).map((r) => routes[r].name))];
    const detail =
      kind === "rail" ? names.join("／") : names.slice(0, 4).join("／") + (names.length > 4 ? " ほか" : "");
    const lat = idxs.reduce((a, i) => a + stops[i].lat, 0) / idxs.length;
    const lon = idxs.reduce((a, i) => a + stops[i].lon, 0) / idxs.length;
    const name =
      kind === "bus"
        ? (mergedName.get(key) ?? parentName.get(key.slice(2)) ?? stops[idxs[0]].name)
        : stops[idxs[0]].name;
    stations.push({ key, name, kind, modes, lat: r6(lat), lon: r6(lon), stops: idxs, detail });
  }

  // ---- feeds ----
  const feedInfos: FeedInfo[] = feeds.map(({ feed, name }) => {
    const fi = feed.feed_info[0] ?? {};
    return {
      name,
      version: fi.feed_version ?? "",
      start: fi.feed_start_date ?? "",
      end: fi.feed_end_date ?? "",
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    feeds: feedInfos,
    stops,
    routes,
    patterns,
    services,
    stations,
    shapes,
  };
}
