# 都営ルート検索（非公式）

都営地下鉄・都営バス・都電荒川線・日暮里・舎人ライナーの都営交通だけを使って経路を検索する Web アプリです。

- 使う交通機関を複数選べる
- 徒歩乗換の上限を時間（分）または距離（m）で指定できる
- 「最短時間」と「最小乗換回数」の 2 種類で検索できる
- 出発地・目的地は駅名・停留所名、現在地、地図上の任意の地点で指定できる

本サービスは東京都交通局の公式サービスではありません。

## しくみ

- 東京都交通局が公開している GTFS（鉄道・バス）をビルド時に取得し、探索用のデータ `data/network.json.gz` に加工します（`scripts/build-data.ts`）。
- 経路探索は自作の RAPTOR（`lib/engine/`）で、Vercel Function（`app/api/route`）で実行します。
- 徒歩の道のりは直線距離 × 1.3 で見積もります。同じ駅名で近い駅（例：浅草線と大江戸線の大門）は「駅構内乗換」として扱い、徒歩上限に関係なく乗り換えられます。
- 地図は MapLibre GL JS と地理院タイルで描画します。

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

詳しくは [LICENSES.md](LICENSES.md) を参照してください。コードは [MIT License](LICENSE) です。
