import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAMERA_PRESETS,
  DEFAULT_CAMERA_ID,
  DEFAULT_TELESCOPE_ID,
  TELESCOPE_PRESETS,
  findTelescopePreset,
} from "../src/data/equipment";
import {
  DEFAULT_EQUIPMENT_CONFIG,
  computeOpticalMetrics,
  evaluateTargetFraming,
  formatAngleDeg,
  formatTargetSize,
} from "../src/lib/optics";
import { TARGET_CATALOG, findCatalogTarget } from "../src/lib/targets";
import { chinaVoTileUrl, chooseHipsOrder, radecToHealpix } from "../src/lib/hips";

test("equipment catalog includes Askar 71F as default and covers all requested brands and formats", () => {
  const askar71f = findTelescopePreset(DEFAULT_TELESCOPE_ID);
  assert.ok(askar71f);
  assert.equal(askar71f.name, "Askar 71F");
  assert.equal(askar71f.apertureMm, 71);
  assert.equal(askar71f.focalLengthMm, 490);
  assert.equal(askar71f.imageCircleMm, 44);

  const brands = new Set(TELESCOPE_PRESETS.map((t) => t.brand));
  for (const required of ["sharpstar", "skyrover", "skywatcher", "takahashi", "lens"]) {
    assert.ok(brands.has(required as never), `missing telescope brand: ${required}`);
  }

  const camGroups = new Set(CAMERA_PRESETS.map((c) => c.group));
  for (const required of ["zwo", "qhy", "touptek_po", "standard"]) {
    assert.ok(camGroups.has(required as never), `missing camera group: ${required}`);
  }
  assert.ok(CAMERA_PRESETS.some((c) => c.id === DEFAULT_CAMERA_ID));
  assert.ok(CAMERA_PRESETS.some((c) => c.id === "std-full-frame"));
  assert.ok(CAMERA_PRESETS.some((c) => c.id === "std-apsc"));
  assert.ok(CAMERA_PRESETS.some((c) => c.id === "std-m43"));
});

test("computeOpticalMetrics accurately calculates FOV, pixel scale, reducer effect, and image circle", () => {
  const m = computeOpticalMetrics(DEFAULT_EQUIPMENT_CONFIG, 3.5);
  assert.equal(m.effectiveFocalLengthMm, 490);
  assert.ok(Math.abs(m.effectiveFRatio - 490 / 71) < 0.01);
  // Askar 71F (490mm) + ASI2600 (23.5 x 15.7mm, 3.76um)
  assert.ok(Math.abs(m.fovWidthDeg - 2.747) < 0.02, `unexpected fovWidthDeg ${m.fovWidthDeg}`);
  assert.ok(Math.abs(m.fovHeightDeg - 1.836) < 0.02, `unexpected fovHeightDeg ${m.fovHeightDeg}`);
  assert.ok(Math.abs(m.pixelScaleArcsec - 1.583) < 0.02, `unexpected pixelScale ${m.pixelScaleArcsec}`);
  assert.equal(m.imageCircleStatus, "covered");
  assert.equal(m.samplingStatus, "optimal");

  // With 0.75x reducer -> 367.5mm f/5.18, wider FOV
  const reduced = computeOpticalMetrics({ ...DEFAULT_EQUIPMENT_CONFIG, reducerFactor: 0.75 }, 3.5);
  assert.ok(Math.abs(reduced.effectiveFocalLengthMm - 367.5) < 0.1);
  assert.ok(reduced.fovWidthDeg > m.fovWidthDeg * 1.3);

  // Full-frame camera on a 32mm image-circle scope (RASA 8) flags vignetting
  const vignette = computeOpticalMetrics({
    ...DEFAULT_EQUIPMENT_CONFIG,
    telescopeId: "celestron-rasa8",
    cameraId: "std-full-frame",
  });
  assert.equal(vignette.imageCircleStatus, "vignette");
});

test("evaluateTargetFraming classifies ideal, mosaic, wide, small, and widefield targets", () => {
  const askar2600 = computeOpticalMetrics(DEFAULT_EQUIPMENT_CONFIG, 3.5);

  // M42 (90x60') inside 165'x110' -> ~55% ideal
  const m42 = evaluateTargetFraming(askar2600, { code: "M42", category: "nebula", sizeArcmin: [90, 60] });
  assert.equal(m42.grade, "ideal");
  assert.ok(m42.fitScore >= 85);

  // M31 (178x63') exceeds 165'x110' -> mosaic
  const m31 = evaluateTargetFraming(askar2600, { code: "M31", category: "galaxy", sizeArcmin: [178, 63] });
  assert.equal(m31.grade, "mosaic");
  assert.ok(m31.mosaicGrid && m31.mosaicGrid[0] >= 2);

  // M57 (1.4x1.0') inside 165'x110' -> small
  const m57 = evaluateTargetFraming(askar2600, { code: "M57", category: "remnant", sizeArcmin: [1.4, 1.0] });
  assert.equal(m57.grade, "small");

  // 24mm lens + Full-frame for Milky Way -> ideal
  const wideLens = computeOpticalMetrics({
    ...DEFAULT_EQUIPMENT_CONFIG,
    telescopeId: "lens-24",
    cameraId: "std-full-frame",
  });
  const mw = evaluateTargetFraming(wideLens, { code: "Sgr A*", category: "milkyway" });
  assert.equal(mw.grade, "ideal");

  assert.equal(formatAngleDeg(2.75), "2.75°");
  assert.equal(formatAngleDeg(0.5), "30.0'");
  assert.equal(formatTargetSize([90, 60]), "90'×60'");
  assert.equal(formatTargetSize([178, 63]), "3.0°×63'");
});

test("OpenNGC catalog is enriched with angular sizes from KStars across >11,000 objects", () => {
  const withSize = TARGET_CATALOG.filter((t) => t.sizeArcmin && t.sizeArcmin[0] > 0);
  assert.ok(withSize.length > 11_000, `expected >11000 objects with angular size, got ${withSize.length}`);

  const ngc253 = findCatalogTarget("NGC 253");
  assert.ok(ngc253?.sizeArcmin && ngc253.sizeArcmin[0] > 20);

  const ngc4565 = findCatalogTarget("NGC 4565");
  assert.ok(ngc4565?.sizeArcmin && ngc4565.sizeArcmin[0] > 10, "NGC 4565 should have KStars angular size");
});

test("China-VO HiPS helper maps coordinates to valid HEALPix NESTED tiles", () => {
  const order = chooseHipsOrder(4.5, 480);
  assert.equal(order, 4);
  const sample = radecToHealpix((83.82 * Math.PI) / 180, (-5.391 * Math.PI) / 180, order);
  assert.ok(sample.npix >= 0 && sample.npix < 12 * (1 << (2 * order)));
  assert.ok(sample.u >= 0 && sample.u < 1);
  assert.ok(sample.v >= 0 && sample.v < 1);
  const url = chinaVoTileUrl("CDS/P/DSS2/color", order, sample.npix);
  assert.match(url, /^https:\/\/hips\.china-vo\.org\/m\/CDS_P_DSS2_color\/Norder4\/Dir\d+\/Npix\d+\.jpg$/);
});
