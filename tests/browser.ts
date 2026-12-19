// Run against an already built copy. All external requests are intercepted.
import { PNG } from "pngjs";
import type { ScanResponse } from "../src/lib/types";
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { fixture } from "./fixture";
import { GET as scanGet, POST as scanPost } from "../src/app/api/scan/route";
import { GET as probeGet, POST as probePost } from "../src/app/api/probe/route";

async function main() {
  const port = process.env.TEST_PORT ?? "31842";
  const root = "http://127.0.0.1:" + port;
  const server = spawn(
    process.execPath,
    [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", port],
    { cwd: process.env.TEST_BUILD_DIR || process.cwd() },
  );
  const browser = await chromium.launch({ channel: "chrome", headless: true }).catch((e) => {
    server.kill();
    throw e;
  });
  const original = global.fetch;
  const realDate = Date;
  try {
    await new Promise<void>((resolve, reject) => {
      server.on("exit", () => reject(new Error("Server exited")));
      server.stdout.on("data", (d) => {
        if (d.toString().includes("Ready")) resolve();
      });
      server.stderr.pipe(process.stderr);
    });
    global.fetch = fixture("clear");
    const fixed = Date.parse("2026-12-19T04:00Z");
    const { mock } = await import("node:test");
    mock.timers.enable({ apis: ["Date"], now: fixed });
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, permissions: [] });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "geolocation", { value: undefined });
        localStorage.setItem(
          "terra_astro_saved_spots_v1",
          JSON.stringify([{ lat: 39.9042, lon: 116.4074, name: "北京", sqm: 21.7 }]),
        );
      });
      let requests = 0;
      await page.route("**/*", async (route) => {
        const url = route.request().url();
        if (
          url.startsWith("https://gibs.earthdata.nasa.gov/") &&
          url.includes("MODIS_Combined_Value_Added_AOD")
        ) {
          assert.ok(url.includes("/default/2026-12-18/"));
          return route.fulfill({
            contentType: "image/png",
            headers: { "Access-Control-Allow-Origin": "*" },
            body: PNG.sync.write(new PNG({ width: 256, height: 256 })),
          });
        }
        if (url.startsWith(root + "/api/aod")) return route.fulfill({ json: { date: "2026-12-18" } });
        if (!url.startsWith(root)) return route.abort();
        if (url.includes("/api/locate"))
          return route.fulfill({ json: { lat: 39.9042, lon: 116.4074, name: "北京" } });
        if (url.includes("/api/scan") || url.includes("/api/probe")) {
          requests++;
          const method = route.request().method();
          const postData = route.request().postData();
          const isScan = url.includes("/api/scan");
          const handler = isScan
            ? method === "POST"
              ? scanPost
              : scanGet
            : method === "POST"
              ? probePost
              : probeGet;
          const req = new Request(url, {
            method,
            headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
            body: method === "POST" && postData ? postData : undefined,
          });
          const r = await handler(req);
          if (decodeURI(url).includes("上海") || (postData && postData.includes("上海"))) await wait(600);
          const json = await r.json();
          if (isScan && (json as ScanResponse).targetCode === "M42") {
            for (const spot of (json as ScanResponse).spots) spot.horizonDeg = Array(72).fill(1);
          }
          if (isScan && requests === 1) {
            for (const spot of (json as ScanResponse).spots) {
              for (const point of spot.gfs.hourly) if (!point.time.includes("T14:00")) point.cloudMid = null;
            }
          }
          return route.fulfill({ json });
        }
        return route.continue();
      });
      await page.goto(root);
      const idle = () => page.locator("main[aria-busy=false] .night-plan").waitFor({ timeout: 10000 });
      await idle();
      assert.match(await page.locator(".night-plan").innerText(), /用户实测/);
      await page.getByText("逐时最佳目标与月亮高度", { exact: true }).waitFor({ timeout: 5000 });
      await page.getByText("地形未核验", { exact: true }).first().waitFor({ timeout: 5000 });
      const timeline = page.getByRole("region", { name: "拍摄方位时间轴" });
      const slider = timeline.getByRole("slider");
      const initial = await slider.inputValue();
      await timeline.getByRole("button", { name: "聚焦机位" }).click();
      await timeline.getByRole("button", { name: "返回全图" }).click();
      const choices = timeline.getByRole("group", { name: "逐时目标切换" });
      await choices.getByRole("button", { name: /M45/ }).click();
      assert.match((await slider.getAttribute("aria-valuetext")) ?? "", /M45/);
      await timeline.getByRole("button", { name: /回到推荐|最高点/ }).click();
      const before = await timeline.innerText();
      await slider.press("Home");
      if (initial === "0") await slider.press("End");
      assert.notEqual(await timeline.innerText(), before);
      await timeline.getByRole("button", { name: /回到推荐|最高点/ }).click();
      assert.equal(await slider.inputValue(), initial);
      const toggle = page.getByRole("button", { name: /视野.方位/ });
      await toggle.click();
      assert.equal(await timeline.count(), 0);
      await toggle.click();
      const aod = page.getByRole("button", { name: /气溶胶 AOD/ });
      await aod.click();
      const legend = page.getByLabel("气溶胶观测图例");
      await legend.getByText(/机位无观测数据/).waitFor({ timeout: 5000 });
      assert.match(await legend.innerText(), /2026-12-18/);
      await aod.click();
      const sources = page.getByRole("group", { name: "分层云量数据源" });
      await sources.getByRole("button", { name: "GFS" }).click();
      const layers = page.locator(".eu-bc").filter({ has: sources });
      assert.match(await layers.innerText(), /1\/15 小时 · 覆盖 7%/);
      assert.doesNotMatch(await layers.innerText(), /均为 0%/);
      await sources.getByRole("button", { name: "自动" }).click();
      assert.match(await layers.innerText(), /覆盖 100%/);
      if (process.env.TEST_SCREEN_DIR) {
        await page
          .locator(".leaflet-container")
          .locator("xpath=../..")
          .screenshot({ path: process.env.TEST_SCREEN_DIR + "/map-" + width + ".png" });
      }
      await page.getByLabel("选择指定拍摄天体").selectOption("M42");
      await idle();
      await page
        .getByText(/\[M42\].*时段中点高度/)
        .first()
        .waitFor({ timeout: 5000 });
      assert.match(await timeline.innerText(), /猎户座大星云 · 推荐可拍/);
      await page.locator(".map-usable-sector").waitFor({ state: "attached", timeout: 3000 });
      await slider.press("Home");
      await page.locator(".map-usable-sector").waitFor({ state: "detached", timeout: 3000 });
      await timeline.getByRole("button", { name: "回到推荐" }).click();
      await page.locator(".map-usable-sector").waitFor({ state: "attached", timeout: 3000 });
      if (process.env.TEST_SCREEN_DIR) {
        await page
          .locator(".leaflet-container")
          .locator("xpath=../..")
          .screenshot({ path: process.env.TEST_SCREEN_DIR + "/sector-" + width + ".png" });
      }
      await page.getByLabel("选择指定拍摄天体").selectOption("Sgr A*");
      await idle();
      assert.match(await timeline.innerText(), /目标在地平线以下/);
      await page.locator(".map-bearing").filter({ hasText: "Sgr A*" }).waitFor({ state: "detached" });
      await page.getByLabel("选择指定拍摄天体").selectOption("");
      await idle();
      await page.locator(".leaflet-container").waitFor();
      await page.getByRole("button", { name: "上海", exact: true }).click();
      await page.getByRole("button", { name: "北京", exact: true }).click();
      await idle();
      await wait(700);
      assert.ok(await page.getByLabel("搜索观测地").evaluate((el) => el.clientWidth > 180));
      assert.match(await page.locator(".night-plan").innerText(), /用户实测/);
      await page.getByLabel("实测无月晴夜 SQM").fill("21.9");
      await page.getByRole("button", { name: "保存至收藏" }).click();
      await page
        .getByText(/用户实测 SQM 21\.9/)
        .first()
        .waitFor({ timeout: 5000 });
      await idle();
      await page.locator(".grid-cols-5 button").last().click();
      await idle();
      await page.locator(".leaflet-container").click({ position: { x: 80, y: 90 } });
      await page.locator(".night-plan strong").filter({ hasText: "自选点" }).waitFor({ timeout: 6000 });
      const lockedName = await page.locator(".night-plan strong").first().innerText();
      await page.locator(".grid-cols-5 button").first().click();
      await idle();
      assert.equal(await page.locator(".night-plan strong").first().innerText(), lockedName);
      await page.getByLabel("选择指定拍摄天体").selectOption("M42");
      await idle();
      assert.equal(await page.locator(".night-plan strong").first().innerText(), lockedName);
      await page.getByRole("button", { name: "极致暗夜", exact: true }).click();
      await idle();
      assert.equal(await page.locator(".night-plan strong").first().innerText(), lockedName);
      await page.getByRole("button", { name: "广角银河", exact: true }).click();
      await idle();
      assert.match(await page.locator(".night-plan").innerText(), /银心/);
      assert.equal(await page.locator(".night-plan strong").first().innerText(), lockedName);
      await page.getByRole("button", { name: "解除锁定，跟随推荐" }).click();
      assert.notEqual(await page.locator(".night-plan strong").first().innerText(), lockedName);
      await page.locator(".night-plan summary").click();
      await page.getByRole("table", { name: "预报来源和时效" }).waitFor({ timeout: 3000 });
      assert.match(await page.locator(".night-plan").innerText(), /预报可信度/);
      const overflow = await page.evaluate(() =>
        Array.from(document.querySelectorAll("main,header,main > section,header > div,main .grid > div"))
          .filter((e) => e.getBoundingClientRect().right > innerWidth + 2)
          .map((e) => e.className),
      );
      console.log({ width, requests, errors, overflow });
      assert.deepEqual(errors, []);
      assert.deepEqual(overflow, []);
      if (process.env.TEST_SCREEN_DIR)
        await page.screenshot({ path: process.env.TEST_SCREEN_DIR + "/" + width + ".png", fullPage: true });
      await page.close();
    }
    mock.timers.reset();
  } finally {
    global.Date = realDate;
    global.fetch = original;
    await browser.close();
    server.kill();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
