// MapLibre 6 の Worker はバンドル後に相対 URL で解決できないため、public/ に置いて setWorkerUrl で指定する
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("public", { recursive: true });
copyFileSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", "public/maplibre-gl-worker.mjs");
console.log("maplibre-gl-worker.mjs を public/ にコピーしました");
