import { describe, expect, it } from "vitest";
import { activeServices } from "./calendar";
import { ALWAYS, BASE_LAT, hhmm, lonOffset, makeNetwork, run } from "./testUtil";
import type { TransitLeg } from "../types";

describe("基本", () => {
  const net = makeNetwork({
    stops: [{ name: "A" }, { name: "B" }, { name: "C" }],
    patterns: [
      {
        stops: [0, 1, 2],
        trips: [
          { times: ["08:00", "08:10", "08:20"] },
          { times: ["08:30", "08:40", "08:50"] },
        ],
      },
    ],
  });
  it("直通便で最早到着", () => {
    const r = run(net, { to: { type: "station", key: "K2", name: "C" } });
    expect(r.itineraries.length).toBeGreaterThanOrEqual(2);
    const it = r.itineraries[0];
    expect(it.departure).toBe(hhmm("08:00"));
    expect(it.arrival).toBe(hhmm("08:20"));
    expect(it.transfers).toBe(0);
    expect(it.legs).toHaveLength(1);
    const leg = it.legs[0] as TransitLeg;
    expect(leg.stops.map((s) => s.name)).toEqual(["A", "B", "C"]);
    expect(r.itineraries[1].departure).toBe(hhmm("08:30"));
  });
  it("見つからないとき message", () => {
    const r = run(net, { time: "23:00" });
    expect(r.itineraries).toEqual([]);
    expect(r.message).toContain("見つかりませんでした");
  });
  it("不正入力は例外", () => {
    expect(() => run(net, { modes: [] })).toThrow("交通機関");
  });
});

describe("最短時間 vs 最小乗換", () => {
  const net = makeNetwork({
    stops: [{ name: "A" }, { name: "X1" }, { name: "X2" }, { name: "D" }],
    patterns: [
      { name: "L1", stops: [0, 1], trips: [{ times: ["08:00", "08:10"] }] },
      { name: "L2", stops: [1, 2], trips: [{ times: ["08:12", "08:20"] }] },
      { name: "L3", stops: [2, 3], trips: [{ times: ["08:22", "08:30"] }] },
      { name: "SLOW", stops: [0, 3], trips: [{ times: ["08:00", "09:00"] }] },
    ],
  });
  const to = { type: "station" as const, key: "K3", name: "D" };
  it("fastest は 2 回乗換", () => {
    const it = run(net, { to, mode: "fastest" }).itineraries[0];
    expect(it.arrival).toBe(hhmm("08:30"));
    expect(it.transfers).toBe(2);
  });
  it("fewest_transfers は 0 回乗換", () => {
    const it = run(net, { to, mode: "fewest_transfers" }).itineraries[0];
    expect(it.arrival).toBe(hhmm("09:00"));
    expect(it.transfers).toBe(0);
  });
});

describe("交通機関フィルタ", () => {
  const net = makeNetwork({
    stops: [{ name: "A" }, { name: "B" }],
    patterns: [{ mode: "bus", stops: [0, 1], trips: [{ times: ["08:00", "08:20"] }] }],
  });
  it("バス不許可なら見つからない", () => {
    expect(run(net, { modes: ["subway"] }).itineraries).toHaveLength(0);
    expect(run(net, { modes: ["subway", "bus"] }).itineraries).toHaveLength(1);
  });
});

describe("徒歩上限", () => {
  const mk = (meters: number, sameKey = false) =>
    makeNetwork({
      stops: [
        { name: "A" },
        { name: "M", lat: BASE_LAT, lon: lonOffset(0) + 0.5, key: sameKey ? "X" : undefined },
        { name: "B", lat: BASE_LAT, lon: lonOffset(meters) + 0.5, key: sameKey ? "X" : undefined },
        { name: "D", lon: 140.5 },
      ],
      patterns: [
        { name: "L1", stops: [0, 1], trips: [{ times: ["08:00", "08:10"] }] },
        { name: "L2", stops: [2, 3], trips: [{ times: ["08:30", "08:40"] }] },
      ],
    });
  const to = { type: "station" as const, key: "K3", name: "D" };
  it("距離上限 400m なら 300m の徒歩乗換ができる", () => {
    const r = run(mk(300), { to, walkLimit: { type: "distance", value: 400 } });
    expect(r.itineraries).toHaveLength(1);
    const w = r.itineraries[0].legs[1];
    expect(w.type === "walk" && w.kind).toBe("transfer");
    expect(r.itineraries[0].walkDistance).toBeGreaterThan(290);
    expect(r.itineraries[0].walkDistance).toBeLessThan(310);
  });
  it("距離上限 200m だと不可", () => {
    expect(run(mk(300), { to, walkLimit: { type: "distance", value: 200 } }).itineraries).toHaveLength(0);
  });
  it("時間上限 3 分（240m）だと 390m は不可、5 分なら可", () => {
    expect(run(mk(390), { to, walkLimit: { type: "time", value: 3 } }).itineraries).toHaveLength(0);
    expect(run(mk(390), { to, walkLimit: { type: "time", value: 5 } }).itineraries).toHaveLength(1);
  });
  it("同じ駅キーなら徒歩上限 0 でも乗換できる", () => {
    const r = run(mk(300, true), { to, walkLimit: { type: "distance", value: 0 } });
    expect(r.itineraries).toHaveLength(1);
    const w = r.itineraries[0].legs[1];
    expect(w.type === "walk" && w.kind).toBe("station");
  });
});

