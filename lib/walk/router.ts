// 小さくまとめた道路網（CompactGraph）で 2 地点間の道なりの徒歩経路を求める（地図に描く線用）
import type { CompactGraph } from "./compact";

const R = 6371008.8;
const RAD = Math.PI / 180;
/** 点を道に結びつけるときの最大距離（m） */
const SNAP_RADIUS = 200;
/** 格子の 1 マスの大きさ（m） */
const CELL = 150;

interface SnapPoint {
  edge: number;
  /** 辺の ea 側からの道のり（m） */
  along: number;
  /** 射影した点 [lon, lat] */
  point: [number, number];
  /** 元の点から射影点までの直線距離（m） */
  offset: number;
  /** ea 側から射影点までの形（ea の座標を含み、射影点は含まない） */
  headA: [number, number][];
  /** 射影点から eb 側までの形（射影点は含まず、eb の座標を含む） */
  tailB: [number, number][];
}

export interface WalkRoute {
  distance: number;
  geometry: [number, number][];
}

export class WalkRouter {
  private c: CompactGraph;
  private off: Int32Array; // ノードごとの接続辺（CSR）
  private inc: Int32Array; // 辺番号
  private mLat = R * RAD;
  private mLon: number;
  // 線分の格子索引：セルごとに (辺, 線分番号) の組
  private gx0: number;
  private gy0: number;
  private gw: number;
  private gh: number;
  private cellOff: Int32Array;
  private cellSeg: Int32Array; // [edge, seg, edge, seg, ...]
  // 探索の作業領域
  private dist: Float64Array;
  private prevEdge: Int32Array;
  private stamp: Int32Array;
  private run = 0;

  constructor(c: CompactGraph) {
    this.c = c;
    const N = c.nodeCount, M = c.edgeCount;
    const off = new Int32Array(N + 1);
    for (let i = 0; i < M; i++) {
      off[c.ea[i] + 1]++;
      if (c.eb[i] !== c.ea[i]) off[c.eb[i] + 1]++;
    }
    for (let i = 0; i < N; i++) off[i + 1] += off[i];
    const pos = off.slice(0, N);
    const inc = new Int32Array(off[N]);
    for (let i = 0; i < M; i++) {
      inc[pos[c.ea[i]]++] = i;
      if (c.eb[i] !== c.ea[i]) inc[pos[c.eb[i]]++] = i;
    }
    this.off = off;
    this.inc = inc;

    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity, sumLat = 0;
    for (let i = 0; i < N; i++) {
      const lo = c.lonE6[i], la = c.latE6[i];
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      sumLat += la;
    }
    const meanLat = N ? sumLat / N / 1e6 : 35.7;
    this.mLon = this.mLat * Math.cos(meanLat * RAD);
    this.gx0 = N ? minLon / 1e6 : 0;
    this.gy0 = N ? minLat / 1e6 : 0;
    this.gw = N ? Math.floor(((maxLon - minLon) / 1e6) * this.mLon / CELL) + 1 : 1;
    this.gh = N ? Math.floor(((maxLat - minLat) / 1e6) * this.mLat / CELL) + 1 : 1;

    // 線分をセルに登録（2 パス）
    const count = new Int32Array(this.gw * this.gh + 1);
    const forEachSegCell = (fn: (cell: number, e: number, s: number) => void) => {
      for (let e = 0; e < M; e++) {
        const n = this.pointCount(e);
        for (let s = 0; s < n - 1; s++) {
          const [ax, ay] = this.pointE6(e, s);
          const [bx, by] = this.pointE6(e, s + 1);
          const x0 = this.cx(Math.min(ax, bx) / 1e6), x1 = this.cx(Math.max(ax, bx) / 1e6);
          const y0 = this.cy(Math.min(ay, by) / 1e6), y1 = this.cy(Math.max(ay, by) / 1e6);
          for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) fn(y * this.gw + x, e, s);
        }
      }
    };
    forEachSegCell((cell) => count[cell + 1]++);
    for (let i = 0; i < this.gw * this.gh; i++) count[i + 1] += count[i];
    const cpos = count.slice(0, this.gw * this.gh);
    const cellSeg = new Int32Array(count[this.gw * this.gh] * 2);
    forEachSegCell((cell, e, s) => {
      const k = cpos[cell]++;
      cellSeg[2 * k] = e;
      cellSeg[2 * k + 1] = s;
    });
    this.cellOff = count;
    this.cellSeg = cellSeg;

