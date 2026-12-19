import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSightlineTimeline,
  buildTargetSector,
  buildTerrainRing,
  compassLabel,
} from "../src/lib/mapOverlay";
import { aodTimeWindow, snapAodTime } from "../src/lib/aod";
import { GET as probe } from "../src/app/api/probe/route";
import { fixture, flatTerrain } from "./fixture";
import type { CandidateSpot, TimelineSlot } from "../src/lib/types";

function mockSpot(overrides: Partial<CandidateSpot> = {}): CandidateSpot {
  return {
    id: "P-01",
    name: "测试机位",
    category: "山巅",
    accessNote: "",
    source: "CURATED",
    sector: "NW",
    bearing: "NW",
    distanceKm: 50,
    estDriveMin: 60,
    lat: 40.0,
    lon: 116.0,
    elevationM: 1200,
    horizonDeg: null,
    timeline: [],
    targetPlan: null,
    ...overrides,
  } as CandidateSpot;
}

function mockSlot(azimuth: number, altitude: number, target = "银河银心"): TimelineSlot {
  return {
    azimuth,
    altitude,
    target,
    start: "2026-12-19T14:00:00Z",
    end: "2026-12-19T15:00:00Z",
  } as TimelineSlot;
}

test("buildTargetSector unwraps azimuth across 0/360 north meridian cleanly", () => {
  const spot = mockSpot({
    timeline: [
      mockSlot(340, 22, "仙女座星系"),
      mockSlot(355, 35, "仙女座星系"),
      mockSlot(15, 28, "仙女座星系"),
    ],
  });
  const sector = buildTargetSector(spot, 15);
  assert.ok(sector);
  assert.equal(sector.startAz, 340);
  assert.equal(sector.endAz, 15);
  assert.equal(sector.peakAz, 355);
  assert.equal(sector.peakAlt, 35);
  assert.equal(sector.label, "仙女座星系");
  // Closed polygon starting and ending at spot origin
  assert.deepEqual(sector.polygon[0], [40.0, 116.0]);
  assert.deepEqual(sector.polygon[sector.polygon.length - 1], [40.0, 116.0]);
  assert.ok(sector.polygon.length >= 10);
});

test("never invent a sector from the average azimuth without visible samples", () => {
  const spot = mockSpot({
    timeline: [mockSlot(180, -10, "M42")],
    targetPlan: {
      code: "M42",
      name: "猎户座大星云",
      avgAzimuthDeg: 195,
      nightMaxAltitudeDeg: 42,
    } as CandidateSpot["targetPlan"],
  });
  const sector = buildTargetSector(spot, 12);
  assert.equal(sector, null);
});

test("buildTerrainRing segments moderate (5-10°) and high (10°+) ridge arcs on a fixed circle", () => {
  const profile = Array(72).fill(2);
  // Moderate foothills around index 59-60, high ridge around NW (315 deg -> index 63)
  profile[59] = 6;
  profile[60] = 8.5;
  profile[61] = 12;
  profile[62] = 18;
  profile[63] = 22.4;
  profile[64] = 15;
  const spot = mockSpot({ horizonDeg: profile });

  const ring = buildTerrainRing(spot, 18);
  assert.ok(ring);
  assert.equal(ring.radiusKm, 18);
  assert.equal(ring.maxAngleDeg, 22.4);
  assert.equal(ring.maxBearingDeg, 315);
  assert.equal(ring.maxDirectionLabel, compassLabel(315));
  assert.equal(ring.arcs.length, 2);
  assert.equal(ring.arcs[0].severity, "moderate");
  assert.equal(ring.arcs[0].points.length, 4); // 2 samples + 2 half-step boundary endpoints
  assert.equal(ring.arcs[1].severity, "high");
  assert.equal(ring.arcs[1].points.length, 6); // 4 samples + 2 half-step boundary endpoints
  // Adjacent moderate and high arcs meet seamlessly at the shared boundary
  assert.deepEqual(ring.arcs[0].points[ring.arcs[0].points.length - 1], ring.arcs[1].points[0]);
});

test("buildTerrainRing returns null when horizonDeg is unavailable", () => {
  assert.equal(buildTerrainRing(mockSpot({ horizonDeg: null }), 15), null);
});

test("terrain ring wraps around north, draws a lone peak arc, and closes a full 360° ring", () => {
  const profile = Array(72).fill(0);
  profile[71] = profile[0] = 18;
  const ring = () => buildTerrainRing(mockSpot({ horizonDeg: profile }), 18)!;
  const wrapped = ring();
  assert.equal(wrapped.arcs.length, 1);
  assert.equal(wrapped.arcs[0].severity, "high");
  assert.equal(wrapped.arcs[0].points.length, 4); // half-step before 71, 71, 0, half-step after 0
  profile[0] = 0;
  assert.equal(ring().arcs[0].points.length, 3); // lone peak spans ±0.5 step
  profile.fill(15);
  assert.equal(ring().arcs[0].points.length, 73); // full closed ring
  assert.deepEqual(ring().arcs[0].points[0], ring().arcs[0].points[72]);
});

test("a change of automatic target or a setting target terminates the previous sector", () => {
  for (const next of [mockSlot(70, 80, "M45"), mockSlot(70, -1, "M31")]) {
    const timeline = [mockSlot(350, 20, "M31"), mockSlot(10, 25, "M31"), next, mockSlot(80, 70, "M31")];
    const sector = buildTargetSector(mockSpot({ timeline }), 12)!;
    assert.equal(sector.endAz, 10);
    assert.equal(sector.peakAlt, 25);
  }
});

async function beijing(query: string) {
  const response = await probe(new Request("http://local/?lat=39.9042&lon=116.4074&" + query));
  const { spot } = await response.json();
  return spot as CandidateSpot;
}

