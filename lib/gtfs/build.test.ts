import { describe, expect, it } from "vitest";
import { buildNetwork } from "./build";
import { parseTime, type GtfsFeed } from "./parse";

const empty = (): GtfsFeed => ({
  stops: [],
  routes: [],
  trips: [],
  stop_times: [],
  calendar: [],
  calendar_dates: [],
  shapes: [],
  feed_info: [],
});

const stop = (id: string, name: string, lat: number, lon: number, extra = {}) => ({
  stop_id: id,
  stop_name: name,
  stop_lat: String(lat),
  stop_lon: String(lon),
  location_type: "0",
  parent_station: "",
  stop_code: "",
  ...extra,
});
const st = (trip: string, seq: number, a: string, d: string, stopId: string) => ({
  trip_id: trip,
  stop_sequence: String(seq),
  arrival_time: a,
  departure_time: d,
  stop_id: stopId,
});
const cal = (id: string) => ({
  service_id: id,
  monday: "1",
  tuesday: "1",
  wednesday: "1",
  thursday: "1",
  friday: "1",
  saturday: "0",
  sunday: "0",
  start_date: "20260101",
  end_date: "20261231",
});

function makeFeeds() {
  const rail = empty();
  rail.routes = [
    { route_id: "1", route_long_name: "浅草線", route_type: "1", route_color: "ff535f" },
    { route_id: "2", route_long_name: "大江戸線", route_type: "1", route_color: "" },
    { route_id: "5", route_long_name: "日暮里・舎人ライナー", route_type: "2" },
    { route_id: "6", route_long_name: "東京さくらトラム（都電荒川線）", route_type: "0" },
  ];
  rail.stops = [
    stop("109", "大門", 35.656, 139.755),
    stop("421", "大門", 35.6565, 139.7545), // 同名・近い
    stop("200", "大門", 35.9, 139.9), // 同名・遠い
    stop("504", "熊野前", 35.75, 139.77),
    stop("609", "熊野前", 35.7502, 139.7701),
    stop("999", "未使用", 35.0, 139.0),
  ];
  rail.trips = [
    { route_id: "1", service_id: "0", trip_id: "a1", trip_headsign: "" },
    { route_id: "2", service_id: "0", trip_id: "b1", trip_headsign: "終点" },
    { route_id: "5", service_id: "0", trip_id: "n1", trip_headsign: "" },
    { route_id: "6", service_id: "0", trip_id: "s1", trip_headsign: "" },
    { route_id: "1", service_id: "late", trip_id: "late1", trip_headsign: "" },
    { route_id: "1", service_id: "0", trip_id: "x1", trip_headsign: "" }, // 追い越される各停
    { route_id: "1", service_id: "0", trip_id: "x2", trip_headsign: "" }, // 追い越す快速
  ];
  rail.stop_times = [
    st("a1", 1, "08:00:00", "08:00:00", "109"),
    st("a1", 2, "08:05:00", "08:05:00", "200"),
    st("b1", 1, "08:00:00", "08:00:00", "421"),
    st("b1", 2, "08:05:00", "08:05:00", "200"),
    st("n1", 1, "08:00:00", "08:00:00", "504"),
    st("n1", 2, "08:03:00", "08:03:00", "109"),
    st("s1", 1, "08:00:00", "08:00:00", "609"),
    st("s1", 2, "08:03:00", "08:03:00", "109"),
    st("late1", 1, "24:50:00", "24:50:00", "109"),
    st("late1", 2, "25:10:00", "25:12:00", "200"),
    // x1(各停): 10:00 -> 10:30 / x2(快速): 10:05 -> 10:20
    st("x1", 1, "10:00:00", "10:00:00", "504"),
    st("x1", 2, "10:30:00", "10:30:00", "421"),
    st("x2", 1, "10:05:00", "10:05:00", "504"),
    st("x2", 2, "10:20:00", "10:20:00", "421"),
  ];
  rail.calendar = [cal("0")];
  rail.calendar_dates = [
    { service_id: "0", date: "20260504", exception_type: "2" },
    { service_id: "late", date: "20260505", exception_type: "1" },
    { service_id: "late", date: "20260503", exception_type: "1" },
  ];
  rail.feed_info = [{ feed_version: "v1", feed_start_date: "20260101", feed_end_date: "20261231" }];

  const bus = empty();
  bus.routes = [{ route_id: "003", route_short_name: "市０１", route_color: "B779B7", route_text_color: "FAF6FB" }];
  bus.stops = [
    { ...stop("0001", "愛育", 35.65, 139.72), location_type: "1" },
    stop("0001-01", "愛育", 35.65, 139.72, { parent_station: "0001" }),
    stop("0001-02", "愛育", 35.6501, 139.7201, { parent_station: "0001" }),
    stop("0002-01", "豊洲", 35.66, 139.75),
  ];
  bus.trips = [
    { route_id: "003", service_id: "01", trip_id: "t1", trip_headsign: "豊洲", shape_id: "sh1" },
    { route_id: "003", service_id: "01", trip_id: "t2", trip_headsign: "豊洲", shape_id: "sh1" },
  ];
  bus.stop_times = [
    st("t1", 2, "09:10:00", "09:10:00", "0002-01"),
    st("t1", 1, "09:00:00", "09:00:00", "0001-01"),
    st("t2", 1, "09:20:00", "09:20:00", "0001-01"),
    st("t2", 2, "09:30:00", "09:30:00", "0002-01"),
  ];
  bus.shapes = [
    { shape_id: "sh1", shape_pt_lat: "35.660000", shape_pt_lon: "139.750000", shape_pt_sequence: "2" },
    { shape_id: "sh1", shape_pt_lat: "35.6500001", shape_pt_lon: "139.7200001", shape_pt_sequence: "1" },
  ];
  bus.calendar = [cal("01")];
  return buildNetwork(rail, bus);
}

