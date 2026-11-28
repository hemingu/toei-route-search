// 道なりの徒歩経路を描くための、小さくまとめた道路網（data/walkgraph.bin.gz）
// - 停留所から一定距離以内の道だけを残す
// - 分岐のない道（次数 2 のノードの連なり）を 1 本の辺にまとめ、途中の形は間引いて辺の形として持つ
// ライセンス：ODbL 1.0（© OpenStreetMap contributors）。walk.json.gz と同じく GitHub Release「walk-data」で公開する。
import { BoundedDijkstra, type Graph } from "./graph";

export interface CompactGraph {
  generatedAt: string;
  source: string;
  osmTimestamp?: string;
  nodeCount: number;
  edgeCount: number;
  /** ノード座標（度 × 1e6） */
  lonE6: Int32Array;
  latE6: Int32Array;
  /** 辺 i はノード ea[i] と eb[i] を結ぶ（無向）。len は道のり（m） */
  ea: Int32Array;
  eb: Int32Array;
  len: Float32Array;
  /** 辺 i の途中の点は gpt[2*goff[i]] 〜 gpt[2*goff[i+1]-1]（ea 側から順に、度 × 1e6 の絶対座標） */
  goff: Int32Array;
  gpt: Int32Array;
}

export interface CompactOptions {
  /** 起点ノード（停留所をスナップしたノード）からこの道のり以内のノードだけを残す */
  keepWithin: number;
  /** 形の間引きの許容誤差（m） */
  tolerance?: number;
  source: string;
  osmTimestamp?: string;
  generatedAt?: string;
}

const RAD = Math.PI / 180;

/** Douglas-Peucker。pts は [lon, lat] の度。両端は必ず残す。残す点のインデックスを返す */
function simplify(lon: number[], lat: number[], tol: number): number[] {
  const n = lon.length;
  if (n <= 2) return n === 2 ? [0, 1] : [0];
  const mLat = 6371008.8 * RAD;
  const mLon = mLat * Math.cos(lat[0] * RAD);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: number[] = [0, n - 1];
  while (stack.length) {
    const b = stack.pop()!;
    const a = stack.pop()!;
    const ax = lon[a] * mLon, ay = lat[a] * mLat;
    const bx = lon[b] * mLon, by = lat[b] * mLat;
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let worst = -1, wd = tol;
    for (let i = a + 1; i < b; i++) {
      const px = lon[i] * mLon - ax, py = lat[i] * mLat - ay;
      let d: number;
      if (l2 === 0) d = Math.hypot(px, py);
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / l2));
        d = Math.hypot(px - t * dx, py - t * dy);
      }
      if (d > wd) {
        wd = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push(a, worst, worst, b);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/** 道路グラフを、seeds から keepWithin 以内に絞り、分岐のない道をまとめた CompactGraph にする */
export function compactGraph(g: Graph, seeds: ArrayLike<number>, opt: CompactOptions): CompactGraph {
  const tol = opt.tolerance ?? 1.5;
  const N = g.nodeCount;
  // 1. 停留所の近くのノードだけ残す
  const keep = new Uint8Array(N);
  if (seeds.length > 0) new BoundedDijkstra(g).search(seeds, opt.keepWithin, (v) => (keep[v] = 1));
  // 2. 残したノードどうしの辺だけで次数を数える
  const deg = new Int32Array(N);
  for (let u = 0; u < N; u++) {
    if (!keep[u]) continue;
    for (let e = g.off[u]; e < g.off[u + 1]; e++) if (keep[g.adj[e]]) deg[u]++;
  }
  const isJunction = (u: number) => keep[u] === 1 && deg[u] !== 2;
  // 3. 交差点・行き止まりから、次数 2 のノードをたどって次の交差点までを 1 本の辺にする
  const used = new Uint8Array(g.adj.length); // 有向辺ごと
  const markReverse = (u: number, v: number, w: number) => {
    for (let f = g.off[v]; f < g.off[v + 1]; f++) {
      if (!used[f] && g.adj[f] === u && Math.abs(g.w[f] - w) < 1e-3) {
        used[f] = 1;
        return;
      }
    }
  };
  const newId = new Int32Array(N).fill(-1);
  const lonOut: number[] = [];
  const latOut: number[] = [];
  const nodeOf = (u: number) => {
    if (newId[u] < 0) {
      newId[u] = lonOut.length;
      lonOut.push(Math.round(g.lonE7[u] / 10));
      latOut.push(Math.round(g.latE7[u] / 10));
    }
    return newId[u];
  };
  const ea: number[] = [];
  const eb: number[] = [];
  const len: number[] = [];
  const goff: number[] = [0];
  const gpt: number[] = [];
  for (let u = 0; u < N; u++) {
    if (!isJunction(u)) continue;
    for (let e0 = g.off[u]; e0 < g.off[u + 1]; e0++) {
      if (used[e0] || !keep[g.adj[e0]]) continue;
      used[e0] = 1;
      let prev = u;
      let cur = g.adj[e0];
      let total = g.w[e0];
      markReverse(prev, cur, g.w[e0]);
      const chain = [u, cur];
      // 次数 2 のノードを進む（輪になって元に戻ったら止める）
      while (!isJunction(cur) && cur !== u) {
        let next = -1;
        for (let e = g.off[cur]; e < g.off[cur + 1]; e++) {
          const v = g.adj[e];
          if (used[e] || !keep[v]) continue;
          used[e] = 1;
          markReverse(cur, v, g.w[e]);
          total += g.w[e];
          next = v;
          break;
        }
        if (next < 0) break;
        prev = cur;
        cur = next;
        chain.push(cur);
      }
      const end = chain[chain.length - 1];
      const lo = chain.map((v) => g.lonE7[v] / 1e7);
      const la = chain.map((v) => g.latE7[v] / 1e7);
      const kept = simplify(lo, la, tol);
      ea.push(nodeOf(u));
      eb.push(nodeOf(end));
      len.push(total);
      for (let i = 1; i < kept.length - 1; i++) {
        const v = chain[kept[i]];
        gpt.push(Math.round(g.lonE7[v] / 10), Math.round(g.latE7[v] / 10));
      }
      goff.push(gpt.length / 2);
    }
  }
  return {
    generatedAt: opt.generatedAt ?? new Date().toISOString(),
    source: opt.source,
    ...(opt.osmTimestamp ? { osmTimestamp: opt.osmTimestamp } : {}),
    nodeCount: lonOut.length,
    edgeCount: ea.length,
    lonE6: Int32Array.from(lonOut),
    latE6: Int32Array.from(latOut),
    ea: Int32Array.from(ea),
    eb: Int32Array.from(eb),
    len: Float32Array.from(len),
    goff: Int32Array.from(goff),
    gpt: Int32Array.from(gpt),
  };
}

// ---------------------------------------------------------------------------
// バイナリ形式
// "TWG1" | ヘッダ JSON の長さ (u32) | ヘッダ JSON（4 バイト境界まで空白で埋める）| 配列（リトルエンディアン）
// 座標は gzip で縮みやすいよう差分で持つ（ノードはノード順、途中の点は辺の始点からの差分）
// ---------------------------------------------------------------------------
const MAGIC = 0x31475754; // "TWG1"

export function encodeCompact(c: CompactGraph): Uint8Array {
  const header = JSON.stringify({
    generatedAt: c.generatedAt,
    source: c.source,
    osmTimestamp: c.osmTimestamp,
    nodeCount: c.nodeCount,
    edgeCount: c.edgeCount,
    pointCount: c.gpt.length / 2,
  });
  let hb = new TextEncoder().encode(header);
  const pad = (4 - (hb.length % 4)) % 4;
  if (pad) {
    const t = new Uint8Array(hb.length + pad).fill(0x20);
    t.set(hb);
    hb = t;
  }
  const N = c.nodeCount, M = c.edgeCount, P = c.gpt.length / 2;
  const words = 2 * N + 2 * M + M + (M + 1) + 2 * P;
  const out = new Uint8Array(8 + hb.length + words * 4);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, hb.length, true);
  out.set(hb, 8);
  let o = 8 + hb.length;
  const i32 = (v: number) => {
    dv.setInt32(o, v, true);
    o += 4;
  };
  let pl = 0, pa = 0;
  for (let i = 0; i < N; i++) {
    i32(c.lonE6[i] - pl);
    pl = c.lonE6[i];
  }
  for (let i = 0; i < N; i++) {
    i32(c.latE6[i] - pa);
    pa = c.latE6[i];
  }
  for (let i = 0; i < M; i++) i32(c.ea[i]);
  for (let i = 0; i < M; i++) i32(c.eb[i]);
  for (let i = 0; i < M; i++) {
    dv.setFloat32(o, c.len[i], true);
    o += 4;
  }
  for (let i = 0; i <= M; i++) i32(c.goff[i]);
  for (let i = 0; i < M; i++) {
    let x = c.lonE6[c.ea[i]], y = c.latE6[c.ea[i]];
    for (let k = c.goff[i]; k < c.goff[i + 1]; k++) {
      i32(c.gpt[2 * k] - x);
      i32(c.gpt[2 * k + 1] - y);
      x = c.gpt[2 * k];
      y = c.gpt[2 * k + 1];
    }
  }
  return out;
}

