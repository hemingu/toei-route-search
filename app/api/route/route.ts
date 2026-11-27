import { NextResponse } from "next/server";
import { loadNetwork } from "@/lib/data/network";
import { buildIndex, type EngineIndex } from "@/lib/engine/index";
import { search } from "@/lib/engine/search";
import {
  ALL_MODES,
  MAX_WALK_DISTANCE,
  type Mode,
  type Network,
  type Place,
  type SearchRequest,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// コールドスタート時に 1 回だけ読み込み、以降はモジュールスコープで使い回す
let cache: { net: Network; idx: EngineIndex } | null = null;
function getEngine() {
  if (!cache) {
    const net = loadNetwork();
    cache = { net, idx: buildIndex(net) };
  }
  return cache;
}

class BadRequest extends Error {}

function num(v: unknown, name: string, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new BadRequest(`${name} は ${min}〜${max} の数値で指定してください`);
  }
  return n;
}

function parsePlace(v: unknown, label: string): Place {
  const p = v as Record<string, unknown> | null;
  if (p && p.type === "station" && typeof p.key === "string") {
    return { type: "station", key: p.key, name: String(p.name ?? "") };
  }
  if (p && p.type === "point") {
    return {
      type: "point",
      lat: num(p.lat, `${label}の緯度`, 35, 36.2),
      lon: num(p.lon, `${label}の経度`, 138.9, 140.2),
      name: String(p.name ?? "指定地点"),
    };
  }
  throw new BadRequest(`${label}を指定してください`);
}

// 入力を検証して SearchRequest に正規化する
function parseRequest(body: unknown): SearchRequest {
  const b = (body ?? {}) as Record<string, unknown>;
  const date = String(b.date ?? "");
  const time = String(b.time ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequest("日付の形式が正しくありません");
  if (!/^\d{1,2}:\d{2}$/.test(time)) throw new BadRequest("時刻の形式が正しくありません");
  const modes = (Array.isArray(b.modes) ? b.modes : []).filter((m): m is Mode =>
    ALL_MODES.includes(m as Mode),
  );
  if (modes.length === 0) throw new BadRequest("使う交通機関を 1 つ以上選んでください");
  const wl = (b.walkLimit ?? {}) as Record<string, unknown>;
  const wlType = wl.type === "time" ? "time" : "distance";
  return {
    from: parsePlace(b.from, "出発地"),
    to: parsePlace(b.to, "目的地"),
    date,
    time,
    timeType: b.timeType === "arrive" ? "arrive" : "depart",
    mode: b.mode === "fewest_transfers" ? "fewest_transfers" : "fastest",
    modes,
    walkLimit: {
      type: wlType,
      value:
        wlType === "time"
          ? num(wl.value, "徒歩乗換の上限（分）", 0, 60)
          : num(wl.value, "徒歩乗換の上限（m）", 0, MAX_WALK_DISTANCE),
    },
    walkSpeed: num(b.walkSpeed ?? 80, "歩く速さ", 30, 150),
    accessLimit: num(b.accessLimit ?? 1000, "最寄り停留所までの徒歩", 0, MAX_WALK_DISTANCE),
  };
}

export async function POST(req: Request) {
  let parsed: SearchRequest;
  try {
    parsed = parseRequest(await req.json());
  } catch (e) {
    const msg = e instanceof BadRequest ? e.message : "リクエストの形式が正しくありません";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  try {
    const { net, idx } = getEngine();
    return NextResponse.json(search(net, idx, parsed));
  } catch (e) {
    // エンジン側の入力エラー（存在しない駅など）は 400、それ以外は 500
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[route] search failed:", msg);
    const isInput = /[ぁ-んァ-ヶ一-龠]/.test(msg);
    return NextResponse.json(
      { error: isInput ? msg : "検索中にエラーが発生しました" },
      { status: isInput ? 400 : 500 },
    );
  }
}
