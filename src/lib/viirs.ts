import { BaseClient, fromCustomClient, type GeoTIFFImage } from "geotiff";
import { memoizeAsync } from "./cache";
import { atlasNorth, atlasSouth, lightYear, longitudeFromDateLine } from "./nightSky";
import { destinationPoint, round1 } from "./utils";

// EOG VNL V2.2, cloud-optimized copy. Read only the directory and nearby blocks.
const url = `https://data-geo.baobabtech.app/vnl/v22/${lightYear}/average_masked.tif`;
const ttl = 30 * 86400_000;
const images = memoizeAsync<GeoTIFFImage>(1, ttl);
const tiles = memoizeAsync<Float32Array>(64, ttl);

class RangeClient extends BaseClient {
  async request(options: RequestInit = {}) {
    const res = await fetch(this.url, { ...options, cache: "no-store", signal: AbortSignal.timeout(3500) });
    if (res.status !== 206) {
      await res.body?.cancel();
      throw new Error("VIIRS range unavailable");
    }
    return {
      ok: res.ok,
      status: res.status,
      getHeader: (name: string) => res.headers.get(name) ?? undefined,
      getData: () => res.arrayBuffer(),
    };
  }
}

async function openImage() {
  const options = { allowFullFile: false, blockSize: 160 * 1024, cacheSize: 64 };
  const tiff = await fromCustomClient(new RangeClient(url), options);
  const image = await tiff.getImage();
  // The 15″ grid has cell centres on whole multiples of 1/240°, including both endpoints.
  if (image.getWidth() !== 86401 || image.getHeight() !== 33601 || image.getSamplesPerPixel() !== 1)
    throw new Error("Unexpected VIIRS grid");
  return image;
}

async function readPixel(image: GeoTIFFImage, x: number, y: number) {
  const w = image.getTileWidth();
  const h = image.getTileHeight();
  const left = x - (x % w);
  const top = y - (y % h);
  const right = Math.min(left + w, image.getWidth());
  const bottom = Math.min(top + h, image.getHeight());
  const data = await tiles(`${left}/${top}`, async () => {
    const pixels = await image.readRasters({ window: [left, top, right, bottom], interleave: true });
    if (!(pixels instanceof Float32Array)) throw new Error("Unexpected VIIRS sample type");
    return pixels;
  });
  return data[(y - top) * (right - left) + x - left];
}

async function radianceAt(image: GeoTIFFImage, lat: number, lon: number) {
  if (lat < atlasSouth || lat > atlasNorth) return null;
  const x = Math.round(longitudeFromDateLine(lon) * 240);
  const y = Math.round((atlasNorth - lat) * 240);
  const cells: Promise<number>[] = [];
  for (let row = Math.max(0, y - 1); row <= Math.min(image.getHeight() - 1, y + 1); row++) {
    for (let col = x - 1; col <= x + 1; col++) {
      cells.push(readPixel(image, (col + 86400) % 86400, row));
    }
  }
  try {
    const values = await Promise.all(cells);
    if (!values.every((v) => Number.isFinite(v) && v >= 0)) return null;
    return round1(values.reduce((sum, v) => sum + v, 0) / values.length);
  } catch {
    return null;
  }
}

// Ground radiance in nW/cm²/sr is a directional hint only. Never add it to the SQM penalty.
export async function sampleViirs(lat: number, lon: number) {
  if (lat < atlasSouth || lat > atlasNorth) return null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  const budget = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, 4500);
  });
  const work = (async () => {
    const image = await images(url, openImage).catch(() => null);
    if (!image || timedOut) return null;
    const bearings = Array.from({ length: 8 }, async (_, i) => {
      if (timedOut) return null;
      const [near, far] = await Promise.all([8, 24].map((km) => {
        if (timedOut) return Promise.resolve(null);
        const point = destinationPoint(lat, lon, i * 45, km);
        return radianceAt(image, point.lat, point.lon);
      }));
      return near == null || far == null ? near ?? far : Math.max(near, far);
    });
    const [radiance, directionGlow] = await Promise.all([
      timedOut ? Promise.resolve(null) : radianceAt(image, lat, lon),
      Promise.all(bearings),
    ]);
    return timedOut ? null : { radiance, directionGlow };
  })();
  try {
    return await Promise.race([work, budget]);
  } finally {
    if (timer != null) clearTimeout(timer);
  }
}