    this.dist = new Float64Array(N);
    this.prevEdge = new Int32Array(N);
    this.stamp = new Int32Array(N);
  }

  private cx(lon: number) {
    return Math.min(this.gw - 1, Math.max(0, Math.floor((lon - this.gx0) * this.mLon / CELL)));
  }
  private cy(lat: number) {
    return Math.min(this.gh - 1, Math.max(0, Math.floor((lat - this.gy0) * this.mLat / CELL)));
  }

  /** 辺 e の点の数（両端のノードを含む） */
  private pointCount(e: number) {
    return this.c.goff[e + 1] - this.c.goff[e] + 2;
  }
  /** 辺 e の i 番目の点（ea 側から、度 × 1e6） */
  private pointE6(e: number, i: number): [number, number] {
    const c = this.c;
    const n = this.pointCount(e);
    if (i === 0) return [c.lonE6[c.ea[e]], c.latE6[c.ea[e]]];
    if (i === n - 1) return [c.lonE6[c.eb[e]], c.latE6[c.eb[e]]];
    const k = c.goff[e] + i - 1;
    return [c.gpt[2 * k], c.gpt[2 * k + 1]];
  }
  private point(e: number, i: number): [number, number] {
    const [x, y] = this.pointE6(e, i);
    return [x / 1e6, y / 1e6];
  }

  /** 最寄りの道の上の点 */
  snap(lat: number, lon: number): SnapPoint | null {
    const r = Math.ceil(SNAP_RADIUS / CELL);
    const cx = Math.floor((lon - this.gx0) * this.mLon / CELL);
    const cy = Math.floor((lat - this.gy0) * this.mLat / CELL);
    let best = Infinity, be = -1, bs = -1, bt = 0;
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || x >= this.gw) continue;
      for (let y = cy - r; y <= cy + r; y++) {
        if (y < 0 || y >= this.gh) continue;
        const cell = y * this.gw + x;
        for (let k = this.cellOff[cell]; k < this.cellOff[cell + 1]; k++) {
          const e = this.cellSeg[2 * k], s = this.cellSeg[2 * k + 1];
          const [ax, ay] = this.point(e, s);
          const [bx, by] = this.point(e, s + 1);
          const px = (lon - ax) * this.mLon, py = (lat - ay) * this.mLat;
          const dx = (bx - ax) * this.mLon, dy = (by - ay) * this.mLat;
          const l2 = dx * dx + dy * dy;
          const t = l2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0;
          const d = Math.hypot(px - t * dx, py - t * dy);
          if (d < best) {
            best = d;
            be = e;
            bs = s;
            bt = t;
          }
        }
      }
    }
    if (be < 0 || best > SNAP_RADIUS) return null;
    // 辺に沿った位置（形の長さの比で、辺の道のりに合わせる）
    const n = this.pointCount(be);
    const segLen: number[] = [];
    let geomLen = 0;
    for (let s = 0; s < n - 1; s++) {
      const [ax, ay] = this.point(be, s);
      const [bx, by] = this.point(be, s + 1);
      const l = Math.hypot((bx - ax) * this.mLon, (by - ay) * this.mLat);
      segLen.push(l);
      geomLen += l;
    }
    let before = 0;
    for (let s = 0; s < bs; s++) before += segLen[s];
    before += segLen[bs] * bt;
    const along = geomLen > 0 ? (before / geomLen) * this.c.len[be] : 0;
    const [ax, ay] = this.point(be, bs);
    const [bx, by] = this.point(be, bs + 1);
    const point: [number, number] = [ax + (bx - ax) * bt, ay + (by - ay) * bt];
    const headA: [number, number][] = [];
    for (let s = 0; s <= bs; s++) headA.push(this.point(be, s));
    const tailB: [number, number][] = [];
    for (let s = bs + 1; s < n; s++) tailB.push(this.point(be, s));
    return { edge: be, along, point, offset: best, headA, tailB };
  }

  /**
   * 1 地点から複数地点までの道のり（m）。それぞれの点から最寄りの道までの直線距離も含む。
   * 出発点を道に結びつけられなければ null。到着点を道に結びつけられなければ NaN、maxDistance 以内で届かなければ Infinity
   */
  distancesFrom(lat: number, lon: number, targets: { lat: number; lon: number }[], maxDistance: number): Float64Array | null {
    const out = new Float64Array(targets.length).fill(Infinity);
    const a = this.snap(lat, lon);
    if (!a) return null;
    const c = this.c;
    const snaps = targets.map((t) => this.snap(t.lat, t.lon));
    // 到着点の辺の両端ノード（Dijkstra の打ち切りに使う）
    const id = ++this.run;
    const { dist, stamp } = this;
    const heap = new MinHeap();
    const relax = (v: number, d: number) => {
      if (stamp[v] === id && dist[v] <= d) return;
      stamp[v] = id;
      dist[v] = d;
      heap.push(d, v);
    };
    const limit = maxDistance - a.offset;
    if (limit >= 0) {
      relax(c.ea[a.edge], a.along);
      relax(c.eb[a.edge], c.len[a.edge] - a.along);
      while (heap.size > 0) {
        const [du, u] = heap.pop();
        if (du > dist[u] + 1e-6) continue;
        if (du > limit) break;
        for (let k = this.off[u]; k < this.off[u + 1]; k++) {
          const e = this.inc[k];
          const v = c.ea[e] === u ? c.eb[e] : c.ea[e];
          const nd = du + c.len[e];
          if (nd <= limit) relax(v, nd);
        }
      }
    }
    const at = (v: number) => (stamp[v] === id ? dist[v] : Infinity);
    for (let i = 0; i < targets.length; i++) {
      const b = snaps[i];
      if (!b) {
        out[i] = NaN;
        continue;
      }
      let road = Math.min(at(c.ea[b.edge]) + b.along, at(c.eb[b.edge]) + c.len[b.edge] - b.along);
      if (b.edge === a.edge) road = Math.min(road, Math.abs(a.along - b.along));
      const d = a.offset + road + b.offset;
      if (d <= maxDistance) out[i] = d;
    }
    return out;
  }

  /** 辺 e を node から反対側へたどる形（node の座標は含まず、反対側のノードを含む） */
  private edgeFrom(e: number, node: number): [number, number][] {
    const n = this.pointCount(e);
    const out: [number, number][] = [];
    if (this.c.ea[e] === node) for (let i = 1; i < n; i++) out.push(this.point(e, i));
    else for (let i = n - 2; i >= 0; i--) out.push(this.point(e, i));
    return out;
  }

  /**
   * 2 地点間の道なりの経路。道のりが maxDistance を超える、または道に結びつけられないときは null。
   * 形は 出発点 → 道の上の点 → … → 道の上の点 → 到着点 の順
   */
  route(fromLat: number, fromLon: number, toLat: number, toLon: number, maxDistance = 3000): WalkRoute | null {
    const a = this.snap(fromLat, fromLon);
    const b = this.snap(toLat, toLon);
    if (!a || !b) return null;
    const c = this.c;
    const start: [number, number] = [fromLon, fromLat];
    const goal: [number, number] = [toLon, toLat];

    // 同じ辺の上なら、辺に沿ってそのまま行く経路も候補にする
    let bestCost = Infinity;
    let bestGeom: [number, number][] | null = null;
    if (a.edge === b.edge) {
      bestCost = Math.abs(a.along - b.along);
      const mid = a.along <= b.along
        ? a.tailB.slice(0, Math.max(0, a.tailB.length - b.tailB.length))
        : a.headA.slice(b.headA.length).reverse();
      bestGeom = [a.point, ...mid, b.point];
    }

    // A*（ノード上）。始点は a の辺の両端、終点は b の辺の両端
    const id = ++this.run;
    const { dist, prevEdge, stamp } = this;
    const heap = new MinHeap();
    const h = (v: number) =>
      Math.hypot((c.lonE6[v] / 1e6 - b.point[0]) * this.mLon, (c.latE6[v] / 1e6 - b.point[1]) * this.mLat);
    const seed = (v: number, d: number) => {
      if (stamp[v] === id && dist[v] <= d) return;
      stamp[v] = id;
      dist[v] = d;
      prevEdge[v] = -1;
      heap.push(d + h(v), v);
    };
    seed(c.ea[a.edge], a.along);
    seed(c.eb[a.edge], c.len[a.edge] - a.along);
    const goalCost = (v: number) => {
      let best = Infinity;
      if (v === c.ea[b.edge]) best = Math.min(best, b.along);
      if (v === c.eb[b.edge]) best = Math.min(best, c.len[b.edge] - b.along);
      return best;
    };
    let endNode = -1;
    while (heap.size > 0) {
      const [f, u] = heap.pop();
      const du = dist[u];
      if (f - h(u) > du + 1e-6) continue; // 古いエントリ
      if (f >= bestCost || du > maxDistance) break;
      const gc = goalCost(u);
      if (du + gc < bestCost) {
        bestCost = du + gc;
        endNode = u;
        bestGeom = null;
      }
      for (let k = this.off[u]; k < this.off[u + 1]; k++) {
        const e = this.inc[k];
        const v = c.ea[e] === u ? c.eb[e] : c.ea[e];
        const nd = du + c.len[e];
        if (stamp[v] !== id || nd < dist[v]) {
          stamp[v] = id;
          dist[v] = nd;
          prevEdge[v] = e;
          heap.push(nd + h(v), v);
        }
      }
    }
    if (bestCost > maxDistance) return null;
    if (endNode < 0) {
      if (!bestGeom) return null;
      return { distance: bestCost, geometry: [start, ...bestGeom, goal] };
    }
    // ノードの列を復元
    const edges: number[] = [];
    let v = endNode;
    for (let guard = 0; guard < 1e6 && prevEdge[v] >= 0; guard++) {
      const e = prevEdge[v];
      edges.push(e);
      v = c.ea[e] === v ? c.eb[e] : c.ea[e];
    }
    edges.reverse();
    const firstNode = v;
    const geom: [number, number][] = [start, a.point];
    // a の射影点から最初のノードまで
    if (firstNode === c.ea[a.edge] && (firstNode !== c.eb[a.edge] || a.along <= c.len[a.edge] - a.along)) {
      geom.push(...[...a.headA].reverse());
    } else {
      geom.push(...a.tailB);
    }
    let cur = firstNode;
    for (const e of edges) {
      geom.push(...this.edgeFrom(e, cur));
      cur = c.ea[e] === cur ? c.eb[e] : c.ea[e];
    }
    // 最後のノードから b の射影点まで
    if (cur === c.ea[b.edge] && (cur !== c.eb[b.edge] || b.along <= c.len[b.edge] - b.along)) {
      geom.push(...b.headA.slice(1));
    } else {
      geom.push(...[...b.tailB].reverse().slice(1));
    }
    geom.push(b.point, goal);
    return { distance: bestCost, geometry: dedupe(geom) };
  }
}

function dedupe(g: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of g) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 1e-9 || Math.abs(q[1] - p[1]) > 1e-9) out.push(p);
  }
  return out;
}

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const { k, v } = this;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): [number, number] {
    const { k, v } = this;
    const top: [number, number] = [k[0], v[0]];
    const lk = k.pop()!;
    const lv = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}
