// 指定した便の車両の現在位置（検索結果の表示中に 30 秒ごとに呼ばれる）
import { NextResponse } from "next/server";
import { loadNetwork } from "@/lib/data/network";
import { approachLine } from "@/lib/realtime/approach";
import { getRealtimeSnapshot } from "@/lib/realtime/feeds";
import type { VehiclesResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_TRIPS = 20;

/** 入力：{ trips: [{ tripId, board }] }。board は乗車停留所のパターン内の位置（現在位置から乗車停留所までの線を付ける） */
export async function POST(req: Request) {
  let trips: { tripId: string; board: number }[];
  try {
    const b = (await req.json()) as { trips?: unknown };
    trips = (Array.isArray(b.trips) ? b.trips : [])
      .filter(
        (x): x is { tripId: string; board: number } =>
          !!x && typeof x.tripId === "string" && Number.isInteger(x.board) && x.board >= 0,
      )
      .slice(0, MAX_TRIPS);
  } catch {
    return NextResponse.json({ error: "リクエストの形式が正しくありません" }, { status: 400 });
  }
  try {
    const net = loadNetwork();
    const snap = await getRealtimeSnapshot(net);
    const boardOf = new Map(trips.map((t) => [t.tripId, t.board]));
    const vehicles = snap.vehicles
      .filter((v) => boardOf.has(v.tripId))
      .map((v) => {
        const line = approachLine(net, v, boardOf.get(v.tripId)!);
        return line && line.length >= 2 ? { ...v, approach: line } : v;
      });
    const body: VehiclesResponse = { updatedAt: new Date(snap.fetchedAt).toISOString(), vehicles };
    return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[vehicles] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "車両の位置を取得できませんでした" }, { status: 502 });
  }
}
