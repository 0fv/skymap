import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as probe } from "../src/app/api/probe/route";
import { priority } from "../src/lib/planner";
import {
  FEATURED_TARGETS,
  TARGET_CATALOG,
  computeTargetPlan,
  findCatalogTarget,
  profileFor,
  recommendedModeForTarget,
  searchCatalogTargets,
  targetCategoryInfo,
} from "../src/lib/targets";
import type { CandidateSpot } from "../src/lib/types";
import { fixture, flatTerrain } from "./fixture";

test("full OpenNGC catalog includes all 110 Messier objects plus thousands of NGC and IC objects", () => {
  assert.ok(TARGET_CATALOG.length > 13_900, `expected >13900 targets, got ${TARGET_CATALOG.length}`);
  assert.ok(FEATURED_TARGETS.length >= 30 && FEATURED_TARGETS.length < 100);

  for (let m = 1; m <= 110; m++) {
    const found = findCatalogTarget(`M${m}`);
    assert.ok(found, `Messier object M${m} should be resolvable`);
    assert.equal(recommendedModeForTarget(found.code), "deepsky");
  }

  const ngcCount = TARGET_CATALOG.filter((t) => /^NGC \d+/.test(t.code)).length;
  const icCount = TARGET_CATALOG.filter((t) => /^IC \d+/.test(t.code)).length;
  assert.ok(ngcCount > 7_500, `expected >7500 NGC objects, got ${ngcCount}`);
  assert.ok(icCount > 5_000, `expected >5000 IC objects, got ${icCount}`);
});

test("findCatalogTarget normalizes spacing, leading zeros, and resolves cross-catalog aliases", () => {
  assert.equal(findCatalogTarget("m 31")?.code, "M31");
  assert.equal(findCatalogTarget("NGC 224")?.code, "M31");
  assert.equal(findCatalogTarget("NGC0224")?.code, "M31");
  assert.equal(findCatalogTarget("ngc7000")?.code, "NGC 7000");
  assert.equal(findCatalogTarget("ic0434")?.code, "IC 434");
  assert.equal(findCatalogTarget("M102")?.code, "NGC 5866");
  assert.equal(findCatalogTarget("NGC 5139")?.constellation, "半人马座");
  assert.equal(findCatalogTarget("MERCURY")?.code, "MERCURY");
  assert.equal(recommendedModeForTarget("URANUS"), "planetary");
});

test("searchCatalogTargets finds objects by code, Chinese name, English alias, and constellation", () => {
  const byCode = searchCatalogTargets("NGC 7293", 5);
  assert.equal(byCode[0]?.code, "NGC 7293");
  assert.match(byCode[0]!.name, /螺旋星云/);

  const byZh = searchCatalogTargets("鹈鹕星云", 5);
  assert.equal(byZh[0]?.code, "IC 5070");

  const byEn = searchCatalogTargets("Pelican Nebula", 5);
  assert.equal(byEn[0]?.code, "IC 5070");

  const byCompact = searchCatalogTargets("ic1396", 5);
  assert.equal(byCompact[0]?.code, "IC 1396");

  const byEmpty = searchCatalogTargets("", 10);
  assert.equal(byEmpty.length, 10);
  assert.ok(byEmpty.every((item) => item.featured));
});

test("computeTargetPlan works end-to-end for newly imported OpenNGC targets", () => {
  const noonMs = Date.UTC(2026, 9, 15, 4, 0, 0);
  const nightStart = Date.UTC(2026, 9, 15, 11, 30, 0);
  const nightEnd = Date.UTC(2026, 9, 15, 21, 0, 0);
  const plan = computeTargetPlan({
    code: "IC 5070",
    lat: 39.9,
    lon: 116.4,
    noonMs,
    nightStart,
    nightEnd,
    clearIntervals: [{ start: nightStart, end: nightEnd }],
    lightPollution: {
      bortle: 4,
      sqm: 21.2,
      radiance: 1.5,
      source: "NASA_VIIRS_TILE",
      label: "乡村",
    },
  });
  assert.ok(plan);
  assert.equal(plan.code, "IC 5070");
  assert.equal(plan.constellation, "天鹅座");
  assert.ok(plan.nightMaxAltitudeDeg != null && plan.nightMaxAltitudeDeg > 50);
  assert.ok(plan.observableHours > 0);
});

