import type { SavedSpot, TargetMode } from "./types";
import { clamp } from "./utils";

export function readOptions(request: Request) {
  const params = new URL(request.url).searchParams;
  const read = (key: string, fallback: number) => {
    const raw = params.get(key)?.trim();
    return raw && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
  };
  const lat = clamp(read("lat", 39.9042), -85, 85);
  const lon = clamp(read("lon", 116.4074), -180, 180);
  const mode = params.get("mode");
  const target = params.get("targetMode");
  const targetMode: TargetMode =
    target === "milkyway" || target === "planetary" || target === "meteor" ? target : "deepsky";
  return {
    lat,
    lon,
    originLat: read("originLat", lat),
    originLon: read("originLon", lon),
    name: params.get("name")?.slice(0, 48) || "北京",
    dayOffset: clamp(Math.trunc(read("day", 0)), 0, 4),
    savedSpots: parseSpots(params.get("customSpots")),
    settings: {
      targetMode,
      mode: mode === "nearby" || mode === "darksky" ? mode : "balanced",
      radiusKm: clamp(Math.round(read("radius", 120)), 30, 260),
    } as const,
  };
}
export function parseSpots(raw: string | null): SavedSpot[] {
  try {
    const items = JSON.parse(raw || "[]");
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
        accessNote: typeof s.accessNote === "string" ? s.accessNote.slice(0, 140) : "",
      }));
  } catch {
    return [];
  }
}
