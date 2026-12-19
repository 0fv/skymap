import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreSample, describeScore, profileFor, profiles, sitePotential, type Profile } from "../src/lib/scoring";
import { tripAdvice, tripMinimumScore } from "../src/lib/recommendation";
import { rank, recommendable } from "../src/lib/forecast";
import { atmosphere, cloudAt } from "../src/lib/forecastQuality";
import { averageLedger, MINUTE, windowsFor, type Sample } from "../src/lib/planner";
import { buildSightlineTimeline } from "../src/lib/mapOverlay";
import { meteorEvents } from "../src/lib/spaceWeather";
import { GET as probe } from "../src/app/api/probe/route";
import { GET as scan } from "../src/app/api/scan/route";
import { fixture, flatTerrain } from "./fixture";
import type { AtmosphericInfo, CandidateSpot, LightPollutionInfo, ScanResponse, SpotForecast } from "../src/lib/types";

const sky = { altitude: 50, azimuth: 90, moonAlt: 45, moonSep: 45, fraction: 0 };
const dark: LightPollutionInfo = {
  source: "CALIBRATED",
  sqm: 21.6,
  bortle: 2,
  radiance: null,
  label: "实测",
};
const air: AtmosphericInfo = {
  ...atmosphere([]),
  visibilityKm: 18.4,
  jetStreamKmh: 75,
  windShear: 2,
  windSpeed10m: 5,
  dewSpreadC: 9,
  precipProbPct: 0,
};
function score(profile: Profile, light = dark, weather = air, position = sky, cloud = 5) {
  return describeScore(scoreSample(profile, position, light, weather, cloud, "IFS").ledger, 60, "balanced");
}

test("the five photographic profiles reproduce the design, including exact deductions", () => {
  const keys = Object.keys(profiles) as Profile[];
  assert.deepEqual(
    keys.map((p) => score(p).total),
    [86, 86, 91, 78, 83],
  );
  assert.deepEqual(
    keys.map((p) => score(p, { ...dark, sqm: 18 }).total),
    [39, 60, 29, 78, 33],
  );
  assert.deepEqual(
    keys.map((p) => score(p, dark, { ...air, jetStreamKmh: 145 }).total),
    [77, 71, 91, 35, 83],
  );
  assert.deepEqual(score("deepsky").cumulative, [100, 97, 97, 91, 89, 86, 86]);
  for (const code of ["M45", "M35", "NGC 869", "NGC 869/884"]) {
    assert.equal(profileFor("deepsky", code), "cluster", code);
  }
  assert.equal(profileFor("deepsky", "M42"), "deepsky");
  for (const p of keys) {
    let previous = 100;
    for (let c = 0; c < 40; c++) {
      const s = score(p, dark, air, sky, c);
      assert.equal(100 + s.deductions.reduce((n, d) => n + d.delta, 0), s.total);
      assert.ok(s.total! <= previous);
      previous = s.total!;
    }
    const set = { ...sky, moonAlt: -10, fraction: 1 };
    assert.deepEqual(score(p, dark, air, set), score(p, dark, air, { ...set, moonSep: 0 }));
  }
});
test("unknown light, missing wind fields, hard vetoes and partial evidence", () => {
  const unknown: LightPollutionInfo = { ...dark, source: "ESTIMATED", sqm: null, bortle: null };
  assert.equal(score("deepsky", unknown).total, null);
  assert.equal(score("planetary", unknown).total, 78);
  assert.equal(score("planetary", unknown).effectiveSqm, null);
  for (const a of [
    { ...air, precipProbPct: 25 },
    { ...air, windSpeed10m: 40 },
    { ...air, visibilityKm: 3.9 },
  ]) {
    assert.equal(score("planetary", dark, a).total, null);
  }
  assert.equal(score("cluster", dark, air, sky, 40).total, null);
  assert.equal(score("cluster", dark, air, { ...sky, altitude: 19.9 }).total, null);
  const noJet = { ...air, jetStreamKmh: null };
  assert.equal(scoreSample("milkyway", sky, dark, noJet, 0, "").state, "eligible");
  assert.equal(scoreSample("planetary", sky, dark, noJet, 0, "").state, "missing");
  for (const profile of ["deepsky", "cluster"] as const) {
    assert.equal(scoreSample(profile, sky, dark, noJet, 0, "").state, "eligible");
    assert.deepEqual(score(profile, dark, noJet), score(profile, dark, { ...air, jetStreamKmh: 110 }));
    assert.ok(score(profile, dark, { ...noJet, windShear: 24 }).total! < score(profile, dark, noJet).total!);
    assert.equal(score(profile, dark, { ...noJet, windShear: null }).total, null);
  }
  assert.equal(scoreSample("deepsky", sky, dark, { ...air, dewSpreadC: null }, 0, "").state, "reference");
  assert.equal(scoreSample("deepsky", sky, dark, air, 26, "").state, "reference");
  assert.equal(
    cloudAt({ cloudTotal: 60, cloudLow: 0, cloudMid: null, cloudHigh: 0 } as Parameters<typeof cloudAt>[0])
      ?.eff,
    60,
  );
});

