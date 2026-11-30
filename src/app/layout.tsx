import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ShoeZe · 鞋择 — 篮球鞋选鞋 Agent",
  description:
    "12 维画像、现役鞋库与可溯源证据，ShoeZe 帮你在 Top10 里做决定，而不是给你 100 篇测评。",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body className="font-sans">{children}</body>
    </html>
  );
}