export function decodeCompact(buf: Uint8Array): CompactGraph {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error("walkgraph: 形式が違います");
  const hl = dv.getUint32(4, true);
  const h = JSON.parse(new TextDecoder().decode(buf.subarray(8, 8 + hl)));
  const N: number = h.nodeCount, M: number = h.edgeCount, P: number = h.pointCount;
  let o = 8 + hl;
  const rd = () => {
    const v = dv.getInt32(o, true);
    o += 4;
    return v;
  };
  const lonE6 = new Int32Array(N), latE6 = new Int32Array(N);
  let acc = 0;
  for (let i = 0; i < N; i++) lonE6[i] = acc += rd();
  acc = 0;
  for (let i = 0; i < N; i++) latE6[i] = acc += rd();
  const ea = new Int32Array(M), eb = new Int32Array(M), len = new Float32Array(M);
  for (let i = 0; i < M; i++) ea[i] = rd();
  for (let i = 0; i < M; i++) eb[i] = rd();
  for (let i = 0; i < M; i++) {
    len[i] = dv.getFloat32(o, true);
    o += 4;
  }
  const goff = new Int32Array(M + 1);
  for (let i = 0; i <= M; i++) goff[i] = rd();
  const gpt = new Int32Array(2 * P);
  for (let i = 0; i < M; i++) {
    let x = lonE6[ea[i]], y = latE6[ea[i]];
    for (let k = goff[i]; k < goff[i + 1]; k++) {
      x += rd();
      y += rd();
      gpt[2 * k] = x;
      gpt[2 * k + 1] = y;
    }
  }
  return {
    generatedAt: h.generatedAt,
    source: h.source,
    ...(h.osmTimestamp ? { osmTimestamp: h.osmTimestamp } : {}),
    nodeCount: N,
    edgeCount: M,
    lonE6, latE6, ea, eb, len, goff, gpt,
  };
}
