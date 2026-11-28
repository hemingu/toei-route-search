// 検索 API の本体：Place 解決 → RAPTOR → 経路（Itinerary）の組み立て
import {
  ALL_MODES,
  MAX_WALK_DISTANCE,
  WALK_DETOUR_FACTOR,
  type Itinerary,
  type Leg,
  type LegPlace,
  type NetPattern,
  type Network,
  type Place,
  type SearchRequest,
  type SearchResponse,
  type TransitLeg,
  type WalkLeg,
} from "../types";
import { haversine } from "./geo";
import type { EngineIndex } from "./index";
import { raptor, type RaptorArrival, type RaptorResult, type Step } from "./raptor";

const DAY = 86400;
const MAX_RESULTS = 4;
const MAX_ROUNDS = 8;
const NOT_FOUND = "条件に合うルートが見つかりませんでした。徒歩の上限を広げるか、使う交通機関を増やしてください。";

/** 道なりの徒歩距離を求めるもの（lib/walk/router の WalkRouter）。なければ直線距離×係数で見積もる */
export interface WalkDistances {
  distancesFrom(lat: number, lon: number, targets: { lat: number; lon: number }[], maxDistance: number): Float64Array | null;
}

export interface SearchOptions {
  walk?: WalkDistances | null;
}

interface Resolved {
  place: Place;
  /** 停留所ごとの徒歩（駅指定なら sec=0, dist=0, walk=false） */
  stops: Map<number, { sec: number; dist: number }>;
  isPoint: boolean;
}

