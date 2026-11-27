// 住所検索（国土交通省 位置参照情報）の型

/** data/address.json.gz の形 */
export interface AddressData {
  generatedAt: string;
  sources: { gaiku: string; oaza: string }; // データのバージョン（"24.0a" など）
  towns: AddressTown[];
}

export interface AddressTown {
  c: string; // 市区町村名（"千代田区"）
  t: string; // 大字・丁目名（小字があれば連結。"永田町一丁目"）
  lat: number; // 町丁目の代表点
  lon: number;
  /** 住居表示なら 1（"6番"）、地番なら 0（"6番地"） */
  j: 0 | 1;
  /** 街区：[街区符号・地番, 緯度, 経度]（街区レベルのデータがない町丁目は空） */
  b: [string, number, number][];
}

/** GET /api/address?q= の結果 */
export interface AddressHit {
  label: string; // "千代田区永田町一丁目6番"
  lat: number;
  lon: number;
  level: "block" | "town";
}