function sample(start: number, end: number, score: number, track = "M42", confidence = 85) {
  return {
    start: start * MINUTE,
    end: end * MINUTE,
    track,
    state: "eligible",
    score,
    ledger: {
      cumulative: [100, score, score, score, score, score, score],
      effectiveSqm: 21,
      baseSqm: 21,
      withoutMoon: score,
    },
    hour: { quality: { confidence } },
  } as Sample;
}
test("potential keeps only the profile's moonless background loss and uses displayed scores", () => {
  const suburb = { ...dark, sqm: 20.15 };
  const ledger = scoreSample("deepsky", sky, suburb, air, 0, "").ledger;
  assert.equal(describeScore(ledger, 0, "balanced").total, 69);
  assert.deepEqual(sitePotential("deepsky", ledger), { ceiling: 78, attainmentPct: 88 });
  const moonlit = scoreSample("deepsky", { ...sky, fraction: 1 }, suburb, air, 0, "").ledger;
  const potential = sitePotential("deepsky", moonlit)!;
  assert.equal(potential.ceiling, 78);
  assert.ok(potential.attainmentPct < 88);
  const cluster = scoreSample("cluster", sky, suburb, air, 0, "").ledger;
  assert.equal(sitePotential("cluster", cluster)?.ceiling, 88);
  const unknown: LightPollutionInfo = { ...dark, source: "ESTIMATED", sqm: null };
  const planet = scoreSample("planetary", sky, unknown, air, 5, "").ledger;
  assert.deepEqual(sitePotential("planetary", planet), { ceiling: 100, attainmentPct: 78 });
  assert.equal(sitePotential("deepsky", null), null);
  assert.equal(sitePotential("deepsky", scoreSample("deepsky", sky, unknown, air, 0, "").ledger), null);
});

test("55 keeps continuity, 60 recommends shooting, neither overrides duration or evidence", () => {
  const window = (score: number, end = 60) => windowsFor([sample(0, end, score)], 0, 60).choices[0];
  assert.equal(window(54), undefined);
  assert.equal(window(55).tier, "fair");
  assert.equal(window(59).tier, "fair");
  assert.equal(window(60).tier, "recommended");
  assert.equal(window(60, 45).tier, "recommended");
  assert.equal(window(60, 44).tier, "short");
  assert.equal(windowsFor([sample(0, 45, 60)], 0, 60, "strict").choices[0].tier, "short");
  const reference = { ...sample(0, 60, 100), state: "reference" as const };
  assert.deepEqual(windowsFor([reference], 0, 60).choices, []);
});

test("trip thresholds interpolate between travel bands and do not promote blocked plans", () => {
  assert.deepEqual([0, 10, 30, 31, 45, 60, 90, 120, 180, 240].map(tripMinimumScore),
    [60, 60, 60, 61, 63, 65, 68, 70, 75, 75]);
  for (let minutes = 1; minutes <= 240; minutes++) {
    const min = tripMinimumScore(minutes);
    assert.equal(tripAdvice("recommended", min, minutes, false).status, "recommended");
    assert.notEqual(tripAdvice("recommended", min - 1, minutes, false).status, "recommended");
  }
  for (const tier of ["short", "fair", "reference", "unavailable"] as const)
    assert.equal(tripAdvice(tier, 100, 1, false).status, "unavailable");
  assert.equal(tripAdvice("recommended", 60, 0, false).status, "onsite");
  assert.equal(tripAdvice("recommended", 90, 60, true).status, "verify");
});

