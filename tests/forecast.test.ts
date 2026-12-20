import { Observer } from "astronomy-engine";
import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as scan, POST as scanPost } from "../src/app/api/scan/route";
import { GET as probe } from "../src/app/api/probe/route";
import { memoizeAsync } from "../src/lib/cache";
import { longestWindow } from "../src/lib/forecast";
import { computeAstronomy } from "../src/lib/astronomy";
import { observingDate, shiftDate } from "../src/lib/observingDate";
import { parseSpots, readOptions } from "../src/lib/request";
import { horizonAngleDeg } from "../src/lib/horizon";
import { computeTargetPlan, recommendedModeForTarget } from "../src/lib/targets";
import type { CandidateSpot, ScanResponse, SpotForecast } from "../src/lib/types";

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
test("local moon events match the Dec 19–20 observing night at each site", () => {
  // Local almanac times, e.g. https://www.timeanddate.com/moon/china/beijing?month=12&year=2026
  for (const [lat, lon, rise, set] of [
    [39.9042, 116.4074, "2026-12-19T12:53+08:00", "2026-12-20T02:55+08:00"],
    [31.2304, 121.4737, "2026-12-19T12:44+08:00", "2026-12-20T02:18+08:00"],
    [35.6762, 139.6503, "2026-12-19T12:24+09:00", "2026-12-20T02:10+09:00"],
  ] as const) {
    const { moon } = computeAstronomy(lat, lon, observingDate(lat, lon, date, 0));
    assert.ok(moon.moonrise && Math.abs(Date.parse(moon.moonrise) - Date.parse(rise)) < 60000);
    assert.ok(moon.moonset && Math.abs(Date.parse(moon.moonset) - Date.parse(set)) < 60000);
  }
});
test("moon events stay inside the local noon-to-noon window even when one is absent", () => {
  const beijing = observingDate(39.9042, 116.4074, date, -3);
  const { moon } = computeAstronomy(39.9042, 116.4074, beijing);
  assert.equal(moon.moonrise, null);
  assert.ok(moon.moonset?.startsWith("2026-12-16T15:35"));

  // This moonset is in the extra hour of a 25-hour observing day.
  const ny = observingDate(40.71, -74, new Date("2039-11-05T18:00Z"), 0);
  const { moonset } = computeAstronomy(40.71, -74, ny).moon;
  assert.ok(moonset && Date.parse(moonset) > +ny + 86400000 && Date.parse(moonset) < +shiftDate(ny, 1));
});
test("polar summer has no manufactured night", () => {
  const a = computeAstronomy(69.65, 18.96, observingDate(69.65, 18.96, new Date("2026-06-21T09:00Z"), 0));
  assert.equal(a.twilight.darkHours, 0);
  assert.equal(a.twilight.astronomicalDawn, null);
  assert.equal(a.moon.nightMaxAltitudeDeg, null);
  assert.equal(a.moon.nightAvgAltitudeDeg, null);
});
test("lunar age is elapsed time since new moon, and the target plan uses the full dark night", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-19T18:00Z") });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const spot: CandidateSpot = (await (await probe(request("lat=39.9042&lon=116.4074&targetCode=MOON"))).json()).spot;
  // https://www.hko.gov.hk/en/gts/astron2026/files/2026cal12.pdf
  const age = (Date.parse(spot.moon.referenceTime) - Date.parse("2026-12-09T08:52+08:00")) / 86400000;
  assert.ok(spot.moon.ageDays != null && Math.abs(spot.moon.ageDays - age) < 0.051);
  assert.equal(spot.moon.illuminationPct, 75);
  assert.equal(spot.targetPlan?.nightMaxAltitudeDeg, spot.moon.nightMaxAltitudeDeg);
  assert.ok(spot.targetPlan?.transitTime?.startsWith("2026-12-19T11:47"));
  assert.ok(spot.timeline.every((slot) => Date.parse(slot.start) >= Date.now()));
});
test("no artificial noon transit or daytime peak in a lunar plan", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-08T04:00Z") });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const beijing: CandidateSpot = (await (await probe(request("lat=39.9042&lon=116.4074&targetCode=MOON"))).json()).spot;
  assert.equal(beijing.targetPlan?.transitTime, null);
  assert.equal(beijing.targetPlan?.transitAltitudeDeg, null);
  t.mock.timers.setTime(Date.parse("2027-06-21T09:00Z"));
  const polar: CandidateSpot = (await (await probe(request("lat=69.65&lon=18.96&targetCode=MOON"))).json()).spot;
  assert.equal(polar.targetPlan?.nightPeakTime, null);
  assert.equal(polar.targetPlan?.nightMaxAltitudeDeg, null);
  assert.equal(polar.targetPlan?.avgAzimuthDeg, null);
});
test("a map probe after dawn retains the night shown on the calendar", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-19T22:05Z") });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const query = "lat=39.9&lon=116.4&originLat=39.9042&originLon=116.4074";
  const previous: SpotForecast = (await (await probe(request(query + "&scanTimestamp=2026-12-19T21:45Z"))).json()).spot;
  const fresh: CandidateSpot = (await (await probe(request(query))).json()).spot;
  assert.ok(previous.moon.moonrise?.startsWith("2026-12-19"));
  assert.equal(previous.timeline.length, 0);
  assert.deepEqual(previous.fiveNights.map((n) => n.dateLabel), ["12/19", "12/20", "12/21", "12/22", "12/23"]);
  assert.equal(previous.fiveNights[0].bestScore, null);
  assert.equal(previous.fiveNights[1].moonIllumPct, fresh.moon.illuminationPct);
  assert.ok(fresh.moon.moonrise?.startsWith("2026-12-20"));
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

import { fixture, flatTerrain, type Scenario } from "./fixture";
const scenarios: Scenario[] = ["rain", "cloud", "missing", "one", "outage", "clear", "noRainData"];
for (const [index, scenario] of scenarios.entries()) {
  test("scan/probe " + scenario, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: date });
    t.mock.method(globalThis, "fetch", fixture(scenario));
    const lat = 39.9 + index / 100;
    const query =
      "lat=" +
      lat +
      "&lon=116.4&radius=120&customSpots=" +
      encodeURIComponent(JSON.stringify([{ name: "测试", lat, lon: 116.4, sqm: 21.7 }]));
    const read = async (day: number): Promise<ScanResponse> =>
      (await scan(request(query + "&day=" + day))).json();
    const first = await read(0);
    const later = await read(3);
    assert.deepEqual(first.fiveNights, later.fiveNights);
    const site = later.spots.find((s) => s.id === "P-00")!;
    const point: SpotForecast = (await (await probe(request(query + "&day=3"))).json()).spot;
    assert.equal(point.fiveNights.length, 5);
    assert.equal(point.fiveNights[3].bestScore, point.scores.total);
    assert.equal(point.fiveNights[3].tier, point.tier);
    assert.equal(point.fiveNights[3].target, point.target);
    assert.equal(point.fiveNights[3].moonIllumPct, point.moon.illuminationPct);
    assert.deepEqual(
      point.fiveNights.map(({ bestName, ...rest }) => ({ ...rest, recommended: !!bestName })),
      site.fiveNights.map(({ bestName, ...rest }) => ({ ...rest, recommended: !!bestName })),
    );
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
      assert.ok(first.fiveNights[0].bestScore! > 0);
      assert.equal(first.fiveNights[3].bestScore, null);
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
      assert.equal(winter.scores.total, null);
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

test("every automatic target has a stable selectable catalog ID and a position", async () => {
  const { TARGET_CATALOG, trackPosition, findCatalogTarget } = await import("../src/lib/targets");

  for (const item of TARGET_CATALOG) {
    assert.equal(findCatalogTarget(item.code), item);
    assert.ok(Number.isFinite(trackPosition(item.code, date, new Observer(39.9, 116.4, 0)).altitude));
    assert.ok(recommendedModeForTarget(item.code));
  }
});
test("a cached scan still calculates independent daily winners", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const raw = fixture("clear");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const terrain = flatTerrain(input);
    if (terrain) return terrain;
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
  assert.equal(calls, 4);
  assert.equal(data.bestSpotId, "P-00");
  assert.equal(later.bestSpotId, "P-01");
  assert.deepEqual(data.fiveNights, later.fiveNights);
  assert.equal(data.fiveNights[1].bestName, later.spots[0].name);

  // Rankings reverse overnight. A locked site must keep its own cloudy night.
  const origin = data.spots.find((s) => s.id === "P-00")!;
  const tomorrow = later.spots.find((s) => s.id === origin.id)!;
  assert.deepEqual(origin.fiveNights, tomorrow.fiveNights);
  assert.deepEqual(origin.fiveNights[0], data.fiveNights[0]);
  assert.equal(origin.fiveNights[1].avgCloudPct, 100);
  assert.equal(origin.fiveNights[1].bestScore, null);
  assert.equal(origin.fiveNights[1].bestName, null);
  assert.equal(origin.fiveNights[1].target, tomorrow.target);
  assert.equal(origin.fiveNights[1].confidence, tomorrow.forecastConfidence);
  assert.equal(data.fiveNights[1].avgCloudPct, 0);
  assert.deepEqual(data.fiveNights[1], later.spots[0].fiveNights[1]);
});

