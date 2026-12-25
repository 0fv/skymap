import { lightYear } from "@/lib/nightSky";
import { NextResponse } from "next/server";
import { buildCalendars, evaluate, recommendable } from "@/lib/forecast";
import { fetchTerrainHorizon } from "@/lib/horizon";
import { sampleLightPollutionBatch } from "@/lib/lightPollution";
import { fetchSpaceWeather, getUpcomingMeteorEvents } from "@/lib/spaceWeather";
import { discoverRealCandidateSpots } from "@/lib/spots";
import { weatherFor } from "@/lib/weather";
import { observingDates } from "@/lib/observingDate";
import { readOptionsAsync } from "@/lib/request";
import type { ScanResponse } from "@/lib/types";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function buildIrFrames(
  now: Date,
  layerId: string,
  matrixSet: string,
): Array<{ timeIso: string; label: string; tileUrl: string }> {
  // NASA GIBS geostationary NRT supports 10-min / 30-min timestamps; generate 6 frames over the past 3 hours
  const frames: Array<{ timeIso: string; label: string; tileUrl: string }> = [];
  // Round down to nearest 30 minutes and step back 30 min for NRT availability
  const roundedMs = Math.floor(now.getTime() / (30 * 60_000)) * (30 * 60_000) - 30 * 60_000;

  for (let i = 5; i >= 0; i--) {
    const t = new Date(roundedMs - i * 30 * 60_000);
    const iso = t.toISOString().replace(/\.\d{3}Z$/, "Z");
    const minsAgo = (i + 1) * 30;
    const label = i === 0 ? "最新 LIVE" : `-${(minsAgo / 60).toFixed(1)}h`;
    const timeSegment = i === 0 ? "default" : iso;
    frames.push({
      timeIso: iso,
      label,
      tileUrl: `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layerId}/default/${timeSegment}/${matrixSet}/{z}/{y}/{x}.png`,
    });
  }
  return frames;
}

async function handleScan(request: Request) {
  const t0 = performance.now();
  const {
    lat,
    lon,
    name: originName,
    originIsWater,
    settings,
    dayOffset,
    savedSpots,
  } = await readOptionsAsync(request);
  const now = new Date();
  const { radiusKm, mode, targetMode, targetCode } = settings;
  const [grid, spaceWeather] = await Promise.all([
    discoverRealCandidateSpots(originName, lat, lon, radiusKm, savedSpots, originIsWater, mode),
    fetchSpaceWeather(lat),
  ]);
  const tSpots = performance.now();
  const [weather, light, horizons] = await Promise.all([
    weatherFor(grid, now, settings.disabledModels),
    sampleLightPollutionBatch(grid, true),
    Promise.all(grid.map((s) => (s.isWater ? null : fetchTerrainHorizon(s.lat, s.lon)))),
  ]);
  const tFetch = performance.now();
  const anchorDates = observingDates(lat, lon, now);
  const { spots: sortedSpots, fiveNights } = buildCalendars(anchorDates, dayOffset, (anchorDate, day, summaryOnly) =>
    grid.map((site, i) =>
      evaluate(site, weather[i], light[i], settings, now, day, anchorDate, horizons[i], weather[0], summaryOnly),
    ),
  );
  const tEval = performance.now();
  const bestSpot = sortedSpots.find(recommendable);
  const origin = sortedSpots.find((s) => s.id === "P-00")!;
  let irLayerId = "Himawari_AHI_Band13_Clean_Infrared";
  let irMatrix = "GoogleMapsCompatible_Level6";
  let irSourceName = "HIMAWARI-9 AHI B13 IR (NRT)";
  let irMaxNativeZoom = 6;

  if (lon < -30 && lon > -160) {
    irLayerId = "GOES-East_ABI_Band13_Clean_Infrared";
    irMatrix = "GoogleMapsCompatible_Level6";
    irSourceName = "GOES-EAST ABI B13 IR (NRT)";
    irMaxNativeZoom = 6;
  } else if (lon >= -30 && lon < 60) {
    irLayerId = "VIIRS_SNPP_Brightness_Temp_BandI5_Night";
    irMatrix = "GoogleMapsCompatible_Level7";
    irSourceName = "VIIRS SNPP BAND-I5 IR";
    irMaxNativeZoom = 7;
  }

  const irFrames = buildIrFrames(now, irLayerId, irMatrix);
  const irTileUrl = irFrames[irFrames.length - 1].tileUrl;

  const response: ScanResponse = {
    timestamp: now.toISOString(),
    origin: {
      name: originName,
      lat,
      lon,
      elevationM: origin.elevationM,
    },
    radiusKm,
    mode,
    targetMode,
    targetCode,
    dayOffset,
    fiveNights,
    spaceWeather,
    meteorEvents: getUpcomingMeteorEvents(anchorDates[dayOffset]),
    moon: origin.moon,
    twilight: origin.twilight,
    satellite: {
      irTileUrl,
      irLayerId,
      irSourceName,
      irMaxNativeZoom,
      irFrames,
      viirsDate: `${lightYear}-01-01`,
    },
    recommendedTargets: origin.targets,
    spots: sortedSpots,
    bestSpotId: bestSpot?.id ?? null,
    originSpotId: "P-00",
  };

  const serverTiming = [
    `spots;dur=${Math.round(tSpots - t0)}`,
    `fetch;dur=${Math.round(tFetch - tSpots)}`,
    `eval;dur=${Math.round(tEval - tFetch)}`,
    `total;dur=${Math.round(performance.now() - t0)}`,
  ].join(", ");

  return NextResponse.json(response, {
    headers: { "Server-Timing": serverTiming },
  });
}

export async function GET(request: Request) {
  try {
    return await handleScan(request);
  } catch (err) {
    console.error("[/api/scan GET]", err);
    return NextResponse.json({ error: "扫描服务暂时不可用，请稍后重试" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    return await handleScan(request);
  } catch (err) {
    console.error("[/api/scan POST]", err);
    return NextResponse.json({ error: "扫描服务暂时不可用，请稍后重试" }, { status: 500 });
  }
}
