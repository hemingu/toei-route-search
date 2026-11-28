// OSM 由来の徒歩データ（ODbL）の読み込み（サーバー専用・同期）。ファイルがなければ null
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "fflate";
import type { WalkTable } from "../walk/types";
import { decodeCompact } from "../walk/compact";
import { WalkRouter } from "../walk/router";

let cache: WalkTable | null | undefined;

/** 停留所間の道のり表 */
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

let router: WalkRouter | null | undefined;

/** 地図に道なりの徒歩の線を描くための経路探索器 */
export function loadWalkRouter(): WalkRouter | null {
  if (router !== undefined) return router;
  try {
    const buf = fs.readFileSync(path.join(process.cwd(), "data", "walkgraph.bin.gz"));
    router = new WalkRouter(decodeCompact(gunzipSync(new Uint8Array(buf))));
  } catch {
    router = null; // なければ徒歩の線は直線で描く
  }
  return router;
}
