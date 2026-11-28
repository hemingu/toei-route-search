// GitHub Release「walk-data」から OSM 由来のデータ（ODbL）を取得して data/ に置く。
// - walk.json.gz：停留所間の道のり表（徒歩乗換の距離）
// - walkgraph.bin.gz：地図に道なりの徒歩の線を描くための道路網
// 取得できなくてもビルドは続ける（距離は直線距離×係数の見積もり、線は直線で描く）。
import fs from "node:fs";
import path from "node:path";

const BASE = "https://github.com/hemingu/toei-route-search/releases/download/walk-data/";
const FILES = [
  { name: "walk.json.gz", label: "道のり表", fallback: "徒歩乗換は直線距離×1.3 の見積もりになります" },
  { name: "walkgraph.bin.gz", label: "道路網", fallback: "地図の徒歩の線は直線になります" },
];

async function get(f: (typeof FILES)[number]) {
  const out = path.join(process.cwd(), "data", f.name);
  try {
    const res = await fetch(BASE + f.name, { redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    // gzip のマジックナンバーで中身を確認
    if (buf[0] !== 0x1f || buf[1] !== 0x8b) throw new Error("gzip ではありません");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
    console.log(`${f.label}を取得しました: ${(buf.length / 1e6).toFixed(2)}MB`);
  } catch (e) {
    const msg = (e as Error).message;
    if (fs.existsSync(out)) console.warn(`${f.label}の取得に失敗（${msg}）。既存のファイルを使います`);
    else console.warn(`${f.label}の取得に失敗（${msg}）。${f.fallback}`);
  }
}

async function main() {
  for (const f of FILES) await get(f);
}

main();
