// 共有型定義：データ生成（scripts / lib/gtfs）・探索エンジン（lib/engine）・UI（components）の契約。
// 時刻はすべて「サービス日の 0 時からの秒数」。GTFS の 24:00 以降表記（例 25:10）はそのまま 86400 超の値になる。

/** 交通機関の種別（ユーザーが複数選択する単位） */
export type Mode = "subway" | "bus" | "toden" | "nippori_toneri";
export const ALL_MODES: Mode[] = ["subway", "bus", "toden", "nippori_toneri"];
export const MODE_LABELS: Record<Mode, string> = {
  subway: "都営地下鉄",
  bus: "都営バス",
  toden: "都電荒川線",
  nippori_toneri: "日暮里・舎人ライナー",
};

// ---------------------------------------------------------------------------
// ネットワークデータ（data/network.json.gz に保存される形）
// stop ID は鉄道とバスで衝突するため、"T:<stop_id>"（鉄道）/ "B:<stop_id>"（バス）の接頭辞をつける。
// ---------------------------------------------------------------------------

export interface NetStop {
  id: string; // "T:109" / "B:0001-01"
  name: string;
  lat: number;
  lon: number;
  mode: Mode; // この停留所に止まる交通機関（鉄道は路線から、バスは常に "bus"）
  code?: string; // 駅ナンバリング（"A-09" など）
  /**
   * 駅グループのキー。同じキーの停留所どうしは「駅構内乗換」として、徒歩上限に関係なく乗り換えられる。
   * 鉄道：同じ駅名で 500m 以内の駅（例：浅草線 大門 と 大江戸線 大門）→ "R:<駅名>"（同名の別駅は "R:<駅名>#2"）
   * バス：GTFS の parent_station（標柱をまとめた停留所）→ "B:<parent_station>"
   */
  stationKey: string;
}

export interface NetRoute {
  id: string; // "T:1" / "B:003"
  name: string; // "浅草線" / "市０１"
  mode: Mode;
  color: string; // "#FF535F"（データにない場合は種別の既定色）
  textColor: string; // "#FFFFFF"
}

export interface NetTrip {
  id: string;
  service: number; // services 配列のインデックス
  /** [arr0, dep0, arr1, dep1, ...]（パターンの停留所順） */
  times: number[];
}

/** 同じ停留所列を走る便の集まり（RAPTOR の "route"） */
export interface NetPattern {
  route: number; // routes 配列のインデックス
  headsign: string;
  stops: number[]; // stops 配列のインデックス（順番通り）
  /** 始発停留所の発車時刻の昇順。どの 2 便も途中で追い越さないこと（追い越す場合は別パターンに分割する） */
  trips: NetTrip[];
  shape?: number; // shapes 配列のインデックス（バスのみ、なければ停留所を結ぶ）
}

export interface NetService {
  id: string;
  /** 月〜日の 7 要素（0/1） */
  days: number[];
  start: string; // "YYYYMMDD"
  end: string; // "YYYYMMDD"
  added: string[]; // calendar_dates exception_type=1 の日付
  removed: string[]; // calendar_dates exception_type=2 の日付
}

export interface StationGroup {
  key: string; // NetStop.stationKey と同じ
  name: string;
  kind: "rail" | "bus";
  modes: Mode[];
  lat: number; // 構成する停留所の平均
  lon: number;
  stops: number[]; // stops 配列のインデックス
  /** 表示用の補足（鉄道なら "浅草線・大江戸線"、バスなら主な系統名を数件） */
  detail: string;
}

export interface FeedInfo {
  name: string; // "鉄道" / "バス"
  version: string;
  start: string;
  end: string;
}

export interface Network {
  generatedAt: string; // ISO8601
  feeds: FeedInfo[];
  stops: NetStop[];
  routes: NetRoute[];
  patterns: NetPattern[];
  services: NetService[];
  stations: StationGroup[];
  /** shape ごとの [lon, lat] 列 */
  shapes: [number, number][][];
}

// ---------------------------------------------------------------------------
// 検索 API（POST /api/route）
// ---------------------------------------------------------------------------

export type Place =
  | { type: "station"; key: string; name: string } // StationGroup.key
  | { type: "point"; lat: number; lon: number; name: string }; // 地図クリック・現在地

export type SearchMode = "fastest" | "fewest_transfers";
export const SEARCH_MODE_LABELS: Record<SearchMode, string> = {
  fastest: "最短時間",
  fewest_transfers: "最小乗換回数",
};

export interface WalkLimit {
  type: "time" | "distance";
  value: number; // type=time なら分、distance なら m。0 なら徒歩乗換なし（駅構内乗換のみ）
}

export interface SearchRequest {
  from: Place;
  to: Place;
  date: string; // "YYYY-MM-DD"（日本時間）
  time: string; // "HH:MM"
  timeType: "depart" | "arrive";
  mode: SearchMode;
  modes: Mode[]; // 使う交通機関（1 つ以上）
  walkLimit: WalkLimit; // 乗換時の徒歩の上限
  walkSpeed: number; // m/分（既定 80）
  accessLimit: number; // 出発地→最初の停留所、最後の停留所→目的地 の徒歩上限（m、既定 1000）
}

/** 道のりは直線距離 × この係数で見積もる */
export const WALK_DETOUR_FACTOR = 1.3;
/** 徒歩乗換エッジを作る道のり距離の上限（m）。UI の上限値もこれに合わせる */
export const MAX_WALK_DISTANCE = 2000;

export interface LegPlace {
  name: string;
  lat: number;
  lon: number;
  stopId?: string;
}

export interface WalkLeg {
  type: "walk";
  /** access: 出発地から / egress: 目的地まで / transfer: 停留所間の徒歩乗換 / station: 駅構内乗換 */
  kind: "access" | "egress" | "transfer" | "station";
  from: LegPlace;
  to: LegPlace;
  departure: number; // 検索日の 0 時からの秒数
  arrival: number;
  distance: number; // m（道のりの見積もり）
  geometry: [number, number][]; // [lon, lat]
}

export interface TransitLeg {
  type: "transit";
  mode: Mode;
  routeName: string;
  color: string;
  textColor: string;
  headsign: string;
  tripId: string;
  from: LegPlace;
  to: LegPlace;
  departure: number;
  arrival: number;
  /** 乗車〜降車の全停留所（両端を含む） */
  stops: { name: string; arrival: number; departure: number }[];
  geometry: [number, number][]; // [lon, lat]
}

export type Leg = WalkLeg | TransitLeg;

export interface Itinerary {
  departure: number; // 検索日の 0 時からの秒数
  arrival: number;
  duration: number; // 秒
  transfers: number; // 乗換回数 = 乗車回数 - 1
  walkDistance: number; // m（全徒歩区間の合計）
  legs: Leg[];
}

export interface SearchResponse {
  itineraries: Itinerary[]; // mode の基準で良い順
  /** 見つからなかったときなどの説明 */
  message?: string;
}

/** GET /stations.json（ビルド時に public/ へ生成）の要素 */
export type StationSummary = Omit<StationGroup, "stops">;
