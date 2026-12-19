import { PNG } from "pngjs";
import type { LightPollutionInfo } from "./types";
import { memoizeAsync } from "./cache";
import { clamp, round1, destinationPoint, latLonToTilePixel } from "./utils";

const TILE_ZOOM = 8;

// In-memory cache for fetched NASA VIIRS Black Marble PNGs (per serverless instance)
const tileCache = memoizeAsync<PNG | null>(64, 30 * 86400_000);

async function fetchViirsTile(tileX: number, tileY: number): Promise<PNG | null> {
  const key = `${TILE_ZOOM}/${tileY}/${tileX}`;
  return tileCache(key, async () => {
    const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/${TILE_ZOOM}/${tileY}/${tileX}.png`;

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000), next: { revalidate: 2592000 } });
      if (!res.ok) return null;
      return PNG.sync.read(Buffer.from(await res.arrayBuffer()));
    } catch {
      return null;
    }
  });
}

function sampleLuminance(png: PNG, px: number, py: number): number {
  // Average a 3x3 neighborhood around (px, py) to account for skyglow dome spread
  let sum = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = clamp(px + dx, 0, png.width - 1);
      const y = clamp(py + dy, 0, png.height - 1);
      const idx = (png.width * y + x) << 2;
      const r = png.data[idx];
      const g = png.data[idx + 1];
      const b = png.data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const weight = dx === 0 && dy === 0 ? 2 : 1;
      sum += lum * weight;
      count += weight;
    }
  }
  return sum / count;
}

const BORTLE_LABELS: Record<number, string> = {
  1: "Bortle 1 · 极致暗夜 (银心投影)",
  2: "Bortle 2 · 典型暗夜 (银河璀璨)",
  3: "Bortle 3 · 乡村暗夜 (深空优良)",
  4: "Bortle 4 · 城乡过渡 (银河清晰)",
  5: "Bortle 5 · 郊区夜空 (天顶可见银河)",
  6: "Bortle 6 · 明亮郊区 (轻度光害)",
  7: "Bortle 7 · 城郊过渡 (较强光害)",
  8: "Bortle 8 · 城市夜空 (严重光害)",
  9: "Bortle 9 · 城市核心 (极强光害)",
};

// Preserve the old SQM values at the midpoints of the nine PNG brightness
// bins. Interpolation smooths the estimate; these are not radiometric data.
const sqmAnchors = [
  [2, 21.95],
  [8, 21.75],
  [19, 21.45],
  [37, 20.95],
  [63, 20.15],
  [96.5, 19.35],
  [136.5, 18.75],
  [181.5, 18.2],
  [230, 17.65],
] as const;

export function estimateSqm(brightness: number) {
  if (brightness <= sqmAnchors[0][0]) return sqmAnchors[0][1];
  for (let i = 1; i < sqmAnchors.length; i++) {
    const [x1, y1] = sqmAnchors[i];
    if (brightness > x1) continue;
    const [x0, y0] = sqmAnchors[i - 1];
    return y0 + (y1 - y0) * ((brightness - x0) / (x1 - x0));
  }
  return sqmAnchors[sqmAnchors.length - 1][1];
}

type Point = { lat: number; lon: number; sqm?: number };

async function readLight({ lat, lon }: Point) {
  const { tileX, tileY, px, py } = latLonToTilePixel(lat, lon, TILE_ZOOM);
  const png = await fetchViirsTile(tileX, tileY);
  if (!png || !png.data[(png.width * py + px) * 4 + 3]) return null;
  return sampleLuminance(png, px, py);
}

// Sample eight bearings at two distances. Bright pixels are only a proxy for horizon glow.
export async function sampleLightPollutionBatch<T extends Point>(
  coords: T[],
  directional = false,
): Promise<LightPollutionInfo[]> {
  return Promise.all(
    coords.map(async (point) => {
      const radiance = await readLight(point);
      const directionGlow =
        directional && radiance !== null
          ? await Promise.all(
              Array.from({ length: 8 }, async (_, i) => {
                const values = await Promise.all(
                  [8, 24].map((d) => readLight(destinationPoint(point.lat, point.lon, i * 45, d))),
                );
                return values.every((v) => v === null)
                  ? null
                  : round1(Math.max(...values.map((v) => v ?? 0)));
              }),
            )
          : undefined;
      if (radiance === null && point.sqm == null)
        return { source: "ESTIMATED", sqm: null, bortle: null, radiance: null, label: "光害未知" };
      const sqm = point.sqm ?? estimateSqm(radiance!);
      const bortle = 1 + [21.85, 21.6, 21.2, 20.55, 19.75, 19.05, 18.47, 17.92].filter((v) => sqm < v).length;
      return {
        source: point.sqm != null ? "CALIBRATED" : "NASA_VIIRS_TILE",
        bortle,
        sqm,
        radiance: radiance == null ? null : round1(radiance),
        directionGlow,
        label: BORTLE_LABELS[bortle],
      };
    }),
  );
}
