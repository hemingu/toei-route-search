import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "このサービスについて｜都営ルート検索（非公式）",
};

export default function AboutPage() {
  return (
    <main className="about">
      <p>
        <Link href="/">← 経路検索に戻る</Link>
      </p>
      <h1>このサービスについて・出典・利用条件</h1>

      <p className="notice">
        本サービスは東京都交通局の公式サービスではありません。都営地下鉄・都営バス・都電荒川線・日暮里・舎人ライナーのみを利用した経路を探す、個人による非公式のサービスです。
      </p>

      <h2>運営者・お問い合わせ</h2>
      <ul>
        <li>運営者：hemingu</li>
        <li>
          ご意見・不具合の報告：
          <a href="https://github.com/hemingu/toei-route-search/issues" target="_blank" rel="noopener noreferrer">
            GitHub の Issues
          </a>
          （GitHub アカウントが必要です）
        </li>
        <li>
          X：
          <a href="https://x.com/hemingu__" target="_blank" rel="noopener noreferrer">
            @hemingu__
          </a>
        </li>
        <li>
          ソースコード：
          <a href="https://github.com/hemingu/toei-route-search" target="_blank" rel="noopener noreferrer">
            github.com/hemingu/toei-route-search
          </a>
          （MIT License）
        </li>
      </ul>
      <p>
        経路や時刻がおかしいと感じたときは、検索結果ページの URL（出発地・目的地・日時が含まれます）と、使う交通機関・徒歩の上限の設定を添えてお知らせください。
      </p>

      <h2>データの出典</h2>
      <ul>
        <li>
          東京都交通局（
          <a href="https://www.kotsu.metro.tokyo.jp/" target="_blank" rel="noopener noreferrer">
            https://www.kotsu.metro.tokyo.jp/
          </a>
          ）
        </li>
        <li>
          公共交通オープンデータ協議会（
          <a href="https://www.odpt.org/" target="_blank" rel="noopener noreferrer">
            https://www.odpt.org/
          </a>
          ）
        </li>
      </ul>
      <p>
        ライセンス：
        <a href="https://creativecommons.org/licenses/by/4.0/deed.ja" target="_blank" rel="noopener noreferrer">
          クリエイティブ・コモンズ 表示 4.0 国際（CC BY 4.0）
        </a>
      </p>
      <p>提供されたデータは、本サービスが経路探索用に加工して利用しています。</p>

      <h2>免責事項</h2>
      <p>
        本サービスで提供する情報は公共交通オープンデータセンターを通じて提供されたデータを利用していますが、その正確性・完全性・最新性を保証するものではありません。実際の運行状況とは異なる場合があります。本サービスの利用により生じた損害について一切の責任を負いません。本サービスに関するお問い合わせを東京都交通局および公共交通オープンデータ協議会に行わないでください（お問い合わせは上記の運営者の窓口へお願いします）。
      </p>

      <h2>経路の計算方法</h2>
      <ul>
        <li>
          乗換の徒歩距離と、出発地・目的地から停留所までの徒歩距離は、OpenStreetMap の道路・歩道のデータから求めた道のりです（地点や停留所を最寄りの道に結びつけて計算）。駅の地下通路や施設内の通路は反映されないことがあります。道路データに結びつけられなかった地点・停留所は、直線距離×1.3 で見積もっています。
        </li>
        <li>同一駅名の駅間（路線が異なる場合を含む）は、駅構内乗換として扱います。</li>
        <li>基本は時刻表（計画ダイヤ）に基づいて計算します。現在時刻付近の検索では、下記のリアルタイム情報による遅延を反映できます。</li>
        <li>運賃は表示しません。</li>
      </ul>

      <h2>リアルタイム情報について</h2>
      <ul>
        <li>
          都営地下鉄・都電荒川線は、GTFS-RT の TripUpdate（通過実績）から現在の遅れを求め、その後の停車駅にも同じ遅れが続くと仮定して反映します。
        </li>
        <li>都営バスは、車両位置（VehiclePosition）と時刻表から遅れを推定します。</li>
        <li>日暮里・舎人ライナーは遅延情報が提供されていないため、時刻表どおりです。</li>
        <li>情報は約30秒ごとに更新されます。</li>
        <li>
          検索結果では、乗る便の現在位置を地図と乗車前の停留所一覧に表示します。バスは車両の位置そのもの、地下鉄・都電は駅単位の情報（停車中・次の駅へ向かっている）と時刻表から見積もったおおよその位置です。便の割り当てが疑わしいバスは表示しません。
        </li>
        <li>
          出典は上記と同じく東京都交通局・公共交通オープンデータ協議会（CC BY 4.0）です。正確性は保証できません。実際の運行状況とは異なる場合があります。
        </li>
      </ul>

      <h2>地図</h2>
      <p>
        地図は
        <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">
          国土地理院（地理院タイル）
        </a>
        を利用しています。
      </p>

      <h2>住所検索</h2>
      <p>
        住所の検索には、国土交通省の
        <a href="https://nlftp.mlit.go.jp/isj/" target="_blank" rel="noopener noreferrer">
          位置参照情報
        </a>
        （「街区レベル位置参照情報 国土交通省」「大字・町丁目位置参照情報 国土交通省」、東京都、令和7年）を、都営交通の停留所の周辺に絞って加工して利用しています。
        位置は街区（「〇番」）または町丁目の代表地点で、建物の位置とは異なります。入力した住所は本サービスのサーバー内で検索し、外部には送信しません。
      </p>

      <h2>徒歩の道のり</h2>
      <p>
        乗換の徒歩距離の計算と、地図に描く徒歩の線に
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
          © OpenStreetMap contributors
        </a>
        のデータを利用しています。計算した停留所間の道のりの表と、線を描くために停留所の周辺だけに絞った道路網は派生データベースとして、
        <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener noreferrer">
          Open Database License (ODbL) 1.0
        </a>
        で
        <a href="https://github.com/hemingu/toei-route-search/releases/tag/walk-data" target="_blank" rel="noopener noreferrer">
          公開
        </a>
        しています。
      </p>

      <h2>利用しているオープンソースソフトウェア</h2>
      <ul>
        <li>Next.js（MIT License）</li>
        <li>MapLibre GL JS（BSD-3-Clause License）</li>
        <li>gtfs-realtime-bindings（Apache License 2.0）</li>
      </ul>

      <h2>アクセス解析</h2>
      <p>
        サービスの改善のため、Vercel Web Analytics を利用しています。Cookie を使用せず、個人を特定しない匿名の集計のみを行います。
      </p>
    </main>
  );
}
