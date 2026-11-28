import { describe, expect, it } from "vitest";
import type { Network, VehiclePosition } from "../types";
import { approachLine } from "./approach";

// 北へまっすぐ並んだ停留所 0〜3（0.01 度ごと）。shape は 0.005 度ごとの点
function mkNet(withShape: boolean): Network {
  const stops = [0, 1, 2, 3].map((i) => ({
    id: `B:${i}`, name: `S${i}`, lat: 35 + i * 0.01, lon: 139.7, mode: "bus" as const, stationKey: `B:${i}`,
  }));
  const shape: [number, number][] = [];
  for (let k = 0; k <= 6; k++) shape.push([139.7, 35 + k * 0.005]);
  return {
    generatedAt: "", feeds: [], stops,
    routes: [{ id: "B:X", name: "都01", mode: "bus", color: "#000", textColor: "#fff" }],
    patterns: [{
      route: 0, headsign: "", stops: [0, 1, 2, 3], ...(withShape ? { shape: 0 } : {}),
      trips: [{ id: "B:T1", service: 0, times: [0, 0, 600, 600, 1200, 1200, 1800, 1800] }],
    }],
    services: [], stations: [], shapes: withShape ? [shape] : [],
  };
}
const veh = (p: Partial<VehiclePosition>): VehiclePosition => ({
  tripId: "B:T1", pos: 1, stopped: true, f: 1, lat: 35.01, lon: 139.7, source: "bus", timestamp: 0, ...p,
});

describe("現在位置から乗車停留所までの線", () => {
  it("走行中：現在位置から、路線の形に沿って乗車停留所まで", () => {
    // 停留所 1→2 の途中（35.0175）。乗車は停留所 3
    const line = approachLine(mkNet(true), veh({ pos: 2, stopped: false, lat: 35.0175, lon: 139.7001 }), 3)!;
    expect(line[0]).toEqual([139.7001, 35.0175]);
    expect(line.at(-1)).toEqual([139.7, 35.03]);
    // 現在位置より手前の点（35.015 以下）は含まない
    expect(line.slice(1).every(([, lat]) => lat > 35.0175)).toBe(true);
    expect(line.map(([, lat]) => lat)).toEqual([35.0175, 35.02, 35.025, 35.03]);
  });
  it("停車中：その停留所から", () => {
    const line = approachLine(mkNet(true), veh({ pos: 1 }), 3)!;
    expect(line.map(([, lat]) => lat)).toEqual([35.01, 35.015, 35.02, 35.025, 35.03]);
  });
  it("路線の形がなければ停留所を結ぶ", () => {
    const line = approachLine(mkNet(false), veh({ pos: 2, stopped: false, lat: 35.015 }), 3)!;
    expect(line.map(([, lat]) => lat)).toEqual([35.015, 35.02, 35.03]);
  });
  it("乗車停留所に停車中・通過済みなら線はない", () => {
    expect(approachLine(mkNet(true), veh({ pos: 3 }), 3)).toBeNull();
    expect(approachLine(mkNet(true), veh({ pos: 3, stopped: false }), 2)).toBeNull();
  });
});
