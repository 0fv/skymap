import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import { modelIds, type ModelId } from "../src/lib/forecastModels";
import { readOptions, readOptionsAsync } from "../src/lib/request";
import { evaluate } from "../src/lib/forecast";
import { qualityAt, travelDetails } from "../src/lib/forecastQuality";
import { sampleLightPollutionBatch } from "../src/lib/lightPollution";
import type { LightPollutionInfo } from "../src/lib/types";
import { HOUR, nightModels, weatherFor, type Weather } from "../src/lib/weather";
import { fixture } from "./fixture";

const now = new Date("2026-12-19T04:00Z");
const site = {
  id: "test",
  name: "北京",
  lat: 39.9,
  lon: 116.4,
  distanceKm: 0,
  category: "测试",
  source: "SAVED" as const,
  sector: "",
  bearing: "",
  accessNote: "",
};
const dark: LightPollutionInfo = {
  source: "CALIBRATED",
  sqm: 21.7,
  bortle: 2,
  label: "实测",
  radiance: null,
};
function plan(weather: Weather, targetCode = "M44", light = dark) {
  return evaluate(
    site,
    weather,
    light,
    {
      mode: "balanced",
      radiusKm: 60,
      targetMode: "deepsky",
      targetCode,
      desiredMinutes: 60,
    },
    now,
    0,
    undefined,
    Array(72).fill(0),
  );
}

type Fields = Record<string, (number | null)[]>;
const clear = fixture("clear", 20000);
// Distinct cache keys, identical observing coordinates and times in evaluate().
function inputs(
  t: TestContext,
  edit: (h: Fields, model: string, time: string[]) => void,
  aod: (timestamp: string) => number | null = () => 0.1,
) {
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/static/meta.json"))
      return Response.json({
        last_run_initialisation_time: +now / 1000 - 7200,
        last_run_availability_time: +now / 1000 - 3600,
        update_interval_seconds: 21600,
      });
    if (url.hostname.includes("air-quality")) {
      const {
        hourly: { time },
      } = await (await clear("http://local/?models=gfs_seamless")).json();
      return Response.json({ hourly: { time, aerosol_optical_depth: time.map(aod) } });
    }
    const res = await clear(input);
    if (!res.ok) return res;
    const data = await res.json();
    edit(data.hourly, url.searchParams.get("models")!, data.hourly.time);
    return Response.json(data);
  });
}
async function load(index: number, disabledModels: readonly ModelId[] = []) {
  return (await weatherFor([{ ...site, lat: 39.9 + index / 1000 }], now, disabledModels))[0];
}

test("model preferences accept GET and POST, including the previous AIFS setting", async () => {
  const get = (query: string) => readOptions(new Request("http://local/?" + query)).settings.disabledModels;
  assert.deepEqual(get(""), []);
  assert.deepEqual(get("includeAifs=false"), ["aifs"]);
  assert.deepEqual(get("disabledModels=gfs,invalid,icon,gfs"), ["icon", "gfs"]);
  const { settings } = await readOptionsAsync(new Request("http://local/", {
    method: "POST",
    body: JSON.stringify({ disabledModels: ["ecmwf", "icon"], includeAifs: false }),
  }));
  assert.deepEqual(settings.disabledModels, ["ecmwf", "icon"]);
});

