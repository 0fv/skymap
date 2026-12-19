// Run against an already built copy. All external requests are intercepted.
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { fixture } from "./fixture";
import { GET as scan } from "../src/app/api/scan/route";
import { GET as probe } from "../src/app/api/probe/route";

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
        if (!url.startsWith(root)) return route.abort();
        if (url.includes("/api/locate"))
          return route.fulfill({ json: { lat: 39.9042, lon: 116.4074, name: "北京" } });
        if (url.includes("/api/scan") || url.includes("/api/probe")) {
          requests++;
          const r = await (url.includes("/api/scan") ? scan : probe)(new Request(url));
          if (decodeURI(url).includes("上海")) await wait(600);
          return route.fulfill({ json: await r.json() });
        }
        return route.continue();
      });
      await page.goto(root);
      const idle = () => page.locator("main[aria-busy=false] .night-plan").waitFor({ timeout: 10000 });
      await idle();
      assert.match(await page.locator(".night-plan").innerText(), /用户实测/);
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
      await page.getByRole("button", { name: "广角银河", exact: true }).click();
      await idle();
      assert.match(await page.locator(".night-plan").innerText(), /银心/);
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
