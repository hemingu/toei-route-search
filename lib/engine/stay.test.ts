import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { search } from "./search";
import { baseRequest, makeNetwork } from "./testUtil";

// A → X → Z の便（遅い）と、X → Z の便（速い）。A から Z へは最初の便に乗り続ければ着く
const net = makeNetwork({
  stops: [{ name: "A" }, { name: "X" }, { name: "Z" }, { name: "W" }],
  patterns: [
    { stops: [0, 1, 2], trips: [{ times: ["08:00", "08:10", "08:40"] }] },
    { stops: [1, 2], trips: [{ times: ["08:15", "08:25"] }] },
    { stops: [2, 3], trips: [{ times: ["08:30", "08:35"] }, { times: ["08:45", "08:50"] }] },
  ],
});
const idx = buildIndex(net);
const station = (i: number) => ({ type: "station" as const, key: net.stops[i].stationKey, name: net.stops[i].name });
const rides = (r: ReturnType<typeof search>) =>
  r.itineraries[0].legs.filter((l) => l.type === "transit").map((l) => `${l.from.name}>${l.to.name}`);

describe("無駄な乗換", () => {
  it("乗っている便が降車停留所まで行くなら、後続の便に乗り換えずに乗り続ける（最短時間でも）", () => {
    const r = search(net, idx, baseRequest({ from: station(0), to: station(2), time: "07:55" }));
    expect(rides(r)).toEqual(["A>Z"]);
    expect(r.itineraries[0].arrival).toBe(8 * 3600 + 40 * 60);
    expect(r.itineraries[0].transfers).toBe(0);
  });

  it("乗り続けると次の便に間に合わないときは、まとめずに乗り換える", () => {
    const r = search(net, idx, baseRequest({ from: station(0), to: station(3), time: "07:55" }));
    // A>Z に乗り続けると 08:40 着で 08:30 発の便に乗れないので、X で乗り換えて 08:30 発に乗る
    expect(rides(r)).toEqual(["A>X", "X>Z", "Z>W"]);
    expect(r.itineraries[0].arrival).toBe(8 * 3600 + 35 * 60);
  });
});
