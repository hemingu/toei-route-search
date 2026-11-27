import type { Metadata } from "next";
import Link from "next/link";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "都営ルート検索（非公式）",
  description:
    "都営地下鉄・都営バス・都電荒川線・日暮里・舎人ライナーだけを使った経路検索。都営交通のみで行ける最短ルートを探せます。",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja">
      <body>
        {children}
        <footer className="site-footer">
          <p>
            データ出典：東京都交通局・公共交通オープンデータ協議会（CC BY 4.0）／
            地図：地理院タイル／住所：位置参照情報（国土交通省）／徒歩の道のり：© OpenStreetMap contributors／ <Link href="/about">このサービスについて</Link>
          </p>
          <p>
            本サービスは東京都交通局の公式サービスではありません／作成：hemingu（
            <a href="https://github.com/hemingu/toei-route-search" target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
            ・
            <a href="https://x.com/hemingu__" target="_blank" rel="noopener noreferrer">
              X
            </a>
            ）
          </p>
        </footer>
        <Analytics />
      </body>
    </html>
  );
}
