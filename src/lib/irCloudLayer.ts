import type LType from "leaflet";
import { enhanceIrImageData } from "./irCloudStyle";

export interface IrCloudLayerOptions extends LType.GridLayerOptions {
  maxNativeZoom: number;
}

export interface IrCloudLayer extends LType.GridLayer {
  setUrl(urlTemplate: string): this;
}

const MAX_NATIVE_CACHE = 72;

function resolveTileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
}

function loadProcessedNativeTile(
  url: string,
  cache: Map<string, Promise<HTMLCanvasElement | null>>,
): Promise<HTMLCanvasElement | null> {
  const existing = cache.get(url);
  if (existing) {
    // Refresh LRU order
    cache.delete(url);
    cache.set(url, existing);
    return existing;
  }

  if (cache.size >= MAX_NATIVE_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }

  const promise = new Promise<HTMLCanvasElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const w = img.naturalWidth || 256;
        const h = img.naturalHeight || 256;
        const off = document.createElement("canvas");
        off.width = w;
        off.height = h;
        const ctx = off.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        enhanceIrImageData(imgData.data);
        ctx.putImageData(imgData, 0, 0);
        resolve(off);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      // Do not cache transient network failures
      if (cache.get(url) === promise) cache.delete(url);
      resolve(null);
    };
    img.src = url;
  });

  cache.set(url, promise);
  return promise;
}

/**
 * Creates a Leaflet Canvas GridLayer that fetches NASA GIBS geostationary IR
 * tiles with CORS, strips opaque warm clear-sky gray to full transparency,
 * enhances clouds in Windy Infra+ style, and smoothly upscales beyond
 * `maxNativeZoom` from cached native tiles.
 */
export function createIrCloudLayer(
  L: typeof LType,
  initialUrlTemplate: string,
  options: IrCloudLayerOptions,
): IrCloudLayer {
  const nativeCache = new Map<string, Promise<HTMLCanvasElement | null>>();
  const maxNativeZoom = options.maxNativeZoom;

  const LayerClass = L.GridLayer.extend({
    _urlTemplate: initialUrlTemplate,

    setUrl(this: LType.GridLayer & { _urlTemplate: string }, nextUrl: string) {
      if (this._urlTemplate === nextUrl) return this;
      this._urlTemplate = nextUrl;
      this.redraw();
      return this;
    },

    createTile(
      this: LType.GridLayer & { _urlTemplate: string },
      coords: LType.Coords,
      done: LType.DoneCallback,
    ): HTMLCanvasElement {
      const tile = document.createElement("canvas");
      const size = this.getTileSize();
      tile.width = size.x;
      tile.height = size.y;

      const nativeZ = Math.min(coords.z, maxNativeZoom);
      const scale = 1 << Math.max(0, coords.z - nativeZ);
      const maxIndex = 1 << nativeZ;
      const nativeX = ((Math.floor(coords.x / scale) % maxIndex) + maxIndex) % maxIndex;
      const nativeY = Math.floor(coords.y / scale);

      if (nativeY < 0 || nativeY >= maxIndex) {
        queueMicrotask(() => done(undefined, tile));
        return tile;
      }

      const template = this._urlTemplate;
      const url = resolveTileUrl(template, nativeZ, nativeX, nativeY);

      void loadProcessedNativeTile(url, nativeCache).then((nativeCanvas) => {
        if (nativeCanvas) {
          const ctx = tile.getContext("2d");
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            const subX = ((coords.x % scale) + scale) % scale;
            const subY = ((coords.y % scale) + scale) % scale;
            const sw = nativeCanvas.width / scale;
            const sh = nativeCanvas.height / scale;
            ctx.drawImage(
              nativeCanvas,
              subX * sw,
              subY * sh,
              sw,
              sh,
              0,
              0,
              tile.width,
              tile.height,
            );
          }
        }
        done(undefined, tile);
      });

      return tile;
    },
  });

  return new (LayerClass as unknown as new (opts: LType.GridLayerOptions) => IrCloudLayer)(options);
}