test("pre-dawn scan anchors all spots to the origin observing date", async (t) => {
  // 2026-12-20 05:52 CST = 2026-12-19T21:52Z: Beijing is just before astronomical dawn,
  // while eastern spots are already past dawn. All spots must stay on Dec 19 night.
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-19T21:52Z") });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const res: ScanResponse = await (await scan(request("lat=39.9042&lon=116.4074&radius=180"))).json();
  assert.equal(res.fiveNights[0].dateLabel, "12/19");
  for (const s of res.spots) {
    if (s.twilight.astronomicalDusk) {
      assert.ok(
        s.twilight.astronomicalDusk.startsWith("2026-12-19"),
        `spot ${s.name} drifted to ${s.twilight.astronomicalDusk}`,
      );
    }
  }
});

test("missing cloud cover does not discard valid precipitation data", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const raw = fixture("clear");
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const res = await raw(input);
    const url = String(input);
    if (!res.ok || new URL(url).searchParams.get("models") !== "ecmwf_ifs") return res;
    const payload = await res.json();
    const locs = Array.isArray(payload) ? payload : [payload];
    for (const loc of locs) {
      loc.hourly.cloud_cover = loc.hourly.time.map(() => null);
      loc.hourly.precipitation_probability = loc.hourly.time.map(() => 100);
    }
    return Response.json(payload);
  });
  const point: CandidateSpot = (await (await probe(request("lat=39.77&lon=116.31&radius=120"))).json()).spot;
  assert.equal(point.atmosphere.precipProbPct, 0);
  assert.equal(point.ecmwf.summary?.maxPrecipProb, 100);
  assert.equal(point.ecmwf.magiVote, "CAUTION");
  assert.equal(point.timeline[0].quality.modelCount, 3);
  assert.equal(point.recommendedStart, null);
});

