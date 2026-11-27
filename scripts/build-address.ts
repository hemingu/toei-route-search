// 国土交通省「位置参照情報」（東京都）から住所検索用の data/address.json.gz を生成する。
// 出典：街区レベル位置参照情報 国土交通省 / 大字・町丁目位置参照情報 国土交通省
// 新しい版が出たら VERSIONS を更新する（https://nlftp.mlit.go.jp/isj/ ）。
import fs from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync, unzipSync } from "fflate";
import type { AddressData, AddressTown } from "../lib/address/types";
import type { Network } from "../lib/types";

const VERSIONS = { gaiku: "24.0a", oaza: "19.0b" };
const url = (v: string) => `https://nlftp.mlit.go.jp/isj/dls/data/${v}/13000-${v}.zip`;
const root = process.cwd();
const cacheDir = path.join(root, ".cache", "isj");
const offline = process.argv.includes("--offline");

async function getZip(v: string): Promise<Uint8Array> {
  const file = path.join(cacheDir, `13000-${v}.zip`);
  if (fs.existsSync(file)) return new Uint8Array(fs.readFileSync(file)); // 版ごとに内容は固定なのでキャッシュ優先
  if (offline) throw new Error(`キャッシュがありません: ${file}`);
  const res = await fetch(url(v));
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url(v)}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, buf);
  console.log(`ダウンロード 13000-${v}.zip: ${(buf.length / 1e6).toFixed(2)}MB`);
  return buf;
}

/** zip 内の CSV（Shift_JIS）を行の配列にする */
function readCsv(zip: Uint8Array): string[][] {
  const files = unzipSync(zip);
  const name = Object.keys(files).find((n) => n.toLowerCase().endsWith(".csv"));
  if (!name) throw new Error("CSV が見つかりません");
  const text = new TextDecoder("shift_jis").decode(files[name]);
  return text
    .split(/\r?\n/)
    .slice(1)
    .filter(Boolean)
    .map((l) => l.replace(/^"|"$/g, "").split('","'));
}

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;

async function main() {
  const t0 = Date.now();
  // 都営交通の停留所の近く（約 1〜2km 以内）だけ残す
  const net = JSON.parse(
    new TextDecoder().decode(gunzipSync(new Uint8Array(fs.readFileSync(path.join(root, "data", "network.json.gz"))))),
  ) as Network;
  const CELL = 0.01;
  const grid = new Set<string>();
  for (const s of net.stops) grid.add(`${Math.floor(s.lat / CELL)},${Math.floor(s.lon / CELL)}`);
  const near = (lat: number, lon: number) => {
    const a = Math.floor(lat / CELL);
    const b = Math.floor(lon / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (grid.has(`${a + i},${b + j}`)) return true;
    return false;
  };

  const towns = new Map<string, AddressTown & { jv: number }>();
  // 大字・町丁目レベル：代表点
  // 列: 都道府県コード,都道府県名,市区町村コード,市区町村名,大字町丁目コード,大字町丁目名,緯度,経度,...
  for (const r of readCsv(await getZip(VERSIONS.oaza))) {
    const lat = +r[6];
    const lon = +r[7];
    if (!near(lat, lon)) continue;
    towns.set(r[3] + "|" + r[5], { c: r[3], t: r[5], lat: r5(lat), lon: r5(lon), j: 0, jv: 0, b: [] });
  }
  // 街区レベル：代表点かつ現行のものだけ
  // 列: 都道府県名,市区町村名,大字・丁目名,小字・通称名,街区符号・地番,座標系番号,X,Y,緯度,経度,住居表示フラグ,代表フラグ,更新前履歴フラグ,更新後履歴フラグ
  let blocks = 0;
  for (const r of readCsv(await getZip(VERSIONS.gaiku))) {
    if (r[11] !== "1" || r[12] !== "0") continue;
    const lat = +r[8];
    const lon = +r[9];
    if (!near(lat, lon)) continue;
    const name = r[2] + r[3];
    const key = r[1] + "|" + name;
    let t = towns.get(key);
    if (!t) {
      t = { c: r[1], t: name, lat: 0, lon: 0, j: 0, jv: 0, b: [] };
      towns.set(key, t);
    }
    t.b.push([r[4], r5(lat), r5(lon)]);
    t.jv += r[10] === "1" ? 1 : -1;
    blocks++;
  }
  const out: AddressTown[] = [];
  for (const t of towns.values()) {
    if (t.lat === 0 && t.b.length) {
      // 町丁目の代表点がなければ街区の平均
      t.lat = r5(t.b.reduce((s, b) => s + b[1], 0) / t.b.length);
      t.lon = r5(t.b.reduce((s, b) => s + b[2], 0) / t.b.length);
    }
    // 街区符号の数値順
    t.b.sort((a, b) => (parseInt(a[0]) || 0) - (parseInt(b[0]) || 0) || a[0].localeCompare(b[0]));
    out.push({ c: t.c, t: t.t, lat: t.lat, lon: t.lon, j: t.jv > 0 ? 1 : 0, b: t.b });
  }

  const data: AddressData = { generatedAt: new Date().toISOString(), sources: VERSIONS, towns: out };
  const gz = gzipSync(new TextEncoder().encode(JSON.stringify(data)), { level: 9 });
  fs.writeFileSync(path.join(root, "data", "address.json.gz"), gz);
  console.log(
    `町丁目=${out.length} 街区=${blocks} address.json.gz=${(gz.length / 1e6).toFixed(2)}MB 所要=${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
