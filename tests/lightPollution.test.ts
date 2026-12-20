import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { GeoTIFF } from "geotiff";
import { sampleLightPollutionBatch } from "../src/lib/lightPollution";
import { sqmFromRatio } from "../src/lib/nightSky";

test("Lorenz grid uses signed north/east deltas, wraps longitude and shares a tile across sites", async (t) => {
  const raw = Buffer.alloc(360001);
  raw.set([1, 72, 5]); // southwest = 200, next east = 205
  raw.writeInt8(-10, 601);
  raw.writeInt8(7, 602);
  raw.writeInt8(-4, 603);
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
    return new Response(new Uint8Array(gzipSync(raw)));
  });
  const points = [
    { lat: -65, lon: 180 },
    { lat: -65, lon: -179.99 },
    { lat: -64.99, lon: -180 },
    { lat: -64.99, lon: -179.98 },
  ];
  const result = await sampleLightPollutionBatch(points);
  const codes = [200, 205, 190, 193];
  result.forEach((light, i) => {
    const ratio = (Math.exp(0.0195 * codes[i]) - 1) / 39;
    assert.ok(Math.abs(light.sqm! - (22 - 2.5 * Math.log10(1 + ratio))) < 1e-9);
    assert.equal(light.radiance, null);
  });
  await sampleLightPollutionBatch(points);
  assert.deepEqual(urls, ["https://djlorenz.github.io/astronomy/binary_tiles/2025/binary_tile_1_1.dat.gz"]);
  assert.equal(sqmFromRatio(0), 22);
  assert.ok(sqmFromRatio(1) > sqmFromRatio(2));
});

test("missing or corrupt grids are retryable and never substitute a dark sky for unknown data", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    if (requests === 1) return new Response(null, { status: 404 });
    if (requests === 2) return new Response(new Uint8Array([31, 139, 1]));
    return new Response(new Uint8Array(360001));
  });
  const point = { lat: 70, lon: -80 };
  const outOfBounds = await sampleLightPollutionBatch([
    { lat: 75, lon: 20 }, { lat: -65.1, lon: -20 }, { ...point, sqm: 20.42 },
  ]);
  assert.deepEqual(outOfBounds.map((v) => v.sqm), [null, null, 20.42]);
  assert.equal(requests, 0);
  for (const sqm of [null, null, 22]) {
    const [light] = await sampleLightPollutionBatch([point]);
    assert.equal(light.sqm, sqm);
    assert.equal(light.source, sqm == null ? "ESTIMATED" : "LORENZ_2025");
  }
  assert.equal(requests, 3);
});

test("VIIRS 2025 uses range reads, independently retries failure and samples the brighter distance clockwise", async (t) => {
  const point = { lat: 0, lon: 0, sqm: 21.33 };
  const calls: [string, string | null][] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push([url, new Headers(options.headers).get("range")]);
    if (calls.length === 1) return new Response(null, { status: 503 });
    const header = new Uint8Array(163840);
    header.set([73, 73, 42, 0, 8, 0, 0, 0]);
    return new Response(header, { status: 206, headers: { "content-range": "bytes 0-163839/363197894" } });
  });
  const [missing] = await sampleLightPollutionBatch([point], true);
  assert.equal(missing.sqm, point.sqm);
  assert.equal(missing.directionGlow, undefined);
  // Simulate a grid whose values increase eastward and northward. At the equator
  // 8 and 24 km are respectively 17 and 52 pixels along a cardinal direction.
  let reads = 0;
  t.mock.method(GeoTIFF.prototype, "getImage", async () => ({
    getWidth: () => 86401, getHeight: () => 33601, getSamplesPerPixel: () => 1,
    getTileWidth: () => 512, getTileHeight: () => 512,
    readRasters: async ({ window: [left, top] }: { window: number[] }) => {
      reads++;
      return Float32Array.from({ length: 512 * 512 }, (_, i) =>
        200 + (left + i % 512 - 43200) - 2 * (top + Math.floor(i / 512) - 18000));
    },
  }));
  const [sample] = await sampleLightPollutionBatch([point], true);
  assert.equal(sample.radiance, 200);
  assert.deepEqual(sample.directionGlow, [304, 311, 252, 188, 166, 164, 183, 237]);
  assert.equal(sample.sqm, point.sqm);
  assert.equal(reads, 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ["https://data-geo.baobabtech.app/vnl/v22/2025/average_masked.tif", "bytes=0-163839"]);
});