test("opposite-phase hourly cloud cover yields low model agreement, not 100%", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const raw = fixture("clear");
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const res = await raw(input);
    const url = String(input);
    if (!res.ok || !url.includes("api.open-meteo.com/v1/forecast")) return res;
    const isEcmwf = new URL(url).searchParams.get("models") === "ecmwf_ifs";
    const payload = await res.json();
    const locs = Array.isArray(payload) ? payload : [payload];
    for (const loc of locs) {
      loc.hourly.cloud_cover = loc.hourly.time.map((ts: string) => {
        const h = new Date(ts + "Z").getUTCHours();
        // Split night around 15:00Z (23:00 CST): ECMWF 100% before 15Z, 0% after; ICON/GFS opposite
        const firstHalf = h >= 10 && h < 15;
        return isEcmwf ? (firstHalf ? 100 : 0) : firstHalf ? 0 : 100;
      });
      loc.hourly.cloud_cover_low = loc.hourly.cloud_cover;
      loc.hourly.cloud_cover_mid = loc.hourly.cloud_cover;
      loc.hourly.cloud_cover_high = loc.hourly.cloud_cover;
    }
    return Response.json(payload);
  });
  const point: CandidateSpot = (await (await probe(request("lat=39.66&lon=116.22&radius=120"))).json()).spot;
  assert.ok(point.modelAgreementPct !== null && point.modelAgreementPct < 45);
});

