import { test } from "node:test";
import assert from "node:assert/strict";
import { discoverRealCandidateSpots } from "../src/lib/spots";
import { GET as probe } from "../src/app/api/probe/route";
import { GET as scan } from "../src/app/api/scan/route";
import type { CandidateSpot, ScanResponse } from "../src/lib/types";
import { fixture, flatTerrain } from "./fixture";

const now = new Date("2026-12-19T04:00Z");
const clear = fixture("clear", 20000);
const read = async (lat: number, targetCode = "M42", extra = "") => {
  const saved = encodeURIComponent(JSON.stringify([{ name: "机位", lat, lon: 116.4, sqm: 21.7 }]));
  const req = new Request(
    `http://local/?lat=${lat}&lon=116.4&targetCode=${targetCode}&customSpots=${saved}${extra}`,
  );
  return (await (await probe(req)).json()).spot as CandidateSpot;
};

test("expanding Chengdu covers outer rings without displacing origin or favorites", async (t) => {
  t.mock.method(globalThis, "fetch", clear);
  const pick = (radius: number, mode: "nearby" | "darksky" | "balanced" = "balanced") =>
    discoverRealCandidateSpots(
      "成都",
      30.5728,
      104.0668,
      radius,
      [{ id: "fav1", category: "收藏", accessNote: "", name: "私藏", lat: 30.61, lon: 104.12 }],
      false,
      mode,
    );
  const smaller = await pick(180),
    larger = await pick(240);
  assert.equal(larger.length, 13);
  assert.equal(larger[0].id, "P-00");
  assert.equal(larger[1].name, "私藏");
  assert.ok(larger.some((s) => s.distanceKm > 180));
  assert.ok(smaller.every((s) => s.distanceKm <= 180));
  assert.ok(new Set(larger.map((s) => s.bearing)).size >= 4);
  const outer = (sites: typeof smaller) => sites.filter((s) => s.distanceKm >= 160).length;
  assert.ok(outer(await pick(240, "darksky")) > outer(await pick(240, "nearby")));
});

test("earlier rain is reported separately from the M42 window", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const terrain = flatTerrain(input);
    if (terrain) return terrain;
    const r = await clear(input);
    if (!r.ok) return r;
    const h = (await r.json()).hourly;
    const url = new URL(String(input));
    if (url.searchParams.get("models") === "ecmwf_ifs" && url.searchParams.get("latitude") === "39.9102") {
      h.precipitation_probability[h.time.indexOf("2026-12-19T12:00")] = 95; // 11–12 UTC
    }
    return Response.json({ hourly: h, elevation: 50 });
  });
  const dry = await read(39.9101),
    rain = await read(39.9102);
  assert.ok(rain.recommendedStart);
  assert.equal(rain.scores.total, dry.scores.total);
  assert.equal("nightScore" in rain, false);
  assert.equal(rain.atmosphere.precipProbPct, 95);
  assert.equal(rain.windows[0].rain, 0);
  assert.equal(rain.worstDisagreement, "2026-12-19T11:00:00.000Z");
});

test("gaps and rain split windows, and endpoint travel rain stays separate", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const terrain = flatTerrain(input);
    if (terrain) return terrain;
    const r = await clear(input);
    if (!r.ok) return r;
    const rows = await r.json();
    for (const [idx, row] of rows.entries()) {
      const h = row.hourly;
      if (idx === 1) {
        h.precipitation_probability.fill(85);
        continue;
      }
      h.precipitation_probability[h.time.indexOf("2026-12-19T15:00")] = 90; // 14–15 UTC
      for (const hour of [16, 17]) h.wind_speed_80m[h.time.indexOf(`2026-12-19T${hour}:00`)] = null;
    }
    return Response.json(rows);
  });
  const s = await read(39.9103, "M42", "&originLat=39.7&originLon=116.4");
  assert.ok(s.windows.length >= 2);
  assert.ok(s.windows.every((w) => w.target === "M42"));
  for (const w of s.windows) {
    assert.equal(w.departureRain, 85);
    assert.equal(w.travelRain, w.start.includes("T15:00") ? 90 : 85);
    assert.equal(w.rain, 0);
    for (const hour of [14, 16, 17]) {
      const start = Date.UTC(2026, 11, 19, hour);
      assert.ok(Date.parse(w.end) <= start || Date.parse(w.start) >= start + 3600000);
    }
  }
  assert.ok(s.timeline.find((slot) => slot.start.includes("T16:00"))?.quality.missing.includes("80m 风"));
});

test("one valid model per slot cannot be promoted by another model's rain data", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const terrain = flatTerrain(input);
    if (terrain) return terrain;
    const r = await clear(input);
    if (!r.ok) return r;
    const data = await r.json();
    if (new URL(String(input)).searchParams.get("models") !== "ecmwf_ifs")
      data.hourly.precipitation_probability.fill(null);
    return Response.json(data);
  });
  const s = await read(39.9104);
  assert.equal(s.recommendedStart, null);
  assert.equal(s.windows.length, 0);
  assert.equal(s.timeline[0].quality.modelCount, 1);
});

test("model publication, fetch time and cache age stay separate, later nights lose confidence", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  let forecasts = 0;
  const requests: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(new URL(url));
    if (url.includes("/static/meta.json")) {
      const age = url.includes("dwd_icon") ? 16 : 1;
      return Response.json({
        last_run_initialisation_time: +now / 1000 - (age + 5) * 3600,
        last_run_availability_time: +now / 1000 - age * 3600,
        update_interval_seconds: 21600,
      });
    }
    if (url.includes("/v1/forecast?")) forecasts++;
    return clear(input);
  });
  const req = () => new Request("http://local/?lat=39.9105&lon=116.4&targetMode=planetary&radius=60");
  const first: ScanResponse = await (await scan(req())).json();
  const s = first.spots[0];
  const hres = requests.find((url) => url.searchParams.get("models") === "ecmwf_ifs");
  const fields = hres?.searchParams.get("hourly")?.split(",") ?? [];
  assert.ok(fields.includes("wind_speed_80m"));
  assert.ok(!fields.includes("wind_speed_250hPa"));
  assert.ok(requests.some((url) => url.pathname === "/data/ecmwf_ifs/static/meta.json"));
  assert.equal(s.ecmwf.label, "ECMWF IFS HRES 9 km");
  assert.equal(s.timeline[0].models?.ecmwf?.jetStreamKmh, null);
  assert.equal(s.atmosphere.jetStreamKmh, 50);
  assert.equal(s.ecmwf.timing.runAt, "2026-12-18T22:00:00.000Z");
  assert.equal(s.ecmwf.timing.publishedAt, "2026-12-19T03:00:00.000Z");
  assert.equal(s.ecmwf.timing.freshness, "fresh");
  assert.equal(s.icon.timing.freshness, "stale");
  assert.equal(s.timeline[0].quality.modelCount, 3);
  assert.ok(first.fiveNights[0].confidence! > first.fiveNights[1].confidence!);
  assert.ok(first.fiveNights[1].confidence! > first.fiveNights[2].confidence!);
  assert.ok(first.fiveNights[2].confidence! > first.fiveNights[3].confidence!);
  t.mock.timers.tick(5 * 60_000);
  const repeat: ScanResponse = await (await scan(req())).json();
  assert.equal(repeat.spots[0].ecmwf.timing.fetchedAt, s.ecmwf.timing.fetchedAt);
  assert.equal(repeat.spots[0].ecmwf.timing.cacheAgeMinutes, 5);
  assert.equal(forecasts, 4);
});