describe("parseTime", () => {
  it("24時超を秒に変換する", () => {
    expect(parseTime("08:05:30")).toBe(8 * 3600 + 5 * 60 + 30);
    expect(parseTime("25:10:00")).toBe(25 * 3600 + 600);
    expect(parseTime("")).toBeNull();
  });
});

describe("buildNetwork", () => {
  const net = makeFeeds();

  it("ID に接頭辞を付け、未使用の停留所・親駅を除外する", () => {
    const ids = net.stops.map((s) => s.id);
    expect(ids).toContain("T:109");
    expect(ids).toContain("B:0001-01");
    expect(ids).not.toContain("T:999");
    expect(ids).not.toContain("B:0001");
    expect(ids).not.toContain("B:0001-02"); // 停車しない標柱
    expect(net.routes.map((r) => r.id)).toEqual(["T:1", "T:2", "T:5", "T:6", "B:003"]);
    expect(net.patterns.flatMap((p) => p.trips.map((t) => t.id))).toContain("B:t1");
  });

  it("路線の種別と色", () => {
    const by = Object.fromEntries(net.routes.map((r) => [r.id, r]));
    expect(by["T:1"].mode).toBe("subway");
    expect(by["T:1"].color).toBe("#FF535F");
    expect(by["T:5"].mode).toBe("nippori_toneri");
    expect(by["T:6"].mode).toBe("toden");
    expect(by["T:5"].color).toMatch(/^#[0-9A-F]{6}$/);
    expect(by["T:5"].textColor).toBe("#FFFFFF");
    expect(by["B:003"].mode).toBe("bus");
  });

  it("鉄道の stationKey は同名かつ 500m 以内でまとめる", () => {
    const key = (id: string) => net.stops.find((s) => s.id === id)!.stationKey;
    expect(key("T:109")).toBe("R:大門");
    expect(key("T:421")).toBe("R:大門");
    expect(key("T:200")).toBe("R:大門#2");
    const daimon = net.stations.find((s) => s.key === "R:大門")!;
    expect(daimon.stops).toHaveLength(2);
    expect(daimon.detail.startsWith("浅草線／大江戸線")).toBe(true);
    const kuma = net.stations.find((s) => s.key === "R:熊野前")!;
    expect(kuma.modes.sort()).toEqual(["nippori_toneri", "toden"]);
  });

  it("バスは parent_station でまとめる", () => {
    const s = net.stations.find((x) => x.key === "B:0001")!;
    expect(s.kind).toBe("bus");
    expect(s.detail).toBe("市０１");
    expect(s.name).toBe("愛育");
  });

  it("同じ停留所列の便は 1 パターンにまとまり、始発順に並ぶ", () => {
    const bp = net.patterns.filter((p) => net.routes[p.route].id === "B:003");
    expect(bp).toHaveLength(1);
    expect(bp[0].trips.map((t) => t.id)).toEqual(["B:t1", "B:t2"]);
    expect(bp[0].trips[0].times).toEqual([32400, 32400, 33000, 33000]);
    expect(bp[0].headsign).toBe("豊洲");
    expect(bp[0].shape).toBe(0);
    // shape は seq 順・5 桁丸め
    expect(net.shapes[0]).toEqual([
      [139.72, 35.65],
      [139.75, 35.66],
    ]);
  });

  it("追い越しがあるとパターンを分割する", () => {
    const ps = net.patterns.filter((p) => p.trips.some((t) => t.id === "T:x1" || t.id === "T:x2"));
    expect(ps).toHaveLength(2);
    for (const p of ps) expect(p.trips).toHaveLength(1);
    // 追い越しのない便は分割されない
    const p1 = net.patterns.filter((p) => p.trips.some((t) => t.id === "T:a1"));
    expect(p1).toHaveLength(1);
  });

  it("全パターンで各停留所の時刻が便順に単調", () => {
    for (const p of net.patterns) {
      for (let i = 1; i < p.trips.length; i++) {
        p.trips[i].times.forEach((v, k) => expect(v).toBeGreaterThanOrEqual(p.trips[i - 1].times[k]));
      }
    }
  });

  it("headsign が空なら終点名", () => {
    const p = net.patterns.find((x) => x.trips[0].id === "T:a1")!;
    expect(p.headsign).toBe("大門");
  });

  it("24 時超の時刻と calendar_dates のみのサービス", () => {
    const late = net.patterns.flatMap((p) => p.trips).find((t) => t.id === "T:late1")!;
    expect(late.times).toEqual([24 * 3600 + 3000, 24 * 3600 + 3000, 25 * 3600 + 600, 25 * 3600 + 720]);
    const svc = net.services.find((s) => s.id === "T:late")!;
    expect(svc.days).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(svc.added).toEqual(["20260505", "20260503"]);
    expect(svc.start).toBe("20260503");
    expect(svc.end).toBe("20260505");
    expect(net.patterns.flatMap((p) => p.trips).find((t) => t.id === "T:late1")!.service).toBe(
      net.services.indexOf(svc),
    );
  });

  it("calendar の曜日・除外日", () => {
    const s = net.services.find((x) => x.id === "T:0")!;
    expect(s.days).toEqual([1, 1, 1, 1, 1, 0, 0]);
    expect(s.removed).toEqual(["20260504"]);
    expect(s.start).toBe("20260101");
  });

  it("feeds", () => {
    expect(net.feeds.map((f) => f.name)).toEqual(["鉄道", "バス"]);
    expect(net.feeds[0].version).toBe("v1");
  });
});

describe("同じ停留所の別のりば（バス）", () => {
  // 池袋駅東口 と 池袋駅東口（⑩のりば）：近いのでまとめる。千石一丁目 の読み違い（遠い別の場所）はまとめない
  const bus = empty();
  bus.routes = [{ route_id: "r", route_short_name: "草６４", route_color: "", route_text_color: "" }];
  bus.stops = [
    { ...stop("P1", "池袋駅東口", 35.7302, 139.713), location_type: "1" },
    stop("P1-01", "池袋駅東口", 35.7302, 139.713, { parent_station: "P1" }),
    { ...stop("P2", "池袋駅東口（⑩のりば）", 35.7315, 139.7141), location_type: "1" },
    stop("P2-01", "池袋駅東口（⑩のりば）", 35.7315, 139.7141, { parent_station: "P2" }),
    { ...stop("S1", "千石一丁目(せんごくいっちょうめ（ぶんきょうく）)", 35.73, 139.745), location_type: "1" },
    stop("S1-01", "千石一丁目(せんごくいっちょうめ（ぶんきょうく）)", 35.73, 139.745, { parent_station: "S1" }),
    { ...stop("S2", "千石一丁目(せんごくいっちょうめ（こうとうく）)", 35.68, 139.81), location_type: "1" },
    stop("S2-01", "千石一丁目(せんごくいっちょうめ（こうとうく）)", 35.68, 139.81, { parent_station: "S2" }),
  ];
  bus.trips = [{ route_id: "r", service_id: "01", trip_id: "t", trip_headsign: "", shape_id: "" }];
  bus.stop_times = [
    st("t", 1, "09:00:00", "09:00:00", "P1-01"),
    st("t", 2, "09:00:00", "09:00:00", "P2-01"),
    st("t", 3, "09:10:00", "09:10:00", "S1-01"),
    st("t", 4, "09:30:00", "09:30:00", "S2-01"),
  ];
  bus.calendar = [cal("01")];
  const net = buildNetwork(empty(), bus);
  const key = (id: string) => net.stops.find((s) => s.id === id)!.stationKey;

  it("末尾の（…）だけが違う近くの停留所を 1 つの停留所グループにまとめ、括弧のない方の名前とキーを使う", () => {
    expect(key("B:P2-01")).toBe("B:P1");
    const g = net.stations.find((s) => s.key === "B:P1")!;
    expect(g.name).toBe("池袋駅東口");
    expect(g.stops).toHaveLength(2);
    expect(net.stations.some((s) => s.key === "B:P2")).toBe(false);
  });

  it("同じ名前でも遠い別の場所はまとめない", () => {
    expect(key("B:S1-01")).not.toBe(key("B:S2-01"));
  });
});