test("windows split at gaps and target changes, use seconds and do not round before weighting", () => {
  assert.equal(windowsFor([sample(0, 20, 100), sample(20, 40, 100, "M44")], 0, 30).choices.length, 0);
  assert.equal(windowsFor([sample(0, 20, 100), sample(30, 50, 100)], 0, 30).choices.length, 0);
  const w = windowsFor([sample(0, 10, 90), sample(10, 60, 60, "M42", 61)], 0, 60).choices[0];
  assert.equal(w.ledger.cumulative[6], 65);
  assert.equal(w.minConfidence, 61);
  assert.equal(w.tier, "recommended");
  const summary = averageLedger([
    { ledger: sample(0, 1, 90.49).ledger, ms: 10 },
    { ledger: sample(1, 2, 61.49).ledger, ms: 50 },
  ]);
  assert.equal(describeScore(summary, 0, "balanced").total, 66);
  const parts = [sample(0, 20, 61), sample(20, 64, 90), sample(64, 90, 55)];
  assert.equal(windowsFor(parts, 0, 50).choices[0].start, 14 * MINUTE);
  assert.equal(windowsFor(parts, 45 * MINUTE, 60).choices[0].tier, "recommended");
  assert.equal(windowsFor(parts, 46 * MINUTE, 60).choices[0].tier, "short");
  assert.equal(windowsFor([sample(0, 89, 95)], 0, 90, "strict").choices[0].tier, "short");
  assert.equal(windowsFor([sample(0, 89, 95)], 60 * MINUTE, 90).choices.length, 0);
});

test("meteor activity spans New Year and excludes distant peaks", () => {
  const events = meteorEvents(new Date("2026-12-31T12:00:00Z"));
  const q = events.find((e) => e.en === "Quadrantids")!;
  assert.equal(q.activeStart, Date.UTC(2026, 11, 28));
  assert.equal(q.activeEnd, Date.UTC(2027, 0, 13));
  assert.ok(q.daysUntil > 0);
});

const now = new Date("2026-12-19T04:00Z");
async function read(lat: number, extra = "") {
  const saved = encodeURIComponent(JSON.stringify([{ name: "测试", lat, lon: 116.4, sqm: 21.7 }]));
  const res = await probe(
    new Request("http://local/?lat=" + lat + "&lon=116.4&customSpots=" + saved + extra),
  );
  return (await res.json()).spot as CandidateSpot;
}
test("no terrain produces a reference only, no invented SQM and no false trip", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(globalThis, "fetch", fixture("clear", 20000));
  const s = await read(39.9611);
  assert.equal(s.tier, "reference");
  assert.ok(s.scores.total! > 70);
  assert.match(s.reason, /地形未核验/);
  assert.equal(s.recommendedStart, null);
  assert.equal(s.trip.status, "unavailable");
  assert.equal(s.leaveAt, null);
  assert.doesNotMatch(s.observationTag, /本地好天气/);
  assert.equal(s.windows.length, 0);
  const unknown: CandidateSpot = (
    await (await probe(new Request("http://local/?lat=39.9612&lon=116.4&targetCode=M44"))).json()
  ).spot;
  assert.equal(unknown.lightPollution.sqm, null);
  assert.equal(unknown.scores.total, null);
  assert.equal(unknown.potential, null);
  assert.match(unknown.reason, /SQM/);
});
test("M81 stays shootable at 69/78, but a long drive suppresses departure and regional promotion", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const clear = fixture("clear", 16700);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => flatTerrain(input) ?? clear(input));
  const lat = 39.904, lon = 116.4;
  const customSpots = JSON.stringify([{ name: "同一郊区机位", lat, lon, sqm: 20.15 }]);
  async function from(originLat: string): Promise<SpotForecast> {
    const args = new URLSearchParams({
      lat: String(lat), lon: String(lon), originLat, targetCode: "M81", customSpots, mode: "darksky",
    });
    const point: SpotForecast = (await (await probe(new Request("http://local/?" + args))).json()).spot;
    args.set("lat", originLat);
    args.set("radius", "180");
    const region: ScanResponse = await (await scan(new Request("http://local/?" + args))).json();
    const first = region.spots[0];
    assert.equal(first.lat, lat);
    assert.deepEqual(first.scores, point.scores);
    assert.deepEqual(first.trip, point.trip);
    assert.equal(region.bestSpotId, originLat === "39.75" ? first.id : null);
    assert.deepEqual(region.fiveNights, first.fiveNights);
    if (originLat === "38.85") assert.ok(region.fiveNights.every((n) => n.bestName === null));
    return point;
  }
  const near = await from("39.75");
  const far = await from("38.85");
  assert.equal(near.scores.total, 69);
  assert.deepEqual(near.potential, { ceiling: 78, attainmentPct: 88 });
  assert.deepEqual(far.scores, near.scores);
  assert.deepEqual(far.potential, near.potential);
  assert.ok(near.recommendedStart && near.leaveAt);
  assert.equal(far.recommendedStart, near.recommendedStart);
  assert.equal(far.recommendedEnd, near.recommendedEnd);
  assert.equal(far.tier, "recommended");
  assert.match(far.observationTag, /本地好天气/);
  assert.equal(near.trip.status, "recommended");
  assert.equal(far.trip.status, "belowThreshold");
  assert.equal(far.leaveAt, null);
  assert.equal(far.fiveNights[0].bestName, null);
  assert.deepEqual(far.fiveNights[0].trip, far.trip);
  assert.deepEqual(far.fiveNights[0].potential, far.potential);
  assert.equal(recommendable(far), false);
  assert.equal(recommendable(near), true);
  assert.ok(rank(near, far) < 0);
});
test("full automatic planning, short windows, preparation and ranking share one ledger", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const clear = fixture("clear", 20000);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => flatTerrain(input) ?? clear(input));
  const s = await read(39.9621, "&desiredMinutes=75&setupMinutes=17");
  assert.equal(s.tier, "recommended");
  assert.equal(Date.parse(s.recommendedEnd!) - Date.parse(s.recommendedStart!), 75 * MINUTE);
  assert.equal(Date.parse(s.recommendedStart!) - Date.parse(s.leaveAt!), 17 * MINUTE);
  assert.ok(s.targets.some((t) => t.code === s.target));
  const hours = s.timeline.filter((h) => h.start < s.recommendedEnd! && h.end > s.recommendedStart!);
  assert.ok(hours.length && hours.every((h) => h.track === s.target));
  assert.equal(s.scores.total, 100 + s.scores.deductions.reduce((n, d) => n + d.delta, 0));
  assert.equal(s.scores.total, s.windows[0].score);
  const locked = await read(
    39.9621,
    "&desiredMinutes=75&setupMinutes=17&targetCode=" +
      encodeURIComponent(s.target) +
      "&mode=nearby&radius=240",
  );
  assert.deepEqual(locked.scores, s.scores);
  assert.equal(locked.recommendedStart, s.recommendedStart);
  const short = await read(39.9621, "&desiredMinutes=1200&targetCode=JUPITER");
  assert.equal(short.tier, "short");
  assert.equal(short.recommendedStart, null);
  assert.equal(short.windows[0].shortfallMinutes, 1200 - short.windows[0].continuousMinutes);
  const meteor = await read(39.9621, "&targetCode=Perseids");
  assert.equal(meteor.recommendedStart, null);
  assert.match(meteor.reason, /活动期/);
});

