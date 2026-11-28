// GTFS-RT フィードの取得とスナップショット生成（30 秒キャッシュ）
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import type { Network, RealtimeSnapshot, TripRealtime, VehiclePosition } from "../types";
import { busRealtime, parseAlerts, trainRealtime, type FeedLike } from "./delays";

const BASE = "https://api-public.odpt.org/api/v4/gtfs/realtime/";
export const FEED_URLS = {
  trainTripUpdate: BASE + "toei_odpt_train_trip_update",
  trainVehicle: BASE + "toei_odpt_train_vehicle",
  trainAlert: BASE + "toei_odpt_train_alert",
  busVehicle: BASE + "ToeiBus",
} as const;
export type FeedName = keyof typeof FEED_URLS;
export const FEED_NAMES = Object.keys(FEED_URLS) as FeedName[];
export type Fetcher = (name: FeedName) => Promise<FeedLike>;

export function decodeFeed(buf: ArrayBuffer | Uint8Array): FeedLike {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(u8) as unknown as FeedLike;
}

/** 3 秒タイムアウト付きで取得してデコード */
export async function fetchFeed(name: FeedName): Promise<FeedLike> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 3000);
  try {
    const res = await fetch(FEED_URLS[name], { signal: ac.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return decodeFeed(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

/** 取得済みフィードからスナップショットを作る（失敗したフィードは未指定） */
export function computeSnapshot(
  net: Network,
  feeds: Partial<Record<FeedName, FeedLike>>,
  errors: string[],
  nowSec: number,
  fetchedAt = nowSec * 1000,
): RealtimeSnapshot {
  const empty: FeedLike = {};
  const trips: TripRealtime[] = [];
  const vehicles: VehiclePosition[] = [];
  if (feeds.trainTripUpdate || feeds.trainVehicle) {
    const r = trainRealtime(net, feeds.trainTripUpdate ?? empty, feeds.trainVehicle ?? empty, nowSec);
    trips.push(...r.trips);
    vehicles.push(...r.vehicles);
  }
  if (feeds.busVehicle) {
    const r = busRealtime(net, feeds.busVehicle, nowSec);
    trips.push(...r.trips);
    vehicles.push(...r.vehicles);
  }
  const alerts = feeds.trainAlert ? parseAlerts(net, feeds.trainAlert, nowSec) : [];
  return { fetchedAt, trips, alerts, errors, vehicles };
}

async function build(net: Network, fetcher: Fetcher): Promise<RealtimeSnapshot> {
  const res = await Promise.allSettled(FEED_NAMES.map((n) => fetcher(n)));
  const feeds: Partial<Record<FeedName, FeedLike>> = {};
  const errors: string[] = [];
  res.forEach((r, i) => {
    if (r.status === "fulfilled") feeds[FEED_NAMES[i]] = r.value;
    else errors.push(FEED_NAMES[i]);
  });
  const now = Date.now();
  return computeSnapshot(net, feeds, errors, Math.floor(now / 1000), now);
}

const TTL = 30_000;
let cached: { at: number; snap: RealtimeSnapshot } | null = null;
let inflight: Promise<RealtimeSnapshot> | null = null;

export async function getRealtimeSnapshot(net: Network, fetcher?: Fetcher): Promise<RealtimeSnapshot> {
  if (fetcher) return build(net, fetcher); // テスト用はキャッシュしない
  if (cached && Date.now() - cached.at < TTL) return cached.snap;
  if (!inflight) {
    inflight = build(net, fetchFeed)
      .then((snap) => {
        cached = { at: Date.now(), snap };
        return snap;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}
