import { describe, expect, it } from "vitest";
import type { Network } from "../types";
import { busRealtime, busTrips, MIN_DELAY, midnightOf, parseAlerts, trainRealtime, trainTrips, type FeedLike } from "./delays";
import { computeSnapshot, getRealtimeSnapshot } from "./feeds";

const MID = midnightOf("20261127");

function mkNet(busBase = 36000): Network {
  const stop = (id: string, lat: number, mode: "subway" | "bus") => ({
    id, name: id, lat, lon: 139.7, mode, stationKey: id,
  });
  return {
    generatedAt: "",
    feeds: [],
    stops: [
      stop("T:a", 35.0, "subway"), stop("T:b", 35.01, "subway"), stop("T:c", 35.02, "subway"),
      stop("B:1", 35.0, "bus"), stop("B:2", 35.01, "bus"), stop("B:3", 35.02, "bus"),
    ],
    routes: [
      { id: "T:1", name: "浅草線", mode: "subway", color: "#000", textColor: "#fff" },
      { id: "B:X", name: "都01", mode: "bus", color: "#000", textColor: "#fff" },
    ],
    patterns: [
      {
        route: 0, headsign: "A", stops: [0, 1, 2],
        trips: [{ id: "T:X1", service: 0, times: [36000, 36000, 36300, 36360, 36600, 36600] }],
      },
      {
        route: 1, headsign: "B", stops: [3, 4, 5],
        trips: [{ id: "B:Y1", service: 0, times: [busBase, busBase, busBase + 600, busBase + 660, busBase + 1200, busBase + 1200] }],
      },
    ],
    services: [], stations: [], shapes: [],
  };
}

const tu = (stus: object[], extra: object = {}): FeedLike => ({
  entity: [{ id: "1", tripUpdate: { trip: { tripId: "X1", startDate: "20261127", ...extra }, stopTimeUpdate: stus } }],
});
const veh = (v: object): FeedLike => ({ entity: [{ id: "1", vehicle: { trip: { tripId: "X1" }, ...v } }] });
const t = (sec: number) => ({ time: MID + sec });

describe("trainTrips", () => {
  const net = mkNet();
  const stus = [
    { stopSequence: 1, arrival: t(36000), departure: t(36000) },
    { stopSequence: 2, arrival: t(36300 + 200), departure: t(36360 + 300) },
    { stopSequence: 3, arrival: t(36600), departure: t(36600) },
  ];
  it("IN_TRANSIT_TO: 直前に通過した駅の発車遅延", () => {
    const r = trainTrips(net, tu(stus), veh({ currentStopSequence: 3, currentStatus: 2 }), MID + 36500);
    expect(r).toEqual([{ tripId: "T:X1", date: "20261127", delay: 300, fromPos: 2, source: "train" }]);
  });
  it("STOPPED_AT: 到着遅延と fromPos=その駅", () => {
    const r = trainTrips(net, tu(stus), veh({ currentStopSequence: 2, currentStatus: 1 }), MID + 36400);
    expect(r).toEqual([{ tripId: "T:X1", date: "20261127", delay: 200, fromPos: 1, source: "train" }]);
  });
  it("車両なしは現在時刻以前の最後の更新を使う", () => {
    const r = trainTrips(net, tu([...stus.slice(0, 2), { stopSequence: 3, arrival: t(36900), departure: t(36900) }]), {}, MID + 36700);
    expect(r[0]).toMatchObject({ delay: 300, fromPos: 2 });
  });
  it("遅延なしは出力しない", () => {
    const ok = [{ stopSequence: 1, arrival: t(36000), departure: t(36000 + MIN_DELAY - 1) }];
    expect(trainTrips(net, tu(ok), veh({ currentStopSequence: 2, currentStatus: 2 }), MID + 36100)).toEqual([]);
  });
  it("運休", () => {
    const r = trainTrips(net, tu([], { scheduleRelationship: 3 }), {}, MID);
    expect(r).toEqual([{ tripId: "T:X1", date: "20261127", delay: 0, fromPos: 0, canceled: true, source: "train" }]);
  });
  it("未知の便はスキップ", () => {
    const f: FeedLike = { entity: [{ id: "9", tripUpdate: { trip: { tripId: "ZZ", startDate: "20261127" }, stopTimeUpdate: [] } }] };
    expect(trainTrips(net, f, {}, MID)).toEqual([]);
  });
});

