import type { SavedSpot, TargetMode } from "./types";
import { parseDisabledModels } from "./forecastModels";
import { findCatalogTarget, recommendedModeForTarget } from "./targets";
import { clamp } from "./utils";

type RawInput = {
  lat?: unknown;
  lon?: unknown;
  originLat?: unknown;
  originLon?: unknown;
  scanTimestamp?: unknown;
  name?: unknown;
  day?: unknown;
  radius?: unknown;
  mode?: unknown;
  includeAifs?: unknown;
  disabledModels?: unknown;
  targetMode?: unknown;
  targetCode?: unknown;
  durationMode?: unknown;
  desiredMinutes?: unknown;
  setupMinutes?: unknown;
  customSpots?: unknown;
  originIsWater?: unknown;
};

function toNum(raw: unknown, fallback: number) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed && Number.isFinite(Number(trimmed))) return Number(trimmed);
  }
  return fallback;
}

function normalizeOptions(raw: RawInput) {
  const lat = clamp(toNum(raw.lat, 39.9042), -85, 85);
  const lon = clamp(toNum(raw.lon, 116.4074), -180, 180);
  const mode = raw.mode;
  const target = raw.targetMode;
  const targetMode: TargetMode =
    target === "milkyway" ||
    target === "planetary" ||
    target === "meteor" ||
    target === "cluster" ||
    target === "nebula"
      ? target
      : "deepsky";
  const targetCode =
    typeof raw.targetCode === "string" && raw.targetCode.trim()
      ? (findCatalogTarget(raw.targetCode)?.code ?? null)
      : null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : "北京";

  return {
    lat,
    lon,
    originLat: clamp(toNum(raw.originLat, lat), -85, 85),
    originLon: clamp(toNum(raw.originLon, lon), -180, 180),
    scanTimestamp: typeof raw.scanTimestamp === "string" ? Date.parse(raw.scanTimestamp) : NaN,
    originIsWater: raw.originIsWater === true || raw.originIsWater === "true" || raw.originIsWater === "1",
    name,
    dayOffset: clamp(Math.trunc(toNum(raw.day, 0)), 0, 4),
    savedSpots: parseSpots(raw.customSpots ?? null),
    settings: {
      disabledModels: parseDisabledModels(
        raw.disabledModels ?? (["false", "0"].includes(String(raw.includeAifs)) ? "aifs" : ""),
      ),
      targetMode: recommendedModeForTarget(targetCode) ?? targetMode,
      targetCode,
      durationMode: raw.durationMode === "strict" ? "strict" : "flexible",
      desiredMinutes:
        raw.desiredMinutes == null || raw.desiredMinutes === ""
          ? undefined
          : clamp(Math.round(toNum(raw.desiredMinutes, 30)), 30, 1440),
      setupMinutes: clamp(Math.round(toNum(raw.setupMinutes, 0)), 0, 1440),
      mode: mode === "nearby" || mode === "darksky" ? mode : "balanced",
      radiusKm: clamp(Math.round(toNum(raw.radius, 120)), 30, 260),
    } as const,
  };
}

export function readOptions(request: Request) {
  const params = new URL(request.url).searchParams;
  return normalizeOptions({
    lat: params.get("lat"),
    lon: params.get("lon"),
    originLat: params.get("originLat"),
    originLon: params.get("originLon"),
    scanTimestamp: params.get("scanTimestamp"),
    name: params.get("name"),
    day: params.get("day"),
    radius: params.get("radius"),
    mode: params.get("mode"),
    includeAifs: params.get("includeAifs"),
    disabledModels: params.get("disabledModels"),
    targetMode: params.get("targetMode"),
    targetCode: params.get("targetCode"),
    durationMode: params.get("durationMode"),
    desiredMinutes: params.get("desiredMinutes"),
    setupMinutes: params.get("setupMinutes"),
    customSpots: params.get("customSpots"),
    originIsWater: params.get("originIsWater"),
  });
}

export async function readOptionsAsync(request: Request) {
  if (request.method === "POST") {
    try {
      const body = (await request.json()) as RawInput;
      return normalizeOptions(body ?? {});
    } catch {
      return readOptions(request);
    }
  }
  return readOptions(request);
}

export function parseSpots(raw: unknown): SavedSpot[] {
  try {
    const items = typeof raw === "string" ? JSON.parse(raw || "[]") : raw;
    if (!Array.isArray(items)) return [];
    return items
      .filter(
        (s) =>
          typeof s?.name === "string" &&
          Number.isFinite(s.lat) &&
          Math.abs(s.lat) <= 85 &&
          Number.isFinite(s.lon) &&
          Math.abs(s.lon) <= 180,
      )
      .slice(0, 8)
      .map((s) => ({
        ...s,
        sqm: Number.isFinite(s.sqm) && s.sqm >= 15 && s.sqm <= 23 ? s.sqm : undefined,
        name: s.name.slice(0, 80),
        category: typeof s.category === "string" ? s.category.slice(0, 40) : "★ 我的收藏",
        accessNote: typeof s.accessNote === "string" ? s.accessNote.slice(0, 140) : "",
        isWater: Boolean(s.isWater || s.category === "海域点选"),
      }));
  } catch {
    return [];
  }
}
