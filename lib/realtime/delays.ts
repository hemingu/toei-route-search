// GTFS-RT のデコード結果から TripRealtime / RealtimeAlert を作る純関数群
import type { Network, RealtimeAlert, TripRealtime, VehiclePosition } from "../types";
import { activeServices } from "../engine/calendar";

/** 遅延がこの秒数未満の便は出力しない */
export const MIN_DELAY = 60;
const MAX_DELAY = 3 * 3600;
/**
 * バスの推定遅延がこれを超えるときは、便 ID の割り当て間違いを疑って確かめる。
 * 実データで、同じ系統の全車両が一律に約 30 分遅れと推定された例があった。
 */
export const BUS_SUSPICIOUS_DELAY = 20 * 60;
/** 疑わしい遅延でも、同じ系統の別の便の時刻表でこの秒数以内のずれに収まるなら、割り当て間違いとみなして反映しない */
export const BUS_OTHER_TRIP_MATCH = 10 * 60;
/** バスの推定遅延の上限（これを超える推定は反映しない） */
export const BUS_MAX_DELAY = 60 * 60;
const JST = 9 * 3600;
const STOPPED_AT = 1;
const CANCELED = 3;

// --- デコード結果（plain object / protobufjs クラス両対応）の緩い型 ---
type Num = number | { toNumber(): number } | null | undefined;
interface Ev { time?: Num }
interface Stu { stopSequence?: number | null; stopId?: string | null; arrival?: Ev | null; departure?: Ev | null }
interface TripDesc { tripId?: string | null; startDate?: string | null; scheduleRelationship?: number | null }
interface TextT { translation?: { text?: string | null; language?: string | null }[] | null }
interface VehicleT {
  trip?: TripDesc | null;
  currentStopSequence?: number | null;
  currentStatus?: number | null;
  stopId?: string | null;
  position?: { latitude?: number; longitude?: number } | null;
  timestamp?: Num;
}
export interface FeedLike {
  header?: { timestamp?: Num } | null;
  entity?: {
    id?: string;
    tripUpdate?: { trip?: TripDesc | null; stopTimeUpdate?: Stu[] | null } | null;
    vehicle?: VehicleT | null;
    alert?: {
      activePeriod?: { start?: Num; end?: Num }[] | null;
      informedEntity?: { routeId?: string | null; trip?: TripDesc | null }[] | null;
      effect?: number | string | null;
      headerText?: TextT | null;
      descriptionText?: TextT | null;
    } | null;
  }[] | null;
}

const num = (x: Num): number | undefined => {
  if (x == null) return undefined;
  const v = typeof x === "number" ? x : x.toNumber();
  return Number.isFinite(v) && v !== 0 ? v : undefined;
};

/** フィードヘッダの時刻（秒） */
export function feedTimestamp(f: FeedLike): number | undefined {
  return num(f.header?.timestamp);
}

// --- tripId → (pattern, trip) の索引 ---
export interface TripRef { pi: number; ti: number }
const lookups = new WeakMap<Network, Map<string, TripRef>>();
export function tripLookup(net: Network): Map<string, TripRef> {
  let m = lookups.get(net);
  if (!m) {
    const mm = new Map<string, TripRef>();
    net.patterns.forEach((p, pi) => p.trips.forEach((t, ti) => mm.set(t.id, { pi, ti })));
    lookups.set(net, mm);
    m = mm;
  }
  return m;
}

/** 日付 "YYYYMMDD" の JST 0 時の unix 秒 */
export function midnightOf(date: string): number {
  const y = +date.slice(0, 4), mo = +date.slice(4, 6), d = +date.slice(6, 8);
  return Date.UTC(y, mo - 1, d) / 1000 - JST;
}
function dateOf(midnight: number): string {
  const d = new Date((midnight + JST) * 1000);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}
const clampDelay = (v: number) => Math.min(MAX_DELAY, Math.max(0, Math.round(v)));

