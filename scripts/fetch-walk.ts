// GitHub Release「walk-data」から停留所間の道のり表（OSM 由来、ODbL）を取得して data/walk.json.gz に置く。
// 取得できなくてもビルドは続ける（探索は直線距離×係数の見積もりで動く）。
import fs from "node:fs";
import path from "node:path";

const URL_ = "https://github.com/hemingu/toei-route-search/releases/download/walk-data/walk.json.gz";
const out = path.join(process.cwd(), "data", "walk.json.gz");

async function main() {
  try {
    const res = await fetch(URL_, { redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    // gzip のマジックナンバーで中身を確認
    if (buf[0] !== 0x1f || buf[1] !== 0x8b) throw new Error("gzip ではありません");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
    console.log(`道のり表を取得しました: ${(buf.length / 1e6).toFixed(2)}MB`);
  } catch (e) {
    const msg = (e as Error).message;
    if (fs.existsSync(out)) console.warn(`道のり表の取得に失敗（${msg}）。既存のファイルを使います`);
    else console.warn(`道のり表の取得に失敗（${msg}）。徒歩乗換は直線距離×1.3 の見積もりになります`);
  }
}

main();