test("POST scan enforces strict radius and preserves water-spot unavailable status", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const { POST: scanPost } = await import("../src/app/api/scan/route");
  const req = new Request("http://local/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lat: 39.9042,
      lon: 116.4074,
      name: "北京",
      radius: 60,
      mode: "balanced",
      targetMode: "deepsky",
      day: 0,
      customSpots: [
        { name: "海域收藏点", lat: 40.05, lon: 116.55, category: "海域点选", isWater: true },
        { name: "超远收藏点", lat: 41.5, lon: 116.4, category: "★ 我的收藏" },
      ],
    }),
  });
  const res: ScanResponse = await (await scanPost(req)).json();
  assert.ok(res.spots.every((s) => s.distanceKm <= 60));
  assert.ok(!res.spots.some((s) => s.name === "超远收藏点"));
  const water = res.spots.find((s) => s.name === "海域收藏点");
  assert.ok(water);
  assert.equal(water.status, "unavailable");
  assert.equal(water.recommendedStart, null);
});

test("a single hour with wind data cannot fill other hours", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const raw = fixture("clear");
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const res = await raw(input);
    const url = String(input);
    if (!res.ok || !url.includes("api.open-meteo.com/v1/forecast")) return res;
    const payload = await res.json();
    const locs = Array.isArray(payload) ? payload : [payload];
    for (const loc of locs) {
      let kept = false;
      loc.hourly.wind_speed_10m = loc.hourly.time.map((ts: string) => {
        if (!kept && ts === "2026-12-19T14:00") {
          kept = true;
          return 5;
        }
        return null;
      });
    }
    return Response.json(payload);
  });
  const point: CandidateSpot = (await (await probe(request("lat=39.55&lon=116.15&radius=120"))).json()).spot;
  assert.equal(point.status, "unavailable");
  assert.equal(point.timeline.filter((p) => !p.quality.missing.includes("地面风")).length, 1);
  assert.ok(point.timeline.every((p) => p.score === null));
});

test("strategy changes travel cost independently of quality", async () => {
  const { computeRankScore } = await import("../src/lib/scoring");
  assert.equal(computeRankScore(87, 60, "darksky"), 87);
  assert.equal(computeRankScore(87, 60, "balanced"), 83);
  assert.equal(computeRankScore(87, 60, "nearby"), 75);
});

test("per-model stargazing summary, pro clear sky clock, and custom target plan work end-to-end", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const point: CandidateSpot = (
    await (
      await probe(
        request(
          "lat=39.9042&lon=116.4074&radius=120&targetCode=M31&customSpots=" +
            encodeURIComponent(JSON.stringify([{ name: "local", lat: 39.9042, lon: 116.4074, sqm: 21.7 }])),
        ),
      )
    ).json()
  ).spot;
  assert.ok(point.ecmwf.summary && point.ecmwf.summary.stargazingIndex !== null);
  assert.ok(point.aifs.summary && point.aifs.summary.stargazingIndex !== null);
  assert.ok(point.icon.summary && point.icon.summary.stargazingIndex !== null);
  assert.ok(point.gfs.summary && point.gfs.summary.stargazingIndex !== null);
  assert.equal(point.modelCount, 4);
  assert.ok(point.timeline.length > 0);
  assert.ok(point.timeline[0].cloudLow !== null);
  assert.ok(point.timeline[0].modelScores?.ecmwf !== undefined);
  assert.ok(point.targetPlan);
  assert.equal(point.targetPlan.code, "M31");
  assert.ok(point.targetPlan.maxAltitudeDeg != null && point.targetPlan.maxAltitudeDeg > 40);
  assert.ok(point.targetPlan.transitTime !== null);
  assert.ok(point.targetPlan.observableHours > 0);
});

