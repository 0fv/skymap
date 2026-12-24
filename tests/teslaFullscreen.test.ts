import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTeslaFullscreenUrl,
  isLoopbackUrl,
  isTeslaBrowser,
  isTeslaFullscreenParam,
  isTeslaPreviewParam,
  withTeslaFullscreenFlag,
} from "../src/lib/teslaFullscreen";

test("detects Tesla Chromium and legacy QtCarBrowser user agents", () => {
  assert.equal(
    isTeslaBrowser(
      "Mozilla/5.0 (X11; GNU/Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/120.0.0.0 Chrome/120.0.0.0 Safari/537.36 Tesla/2025.14.3-abc123",
    ),
    true,
  );
  assert.equal(
    isTeslaBrowser(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/534.34 (KHTML, like Gecko) QtCarBrowser Safari/534.34",
    ),
    true,
  );
  assert.equal(
    isTeslaBrowser(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    ),
    false,
  );
});

test("appends tesla_fs=1 while preserving query parameters and hash", () => {
  assert.equal(
    withTeslaFullscreenFlag("https://astro.example.com/?city=beijing#map"),
    "https://astro.example.com/?city=beijing&tesla_fs=1#map",
  );
  assert.equal(
    withTeslaFullscreenFlag("https://astro.example.com/?tesla_fs=1"),
    "https://astro.example.com/?tesla_fs=1",
  );
});

test("builds YouTube and QQ Tesla Theater redirect URLs", () => {
  const yt = buildTeslaFullscreenUrl("https://astro.example.com/view?day=1", "youtube");
  assert.equal(
    yt,
    "https://www.youtube.com/redirect?q=https%3A%2F%2Fastro.example.com%2Fview%3Fday%3D1%26tesla_fs%3D1",
  );

  const qq = buildTeslaFullscreenUrl("https://astro.example.com/", "qq");
  assert.ok(qq.startsWith("https://v.qq.com/search_redirect.html?url="));
  const parsed = new URL(qq);
  assert.equal(
    parsed.searchParams.get("url"),
    "https://www.1905.com/api/redirect.html?redirect_url=https://astro.example.com/?tesla_fs=1-www.1905.com",
  );
});

test("parses tesla_fs and tesla preview query flags", () => {
  assert.equal(isTeslaFullscreenParam("?tesla_fs=1"), true);
  assert.equal(isTeslaFullscreenParam("?tesla_fs=1-www.1905.com"), true);
  assert.equal(isTeslaFullscreenParam("?tesla_fs=0"), false);
  assert.equal(isTeslaPreviewParam("?tesla=1"), true);
  assert.equal(isTeslaPreviewParam(""), false);
});

test("identifies loopback URLs", () => {
  assert.equal(isLoopbackUrl("http://localhost:3000/"), true);
  assert.equal(isLoopbackUrl("http://127.0.0.1:3000/"), true);
  assert.equal(isLoopbackUrl("https://astro.example.com/"), false);
});
