// 探索用インデックス（コールドスタート時に 1 回だけ構築する）
import { ALL_MODES, MAX_WALK_DISTANCE, WALK_DETOUR_FACTOR, type Network } from "../types";
import { activeServices } from "./calendar";
import { haversine } from "./geo";
import type { WalkTable } from "../walk/types";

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
  /** 徒歩乗換エッジ（CSR、距離の昇順。m。OSM の道のり、なければ直線×係数の見積もり） */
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
  /** 停留所 → 駅グループの番号（同じ番号なら同じ駅・停留所グループ） */
  stopGroup: Int32Array;
  stationIndex: Map<string, number>;
  activeCache: Map<string, Uint8Array>;
  /** 徒歩乗換に OSM の道のりを使った停留所の数（0 なら全て見積もり） */
  walkFromTable: number;
}

/** 駅構内乗換の標準歩行速度（m/分） */
const STATION_SPEED = 80;

/**
 * @param walk 停留所間の道のり表（OSM）。渡すと、表に載っている停留所どうしの徒歩乗換は道のりを使い、
 *   表にない停留所が関わる組み合わせだけ直線距離×係数で見積もる。
 */
export function buildIndex(net: Network, walk?: WalkTable | null): EngineIndex {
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
  const stopGroup = new Int32Array(n);
  {
    let g = 0;
    for (const members of stationStops.values()) {
      for (const i of members) stopGroup[i] = g;
      g++;
    }
  }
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
  // 道のり表：net の停留所インデックス → 表の行。unsnapped は表にないものとして扱う
  const tableRow = new Int32Array(n).fill(-1);
  let tableStopIdx: Int32Array | null = null;
  if (walk) {
    const byId = new Map<string, number>();
    net.stops.forEach((s, i) => byId.set(s.id, i));
    const unsnapped = new Set(walk.unsnapped);
    tableStopIdx = new Int32Array(walk.stops.length).fill(-1);
    walk.stops.forEach((id, r) => {
      const i = byId.get(id);
      if (i === undefined) return;
      tableStopIdx![r] = i;
      if (!unsnapped.has(id)) tableRow[i] = r;
    });
  }
  let walkFromTable = 0;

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
    const rowI = tableRow[i];
    if (rowI >= 0 && walk && tableStopIdx) {
      // 表にある停留所どうしは OSM の道のり
      walkFromTable++;
      for (let e = walk.off[rowI]; e < walk.off[rowI + 1]; e++) {
        const j = tableStopIdx[walk.to[e]];
        if (j < 0 || j === i || tableRow[j] < 0 || net.stops[j].stationKey === keyI) continue;
        if (walk.dist[e] > MAX_WALK_DISTANCE) continue;
        tmpTo.push(j);
        tmpD.push(walk.dist[e]);
      }
    }
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cell = grid.get((cx[i] + dx) * 100000 + (cy[i] + dy));
        if (!cell) continue;
        for (const j of cell) {
          if (j === i || net.stops[j].stationKey === keyI) continue;
          // 両方が表にあるなら上で道のりを入れ済み（表にない＝道のりが上限超え）
          if (rowI >= 0 && tableRow[j] >= 0) continue;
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
    stopGroup,
    stationIndex,
    activeCache: new Map(),
    walkFromTable,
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