test("ECMWF independent score and hourly pro-clock data are isolated from ICON/GFS cloud changes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });

  const makeMock = (otherCloud: number) => async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const model = url.searchParams.get("models");
    const n = url.searchParams.get("latitude")?.split(",").length ?? 1;
    if (!model) return new Response(null, { status: 503 });
    const hours = Array.from({ length: 192 }, (_, i) => i - 24);
    const cloudVal = model === "ecmwf_ifs" ? 0 : otherCloud;
    const data = {
      elevation: 50,
      hourly: {
        time: hours.map((i) => new Date(Date.UTC(2026, 11, 19, i)).toISOString().slice(0, 16)),
        cloud_cover: hours.map(() => cloudVal),
        cloud_cover_low: hours.map(() => cloudVal),
        cloud_cover_mid: hours.map(() => 0),
        cloud_cover_high: hours.map(() => 0),
        precipitation_probability: hours.map(() => 0),
        visibility: hours.map(() => (model === "gfs_seamless" ? 13600 : null)),
        temperature_2m: hours.map(() => 12),
        dew_point_2m: hours.map(() => 3),
        relative_humidity_2m: hours.map(() => 50),
        wind_speed_10m: hours.map(() => 5),
        wind_speed_80m: hours.map(() => 7),
        wind_speed_250hPa: hours.map(() => 50),
      },
    };
    return Response.json(n === 1 ? data : Array(n).fill(data));
  };

  t.mock.method(globalThis, "fetch", makeMock(0));
  const allClear: CandidateSpot = (
    await (await probe(request("lat=39.8101&lon=116.31&targetCode=MOON"))).json()
  ).spot;

  t.mock.method(globalThis, "fetch", makeMock(100));
  const othersOvercast: CandidateSpot = (
    await (await probe(request("lat=39.8102&lon=116.31&targetCode=MOON"))).json()
  ).spot;

  assert.ok(allClear.ecmwf.summary?.stargazingIndex);
  assert.equal(allClear.targetPlan?.riseTime, allClear.moon.moonrise);
  assert.equal(allClear.targetPlan?.setTime, allClear.moon.moonset);
  assert.equal(othersOvercast.scores.total, null);
  assert.equal(othersOvercast.ecmwf.summary?.stargazingIndex, null); // No common window to compare.
  assert.deepEqual(
    allClear.timeline.map((s) => s.modelScores?.ecmwf),
    othersOvercast.timeline.map((s) => s.modelScores?.ecmwf),
  );
  assert.equal(othersOvercast.timeline[0].models?.ecmwf?.cloudLow, 0);
  assert.equal(othersOvercast.timeline[0].models?.icon?.cloudLow, 100);
  assert.equal(othersOvercast.timeline[0].models?.gfs?.cloudLow, 100);
});

