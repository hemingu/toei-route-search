// 停留所間の道のり表（OSM、ODbL）の読み込み（サーバー専用・同期）。ファイルがなければ null
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "fflate";
import type { WalkTable } from "../walk/types";

let cache: WalkTable | null | undefined;

export function loadWalkTable(): WalkTable | null {
  if (cache !== undefined) return cache;
  try {
    const buf = fs.readFileSync(path.join(process.cwd(), "data", "walk.json.gz"));
    cache = JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(buf)))) as WalkTable;
  } catch {
    cache = null; // 表がなければ直線距離×係数の見積もりで動く
  }
  return cache;
}
