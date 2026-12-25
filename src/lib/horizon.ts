import { memoizeAsync } from "./cache";
import { destinationPoint, latLonToTilePixel, round1 } from "./utils";
import { PNG } from "pngjs";

const EARTH_EFFECTIVE_RADIUS_M = 6_371_000 / 0.87;
const BEARINGS = 72;
// Near ridges subtend larger angles. Keep the previous radii and add intermediate and distant samples.
const DISTANCES_KM = [
  0.2, 0.3, 0.4, 0.5, 0.65, 0.8, 1, 1.2, 1.5, 1.8, 2, 2.3, 2.6, 3, 3.4, 3.8, 4.2, 4.6, 5, 5.5, 6, 7, 8, 9, 10,
  11, 12, 13.5, 15, 17, 19, 21, 23, 26, 29, 32, 36, 40, 45, 50,
];
// Cap decoded tile memory at 64 MiB. Cache the underlying terrain, not observer-specific angles.
const tiles = memoizeAsync<Buffer | null>(256, 30 * 86400_000);

export function horizonAngleDeg(h0Meters: number, h1Meters: number, distKm: number): number {
  const d = distKm * 1000;
  if (d <= 0) return 0;
  const drop = (d * d) / (2 * EARTH_EFFECTIVE_RADIUS_M);
  return Math.max(0, round1((Math.atan2(h1Meters - h0Meters - drop, d) * 180) / Math.PI));
}

// Bound concurrency across all sites and simultaneous scans, including map probes.
const waiting: Array<() => void> = [];
let permits = 16;
async function withPermit<T>(load: () => Promise<T>) {
  if (permits) permits--;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await load();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else permits++;
  }
}

function loadTile(key: string, deadline: number) {
  return tiles(key, () =>
    withPermit(async () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      try {
        const response = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`, {
          signal: AbortSignal.timeout(Math.min(remaining, 3500)),
          cache: "no-store",
        });
        if (!response.ok) return null;
        const buf = Buffer.from(await response.arrayBuffer());
        if (deadline - Date.now() <= 0) return null;
        await new Promise<void>((resolve) => setImmediate(resolve));
        const png = PNG.sync.read(buf);
        return png.width === 256 && png.height === 256 ? png.data : null;
      } catch {
        return null;
      }
    }),
  );
}

type Sample = { tile: string; index: number };

function heightAt(sample: Sample, data: Map<string, Buffer | null>) {
  const pixels = data.get(sample.tile);
  const i = sample.index;
  if (!pixels || pixels[i + 3] === 0) return null;
  // https://github.com/tilezen/joerd/blob/master/docs/formats.md#terrarium
  const elevation = pixels[i] * 256 + pixels[i + 1] + pixels[i + 2] / 256 - 32768;
  return elevation === -32768 ? null : elevation;
}

export async function fetchTerrainHorizon(
  lat: number,
  lon: number,
  siteElevationM?: number | null,
): Promise<number[] | null> {
  // Stay within Web Mercator coverage, including the northern/southern ends of the rays.
  if (Math.abs(lat) + 50 / 111 > 85.0511) return null;
  const keys = new Set<string>();
  const zoomOffset = Math.floor(Math.log2(1 / Math.cos((lat * Math.PI) / 180)));
  function sample(point: { lat: number; lon: number }, distance: number): Sample {
    // Use detailed local terrain and coarser tiles for distant ridges.
    const zoom = (distance <= 5 ? 11 : distance <= 21 ? 9 : 8) - zoomOffset;
    const { tileX, tileY, px, py } = latLonToTilePixel(point.lat, point.lon, zoom);
    const tile = `${zoom}/${tileX}/${tileY}`;
    keys.add(tile);
    return { tile, index: (py * 256 + px) * 4 };
  }

  const origin = sample({ lat, lon }, 0);
  const rays = Array.from({ length: BEARINGS }, (_, dir) =>
    DISTANCES_KM.map((km) => sample(destinationPoint(lat, lon, (dir * 360) / BEARINGS, km), km)),
  );
  const deadline = Date.now() + 5500;
  const data = new Map(
    await Promise.all([...keys].map(async (key) => [key, await loadTile(key, deadline)] as const)),
  );
  const base =
    siteElevationM != null && Number.isFinite(siteElevationM) ? siteElevationM : heightAt(origin, data);
  if (base === null) return null;
  const profile: number[] = [];
  for (const ray of rays) {
    let peak = 0;
    for (const [i, point] of ray.entries()) {
      const height = heightAt(point, data);
      if (height === null) return null;
      peak = Math.max(peak, horizonAngleDeg(base, height, DISTANCES_KM[i]));
    }
    profile.push(peak);
  }
  return profile;
}