test("an isolated reliable interval survives a mostly missing night, stale rain has no vote", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const clear = fixture("clear", 20000);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const tile = flatTerrain(input);
    if (tile) return tile;
    const url = new URL(String(input));
    if (url.pathname.endsWith("/static/meta.json")) {
      const age = url.pathname.includes("dwd_icon") ? 18 : 1;
      return Response.json({
        last_run_initialisation_time: +now / 1000 - (age + 2) * 3600,
        last_run_availability_time: +now / 1000 - age * 3600,
        update_interval_seconds: 21600,
      });
    }
    const res = await clear(input);
    if (!res.ok) return res;
    const data = await res.json();
    const h = data.hourly;
    if (url.searchParams.get("models") === "icon_seamless") {
      h.precipitation_probability.fill(100);
      h.cloud_cover.fill(100);
      h.wind_speed_10m.fill(60);
    } else {
      h.cloud_cover = h.time.map((ts: string) => (ts === "2026-12-19T20:00" ? 0 : null));
    }
    return Response.json(data);
  });
  const s = await read(39.9631, "&targetCode=JUPITER");
  assert.equal(s.icon.timing.freshness, "stale");
  assert.equal(s.icon.summary?.coveragePct, 0);
  assert.ok(s.coveragePct > 0 && s.coveragePct < 15);
  assert.equal(s.tier, "recommended");
  assert.equal(s.windows[0].modelCount, 3);
  assert.equal(s.windows[0].rain, 0);
  assert.equal(s.windows[0].continuousMinutes, 60);
  assert.equal(s.atmosphere.windSpeed10m, 5);
  assert.equal(s.consensusCloud?.total, 0);
  assert.equal(s.timeline.filter((p) => p.score !== null).length, 1);
  assert.ok(s.timeline.filter((p) => p.score === null).every((p) => !p.quality.modelCount));
});

