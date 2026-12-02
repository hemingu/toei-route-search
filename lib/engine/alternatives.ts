// 乗車区間の「前後の便」：乗車停留所（と同じ駅・停留所グループ）から降車停留所（と同じグループ）まで
// 乗り換えずに行ける便を、系統・路線に関係なくすべて集める。予定より早く着いたり遅れたりしたときの乗り直し用。
import { type LegAlternative, type Network } from "../types";
import { prevDate } from "./calendar";
import { getActive, type EngineIndex } from "./index";

const DAY = 86400;
/** 乗る便より前に何便まで出すか */
const MAX_BEFORE = 3;
/** 乗る便より後に何便まで出すか */
const MAX_AFTER = 5;
/** 乗る便の発車からこの秒数より離れた便は出さない */
const WINDOW = 2 * 3600;

export interface AlternativeQuery {
  boardStop: number;
  alightStop: number;
  /** いま乗る便（一覧の中で印を付ける） */
  tripId: string;
  departure: number;
  /** YYYYMMDD */
  date: string;
  /** 使う交通機関のビットマスク（ALL_MODES の順） */
  modeMask: number;
}

export function legAlternatives(net: Network, idx: EngineIndex, q: AlternativeQuery): LegAlternative[] {
  const boardGroup = idx.stopGroup[q.boardStop];
  const alightGroup = idx.stopGroup[q.alightStop];
  const acts = [getActive(net, idx, q.date), getActive(net, idx, prevDate(q.date))];
  // 便 ID → 候補（同じ便が同じグループの別のりばを通る場合は、乗る時間の短い方を残す）
  const byTrip = new Map<string, LegAlternative>();

  const boardStops = idx.stationStops.get(net.stops[q.boardStop].stationKey) ?? [q.boardStop];
  for (const s of boardStops) {
    for (let k = idx.spOff[s]; k < idx.spOff[s + 1]; k++) {
      const pi = idx.spPat[k];
      if (!((q.modeMask >> idx.patternMode[pi]) & 1)) continue;
      const pat = net.patterns[pi];
      const pos = idx.spPos[k];
      if (idx.stopGroup[pat.stops[pos]] !== boardGroup) continue;
      // 乗った後で最初に降車グループに着く位置（途中で乗車グループに戻ってくる便は、そこから先は別の乗車として扱われる）
      let to = -1;
      for (let p = pos + 1; p < pat.stops.length; p++) {
        const g = idx.stopGroup[pat.stops[p]];
        if (g === alightGroup) {
          to = p;
          break;
        }
        if (g === boardGroup) break;
      }
      if (to < 0) continue;
      const route = net.routes[pat.route];
      for (let off = 0; off < 2; off++) {
        const act = acts[off];
        const shift = -DAY * off;
        for (const trip of pat.trips) {
          if (!act[trip.service]) continue;
          const dep = trip.times[2 * pos + 1] + shift;
          if (Math.abs(dep - q.departure) > WINDOW) continue;
          const arr = trip.times[2 * to] + shift;
          const prev = byTrip.get(trip.id);
          if (prev && prev.arrival - prev.departure <= arr - dep) continue;
          byTrip.set(trip.id, {
            tripId: trip.id,
            mode: route.mode,
            routeName: route.name,
            color: route.color,
            textColor: route.textColor,
            headsign: pat.headsign,
            from: net.stops[pat.stops[pos]].name,
            to: net.stops[pat.stops[to]].name,
            departure: dep,
            arrival: arr,
            ...(trip.rt && to >= trip.rt.fromPos ? { delay: trip.rt.delay } : {}),
            ...(trip.id === q.tripId ? { current: true } : {}),
          });
        }
      }
    }
  }

  const all = [...byTrip.values()].sort((a, b) => a.departure - b.departure || a.arrival - b.arrival);
  let cur = all.findIndex((a) => a.current);
  if (cur < 0) {
    // 念のため：乗る便が見つからないときは、発車時刻で位置を決める
    cur = all.findIndex((a) => a.departure >= q.departure);
    if (cur < 0) cur = all.length;
    return all.slice(Math.max(0, cur - MAX_BEFORE), cur + MAX_AFTER);
  }
  return all.slice(Math.max(0, cur - MAX_BEFORE), cur + 1 + MAX_AFTER);
}
