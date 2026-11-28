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
