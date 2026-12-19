import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSightlineTimeline,
  buildTargetSector,
  buildTerrainContour,
  compassLabel,
} from "../src/lib/mapOverlay";
import { aodObservationDate, aodUrl } from "../src/lib/aod";
import { GET as probe } from "../src/app/api/probe/route";
import { fixture } from "./fixture";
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

test("buildTerrainContour builds 72-point contour and detects high ridge arcs", () => {
  const profile = Array(72).fill(2);
  // Put a 22-degree ridge around NW (315 deg -> index 63)
  profile[61] = 12;
  profile[62] = 18;
  profile[63] = 22.4;
  profile[64] = 15;
  const spot = mockSpot({ horizonDeg: profile });

  const contour = buildTerrainContour(spot, 18, 30);
  assert.ok(contour);
  assert.equal(contour.polygon.length, 72);
  assert.equal(contour.maxAngleDeg, 22.4);
  assert.equal(contour.maxBearingDeg, 315);
  assert.equal(contour.maxDirectionLabel, compassLabel(315));
  assert.equal(contour.highBlocks.length, 1);
  assert.equal(contour.highBlocks[0].length, 4);
});

test("buildTerrainContour returns null when horizonDeg is unavailable", () => {
  assert.equal(buildTerrainContour(mockSpot({ horizonDeg: null }), 15), null);
});

test("a high ridge wraps around north, and a lone peak or continuous ring also draws", () => {
  const profile = Array(72).fill(0);
  profile[71] = profile[0] = 18;
  const contour = () => buildTerrainContour(mockSpot({ horizonDeg: profile }), 18)!;
  const result = contour();
  assert.deepEqual(result.highBlocks, [[result.polygon[71], result.polygon[0]]]);
  profile[0] = 0;
  assert.equal(contour().highBlocks[0].length, 3);
  profile.fill(15);
  assert.equal(contour().highBlocks[0].length, 73);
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
  assert.ok(core.targetPlan!.nightMaxAltitudeDeg < 0);
  assert.equal(buildTargetSector(core, 20), null);
});

test("M42 map requires weather, window and terrain at the selected time, and hides a set moon", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-19T04:00Z") });
  t.mock.method(globalThis, "fetch", fixture("clear"));
  const saved = encodeURIComponent(JSON.stringify([{ name: "机位", lat: 39.9042, lon: 116.4074, sqm: 21.7 }]));
  const s = await beijing("targetCode=M42&customSpots=" + saved);
  const preferred = () => {
    const { frames, preferred } = buildSightlineTimeline(s);
    return frames[preferred];
  };
  assert.ok(s.recommendedStart);
  assert.equal(preferred().state, "unknown");
  s.horizonDeg = Array(72).fill(0);
  const { frames } = buildSightlineTimeline(s);
  assert.ok(frames.some((f) => f.moonUp && f.moonAlt > 0));
  assert.ok(frames.some((f) => !f.moonUp && f.moonAlt < 0));
  const f = preferred();
  assert.equal(f.state, "best");
  assert.ok(f.time >= Date.parse(s.recommendedStart!) && f.time < Date.parse(s.recommendedEnd!));
  f.slot.clear = false;
  assert.equal(preferred().state, "poor");
  f.slot.clear = true;
  f.slot.quality.missing.push("高空急流");
  assert.equal(preferred().state, "unknown");
  f.slot.quality.missing.pop();
  s.horizonDeg!.fill(70);
  assert.equal(preferred().state, "blocked");
  assert.ok(!buildSightlineTimeline(s).frames.some((f) => f.moonUp));
});

test("AOD observation date is layer-specific, validated, and pinned to the tile URL", () => {
  const time = (d: string) =>
    "<Dimension><ows:Identifier>Time</ows:Identifier><Default>" + d + "</Default></Dimension></Layer>";
  const layer = "<Layer><ows:Identifier>MODIS_Combined_Value_Added_AOD</ows:Identifier>";
  const before = "<Layer>" + time("2026-12-19") + layer;
  assert.equal(aodObservationDate(before + time("2026-12-18")), "2026-12-18");
  assert.equal(aodObservationDate(before + time("2026-02-31")), null);
  assert.equal(aodObservationDate(before + "</Layer><Layer>" + time("2026-12-19")), null);
  assert.match(aodUrl("2026-12-18"), /default\/2026-12-18\//);
});