test("missing precipitation hours break single-model clear windows instead of assuming 0%", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const model = url.searchParams.get("models");
    const n = url.searchParams.get("latitude")?.split(",").length ?? 1;
    if (!model) return new Response(null, { status: 503 });
    const hours = Array.from({ length: 192 }, (_, i) => i - 24);
    // Drop precipitation_probability for 4 hours in the middle of Beijing night (14..17 UTC = 22..01 CST)
    const data = {
      elevation: 50,
      hourly: {
        time: hours.map((i) => new Date(Date.UTC(2026, 11, 19, i)).toISOString().slice(0, 16)),
        cloud_cover: hours.map(() => 0),
        cloud_cover_low: hours.map(() => 0),
        cloud_cover_mid: hours.map(() => 0),
        cloud_cover_high: hours.map(() => 0),
        precipitation_probability: hours.map((i) => (i >= 15 && i <= 18 ? null : 0)),
        visibility: hours.map(() => (model === "gfs_seamless" ? 13600 : null)),
        temperature_2m: hours.map(() => 12),
        dew_point_2m: hours.map(() => 3),
        relative_humidity_2m: hours.map(() => 50),
        wind_speed_10m: hours.map(() => 5),
        wind_speed_80m: hours.map(() => 7),
        wind_speed_250hPa: hours.map(() => 50),
      },
    };
    return Response.json(n === 1 ? data : Array(n).fill(data));
  });
  const point: CandidateSpot = (await (await probe(request("lat=39.83&lon=116.33"))).json()).spot;
  assert.equal(point.ecmwf.summary?.clearHours, point.bestClearHours);
  assert.equal(point.icon.summary?.clearHours, point.bestClearHours);
  assert.equal(point.gfs.summary?.clearHours, point.bestClearHours);
  assert.ok((point.ecmwf.summary?.clearHours ?? 99) < 6);
  assert.ok((point.ecmwf.summary?.missingPrecipHours ?? 0) >= 3);
});

test("water origin (via originIsWater or saved water spot) is never recommended as best spot", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const res: ScanResponse = await (
    await scanPost(
      new Request("http://local/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lat: 35.0,
          lon: 123.0,
          name: "海域坐标",
          originIsWater: true,
          radius: 80,
          customSpots: [{ lat: 35.0, lon: 123.0, name: "海域收藏", category: "海域点选", isWater: true }],
        }),
      }),
    )
  ).json();
  const origin = res.spots.find((s) => s.id === "P-00");
  assert.ok(origin?.isWater);
  assert.equal(origin?.status, "unavailable");
  assert.notEqual(res.bestSpotId, "P-00");
});

test("target plan separates true 24h transit from astronomical dark-night peak altitude", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const m57: CandidateSpot = (await (await probe(request("lat=39.9042&lon=116.4074&targetCode=M57"))).json())
    .spot;
  assert.ok(m57.targetPlan);
  // On Dec 19 in Beijing, M57 transits near midday (~83 deg), while dark-night peak is near dusk (~28 deg).
  assert.ok(m57.targetPlan.transitAltitudeDeg != null && m57.targetPlan.transitAltitudeDeg > 75);
  assert.ok(m57.targetPlan.nightMaxAltitudeDeg != null && m57.targetPlan.nightMaxAltitudeDeg < 45);
  assert.notEqual(m57.targetPlan.transitTime, m57.targetPlan.nightPeakTime);
});

test("recommendedModeForTarget maps deep-sky, milkyway, and solar-system targets cleanly", () => {
  assert.equal(recommendedModeForTarget("M31"), "deepsky");
  assert.equal(recommendedModeForTarget("Sgr A*"), "milkyway");
  assert.equal(recommendedModeForTarget("JUPITER"), "planetary");
  assert.equal(recommendedModeForTarget("MOON"), "planetary");
  assert.equal(recommendedModeForTarget(null), null);
});

