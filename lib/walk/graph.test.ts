import { describe, expect, it } from "vitest";
import { buildGraph, computeTable, isWalkable, snapStops, type StopPoint } from "./graph";

// 原点からの東・北方向の距離（m）を座標にする
const LAT0 = 35.65;
const LON0 = 139.75;
const R = 6371008.8;
const pt = (x: number, y: number): [number, number] => [
  LON0 + ((x / (R * Math.cos((LAT0 * Math.PI) / 180))) * 180) / Math.PI,
  LAT0 + ((y / R) * 180) / Math.PI,
];
const way = (highway: string, pts: [number, number][], extra: Record<string, string> = {}) => ({
  type: "Feature",
  properties: { highway, ...extra },
  geometry: { type: "LineString", coordinates: pts.map(([x, y]) => pt(x, y)) },
});
const stop = (id: string, x: number, y: number): StopPoint => {
  const [lon, lat] = pt(x, y);
  return { id, lat, lon };
};

// 北岸 y=100、南岸 y=-100、橋は x=500 だけ。直線 200m でも歩くと 1200m
const features = [
  way("residential", [[0, 100], [500, 100], [1000, 100]]),
  way("residential", [[0, -100], [500, -100], [1000, -100]]),
  way("footway", [[500, 100], [500, -100]]), // 橋
  way("motorway", [[0, 100], [0, -100]]), // 無視される
  way("footway", [[250, 100], [250, -100]], { foot: "no" }), // 無視される
  { type: "Feature", properties: { highway: "footway" }, geometry: { type: "MultiLineString", coordinates: [[pt(1000, 100), pt(1000, 400)]] } },
];

const stops = [
  stop("N", 0, 100),
  stop("S", -30, -100), // 南岸の端ノードまで 30m
  stop("X", 500, 100),
  stop("F", 1000, 400), // 北岸から 300m 先
  stop("LOST", -5000, 0), // 道が近くにない
];

describe("isWalkable", () => {
  it("判定", () => {
    expect(isWalkable({ highway: "footway" })).toBe(true);
    expect(isWalkable({ highway: "motorway" })).toBe(false);
    expect(isWalkable({ highway: "residential", access: "private" })).toBe(false);
    expect(isWalkable({ highway: "residential", access: "no", foot: "yes" })).toBe(true);
    expect(isWalkable({ highway: "primary", foot: "no" })).toBe(false);
    expect(isWalkable({ building: "yes" })).toBe(false);
  });
});

describe("道なり距離", () => {
  const g = buildGraph(features);
  const snap = snapStops(g, stops);
  const table = computeTable(g, stops, snap, { maxDistance: 2000, source: "test" });
  const dist = (a: string, b: string) => {
    const i = table.stops.indexOf(a);
    for (let k = table.off[i]; k < table.off[i + 1]; k++) {
      if (table.stops[table.to[k]] === b) return table.dist[k];
    }
    return undefined;
  };

  it("川を渡る橋まわりの距離（モーターウェイ・foot=no は使わない）", () => {
    expect(Math.abs(dist("N", "X")! - 500)).toBeLessThanOrEqual(1);
    expect(Math.abs(dist("X", "S")! - (200 + 500 + 30))).toBeLessThanOrEqual(1);
    // N→S: 500 + 200 + 500 + 30
    expect(Math.abs(dist("N", "S")! - 1230)).toBeLessThanOrEqual(1);
  });

  it("対称で、距離の昇順", () => {
    expect(dist("N", "S")).toBe(dist("S", "N"));
    for (let i = 0; i < table.stops.length; i++) {
      for (let k = table.off[i] + 1; k < table.off[i + 1]; k++) {
        expect(table.dist[k]).toBeGreaterThanOrEqual(table.dist[k - 1]);
      }
    }
  });

  it("スナップできない停留所は報告し、距離表に出ない", () => {
    expect(table.unsnapped).toEqual(["LOST"]);
    expect(dist("LOST", "N")).toBeUndefined();
  });

  it("上限を超える組み合わせは含まない", () => {
    const t = computeTable(g, stops, snap, { maxDistance: 1000, source: "test" });
    const i = t.stops.indexOf("N");
    const tos = [];
    for (let k = t.off[i]; k < t.off[i + 1]; k++) tos.push(t.stops[t.to[k]]);
    expect(tos).toContain("X");
    expect(tos).not.toContain("S");
    expect(tos).not.toContain("F"); // 1000 + 300 = 1300 > 1000
  });

  it("同じノードにスナップした停留所は両者のスナップ距離の和", () => {
    const ss = [stop("A", 0, 130), stop("B", 20, 100)];
    const s2 = snapStops(g, ss);
    const t = computeTable(g, ss, s2, { maxDistance: 2000, source: "test" });
    expect(t.off[1]).toBe(1);
    expect(Math.abs(t.dist[0] - 50)).toBeLessThanOrEqual(1);
  });
});