describe("前日からの便", () => {
  const net = makeNetwork({
    stops: [{ name: "A" }, { name: "B" }],
    patterns: [{ stops: [0, 1], trips: [{ times: ["25:10", "25:30"] }] }],
    services: [{ ...ALWAYS, id: "S", days: [0, 0, 0, 0, 0, 0, 0], added: ["20260105"] }],
  });
  it("翌日 01:00 に 25:10 発が見つかる", () => {
    const r = run(net, { date: "2026-01-06", time: "01:00" });
    expect(r.itineraries).toHaveLength(1);
    expect(r.itineraries[0].departure).toBe(hhmm("01:10"));
    expect(r.itineraries[0].arrival).toBe(hhmm("01:30"));
  });
  it("当日は 25:10 のまま", () => {
    const r = run(net, { date: "2026-01-05", time: "23:00" });
    expect(r.itineraries[0].departure).toBe(hhmm("25:10"));
  });
  it("運行しない日は見つからない", () => {
    expect(run(net, { date: "2026-01-07", time: "01:00" }).itineraries).toHaveLength(0);
  });
});

describe("カレンダー", () => {
  const net = makeNetwork({
    stops: [{ name: "A" }],
    patterns: [],
    services: [
      {
        id: "wd",
        days: [1, 1, 1, 1, 1, 0, 0],
        start: "20260101",
        end: "20260131",
        added: ["20260110"],
        removed: ["20260106"],
      },
    ],
  });
  it("平日・土日・追加・除外", () => {
    expect(activeServices(net, "20260105")[0]).toBe(1); // 月
    expect(activeServices(net, "20260106")[0]).toBe(0); // 除外
    expect(activeServices(net, "20260109")[0]).toBe(1); // 金
    expect(activeServices(net, "20260110")[0]).toBe(1); // 土（追加）
    expect(activeServices(net, "20260111")[0]).toBe(0); // 日
    expect(activeServices(net, "20260202")[0]).toBe(0); // 期間外
  });
});

describe("到着時刻指定", () => {
  const times: { times: string[] }[] = [];
  for (let m = 7 * 60; m <= 10 * 60; m += 10) {
    const f = (x: number) => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
    times.push({ times: [f(m), f(m + 15)] });
  }
  const net = makeNetwork({
    stops: [{ name: "A" }, { name: "B" }],
    patterns: [{ stops: [0, 1], trips: times }],
  });
  it("締切 09:00 に間に合う最も遅い出発が先頭", () => {
    const r = run(net, { timeType: "arrive", time: "09:00" });
    expect(r.itineraries).toHaveLength(4);
    expect(r.itineraries.map((i) => i.departure)).toEqual(
      ["08:40", "08:30", "08:20", "08:10"].map(hhmm),
    );
    expect(r.itineraries[0].arrival).toBe(hhmm("08:55"));
  });
});

describe("地点指定", () => {
  const net = makeNetwork({
    stops: [
      { name: "A", lat: BASE_LAT, lon: lonOffset(0) },
      { name: "B", lat: BASE_LAT, lon: lonOffset(0) + 0.5 },
    ],
    patterns: [{ stops: [0, 1], trips: [{ times: ["08:00", "08:20"] }] }],
  });
  it("アクセス・イグレス徒歩が付く", () => {
    const r = run(net, {
      from: { type: "point", lat: BASE_LAT, lon: lonOffset(0) - (lonOffset(200) - lonOffset(0)), name: "出発" },
      to: { type: "point", lat: BASE_LAT, lon: lonOffset(0) + 0.5 + (lonOffset(200) - lonOffset(0)), name: "到着" },
    });
    expect(r.itineraries).toHaveLength(1);
    const it = r.itineraries[0];
    expect(it.legs.map((l) => (l.type === "walk" ? l.kind : "transit"))).toEqual(["access", "transit", "egress"]);
    const sec = it.legs[0].arrival - it.legs[0].departure;
    expect(sec).toBeGreaterThanOrEqual(149);
    expect(sec).toBeLessThanOrEqual(151);
    expect(it.legs[0].arrival).toBe(hhmm("08:00"));
    expect(it.departure).toBe(hhmm("08:00") - sec);
    expect(it.arrival).toBe(hhmm("08:20") + sec);
    expect(it.walkDistance).toBeGreaterThan(390);
  });
});
