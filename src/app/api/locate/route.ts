import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const lat = request.headers.get("x-vercel-ip-latitude");
  const lon = request.headers.get("x-vercel-ip-longitude");
  const city = request.headers.get("x-vercel-ip-city");
  if (process.env.VERCEL && lat && lon && Math.abs(Number(lat)) <= 85 && Math.abs(Number(lon)) <= 180) {
    let name = "当前城市";
    if (city)
      try {
        name = decodeURIComponent(city);
      } catch {
        /* retain generic label */
      }
    return NextResponse.json({ source: "vercel_ip", name, lat: Number(lat), lon: Number(lon) });
  }
  return NextResponse.json({ source: "default", name: "北京（默认）", lat: 39.9042, lon: 116.4074 });
}