test("darkness, transparency and seeing remain distinct across real input boundaries", () => {
  const close = score("deepsky", dark, air, { ...sky, fraction: 1, moonSep: 5 });
  const far = score("deepsky", dark, air, { ...sky, fraction: 1, moonSep: 110 });
  assert.ok(close.total! < far.total!);
  const aodOnly = { ...air, visibilityKm: null, aod: 0.1 };
  const noEvidence = { ...aodOnly, aod: null };
  assert.equal(scoreSample("deepsky", sky, dark, noEvidence, 0, "").state, "missing");
  assert.equal(scoreSample("deepsky", sky, dark, aodOnly, 0, "").state, "eligible");
  assert.equal(
    scoreSample("planetary", sky, dark, { ...air, precipProbPct: 40 }, 0, "ICON").reason,
    "ICON 降水风险 40%",
  );
  assert.ok(score("deepsky", dark, { ...air, windSpeed10m: 30 }).total! < score("deepsky").total!);
});

test("duration changes ranking and eligibility without changing photographic quality", () => {
  const parts = [sample(0, 110, 94), sample(120, 240, 70)];
  const flex = windowsFor(parts, 0, 120).choices;
  assert.deepEqual(
    flex.map((w) => [w.start / MINUTE, w.tier]),
    [
      [0, "recommended"],
      [120, "recommended"],
    ],
  );
  assert.equal(flex[0].rankingQuality.toFixed(1), "90.9");
  const rated = describeScore(flex[0].ledger, 60, "balanced", flex[0].rankingQuality);
  assert.equal(rated.total, 94);
  assert.equal(rated.rankScore, flex[0].rankingQuality - 4);
  assert.deepEqual(
    windowsFor(parts, 0, 120, "strict").choices.map((w) => w.tier),
    ["recommended", "short"],
  );
  assert.equal(windowsFor([sample(0, 90, 90)], 0, 120).choices[0].tier, "recommended");
  assert.equal(windowsFor([sample(0, 90, 90)], 1, 120).choices[0].tier, "short");
  assert.equal(windowsFor([sample(0, 40, 98)], 0, 120).choices[0].tier, "short");
  assert.equal(windowsFor([sample(0, 30, 98)], 1, 35).choices.length, 0);
  assert.equal(windowsFor([sample(0, 90, 74), sample(100, 220, 70)], 0, 120).choices[0].start, 100 * MINUTE);
});

test("improving the tail of a run cannot erase its flexible recommendation", () => {
  for (const tail of [54, 55, 56]) {
    const parts = [sample(0, 90, 60), sample(90, 120, tail)];
    const { choices: [flex], longest } = windowsFor(parts, 0, 120);
    assert.equal(flex.tier, "recommended");
    assert.equal(longest, (tail < 55 ? 90 : 120) * MINUTE);
    if (tail === 55) {
      assert.equal(flex.end, 90 * MINUTE);
      assert.equal(flex.ledger.cumulative[6], 60);
      assert.equal(windowsFor(parts, 0, 120, "strict").choices[0].tier, "fair");
    }
  }
});

test("flexible search considers interior durations and exact fractional limits after setup", () => {
  const parts = [sample(0, 20, 55), sample(20, 120, 96), sample(120, 140, 55)];
  const [best] = windowsFor(parts, 0, 120).choices;
  assert.deepEqual([best.start, best.end], [20 * MINUTE, 120 * MINUTE]);
  assert.equal(best.rankingQuality, 96 * (0.6 + 0.4 * (100 / 120)));
  assert.equal(best.samples.length, 1);
  const [partial] = windowsFor([sample(0, 73, 60), sample(73, 100, 55)], 5.5 * MINUTE, 90).choices;
  assert.equal(partial.end - partial.start, 67.5 * MINUTE);
  assert.equal(partial.start, 5.5 * MINUTE);
  assert.equal(partial.tier, "recommended");
});

test("minimum-length back-calculation cannot move a tied full window off its original grid", () => {
  const parts = Array.from({ length: 24 }, (_, i) => sample(i * 5, i * 5 + 5, i === 0 ? 85 : 100));
  const [best] = windowsFor(parts, 0, 90).choices;
  assert.equal(best.start, 5 * MINUTE);
  assert.equal(best.end, 95 * MINUTE);
});