function validate(net: Network, req: SearchRequest): void {
  const bad = (m: string): never => {
    throw new Error(m);
  };
  if (!req || typeof req !== "object") bad("検索条件が不正です。");
  if (!Array.isArray(req.modes) || req.modes.length === 0) bad("使う交通機関を 1 つ以上選んでください。");
  for (const m of req.modes) if (!ALL_MODES.includes(m)) bad(`交通機関の指定が不正です: ${String(m)}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.date ?? "")) bad("日付は YYYY-MM-DD 形式で指定してください。");
  if (!/^\d{1,2}:\d{2}$/.test(req.time ?? "")) bad("時刻は HH:MM 形式で指定してください。");
  const [hh, mm] = req.time.split(":").map(Number);
  if (hh > 23 || mm > 59) bad("時刻が不正です。");
  if (req.timeType !== "depart" && req.timeType !== "arrive") bad("出発/到着の指定が不正です。");
  if (req.mode !== "fastest" && req.mode !== "fewest_transfers") bad("検索基準の指定が不正です。");
  if (!(req.walkSpeed > 0) || !Number.isFinite(req.walkSpeed)) bad("歩く速さが不正です。");
  if (!(req.accessLimit >= 0) || !Number.isFinite(req.accessLimit)) bad("出発地・目的地からの徒歩上限が不正です。");
  if (
    !req.walkLimit ||
    (req.walkLimit.type !== "time" && req.walkLimit.type !== "distance") ||
    !(req.walkLimit.value >= 0)
  )
    bad("乗換の徒歩上限が不正です。");
  for (const p of [req.from, req.to]) {
    if (!p) bad("出発地と目的地を指定してください。");
    if (p.type === "station") {
      if (!net.stations.some((s) => s.key === p.key)) bad(`駅・停留所が見つかりません: ${p.name ?? p.key}`);
    } else if (p.type === "point") {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) bad("地点の座標が不正です。");
    } else bad("出発地または目的地の種類が不正です。");
  }
  if (req.from.type === "station" && req.to.type === "station" && req.from.key === req.to.key)
    bad("出発地と目的地が同じです。");
}

function resolvePlace(
  net: Network,
  idx: EngineIndex,
  place: Place,
  req: SearchRequest,
  mask: number,
  walk: WalkDistances | null,
): Resolved {
  const stops = new Map<number, { sec: number; dist: number }>();
  if (place.type === "station") {
    for (const s of idx.stationStops.get(place.key) ?? []) stops.set(s, { sec: 0, dist: 0 });
    return { place, stops, isPoint: false };
  }
  // 道のりは直線距離以上なので、まず直線距離で候補を絞る
  const maxStraight = req.accessLimit;
  const cosLat = Math.cos((place.lat * Math.PI) / 180);
  const cand: number[] = [];
  for (let i = 0; i < idx.nStops; i++) {
    const ey = (idx.stopLat[i] - place.lat) * 111195;
    const ex = (idx.stopLon[i] - place.lon) * 111195 * cosLat;
    if (ex * ex + ey * ey > maxStraight * maxStraight * 1.02) continue;
    if (idx.spOff[i + 1] === idx.spOff[i]) continue;
    if (!((mask >> ALL_MODES.indexOf(net.stops[i].mode)) & 1)) continue;
    cand.push(i);
  }
  const road = walk && cand.length > 0
    ? walk.distancesFrom(place.lat, place.lon, cand.map((i) => ({ lat: idx.stopLat[i], lon: idx.stopLon[i] })), req.accessLimit)
    : null;
  cand.forEach((i, k) => {
    // 道のりが出せればそれを使い、道に結びつけられないときは直線距離×係数で見積もる
    let d = road ? road[k] : NaN;
    if (Number.isNaN(d)) d = haversine(place.lat, place.lon, idx.stopLat[i], idx.stopLon[i]) * WALK_DETOUR_FACTOR;
    if (d <= req.accessLimit) stops.set(i, { sec: Math.ceil((d / req.walkSpeed) * 60), dist: d });
  });
  return { place, stops, isPoint: true };
}

function toSec(date: string, time: string): number {
  void date;
  const [h, m] = time.split(":").map(Number);
  return h * 3600 + m * 60;
}

/**
 * パターンの各停留所を shape 上の点に対応づける（停留所の順番は逆転させない）。
 * 循環系統のように同じ場所を 2 回通る場合でも、順番を守って全体の距離の和が最小になるよう割り当てる（DP）。
 * shape・停留所が同じパターンは結果を使い回す。
 */
const shapeIndexCache = new WeakMap<NetPattern, Int32Array>();
function alignShape(net: Network, pat: NetPattern, shape: [number, number][]): Int32Array {
  const cached = shapeIndexCache.get(pat);
  if (cached) return cached;
  const n = pat.stops.length;
  const m = shape.length;
  const cos = Math.cos((shape[0][1] * Math.PI) / 180);
  // cost[j]：直前の停留所までを j 以前の点に割り当てたときの最小コスト（累積最小）
  let prevBest = new Float64Array(m); // k-1 行目の「j 以前での最小」
  const choice = new Int32Array(n * m); // k 行目で j までの最小を与えた点
  for (let k = 0; k < n; k++) {
    const st = net.stops[pat.stops[k]];
    const cur = new Float64Array(m);
    let runMin = Infinity;
    let runArg = 0;
    for (let j = 0; j < m; j++) {
      const dx = (shape[j][0] - st.lon) * cos;
      const dy = shape[j][1] - st.lat;
      const c = Math.sqrt(dx * dx + dy * dy) + (k === 0 ? 0 : prevBest[j]);
      if (c < runMin) {
        runMin = c;
        runArg = j;
      }
      cur[j] = runMin;
      choice[k * m + j] = runArg;
    }
    prevBest = cur;
  }
  // 復元：最後の停留所から、各行の「j 以前で最小を与えた点」をたどる
  const idx = new Int32Array(n);
  let j = m - 1;
  for (let k = n - 1; k >= 0; k--) {
    idx[k] = choice[k * m + j];
    j = idx[k];
  }
  shapeIndexCache.set(pat, idx);
  return idx;
}

/** パターンの shape を、乗車位置 board〜降車位置 alight の区間だけ切り出す */
function sliceShape(
  net: Network,
  pat: NetPattern,
  shape: [number, number][],
  board: number,
  alight: number,
  a: [number, number],
  b: [number, number],
): [number, number][] | null {
  if (shape.length < 2) return null;
  const idx = alignShape(net, pat, shape);
  const i0 = idx[board];
  const i1 = idx[alight];
  if (i1 <= i0) return null;
  return [a, ...shape.slice(i0 + 1, i1), b];
}

class Searcher {
  private mask: number;
  private maxWalk: number;
  private from: Resolved;
  private to: Resolved;
  private date: string;

  constructor(
    private net: Network,
    private idx: EngineIndex,
    private req: SearchRequest,
    private walk: WalkDistances | null = null,
  ) {
    this.mask = req.modes.reduce((m, x) => m | (1 << ALL_MODES.indexOf(x)), 0);
    const wl = req.walkLimit;
    const lim = wl.type === "time" ? wl.value * req.walkSpeed : wl.value;
    this.maxWalk = Math.min(lim, MAX_WALK_DISTANCE);
    this.from = resolvePlace(net, idx, req.from, req, this.mask, walk);
    this.to = resolvePlace(net, idx, req.to, req, this.mask, walk);
    this.date = req.date.replace(/-/g, "");
  }

  get feasible(): boolean {
    return this.from.stops.size > 0 && this.to.stops.size > 0;
  }

  /** 出発時刻 dep（検索日 0 時からの秒）から RAPTOR を実行 */
  run(dep: number, maxRounds = MAX_ROUNDS): RaptorResult {
    const sources = [...this.from.stops].map(([stop, v]) => ({ stop, time: dep + v.sec }));
    const targets = [...this.to.stops].map(([stop, v]) => ({ stop, cost: v.sec }));
    return raptor(this.net, this.idx, {
      sources,
      targets,
      modeMask: this.mask,
      maxWalk: this.maxWalk,
      walkSpeed: this.req.walkSpeed,
      maxRounds,
      date: this.date,
    });
  }

  /** 基準に沿って 1 件選ぶ（deadline 以内の到着のみ） */
  pick(res: RaptorResult, deadline = Infinity): RaptorArrival | undefined {
    const arr = res.arrivals;
    if (this.req.mode === "fewest_transfers") return arr.find((a) => a.arrival <= deadline);
    const last = arr[arr.length - 1];
    return last && last.arrival <= deadline ? last : undefined;
  }

  private stopPlace(i: number): LegPlace {
    const s = this.net.stops[i];
    return { name: s.name, lat: s.lat, lon: s.lon, stopId: s.id };
  }

  private pointPlace(r: Resolved): LegPlace {
    const p = r.place as Extract<Place, { type: "point" }>;
    return { name: p.name, lat: p.lat, lon: p.lon };
  }

  private walkLeg(
    kind: WalkLeg["kind"],
    from: LegPlace,
    to: LegPlace,
    departure: number,
    dur: number,
    dist: number,
  ): WalkLeg {
    return {
      type: "walk",
      kind,
      from,
      to,
      departure,
      arrival: departure + dur,
      distance: Math.round(dist),
      geometry: [
        [from.lon, from.lat],
        [to.lon, to.lat],
      ],
    };
  }

  private transitLeg(st: Extract<Step, { kind: "transit" }>): TransitLeg {
    const { net } = this;
    const pat = net.patterns[st.pattern];
    const trip = pat.trips[st.trip];
    const route = net.routes[pat.route];
    const shift = -DAY * st.off;
    const stops: TransitLeg["stops"] = [];
    for (let i = st.board; i <= st.alight; i++) {
      stops.push({
        name: net.stops[pat.stops[i]].name,
        arrival: trip.times[2 * i] + shift,
        departure: trip.times[2 * i + 1] + shift,
      });
    }
    const before: TransitLeg["before"] = [];
    for (let i = 0; i < st.board; i++) {
      before.push({ name: net.stops[pat.stops[i]].name, departure: trip.times[2 * i + 1] + shift });
    }
    const from = this.stopPlace(pat.stops[st.board]);
    const to = this.stopPlace(pat.stops[st.alight]);
    let geometry: [number, number][] | null = null;
    if (pat.shape !== undefined && net.shapes[pat.shape]) {
      geometry = sliceShape(net, pat, net.shapes[pat.shape], st.board, st.alight, [from.lon, from.lat], [to.lon, to.lat]);
    }
    if (!geometry) {
      geometry = [];
      for (let i = st.board; i <= st.alight; i++) {
        const s = net.stops[pat.stops[i]];
        geometry.push([s.lon, s.lat]);
      }
    }
    return {
      type: "transit",
      mode: route.mode,
      routeName: route.name,
      color: route.color,
      textColor: route.textColor,
      headsign: pat.headsign,
      tripId: trip.id,
      from,
      to,
      departure: trip.times[2 * st.board + 1] + shift,
      arrival: trip.times[2 * st.alight] + shift,
      stops,
      before,
      geometry,
      // リアルタイム反映の臨時便なら遅延を付ける（降車が遅延区間にかかる場合）
      ...(trip.rt && st.alight >= trip.rt.fromPos
        ? { delay: trip.rt.delay, delaySource: trip.rt.source }
        : {}),
    };
  }

  /**
   * 無駄な乗換をなくす：乗っている便がそのまま次の便の降車停留所まで行くなら、乗り換えずに乗り続ける。
   * （遅れている便から後続の便に乗り換えると時刻表の上では早く着く、といった経路を避ける。到着は遅くなることがある）
   * 乗り続けたせいで、その先の便に間に合わなくなる場合はまとめない。
   */
  private stayOnBoard(input: Step[]): Step[] {
    const { net } = this;
    type Ride = Extract<Step, { kind: "transit" }>;
    const timeOf = (r: Ride, pos: number, dep: boolean) =>
      net.patterns[r.pattern].trips[r.trip].times[2 * pos + (dep ? 1 : 0)] - DAY * r.off;
    /** 時刻 t に着いてから rest をたどれるか */
    const feasible = (t: number, rest: Step[]) => {
      for (const st of rest) {
        if (st.kind !== "transit") t += st.dur;
        else {
          if (timeOf(st, st.board, true) < t) return false;
          t = timeOf(st, st.alight, false);
        }
      }
      return true;
    };
    let steps = input;
    for (let i = 0; i < steps.length; i++) {
      const a = steps[i];
      if (a.kind !== "transit") continue;
      // a のあとの乗車を、遠い方から順に「a に乗り続けて行けるか」調べる
      for (let j = steps.length - 1; j > i; j--) {
        const b = steps[j];
        if (b.kind !== "transit") continue;
        const target = net.patterns[b.pattern].stops[b.alight];
        const pa = net.patterns[a.pattern];
        let p = -1;
        for (let q = a.alight + 1; q < pa.stops.length; q++) {
          if (pa.stops[q] === target) {
            p = q;
            break;
          }
        }
        if (p < 0) continue;
        const merged: Ride = { ...a, alight: p };
        const rest = steps.slice(j + 1);
        if (!feasible(timeOf(merged, p, false), rest)) continue;
        steps = [...steps.slice(0, i), merged, ...rest];
        break;
      }
    }
    return steps;
  }

  /** RAPTOR の結果から Itinerary を組み立てる */
  build(res: RaptorResult, a: RaptorArrival): Itinerary {
    const { net } = this;
    const { source, steps: raw } = res.path(a.round, a.stop);
    const steps = this.stayOnBoard(raw);
    const firstTransit = steps.findIndex((s) => s.kind === "transit");
    let pre = 0;
    for (let i = 0; i < firstTransit; i++) pre += (steps[i] as Extract<Step, { kind: "walk" | "station" }>).dur;
    const ft = steps[firstTransit] as Extract<Step, { kind: "transit" }>;
    const ftTrip = net.patterns[ft.pattern].trips[ft.trip];
    const boardTime = ftTrip.times[2 * ft.board + 1] - DAY * ft.off;
    const acc = this.from.stops.get(source)!;
    const departure = boardTime - pre - acc.sec;

    const legs: Leg[] = [];
    let t = departure;
    if (this.from.isPoint) {
      const l = this.walkLeg("access", this.pointPlace(this.from), this.stopPlace(source), t, acc.sec, acc.dist);
      legs.push(l);
      t = l.arrival;
    }
    for (const st of steps) {
      if (st.kind === "transit") {
        const l = this.transitLeg(st);
        legs.push(l);
        t = l.arrival;
      } else {
        const l = this.walkLeg(
          st.kind === "walk" ? "transfer" : "station",
          this.stopPlace(st.from),
          this.stopPlace(st.to),
          t,
          st.dur,
          st.dist,
        );
        legs.push(l);
        t = l.arrival;
      }
    }
    if (this.to.isPoint) {
      const eg = this.to.stops.get(a.stop)!;
      legs.push(this.walkLeg("egress", this.stopPlace(a.stop), this.pointPlace(this.to), t, eg.sec, eg.dist));
      t += eg.sec;
    }
    return this.finish(legs, departure, t);
  }

  finish(legs: Leg[], departure: number, arrival: number): Itinerary {
    let walk = 0;
    let transit = 0;
    for (const l of legs) {
      if (l.type === "walk") walk += l.distance;
      else transit++;
    }
    return {
      departure,
      arrival,
      duration: arrival - departure,
      transfers: Math.max(0, transit - 1),
      walkDistance: Math.round(walk),
      legs,
    };
  }

  /** 地点どうしが徒歩圏なら徒歩のみの経路 */
  walkOnly(anchor: number, type: "depart" | "arrive"): Itinerary | null {
    if (!this.from.isPoint || !this.to.isPoint) return null;
    const f = this.from.place as Extract<Place, { type: "point" }>;
    const g = this.to.place as Extract<Place, { type: "point" }>;
    let d = this.walk?.distancesFrom(f.lat, f.lon, [g], this.req.accessLimit)?.[0] ?? NaN;
    if (Number.isNaN(d)) d = haversine(f.lat, f.lon, g.lat, g.lon) * WALK_DETOUR_FACTOR;
    if (d > this.req.accessLimit) return null;
    const dur = Math.ceil((d / this.req.walkSpeed) * 60);
    const dep = type === "depart" ? anchor : anchor - dur;
    const leg = this.walkLeg("access", this.pointPlace(this.from), this.pointPlace(this.to), dep, dur, d);
    return this.finish([leg], dep, dep + dur);
  }
}

function tripKey(it: Itinerary): string {
  return it.legs
    .filter((l): l is TransitLeg => l.type === "transit")
    .map((l) => l.tripId + "@" + l.from.stopId + ">" + l.to.stopId)
    .join("|");
}

export function search(net: Network, idx: EngineIndex, req: SearchRequest, opts: SearchOptions = {}): SearchResponse {
  validate(net, req);
  const sr = new Searcher(net, idx, req, opts.walk ?? null);
  const T = toSec(req.date, req.time);
  const walk = sr.walkOnly(T, req.timeType);
  const cap = walk ? MAX_RESULTS - 1 : MAX_RESULTS;
  let list: Itinerary[] = [];

  if (sr.feasible) {
    list = req.timeType === "depart" ? searchDepart(sr, T, cap) : searchArrive(sr, req, T, cap);
  }
  if (walk) list.push(walk);
  if (list.length === 0) return { itineraries: [], message: NOT_FOUND };
  return { itineraries: list };
}

/** 出発時刻指定：見つけた経路の出発 + 60 秒から再検索して次の便を探す */
function searchDepart(sr: Searcher, T: number, cap: number): Itinerary[] {
  const out: Itinerary[] = [];
  const seen = new Set<string>();
  let dep = T;
  for (let n = 0; n < cap * 3 && out.length < cap; n++) {
    const res = sr.run(dep);
    const a = sr.pick(res);
    if (!a) break;
    const it = sr.build(res, a);
    const key = tripKey(it);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(it);
    }
    dep = Math.max(it.departure, dep) + 60;
  }
  return out;
}

/** 到着時刻指定：二分探索で最も遅い出発を求め、その前後を順方向に列挙する */
function searchArrive(sr: Searcher, req: SearchRequest, T: number, cap: number): Itinerary[] {
  const lo0 = Math.max(0, T - 3 * 3600);
  const res0 = sr.run(lo0);
  const first = res0.arrivals.find((a) => a.arrival <= T);
  if (!first) return [];
  const maxRounds = req.mode === "fewest_transfers" ? first.round : MAX_ROUNDS;
  const feas = (d: number) => sr.run(d, maxRounds).arrivals.some((a) => a.arrival <= T);

  let lo = lo0;
  let hi = T;
  while (hi - lo > 30) {
    const mid = (lo + hi) >> 1;
    if (feas(mid)) lo = mid;
    else hi = mid;
  }

  const found: Itinerary[] = [];
  const seen = new Set<string>();
  let dep = Math.max(lo0, lo - 45 * 60);
  for (let n = 0; n < 30; n++) {
    const res = sr.run(dep, maxRounds);
    const a = sr.pick(res, T);
    if (!a) break;
    const it = sr.build(res, a);
    const key = tripKey(it);
    if (!seen.has(key)) {
      seen.add(key);
      found.push(it);
    }
    dep = Math.max(it.departure, dep) + 60;
  }
  found.sort((x, y) => y.departure - x.departure || x.arrival - y.arrival);
  return found.slice(0, cap);
}