test("the map follows the actual object per slot in all modes, including the invisible winter core", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-19T04:00Z") });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  for (const mode of ["deepsky", "planetary", "meteor", "milkyway"]) {
    const s = await beijing("targetMode=" + mode);
    const { frames, runs } = buildSightlineTimeline(s);
    assert.ok(frames.length > 100);
    for (const { first, last } of runs) {
      const segment = frames.slice(first, last + 1);
      assert.equal(new Set(segment.map((f) => f.target)).size, 1);
      assert.equal(new Set(segment.map((f) => f.state)).size, 1);
    }
    if (mode === "deepsky") assert.ok(new Set(frames.map((f) => f.target)).size >= 3);
    if (mode === "milkyway") assert.ok(frames.every((f) => f.state === "down"));
    for (const slot of s.timeline) {
      const midpoint = (Date.parse(slot.start) + Date.parse(slot.end)) / 2;
      const frame = frames.find((f) => f.time === midpoint);
      if (!frame) continue;
      assert.ok(Math.abs(frame.altitude - slot.altitude) < 0.06);
      assert.ok(Math.abs(frame.azimuth - slot.azimuth) < 0.06);
    }
  }
  const core = await beijing("targetCode=Sgr%20A*");
  assert.ok(core.targetPlan?.nightMaxAltitudeDeg != null && core.targetPlan.nightMaxAltitudeDeg < 0);
  assert.equal(buildTargetSector(core, 20), null);
});

test("M42 map requires weather, window and terrain at the selected time, and hides a set moon", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-19T04:00Z") });
  const clear = fixture("clear", 20000);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => flatTerrain(input) ?? clear(input));
  const saved = encodeURIComponent(JSON.stringify([{ name: "机位", lat: 39.905, lon: 116.4074, sqm: 21.7 }]));
  const s: CandidateSpot = (
    await (
      await probe(new Request("http://local/?lat=39.905&lon=116.4074&targetCode=M42&customSpots=" + saved))
    ).json()
  ).spot;
  const preferred = () => {
    const { frames, preferred } = buildSightlineTimeline(s);
    return frames[preferred];
  };
  assert.ok(s.recommendedStart);
  s.horizonDeg = null;
  assert.equal(preferred().state, "unknown");
  s.horizonDeg = Array(72).fill(0);
  const { frames } = buildSightlineTimeline(s);
  assert.ok(frames.some((f) => f.moonUp && f.moonAlt > 0));
  assert.ok(frames.some((f) => !f.moonUp && f.moonAlt < 0));
  const f = preferred();
  assert.equal(f.state, "best");
  assert.ok(f.time >= Date.parse(s.recommendedStart!) && f.time < Date.parse(s.recommendedEnd!));
  const outside = frames.find(
    (x) =>
      (x.time < Date.parse(s.recommendedStart!) || x.time >= Date.parse(s.recommendedEnd!)) &&
      x.score !== null &&
      x.score >= 55,
  );
  assert.ok(outside);
  assert.equal(outside.state, "usable");
  assert.equal(outside.reason, "窗口外可拍");
  const sample = outside.slot.samples.find((p) => p.start <= outside.time && outside.time < p.end)!;
  const origScore = sample.score;
  sample.score = 54;
  assert.equal(buildSightlineTimeline(s).frames.find((x) => x.time === outside.time)!.state, "poor");
  sample.score = origScore;
  f.slot.clear = false;
  assert.equal(preferred().state, "poor");
  f.slot.clear = true;
  f.slot.quality.missing.push("80m 风");
  assert.equal(preferred().state, "unknown");
  f.slot.quality.missing.pop();
  s.horizonDeg!.fill(70);
  assert.equal(preferred().state, "blocked");
  assert.ok(!buildSightlineTimeline(s).frames.some((f) => f.moonUp));
});

test("CAMS AOD time window is layer-specific, validated, and snapped to 3h forecast steps", () => {
  const dim = (def: string, range: string) =>
    `<Dimension name="time" default="${def}" units="ISO8601">${range}</Dimension></Layer>`;
  const layer = "<Layer><Name>composition_aod550</Name>";
  const before =
    "<Layer><Name>aifs-composition_aod550</Name>" +
    dim("2026-12-19T00:00:00Z", "2026-12-10T00:00:00Z/2026-12-29T00:00:00Z/PT3H") +
    layer;
  const win = aodTimeWindow(
    before + dim("2026-12-19T03:00:00Z", "2026-12-14T03:00:00Z/2026-12-24T00:00:00Z/PT3H"),
  );
  assert.deepEqual(win, {
    defaultTime: "2026-12-19T03:00:00Z",
    start: "2026-12-14T03:00:00Z",
    end: "2026-12-24T00:00:00Z",
    stepMs: 3 * 3600000,
  });
  assert.equal(
    aodTimeWindow(before + dim("2026-02-31T00:00:00Z", "2026-12-14T03:00:00Z/2026-12-24T00:00:00Z/PT3H")),
    null,
  );
  assert.equal(
    aodTimeWindow(
      before +
        "</Layer><Layer>" +
        dim("2026-12-19T03:00:00Z", "2026-12-14T03:00:00Z/2026-12-24T00:00:00Z/PT3H"),
    ),
    null,
  );
  assert.deepEqual(snapAodTime(win!, Date.parse("2026-12-19T13:20:00Z")), {
    time: "2026-12-19T12:00:00Z",
    clamped: false,
  });
  assert.deepEqual(snapAodTime(win!, Date.parse("2026-12-26T00:00:00Z")), {
    time: "2026-12-24T00:00:00Z",
    clamped: true,
  });
});