export interface RealtimeResult {
  trips: TripRealtime[];
  vehicles: VehiclePosition[];
}

// --- 鉄道 ---
export function trainTrips(net: Network, tripUpdates: FeedLike, vehicles: FeedLike, nowSec: number): TripRealtime[] {
  return trainRealtime(net, tripUpdates, vehicles, nowSec).trips;
}

export function trainRealtime(net: Network, tripUpdates: FeedLike, vehicles: FeedLike, nowSec: number): RealtimeResult {
  const lk = tripLookup(net);
  const veh = new Map<string, VehicleT>();
  for (const e of vehicles.entity ?? []) {
    const id = e.vehicle?.trip?.tripId;
    if (id && e.vehicle) veh.set(id, e.vehicle);
  }
  const out: TripRealtime[] = [];
  for (const e of tripUpdates.entity ?? []) {
    const tu = e.tripUpdate;
    const rawId = tu?.trip?.tripId;
    const date = tu?.trip?.startDate;
    if (!tu || !rawId || !date) continue;
    const tripId = "T:" + rawId;
    const ref = lk.get(tripId);
    if (!ref) continue;
    if (tu.trip?.scheduleRelationship === CANCELED) {
      out.push({ tripId, date, delay: 0, fromPos: 0, canceled: true, source: "train" });
      continue;
    }
    const pat = net.patterns[ref.pi];
    const times = pat.trips[ref.ti].times;
    const n = pat.stops.length;
    const byPos = new Map<number, Stu>();
    for (const s of tu.stopTimeUpdate ?? []) {
      if (s.stopSequence != null) byPos.set(s.stopSequence - 1, s);
    }
    const mid = midnightOf(date);
    let pos = -1; // 到達済みの最後の停留所
    let stopped = false;
    const v = veh.get(rawId);
    if (v && v.currentStopSequence != null && v.currentStopSequence > 0) {
      const k = v.currentStopSequence - 1;
      stopped = v.currentStatus === STOPPED_AT;
      pos = stopped ? k : k - 1;
    } else {
      // 車両位置なし：現在時刻以前の最後の更新
      for (const [p, s] of [...byPos.entries()].sort((a, b) => a[0] - b[0])) {
        const t = num(s.departure?.time) ?? num(s.arrival?.time);
        if (t != null && t <= nowSec) pos = p;
      }
    }
    if (pos < 0 || pos >= n) continue;
    const s = byPos.get(pos);
    if (!s) continue;
    const actual = stopped
      ? (num(s.arrival?.time) ?? num(s.departure?.time))
      : (num(s.departure?.time) ?? num(s.arrival?.time));
    if (actual == null) continue;
    const sched = stopped ? times[2 * pos] : times[2 * pos + 1];
    const delay = clampDelay(actual - mid - sched);
    const fromPos = stopped ? pos : pos + 1;
    if (delay < MIN_DELAY || fromPos >= n) continue;
    out.push({ tripId, date, delay, fromPos, source: "train" });
  }
  return { trips: out, vehicles: trainVehicles(net, veh, out, nowSec) };
}

