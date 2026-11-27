import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "fflate";
import { NextResponse } from "next/server";
import { buildAddressIndex, searchAddress, type AddressIndex } from "@/lib/address/search";
import type { AddressData } from "@/lib/address/types";

export const runtime = "nodejs";

// コールドスタート時に 1 回だけ読み込む
let index: AddressIndex | null = null;
function getIndex(): AddressIndex {
  if (!index) {
    const buf = fs.readFileSync(path.join(process.cwd(), "data", "address.json.gz"));
    const data = JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(buf)))) as AddressData;
    index = buildAddressIndex(data);
  }
  return index;
}

export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 100);
  try {
    const results = searchAddress(getIndex(), q);
    // 住所データはデプロイごとに固定なので、同じ入力の結果は CDN でキャッシュしてよい
    return NextResponse.json({ results }, { headers: { "Cache-Control": "public, s-maxage=86400, max-age=3600" } });
  } catch (e) {
    console.error("[address] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ results: [], error: "住所検索でエラーが発生しました" }, { status: 500 });
  }
}
