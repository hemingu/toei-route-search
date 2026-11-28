// 検索結果の徒歩区間の線を、道路網に沿った形に置き換える（地図表示用。距離や時刻は変えない）
import type { Itinerary } from "../types";
import type { WalkRouter } from "./router";

/** 徒歩の道のりがこの倍率を超えて遠回りになる経路は、道のつながりの不備とみなして使わない */
const MAX_DETOUR = 3;

export function applyWalkGeometry(itineraries: Itinerary[], router: WalkRouter | null): void {
  if (!router) return;
  for (const it of itineraries) {
    for (const leg of it.legs) {
      // 駅構内乗換は地下通路などを通るため対象外
      if (leg.type !== "walk" || leg.kind === "station") continue;
      const r = router.route(leg.from.lat, leg.from.lon, leg.to.lat, leg.to.lon, Math.max(500, leg.distance * MAX_DETOUR));
      if (r && r.geometry.length >= 2) leg.geometry = r.geometry;
    }
  }
}