/** 鉄道の車両位置。駅単位の情報（停車中／次の駅へ向かっている）しかないので、駅間の位置は時刻表と遅延から見積もる */
function trainVehicles(net: Network, veh: Map<string, VehicleT>, trips: TripRealtime[], nowSec: number): VehiclePosition[] {
  const lk = tripLookup(net);
  const delayOf = new Map(trips.map((t) => [t.tripId, t] as const));
  const todayMid = Math.floor((nowSec + JST) / 86400) * 86400 - JST;
  const out: VehiclePosition[] = [];
  for (const [rawId, v] of veh) {
    if (v.currentStopSequence == null || v.currentStopSequence <= 0) continue;
    const tripId = "T:" + rawId;
    const ref = lk.get(tripId);
    if (!ref) continue;
    const rt = delayOf.get(tripId);
    if (rt?.canceled) continue;
    const pat = net.patterns[ref.pi];
    const times = pat.trips[ref.ti].times;
    const n = pat.stops.length;
    const k = v.currentStopSequence - 1;
    if (k >= n) continue;
    const stopped = v.currentStatus === STOPPED_AT || k === 0;
    let f = 1;
    if (!stopped) {
      const mid = v.trip?.startDate ? midnightOf(v.trip.startDate) : todayMid;
      const d = rt ? rt.delay : 0;
      const dep = times[2 * (k - 1) + 1] + (rt && k - 1 >= rt.fromPos ? d : 0);
      const arr = times[2 * k] + (rt && k >= rt.fromPos ? d : 0);
      f = arr > dep ? Math.min(1, Math.max(0, (nowSec - mid - dep) / (arr - dep))) : 0.5;
    }
    const b = net.stops[pat.stops[k]];
    const a = stopped ? b : net.stops[pat.stops[k - 1]];
    out.push({
      tripId,
      pos: k,
      stopped,
      f,
      lat: a.lat + (b.lat - a.lat) * f,
      lon: a.lon + (b.lon - a.lon) * f,
      source: "train",
      timestamp: num(v.timestamp) ?? nowSec,
    });
  }
  return out;
}

