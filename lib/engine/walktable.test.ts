import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { search } from "./search";
import { BASE_LAT, BASE_LON, baseRequest, lonOffset, makeNetwork } from "./testUtil";
import type { WalkLeg } from "../types";
import type { WalkTable } from "../walk/types";

// A → B（路線1）、C → D（路線2）。B と C は見積もりの道のり 200m だが、
// 川を迂回するので道のりは 900m という想定
const net = makeNetwork({
  stops: [
    { name: "A" },
    { name: "B", lat: BASE_LAT, lon: BASE_LON + 0.1 },
    { name: "C", lat: BASE_LAT, lon: lonOffset(200) + 0.1 }, // lonOffset は見積もりの道のりが指定値になる絶対経度
    { name: "D", lat: BASE_LAT, lon: BASE_LON + 0.3 },
  ],
  patterns: [
    { stops: [0, 1], trips: [{ times: ["08:00", "08:10"] }] },
    { stops: [2, 3], trips: [{ times: ["08:20", "08:30"] }, { times: ["08:40", "08:50"] }] },
  ],
});

const table = (dist: number, unsnapped: string[] = []): WalkTable => ({
  generatedAt: "",
  source: "test",
  maxDistance: 2000,
  stops: ["S1", "S2"],
  off: [0, 1, 2],
  to: [1, 0],
  dist: [dist, dist],
  unsnapped,
});

const req = (value: number) =>
  baseRequest({ to: { type: "station", key: "K3", name: "D" }, walkLimit: { type: "distance", value } });

const walkLeg = (r: ReturnType<typeof search>) =>
  r.itineraries[0]?.legs.find((l): l is WalkLeg => l.type === "walk" && l.kind === "transfer");

describe("OSM の道のり表", () => {
  it("表がなければ直線×1.3 の見積もり", () => {
    const idx = buildIndex(net);
    expect(idx.walkFromTable).toBe(0);
    const leg = walkLeg(search(net, idx, req(400)));
    expect(leg?.distance).toBe(200);
  });

  it("表の道のりを使い、徒歩上限で判定する", () => {
    const idx = buildIndex(net, table(900));
    expect(idx.walkFromTable).toBe(2);
    // 見積もりなら 400m で乗り換えられるが、道のり 900m なので不可
    expect(search(net, idx, req(400)).itineraries).toEqual([]);
    const leg = walkLeg(search(net, idx, req(1000)));
    expect(leg?.distance).toBe(900);
  });

  it("表で上限を超えて載っていない組み合わせは、見積もりで補わない", () => {
    const empty: WalkTable = { ...table(0), off: [0, 0, 0], to: [], dist: [] };
    const idx = buildIndex(net, empty);
    expect(search(net, idx, req(2000)).itineraries).toEqual([]);
  });

  it("道路網に結びつけられなかった停留所は見積もりで補う", () => {
    const idx = buildIndex(net, table(900, ["S2"]));
    expect(idx.walkFromTable).toBe(1);
    const leg = walkLeg(search(net, idx, req(400)));
    expect(leg?.distance).toBe(200);
  });
});
