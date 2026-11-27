import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { search } from "./search";
import { BASE_LAT, BASE_LON, baseRequest, makeNetwork } from "./testUtil";
import type { TransitLeg } from "../types";

// 循環系統：P（池袋）→ S（新宿・往路）→ T（渋谷、折り返し）→ S'（新宿・復路、往路とほぼ同じ場所）→ P'
const lat = (d: number) => BASE_LAT + d;
const net = makeNetwork({
  stops: [
    { name: "P", lat: lat(0.04), lon: BASE_LON },
    { name: "S", lat: lat(0.0), lon: BASE_LON + 0.0001 },
    { name: "T", lat: lat(-0.03), lon: BASE_LON },
    // 復路の乗り場だが、位置は往路の道の方に近い（実データの新宿四丁目と同じ状況）
    { name: "S2", lat: lat(0.0), lon: BASE_LON + 0.00005 },
    { name: "P2", lat: lat(0.04), lon: BASE_LON + 0.0002 },
  ],
  patterns: [{ stops: [0, 1, 2, 3, 4], trips: [{ times: ["08:00", "08:10", "08:20", "08:30", "08:40"] }] }],
});
// 往路は経度 +0.0001、復路は -0.0001 の道を通る shape
net.shapes = [
  [
    [BASE_LON, lat(0.04)],
    [BASE_LON + 0.0001, lat(0.02)],
    [BASE_LON + 0.0001, lat(0.0)],
    [BASE_LON + 0.0001, lat(-0.015)],
    [BASE_LON, lat(-0.03)],
    [BASE_LON - 0.0001, lat(-0.015)],
    [BASE_LON - 0.0001, lat(0.0)],
    [BASE_LON - 0.0001, lat(0.02)],
    [BASE_LON + 0.0002, lat(0.04)],
  ],
];
net.patterns[0].shape = 0;

describe("shape の切り出し", () => {
  it("同じ場所を 2 回通る循環系統でも、乗車した側から切り出す", () => {
    const r = search(
      net,
      buildIndex(net),
      baseRequest({
        from: { type: "station", key: "K3", name: "S2" },
        to: { type: "station", key: "K4", name: "P2" },
        time: "08:25",
      }),
    );
    const leg = r.itineraries[0].legs[0] as TransitLeg;
    expect(leg.from.name).toBe("S2");
    const lats = leg.geometry.map((g) => g[1]);
    // 渋谷（T）側の点を含まない
    expect(Math.min(...lats)).toBeGreaterThanOrEqual(lat(0.0) - 1e-9);
    // 復路の道（経度 -0.0001）を通る
    expect(leg.geometry.some((g) => Math.abs(g[0] - (BASE_LON - 0.0001)) < 1e-9 && g[1] > lat(0.01))).toBe(true);
  });
});
