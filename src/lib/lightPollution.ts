import { gunzipSync } from "node:zlib";
import { memoizeAsync } from "./cache";
import { atlasNorth, atlasRoot, atlasSouth, lightYear, longitudeFromDateLine, sqmFromRatio } from "./nightSky";
import type { LightPollutionInfo } from "./types";
import { sampleViirs } from "./viirs";

const side = 600;
const byteLength = side * side + 1;
const tiles = memoizeAsync<Int8Array | null>(48, 30 * 86400_000);

type Point = { lat: number; lon: number; sqm?: number };

async function atlasSqm({ lat, lon }: Point) {
  if (lat < atlasSouth || lat >= atlasNorth) return null;
  const x = longitudeFromDateLine(lon);
  const y = lat - atlasSouth;
  const col = Math.floor(x / 5);
  const row = Math.floor(y / 5);
  const url = `${atlasRoot}/binary_tiles/${lightYear}/binary_tile_${col + 1}_${row + 1}.dat.gz`;
  const data = await tiles(url, async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000), cache: "no-store" });
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      const raw = bytes[0] === 0x1f && bytes[1] === 0x8b
        ? gunzipSync(bytes, { maxOutputLength: byteLength })
        : bytes; // Some HTTP proxies already decompress gzip responses.
      return raw.length === byteLength ? new Int8Array(raw.buffer, raw.byteOffset, raw.length) : null;
    } catch {
      return null;
    }
  });
  if (!data) return null;

  // Lorenz's 5° tiles start at the southwest corner. The first value uses two
  // base-128 bytes, then signed deltas go north in column zero and east per row.
  const ix = Math.floor((x - col * 5) * 120);
  const iy = Math.floor((y - row * 5) * 120);
  let code = data[0] * 128 + data[1];
  for (let j = 1; j <= iy; j++) code += data[j * side + 1];
  for (let i = 1; i <= ix; i++) code += data[iy * side + i + 1];
  const ratio = Math.expm1(0.0195 * code) / 39;
  return Number.isFinite(ratio) && ratio >= 0 ? sqmFromRatio(ratio) : null;
}

export async function sampleLightPollutionBatch<T extends Point>(
  coords: T[],
  directional = false,
): Promise<LightPollutionInfo[]> {
  return Promise.all(coords.map(async (point): Promise<LightPollutionInfo> => {
    const [sqm, lights] = await Promise.all([
      point.sqm ?? atlasSqm(point),
      directional ? sampleViirs(point.lat, point.lon) : null,
    ]);
    // Bortle is a rough display aid derived by Terra, not a value in the atlas.
    const bortle = sqm == null ? null :
      1 + [21.85, 21.6, 21.2, 20.55, 19.75, 19.05, 18.47, 17.92].filter((v) => sqm < v).length;
    return {
      source: point.sqm != null ? "CALIBRATED" : sqm != null ? "LORENZ_2025" : "ESTIMATED",
      sqm,
      bortle,
      label: sqm == null ? "光害未知" : `SQM ${sqm.toFixed(2)} · 约 B${bortle}`,
      radiance: lights?.radiance ?? null,
      directionGlow: lights?.directionGlow,
    };
  }));
}
