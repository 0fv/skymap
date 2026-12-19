import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as scan } from "../src/app/api/scan/route";
import { GET as probe } from "../src/app/api/probe/route";
import { memoizeAsync } from "../src/lib/cache";
import { longestWindow } from "../src/lib/forecast";
import { computeAstronomy } from "../src/lib/astronomy";
import { observingDate, shiftDate } from "../src/lib/observingDate";
import { parseSpots, readOptions } from "../src/lib/request";
import type { CandidateSpot, ScanResponse } from "../src/lib/types";

const date = new Date("2026-12-19T04:00Z");
const request = (query: string) => new Request("http://local/?" + query);

test("zero coordinates and all eight saved sites are retained", () => {
  const p = readOptions(request("lat=0&lon=0&originLat=0&originLon=0"));
  assert.deepEqual([p.lat, p.lon, p.originLat, p.originLon], [0, 0, 0, 0]);
  assert.equal(parseSpots(JSON.stringify(Array(8).fill({ name: "test", lat: 0, lon: 0 }))).length, 8);
  assert.equal(parseSpots('[{"name":"test","lat":95,"lon":0}]').length, 0);
});
test("pre-dawn in Beijing and DST in New York use local observing dates", () => {
  const d = observingDate(39.9, 116.4, new Date("2026-12-19T18:00Z"), 0);
  assert.equal(d.getDate(), 19);
  const ny = observingDate(40.71, -74, new Date("2026-03-07T18:00Z"), 0);
  assert.equal(+shiftDate(ny, 1) - +ny, 23 * 3600000);
});
test("polar summer has no manufactured night", () => {
  const a = computeAstronomy(69.65, 18.96, observingDate(69.65, 18.96, new Date("2026-06-21T09:00Z"), 0));
  assert.equal(a.twilight.darkHours, 0);
  assert.equal(a.twilight.astronomicalDawn, null);
});
test("gaps and split moonless intervals are never joined", () => {
  assert.deepEqual(
    longestWindow(
      [
        { start: 1, end: 3 },
        { start: 3, end: 6 },
        { start: 7, end: 9 },
      ],
      [
        { start: 2, end: 5 },
        { start: 6, end: 8 },
      ],
    ),
    { start: 2, end: 5 },
  );
});
test("cache coalesces simultaneous requests and retries failures", async () => {
  const cache = memoizeAsync<number | null>(2, 1000);
  let count = 0;
  const load = async () => (++count === 1 ? null : count);
  assert.deepEqual(await Promise.all([cache("a", load), cache("a", load)]), [null, null]);
  assert.equal(await cache("a", load), 2);
  assert.equal(await cache("a", load), 2);
});

import { fixture, type Scenario } from "./fixture";
const scenarios: Scenario[] = ["rain", "cloud", "missing", "one", "outage", "clear", "noRainData"];
for (const [index, scenario] of scenarios.entries()) {
  test("scan/probe " + scenario, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: date });
    t.mock.method(globalThis, "fetch", fixture(scenario));
    const query = "lat=" + (39.9 + index / 100) + "&lon=116.4&radius=120";
    const read = async (day: number): Promise<ScanResponse> =>
      (await scan(request(query + "&day=" + day))).json();
    const first = await read(0);
    const later = await read(3);
    assert.deepEqual(first.fiveNights, later.fiveNights);
    const site = later.spots.find((s) => s.id === "P-00")!;
    const point: CandidateSpot = (await (await probe(request(query + "&day=3"))).json()).spot;
    assert.deepEqual(site.scores, point.scores);
    assert.equal(site.bestClearStart, point.bestClearStart);
    if (["missing", "outage", "noRainData"].includes(scenario)) {
      assert.equal(later.bestSpotId, null);
      assert.equal(point.status, "unavailable");
      assert.equal(point.bestClearHours, 0);
      assert.equal(later.fiveNights[0].bestScore, null);
      assert.notEqual(point.magiConsensus, "APPROVED");
    }
    if (scenario === "cloud") {
      assert.equal(site.consensusCloud?.total, 100);
      assert.equal(point.magiConsensus, "ABORT");
    }
    if (scenario === "rain") {
      assert.equal(point.atmosphere.precipProbPct, 100);
      assert.ok(first.fiveNights[0].bestScore! > first.fiveNights[3].bestScore!);
    }
    if (scenario === "one") {
      assert.equal(point.modelAgreementPct, null);
      assert.equal(point.ecmwf.nightAvgCloud, null);
      assert.equal(later.bestSpotId, null);
    }
    if (scenario === "clear") {
      assert.equal(point.atmosphere.visibilityKm, 13.6);
      assert.ok(point.bestClearHours > 0);
      assert.ok(Date.parse(point.bestClearStart!) >= Date.parse(point.twilight.astronomicalDusk!));
      assert.ok(Date.parse(point.bestClearEnd!) <= Date.parse(point.twilight.astronomicalDawn!));
      const winter: CandidateSpot = (await (await probe(request(query + "&targetMode=milkyway"))).json())
        .spot;
      assert.equal(winter.recommendedStart, null);
      assert.equal(winter.scores.total, 0);
      const saved = encodeURIComponent(
        JSON.stringify([{ name: "local", lat: point.lat, lon: point.lon, sqm: 21.7 }]),
      );
      const measured: CandidateSpot = (await (await probe(request(query + "&customSpots=" + saved))).json())
        .spot;
      assert.equal(measured.lightPollution.source, "CALIBRATED");
      assert.equal(measured.lightPollution.sqm, 21.7);
    }
  });
}

test("the target catalog keeps its indices across all modes", async () => {
  const { skyAt } = await import("../src/lib/targets");
  for (const month of [0, 3, 6, 9]) {
    const date = new Date(Date.UTC(2026, month, 12, 15));
    const targets = computeAstronomy(39.9, 116.4, observingDate(39.9, 116.4, date, 0)).recommendedTargets;
    for (const mode of ["deepsky", "milkyway", "planetary", "meteor"] as const) {
      const sky = skyAt(39.9, 116.4, date, mode, targets);
      assert.deepEqual(
        sky.catalog.map((t) => t.name),
        targets.map((t) => t.code),
      );
      assert.ok(Number.isFinite(sky.factor) && Number.isFinite(sky.altitude));
    }
  }
});
test("a cached scan still calculates independent daily winners", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const raw = fixture("clear");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const res = await raw(input);
    if (!res.ok) return res;
    calls++;
    const array = await res.json();
    for (const [index, loc] of array.entries()) {
      loc.hourly.cloud_cover = loc.hourly.time.map((time: string) =>
        index === (new Date(time + "Z").getUTCDate() - 19) % 2 ? 0 : 100,
      );
    }
    return Response.json(array);
  });
  const url = "lat=39.88&lon=116.38&targetMode=planetary";
  const data: ScanResponse = await (await scan(request(url))).json();
  const later: ScanResponse = await (await scan(request(url + "&day=1"))).json();
  assert.equal(calls, 3);
  assert.equal(data.bestSpotId, "P-00");
  assert.equal(later.bestSpotId, "P-01");
  assert.deepEqual(data.fiveNights, later.fiveNights);
  assert.equal(data.fiveNights[1].bestName, later.spots[0].name);
});
