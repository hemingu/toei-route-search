// 車両の現在位置から乗車停留所までの線（地図に点線で描く）
import type { Network, VehiclePosition } from "../types";
import { sliceShape } from "../engine/shape";
import { tripLookup } from "./delays";

type Pt = [number, number];

/**
 * 車両 v が乗車位置 board（パターン内の位置）に向かう途中なら、現在位置から乗車停留所までの線を返す。
 * 路線の形（shapes）があればそれに沿い、なければ停留所を結ぶ。すでに乗車停留所にいる・通り過ぎたなら null
 */
export function approachLine(net: Network, v: VehiclePosition, board: number): Pt[] | null {
  if (v.pos > board || (v.pos === board && v.stopped)) return null;
  const ref = tripLookup(net).get(v.tripId);
  if (!ref) return null;
  const pat = net.patterns[ref.pi];
  if (board >= pat.stops.length) return null;
  const at = (i: number): Pt => {
    const s = net.stops[pat.stops[i]];
    return [s.lon, s.lat];
  };
  // 線の始まりの停留所：停車中ならその停留所、走行中なら直前の停留所
  const s0 = v.stopped ? v.pos : Math.max(0, v.pos - 1);
  let line: Pt[] | null = null;
  // 停留所 v.pos が line の何番目の点か（走行中に、現在位置より手前を切り落とす範囲）
  let posIdx = 0;
  const shape = pat.shape !== undefined ? net.shapes[pat.shape] : undefined;
  if (shape && board > s0) {
    line = sliceShape(net, pat, shape, s0, board, at(s0), at(board));
    if (line && !v.stopped && v.pos > s0) {
      // sliceShape は [停留所 s0, shape の途中の点…, 停留所 board]。停留所 v.pos は手前から何点目か
      const whole = sliceShape(net, pat, shape, s0, v.pos, at(s0), at(v.pos));
      posIdx = whole ? whole.length - 1 : 1;
    }
  }
  if (!line) {
    line = [];
    for (let i = s0; i <= board; i++) line.push(at(i));
    posIdx = v.stopped ? 0 : v.pos - s0;
  }
  const here: Pt = [v.lon, v.lat];
  if (v.stopped || posIdx <= 0) return dedupe([here, ...line.slice(1)]);
  // 走行中：停留所 s0〜v.pos の間で現在位置に最も近い線分を探し、その先から描く
  const cos = Math.cos((v.lat * Math.PI) / 180);
  let best = Infinity;
  let seg = 0;
  for (let i = 0; i < Math.min(posIdx, line.length - 1); i++) {
    const [ax, ay] = line[i];
    const [bx, by] = line[i + 1];
    const dx = (bx - ax) * cos, dy = by - ay;
    const px = (here[0] - ax) * cos, py = here[1] - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0;
    const d = Math.hypot(px - t * dx, py - t * dy);
    if (d < best) {
      best = d;
      seg = i;
    }
  }
  return dedupe([here, ...line.slice(seg + 1)]);
}

function dedupe(g: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of g) {
    const q = out[out.length - 1];
    if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
  }
  return out;
}
