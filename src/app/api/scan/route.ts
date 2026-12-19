import { NextResponse } from "next/server";
import { evaluate, rank, recommendable } from "@/lib/forecast";
import { fetchTerrainHorizon } from "@/lib/horizon";
import { sampleLightPollutionBatch } from "@/lib/lightPollution";
import { fetchSpaceWeather, getUpcomingMeteorEvents } from "@/lib/spaceWeather";
import { discoverRealCandidateSpots } from "@/lib/spots";
import { weatherFor } from "@/lib/weather";
import { observingDate } from "@/lib/observingDate";
import { readOptionsAsync } from "@/lib/request";
import type { ScanResponse } from "@/lib/types";
export const dynamic = "force-dynamic";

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

const WEEKDAYS_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

async function handleScan(request: Request) {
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
  const [weather, light, horizons] = await Promise.all([
    weatherFor(grid, now),
    sampleLightPollutionBatch(grid, true),
    Promise.all(grid.map((s) => (s.isWater ? null : fetchTerrainHorizon(s.lat, s.lon)))),
  ]);
  const anchorDates = Array.from({ length: 5 }, (_, day) => observingDate(lat, lon, now, day));
  const nights = anchorDates.map((anchorDate, day) =>
    grid
      .map((site, i) =>
        evaluate(site, weather[i], light[i], settings, now, day, anchorDate, horizons[i], weather[0]),
      )
      .sort(rank),
  );
  const sortedSpots = nights[dayOffset];
  const bestSpot = sortedSpots.find(recommendable);
  const origin = sortedSpots.find((s) => s.id === "P-00")!;
  const fiveNights = nights.map((spots, idx) => {
    const d = anchorDates[idx];
    const ref = spots[0];
    const dow = d.getDay();
    return {
      dayOffset: idx,
      dateLabel: String(d.getMonth() + 1).padStart(2, "0") + "/" + String(d.getDate()).padStart(2, "0"),
      weekdayCn: idx === 0 ? "今夜" : idx === 1 ? "明夜" : WEEKDAYS_CN[dow],
      isWeekend: dow === 5 || dow === 6,
      moonIllumPct: ref.moon.illuminationPct,
      avgCloudPct: ref.consensusCloud ? Math.round(ref.consensusCloud.total) : null,
      confidence: ref.status === "unavailable" ? null : ref.forecastConfidence,
      bestScore: ref.status === "unavailable" ? null : ref.scores.total,
      grade: ref.grade,
      bestName: recommendable(ref) ? ref.name : null,
    };
  });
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
      viirsDate: "2016-01-01",
    },
    recommendedTargets: origin.targets,
    spots: sortedSpots,
    bestSpotId: bestSpot?.id ?? null,
    originSpotId: "P-00",
  };

  return NextResponse.json(response);
}

export async function GET(request: Request) {
  return handleScan(request);
}

export async function POST(request: Request) {
  return handleScan(request);
}