test("hourly moonSep & azimuth are populated and terrain horizon obstruction restricts observable hours", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const point: CandidateSpot = (await (await probe(request("lat=39.84&lon=116.34&targetCode=M42"))).json())
    .spot;
  assert.ok(point.timeline.length > 0);
  assert.ok(
    point.timeline.every(
      (slot) => typeof slot.azimuth === "number" && slot.azimuth >= 0 && slot.azimuth <= 360,
    ),
  );
  assert.ok(
    point.timeline.some(
      (slot) => typeof slot.moonSep === "number" && slot.moonSep >= 0 && slot.moonSep <= 180,
    ),
  );

  // Verify geometric horizon elevation angle math (500m ridge at 1.5km ≈ 18.4 deg)
  assert.equal(horizonAngleDeg(100, 100, 5), 0);
  const ridgeAngle = horizonAngleDeg(100, 600, 1.5);
  assert.ok(ridgeAngle > 18 && ridgeAngle < 19, `expected ~18.4 deg, got ${ridgeAngle}`);

  // Verify terrain horizon profile reduces target observable hours when a steep ridge blocks the sky
  const nightStart = Date.parse(point.twilight.astronomicalDusk!);
  const nightEnd = Date.parse(point.twilight.astronomicalDawn!);
  const openPlan = computeTargetPlan({
    code: "M42",
    lat: 39.84,
    lon: 116.34,
    noonMs: +observingDate(39.84, 116.34, date, 0),
    nightStart,
    nightEnd,
    clearIntervals: [{ start: nightStart, end: nightEnd }],
    lightPollution: point.lightPollution,
    horizonDeg: [0, 0, 0, 0, 0, 0, 0, 0],
  });
  const mountainPlan = computeTargetPlan({
    code: "M42",
    lat: 39.84,
    lon: 116.34,
    noonMs: +observingDate(39.84, 116.34, date, 0),
    nightStart,
    nightEnd,
    clearIntervals: [{ start: nightStart, end: nightEnd }],
    lightPollution: point.lightPollution,
    horizonDeg: [40, 40, 40, 40, 40, 40, 40, 40],
  });
  assert.ok(openPlan && mountainPlan);
  assert.equal(mountainPlan.horizonObstructionDeg, 40);
  assert.ok(mountainPlan.observableHours < openPlan.observableHours);
});

test("IFS gaps remain missing when the other three models disagree about rain and wind", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: date });
  const raw = fixture("clear");
  let rainy = false;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const response = await raw(input);
    if (!response.ok) return response;
    const record = await response.json();
    const model = new URL(String(input)).searchParams.get("models");
    const h = record.hourly;
    for (let i = 0; i < h.time.length; i++) {
      if (h.time[i] < "2026-12-19T14" || h.time[i] >= "2026-12-19T18") continue;
      if (model === "ecmwf_ifs") {
        for (const k of [
          "relative_humidity_2m",
          "wind_speed_10m",
          "wind_speed_250hPa",
          "cloud_cover_low",
        ]) {
          h[k][i] = null;
        }
        h.precipitation_probability[i + 1] = null;
      } else if (rainy) {
        h.precipitation_probability[i + 1] = 90;
        h.wind_speed_10m[i] = 70;
        h.relative_humidity_2m[i] = 98;
      }
    }
    return Response.json(record);
  });
  const read = async (lat: number): Promise<CandidateSpot> =>
    (await (await probe(request(`lat=${lat}&lon=116.44&targetMode=planetary`))).json()).spot;
  const dry = await read(39.8121);
  rainy = true;
  const wet = await read(39.8122);
  assert.deepEqual(dry.ecmwf.summary, wet.ecmwf.summary);
  assert.equal(wet.ecmwf.summary?.missingPrecipHours, 4);
  assert.ok(wet.ecmwf.summary!.coveragePct! < 70);
  assert.ok(wet.ecmwf.summary!.clearHours < 5);
  assert.equal(wet.ecmwf.magiVote, "CAUTION");
  assert.equal(wet.atmosphere.precipProbPct, 90);
  const gap = wet.timeline.find((s) => s.start.includes("T14:00"))?.models?.ecmwf;
  assert.ok(gap?.missingPrecip);
  for (const field of [
    "precipProb",
    "score",
    "windSpeed10m",
    "jetStreamKmh",
    "humidity",
    "cloudLow",
  ] as const)
    assert.equal(gap[field], null);
});