test("all 16 model selections isolate rain, wind, votes, GFS visibility and shared forecast caches", async (t) => {
  const sources = ["ecmwf_ifs025", "ecmwf_aifs025_single", "icon_seamless", "gfs_seamless"];
  const nodes = ["melchior", "aifs", "balthasar", "casper"] as const;
  inputs(t, (h, model) => {
    const i = sources.indexOf(model);
    h.precipitation_probability.fill(i + 1);
    h.wind_speed_10m.fill(5 + i);
    h.wind_speed_80m.fill(7 + i);
  });
  for (let mask = 0; mask < 16; mask++) {
    const disabled = modelIds.filter((_, i) => mask & (1 << i));
    const enabled = modelIds.filter((id) => !disabled.includes(id));
    const s = plan(await load(15, disabled));
    assert.equal(s.decisionModelCount, enabled.length);
    assert.equal(s.modelCount, enabled.length);
    assert.equal(s.atmosphere.visibilityKm, enabled.includes("gfs") ? 20 : null);
    assert.equal(s.atmosphere.precipProbPct, enabled.length ? modelIds.indexOf(enabled.at(-1)!) + 1 : null);
    assert.equal(s.magiConsensus, enabled.length >= 2 ? "APPROVED" : "CAUTION");
    assert.equal(Boolean(s.recommendedStart), enabled.length >= 2);
    if (!enabled.length) {
      assert.equal(s.forecastConfidence, null);
      assert.equal(s.scores.total, null);
      assert.equal(s.consensusCloud, null);
    }
    if (enabled.length === 1) assert.equal(s.atmosphere.windSpeed10m, 5 + modelIds.indexOf(enabled[0]));
    for (const [i, id] of modelIds.entries()) {
      assert.equal(s[id].referenceOnly, disabled.includes(id));
      assert.equal(s.magiVotes[nodes[i]], disabled.includes(id) ? undefined : "APPROVED");
      assert.equal(s[id].summary!.maxPrecipProb, i + 1);
    }
  }
});

test("reference-only AIFS keeps its forecast but cannot veto a clear night or affect travel", async (t) => {
  inputs(t, (h, model) => {
    if (model !== "ecmwf_aifs025_single") return;
    h.precipitation_probability.fill(95);
    h.cloud_cover.fill(100);
    h.wind_speed_10m.fill(45);
    h.dew_point_2m.fill(12);
  });
  const enabled = plan(await load(13));
  assert.equal(enabled.magiVotes.aifs, "ABORT");
  assert.equal(enabled.atmosphere.precipProbPct, 95);
  assert.equal(enabled.recommendedStart, null);

  const weather = await load(13, ["aifs"]);
  const s = plan(weather);
  assert.equal(s.aifs.referenceOnly, true);
  assert.equal(s.aifs.summary!.coveragePct, 100);
  assert.equal(s.timeline[0].models!.aifs!.precipProb, 95);
  assert.equal(s.magiVotes.aifs, undefined);
  assert.equal(s.magiConsensus, "APPROVED");
  assert.equal(s.modelCount, 3);
  assert.equal(s.forecastConfidence, 100);
  assert.equal(s.modelAgreementPct, 100);
  assert.equal(s.consensusCloud!.total, 0);
  assert.equal(s.atmosphere.precipProbPct, 0);
  assert.equal(s.tier, "recommended");
  assert.ok(s.timeline.every((h) => !h.quality.equipmentWarning));
  const start = Date.parse(s.recommendedStart!);
  assert.deepEqual(travelDetails({ start, end: start + HOUR }, 30, 0, weather, weather), {
    departureRain: 0,
    travelRain: 0,
  });
  assert.equal(plan(await load(13)).recommendedStart, null);
});

test("excluding AIFS reweights remaining reports and never fills gaps from the reference", async (t) => {
  inputs(t, (h, model, time) => {
    if (model === "ecmwf_aifs025_single") return;
    if (model === "icon_seamless") h.cloud_cover.fill(30);
    h.cloud_cover[time.indexOf("2026-12-19T17:00")] = null;
  });
  const s = plan(await load(14, ["aifs"]));
  assert.equal(s.consensusCloud!.total, 10);
  assert.ok(s.aifs.summary!.stargazingIndex != null);
  const gap = s.timeline.find((h) => h.start === "2026-12-19T17:00:00.000Z")!;
  assert.equal(gap.models!.aifs!.cloud, 0);
  assert.equal(gap.quality.modelCount, 0);
  assert.equal(gap.precipProb, null);
  assert.equal(gap.score, null);
});

test("the only dry hour ends at the provider timestamp, including travel and per-model scores", async (t) => {
  inputs(t, (h, _, time) => {
    h.precipitation_probability.fill(80);
    h.precipitation_probability[time.indexOf("2026-12-19T20:00")] = 0;
    h.temperature_2m[time.indexOf("2026-12-19T19:00")] = 16;
  });
  const w = await load(1);
  const s = plan(w, "JUPITER");
  assert.equal(s.recommendedStart, "2026-12-19T19:00:00.000Z");
  assert.equal(s.recommendedEnd, "2026-12-19T20:00:00.000Z");
  assert.equal(s.bestClearStart, s.recommendedStart);
  assert.equal(s.windows[0].rain, 0);
  assert.equal(s.ecmwf.summary!.clearHours, 1);
  assert.equal(s.timeline.find((h) => h.start === s.recommendedEnd)?.models?.icon?.precipProb, 80);
  assert.equal(s.timeline.find((h) => h.start === s.recommendedStart)?.models?.icon?.precipProb, 0);
  const start = Date.parse(s.recommendedStart);
  assert.equal(w.merged.get(start)?.temp, 16);
  assert.deepEqual(travelDetails({ start, end: start + HOUR }, 30, 0, w, w), {
    departureRain: 80,
    travelRain: 80,
  });
});

