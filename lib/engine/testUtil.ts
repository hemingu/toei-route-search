// テスト用の小さな合成 Network を作るヘルパー
import type { Mode, Network, NetService, SearchRequest, StationGroup } from "../types";
import { buildIndex } from "./index";
import { search } from "./search";

export const BASE_LAT = 35.68;
export const BASE_LON = 139.7;

/** "HH:MM"（25:10 など可）→ 秒 */
export function hhmm(s: string | number): number {
  if (typeof s === "number") return s;
  const [h, m] = s.split(":").map(Number);
  return h * 3600 + m * 60;
}

/** 基準点から東へ、道のり見積もり meters だけ離れた経度 */
export function lonOffset(meters: number): number {
  const straight = meters / 1.3;
  return BASE_LON + straight / (111195 * Math.cos((BASE_LAT * Math.PI) / 180));
}

export interface TStop {
  name: string;
  lat?: number;
  lon?: number;
  key?: string;
}
export interface TPattern {
  name?: string;
  mode?: Mode;
  stops: number[];
  /** 停留所ごとの時刻（"HH:MM" または秒）。arrival = departure */
  trips: { times: (string | number)[]; service?: number }[];
}

export const ALWAYS: NetService = {
  id: "all",
  days: [1, 1, 1, 1, 1, 1, 1],
  start: "20200101",
  end: "20991231",
  added: [],
  removed: [],
};

export function makeNetwork(opts: { stops: TStop[]; patterns: TPattern[]; services?: NetService[] }): Network {
  const modeOf = new Map<number, Mode>();
  opts.patterns.forEach((p) => p.stops.forEach((s) => modeOf.set(s, p.mode ?? "subway")));
  const stops = opts.stops.map((s, i) => ({
    id: `S${i}`,
    name: s.name,
    // 既定では 4.5km ずつ離して徒歩乗換が発生しないようにする
    lat: s.lat ?? BASE_LAT,
    lon: s.lon ?? BASE_LON + i * 0.05,
    mode: modeOf.get(i) ?? ("subway" as Mode),
    stationKey: s.key ?? `K${i}`,
  }));
  const routes = opts.patterns.map((p, i) => ({
    id: `R${i}`,
    name: p.name ?? `L${i}`,
    mode: p.mode ?? ("subway" as Mode),
    color: "#000000",
    textColor: "#FFFFFF",
  }));
  const patterns = opts.patterns.map((p, i) => ({
    route: i,
    headsign: `to${p.stops[p.stops.length - 1]}`,
    stops: p.stops,
    trips: p.trips
      .map((t, j) => ({
        id: `P${i}T${j}`,
        service: t.service ?? 0,
        times: t.times.flatMap((x) => [hhmm(x), hhmm(x)]),
      }))
      .sort((a, b) => a.times[1] - b.times[1]),
  }));
  const groups = new Map<string, StationGroup>();
  stops.forEach((s, i) => {
    let g = groups.get(s.stationKey);
    if (!g) {
      g = {
        key: s.stationKey,
        name: s.name,
        kind: s.mode === "bus" ? "bus" : "rail",
        modes: [s.mode],
        lat: s.lat,
        lon: s.lon,
        stops: [],
        detail: "",
      };
      groups.set(s.stationKey, g);
    }
    g.stops.push(i);
  });
  return {
    generatedAt: "2026-01-01T00:00:00Z",
    feeds: [],
    stops,
    routes,
    patterns,
    services: opts.services ?? [ALWAYS],
    stations: [...groups.values()],
    shapes: [],
  };
}

export function baseRequest(over: Partial<SearchRequest> = {}): SearchRequest {
  return {
    from: { type: "station", key: "K0", name: "A" },
    to: { type: "station", key: "K1", name: "B" },
    date: "2026-01-05",
    time: "07:50",
    timeType: "depart",
    mode: "fastest",
    modes: ["subway", "bus", "toden", "nippori_toneri"],
    walkLimit: { type: "distance", value: 500 },
    walkSpeed: 80,
    accessLimit: 1000,
    ...over,
  };
}

export function run(net: Network, over: Partial<SearchRequest> = {}) {
  return search(net, buildIndex(net), baseRequest(over));
}
