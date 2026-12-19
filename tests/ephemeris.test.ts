import assert from "node:assert/strict";
import { test } from "node:test";
import { Body, DefineStar, Observer, SearchHourAngle, SearchRiseSet } from "astronomy-engine";
import { computeAstronomy } from "../src/lib/astronomy";
import { eventTime, localRange, slotTime } from "../src/lib/localTime";
import { observingDate } from "../src/lib/observingDate";
import { computeTargetPlan, findCatalogTarget, trackPosition } from "../src/lib/targets";

const date = new Date("2026-12-19T04:00Z");

function planAt(lat: number, lon: number, code: string, when = date) {
  const noon = observingDate(lat, lon, when, 0);
  const sky = computeAstronomy(lat, lon, noon);
  const plan = computeTargetPlan({
    code,
    lat,
    lon,
    noonMs: +noon,
    nightStart: +sky.nightStart,
    nightEnd: +sky.nightEnd,
    clearIntervals: [],
    lightPollution: { source: "ESTIMATED", label: "测试", sqm: null, bortle: null, radiance: null },
  });
  assert.ok(plan);
  return { plan, sky, noon };
}

function near(iso: string | null, expected: Date, seconds = 60) {
  assert.ok(
    iso && Math.abs(Date.parse(iso) - +expected) < seconds * 1000,
    `${iso} vs ${expected.toISOString()}`,
  );
}

test("planetary rise, set and transit agree with the Hong Kong almanac for Dec 19–20", () => {
  // https://www.timeanddate.com/astronomy/night/hong-kong/hong-kong (2026-12-19)
  for (const [code, rise, set, transit] of [
    ["JUPITER", "19T22:03", "20T10:51", "20T04:27"],
    ["SATURN", "19T13:01", "20T01:07", "19T19:04"],
    ["MARS", "19T22:50", "20T11:31", "20T05:11"],
    ["URANUS", "19T15:56", "20T05:10", "19T22:33"],
    ["NEPTUNE", "19T12:38", "20T00:39", "19T18:39"],
  ]) {
    const { plan } = planAt(22.32, 114.17, code);
    const local = (stamp: string) => new Date("2026-12-" + stamp + "+08:00");
    near(plan.riseTime, local(rise));
    near(plan.setTime, local(set));
    near(plan.transitTime, local(transit));
  }
});

test("fixed catalog coordinates agree with an independent star search at each site", () => {
  for (const [lat, lon] of [
    [39.9042, 116.4074],
    [35.6762, 139.6503],
    [-33.87, 151.21],
  ]) {
    const observer = new Observer(lat, lon, 0);
    for (const code of ["M42", "M31", "NGC 32", "Sgr A*"]) {
      const target = findCatalogTarget(code)!;
      const { plan, noon, sky } = planAt(lat, lon, code);
      // Use the library's star solver only as a test oracle. Its star slots are global.
      DefineStar(Body.Star1, target.raHours!, target.decDeg!, 1000);
      const start = new Date(+noon);
      near(plan.riseTime, SearchRiseSet(Body.Star1, observer, 1, start, 1)!.date, 15);
      near(plan.setTime, SearchRiseSet(Body.Star1, observer, -1, start, 1)!.date, 15);
      near(plan.transitTime, SearchHourAngle(Body.Star1, observer, 0, start).time.date, 15);
      const pos = trackPosition(code, new Date(plan.nightPeakTime!), observer);
      assert.ok(Math.abs(pos.altitude - plan.nightMaxAltitudeDeg!) <= 0.051);
      if (code === "Sgr A*") assert.equal(plan.nightMaxAltitudeDeg, sky.twilight.milkyWayPeakAlt);
    }
  }
});

test("circumpolar and never-rising objects are distinct, even without a transit", () => {
  for (const [lat, state] of [
    [60, "above"],
    [-60, "below"],
  ] as const) {
    const { plan } = planAt(lat, 10, "M81");
    assert.equal(plan.horizonState, state);
    assert.equal(plan.riseTime, null);
    assert.equal(plan.setTime, null);
  }
  // On New York's 23-hour spring-forward night NGC 7226 never crosses the meridian.
  const { plan } = planAt(40.71, -74, "NGC 7226", new Date("2026-03-07T18:00Z"));
  assert.equal(plan.transitTime, null);
  assert.equal(plan.horizonState, "above");
});

test("solar events do not invent noon twilight during polar night", () => {
  const { sky } = planAt(85, 26, "M31");
  assert.equal(sky.twilight.darkHours, 24);
  assert.equal(sky.twilight.sunrise, null);
  assert.equal(sky.twilight.sunset, null);
  assert.equal(sky.twilight.astronomicalDawn, null);
  assert.equal(sky.twilight.astronomicalDusk, null);
  const summer = planAt(69.65, 18.96, "Sgr A*", new Date("2026-06-21T09:00Z"));
  assert.equal(summer.sky.twilight.milkyWayPeakAlt, null);
  assert.equal(summer.plan.nightMaxAltitudeDeg, null);
});

test("site-local dates follow midnight and partial hours use their actual midpoint", () => {
  const slot = { start: "2026-12-19T15:50Z", end: "2026-12-19T16:30Z" };
  assert.equal(slotTime("Asia/Shanghai", slot), "00:10");
  assert.equal(slotTime("Asia/Tokyo", slot), "01:10");
  assert.match(localRange("Asia/Shanghai", slot.start, slot.end), /12\/19 23:50.*12\/20 00:30/);
  assert.match(localRange("Asia/Tokyo", slot.start, slot.end), /^12\/20 00:50.*01:30$/);
  assert.equal(eventTime("Asia/Shanghai", "2026-12-19T15:59:42Z"), "12/20 00:00");
  assert.equal(localRange("Asia/Shanghai", null, null), "—");
});
