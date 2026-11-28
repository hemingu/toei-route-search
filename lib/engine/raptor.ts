// ラウンドベースの RAPTOR
import type { NetTrip, Network } from "../types";
import { prevDate } from "./calendar";
import { getActive, type EngineIndex } from "./index";

export const INF = 0x3fffffff;
const DAY = 86400;

export interface RaptorQuery {
  sources: { stop: number; time: number }[];
  targets: { stop: number; cost: number }[];
  /** 許可する交通機関のビットマスク（ALL_MODES のインデックス） */
  modeMask: number;
  /** 徒歩乗換の道のり上限（m）。0 なら駅構内乗換のみ */
  maxWalk: number;
  walkSpeed: number;
  maxRounds: number;
  /** "YYYYMMDD" */
  date: string;
}

export type Step =
  | { kind: "transit"; pattern: number; trip: number; board: number; alight: number; off: number }
  | { kind: "walk" | "station"; from: number; to: number; dist: number; dur: number };

export interface RaptorArrival {
  round: number; // 乗車回数
  stop: number; // 最後に降りた（徒歩で着いた）停留所
  arrival: number; // 目的地到着（egress 込み）
  egress: number;
}

export interface RaptorResult {
  /** 乗車回数が増えるごとに到着が改善するものだけ（round 昇順、arrival 降順） */
  arrivals: RaptorArrival[];
  path(round: number, stop: number): { source: number; steps: Step[] };
}

const T_NONE = 0;
const T_SRC = 1;
const T_TRANSIT = 2;
const T_WALK = 3;
const T_STATION = 4;

function findTrip(trips: NetTrip[], act: Uint8Array, pos: number, th: number): number {
  const di = 2 * pos + 1;
  let lo = 0;
  let hi = trips.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trips[mid].times[di] < th) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < trips.length; i++) if (act[trips[i].service]) return i;
  return -1;
}

