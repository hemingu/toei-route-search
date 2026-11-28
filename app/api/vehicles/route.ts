// 指定した便の車両の現在位置（検索結果の表示中に 30 秒ごとに呼ばれる）
import { NextResponse } from "next/server";
import { loadNetwork } from "@/lib/data/network";
import { getRealtimeSnapshot } from "@/lib/realtime/feeds";
import type { VehiclesResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_TRIPS = 20;

export async function POST(req: Request) {
  let ids: string[];
  try {
    const b = (await req.json()) as { tripIds?: unknown };
    ids = (Array.isArray(b.tripIds) ? b.tripIds : []).filter((x): x is string => typeof x === "string").slice(0, MAX_TRIPS);
  } catch {
    return NextResponse.json({ error: "リクエストの形式が正しくありません" }, { status: 400 });
  }
  try {
    const snap = await getRealtimeSnapshot(loadNetwork());
    const want = new Set(ids);
    const body: VehiclesResponse = {
      updatedAt: new Date(snap.fetchedAt).toISOString(),
      vehicles: snap.vehicles.filter((v) => want.has(v.tripId)),
    };
    return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[vehicles] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "車両の位置を取得できませんでした" }, { status: 502 });
  }
}
