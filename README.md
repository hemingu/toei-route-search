# 都営ルート検索（非公式）

都営地下鉄・都営バス・都電荒川線・日暮里・舎人ライナーの都営交通だけを使って経路を検索する Web アプリです。

- 使う交通機関を複数選べる
- 徒歩乗換の上限を時間（分）または距離（m）で指定できる
- 「最短時間」と「最小乗換回数」の 2 種類で検索できる
- 出発地・目的地は駅名・停留所名、住所、現在地、地図上の任意の地点で指定できる
- 現在時刻付近の検索では、リアルタイムの遅延を反映する（地下鉄・都電は通過実績、バスは車両位置からの推定）。選んだ経路で乗る便の現在位置を、地図と乗車前の停留所一覧に表示する
- 乗車区間ごとに「前後の便」を表示する。乗車停留所（同じ駅・停留所の別のりばを含む）から降車停留所まで乗り換えずに行ける便を、系統・路線を問わずに並べる

本サービスは東京都交通局の公式サービスではありません。

## しくみ

- 東京都交通局が公開している GTFS（鉄道・バス）をビルド時に取得し、探索用のデータ `data/network.json.gz` に加工します（`scripts/build-data.ts`）。
- 経路探索は自作の RAPTOR（`lib/engine/`）で、Vercel Function（`app/api/route`）で実行します。
- 乗換の徒歩は OpenStreetMap の道路・歩道から求めた道のりを使います（GitHub Actions で月 1 回計算し、GitHub Release「walk-data」に ODbL で公開、ビルド時に取得）。出発地・目的地から停留所までの徒歩は、同じ OSM の道路網（walkgraph.bin.gz）を使って検索のたびに道のりを求め、地図の徒歩の線も道なりに描きます。道路網に結びつけられなかった地点・停留所は直線距離 × 1.3 で見積もります。同じ駅名で近い駅（例：浅草線と大江戸線の大門）は「駅構内乗換」として扱い、徒歩上限に関係なく乗り換えられます。
- 地図は MapLibre GL JS と地理院タイルで描画します。
- 住所検索は国土交通省「位置参照情報」（東京都の街区・町丁目）をビルド時に取得し、都営交通の停留所周辺に絞った `data/address.json.gz` をサーバー内で検索します（`scripts/build-address.ts`、`lib/address/`、`/api/address`）。外部の住所検索 API は使いません。
- リアルタイム情報は GTFS-RT（`lib/realtime/`）を 30 秒キャッシュで取得します。遅延・運休した便は「その日だけ運休にした元の便」と「遅延込みの臨時便」に分けて探索に反映します（`lib/engine/realtime.ts`）。バスの推定遅延が 20 分を超え、同じ系統の別の便の時刻表でも位置の説明がつく場合は、便の取り違えを疑って反映しません（60 分超は常に反映しない）。車両の現在位置は `/api/vehicles` で返し、画面で 30 秒ごとに取り直します。`npx tsx scripts/rt-check.ts` で現在の遅延状況を確認できます。

## 開発

```bash
npm install
npm run data   # GTFS を取得してデータを生成（.cache/gtfs にキャッシュ）
npm run dev    # http://localhost:3000
npm test
```

## デプロイ

Vercel に GitHub 連携でデプロイします。`npm run build` の前（prebuild）に GTFS を取得するので、データは毎回のデプロイで最新になります。毎日の再デプロイは `.github/workflows/refresh-data.yml` が Vercel の Deploy Hook を呼んで行います（Secrets に `VERCEL_DEPLOY_HOOK_URL` が必要）。

## データ出典・ライセンス

- 時刻表・停留所データ：東京都交通局・公共交通オープンデータ協議会（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)）。経路探索用に加工して利用しています。
- 地図：[地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)
- 住所：街区レベル位置参照情報 国土交通省／大字・町丁目位置参照情報 国土交通省（加工して利用）
- 徒歩の道のり：© OpenStreetMap contributors（道のり表は ODbL 1.0）

詳しくは [LICENSES.md](LICENSES.md) を参照してください。コードは [MIT License](LICENSE) です。