// --- バス ---
function haversine(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function busTrips(net: Network, vehicles: FeedLike, nowSec: number): TripRealtime[] {
  return busRealtime(net, vehicles, nowSec).trips;
}

export function busRealtime(net: Network, vehicles: FeedLike, nowSec: number): RealtimeResult {
  const lk = tripLookup(net);
  const out: TripRealtime[] = [];
  const positions: VehiclePosition[] = [];
  const todayMid = Math.floor((nowSec + JST) / 86400) * 86400 - JST;
  const activeCache = new Map<string, Uint8Array>();
  for (const e of vehicles.entity ?? []) {
    const v = e.vehicle;
    const rawId = v?.trip?.tripId;
    const ts = num(v?.timestamp);
    if (!v || !rawId || ts == null || nowSec - ts > 600) continue;
    const tripId = "B:" + rawId;
    const ref = lk.get(tripId);
    if (!ref) continue;
    const pat = net.patterns[ref.pi];
    const times = pat.trips[ref.ti].times;
    const n = pat.stops.length;
    const seqPos = v.currentStopSequence != null ? v.currentStopSequence - 1 : -1;
    // stopId 一致を優先（同じ停留所が複数あれば seq に近いもの）
    let k = -1;
    if (v.stopId) {
      const want = "B:" + v.stopId;
      for (let i = 0; i < n; i++) {
        if (net.stops[pat.stops[i]].id !== want) continue;
        if (k < 0 || Math.abs(i - seqPos) < Math.abs(k - seqPos)) k = i;
      }
    }
    if (k < 0) k = seqPos;
    if (k < 0 || k >= n) continue;
    // 停留所 k の手前のどこまで進んだか（0〜1）。停車中・始発は 1 扱い
    let f = 1;
    const stoppedOrFirst = v.currentStatus === STOPPED_AT || k === 0;
    if (!stoppedOrFirst) {
      const a = net.stops[pat.stops[k - 1]], b = net.stops[pat.stops[k]];
      const lat = v.position?.latitude, lon = v.position?.longitude;
      const seg = haversine(a.lat, a.lon, b.lat, b.lon);
      if (lat != null && lon != null && seg > 0) {
        f = Math.min(1, Math.max(0, haversine(a.lat, a.lon, lat, lon) / seg));
      }
    }
    // その便の時刻表で、今の位置にいるはずの時刻（サービス日の 0 時からの秒）
    const expectedOf = (t: number[]) => {
      if (stoppedOrFirst) return t[2 * k];
      const dep = t[2 * (k - 1) + 1];
      return dep + f * (t[2 * k] - dep);
    };
    const expected = expectedOf(times);
    // サービス日：今日と昨日のうち時刻が合う方
    const mid = Math.abs(expected + todayMid - ts) <= Math.abs(expected + todayMid - 86400 - ts)
      ? todayMid
      : todayMid - 86400;
    const delay = clampDelay(ts - (expected + mid));
    if (delay > BUS_MAX_DELAY) continue;
    const date = dateOf(mid);
    if (delay > BUS_SUSPICIOUS_DELAY) {
      // 同じ系統（パターン）でその日に運行する別の便の時刻表で今の位置を説明できるなら、
      // 便 ID の割り当て間違いの可能性があるので反映しない（運行間隔より長い遅延は位置だけでは区別できない）
      let act = activeCache.get(date);
      if (!act) activeCache.set(date, (act = activeServices(net, date)));
      const sec = ts - mid;
      const ambiguous = pat.trips.some(
        (t, ti) => ti !== ref.ti && act[t.service] && Math.abs(sec - expectedOf(t.times)) <= BUS_OTHER_TRIP_MATCH,
      );
      if (ambiguous) continue;
    }
    // 位置は遅延の大小に関係なく出す（便の取り違えが疑われるものは上で除いている）
    const stop = net.stops[pat.stops[k]];
    positions.push({
      tripId,
      pos: k,
      stopped: stoppedOrFirst,
      f,
      lat: v.position?.latitude ?? stop.lat,
      lon: v.position?.longitude ?? stop.lon,
      source: "bus",
      timestamp: ts,
    });
    if (delay < MIN_DELAY) continue;
    out.push({ tripId, date, delay, fromPos: k, source: "bus" });
  }
  return { trips: out, vehicles: positions };
}

// --- 運行情報 ---
const EFFECTS = [
  "UNKNOWN_EFFECT", "NO_SERVICE", "REDUCED_SERVICE", "SIGNIFICANT_DELAYS", "DETOUR", "ADDITIONAL_SERVICE",
  "MODIFIED_SERVICE", "OTHER_EFFECT", "UNKNOWN_EFFECT", "STOP_MOVED", "NO_EFFECT", "ACCESSIBILITY_ISSUE",
];
function pickText(t?: TextT | null): string {
  const tr = t?.translation ?? [];
  return (tr.find((x) => x.language === "ja") ?? tr[0])?.text ?? "";
}

export function parseAlerts(net: Network, alertFeed: FeedLike, nowSec: number): RealtimeAlert[] {
  const lk = tripLookup(net);
  const routeIdx = new Map<string, string>();
  net.routes.forEach((r) => routeIdx.set(r.id, r.name));
  const out: RealtimeAlert[] = [];
  for (const e of alertFeed.entity ?? []) {
    const a = e.alert;
    if (!a) continue;
    const periods = a.activePeriod ?? [];
    if (periods.length > 0) {
      const ok = periods.some((p) => (num(p.start) ?? 0) <= nowSec && nowSec <= (num(p.end) ?? Infinity));
      if (!ok) continue;
    }
    const routes = new Set<string>();
    for (const ie of a.informedEntity ?? []) {
      if (ie.routeId) {
        const nm = routeIdx.get("T:" + ie.routeId) ?? routeIdx.get("B:" + ie.routeId);
        if (nm) routes.add(nm);
      }
      const tid = ie.trip?.tripId;
      if (tid) {
        const ref = lk.get("T:" + tid) ?? lk.get("B:" + tid);
        if (ref) routes.add(net.routes[net.patterns[ref.pi].route].name);
      }
    }
    const eff = a.effect;
    out.push({
      header: pickText(a.headerText),
      description: pickText(a.descriptionText),
      routes: [...routes],
      effect: typeof eff === "number" ? EFFECTS[eff] : (eff ?? undefined),
    });
  }
  return out;
}
