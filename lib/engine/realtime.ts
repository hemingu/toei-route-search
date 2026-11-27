// リアルタイム遅延を探索ネットワークに反映する。
// 既存パターンの便の並び（追い越しなし）を崩さないよう、遅延・運休の便は
//   1. 元の便：その運行日だけ運休にした合成サービスに付け替える
//   2. 遅延便：遅延込みの時刻を持つ 1 便だけの臨時パターンを末尾に追加する（その運行日だけ運行）
// という形にする。元の Network / EngineIndex は変更しない。
import { ALL_MODES, type NetPattern, type NetService, type Network, type TripRealtime } from "../types";
import type { EngineIndex } from "./index";

/** tripId → (パターン, 便) の索引（Network ごとにメモ化） */
const tripLookupCache = new WeakMap<Network, Map<string, [number, number]>>();
function tripLookup(net: Network): Map<string, [number, number]> {
  let m = tripLookupCache.get(net);
  if (!m) {
    m = new Map();
    net.patterns.forEach((p, pi) => p.trips.forEach((t, ti) => m!.set(t.id, [pi, ti])));
    tripLookupCache.set(net, m);
  }
  return m;
}

export interface RealtimeNetwork {
  net: Network;
  idx: EngineIndex;
  /** 実際に反映した便の数（遅延 + 運休） */
  applied: number;
}

export function applyRealtime(net: Network, idx: EngineIndex, trips: TripRealtime[]): RealtimeNetwork {
  const lookup = tripLookup(net);
  const services: NetService[] = net.services.slice();
  const patterns: NetPattern[] = net.patterns.slice();
  const cloned = new Set<number>();
  const minusCache = new Map<string, number>(); // "service|date" → 合成サービス
  const onlyCache = new Map<string, number>(); // date → その日だけのサービス
  let applied = 0;

  const minusDate = (svc: number, date: string) => {
    const key = svc + "|" + date;
    let i = minusCache.get(key);
    if (i === undefined) {
      const s = net.services[svc];
      i = services.push({ ...s, id: s.id + "~" + date, removed: [...s.removed, date], added: s.added.filter((d) => d !== date) }) - 1;
      minusCache.set(key, i);
    }
    return i;
  };
  const onlyDate = (date: string) => {
    let i = onlyCache.get(date);
    if (i === undefined) {
      i = services.push({ id: "rt:" + date, days: [0, 0, 0, 0, 0, 0, 0], start: date, end: date, added: [date], removed: [] }) - 1;
      onlyCache.set(date, i);
    }
    return i;
  };

  for (const rt of trips) {
    const hit = lookup.get(rt.tripId);
    if (!hit) continue;
    if (!rt.canceled && !(rt.delay > 0)) continue;
    const [pi, ti] = hit;
    if (!cloned.has(pi)) {
      patterns[pi] = { ...patterns[pi], trips: patterns[pi].trips.slice() };
      cloned.add(pi);
    }
    const pat = patterns[pi];
    const orig = pat.trips[ti];
    // 元の便はその運行日だけ運休
    pat.trips[ti] = { ...orig, service: minusDate(orig.service, rt.date) };
    applied++;
    if (rt.canceled) continue;
    // 遅延込みの臨時便
    const from = Math.max(0, rt.fromPos);
    const times = orig.times.slice();
    for (let i = 2 * from; i < times.length; i++) times[i] += rt.delay;
    // 停車中の駅（fromPos）では到着は実績どおり、発車以降に遅延がかかる扱いでも矛盾しないよう単調性を保証
    for (let i = 1; i < times.length; i++) if (times[i] < times[i - 1]) times[i] = times[i - 1];
    patterns.push({
      route: pat.route,
      headsign: pat.headsign,
      stops: pat.stops,
      shape: pat.shape,
      trips: [{ id: orig.id, service: onlyDate(rt.date), times, rt: { delay: rt.delay, fromPos: from, source: rt.source } }],
    });
  }

  if (applied === 0) return { net, idx, applied };

  const net2: Network = { ...net, services, patterns };
  return { net: net2, idx: rebuildPatternIndex(net2, idx), applied };
}

/** パターンに関わる索引だけ作り直す（徒歩・駅構内エッジは共有） */
function rebuildPatternIndex(net: Network, base: EngineIndex): EngineIndex {
  const n = base.nStops;
  const spOff = new Int32Array(n + 1);
  for (const p of net.patterns) for (const s of p.stops) spOff[s + 1]++;
  for (let i = 0; i < n; i++) spOff[i + 1] += spOff[i];
  const spPat = new Int32Array(spOff[n]);
  const spPos = new Int32Array(spOff[n]);
  const fill = spOff.slice(0, n);
  net.patterns.forEach((p, pi) => {
    p.stops.forEach((s, pos) => {
      const k = fill[s]++;
      spPat[k] = pi;
      spPos[k] = pos;
    });
  });
  const patternMode = new Uint8Array(net.patterns.length);
  net.patterns.forEach((p, i) => (patternMode[i] = ALL_MODES.indexOf(net.routes[p.route].mode)));
  return { ...base, spOff, spPat, spPos, patternMode, activeCache: new Map() };
}
