const pad = (n: number) => String(n).padStart(2, "0");

/** 0 時からの秒数 → "HH:MM"（24 時以降は "翌HH:MM"） */
export function fmtTime(sec: number): string {
  const total = Math.floor(sec / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h >= 24) return `翌${pad(h - 24)}:${pad(m)}`;
  return `${pad(h)}:${pad(m)}`;
}

export function fmtDuration(sec: number): string {
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}分`;
  return `${Math.floor(min / 60)}時間${min % 60}分`;
}

export function fmtDistance(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)}km`;
  return `${Math.round(m)}m`;
}

/** 現在の日本時間 */
export function nowJst(): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  // "2026-11-27 09:05"
  const [date, time] = parts.split(" ");
  return { date, time: time.replace(/^24/, "00") };
}

/** 検索用の正規化（全半角・ひらがな/カタカナをゆるく同一視） */
export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}

/** ISO8601 → 日本時間の "HH:MM" */
export function fmtClockJst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(d)
    .replace(/^24/, "00");
}
