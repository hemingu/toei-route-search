import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { search } from "./search";
import { BASE_LAT, BASE_LON, baseRequest, lonOffset, makeNetwork } from "./testUtil";
import type { TransitLeg, WalkLeg } from "../types";

// X で降りて系統 L1 に乗り換える。L1 は E → L → D の順に走り、
// X からは手前の E（600m）より先の L（300m）の方が近い。どちらからでも同じ便に乗れる
const west = (m: number) => 2 * BASE_LON - lonOffset(m);
const net = makeNetwork({
  stops: [
    { name: "A", lat: BASE_LAT + 0.1, lon: BASE_LON },
    { name: "X", lat: BASE_LAT, lon: BASE_LON },
    { name: "E", lat: BASE_LAT, lon: lonOffset(600) },
    { name: "L", lat: BASE_LAT, lon: west(300) },
    { name: "D", lat: BASE_LAT - 0.1, lon: BASE_LON },
  ],
  patterns: [
    { stops: [0, 1], trips: [{ times: ["08:00", "08:10"] }] },
    { stops: [2, 3, 4], trips: [{ times: ["08:20", "08:25", "08:35"] }] },
  ],
});

describe("乗車停留所の選び方", () => {
  it("同じ便に乗れるなら、乗換の徒歩が短い停留所から乗る", () => {
    const r = search(
      net,
      buildIndex(net),
      baseRequest({
        from: { type: "station", key: "K0", name: "A" },
        to: { type: "station", key: "K4", name: "D" },
        time: "07:55",
        walkLimit: { type: "distance", value: 700 },
      }),
    );
    const legs = r.itineraries[0].legs;
    const walk = legs.find((l) => l.type === "walk" && l.kind === "transfer") as WalkLeg;
    expect(walk.to.name).toBe("L");
    const second = legs.filter((l) => l.type === "transit")[1] as TransitLeg;
    expect(second.from.name).toBe("L");
    expect(r.itineraries[0].legs.at(-1)?.to.name).toBe("D");
  });
});