test("targetCategoryInfo distinguishes celestial object types cleanly", () => {
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("M42")!), { category: "nebula", categoryLabel: "星云" });
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("M31")!), { category: "galaxy", categoryLabel: "星系" });
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("M45")!), { category: "cluster", categoryLabel: "星团" });
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("M57")!), {
    category: "remnant",
    categoryLabel: "行星状/遗迹",
  });
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("JUPITER")!), { category: "planet", categoryLabel: "行星" });
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("MOON")!), { category: "lunar", categoryLabel: "月面" });
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("Sgr A*")!), { category: "milkyway", categoryLabel: "银河" });
  assert.deepEqual(targetCategoryInfo(findCatalogTarget("Perseids")!), { category: "meteor", categoryLabel: "流星雨" });
});

test("tonight targets are ranked by imaging window quality and duration across object types", async (t) => {
  const now = new Date("2026-12-19T04:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const clear = fixture("clear", 20000);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => flatTerrain(input) ?? clear(input));

  const saved = encodeURIComponent(JSON.stringify([{ name: "机位", lat: 39.92, lon: 116.4, sqm: 21.7 }]));
  const req = new Request(`http://local/?lat=39.92&lon=116.4&targetMode=deepsky&customSpots=${saved}`);
  const spot = (await (await probe(req)).json()).spot as CandidateSpot;

  // The selected 90-minute window can be much shorter than the clear run it belongs to.
  const locked = (await (await probe(new Request(req.url + "&targetCode=M42"))).json()).spot as CandidateSpot;
  const tomorrow = (await (await probe(new Request(req.url + "&day=1"))).json()).spot as CandidateSpot;
  for (const result of [spot, tomorrow, locked]) {
    assert.equal(result.targets[0].code, result.target);
    assert.equal(result.targets[0].rankingScore, result.windows[0].rankingQuality);
  }
  assert.ok(locked.windows[0].continuousMinutes > 90);
  assert.equal(locked.targets[0].windowMinutes, 90);
  assert.match(locked.targets[0].bestWindow, /\(1\.5h\)$/);

  assert.ok(spot.targets.length >= 6);
  const categories = new Set(spot.targets.map((item) => item.category));
  assert.ok(categories.has("nebula") && categories.has("galaxy") && categories.has("cluster"));

  for (const mode of ["nebula", "cluster"]) {
    const url = req.url.replace("targetMode=deepsky", "targetMode=" + mode);
    const filtered = (await (await probe(new Request(url))).json()).spot as CandidateSpot;
    const expected = spot.targets.filter((t) => (t.category === "cluster") === (mode === "cluster"));
    assert.deepEqual(filtered.targets.map((t) => [t.code, t.score]), expected.map((t) => [t.code, t.score]));
    assert.equal(filtered.target, expected[0].code);
    assert.equal(filtered.desiredMinutes, 90);
    assert.ok(filtered.timeline.every((h) => (profileFor("deepsky", h.track) === "cluster") === (mode === "cluster")));
    const override = (await (await probe(new Request(url + "&targetCode=M42"))).json()).spot as CandidateSpot;
    assert.deepEqual(override.scores, locked.scores);
    assert.equal(override.target, "M42");
  }

  const seenPerCategory = new Map<string, number>();
  for (let i = 0; i < spot.targets.length; i++) {
    const cur = spot.targets[i];
    assert.equal(cur.rank, i + 1);
    const expectedCatRank = (seenPerCategory.get(cur.category!) ?? 0) + 1;
    seenPerCategory.set(cur.category!, expectedCatRank);
    assert.equal(cur.categoryRank, expectedCatRank);
    assert.ok(typeof cur.rankingScore === "number");
    assert.ok(typeof cur.windowMinutes === "number");
    assert.ok(typeof cur.visibleMinutes === "number");
    if (i > 0) {
      const prev = spot.targets[i - 1];
      const tierDiff = priority[prev.tier!] - priority[cur.tier!];
      assert.ok(
        tierDiff > 0 || (tierDiff === 0 && (prev.rankingScore ?? 0) >= (cur.rankingScore ?? 0)),
        `expected ${prev.code} (${prev.tier}, ${prev.rankingScore}) >= ${cur.code} (${cur.tier}, ${cur.rankingScore})`,
      );
    }
  }
});
