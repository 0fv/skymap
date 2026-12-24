import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FULLOFCLOUDS // MAGI ASTRO — 天象战術観測網 · 观星条件与暗夜选址分析",
  description:
    "实时聚合 ECMWF、DWD ICON、NOAA GFS 气象云层模型、Lorenz 2025 天顶光害与 VIIRS 夜间灯光、NASA GIBS 红外卫星云图、地形海拔与月相星历，分析周边最近最适合观星的地点。",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "MAGI ASTRO",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#060405",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="dark">
      <body className="antialiased selection:bg-[#f08724] selection:text-[#060405]">
        {children}
      </body>
    </html>
  );
}
