import { NextResponse } from "next/server";
import { evaluate } from "@/lib/forecast";
import { fetchTerrainHorizon } from "@/lib/horizon";
import { sampleLightPollutionBatch } from "@/lib/lightPollution";
import { observingDate } from "@/lib/observingDate";
import { json, weatherFor } from "@/lib/weather";
import { readOptionsAsync } from "@/lib/request";
import { haversineKm } from "@/lib/utils";
export const dynamic = "force-dynamic";

async function handleProbe(request: Request) {
  const { lat, lon, originLat, originLon, savedSpots, settings, dayOffset } = await readOptionsAsync(request);
  const now = new Date();
  const distKm = Math.round(haversineKm(originLat, originLon, lat, lon));
  const [weather, light, geoRaw, horizonDeg] = await Promise.all([
    weatherFor(distKm ? [{ lat, lon }, { lat: originLat, lon: originLon }] : [{ lat, lon }], now),
    sampleLightPollutionBatch(
      [{ lat, lon, sqm: savedSpots.find((s) => haversineKm(lat, lon, s.lat, s.lon) < 0.05)?.sqm }],
      true,
    ),
    json<{ city?: string; locality?: string; principalSubdivision?: string; countryName?: string }>(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&localityLanguage=zh`,
      2800,
    ),
    fetchTerrainHorizon(lat, lon),
  ]);
  const isWater = Boolean(geoRaw && !geoRaw.countryName);
  const locParts = [geoRaw?.principalSubdivision, geoRaw?.city, geoRaw?.locality].filter(
    (v, i, arr) => Boolean(v) && arr.indexOf(v) === i,
  );
  const placeName = isWater
    ? `海域坐标 (${lat.toFixed(2)}°, ${lon.toFixed(2)}°)`
    : locParts.length > 0
      ? locParts.slice(-2).join(" · ")
      : `自选点 (${lat.toFixed(3)}°, ${lon.toFixed(3)}°)`;

  const anchorDate = observingDate(originLat, originLon, now, dayOffset);
  const spot = evaluate(
    {
      id: "PROBE",
      name: placeName,
      category: isWater ? "海域点选" : "地图点选",
      accessNote: isWater
        ? "当前点击位于水域/海洋，仅作气象与光害参考"
        : `自定义点选坐标 ${lat.toFixed(4)}°, ${lon.toFixed(4)}° · 距基准点 ${distKm}km`,
      isWater,
      source: "GEO_FILL",
      sector: "CUSTOM-PROBE",
      bearing: "CUSTOM",
      distanceKm: distKm,
      lat,
      lon,
    },
    weather[0],
    light[0],
    settings,
    now,
    dayOffset,
    anchorDate,
    horizonDeg,
    weather[1] ?? weather[0],
  );
  return NextResponse.json({ spot });
}

export async function GET(request: Request) {
  return handleProbe(request);
}

export async function POST(request: Request) {
  return handleProbe(request);
}
