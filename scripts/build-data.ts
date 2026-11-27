// GTFS をダウンロードして data/network.json.gz と public/stations.json を生成する
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "fflate";
import { parseGtfsZip } from "../lib/gtfs/parse";
import { buildNetwork } from "../lib/gtfs/build";
import type { StationSummary } from "../lib/types";

const SOURCES = {
  rail: "https://api-public.odpt.org/api/v4/files/Toei/data/Toei-Train-GTFS.zip",
  bus: "https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip",
};
const root = process.cwd();
const cacheDir = path.join(root, ".cache", "gtfs");
const offline = process.argv.includes("--offline");

async function getZip(name: "rail" | "bus"): Promise<Uint8Array> {
  const file = path.join(cacheDir, `${name}.zip`);
  if (!offline) {
    try {
      const res = await fetch(SOURCES[name]);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(file, buf);
      console.log(`ダウンロード ${name}: ${(buf.length / 1e6).toFixed(1)}MB`);
      return buf;
    } catch (e) {
      if (!fs.existsSync(file)) throw e;
      console.warn(`ダウンロード失敗（${(e as Error).message}）。キャッシュを使用: ${name}`);
    }
  }
  if (!fs.existsSync(file)) throw new Error(`キャッシュがありません: ${file}`);
  console.log(`キャッシュ使用 ${name}`);
  return new Uint8Array(fs.readFileSync(file));
}

async function main() {
  const t0 = Date.now();
  const railZip = await getZip("rail");
  const busZip = await getZip("bus");
  const net = buildNetwork(parseGtfsZip(railZip), parseGtfsZip(busZip));

  const json = Buffer.from(JSON.stringify(net));
  const gz = gzipSync(new Uint8Array(json), { level: 9 });
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.writeFileSync(path.join(root, "data", "network.json.gz"), gz);

  const summaries: StationSummary[] = net.stations.map((s) => {
    const { stops, ...rest } = s;
    void stops;
    return rest;
  });
  fs.mkdirSync(path.join(root, "public"), { recursive: true });
  const sj = JSON.stringify(summaries);
  fs.writeFileSync(path.join(root, "public", "stations.json"), sj);

  const trips = net.patterns.reduce((a, p) => a + p.trips.length, 0);
  console.log(
    `stops=${net.stops.length} routes=${net.routes.length} patterns=${net.patterns.length} trips=${trips} stations=${net.stations.length} services=${net.services.length} shapes=${net.shapes.length}`,
  );
  console.log(
    `network.json=${(json.length / 1e6).toFixed(1)}MB gz=${(gz.length / 1e6).toFixed(1)}MB stations.json=${(sj.length / 1e3).toFixed(0)}KB 所要=${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