export function raptor(net: Network, idx: EngineIndex, q: RaptorQuery): RaptorResult {
  const N = idx.nStops;
  const R = q.maxRounds;
  const acts = [getActive(net, idx, q.date), getActive(net, idx, prevDate(q.date))];
  const size = (R + 1) * N;
  const tau = new Int32Array(size).fill(INF);
  const pType = new Uint8Array(size);
  const pA = new Int32Array(size); // 乗車: pattern / 徒歩: from
  const pB = new Int32Array(size); // 乗車: trip / 徒歩: 距離(m)
  const pC = new Int32Array(size); // 乗車: 乗車位置 / 徒歩: 所要秒
  const pD = new Int32Array(size); // 乗車: 降車位置 * 2 + 前日フラグ
  // そのラベルに着くまでの乗換徒歩（徒歩乗換・駅構内乗換）の合計距離（m）。同じ便に乗れる停留所が複数あるときの選択に使う
  const wsum = new Int32Array(size);
  const best = new Int32Array(N).fill(INF);
  const stamp = new Int32Array(N).fill(-1);

  const targetCost = new Int32Array(N).fill(-1);
  let minCost = INF;
  for (const t of q.targets) {
    if (targetCost[t.stop] < 0 || t.cost < targetCost[t.stop]) targetCost[t.stop] = t.cost;
    if (t.cost < minCost) minCost = t.cost;
  }
  if (minCost === INF) minCost = 0;
  let targetBest = INF;

  const walkDur = (d: number) => Math.ceil((d / q.walkSpeed) * 60);

  // ラウンド 0：出発地点（＋駅構内乗換のみ）
  let marked: number[] = [];
  for (const s of q.sources) {
    if (s.time < tau[s.stop]) {
      tau[s.stop] = s.time;
      best[s.stop] = s.time;
      pType[s.stop] = T_SRC;
      if (stamp[s.stop] !== 0) {
        stamp[s.stop] = 0;
        marked.push(s.stop);
      }
    }
  }
  for (const s of q.sources) {
    if (pType[s.stop] !== T_SRC || tau[s.stop] !== s.time) continue;
    for (let e = idx.sOff[s.stop]; e < idx.sOff[s.stop + 1]; e++) {
      const to = idx.sTo[e];
      const t = s.time + idx.sTime[e];
      if (t < best[to]) {
        best[to] = t;
        tau[to] = t;
        pType[to] = T_STATION;
        pA[to] = s.stop;
        pB[to] = Math.round(idx.sDist[e]);
        pC[to] = idx.sTime[e];
        wsum[to] = pB[to];
        if (stamp[to] !== 0) {
          stamp[to] = 0;
          marked.push(to);
        }
      }
    }
  }

  const arrivals: RaptorArrival[] = [];
  const pathCache = new Map<number, { source: number; steps: Step[] }>();
  const buildPath = (round: number, stop: number): { source: number; steps: Step[] } => {
    const steps: Step[] = [];
    let k = round;
    let s = stop;
    for (let guard = 0; guard < 1000; guard++) {
      const i = k * N + s;
      const t = pType[i];
      if (t === T_SRC || t === T_NONE) break;
      if (t === T_TRANSIT) {
        const pat = pA[i];
        steps.push({ kind: "transit", pattern: pat, trip: pB[i], board: pC[i], alight: pD[i] >> 1, off: pD[i] & 1 });
        s = net.patterns[pat].stops[pC[i]];
        k--;
      } else {
        steps.push({ kind: t === T_WALK ? "walk" : "station", from: pA[i], to: s, dist: pB[i], dur: pC[i] });
        s = pA[i];
      }
    }
    steps.reverse();
    return { source: s, steps };
  };
  const qpos = new Int32Array(net.patterns.length).fill(INF);

  for (let k = 1; k <= R; k++) {
    if (marked.length === 0) break;
    const base = k * N;
    const prevBase = (k - 1) * N;

    // 乗るパターンを集める
    const queue: number[] = [];
    for (const s of marked) {
      for (let e = idx.spOff[s]; e < idx.spOff[s + 1]; e++) {
        const p = idx.spPat[e];
        if (!((q.modeMask >> idx.patternMode[p]) & 1)) continue;
        const pos = idx.spPos[e];
        if (qpos[p] === INF) queue.push(p);
        if (pos < qpos[p]) qpos[p] = pos;
      }
    }

    const next: number[] = [];
    const transitList: number[] = [];
    for (const p of queue) {
      const startPos = qpos[p];
      qpos[p] = INF;
      const pat = net.patterns[p];
      const stops = pat.stops;
      const trips = pat.trips;
      const n = stops.length;
      for (let o = 0; o < 2; o++) {
        const act = acts[o];
        const shift = -DAY * o;
        let ti = -1;
        let bpos = -1;
        let bwalk = 0;
        for (let pos = startPos; pos < n; pos++) {
          const s = stops[pos];
          if (ti >= 0) {
            const arr = trips[ti].times[2 * pos] + shift;
            if (arr < best[s] && arr + minCost < targetBest) {
              best[s] = arr;
              tau[base + s] = arr;
              pType[base + s] = T_TRANSIT;
              pA[base + s] = p;
              pB[base + s] = ti;
              pC[base + s] = bpos;
              pD[base + s] = pos * 2 + o;
              wsum[base + s] = bwalk;
              if (stamp[s] !== k) {
                stamp[s] = k;
                next.push(s);
              }
              transitList.push(s);
            }
          }
          const prev = tau[prevBase + s];
          if (prev < INF) {
            const th = prev - shift;
            if (ti < 0 || th <= trips[ti].times[2 * pos + 1]) {
              const cand = findTrip(trips, act, pos, th);
              // より早い便に乗れるなら乗り換える。同じ便でも、ここで乗る方が乗換の徒歩が短ければ乗車停留所を変える
              // （例：降りた停留所から、同じ系統の手前の停留所より先の停留所の方が近いとき）
              const w = wsum[prevBase + s];
              if (cand >= 0 && (ti < 0 || cand < ti || (cand === ti && w < bwalk))) {
                ti = cand;
                bpos = pos;
                bwalk = w;
              }
            }
          }
        }
      }
    }

    // このラウンドの目的地到着。目的地への徒歩は「乗り物を降りた停留所」からだけ認める
    // （徒歩乗換や駅構内乗換のあとに目的地への徒歩を続けると、最寄り停留所までの徒歩上限を超えてしまうため）
    let rb: RaptorArrival | null = null;
    for (const t of q.targets) {
      if (pType[base + t.stop] !== T_TRANSIT) continue;
      const a = tau[base + t.stop];
      if (a >= INF) continue;
      const total = a + t.cost;
      if (!rb || total < rb.arrival || (total === rb.arrival && t.cost < rb.egress)) {
        rb = { round: k, stop: t.stop, arrival: total, egress: t.cost };
      }
    }
    if (rb && rb.arrival < targetBest) {
      targetBest = rb.arrival;
      arrivals.push(rb);
      // この後の乗換処理で同じ停留所のラベルが上書きされても復元できるよう、経路を今のうちに確定しておく
      pathCache.set(k * N + rb.stop, buildPath(k, rb.stop));
    }

    // 乗換（徒歩・駅構内）。直前が乗車で着いた停留所からのみ
    for (const p of transitList) {
      if (pType[base + p] !== T_TRANSIT) continue;
      const tp = tau[base + p];
      for (let e = idx.sOff[p]; e < idx.sOff[p + 1]; e++) {
        const to = idx.sTo[e];
        const t = tp + idx.sTime[e];
        if (t < best[to] && t + minCost < targetBest) {
          best[to] = t;
          tau[base + to] = t;
          pType[base + to] = T_STATION;
          pA[base + to] = p;
          pB[base + to] = Math.round(idx.sDist[e]);
          pC[base + to] = idx.sTime[e];
          wsum[base + to] = wsum[base + p] + pB[base + to];
          if (stamp[to] !== k) {
            stamp[to] = k;
            next.push(to);
          }
        }
      }
      if (q.maxWalk > 0) {
        for (let e = idx.wOff[p]; e < idx.wOff[p + 1]; e++) {
          const d = idx.wDist[e];
          if (d > q.maxWalk) break;
          const to = idx.wTo[e];
          const dur = walkDur(d);
          const t = tp + dur;
          if (t < best[to] && t + minCost < targetBest) {
            best[to] = t;
            tau[base + to] = t;
            pType[base + to] = T_WALK;
            pA[base + to] = p;
            pB[base + to] = Math.round(d);
            pC[base + to] = dur;
            wsum[base + to] = wsum[base + p] + pB[base + to];
            if (stamp[to] !== k) {
              stamp[to] = k;
              next.push(to);
            }
          }
        }
      }
    }

    marked = next;
  }

  return {
    arrivals,
    path(round: number, stop: number) {
      return pathCache.get(round * N + stop) ?? buildPath(round, stop);
    },
  };
}
