import { NextResponse } from "next/server";
import { fetchTerrainHorizon } from "@/lib/horizon";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get("lat")?.trim() || NaN);
  const lon = Number(params.get("lon")?.trim() || NaN);
  const raw = params.get("elev");
  const elev = raw === null ? null : Number(raw.trim() || NaN);
  if (
    !Number.isFinite(lat) ||
    Math.abs(lat) > 85 ||
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180 ||
    (elev !== null && !Number.isFinite(elev))
  ) {
    return NextResponse.json({ error: "Invalid coordinates or elevation" }, { status: 400 });
  }
  return NextResponse.json({ horizonDeg: await fetchTerrainHorizon(lat, lon, elev) });
}