const bus = (v: object): FeedLike => ({ entity: [{ id: "b", vehicle: { trip: { tripId: "Y1" }, ...v } }] });

describe("busTrips", () => {
  it("区間の位置で補間して遅延を推定", () => {
    const net = mkNet();
    // stop B:1 -> B:2 の中間 → 期待 36000+300
    const ts = MID + 36300 + 240;
    const r2 = busTrips(net, bus({
      stopId: "2", currentStopSequence: 2, timestamp: ts, position: { latitude: 35.005, longitude: 139.7 },
    }), ts);
    expect(r2).toHaveLength(1);
    expect(r2[0]).toMatchObject({ tripId: "B:Y1", date: "20261127", fromPos: 1, source: "bus" });
    expect(Math.abs(r2[0].delay - 240)).toBeLessThanOrEqual(2);
  });
  it("STOPPED_AT は到着時刻と比較", () => {
    const net = mkNet();
    const ts = MID + 36600 + 180;
    const r = busTrips(net, bus({ currentStopSequence: 2, currentStatus: 1, timestamp: ts }), ts);
    expect(r[0]).toMatchObject({ delay: 180, fromPos: 1 });
  });
  it("古いタイムスタンプはスキップ", () => {
    const net = mkNet();
    const ts = MID + 36600 + 300;
    expect(busTrips(net, bus({ currentStopSequence: 2, currentStatus: 1, timestamp: ts }), ts + 601)).toEqual([]);
  });
  it("日付またぎは前日のサービス日を選ぶ", () => {
    const net = mkNet(86000); // 24:00 前後の便
    const ts = MID + 86600 + 180; // 翌日 00:03 台
    const r = busTrips(net, bus({ currentStopSequence: 2, currentStatus: 1, timestamp: ts }), ts);
    expect(r).toHaveLength(1);
    expect(r[0].date).toBe("20261127");
    expect(r[0].delay).toBe(180);
  });

  describe("大きな遅延", () => {
    const always = { id: "all", days: [1, 1, 1, 1, 1, 1, 1], start: "20200101", end: "20991231", added: [], removed: [] };
    /** Y1（10:00 発）に加えて、offsets 秒後に出る同じ系統の便を足す */
    const withTrips = (offsets: number[]) => {
      const net = mkNet();
      net.services = [always];
      const p = net.patterns[1];
      for (const o of offsets) {
        const b = 36000 + o;
        p.trips.push({ id: `B:Y${o}`, service: 0, times: [b, b, b + 600, b + 660, b + 1200, b + 1200] });
      }
      return net;
    };
    const stoppedAt2 = (net: Network, delay: number) => {
      const ts = MID + 36600 + delay;
      return busTrips(net, bus({ currentStopSequence: 2, currentStatus: 1, timestamp: ts }), ts);
    };

    it("ほかの便では説明がつかない 30 分遅れは反映する", () => {
      expect(stoppedAt2(withTrips([]), 1800)[0]).toMatchObject({ delay: 1800 });
      // 次の便が 60 分後なら、30 分遅れを次の便の 30 分早着とは取り違えない
      expect(stoppedAt2(withTrips([3600]), 1800)[0]).toMatchObject({ delay: 1800 });
    });
    it("別の便の時刻でも説明がつく 30 分遅れは、便 ID の割り当て間違いを疑って反映しない", () => {
      // 25 分後の便なら 5 分遅れとも読める
      expect(stoppedAt2(withTrips([1500]), 1800)).toEqual([]);
    });
    it("20 分以下なら別の便で説明がついても反映する", () => {
      expect(stoppedAt2(withTrips([900]), 1080)[0]).toMatchObject({ delay: 1080 });
    });
    it("60 分を超える推定は反映しない", () => {
      expect(stoppedAt2(withTrips([]), 3700)).toEqual([]);
    });
  });
});

