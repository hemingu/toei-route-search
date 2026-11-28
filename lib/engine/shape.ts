// 路線の形（GTFS shapes）を停留所に対応づけて切り出す
import type { NetPattern, Network } from "../types";

/**
 * パターンの各停留所を shape 上の点に対応づける（停留所の順番は逆転させない）。
 * 循環系統のように同じ場所を 2 回通る場合でも、順番を守って全体の距離の和が最小になるよう割り当てる（DP）。
 * shape・停留所が同じパターンは結果を使い回す。
 */
const shapeIndexCache = new WeakMap<NetPattern, Int32Array>();
export function alignShape(net: Network, pat: NetPattern, shape: [number, number][]): Int32Array {
  const cached = shapeIndexCache.get(pat);
  if (cached) return cached;
  const n = pat.stops.length;
  const m = shape.length;
  const cos = Math.cos((shape[0][1] * Math.PI) / 180);
  // cost[j]：直前の停留所までを j 以前の点に割り当てたときの最小コスト（累積最小）
  let prevBest = new Float64Array(m); // k-1 行目の「j 以前での最小」
  const choice = new Int32Array(n * m); // k 行目で j までの最小を与えた点
  for (let k = 0; k < n; k++) {
    const st = net.stops[pat.stops[k]];
    const cur = new Float64Array(m);
    let runMin = Infinity;
    let runArg = 0;
    for (let j = 0; j < m; j++) {
      const dx = (shape[j][0] - st.lon) * cos;
      const dy = shape[j][1] - st.lat;
      const c = Math.sqrt(dx * dx + dy * dy) + (k === 0 ? 0 : prevBest[j]);
      if (c < runMin) {
        runMin = c;
        runArg = j;
      }
      cur[j] = runMin;
      choice[k * m + j] = runArg;
    }
    prevBest = cur;
  }
  // 復元：最後の停留所から、各行の「j 以前で最小を与えた点」をたどる
  const idx = new Int32Array(n);
  let j = m - 1;
  for (let k = n - 1; k >= 0; k--) {
    idx[k] = choice[k * m + j];
    j = idx[k];
  }
  shapeIndexCache.set(pat, idx);
  return idx;
}

/** パターンの shape を、乗車位置 board〜降車位置 alight の区間だけ切り出す */
export function sliceShape(
  net: Network,
  pat: NetPattern,
  shape: [number, number][],
  board: number,
  alight: number,
  a: [number, number],
  b: [number, number],
): [number, number][] | null {
  if (shape.length < 2) return null;
  const idx = alignShape(net, pat, shape);
  const i0 = idx[board];
  const i1 = idx[alight];
  if (i1 <= i0) return null;
  return [a, ...shape.slice(i0 + 1, i1), b];
}
