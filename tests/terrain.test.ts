import { test } from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { GET as horizon } from "../src/app/api/horizon/route";
import { GET as probe } from "../src/app/api/probe/route";
import { GET as scan } from "../src/app/api/scan/route";
import { fetchTerrainHorizon, horizonAngleDeg } from "../src/lib/horizon";
import { horizonAt } from "../src/lib/terrain";
import { destinationPoint, latLonToTilePixel } from "../src/lib/utils";
import type { CandidateSpot, ScanResponse } from "../src/lib/types";
import { fixture } from "./fixture";

const date = new Date("2026-12-19T04:00Z");
const request = (query: string) => new Request("http://localhost/?" + query);
const png = (meters: number, exception?: { px: number; py: number; meters: number }) => {
  const tile = new PNG({ width: 256, height: 256 });
  function pixel(h: number) {
    const value = 32768 + h;
    return Buffer.from([Math.floor(value / 256), value % 256, 0, 255]);
  }
  tile.data.fill(pixel(meters));
  if (exception) pixel(exception.meters).copy(tile.data, (exception.py * 256 + exception.px) * 4);
  return new Uint8Array(PNG.sync.write(tile));
};

test("72 bearings pick up a ridge at 3 km between compass points, reuse raw tiles across observer heights", async (t) => {
  const lat = 31.05,
    lon = 102.52;
  const ridge = destinationPoint(lat, lon, 25, 3);
  const { tileX, tileY, px, py } = latLonToTilePixel(ridge.lat, ridge.lon, 11);
  const mountain = png(100, { px, py, meters: 1100 });
  const flat = png(100);
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests++;
    return new Response(url.endsWith(`/11/${tileX}/${tileY}.png`) ? mountain : flat);
  });
  const first = await fetchTerrainHorizon(lat, lon);
  assert.equal(first?.length, 72);
  assert.equal(horizonAt(first, 25), horizonAngleDeg(100, 1100, 3));
  assert.equal(horizonAt(first, 45), 0);
  assert.equal(horizonAt(first, 359), horizonAt(first, 0));
  const count = requests;
  const second = await fetchTerrainHorizon(lat, lon, 1100);
  assert.equal(horizonAt(second, 25), 0);
  assert.equal(count, requests);
  assert.equal((await horizon(request("lat=31"))).status, 400);
  assert.equal((await horizon(request("lat=&lon=0"))).status, 400);
});

test("missing terrain tiles are unknown and retryable, not cached as open sky", async (t) => {
  let reject = true;
  const flat = png(320);
  t.mock.method(globalThis, "fetch", async () => {
    if (reject) {
      reject = false;
      return new Response(null, { status: 503 });
    }
    return new Response(flat);
  });
  assert.equal(await fetchTerrainHorizon(25.2, 108.7), null);
  assert.deepEqual(await fetchTerrainHorizon(25.2, 108.7), Array(72).fill(0));
});

test("scan, probe and all five nights exclude a blocked target even in perfect weather", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const lat = 39.9042,
    lon = 116.4074;
  const { tileX, tileY, px, py } = latLonToTilePixel(lat, lon, 11);
  const valley = png(500, { px, py, meters: 50 });
  const flat = png(500);
  const weather = fixture("clear");
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (!url.includes("/terrarium/")) return weather(url);
    return new Response(url.endsWith(`/11/${tileX}/${tileY}.png`) ? valley : flat);
  });
  const saved = encodeURIComponent(JSON.stringify([{ name: "北京", lat, lon, sqm: 21.7 }]));
  const query = `lat=${lat}&lon=${lon}&targetCode=M42&targetMode=planetary&radius=120&customSpots=${saved}`;
  const data: ScanResponse = await (await scan(request(query))).json();
  const origin = data.spots.find((s) => s.id === "P-00")!;
  const point: CandidateSpot = (await (await probe(request(query))).json()).spot;
  assert.equal(data.targetMode, "deepsky");
  for (const s of [origin, point]) {
    assert.ok(s.horizonDeg?.every((v) => v > 60));
    assert.equal(s.targetPlan?.clearObservableHours, 0);
    assert.equal(s.recommendedStart, null);
    assert.equal(s.leaveAt, null);
    assert.equal(s.scores.total, null);
    assert.equal(s.ecmwf.summary?.stargazingIndex, null);
    assert.ok(s.bestClearHours > 10);
  }
  assert.notEqual(data.bestSpotId, "P-00");
  assert.ok(data.fiveNights.every((night) => night.bestName !== origin.name));
  assert.ok(data.spots.some((s) => s.targetPlan && s.targetPlan.clearObservableHours > 0));
  const automatic: CandidateSpot = (
    await (await probe(request(`lat=${lat}&lon=${lon}&targetMode=milkyway`))).json()
  ).spot;
  assert.equal(automatic.recommendedStart, null);
});

test("recommended time stays within the precise clear target window", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const raw = fixture("clear",20000);
  const flat = png(50);
  t.mock.method(globalThis, "fetch", async (url: string) =>
    url.includes("/terrarium/") ? new Response(flat) : raw(url),
  );
  const lat = 39.8,
    lon = 115.92;
  const saved = encodeURIComponent(JSON.stringify([{ name: "机位", lat, lon, sqm: 21.7 }]));
  const point: CandidateSpot = (
    await (await probe(request(`lat=${lat}&lon=${lon}&targetCode=M42&customSpots=${saved}`))).json()
  ).spot;
  assert.ok(point.recommendedStart && point.recommendedEnd);
  assert.ok(point.targetPlan?.clearObservableStart && point.targetPlan.clearObservableEnd);
  assert.ok(point.recommendedStart >= point.targetPlan.clearObservableStart);
  assert.ok(point.recommendedEnd <= point.targetPlan.clearObservableEnd);
});
