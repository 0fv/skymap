import { PNG } from "pngjs";
import type { LightPollutionInfo } from "./types";
import { memoizeAsync } from "./cache";
import { clamp, round1, destinationPoint } from "./utils";

const TILE_ZOOM = 8;
const TILE_SIZE = 256;

// In-memory cache for fetched NASA VIIRS Black Marble PNGs (per serverless instance)
const tileCache = memoizeAsync<PNG | null>(64, 30 * 86400_000);

function latLonToTilePixel(lat: number, lon: number, zoom: number) {
  const clampedLat = clamp(lat, -85.0511, 85.0511);
  const n = Math.pow(2, zoom);
  const xFloat = ((lon + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tileX = Math.floor(xFloat) % n;
  const tileY = Math.floor(yFloat);
  const px = clamp(Math.floor((xFloat - tileX) * TILE_SIZE), 0, TILE_SIZE - 1);
  const py = clamp(Math.floor((yFloat - tileY) * TILE_SIZE), 0, TILE_SIZE - 1);

  return { tileX, tileY, px, py };
}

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

function radianceToBortle(radiance: number): { bortle: number; sqm: number } {
  // NASA VIIRS Black Marble PNG brightness (0..255) heuristic only, not a calibrated measurement
  if (radiance < 4) return { bortle: 1, sqm: 21.95 };
  if (radiance < 12) return { bortle: 2, sqm: 21.75 };
  if (radiance < 26) return { bortle: 3, sqm: 21.45 };
  if (radiance < 48) return { bortle: 4, sqm: 20.95 };
  if (radiance < 78) return { bortle: 5, sqm: 20.15 };
  if (radiance < 115) return { bortle: 6, sqm: 19.35 };
  if (radiance < 158) return { bortle: 7, sqm: 18.75 };
  if (radiance < 205) return { bortle: 8, sqm: 18.2 };
  return { bortle: 9, sqm: 17.65 };
}

type Point = { lat: number; lon: number; sqm?: number };

async function readLight({ lat, lon }: Point) {
  const { tileX, tileY, px, py } = latLonToTilePixel(lat, lon, TILE_ZOOM);
  const png = await fetchViirsTile(tileX, tileY);
  if (!png || !png.data[(png.width * py + px) * 4 + 3]) return null;
  return round1(sampleLuminance(png, px, py));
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
                return values.every((v) => v === null) ? null : Math.max(...values.map((v) => v ?? 0));
              }),
            )
          : undefined;
      // When tiles are missing use a neutral prior for scoring only, never infer from travel distance.
      const estimated = radianceToBortle(radiance ?? 64);
      const sqm = point.sqm ?? estimated.sqm;
      const bortle =
        point.sqm == null
          ? estimated.bortle
          : 1 + [21.85, 21.6, 21.2, 20.55, 19.75, 19.05, 18.47, 17.92].filter((v) => sqm < v).length;
      const source = point.sqm != null ? "CALIBRATED" : radiance === null ? "ESTIMATED" : "NASA_VIIRS_TILE";
      return {
        source,
        bortle,
        sqm,
        radiance: radiance ?? 64,
        directionGlow,
        label: source === "ESTIMATED" ? "光害未知" : BORTLE_LABELS[bortle],
      };
    }),
  );
}
