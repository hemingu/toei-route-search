import { describe, expect, it } from "vitest";
import { buildIndex } from "./index";
import { applyRealtime } from "./realtime";
import { search } from "./search";
import { baseRequest, hhmm, makeNetwork } from "./testUtil";
import type { TransitLeg, TripRealtime } from "../types";

// A → B → C の路線と、B で乗り換える B → D の路線
const net = makeNetwork({
  stops: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }],
  patterns: [
    {
      stops: [0, 1, 2],
      trips: [
        { times: ["08:00", "08:10", "08:20"] }, // P0T0
        { times: ["08:15", "08:25", "08:35"] }, // P0T1
      ],
    },
    { stops: [1, 3], trips: [{ times: ["08:12", "08:30"] }, { times: ["08:40", "08:58"] }] },
  ],
});
const idx = buildIndex(net);
const DATE = "20260105";
const req = (over = {}) =>
  baseRequest({ to: { type: "station", key: "K2", name: "C" }, date: "2026-01-05", time: "07:50", ...over });

const rt = (o: Partial<TripRealtime>): TripRealtime => ({
  tripId: "P0T0",
  date: DATE,
  delay: 0,
  fromPos: 0,
  source: "train",
  ...o,
});

describe("リアルタイム反映", () => {
  it("遅延した便の時刻がずれ、leg に delay が付く", () => {
    const r = applyRealtime(net, idx, [rt({ delay: 300, fromPos: 1 })]);
    expect(r.applied).toBe(1);
    const res = search(r.net, r.idx, req());
    const it0 = res.itineraries[0];
    const leg = it0.legs[0] as TransitLeg;
    expect(leg.departure).toBe(hhmm("08:00")); // 遅延は fromPos=1 以降
    expect(leg.arrival).toBe(hhmm("08:25"));
    expect(leg.delay).toBe(300);
    expect(leg.delaySource).toBe("train");
  });

  it("遅延で乗り継ぎができなくなる", () => {
    const toD = req({ to: { type: "station", key: "K3", name: "D" } });
    const before = search(net, idx, toD).itineraries[0];
    expect(before.arrival).toBe(hhmm("08:30"));
    const r = applyRealtime(net, idx, [rt({ delay: 180, fromPos: 1 })]); // B 着 08:13 → 08:12 発に間に合わない
    const after = search(r.net, r.idx, toD).itineraries[0];
    expect(after.arrival).toBe(hhmm("08:58"));
  });

  it("運休した便は使われない", () => {
    const r = applyRealtime(net, idx, [rt({ canceled: true })]);
    const res = search(r.net, r.idx, req());
    expect(res.itineraries[0].departure).toBe(hhmm("08:15"));
  });

  it("別の運行日には影響しない", () => {
    const r = applyRealtime(net, idx, [rt({ delay: 600, fromPos: 0, date: "20260106" })]);
    const res = search(r.net, r.idx, req());
    const leg = res.itineraries[0].legs[0] as TransitLeg;
    expect(leg.departure).toBe(hhmm("08:00"));
    expect(leg.delay).toBeUndefined();
  });

  it("遅延 0 や未知の便は無視し、元のネットワークを変更しない", () => {
    const r = applyRealtime(net, idx, [rt({ delay: 0 }), rt({ tripId: "nope", delay: 600 })]);
    expect(r.applied).toBe(0);
    expect(r.net).toBe(net);
    applyRealtime(net, idx, [rt({ delay: 600 })]);
    expect(net.patterns[0].trips[0].times[0]).toBe(hhmm("08:00"));
    expect(net.patterns.length).toBe(2);
  });
});
