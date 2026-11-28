// OSM の歩ける道から道路グラフを作り、停留所間の道なり距離を計算する純粋関数群
import { SNAP_MAX_DISTANCE, type WalkTable } from "./types";

// ---------------------------------------------------------------------------
// 歩行可能判定
// ---------------------------------------------------------------------------
const WALK_HIGHWAYS = new Set([
  "footway", "path", "pedestrian", "steps", "residential", "living_street", "service",
  "unclassified", "tertiary", "tertiary_link", "secondary", "secondary_link", "primary",
  "primary_link", "trunk", "trunk_link", "track", "corridor", "platform", "cycleway", "road",
]);
const FOOT_OK = new Set(["yes", "designated", "permissive"]);

export type Tags = Record<string, unknown>;

export function isWalkable(tags: Tags | null | undefined): boolean {
  if (!tags) return false;
  const hw = tags.highway;
  if (typeof hw !== "string" || !WALK_HIGHWAYS.has(hw)) return false;
  const foot = tags.foot;
  if (foot === "no" || foot === "private") return false;
  const footOk = typeof foot === "string" && FOOT_OK.has(foot);
  const access = tags.access;
  if ((access === "no" || access === "private") && !footOk) return false;
  if (tags.motorroad === "yes" && !footOk) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 距離
// ---------------------------------------------------------------------------
const R = 6371008.8;
const RAD = Math.PI / 180;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// ---------------------------------------------------------------------------
// 伸長できる型付き配列
// ---------------------------------------------------------------------------
class GrowI32 {
  a = new Int32Array(1 << 16);
  n = 0;
  push(v: number) {
    if (this.n === this.a.length) {
      const b = new Int32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
}
class GrowF32 {
  a = new Float32Array(1 << 16);
  n = 0;
  push(v: number) {
    if (this.n === this.a.length) {
      const b = new Float32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
}

// ---------------------------------------------------------------------------
// グラフ（CSR）
// ---------------------------------------------------------------------------
export interface Graph {
  nodeCount: number;
  edgeCount: number; // 無向辺の数
  lonE7: Int32Array; // 経度 × 1e7
  latE7: Int32Array;
  off: Int32Array; // nodeCount + 1
  adj: Int32Array; // 隣接ノード（有向 = 辺数 × 2）
  w: Float32Array; // 辺の長さ（m）
}

/** 座標をキーにノードを共有しながら辺を貯める */
export class GraphBuilder {
  private lon = new GrowI32();
  private lat = new GrowI32();
  private ea = new GrowI32();
  private eb = new GrowI32();
  private ew = new GrowF32();
  private table = new Int32Array(1 << 20); // 開番地法。値は ノード番号+1
  private mask = (1 << 20) - 1;
  accepted = 0;
  rejected = 0;

  private hash(lo: number, la: number): number {
    return (Math.imul(lo, 73856093) ^ Math.imul(la, 19349663)) & this.mask;
  }

  private grow() {
    this.table = new Int32Array(this.table.length * 2);
    this.mask = this.table.length - 1;
    for (let i = 0; i < this.lon.n; i++) {
      let h = this.hash(this.lon.a[i], this.lat.a[i]);
      while (this.table[h] !== 0) h = (h + 1) & this.mask;
      this.table[h] = i + 1;
    }
  }

  private node(lonDeg: number, latDeg: number): number {
    const lo = Math.round(lonDeg * 1e7);
    const la = Math.round(latDeg * 1e7);
    let h = this.hash(lo, la);
    for (;;) {
      const v = this.table[h];
      if (v === 0) break;
      if (this.lon.a[v - 1] === lo && this.lat.a[v - 1] === la) return v - 1;
      h = (h + 1) & this.mask;
    }
    const id = this.lon.n;
    this.lon.push(lo);
    this.lat.push(la);
    this.table[h] = id + 1;
    if ((id + 1) * 2 > this.table.length) this.grow();
    return id;
  }

  private addLine(coords: unknown) {
    if (!Array.isArray(coords)) return;
    let prev = -1;
    for (const c of coords as number[][]) {
      if (!Array.isArray(c) || c.length < 2) continue;
      const id = this.node(c[0], c[1]);
      if (prev >= 0 && prev !== id) {
        const d = haversine(
          this.lat.a[prev] / 1e7, this.lon.a[prev] / 1e7, this.lat.a[id] / 1e7, this.lon.a[id] / 1e7,
        );
        this.ea.push(prev);
        this.eb.push(id);
        this.ew.push(d);
      }
      prev = id;
    }
  }

  /** GeoJSON Feature を 1 件追加（歩けない道は無視） */
  addFeature(f: { geometry?: { type?: string; coordinates?: unknown } | null; properties?: Tags | null }) {
    if (!f || !isWalkable(f.properties)) {
      this.rejected++;
      return;
    }
    const g = f.geometry;
    if (!g) return;
    if (g.type === "LineString") this.addLine(g.coordinates);
    else if (g.type === "MultiLineString" && Array.isArray(g.coordinates)) {
      for (const l of g.coordinates) this.addLine(l);
    } else return;
    this.accepted++;
  }

  finish(): Graph {
    const n = this.lon.n;
    const m = this.ea.n;
    const off = new Int32Array(n + 1);
    for (let i = 0; i < m; i++) {
      off[this.ea.a[i] + 1]++;
      off[this.eb.a[i] + 1]++;
    }
    for (let i = 0; i < n; i++) off[i + 1] += off[i];
    const pos = off.slice(0, n);
    const adj = new Int32Array(m * 2);
    const w = new Float32Array(m * 2);
    for (let i = 0; i < m; i++) {
      const a = this.ea.a[i];
      const b = this.eb.a[i];
      const d = this.ew.a[i];
      adj[pos[a]] = b; w[pos[a]++] = d;
      adj[pos[b]] = a; w[pos[b]++] = d;
    }
    const g: Graph = {
      nodeCount: n,
      edgeCount: m,
      lonE7: this.lon.a.slice(0, n),
      latE7: this.lat.a.slice(0, n),
      off,
      adj,
      w,
    };
    // 貯めた作業領域を解放
    this.table = new Int32Array(1);
    this.ea = new GrowI32();
    this.eb = new GrowI32();
    this.ew = new GrowF32();
    return g;
  }
}

export function buildGraph(features: Iterable<Parameters<GraphBuilder["addFeature"]>[0]>): Graph {
  const b = new GraphBuilder();
  for (const f of features) b.addFeature(f);
  return b.finish();
}

// ---------------------------------------------------------------------------
// 停留所のスナップ
// ---------------------------------------------------------------------------
export interface StopPoint {
  id: string;
  lat: number;
  lon: number;
}
export interface Snap {
  node: Int32Array; // -1 = スナップ失敗
  dist: Float64Array; // 停留所から最寄りノードまでの直線距離（m）
}

/** 各停留所について SNAP_MAX_DISTANCE 以内で最も近いノードを探す（停留所側にグリッドを作ってノードを 1 周） */
export function snapStops(g: Graph, stops: StopPoint[], maxDist = SNAP_MAX_DISTANCE): Snap {
  const node = new Int32Array(stops.length).fill(-1);
  const dist = new Float64Array(stops.length).fill(Infinity);
  if (stops.length === 0) return { node, dist };
  const meanLat = stops.reduce((s, p) => s + p.lat, 0) / stops.length;
  const dLat = (maxDist / R) / RAD;
  const dLon = dLat / Math.cos(meanLat * RAD);
  const cellKey = (ix: number, iy: number) => ix * 1_000_003 + iy;
  const grid = new Map<number, number[]>();
  stops.forEach((p, i) => {
    const k = cellKey(Math.floor(p.lon / dLon), Math.floor(p.lat / dLat));
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  const mLat = R * RAD;
  const mLon = mLat * Math.cos(meanLat * RAD);
  for (let v = 0; v < g.nodeCount; v++) {
    const lon = g.lonE7[v] / 1e7;
    const lat = g.latE7[v] / 1e7;
    const ix = Math.floor(lon / dLon);
    const iy = Math.floor(lat / dLat);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const l = grid.get(cellKey(ix + a, iy + b));
        if (!l) continue;
        for (const i of l) {
          const dx = (lon - stops[i].lon) * mLon;
          const dy = (lat - stops[i].lat) * mLat;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d <= maxDist && d < dist[i]) {
            dist[i] = d;
            node[i] = v;
          }
        }
      }
    }
  }
  for (let i = 0; i < stops.length; i++) if (node[i] < 0) dist[i] = 0;
  return { node, dist };
}

// ---------------------------------------------------------------------------
// 上限付きダイクストラ（配列を使い回す）
// ---------------------------------------------------------------------------
export class BoundedDijkstra {
  private dist: Float64Array;
  private stamp: Int32Array;
  private run = 0;
  private hd = new Float64Array(1 << 16);
  private hn = new Int32Array(1 << 16);
  private size = 0;

  constructor(private g: Graph) {
    this.dist = new Float64Array(g.nodeCount);
    this.stamp = new Int32Array(g.nodeCount);
  }

  private push(d: number, n: number) {
    if (this.size === this.hd.length) {
      const hd = new Float64Array(this.size * 2);
      const hn = new Int32Array(this.size * 2);
      hd.set(this.hd);
      hn.set(this.hn);
      this.hd = hd;
      this.hn = hn;
    }
    const { hd, hn } = this;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hd[p] <= d) break;
      hd[i] = hd[p];
      hn[i] = hn[p];
      i = p;
    }
    hd[i] = d;
    hn[i] = n;
  }

  /** 最小要素を取り出して popD / popN に入れる */
  private popD = 0;
  private popN = 0;
  private pop() {
    const { hd, hn } = this;
    this.popD = hd[0];
    this.popN = hn[0];
    const d = hd[--this.size];
    const n = hn[this.size];
    const size = this.size;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= size) break;
      if (c + 1 < size && hd[c + 1] < hd[c]) c++;
      if (hd[c] >= d) break;
      hd[i] = hd[c];
      hn[i] = hn[c];
      i = c;
    }
    hd[i] = d;
    hn[i] = n;
  }

  /** src（複数可）から max（m）以内のノードを確定順に visit(node, dist) へ渡す */
  search(src: number | ArrayLike<number>, max: number, visit: (node: number, d: number) => void) {
    const { g, dist, stamp } = this;
    const id = ++this.run;
    this.size = 0;
    const srcs = typeof src === "number" ? [src] : src;
    for (let i = 0; i < srcs.length; i++) {
      const s = srcs[i];
      if (stamp[s] === id) continue;
      dist[s] = 0;
      stamp[s] = id;
      this.push(0, s);
    }
    while (this.size > 0) {
      this.pop();
      const d = this.popD;
      const u = this.popN;
      if (d > dist[u]) continue; // 古いエントリ
      visit(u, d);
      for (let e = g.off[u]; e < g.off[u + 1]; e++) {
        const v = g.adj[e];
        const nd = d + g.w[e];
        if (nd > max) continue;
        if (stamp[v] !== id || nd < dist[v]) {
          stamp[v] = id;
          dist[v] = nd;
          this.push(nd, v);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 距離表
// ---------------------------------------------------------------------------
export interface TableOptions {
  maxDistance: number;
  source: string;
  osmTimestamp?: string;
  generatedAt?: string;
}

export function computeTable(g: Graph, stops: StopPoint[], snap: Snap, opt: TableOptions): WalkTable {
  const n = stops.length;
  const byNode = new Map<number, number[]>();
  const unsnapped: string[] = [];
  for (let i = 0; i < n; i++) {
    if (snap.node[i] < 0) {
      unsnapped.push(stops[i].id);
      continue;
    }
    const l = byNode.get(snap.node[i]);
    if (l) l.push(i);
    else byNode.set(snap.node[i], [i]);
  }
  const pa = new GrowI32();
  const pb = new GrowI32();
  const pd = new GrowI32();
  const dj = new BoundedDijkstra(g);
  for (const [src, srcStops] of byNode) {
    let minSnap = Infinity;
    for (const s of srcStops) minSnap = Math.min(minSnap, snap.dist[s]);
    dj.search(src, opt.maxDistance - minSnap, (v, d) => {
      const targets = byNode.get(v);
      if (!targets) return;
      for (const s of srcStops) {
        for (const t of targets) {
          if (t <= s) continue; // 片側だけ計算して両方向に格納する
          const total = Math.round(snap.dist[s] + d + snap.dist[t]);
          if (total > opt.maxDistance) continue;
          pa.push(s);
          pb.push(t);
          pd.push(total);
        }
      }
    });
  }
  // CSR 化（両方向）
  const off = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < pa.n; i++) {
    off[pa.a[i] + 1]++;
    off[pb.a[i] + 1]++;
  }
  for (let i = 0; i < n; i++) off[i + 1] += off[i];
  const total = off[n];
  const toA = new Int32Array(total);
  const distA = new Int32Array(total);
  const pos = off.slice(0, n);
  for (let i = 0; i < pa.n; i++) {
    const a = pa.a[i];
    const b = pb.a[i];
    toA[pos[a]] = b; distA[pos[a]++] = pd.a[i];
    toA[pos[b]] = a; distA[pos[b]++] = pd.a[i];
  }
  // 行ごとに距離の昇順へ
  for (let i = 0; i < n; i++) {
    const s = off[i];
    const e = off[i + 1];
    if (e - s < 2) continue;
    const idx = Array.from({ length: e - s }, (_, k) => s + k);
    idx.sort((x, y) => distA[x] - distA[y] || toA[x] - toA[y]);
    const t2 = idx.map((k) => toA[k]);
    const d2 = idx.map((k) => distA[k]);
    for (let k = 0; k < idx.length; k++) {
      toA[s + k] = t2[k];
      distA[s + k] = d2[k];
    }
  }
  return {
    generatedAt: opt.generatedAt ?? new Date().toISOString(),
    source: opt.source,
    ...(opt.osmTimestamp ? { osmTimestamp: opt.osmTimestamp } : {}),
    maxDistance: opt.maxDistance,
    stops: stops.map((s) => s.id),
    off,
    to: Array.from(toA),
    dist: Array.from(distA),
    unsnapped,
  };
}
