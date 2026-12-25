import assert from "node:assert/strict";
import test from "node:test";
import { enhanceIrImageData, IR_CLEAR_THRESHOLD, mapIrPixel } from "../src/lib/irCloudStyle";

test("mapIrPixel makes warm clear sky / ground completely transparent", () => {
  assert.deepEqual(mapIrPixel(0, 0, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(mapIrPixel(120, 120, 120, 255), [0, 0, 0, 0]);
  assert.deepEqual(mapIrPixel(IR_CLEAR_THRESHOLD, IR_CLEAR_THRESHOLD, IR_CLEAR_THRESHOLD, 255), [0, 0, 0, 0]);
});

test("mapIrPixel ramps low, mid, and high clouds with increasing opacity", () => {
  const [, , , aLow] = mapIrPixel(170, 170, 170, 255);
  const [, , , aMid] = mapIrPixel(200, 200, 200, 255);
  const [rHigh, gHigh, bHigh, aHigh] = mapIrPixel(240, 240, 240, 255);

  assert.ok(aLow > 0 && aLow < aMid, `expected 0 < ${aLow} < ${aMid}`);
  assert.ok(aMid < aHigh && aHigh <= 255, `expected ${aMid} < ${aHigh} <= 255`);
  // High cold clouds tint toward icy cyan-white
  assert.ok(bHigh >= gHigh && gHigh >= rHigh);
});

test("mapIrPixel highlights NASA GIBS colored cold cloud tops in Infra+ palette", () => {
  const [rc, gc, bc, ac] = mapIrPixel(0, 255, 255, 255);
  assert.ok(ac >= 220 && bc >= 240 && rc < 120 && gc >= 180);

  const [rv, , bv, av] = mapIrPixel(255, 60, 40, 255);
  assert.ok(av >= 230 && rv >= 180 && bv >= 240);
});

test("enhanceIrImageData transforms RGBA pixel buffers in place", () => {
  const buf = new Uint8ClampedArray([
    140, 140, 140, 255, // clear ground -> transparent
    210, 210, 210, 255, // thick cloud -> opaque white
  ]);
  enhanceIrImageData(buf);
  assert.equal(buf[3], 0);
  assert.ok(buf[7] > 180);
});
