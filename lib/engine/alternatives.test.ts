import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { search } from "./search";
import type { TransitLeg } from "../types";
import { baseRequest, makeNetwork } from "./testUtil";

// A → B の間を、系統 L0（A→B）・L1（A→X→B、途中に停留所あり）・L2（A2→B。A2 は A と同じグループの別のりば）が走る。
// L3（B→A の逆方向）と L4（A→X のみ。B に行かない）は前後の便に入らない。
const net = makeNetwork({
  stops: [
    { name: "A", key: "A" },
    { name: "B" },
    { name: "X" },
    { name: "A（②のりば）", key: "A" },
  ],
  patterns: [
    { name: "L0", mode: "bus", stops: [0, 1], trips: [{ times: ["08:00", "08:20"] }, { times: ["08:30", "08:50"] }] },
    { name: "L1", mode: "bus", stops: [0, 2, 1], trips: [{ times: ["07:50", "08:00", "08:15"] }, { times: ["08:10", "08:20", "08:35"] }] },
    { name: "L2", mode: "bus", stops: [3, 1], trips: [{ times: ["08:05", "08:22"] }] },
    { name: "L3", mode: "bus", stops: [1, 0], trips: [{ times: ["08:02", "08:20"] }] },
    { name: "L4", mode: "bus", stops: [0, 2], trips: [{ times: ["08:03", "08:13"] }] },
  ],
});
const idx = buildIndex(net);

describe("前後の便", () => {
  it("乗車停留所のグループから降車停留所まで行ける便を、系統に関係なく発車順に並べる", () => {
    const r = search(
      net,
      idx,
      baseRequest({
        from: { type: "station", key: "A", name: "A" },
        to: { type: "station", key: net.stops[1].stationKey, name: "B" },
        time: "07:58",
      }),
    );
    const leg = r.itineraries[0].legs.find((l): l is TransitLeg => l.type === "transit")!;
    expect(leg.routeName).toBe("L0");
    const alts = leg.alternatives!;
    expect(alts.map((a) => `${a.routeName}@${a.departure / 60}`)).toEqual([
      "L1@470", // 07:50
      "L0@480", // 08:00（この便）
      "L2@485", // 08:05（別のりばから）
      "L1@490", // 08:10
      "L0@510", // 08:30
    ]);
    expect(alts[1].current).toBe(true);
    expect(alts.filter((a) => a.current)).toHaveLength(1);
    expect(alts[2].from).toBe("A（②のりば）");
    expect(alts[3].arrival).toBe(8 * 3600 + 35 * 60);
  });
});
