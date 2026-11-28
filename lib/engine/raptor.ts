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
  // ラベルは停留所・ラウンドごとに 2 種類持つ。
  // - 乗車ラベル（tau / pType = T_SRC・T_TRANSIT）：出発地点、または乗り物を降りて着いた
  // - 徒歩ラベル（tauW / wType = T_WALK・T_STATION）：徒歩乗換・駅構内乗換で着いた
  // 徒歩乗換と目的地への徒歩は「乗り物を降りて着いた」ラベルからしかできない。出発地点のラベルや徒歩ラベルが
  // 早く着いていても、あとから乗り物で着いたラベルを捨てないよう、乗り物で着いたラベルの最早（bestT）は別に持つ。
  // （1 つにまとめていた頃は、出発地から歩いて行ける停留所に乗り物で着いたラベルが捨てられ、そこからの徒歩乗換ができず、
  //   出発を早めるとかえって良い経路を見落とすことがあった）
  const tau = new Int32Array(size).fill(INF);
  const pType = new Uint8Array(size);
  const pA = new Int32Array(size); // pattern
  const pB = new Int32Array(size); // trip
  const pC = new Int32Array(size); // 乗車位置
  const pD = new Int32Array(size); // 降車位置 * 2 + 前日フラグ
  const pE = new Uint8Array(size); // 乗車した停留所の前ラウンドのラベルの種類（0: 乗車ラベル / 1: 徒歩ラベル）
  const tauW = new Int32Array(size).fill(INF);
  const wType = new Uint8Array(size);
  const wA = new Int32Array(size); // 徒歩の出発停留所（その停留所の同じラウンドの乗車ラベルから歩く）
  const wB = new Int32Array(size); // 距離(m)
  const wC = new Int32Array(size); // 所要秒
  // そのラベルに着くまでの乗換徒歩（徒歩乗換・駅構内乗換）の合計距離（m）。同じ便に乗れる停留所が複数あるときの選択に使う
  const wsum = new Int32Array(size);
  const wsumW = new Int32Array(size);
  const bestT = new Int32Array(N).fill(INF); // 乗り物で着いたラベル（T_TRANSIT）の最早
  const best = new Int32Array(N).fill(INF); // 2 種類のラベルを合わせた最早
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
        tauW[to] = t;
        wType[to] = T_STATION;
        wA[to] = s.stop;
        wB[to] = Math.round(idx.sDist[e]);
        wC[to] = idx.sTime[e];
        wsumW[to] = wB[to];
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
    let walkLabel = false;
    for (let guard = 0; guard < 1000; guard++) {
      const i = k * N + s;
      if (walkLabel) {
        const t = wType[i];
        if (t === T_NONE) break;
        steps.push({ kind: t === T_WALK ? "walk" : "station", from: wA[i], to: s, dist: wB[i], dur: wC[i] });
        s = wA[i];
        walkLabel = false;
        continue;
      }
      if (pType[i] !== T_TRANSIT) break;
      const pat = pA[i];
      steps.push({ kind: "transit", pattern: pat, trip: pB[i], board: pC[i], alight: pD[i] >> 1, off: pD[i] & 1 });
      s = net.patterns[pat].stops[pC[i]];
      walkLabel = pE[i] === 1;
      k--;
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
        let bkind = 0;
        for (let pos = startPos; pos < n; pos++) {
          const s = stops[pos];
          // 乗った停留所と同じ駅・停留所グループで降りる乗車は認めない（のりばの間を移動するだけの乗車など）
          if (ti >= 0 && idx.stopGroup[s] !== idx.stopGroup[stops[bpos]]) {
            const arr = trips[ti].times[2 * pos] + shift;
            if (arr < bestT[s] && arr + minCost < targetBest) {
              bestT[s] = arr;
              if (arr < best[s]) best[s] = arr;
              tau[base + s] = arr;
              pType[base + s] = T_TRANSIT;
              pA[base + s] = p;
              pB[base + s] = ti;
              pC[base + s] = bpos;
              pD[base + s] = pos * 2 + o;
              pE[base + s] = bkind;
              wsum[base + s] = bwalk;
              if (stamp[s] !== k) {
                stamp[s] = k;
                next.push(s);
              }
              transitList.push(s);
            }
          }
          // 前ラウンドの 2 種類のラベルのうち早い方（同時なら乗換の徒歩が短い方）から乗る
          const pt = tau[prevBase + s];
          const pw = tauW[prevBase + s];
          const useW = pw < pt || (pw === pt && pw < INF && wsumW[prevBase + s] < wsum[prevBase + s]);
          const prev = useW ? pw : pt;
          if (prev < INF) {
            const th = prev - shift;
            if (ti < 0 || th <= trips[ti].times[2 * pos + 1]) {
              const cand = findTrip(trips, act, pos, th);
              // より早い便に乗れるなら乗り換える。同じ便でも、ここで乗る方が乗換の徒歩が短ければ乗車停留所を変える
              // （例：降りた停留所から、同じ系統の手前の停留所より先の停留所の方が近いとき）
              const w = useW ? wsumW[prevBase + s] : wsum[prevBase + s];
              if (cand >= 0 && (ti < 0 || cand < ti || (cand === ti && w < bwalk))) {
                ti = cand;
                bpos = pos;
                bwalk = w;
                bkind = useW ? 1 : 0;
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
      const tp = tau[base + p];
      for (let e = idx.sOff[p]; e < idx.sOff[p + 1]; e++) {
        const to = idx.sTo[e];
        const t = tp + idx.sTime[e];
        if (t < best[to] && t + minCost < targetBest) {
          best[to] = t;
          tauW[base + to] = t;
          wType[base + to] = T_STATION;
          wA[base + to] = p;
          wB[base + to] = Math.round(idx.sDist[e]);
          wC[base + to] = idx.sTime[e];
          wsumW[base + to] = wsum[base + p] + wB[base + to];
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
            tauW[base + to] = t;
            wType[base + to] = T_WALK;
            wA[base + to] = p;
            wB[base + to] = Math.round(d);
            wC[base + to] = dur;
            wsumW[base + to] = wsum[base + p] + wB[base + to];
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
