// サービスカレンダー：指定日に運行するサービスの判定
import type { Network } from "../types";

/** "YYYYMMDD" の曜日（0=月 … 6=日）。UTC の暦計算のみでタイムゾーンに依存しない */
export function dayOfWeek(date: string): number {
  const y = +date.slice(0, 4);
  const m = +date.slice(4, 6);
  const d = +date.slice(6, 8);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** 前日の "YYYYMMDD" */
export function prevDate(date: string): string {
  const y = +date.slice(0, 4);
  const m = +date.slice(4, 6);
  const d = +date.slice(6, 8);
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return (
    String(t.getUTCFullYear()).padStart(4, "0") +
    String(t.getUTCMonth() + 1).padStart(2, "0") +
    String(t.getUTCDate()).padStart(2, "0")
  );
}

/** その日に運行する services（インデックス）を 1 にした配列 */
export function activeServices(net: Network, date: string): Uint8Array {
  const out = new Uint8Array(net.services.length);
  const dow = dayOfWeek(date);
  net.services.forEach((s, i) => {
    if (s.start <= date && date <= s.end && s.days[dow]) out[i] = 1;
    if (s.added.includes(date)) out[i] = 1;
    if (s.removed.includes(date)) out[i] = 0;
  });
  return out;
}
