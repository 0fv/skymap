import type { SkySurveyId } from "./optics";

const CHINA_VO_BASE: Record<SkySurveyId, string> = {
  "CDS/P/DSS2/color": "https://hips.china-vo.org/m/CDS_P_DSS2_color",
  "CDS/P/DSS2/red": "https://hips.china-vo.org/m/DSS2Merged",
  "CDS/P/2MASS/color": "https://hips.china-vo.org/m/CDS_P_2MASS_color",
};

const TILE_SIZE = 512;
const MAX_ORDER = 9;
const MAX_TILE_CACHE = 72;

export function chinaVoTileUrl(survey: SkySurveyId, order: number, npix: number): string {
  const dir = Math.floor(npix / 10000) * 10000;
  return `${CHINA_VO_BASE[survey]}/Norder${order}/Dir${dir}/Npix${npix}.jpg`;
}

// Interleave bits of ix (even bits) and iy (odd bits) for HEALPix NESTED index
function xy2nest(ix: number, iy: number): number {
  let res = 0;
  let bit = 1;
  let x = ix;
  let y = iy;
  while (x > 0 || y > 0) {
    if (x & 1) res += bit;
    bit *= 2;
    if (y & 1) res += bit;
    bit *= 2;
    x >>= 1;
    y >>= 1;
  }
  return res;
}

export interface HealpixSample {
  npix: number;
  /** Fractional [0, 1) along HEALPix ix axis */
  u: number;
  /** Fractional [0, 1) along HEALPix iy axis */
  v: number;
}

/**
 * Map equatorial (raRad, decRad) to HEALPix NESTED tile index and fractional
 * sub-tile coordinates (u, v) at the given HiPS order (nside = 2^order).
 */
export function radecToHealpix(raRad: number, decRad: number, order: number): HealpixSample {
  const nside = 1 << order;
  const twoPi = Math.PI * 2;
  const phi = ((raRad % twoPi) + twoPi) % twoPi;
  const tt = phi / (Math.PI / 2); // [0, 4)
  const z = Math.sin(decRad);
  const za = Math.abs(z);

  let face: number;
  let ixFull: number;
  let iyFull: number;

  if (za <= 2 / 3) {
    const temp1 = nside * (0.5 + tt);
    const temp2 = nside * z * 0.75;
    const jp = temp1 - temp2;
    const jm = temp1 + temp2;
    const ifp = Math.floor(jp / nside);
    const ifm = Math.floor(jm / nside);
    if (ifp === ifm) {
      face = (ifp & 3) | 4;
    } else if (ifp < ifm) {
      face = ifp & 3;
    } else {
      face = (ifm & 3) + 8;
    }
    ixFull = ((jm % nside) + nside) % nside;
    iyFull = nside - (((jp % nside) + nside) % nside);
  } else {
    const ntt = Math.min(3, Math.floor(tt));
    const tp = tt - ntt;
    const tmp = nside * Math.sqrt(3 * Math.max(0, 1 - za));
    const jp = Math.min(tp * tmp, nside - 1e-9);
    const jm = Math.min((1 - tp) * tmp, nside - 1e-9);
    if (z >= 0) {
      face = ntt;
      ixFull = nside - jm;
      iyFull = nside - jp;
    } else {
      face = ntt + 8;
      ixFull = jp;
      iyFull = jm;
    }
  }

  const maxCoord = nside - 1e-9;
  const cx = Math.min(Math.max(ixFull, 0), maxCoord);
  const cy = Math.min(Math.max(iyFull, 0), maxCoord);
  const ix = Math.floor(cx);
  const iy = Math.floor(cy);
  const npix = face * nside * nside + xy2nest(ix, iy);
  return { npix, u: cx - ix, v: cy - iy };
}

export function chooseHipsOrder(fovWidthDeg: number, outputWidthPx: number): number {
  const ratio = (58.63 * outputWidthPx) / (TILE_SIZE * Math.max(0.02, fovWidthDeg));
  const raw = Math.ceil(Math.log2(Math.max(1, ratio)));
  return Math.max(0, Math.min(MAX_ORDER, raw));
}

// Browser-side LRU cache of decoded tile pixel buffers
const tileCache = new Map<string, Uint8ClampedArray | null>();
const inflightTiles = new Map<string, Promise<Uint8ClampedArray | null>>();

function cacheTile(key: string, pixels: Uint8ClampedArray | null) {
  if (tileCache.has(key)) tileCache.delete(key);
  tileCache.set(key, pixels);
  if (tileCache.size > MAX_TILE_CACHE) {
    const oldest = tileCache.keys().next().value;
    if (oldest) tileCache.delete(oldest);
  }
}

