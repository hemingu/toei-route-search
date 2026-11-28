import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { search } from "./search";
import { BASE_LAT, baseRequest, lonOffset, makeNetwork } from "./testUtil";

// A → X（路線1、途中停留所）→ Y（終点）。目的地は Y の近く（300m）、X からは 900m。
// X で降りて Y まで徒歩乗換（600m）し、さらに目的地まで歩く、という経路は認めない。
const net = makeNetwork({
  stops: [
    { name: "A" },
    { name: "X", lat: BASE_LAT, lon: lonOffset(0) + 0.1 },
    { name: "Y", lat: BASE_LAT, lon: lonOffset(600) + 0.1 },
  ],
  patterns: [{ stops: [0, 1, 2], trips: [{ times: ["08:00", "08:10", "08:30"] }] }],
});
const idx = buildIndex(net);
const dest = { type: "point" as const, lat: BASE_LAT, lon: lonOffset(900) + 0.1, name: "目的地" };

describe("目的地への徒歩", () => {
  it("徒歩乗換のあとに目的地への徒歩を続けない", () => {
    const r = search(
      net,
      idx,
      baseRequest({ to: dest, accessLimit: 400, walkLimit: { type: "distance", value: 1000 } }),
    );
    const it0 = r.itineraries[0];
    expect(it0).toBeDefined();
    // 終点 Y まで乗り、Y から目的地へ歩く
    const kinds = it0.legs.map((l) => (l.type === "walk" ? l.kind : "transit"));
    expect(kinds).toEqual(["transit", "egress"]);
    expect(it0.legs[0].to.name).toBe("Y");
    expect(it0.walkDistance).toBeLessThanOrEqual(400);
  });

  it("最寄り停留所までの徒歩上限を超える停留所しかなければ見つからない", () => {
    const r = search(net, idx, baseRequest({ to: dest, accessLimit: 200 }));
    expect(r.itineraries).toEqual([]);
  });

  it("道のりが渡されればそれを使い、道に結びつけられない停留所は直線距離×1.3 で見積もる", () => {
    // Y までの道のりは 350m（直線 300m）、X は道に結びつけられない（NaN）
    const walk = {
      distancesFrom: (_lat: number, _lon: number, targets: { lat: number; lon: number }[]) =>
        Float64Array.from(targets.map((t) => (t.lon > lonOffset(500) + 0.1 ? 350 : NaN))),
    };
    const r = search(net, idx, baseRequest({ to: dest, accessLimit: 400 }), { walk });
    const eg = r.itineraries[0].legs.at(-1)!;
    expect(eg.type === "walk" && eg.kind).toBe("egress");
    expect(eg.type === "walk" && eg.distance).toBe(350);
    // 道のりが上限を超えれば使えない
    const r2 = search(net, idx, baseRequest({ to: dest, accessLimit: 340 }), { walk });
    expect(r2.itineraries).toEqual([]);
  });
});