test("moon and background split the same sky loss after weighting a moonset", () => {
  const site = { ...dark, sqm: 21.1 };
  const part = (moonAlt: number, cloud: number) =>
    scoreSample("deepsky", { ...sky, moonAlt, fraction: 1 }, site, air, cloud, "").ledger!;
  const early = part(45, 18),
    late = part(-5, 2);
  const result = describeScore(
    averageLedger([
      { ledger: early, ms: 10 },
      { ledger: late, ms: 40 },
    ]),
    0,
    "balanced",
  );
  const [light, moon] = result.deductions.filter((d) => d.key === "light" || d.key === "moon");
  assert.ok(light.delta < 0 && moon.delta < 0);
  assert.equal(light.delta + moon.delta, result.cumulative[2] - result.cumulative[1]);
  assert.equal(result.total, 100 + result.deductions.reduce((n, d) => n + d.delta, 0));
  assert.match(moon.detail, /无月 SQM 21.1 → 含月/);
  assert.equal(
    describeScore(late, 0, "balanced").deductions.some((d) => d.key === "moon"),
    false,
  );
  assert.equal(
    score("planetary", site, air, { ...sky, fraction: 1 }).deductions.some((d) =>
      ["light", "moon"].includes(d.key),
    ),
    false,
  );
});

test("a missing jet hour keeps a deep sky run connected and flexible on the map, planets still require jet data", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const clear = fixture("clear", 20000);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const tile = flatTerrain(input);
    if (tile) return tile;
    const res = await clear(input);
    if (!res.ok) return res;
    const data = await res.json();
    const h = data.hourly;
    h.precipitation_probability = h.time.map((ts: string) => (/^2026-12-19T(19|20):/.test(ts) ? 0 : 90));
    h.wind_speed_250hPa[h.time.indexOf("2026-12-19T19:00")] = null;
    return Response.json(data);
  });
  const args = "&targetCode=M44&desiredMinutes=150";
  const s = await read(39.9661, args);
  assert.equal(s.durationMode, "flexible");
  assert.equal(s.observationTag, "弹性推荐");
  assert.ok(s.leaveAt && s.recommendedStart);
  assert.equal(s.windows[0].shortfallMinutes, 30);
  assert.equal(s.scores.rankScore, s.scores.total! * 0.92);
  const hours = s.timeline.filter((h) => h.start >= s.recommendedStart! && h.start < s.recommendedEnd!);
  assert.equal(hours.length, 2);
  assert.equal(hours[1].seeing, 3);
  assert.equal(hours[1].quality.confidence, hours[0].quality.confidence! - 10);
  assert.deepEqual(hours[1].quality.missing, []);
  assert.match(s.scoreAdvisories.join(""), /急流缺报/);
  assert.ok(
    buildSightlineTimeline(s).frames.some(
      (f) => f.slot === hours[1] && f.state === "best" && f.reason.includes("弹性"),
    ),
  );
  const strict = await read(39.9661, args + "&durationMode=strict");
  assert.equal(strict.tier, "short");
  assert.equal(strict.recommendedStart, null);
  assert.equal(strict.scores.total, s.scores.total);
  const planet = await read(39.9661, "&targetCode=JUPITER");
  const missing = planet.timeline.find((h) => h.start.includes("T19:00"))!;
  assert.ok(missing.quality.missing.includes("高空急流"));
  assert.equal(missing.score, null);
});

test("high mountain AOD disagreement warns only for affected hours and never changes the score", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const clear = fixture("clear", 20000);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const tile = flatTerrain(input);
    if (tile) return tile;
    const url = new URL(String(input));
    if (url.hostname.includes("air-quality")) {
      const { hourly } = await (await clear("http://local/?models=gfs_seamless")).json();
      return Response.json({
        hourly: {
          time: hourly.time,
          aerosol_optical_depth: hourly.time.map((ts: string) => (ts.includes("T12:00") ? 0.1 : 0.34)),
        },
      });
    }
    const res = await clear(input);
    if (!res.ok) return res;
    const data = await res.json();
    data.elevation = Number(url.searchParams.get("latitude")) > 39.9675 ? 2000 : 1999;
    return Response.json(data);
  });
  const high = await read(39.968, "&targetCode=M44");
  const low = await read(39.967, "&targetCode=M44");
  assert.equal(high.desiredMinutes, 90);
  assert.equal(high.scores.total, low.scores.total);
  assert.ok(high.scores.total);
  assert.match(high.scoreAdvisories.join(""), /高山.*AOD/);
  assert.match(low.scoreAdvisories.join(""), /AOD 与能见度.*分歧/);
  assert.doesNotMatch(low.scoreAdvisories.join(""), /高山/);
  assert.deepEqual(high.timeline.find((h) => h.start.includes("T12:00"))!.quality.advisories, []);
});
