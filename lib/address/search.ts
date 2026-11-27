// 住所の表記ゆれを吸収して町丁目・街区を探す（純関数）
import type { AddressData, AddressHit, AddressTown } from "./types";

const KANJI_DIGIT: Record<string, number> = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 「二十三」→ 23（十まで対応する漢数字） */
export function kanjiToNumber(s: string): number | null {
  if (!/^[〇一二三四五六七八九十]+$/.test(s)) return null;
  if (!s.includes("十")) return Number([...s].map((c) => KANJI_DIGIT[c]).join(""));
  const [a, b] = s.split("十");
  return (a ? KANJI_DIGIT[a] : 1) * 10 + (b ? KANJI_DIGIT[b] : 0);
}

/** 比較用の正規化：全角→半角、空白除去、「〇丁目」の漢数字→算用数字 */
export function normalizeTown(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/([〇一二三四五六七八九十]+)丁目/g, (m, k) => {
      const n = kanjiToNumber(k);
      return n === null ? m : `${n}丁目`;
    });
}

export interface ParsedQuery {
  /** 町丁目部分の候補（解釈が複数ありうる） */
  /** exact: 町名の完全一致のときだけ採用する解釈 */
  candidates: { town: string; block?: string; exact?: boolean }[];
}

/**
 * 入力を「町丁目」と「街区」に分ける。
 * 例：永田町1-6-3 / 永田町一丁目6番3号 / 千代田区麹町6 / 六番町3
 */
export function parseQuery(q: string): ParsedQuery {
  let s = normalizeTown(q).replace(/^東京都/, "");
  // 区切りの統一
  s = s
    .replace(/(\d)[-‐‑–—―−ーの](?=\d)/g, "$1-")
    .replace(/(\d)番地?(?=\d)/g, "$1-")
    .replace(/(\d)(番地?|号)$/g, "$1")
    .replace(/(\d)番地?-/g, "$1-")
    .replace(/-+$/, "");
  const cands: ParsedQuery["candidates"] = [];
  let m = s.match(/^(.*?\d+丁目)-?(\d+)?/);
  if (m) {
    cands.push({ town: m[1], block: m[2] });
    return { candidates: cands };
  }
  // 町名部分は数字を含まない（「丁目」付きは上で処理済み）
  m = s.match(/^(\D+)(\d+)(?:-(\d+))?(?:-\d+)*$/);
  if (m) {
    // 「永田町1-6」→ 一丁目 6 番 と、「六番町3」→ 六番町 3 番 の両方を試す
    cands.push({ town: `${m[1]}${m[2]}丁目`, block: m[3] });
    cands.push({ town: m[1], block: m[2], exact: true });
    return { candidates: cands };
  }
  cands.push({ town: s });
  return { candidates: cands };
}

interface IndexedTown {
  town: AddressTown;
  full: string; // 正規化済み「市区町村+町名」
  name: string; // 正規化済み「町名」
}

export interface AddressIndex {
  towns: IndexedTown[];
}

export function buildAddressIndex(data: AddressData): AddressIndex {
  return {
    towns: data.towns.map((t) => ({ town: t, full: normalizeTown(t.c + t.t), name: normalizeTown(t.t) })),
  };
}

/** 一致の良さ（小さいほど良い）。一致しなければ -1 */
function score(it: IndexedTown, q: string): number {
  if (!q) return -1;
  if (it.name === q || it.full === q) return 0;
  if (it.name.startsWith(q)) return 1; // 町名の前方一致を区名の一致より優先
  if (it.full.startsWith(q)) return 2;
  if (it.full.includes(q)) return 3;
  return -1;
}

const townLabel = (t: AddressTown) => t.c + t.t;
const blockLabel = (t: AddressTown, b: string) => `${t.c}${t.t}${b}${t.j ? "番" : "番地"}`;

export function searchAddress(idx: AddressIndex, q: string, limit = 8): AddressHit[] {
  if (normalizeTown(q).length < 2) return [];
  const { candidates } = parseQuery(q);
  const hits: (AddressHit & { s: number })[] = [];
  const seen = new Set<string>();
  const push = (h: AddressHit, s: number) => {
    if (seen.has(h.label)) return;
    seen.add(h.label);
    hits.push({ ...h, s });
  };
  candidates.forEach((c, ci) => {
    for (const it of idx.towns) {
      const sc = score(it, c.town);
      if (sc < 0 || (c.exact && sc !== 0)) continue;
      const base = ci * 10 + sc * 2; // 先の解釈・良い一致を優先
      const t = it.town;
      if (c.block) {
        const b = t.b.find((x) => x[0] === c.block);
        if (b) push({ label: blockLabel(t, b[0]), lat: b[1], lon: b[2], level: "block" }, base);
        else if (t.b.length === 0 || sc === 0) push({ label: townLabel(t), lat: t.lat, lon: t.lon, level: "town" }, base + 1);
      } else {
        push({ label: townLabel(t), lat: t.lat, lon: t.lon, level: "town" }, base + 1);
      }
    }
  });
  // 同じ一致度なら丁目・番の数字順（漢数字は正規化して比べる）
  const key = (h: AddressHit) => normalizeTown(h.label);
  hits.sort((a, b) => a.s - b.s || key(a).localeCompare(key(b), "ja", { numeric: true }));
  return hits.slice(0, limit).map(({ s: _s, ...h }) => {
    void _s;
    return h;
  });
}