test("rain crosses UTC midnight, never jumps a missing timestamp or fills the last row", async (t) => {
  inputs(t, (h, _, time) => {
    const midnight = time.indexOf("2026-12-20T00:00");
    h.precipitation_probability[midnight] = 76;
    for (const column of Object.values(h)) column.splice(midnight + 1, 1);
  });
  const w = await load(2);
  const midnight = Date.UTC(2026, 11, 20);
  for (const series of w.series) {
    assert.equal(series.get(midnight - HOUR)?.precipProb, 76);
    assert.equal(series.get(midnight)?.precipProb, null);
    assert.equal(Array.from(series.values()).at(-1)?.precipProb, null);
  }
  assert.equal(w.merged.has(midnight), false);
  assert.equal(w.merged.get(midnight + 2 * HOUR)?.precipProb, 0);
  assert.equal(nightModels(w, midnight - HOUR, midnight)[0].magiVote, "ABORT");
});

test("wind consensus rejects a calm ICON outlier, flags a lone storm and blocks two strong winds", async (t) => {
  let windy: string[] = [];
  inputs(t, (h, model) => {
    if (!windy.includes(model)) return;
    h.wind_speed_10m.fill(42);
    h.wind_speed_80m.fill(44);
  });
  windy = ["ecmwf_ifs025", "ecmwf_aifs025_single", "gfs_seamless"];
  const storm = plan(await load(3));
  assert.equal(storm.atmosphere.windSpeed10m, 42);
  assert.equal(storm.atmosphere.windShear, 2);
  assert.equal(storm.scores.total, null);
  assert.match(storm.reason, /风速/);
  assert.equal(storm.forecastConfidence, 90);
  windy = ["icon_seamless"];
  const isolated = plan(await load(4));
  assert.equal(isolated.atmosphere.windSpeed10m, 5);
  assert.equal(isolated.tier, "recommended");
  assert.equal(isolated.magiConsensus, "CAUTION");
  assert.match(isolated.scoreAdvisories.join(""), /ICON.*风速/);
  assert.equal(isolated.icon.summary!.stargazingIndex, null);
  windy.push("gfs_seamless");
  const split = plan(await load(5));
  assert.equal(split.atmosphere.windSpeed10m, 5);
  assert.equal(split.tier, "reference");
  assert.match(split.reason, /ICON.*GFS.*风速/);
  assert.equal(split.recommendedStart, null);
});

test("dew risk is checked per model, upper-air disagreement only affects seeing-dependent targets", async (t) => {
  inputs(t, (h, model) => {
    if (model === "gfs_seamless" || model === "icon_seamless") h.dew_point_2m.fill(12);
    if (model === "icon_seamless") {
      h.wind_speed_250hPa.fill(150);
      h.wind_speed_80m.fill(23);
    }
  });
  const w = await load(6);
  const s = plan(w);
  assert.equal(s.atmosphere.dewSpreadC, 9);
  assert.equal(s.atmosphere.jetStreamKmh, 50);
  assert.equal(s.tier, "reference");
  assert.match(s.reason, /结露/);
  const time = Date.UTC(2026, 11, 19, 19);
  const models = nightModels(w, time, time + HOUR);
  const wide = qualityAt(models, w, time, +now, "milkyway");
  assert.equal(wide.quality.confidence, 90);
  assert.equal(s.forecastConfidence, 70);
  assert.match(s.scoreAdvisories.join(""), /急流、风切变/);
});