function loadTilePixels(url: string): Promise<Uint8ClampedArray | null> {
  if (tileCache.has(url)) return Promise.resolve(tileCache.get(url) ?? null);
  const existing = inflightTiles.get(url);
  if (existing) return existing;

  const promise = new Promise<Uint8ClampedArray | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => {
      img.src = "";
      resolve(null);
    }, 10_000);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const off = document.createElement("canvas");
        off.width = TILE_SIZE;
        off.height = TILE_SIZE;
        const ctx = off.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
        const data = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
        cacheTile(url, data);
        resolve(data);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  }).finally(() => {
    inflightTiles.delete(url);
  });

  inflightTiles.set(url, promise);
  return promise;
}

/**
 * Render a TAN-projected astronomical sky cutout directly onto an HTMLCanvasElement
 * using fast domestic China-VO HiPS tiles (https://hips.china-vo.org/).
 * Returns true if at least one tile loaded and rendered.
 */
export async function renderChinaVoCutout(params: {
  canvas: HTMLCanvasElement;
  raDeg: number;
  decDeg: number;
  fovWidthDeg: number;
  survey: SkySurveyId;
  signal?: AbortSignal;
}): Promise<boolean> {
  const { canvas, raDeg, decDeg, fovWidthDeg, survey, signal } = params;
  const W = canvas.width;
  const H = canvas.height;
  const order = chooseHipsOrder(fovWidthDeg, W);

  const degToRad = Math.PI / 180;
  const ra0 = raDeg * degToRad;
  const dec0 = decDeg * degToRad;
  const sinDec0 = Math.sin(dec0);
  const cosDec0 = Math.cos(dec0);
  const scale = (2 * Math.tan((fovWidthDeg * degToRad) / 2)) / W;
  const halfW = W / 2;
  const halfH = H / 2;

  // Step 1: Discover all HiPS tile npix visible in this viewport (coarse 16px grid)
  const needed = new Set<number>();
  const probeStep = 12;
  for (let py = 0; py <= H; py += probeStep) {
    const y = Math.min(py, H - 1);
    const eta = -(y - halfH) * scale;
    for (let px = 0; px <= W; px += probeStep) {
      const x = Math.min(px, W - 1);
      const xi = -(x - halfW) * scale;
      const denom = cosDec0 - eta * sinDec0;
      const ra = ra0 + Math.atan2(xi, denom);
      const dec = Math.atan2(sinDec0 + eta * cosDec0, Math.hypot(xi, denom));
      needed.add(radecToHealpix(ra, dec, order).npix);
    }
  }

  // Step 2: Fetch all needed tiles in parallel from China-VO
  const npixList = [...needed];
  const loadedEntries = await Promise.all(
    npixList.map(async (npix) => {
      const url = chinaVoTileUrl(survey, order, npix);
      const pixels = await loadTilePixels(url);
      return [npix, pixels] as const;
    }),
  );
  if (signal?.aborted) return false;

  const tileMap = new Map<number, Uint8ClampedArray>();
  for (const [npix, pixels] of loadedEntries) {
    if (pixels) tileMap.set(npix, pixels);
  }
  if (tileMap.size === 0) return false;

  // Step 3: Reproject pixels onto TAN tangent plane (North up, East left)
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const out = ctx.createImageData(W, H);
  const dst = out.data;

  for (let py = 0; py < H; py++) {
    const eta = -(py - halfH) * scale;
    const rowOff = py * W * 4;
    for (let px = 0; px < W; px++) {
      const xi = -(px - halfW) * scale;
      const denom = cosDec0 - eta * sinDec0;
      const ra = ra0 + Math.atan2(xi, denom);
      const dec = Math.atan2(sinDec0 + eta * cosDec0, Math.hypot(xi, denom));
      const sample = radecToHealpix(ra, dec, order);
      const tile = tileMap.get(sample.npix);
      const di = rowOff + px * 4;
      if (!tile) {
        dst[di] = 6;
        dst[di + 1] = 9;
        dst[di + 2] = 14;
        dst[di + 3] = 255;
        continue;
      }
      // IVOA HiPS JPEG tile convention (verified directly against China-VO DSS2 tiles):
      // col (x) runs along HEALPix iy (v: 0..511), row (y) runs along HEALPix ix (u: 0..511)
      const tx = Math.min(TILE_SIZE - 1, Math.floor(sample.v * TILE_SIZE));
      const ty = Math.min(TILE_SIZE - 1, Math.floor(sample.u * TILE_SIZE));
      const si = (ty * TILE_SIZE + tx) * 4;
      dst[di] = tile[si];
      dst[di + 1] = tile[si + 1];
      dst[di + 2] = tile[si + 2];
      dst[di + 3] = 255;
    }
  }

  ctx.putImageData(out, 0, 0);
  return true;
}
