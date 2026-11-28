"use client";

import { useEffect, useMemo, useState } from "react";
import type { Itinerary, VehiclePosition, VehiclesResponse } from "@/lib/types";

/** 位置を取り直す間隔（GTFS-RT の更新とサーバーのキャッシュに合わせる） */
const INTERVAL = 30_000;

export interface VehicleState {
  /** tripId → 位置。位置がわからない便は入らない */
  byTrip: Map<string, VehiclePosition>;
  updatedAt: string | null;
  error: boolean;
}

/** 選んだ経路で乗る便の車両位置を、表示している間 30 秒ごとに取り直す。enabled でなければ null */
export function useVehicles(itinerary: Itinerary | null, enabled: boolean): VehicleState | null {
  // 乗る便と、それぞれの乗車停留所のパターン内の位置（乗車前の停留所の数）
  const trips = useMemo(
    () =>
      itinerary
        ? itinerary.legs.flatMap((l) => (l.type === "transit" ? [{ tripId: l.tripId, board: l.before?.length ?? 0 }] : []))
        : [],
    [itinerary],
  );
  const key = trips.map((t) => `${t.tripId}@${t.board}`).join("|");
  const [state, setState] = useState<VehicleState | null>(null);

  useEffect(() => {
    if (!enabled || trips.length === 0) {
      setState(null);
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState({ byTrip: new Map(), updatedAt: null, error: false });
    const load = async () => {
      // 画面が隠れている間は取りに行かない
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/vehicles", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ trips }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as VehiclesResponse;
        if (stopped) return;
        setState({ byTrip: new Map(data.vehicles.map((v) => [v.tripId, v])), updatedAt: data.updatedAt, error: false });
      } catch {
        if (!stopped) setState((s) => ({ byTrip: s?.byTrip ?? new Map(), updatedAt: s?.updatedAt ?? null, error: true }));
      }
    };
    const loop = async () => {
      await load();
      if (!stopped) timer = setTimeout(loop, INTERVAL);
    };
    loop();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        loop();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // trips は key が同じなら同じ内容
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return state;
}
