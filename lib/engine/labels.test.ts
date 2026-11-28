import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { search } from "./search";
import { BASE_LAT, BASE_LON, baseRequest, lonOffset, makeNetwork } from "./testUtil";

// 出発地は A のそば。B（東 400m）へは出発地から直接歩いて行けるが、C（東 700m）は徒歩上限の外。
// 正解：A からバスで B（08:10 着）→ C へ徒歩乗換 → 電車で D（08:30 着）。
// 出発地から B へ直接歩くと 08:07 頃に着くが、そこから C への徒歩乗換はできない（徒歩乗換は乗り物を降りた停留所からだけ）。
// 「B に 08:07 に着いた」記録が「バスで 08:10 に着いた」記録を消してしまうと、この経路を見落とす。
const net = makeNetwork({
  stops: [
    { name: "A", lat: BASE_LAT, lon: BASE_LON },
    { name: "B", lat: BASE_LAT, lon: lonOffset(400) },
    { name: "C", lat: BASE_LAT, lon: lonOffset(700) },
    { name: "D", lat: BASE_LAT + 0.05, lon: BASE_LON },
  ],
  patterns: [
    { stops: [0, 1], mode: "bus", trips: [{ times: ["08:05", "08:10"] }] },
    { stops: [2, 3], trips: [{ times: ["08:20", "08:30"] }] },
  ],
});
const idx = buildIndex(net);

describe("ラベルの種類", () => {
  it("出発地から歩いて先に着ける停留所でも、乗り物で着いてからの徒歩乗換を見落とさない", () => {
    const r = search(
      net,
      idx,
      baseRequest({
        from: { type: "point", lat: BASE_LAT, lon: BASE_LON, name: "出発地" },
        to: { type: "station", key: net.stops[3].stationKey, name: "D" },
        time: "08:00",
        accessLimit: 700,
        walkLimit: { type: "distance", value: 500 },
      }),
    );
    const it0 = r.itineraries[0];
    expect(it0).toBeDefined();
    expect(it0.legs.map((l) => (l.type === "walk" ? l.kind : `${l.from.name}>${l.to.name}`))).toEqual([
      "access",
      "A>B",
      "transfer",
      "C>D",
    ]);
    expect(it0.arrival).toBe(8 * 3600 + 30 * 60);
  });
});

describe("同じ停留所グループの中だけの乗車", () => {
  // X1 と X2 は同じ停留所グループ（別のりば）。X1→X2 を 0 分で走るバスに乗ると目的地に近い X2 に出られるが、
  // のりばの間を移動するだけの乗車は認めない（X1 から目的地へ歩く）
  const net2 = makeNetwork({
    stops: [
      { name: "A", lat: BASE_LAT, lon: BASE_LON },
      { name: "X1", lat: BASE_LAT + 0.02, lon: BASE_LON, key: "X" },
      { name: "X2", lat: BASE_LAT + 0.02, lon: lonOffset(400), key: "X" },
    ],
    patterns: [
      { stops: [0, 1], mode: "bus", trips: [{ times: ["08:00", "08:20"] }] },
      { stops: [1, 2], mode: "bus", trips: [{ times: ["08:22", "08:22"] }] },
    ],
  });
  const idx2 = buildIndex(net2);

  it("乗った停留所と同じグループで降りる乗車はしない", () => {
    const r = search(
      net2,
      idx2,
      baseRequest({
        from: { type: "station", key: net2.stops[0].stationKey, name: "A" },
        to: { type: "point", lat: BASE_LAT + 0.02, lon: lonOffset(410), name: "目的地" },
        time: "07:55",
        accessLimit: 1000,
      }),
    );
    const rides = r.itineraries[0].legs.filter((l) => l.type === "transit").map((l) => `${l.from.name}>${l.to.name}`);
    expect(rides).toEqual(["A>X1"]);
  });
});
