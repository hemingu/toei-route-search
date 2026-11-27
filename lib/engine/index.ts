// 探索用インデックス（コールドスタート時に 1 回だけ構築する）
import { ALL_MODES, MAX_WALK_DISTANCE, WALK_DETOUR_FACTOR, type Network } from "../types";
import { activeServices } from "./calendar";
import { haversine } from "./geo";

export interface EngineIndex {
  nStops: number;
  stopLat: Float64Array;
  stopLon: Float64Array;
  /** 鉄道系の停留所なら 1 */
  stopRail: Uint8Array;
  /** 停留所 → (パターン, 位置)（CSR） */
  spOff: Int32Array;
  spPat: Int32Array;
  spPos: Int32Array;
  /** 徒歩乗換エッジ（CSR、距離の昇順。道のり見積もり m） */
  wOff: Int32Array;
  wTo: Int32Array;
  wDist: Float32Array;
  /** 駅構内乗換エッジ（CSR）。sTime は乗換秒数 */
  sOff: Int32Array;
  sTo: Int32Array;
  sDist: Float32Array;
  sTime: Int32Array;
  /** パターンごとの ALL_MODES インデックス */
  patternMode: Uint8Array;
  stationStops: Map<string, number[]>;
  stationIndex: Map<string, number>;
  activeCache: Map<string, Uint8Array>;
}

/** 駅構内乗換の標準歩行速度（m/分） */
const STATION_SPEED = 80;

export function buildIndex(net: Network): EngineIndex {
  const n = net.stops.length;
  const stopLat = new Float64Array(n);
  const stopLon = new Float64Array(n);
  const stopRail = new Uint8Array(n);
  let sumLat = 0;
  for (let i = 0; i < n; i++) {
    const s = net.stops[i];
    stopLat[i] = s.lat;
    stopLon[i] = s.lon;
    stopRail[i] = s.mode === "bus" ? 0 : 1;
    sumLat += s.lat;
  }

  // 停留所 → パターン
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

  // 駅グループ
  const stationStops = new Map<string, number[]>();
  net.stops.forEach((s, i) => {
    const l = stationStops.get(s.stationKey);
    if (l) l.push(i);
    else stationStops.set(s.stationKey, [i]);
  });
  const stationIndex = new Map<string, number>();
  net.stations.forEach((s, i) => stationIndex.set(s.key, i));

  // 駅構内乗換エッジ
  const sOffA = new Int32Array(n + 1);
  const sToL: number[] = [];
  const sDistL: number[] = [];
  const sTimeL: number[] = [];
  for (let i = 0; i < n; i++) {
    const grp = stationStops.get(net.stops[i].stationKey)!;
    for (const j of grp) {
      if (j === i) continue;
      const d = haversine(stopLat[i], stopLon[i], stopLat[j], stopLon[j]) * WALK_DETOUR_FACTOR;
      const walkSec = (d / STATION_SPEED) * 60;
      const t = stopRail[i] && stopRail[j] ? Math.max(120, Math.ceil(walkSec + 60)) : Math.max(60, Math.ceil(walkSec));
      sToL.push(j);
      sDistL.push(d);
      sTimeL.push(t);
    }
    sOffA[i + 1] = sToL.length;
  }

  // 徒歩乗換エッジ（空間グリッド）
  const maxStraight = MAX_WALK_DISTANCE / WALK_DETOUR_FACTOR;
  const meanLat = n ? sumLat / n : 35.7;
  const cosLat = Math.cos((meanLat * Math.PI) / 180);
  const CELL_LAT = 0.0175; // 約 1.95km（maxStraight より大きい）
  const CELL_LON = CELL_LAT / cosLat;
  const cx = new Int32Array(n);
  const cy = new Int32Array(n);
  const grid = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    cx[i] = Math.floor(stopLon[i] / CELL_LON);
    cy[i] = Math.floor(stopLat[i] / CELL_LAT);
    const key = cx[i] * 100000 + cy[i];
    const l = grid.get(key);
    if (l) l.push(i);
    else grid.set(key, [i]);
  }
  const M_PER_DEG = 111195;
  const lim2 = maxStraight * maxStraight * 1.02;
  const wOff = new Int32Array(n + 1);
  const wToL: number[] = [];
  const wDistL: number[] = [];
  const tmpTo: number[] = [];
  const tmpD: number[] = [];
  for (let i = 0; i < n; i++) {
    tmpTo.length = 0;
    tmpD.length = 0;
    const keyI = net.stops[i].stationKey;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cell = grid.get((cx[i] + dx) * 100000 + (cy[i] + dy));
        if (!cell) continue;
        for (const j of cell) {
          if (j === i || net.stops[j].stationKey === keyI) continue;
          const ey = (stopLat[j] - stopLat[i]) * M_PER_DEG;
          const ex = (stopLon[j] - stopLon[i]) * M_PER_DEG * cosLat;
          if (ex * ex + ey * ey > lim2) continue;
          const d = haversine(stopLat[i], stopLon[i], stopLat[j], stopLon[j]) * WALK_DETOUR_FACTOR;
          if (d <= MAX_WALK_DISTANCE) {
            tmpTo.push(j);
            tmpD.push(d);
          }
        }
      }
    }
    const order = new Int32Array(tmpTo.length);
    for (let k = 0; k < order.length; k++) order[k] = k;
    order.sort((a, b) => tmpD[a] - tmpD[b]);
    for (let k = 0; k < order.length; k++) {
      wToL.push(tmpTo[order[k]]);
      wDistL.push(tmpD[order[k]]);
    }
    wOff[i + 1] = wToL.length;
  }

  return {
    nStops: n,
    stopLat,
    stopLon,
    stopRail,
    spOff,
    spPat,
    spPos,
    wOff,
    wTo: Int32Array.from(wToL),
    wDist: Float32Array.from(wDistL),
    sOff: sOffA,
    sTo: Int32Array.from(sToL),
    sDist: Float32Array.from(sDistL),
    sTime: Int32Array.from(sTimeL),
    patternMode,
    stationStops,
    stationIndex,
    activeCache: new Map(),
  };
}

/** 日付（YYYYMMDD）ごとの運行サービス（キャッシュ付き） */
export function getActive(net: Network, idx: EngineIndex, date: string): Uint8Array {
  let a = idx.activeCache.get(date);
  if (!a) {
    a = activeServices(net, date);
    idx.activeCache.set(date, a);
  }
  return a;
}
