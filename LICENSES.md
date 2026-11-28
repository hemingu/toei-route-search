# ライセンス・利用条件の調査メモ

調査日：2026-11-27。非商用での公開を前提に、将来の商用利用も見据えて整理した。

## 1. 時刻表・停留所データ（東京都交通局 GTFS）

| 項目 | 内容 |
|---|---|
| 提供元 | 東京都交通局 / 公共交通オープンデータ協議会（公共交通オープンデータセンター） |
| データセット | 鉄道関連情報（GTFS）：都営地下鉄・東京さくらトラム（都電荒川線）・日暮里・舎人ライナー<br>バス関連情報（GTFS-JP）：都営バス |
| 取得元 | `https://api-public.odpt.org/api/v4/files/Toei/data/Toei-Train-GTFS.zip`<br>`https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip`（アクセストークン不要） |
| ライセンス | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)（ckan.odpt.org の東京都交通局の全データセット） |
| 商用利用 | 可 |
| 必要な対応 | ・出典の表示「東京都交通局・公共交通オープンデータ協議会」<br>・ライセンス名とリンクの表示<br>・加工した旨の表示（経路探索用にデータを加工している）<br>・公式サービスと誤認させない。正確性・完全性を保証しない旨の注記 |
| 本アプリでの対応 | フッターと `/about` に出典・ライセンス・加工の旨・免責を表示 |

### リアルタイム情報（GTFS-RT）

| フィード | URL（トークン不要） | ライセンス |
|---|---|---|
| 鉄道 TripUpdate（地下鉄・都電） | `https://api-public.odpt.org/api/v4/gtfs/realtime/toei_odpt_train_trip_update` | CC BY 4.0 |
| 鉄道 VehiclePosition | `https://api-public.odpt.org/api/v4/gtfs/realtime/toei_odpt_train_vehicle` | CC BY 4.0 |
| 鉄道 Alert（運行情報） | `https://api-public.odpt.org/api/v4/gtfs/realtime/toei_odpt_train_alert` | CC BY 4.0 |
| バス VehiclePosition | `https://api-public.odpt.org/api/v4/gtfs/realtime/ToeiBus` | CC BY 4.0 |

出典表示は時刻表データと同じ。日暮里・舎人ライナーの遅延情報と、バスの TripUpdate は提供されていない（バスは車両位置から推定）。

注意：
- `api.odpt.org`（トークン付き）の API には別途「公共交通オープンデータ基本ライセンス」と開発者サイトの利用規約がかかる。本アプリはトークン不要の `api-public` のデータだけを使う。
- 東京都交通局のロゴ、路線記号マーク、「都営」を使った公式と紛らわしい名称・デザインは使わない。路線の色は GTFS の `route_color` に含まれるデータとして表示する。

## 2. 地図タイル（国土地理院）

| 項目 | 内容 |
|---|---|
| 利用タイル | 地理院タイル（淡色地図） `https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png` |
| 条件 | [国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html)（CC BY 4.0 互換）。出典「地理院タイル」の表示が必要 |
| 商用利用 | 可。サービスにタイルを読み込んで表示するだけなら測量法の申請は不要 |
| 本アプリでの対応 | 地図の右下とフッターに「地理院タイル」を表示 |

## 2-2. 住所検索（国土交通省 位置参照情報）

| 項目 | 内容 |
|---|---|
| データ | 街区レベル位置参照情報（東京都 24.0a、令和7年）／大字・町丁目レベル位置参照情報（東京都 19.0b） |
| 取得元 | `https://nlftp.mlit.go.jp/isj/dls/data/24.0a/13000-24.0a.zip`、`.../19.0b/13000-19.0b.zip`（[利用規約](https://nlftp.mlit.go.jp/isj/agreement.html)） |
| 条件 | 出典の表示「街区レベル位置参照情報 国土交通省」「大字・町丁目位置参照情報 国土交通省」（年度・加工者の記載を推奨）。高精度の測量・証明には使用不可。無保証。利用をもって規約に同意したものとみなされる |
| 商用利用 | **規約に明記なし**（許可も禁止もされていない）。商用化の前に国土交通省に確認する |
| 本アプリでの対応 | フッターと `/about` に出典を表示。都営交通の停留所周辺に絞って加工し、サーバー内で検索（入力は外部に送らない） |

新しい版が公開されたら `scripts/build-address.ts` の `VERSIONS` を更新する。

## 2-3. 徒歩の道のり（OpenStreetMap）

| 項目 | 内容 |
|---|---|
| データ | OpenStreetMap（Geofabrik の関東抽出 `kanto-latest.osm.pbf`）の歩行可能な道路・歩道 |
| 取得 | GitHub Actions（`.github/workflows/walk-data.yml`）で月 1 回取得し、停留所間の道のり表（`walk.json.gz`）と、地図に徒歩の線を描くための道路網（`walkgraph.bin.gz`、停留所から 2.3km 以内に絞り、分岐のない道をまとめたもの）を作る |
| ライセンス | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。出典「© OpenStreetMap contributors」の表示が必要 |
| 商用利用 | 可 |
| 継承（share-alike） | 道のり表と道路網は派生データベースにあたるため、GitHub Release「walk-data」で ODbL 1.0 として公開している。経路検索の結果（距離の表示・地図の徒歩の線）は生成物（Produced Work）で、出典表示のみ必要 |
| 本アプリでの対応 | フッターと `/about` に出典と ODbL の公開先を表示 |

## 3. ホスティング・アクセス解析（Vercel）

| 項目 | 内容 |
|---|---|
| Hobby（無料）プラン | **個人の非商用利用に限る**（[Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines)）。広告収入や有料機能など、商用にした時点で Pro プランが必要 |
| Web Analytics | Cookie を使わない匿名集計。Hobby ではイベント数の月間上限あり |
| 商用化時 | Pro プランへの移行が必要（チーム単位の月額課金） |

## 4. 使用している OSS

| ライブラリ | ライセンス |
|---|---|
| Next.js / React | MIT |
| MapLibre GL JS | BSD-3-Clause |
| @vercel/analytics | MIT |
| gtfs-realtime-bindings | Apache-2.0 |
| fflate | MIT |
| csv-parse | MIT |

いずれも商用利用可。配布物に著作権表示を残す（npm パッケージに同梱されている）。

## 5. 本リポジトリのコード

MIT ライセンス（`LICENSE`）。リポジトリに GTFS データそのものは含めず、ビルド時に取得・加工する。

## 6. 商用化するときのチェックリスト

- [ ] Vercel を Pro プランに移行する（または別のホスティングに移る）
- [ ] GTFS の最新の利用条件を ckan.odpt.org で再確認する（ライセンス変更がないか）
- [ ] 位置参照情報の商用利用の可否を国土交通省に確認する
- [ ] 地理院タイルの大量アクセスにあたらないか確認する（大量に使うなら自前タイルや他社の商用タイルも検討）
- [ ] 運賃表示を追加する場合は、運賃データの正確性について注記を強める
- [ ] 利用規約・プライバシーポリシーのページを整える
