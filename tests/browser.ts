// Run against an already built copy. All external requests are intercepted.
import { PNG } from "pngjs";
import type { ScanResponse, SpotForecast } from "../src/lib/types";
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { fixture, flatTerrain } from "./fixture";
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
    const clear = fixture("clear", 20000);
    global.fetch = async (input) => {
      const terrain = flatTerrain(input);
      if (terrain) return terrain;
      const res = await clear(input);
      if (!res.ok) return res;
      const forecasts = await res.json();
      // Give one candidate an overcast night while the regional winner stays clear.
      if (Array.isArray(forecasts) && forecasts.length > 2) {
        forecasts[1].hourly.cloud_cover.fill(100);
        forecasts[1].hourly.cloud_cover_low.fill(100);
      }
      return Response.json(forecasts);
    };
    const fixed = Date.parse("2026-12-19T04:00Z");
    const { mock } = await import("node:test");
    mock.timers.enable({ apis: ["Date"], now: fixed });
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, permissions: [] });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "geolocation", { value: undefined });
        Object.defineProperty(navigator, "clipboard", {
          value: {
            async writeText(text: string) {
              sessionStorage.setItem("briefing", text);
            },
          },
        });
        localStorage.setItem(
          "terra_astro_saved_spots_v1",
          JSON.stringify([{ lat: 39.9042, lon: 116.4074, name: "北京", sqm: 21.7 }]),
        );
      });
      let requests = 0;
      let geocodes = 0;
      let lastScan: ScanResponse;
      let lastProbe: SpotForecast;
      await page.route("**/*", async (route) => {
        const url = route.request().url();
        if (url.startsWith("https://djlorenz.github.io/astronomy/image_tiles/")) {
          assert.match(url, /tiles2025\/tile_[0-6]_\d+_\d+\.png$/);
          return route.fulfill({
            contentType: "image/png",
            body: PNG.sync.write(new PNG({ width: 1024, height: 1024 })),
          });
        }
        if (url.startsWith("https://eccharts.ecmwf.int/wms/") && url.includes("layers=composition_aod550")) {
          assert.ok(url.includes("styles=sh_BuYlRd_aod_lowthreshold"));
          assert.match(url, /time=2026-12-\d\dT\d\d%3A00%3A00Z/);
          return route.fulfill({
            contentType: "image/png",
            body: PNG.sync.write(new PNG({ width: 512, height: 512 })),
          });
        }
        if (url.startsWith(root + "/api/aod"))
          return route.fulfill({
            json: {
              window: {
                defaultTime: "2026-12-19T03:00:00Z",
                start: "2026-12-14T03:00:00Z",
                end: "2026-12-24T00:00:00Z",
                stepMs: 3 * 3600000,
              },
            },
          });
        if (!url.startsWith(root)) return route.abort();
        if (url.includes("/api/geocode")) {
          geocodes++;
          return route.fulfill({ json: { results: [{ id: "city", name: "成都", displayName: "成都", lat: 30.57, lon: 104.07 }] } });
        }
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
          if (isScan) lastScan = json;
          else lastProbe = json.spot;
          if (isScan && (json as ScanResponse).targetCode === "M42") {
            for (const spot of (json as ScanResponse).spots) {
              spot.horizonDeg = Array.from({ length: 72 }, (_, i) => (i === 54 ? 2.3 : 1)); // Low western ridge, close to the Moon and site marker.
            }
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
      const calendar = page.getByRole("region", { name: "五晚观星排期" });
      const days = calendar.getByRole("button");
      const hero = page.getByRole("region", { name: "机位与 MAGI 评估" });
      const checkHero = async (locked?: SpotForecast) => {
        const site = locked ?? lastScan.spots.find((s) => s.id === lastScan.bestSpotId) ?? lastScan.spots[0];
        const label = locked ? "已锁定机位" : lastScan.bestSpotId ? "★ 推荐观星机位" : "暂无出行推荐 · 参考点";
        assert.equal(await hero.locator("h2").innerText(), site.name);
        assert.equal(await hero.locator(".eva-chip-solid").innerText(), label + " // " + site.id);
        const score = site.scores.total == null ? "暂无评分" : `拍摄质量 ${site.grade} · ${site.scores.total}/100`;
        assert.equal(await hero.locator(".eva-chip").nth(1).innerText(), score);
        assert.equal(await hero.getByText(score, { exact: true }).count(), 1);
        assert.ok((await hero.innerText()).includes(site.summary));
        if (site.potential)
          assert.ok((await hero.innerText()).includes(`机位潜力达成率 ${site.potential.attainmentPct}%`));
        const travel = await page.locator('.night-plan [aria-label="出行建议"]').innerText();
        const shooting = await page.locator('.night-plan [aria-label="拍摄建议"]').innerText();
        if (site.recommendedStart) assert.ok(shooting.includes(site.observationTag));
        assert.equal(travel.includes("预计出发"), Boolean(site.leaveAt && site.estDriveMin));
        if (site.trip.status === "belowThreshold") assert.match(travel, /不建议专程前往/);
        assert.equal(await hero.locator(".eva-meta dd").first().innerText(), `${site.lat.toFixed(4)}°, ${site.lon.toFixed(4)}°`);
        const votes = { APPROVED: "晴朗", CAUTION: "保留 · 谨慎", ABORT: "云雨风险" };
        const caption = await hero.locator(".eva-caption").innerText();
        assert.ok(caption.includes("MAGI 整晚天气 // " + site.id));
        assert.ok(caption.includes("综合 " + votes[site.magiConsensus]));
        assert.equal(await hero.locator(".eva-hazard-bar-alert").count(), Number(site.magiConsensus === "ABORT"));
        const chambers = hero.locator(".eva-magi-chamber");
        for (const [i, model] of [site.ecmwf, site.aifs, site.icon, site.gfs].entries()) {
          assert.equal(await chambers.nth(i).getAttribute("data-vote"), model.referenceOnly ? null : model.magiVote);
          const clouds = model.nightAvgCloud ? Math.round(model.nightAvgCloud.total) + "%" : "—";
          assert.ok((await chambers.nth(i).innerText()).includes(clouds));
        }
        const amap = new URL((await hero.getByRole("link", { name: "高德导航" }).getAttribute("href"))!);
        const google = new URL((await hero.getByRole("link", { name: "Google Maps" }).getAttribute("href"))!);
        assert.equal(amap.searchParams.get("position"), `${site.lon},${site.lat}`);
        assert.equal(amap.searchParams.get("coordinate"), "wgs84");
        assert.equal(google.searchParams.get("query"), `${site.lat},${site.lon}`);
      };
      const checkSelection = async (site?: SpotForecast) => {
        await checkHero(site);
        const heading = await calendar.locator(".eva-card-head").innerText();
        assert.ok(heading.includes(site ? "已锁定机位" : "区域推荐"));
        if (site) assert.ok(heading.includes(site.name));
        const expected = site ? site.fiveNights : lastScan.fiveNights;
        assert.equal(await days.count(), 5);
        for (const n of expected) {
          const day = days.nth(n.dayOffset);
          assert.equal(await day.getAttribute("aria-pressed"), String(n.dayOffset === lastScan.dayOffset));
          const text = (await day.innerText()).replace(/\s+/g, "");
          assert.ok(text.includes(n.dateLabel + (n.bestScore ?? "—") + "☁"));
          assert.ok(text.includes("☽" + n.moonIllumPct + "%可信度" + (n.confidence ?? "—")));
          assert.ok(text.includes(n.target.replace(/\s+/g, "")));
          if (!site && n.bestName) assert.ok(text.includes(n.bestName.replace(/\s+/g, "")));
        }
      };
      await checkSelection();
      const clock = page.locator(".night-plan tr").filter({ hasText: "当地时间（中点）" });
      assert.match(await clock.innerText(), /19:30/);
      const copyBriefing = async () => {
        assert.ok(await page.evaluate(() => Object.hasOwn(navigator, "clipboard")));
        await page.getByRole("button", { name: "复制选中点简报" }).click();
        await page.getByRole("button", { name: "已复制战报" }).waitFor({ timeout: 2000 });
        return page.evaluate(() => sessionStorage.getItem("briefing") ?? "");
      };
      const briefing = await copyBriefing();
      assert.match(briefing, /月出 12\/19 12:53 · 月落 12\/20 02:55/);
      assert.match(briefing, /建议观测 12\/20 02:35/);
      assert.match(briefing, /机位潜力达成率 \d+% · 理论上限 100 分/);
      assert.match(briefing, /拍摄建议 .*\n出行建议 · 原地拍摄/);
      assert.doesNotMatch(briefing, /预计出发/);
      const ephemeris = page.getByRole("region", { name: "月相与晨昏" });
      const beijingMoon = /北京 \(原点\)[\s\S]*月出\s+12\/19 12:53\s+月落\s+12\/20 02:55/;
      assert.match(await ephemeris.innerText(), beijingMoon);
      assert.match(await ephemeris.innerText(), /月龄.*10\.6 天/);
      assert.match(await page.locator("header").textContent() ?? "", /机位时间.*GMT\+8/);
      if (process.env.TEST_SCREEN_DIR)
        await ephemeris.screenshot({ path: process.env.TEST_SCREEN_DIR + "/moon-" + width + ".png" });
      assert.match(await page.locator(".night-plan").innerText(), /用户实测/);
      await page.getByText("逐时最佳目标与月亮高度", { exact: true }).waitFor({ timeout: 5000 });
      await page.getByText("72 方位 · 0.2–50 km", { exact: true }).first().waitFor({ timeout: 5000 });
      const timeline = page.getByRole("region", { name: "拍摄方位时间轴" });
      const slider = timeline.getByRole("slider");
      const initial = await slider.inputValue();
      await timeline.getByRole("button", { name: "聚焦机位" }).click();
      await timeline.getByRole("button", { name: "返回全图" }).click();
      const choices = timeline.getByRole("group", { name: "逐时目标切换" });
      const firstTarget = choices.getByRole("button").first();
      const expected = (await firstTarget.innerText()).split(" ").slice(1).join(" ");
      await firstTarget.click();
      assert.ok(expected && (await slider.getAttribute("aria-valuetext"))?.includes(expected));
      await timeline.getByRole("button", { name: /回到推荐|最高点|回到评分/ }).click();
      const before = await timeline.innerText();
      await slider.press("Home");
      if (initial === "0") await slider.press("End");
      assert.notEqual(await timeline.innerText(), before);
      await timeline.getByRole("button", { name: /回到推荐|最高点|回到评分/ }).click();
      assert.equal(await slider.inputValue(), initial);
      const toggle = page.getByRole("button", { name: /视野.方位/ });
      await toggle.click();
      assert.equal(await timeline.count(), 0);
      await toggle.click();
      assert.equal(lastScan!.satellite.viirsDate, "2025-01-01");
      const atlasButton = page.getByRole("button", { name: /天顶光害 2025/ });
      const atlasTile = page.locator(".eva-atlas-layer img.leaflet-tile-loaded").first();
      await atlasTile.waitFor();
      assert.equal(await atlasTile.evaluate((img) => img.clientWidth), 1024);
      await atlasButton.click();
      assert.equal(await page.getByLabel("天顶光害图例").count(), 0);
      assert.equal(await atlasTile.count(), 0);
      await atlasButton.click();
      await atlasTile.waitFor();
      assert.match(await page.getByLabel("天顶光害图例").innerText(), /David Lorenz 2025/);
      const aod = page.getByRole("button", { name: /气溶胶 AOD/ });
      await aod.click();
      const legend = page.getByLabel("气溶胶观测图例");
      await legend.getByText(/CAMS 模式估算/).waitFor({ timeout: 5000 });
      assert.match(await legend.innerText(), /ECMWF CAMS 550 nm/);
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
      // Select a different ranked site without starting another regional scan.
      const requestsBeforeLock = requests;
      await hero.getByRole("button", { name: "锁定当前机位" }).click();
      await checkSelection(lastScan!.spots[0]);
      const cloudyIndex = lastScan!.spots.findIndex((s) => s.magiConsensus === "ABORT");
      assert.ok(cloudyIndex > 0);
      await page.locator(".spot-ranking tbody tr").nth(cloudyIndex).click();
      await checkSelection(lastScan!.spots[cloudyIndex]);
      assert.equal(await hero.getByRole("button", { name: "收藏机位", exact: true }).count(), 1);
      if (process.env.TEST_SCREEN_DIR)
        await hero.screenshot({ path: process.env.TEST_SCREEN_DIR + "/locked-" + width + ".png" });
      await page.getByRole("button", { name: "解除锁定，跟随推荐" }).click();
      await checkSelection();
      assert.equal(requests, requestsBeforeLock);
      // A higher sample from the Double Cluster in the north must not set M44's direction.
      await page.locator(".grid-cols-5 button").nth(1).click();
      await idle();
      const bearing = page.getByText("M44 逐时峰值方位", { exact: true }).locator("..");
      assert.match(await bearing.innerText({ timeout: 3000 }), /南 S/);
      await page.locator(".grid-cols-5 button").first().click();
      await idle();
      const modes = page.getByRole("group", { name: "观测目标", exact: true });
      for (const [label, mode] of [["星团", "cluster"], ["星云星系", "nebula"]] as const) {
        const button = modes.getByRole("button", { name: label, exact: true });
        await button.click();
        await idle();
        assert.equal(await button.getAttribute("aria-pressed"), "true");
        assert.equal(lastScan!.targetMode, mode);
        assert.ok(lastScan!.spots.every((s) => s.profile === label));
        assert.ok(await modes.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      }
      await page.getByLabel("选择指定拍摄天体").selectOption("M42");
      await idle();
      const targetPlan = page.getByText(/锁定目标 \[M42\]/).locator("../..");
      assert.match(await targetPlan.innerText(), /12\/19 18:14\s*\/\s*12\/20 05:42/);
      assert.match(await targetPlan.innerText(), /12\/19 23:58/);
      if (process.env.TEST_SCREEN_DIR)
        await targetPlan.screenshot({ path: process.env.TEST_SCREEN_DIR + "/target-" + width + ".png" });
      await page
        .getByText(/\[M42\].*时段中点高度/)
        .first()
        .waitFor({ timeout: 5000 });
      assert.match(await timeline.innerText(), /猎户座大星云 · 推荐可拍/);
      const checkLabels = async () => {
        const marker = page.locator(".map-selected");
        await marker.hover();
        assert.equal(await marker.getAttribute("title"), null);
        const summary = await page.locator(".map-site-summary").innerText();
        assert.ok(summary.includes((await marker.getAttribute("aria-label"))!));
        assert.match(summary, /无月 SQM/);
        assert.match(summary, /云量/);
        await page.locator(".map-ridge").waitFor();
        await page.locator(".map-bearing").filter({ hasText: "M42" }).waitFor();
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const collisions = await page.evaluate(() => {
          const labels = Array.from(document.querySelectorAll(".map-selected, .map-bearing, .map-ridge"));
          const hits: string[] = [];
          for (const [i, a] of labels.entries()) {
            const r = a.getBoundingClientRect();
            for (const b of labels.slice(i + 1)) {
              const q = b.getBoundingClientRect();
              if (r.right > q.left && r.left < q.right && r.top < q.bottom && r.bottom > q.top)
                hits.push(a.className + " / " + b.className);
            }
          }
          return hits;
        });
        assert.deepEqual(collisions, []);
      };
      await checkLabels();
      await timeline.getByRole("button", { name: "聚焦机位" }).click();
      await checkLabels();
      assert.deepEqual(errors, []);
      await timeline.getByRole("button", { name: "返回全图" }).click({ timeout: 3000 });
      await checkLabels();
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
      const plan = page.locator(".night-plan");
      const controls = page.getByRole("form", { name: "拍摄时间设置" });
      assert.match(await plan.innerText(), /弹性时长 · 期望 90 分钟/);
      assert.match(await plan.innerText(), /无月 SQM 21.7 → 含月/);
      assert.ok(
        await controls.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth,
        ),
      );
      await controls.getByRole("button", { name: "120 分钟", exact: true }).click();
      await idle();
      assert.match(await plan.innerText(), /期望 120 分钟/);
      await controls.getByRole("button", { name: "严格满足" }).click();
      await idle();
      assert.match(await plan.innerText(), /严格满足 · 期望 120 分钟/);
      await controls.getByRole("button", { name: "恢复默认时长" }).click();
      await idle();
      assert.match(await plan.innerText(), /严格满足 · 期望 90 分钟/);
      await page.getByLabel(/期望拍摄/).fill("45");
      await page.getByLabel(/抵达后准备/).fill("15");
      await page.getByRole("button", { name: "应用时长" }).click();
      await idle();
      assert.match(await page.locator(".night-plan").innerText(), /期望 45 分钟 · 准备 15 分钟/);
      await page.getByLabel("选择指定拍摄天体").selectOption("Sgr A*");
      await idle();
      assert.match(await timeline.innerText(), /目标在地平线以下/);
      assert.match(await timeline.innerText(), /时片 — 分/);
      await page.locator(".map-bearing").filter({ hasText: "Sgr A*" }).waitFor({ state: "detached" });
      await page.getByLabel("选择指定拍摄天体").selectOption("");
      await idle();
      await page.locator(".leaflet-container").waitFor();
      await page.getByRole("button", { name: "东京", exact: true }).click();
      await idle();
      assert.match(await ephemeris.innerText(), /东京 \(原点\)[\s\S]*月出\s+12\/19 12:24\s+月落\s+12\/20 02:10/);
      assert.match(await page.locator("header").textContent() ?? "", /机位时间.*GMT\+9/);
      await page.getByRole("button", { name: "上海", exact: true }).click();
      assert.doesNotMatch(await page.locator('[aria-label="月相与晨昏"]').innerText(), /12:24/);
      await page.getByRole("button", { name: "北京", exact: true }).click();
      await idle();
      await wait(700);
      assert.match(await ephemeris.innerText(), beijingMoon);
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
      await checkSelection(lastProbe!);
      if (process.env.TEST_SCREEN_DIR)
        await calendar.screenshot({ path: process.env.TEST_SCREEN_DIR + "/calendar-" + width + ".png" });
      const lockedName = await page.locator(".night-plan strong").first().innerText();
      assert.match(await ephemeris.innerText(), /自选点[\s\S]*月出\s+12\/23/);
      assert.match(await copyBriefing(), /观测点 自选点[\s\S]*月出 12\/23/);
      const switches = hero.getByRole("switch");
      assert.equal(await switches.count(), 4);
      const aifsSwitch = hero.getByRole("switch", { name: "AIFS AI 参与决策" });
      assert.equal(await aifsSwitch.isChecked(), true);
      await aifsSwitch.click();
      await idle();
      assert.ok(lastScan!.spots.every((s) => s.aifs.referenceOnly && s.modelCount === 3));
      assert.equal(lastProbe!.aifs.referenceOnly, true);
      assert.match(await hero.innerText(), /仅供参考/);
      if (process.env.TEST_SCREEN_DIR)
        await switches.first().locator("xpath=../..").screenshot({ path: process.env.TEST_SCREEN_DIR + "/models-" + width + ".png" });
      assert.match(await copyBriefing(), /3\/3（AIFS 仅供参考）/);
      await page.locator(".grid-cols-5 button").first().click();
      await idle();
      assert.equal(lastProbe!.decisionModelCount, 3);
      assert.match(await ephemeris.innerText(), /自选点[\s\S]*月出\s+12\/19/);
      await checkSelection(lastProbe!);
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
      await checkSelection(lastProbe!);
      assert.equal(await page.locator(".night-plan strong").first().innerText(), lockedName);
      await page.getByRole("button", { name: "解除锁定，跟随推荐" }).click();
      assert.notEqual(await page.locator(".night-plan strong").first().innerText(), lockedName);
      await checkSelection();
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
      // Saving from the header should persist the selected coordinates, even after a re-scan.
      const otherIndex = lastScan!.spots.findIndex((s) => s.id !== lastScan.bestSpotId && s.id !== lastScan.originSpotId);
      assert.ok(otherIndex >= 0);
      const other = lastScan!.spots[otherIndex];
      await page.locator(".spot-ranking tbody tr").nth(otherIndex).click();
      await hero.getByRole("button", { name: "收藏机位", exact: true }).click();
      await idle();
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("terra_astro_saved_spots_v1")!)[0]);
      assert.deepEqual([saved.lat, saved.lon], [other.lat, other.lon]);
      assert.equal(await hero.getByRole("button", { name: "已收藏机位" }).count(), 1);
      await page.reload();
      await idle();
      assert.equal(await aifsSwitch.isChecked(), false);
      assert.ok(lastScan!.spots.every((s) => s.aifs.referenceOnly));
      await switches.nth(0).click();
      await switches.nth(2).click();
      await idle();
      assert.ok(lastScan!.spots.every((s) => !s.gfs.referenceOnly && s.decisionModelCount === 1 && !s.recommendedStart));
      await switches.nth(3).press("Space");
      await idle();
      assert.match(await hero.innerText(), /决策已暂停/);
      assert.equal(lastScan!.bestSpotId, null);
      assert.ok(lastScan!.spots.every((s) => s.modelCount === 0 && s.scores.total === null));
      await page.reload();
      await idle();
      assert.equal(await hero.getByRole("switch", { checked: false }).count(), 4);
      for (const card of await switches.all()) await card.click();
      await idle();
      assert.ok(lastScan!.spots.every((s) => !s.aifs.referenceOnly && s.modelCount === 4));
      const search = page.getByLabel("搜索观测地");
      const source = page.getByLabel("坐标来源");
      const beforeInvalidInput = requests;
      await search.fill("86,116");
      await search.press("Enter");
      await page.getByText(/纬度范围/).waitFor({ timeout: 2000 });
      assert.equal(requests, beforeInvalidInput);
      await search.fill("37.56, 126.97");
      assert.equal(await source.inputValue(), "WGS84");
      await search.fill("116.40337249，39.91793075");
      assert.equal(await source.inputValue(), "GCJ02");
      if (process.env.TEST_SCREEN_DIR)
        await page.screenshot({ path: process.env.TEST_SCREEN_DIR + "/coordinate-" + width + ".png" });
      await search.press("Enter");
      await hero.getByText(/已锁定机位.*PROBE/).waitFor({ timeout: 6000 });
      assert.ok(Math.abs(lastProbe!.lat - 39.916527) < 0.000002);
      assert.ok(Math.abs(lastProbe!.lon - 116.397128) < 0.000002);
      await checkSelection(lastProbe!);
      assert.match(await copyBriefing(), /coordinate=wgs84/);
      const probe = lastProbe!;
      await days.nth(1).click();
      await idle();
      assert.deepEqual([lastProbe!.lat, lastProbe!.lon], [probe.lat, probe.lon]);
      await search.fill("39.916527,116.397128");
      await source.selectOption("WGS84");
      await page.getByRole("button", { name: "扫描周边", exact: true }).click();
      await idle();
      assert.deepEqual([lastScan!.origin.lat, lastScan!.origin.lon], [39.916527, 116.397128]);
      assert.equal(geocodes, 0);
      await search.fill("成都");
      await page.locator(".city-search .eva-opt").click({ timeout: 3000 });
      await idle();
      assert.equal(lastScan!.origin.name, "成都");
      assert.deepEqual(errors, []);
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