describe("車両の位置", () => {
  it("バス：遅延がなくても位置を出す（停車中は停留所、走行中は車両の座標）", () => {
    const net = mkNet();
    const ts = MID + 36600;
    const r = busRealtime(net, bus({ currentStopSequence: 2, currentStatus: 1, timestamp: ts }), ts);
    expect(r.trips).toEqual([]);
    expect(r.vehicles).toEqual([
      { tripId: "B:Y1", pos: 1, stopped: true, f: 1, lat: 35.01, lon: 139.7, source: "bus", timestamp: ts },
    ]);
    const m = busRealtime(net, bus({
      stopId: "2", currentStopSequence: 2, timestamp: ts, position: { latitude: 35.005, longitude: 139.701 },
    }), ts).vehicles[0];
    expect(m).toMatchObject({ pos: 1, stopped: false, lat: 35.005, lon: 139.701 });
    expect(m.f).toBeCloseTo(0.5, 1);
  });
  it("バス：便の取り違えが疑われるときは位置も出さない", () => {
    const net = mkNet();
    net.services = [{ id: "all", days: [1, 1, 1, 1, 1, 1, 1], start: "20200101", end: "20991231", added: [], removed: [] }];
    net.patterns[1].trips.push({ id: "B:Y2", service: 0, times: [37500, 37500, 38100, 38160, 38700, 38700] });
    const ts = MID + 36600 + 1800;
    expect(busRealtime(net, bus({ currentStopSequence: 2, currentStatus: 1, timestamp: ts }), ts).vehicles).toEqual([]);
  });
  it("鉄道：駅間の位置は時刻表と遅延から見積もる", () => {
    const net = mkNet();
    // b（36360 発）→ c（36600 着）の途中。遅延なしで 36480 なら半分
    const r = trainRealtime(net, {}, veh({ currentStopSequence: 3, currentStatus: 2, trip: { tripId: "X1", startDate: "20261127" } }), MID + 36480);
    expect(r.vehicles).toHaveLength(1);
    expect(r.vehicles[0]).toMatchObject({ tripId: "T:X1", pos: 2, stopped: false, source: "train" });
    expect(r.vehicles[0].f).toBeCloseTo(0.5, 2);
    expect(r.vehicles[0].lat).toBeCloseTo(35.015, 4);
    const st = trainRealtime(net, {}, veh({ currentStopSequence: 2, currentStatus: 1 }), MID + 36400).vehicles[0];
    expect(st).toMatchObject({ pos: 1, stopped: true, lat: 35.01 });
  });
});

describe("parseAlerts", () => {
  const net = mkNet();
  const feed: FeedLike = {
    entity: [
      {
        id: "a",
        alert: {
          activePeriod: [{ start: 100, end: 200 }],
          informedEntity: [{ routeId: "1" }, { routeId: "1" }, { trip: { tripId: "Y1" } }],
          effect: 1,
          headerText: { translation: [{ text: "en", language: "en" }, { text: "運転見合わせ", language: "ja" }] },
          descriptionText: { translation: [{ text: "desc", language: "en" }] },
        },
      },
      { id: "b", alert: { activePeriod: [{ start: 1000, end: 2000 }], headerText: { translation: [] } } },
      { id: "c", alert: { headerText: { translation: [{ text: "全体" }] }, effect: "DETOUR" } },
    ],
  };
  it("有効期間・翻訳・路線マッピング", () => {
    const r = parseAlerts(net, feed, 150);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ header: "運転見合わせ", description: "desc", routes: ["浅草線", "都01"], effect: "NO_SERVICE" });
    expect(r[1]).toEqual({ header: "全体", description: "", routes: [], effect: "DETOUR" });
  });
});

describe("snapshot", () => {
  it("取得失敗は errors に記録", async () => {
    const net = mkNet();
    const snap = await getRealtimeSnapshot(net, async (n) => {
      if (n === "busVehicle") throw new Error("x");
      return {};
    });
    expect(snap.errors).toEqual(["busVehicle"]);
    expect(computeSnapshot(net, {}, [], 0).trips).toEqual([]);
  });
});
