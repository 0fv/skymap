import { NextResponse } from "next/server";
import { buildCalendars, evaluate } from "@/lib/forecast";
import { fetchTerrainHorizon } from "@/lib/horizon";
import { sampleLightPollutionBatch } from "@/lib/lightPollution";
import { observingDates } from "@/lib/observingDate";
import { json, weatherFor } from "@/lib/weather";
import { readOptionsAsync } from "@/lib/request";
import type { RealSpotCandidate } from "@/lib/spots";
import { haversineKm } from "@/lib/utils";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleProbe(request: Request) {
  const { lat, lon, originLat, originLon, savedSpots, settings, dayOffset, scanTimestamp } =
    await readOptionsAsync(request);
  const now = new Date();
  const distKm = Math.round(haversineKm(originLat, originLon, lat, lon));
  const [weather, light, geoRaw, horizonDeg] = await Promise.all([
    weatherFor(
      distKm ? [{ lat, lon }, { lat: originLat, lon: originLon }] : [{ lat, lon }],
      now,
      settings.disabledModels,
    ),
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

  // A probe may arrive after dawn. Keep the displayed calendar anchor but
  // still exclude elapsed observation windows using the actual current time.
  const scanTime = scanTimestamp > 0 && scanTimestamp <= +now ? new Date(scanTimestamp) : now;
  const anchorDates = observingDates(originLat, originLon, scanTime);
  const site: RealSpotCandidate = {
    id: "PROBE",
    name: placeName,
    category: isWater ? "海域点选" : "自选机位",
    accessNote: isWater
      ? "所选坐标位于水域/海洋，仅作气象与光害参考"
      : `自选坐标 ${lat.toFixed(6)}°, ${lon.toFixed(6)}° · 距基准点 ${distKm}km`,
    isWater,
    source: "GEO_FILL",
    sector: "CUSTOM-PROBE",
    bearing: "CUSTOM",
    distanceKm: distKm,
    lat,
    lon,
  };
  const { spots: [spot] } = buildCalendars(anchorDates, dayOffset, (anchorDate, day, summaryOnly) => [
    evaluate(site, weather[0], light[0], settings, now, day, anchorDate, horizonDeg, weather[1] ?? weather[0], summaryOnly),
  ]);
  return NextResponse.json({ spot });
}

export async function GET(request: Request) {
  try {
    return await handleProbe(request);
  } catch (err) {
    console.error("[/api/probe GET]", err);
    return NextResponse.json({ error: "单点探测服务暂时不可用，请稍后重试" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    return await handleProbe(request);
  } catch (err) {
    console.error("[/api/probe POST]", err);
    return NextResponse.json({ error: "单点探测服务暂时不可用，请稍后重试" }, { status: 500 });
  }
}
