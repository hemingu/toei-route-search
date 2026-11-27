// GTFS zip の読み込みと CSV パース（サーバー/スクリプト用）
import { unzipSync, strFromU8 } from "fflate";
import { parse } from "csv-parse/sync";

export type Row = Record<string, string>;

/** GTFS フィード（ファイル名から .txt を除いたキーごとの行配列） */
export interface GtfsFeed {
  stops: Row[];
  routes: Row[];
  trips: Row[];
  stop_times: Row[];
  calendar: Row[];
  calendar_dates: Row[];
  shapes: Row[];
  feed_info: Row[];
}

const FILES: (keyof GtfsFeed)[] = [
  "stops",
  "routes",
  "trips",
  "stop_times",
  "calendar",
  "calendar_dates",
  "shapes",
  "feed_info",
];

export function parseCsv(text: string): Row[] {
  return parse(text, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  }) as Row[];
}

/** zip（Uint8Array）から GtfsFeed を作る。存在しないファイルは空配列 */
export function parseGtfsZip(zip: Uint8Array): GtfsFeed {
  const wanted = new Set(FILES.map((f) => `${f}.txt`));
  const files = unzipSync(zip, {
    filter: (f) => wanted.has(f.name.split("/").pop() ?? ""),
  });
  const byName = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(files)) {
    byName.set(name.split("/").pop() ?? name, data);
  }
  const feed = {} as GtfsFeed;
  for (const f of FILES) {
    const data = byName.get(`${f}.txt`);
    feed[f] = data ? parseCsv(strFromU8(data)) : [];
  }
  return feed;
}

/** "HH:MM:SS"（25:10:00 など 24 時超も可）→ 秒。空・不正は null */
export function parseTime(s: string | undefined): number | null {
  if (!s) return null;
  const m = /^\s*(\d+):(\d{2})(?::(\d{2}))?\s*$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}
