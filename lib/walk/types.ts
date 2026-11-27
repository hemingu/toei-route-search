// 停留所間の道なりの徒歩距離（OpenStreetMap の歩行者ネットワークから計算）
// ライセンス：ODbL 1.0（© OpenStreetMap contributors）。GitHub Release「walk-data」で公開する。

/** data/walk.json.gz の形 */
export interface WalkTable {
  generatedAt: string; // ISO8601
  /** 元データ（"Geofabrik kanto-latest.osm.pbf" など）と OSM データの時点 */
  source: string;
  osmTimestamp?: string;
  /** 計算した道のりの上限（m）。これを超える組み合わせは含まない */
  maxDistance: number;
  /** 停留所 ID（NetStop.id、"T:109" / "B:0001-01"） */
  stops: string[];
  /**
   * 隣接リスト（CSR）。stops[i] から歩いて行ける停留所は to[off[i]] 〜 to[off[i+1]-1]、
   * その道のり（m、整数）は dist の同じ位置。距離の昇順。両方向とも格納する。
   * 同じ stationKey どうし（駅構内乗換）も含めてよい（使う側で除外する）。
   */
  off: number[];
  to: number[];
  dist: number[];
  /** 道路網に近づけなかった（100m 以内に歩ける道がなかった）停留所の ID */
  unsnapped: string[];
}

/** 停留所を道路網に結びつけるときの最大距離（m） */
export const SNAP_MAX_DISTANCE = 100;