test("wind and dew differences cannot be assembled from incomplete model pairs", async (t) => {
  inputs(t, (h, model) => {
    if (model === "icon_seamless") {
      h.wind_speed_10m.fill(null);
      h.dew_point_2m.fill(null);
    } else {
      h.wind_speed_80m.fill(null);
      h.temperature_2m.fill(null);
    }
  });
  const s = plan(await load(7));
  assert.equal(s.atmosphere.windShear, null);
  assert.equal(s.atmosphere.dewSpreadC, null);
  assert.equal(s.scores.total, null);
  assert.ok(s.timeline[0].quality.missing.includes("露点差"));
});

test("one transparency input or conflicting inputs reduce confidence, two missing inputs stop scoring", async (t) => {
  inputs(
    t,
    (h, model, time) => {
      if (model === "gfs_seamless") {
        h.visibility[time.indexOf("2026-12-19T17:00")] = null;
        h.visibility[time.indexOf("2026-12-19T18:00")] = null;
        h.visibility[time.indexOf("2026-12-19T19:00")] = 8000;
      }
    },
    (time) => (/^2026-12-19T1[68]:/.test(time) ? null : 0.1),
  );
  const w = await load(8);
  const at = (hour: number) => Date.UTC(2026, 11, 19, hour);
  const s = plan(w, "M81");
  const slot = (hour: number) => s.timeline.find((h) => Date.parse(h.start) === at(hour))!;
  assert.equal(slot(15).quality.confidence, 100);
  for (const hour of [16, 17, 19]) assert.equal(slot(hour).quality.confidence, 90);
  assert.match(slot(16).quality.advisories.join(""), /仅据能见度/);
  assert.match(slot(17).quality.advisories.join(""), /仅据 AOD/);
  assert.equal(slot(18).score, null);
  assert.ok(slot(18).quality.missing.includes("能见度或 AOD"));
  assert.match(slot(19).quality.advisories.join(""), /分歧/);
});

test("the M81 fallback keeps the original quality weights but discloses missing AOD in the selected window", async (t) => {
  let aod: number | null = 0.45;
  inputs(
    t,
    () => {},
    () => aod,
  );
  const hazy = plan(await load(10), "M81");
  aod = null;
  const fallback = plan(await load(11), "M81");
  aod = 0.1;
  const clearSky = plan(await load(12), "M81");
  assert.equal(hazy.scores.total, 65);
  assert.equal(fallback.scores.total, 100);
  assert.equal(fallback.forecastConfidence, clearSky.forecastConfidence! - 10);
  assert.equal(fallback.windows[0].minConfidence, 90);
  assert.match(fallback.scoreAdvisories.join(""), /AOD 缺报/);
});

test("2025 zenith brightness affects dark-sky scores, not weather confidence or planetary scores", async (t) => {
  inputs(t, () => {});
  const w = await load(9);
  const raw = Buffer.alloc(360001);
  raw.set([3, 16]); // Constant code 400 across the whole tile.
  const bytes = new Uint8Array(gzipSync(raw));
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return new Response(bytes);
  });
  const [atlas, measured] = await sampleLightPollutionBatch([site, { ...site, sqm: 21.73 }]);
  assert.deepEqual(calls, ["https://djlorenz.github.io/astronomy/binary_tiles/2025/binary_tile_60_21.dat.gz"]);
  assert.equal(atlas.source, "LORENZ_2025");
  assert.ok(Math.abs(atlas.sqm! - (22 - 2.5 * Math.log10(1 + Math.expm1(7.8) / 39))) < 1e-8);
  assert.equal(measured.sqm, 21.73);
  assert.equal(measured.source, "CALIBRATED");
  const city = plan(w, "M44", atlas);
  const darkSky = plan(w, "M44", measured);
  assert.ok(city.scores.total! < darkSky.scores.total!);
  assert.ok(city.potential!.ceiling < darkSky.potential!.ceiling);
  assert.equal(city.forecastConfidence, darkSky.forecastConfidence);
  assert.match(city.scoreAdvisories.join(""), /Lorenz 2025.*未经现场校准/);
  assert.doesNotMatch(darkSky.scoreAdvisories.join(""), /Lorenz/);
  const jupiter = plan(w, "JUPITER", atlas);
  assert.doesNotMatch(jupiter.scoreAdvisories.join(""), /Lorenz/);
  assert.equal(jupiter.scores.total, plan(w, "JUPITER", measured).scores.total);
});
