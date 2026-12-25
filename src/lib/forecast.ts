import { localRange } from "./localTime";
import { defaultProfile } from "./profiles";
import { DAILY_MIN_SCORE, tripAdvice } from "./recommendation";
import type { TZDate } from "@date-fns/tz";
import { computeAstronomy, type Interval } from "./astronomy";
import { anchorObservingDate, observingDate, shiftDate } from "./observingDate";
import {
  computeHourlyModelAgreement,
  computeMagiConsensus,
  describeScore,
  gradeFor,
  profiles,
  scoreSample,
  sitePotential,
} from "./scoring";
import { computeTargetPlan, recommendedModeForTarget, targetCategoryInfo, targetVisibility } from "./targets";
import {
  averageLedger,
  duration,
  MINUTE,
  overlap,
  planNight,
  priority,
  type Hour,
  type Sample,
} from "./planner";
import type { RealSpotCandidate } from "./spots";
import type {
  CandidateSpot,
  CloudLayers,
  HourlyPoint,
  LightPollutionInfo,
  ModelForecast,
  NightForecastSummary,
  SpotForecast,
  ObservingWindow,
  PlanTier,
  PlanningOptions,
  SkyTarget,
  SkyTargetCategory,
  TimelineSlot,
  ModelTimelineSlot,
  ScanResponse,
} from "./types";
import { qualityAt, travelDetails, atmosphere, cloudAt } from "./forecastQuality";

import { round1 } from "./utils";
import { HOUR, nightModels, validReport, type Weather } from "./weather";

export type Settings = Pick<ScanResponse, "radiusKm" | "mode" | "targetMode"> &
  Partial<PlanningOptions> & {
    targetCode?: string | null;
  };
const iso = (t?: number) => (t == null ? null : new Date(t).toISOString());

function intersectWindows(parts: Interval[], allowed?: Interval[]) {
  const runs: Interval[] = [];
  for (const part of parts) {
    for (const limit of allowed ?? [part]) {
      const start = Math.max(part.start, limit.start),
        end = Math.min(part.end, limit.end);
      if (end <= start) continue;
      const prev = runs.at(-1);
      if (prev && prev.end === start) prev.end = end;
      else runs.push({ start, end });
    }
  }
  return runs;
}

export function longestWindow(parts: Interval[], allowed?: Interval[]) {
  return intersectWindows(parts, allowed).sort((a, b) => duration(b) - duration(a))[0] as
    Interval | undefined;
}

// Only air quality and GFS visibility are shared. Preserve native weather gaps.
function modelPoint(own: HourlyPoint, air: HourlyPoint | undefined, visibility: number | null) {
  return {
    ...own,
    visibilityKm: own.visibilityKm ?? visibility,
    aod: own.aod ?? air?.aod ?? null,
    pm25: own.pm25 ?? air?.pm25 ?? null,
  };
}

export function evaluate(
  site: RealSpotCandidate,
  weather: Weather,
  lightPollution: LightPollutionInfo,
  settings: Settings,
  now: Date,
  day: number,
  anchorDate?: TZDate,
  horizonDeg?: number[] | null,
  originWeather?: Weather,
  summaryOnly = false,
): CandidateSpot {
  const { lat, lon, distanceKm } = site;
  const date = anchorDate ? anchorObservingDate(lat, lon, anchorDate) : observingDate(lat, lon, now, day);
  const zone = date.timeZone!;
  const astro = computeAstronomy(lat, lon, date);
  const { moon, twilight } = astro;
  const start = Math.max(+astro.nightStart, +now),
    end = +astro.nightEnd;
  const models = nightModels(weather, start, end, twilight.sunset, twilight.sunrise);
  const mode = recommendedModeForTarget(settings.targetCode) ?? settings.targetMode;
  const durationMode = settings.durationMode ?? "flexible";
  const desiredMinutes = settings.desiredMinutes ?? profiles[defaultProfile(mode)].minutes;
  const setupMinutes = settings.setupMinutes ?? 0;
  const estDriveMin = Math.round(((distanceKm * 1.28) / 58) * 60);
  const arrival = +now + (estDriveMin + setupMinutes) * MINUTE;
  const isWater = Boolean(site.isWater || site.category === "海域点选");
  const hours: Hour[] = [];
  for (let t = Math.floor(start / HOUR) * HOUR; t < end && end > start; t += HOUR) {
    hours.push({
      start: Math.max(start, t),
      end: Math.min(end, t + HOUR),
      ...qualityAt(models, weather, t, +now, mode),
    });
  }
  const {
    tracks,
    primary,
    choice,
    preview,
    timeline: views,
  } = planNight({
    lat,
    lon,
    start,
    end,
    mode,
    code: settings.targetCode,
    arrival,
    durationMode,
    desiredMinutes,
    water: isWater,
    horizon: horizonDeg,
    light: lightPollution,
    hours,
  });
  const votes: CandidateSpot["magiVotes"] = {};
  const nodeKeys = { ecmwf: "melchior", aifs: "aifs", icon: "balthasar", gfs: "casper" } as const;
  for (const m of models) {
    if (!m.referenceOnly) votes[nodeKeys[m.model]] = m.magiVote;
  }
  const modelCount = new Set(hours.flatMap((h) => h.active.map((v) => v.model))).size;
  const validHours = hours.filter((h) => h.cloud);
  const validMs = validHours.reduce((n, h) => n + duration(h), 0);
  const totalNightMs = Math.max(1, end - start);
  const meanCloud = (key: keyof CloudLayers) =>
    round1(validHours.reduce((n, h) => n + duration(h) * h.cloud![key], 0) / validMs);
  const consensus = validMs
    ? { total: meanCloud("total"), low: meanCloud("low"), mid: meanCloud("mid"), high: meanCloud("high") }
    : null;
  const modelAgreementPct = computeHourlyModelAgreement({
    availableModelCount: modelCount,
    coverage: validMs / totalNightMs,
    slices: hours.map((h) => ({
      durationMs: duration(h),
      models: h.active.map((m) => ({ cloudTotal: m.layers.total, effCloud: m.eff, precipProb: m.rain })),
    })),
  });
  const divergence = (h: Hour) => Math.max(h.quality.cloudSpread ?? 0, h.quality.rainSpread ?? 0);
  const worst = [...hours].sort((a, b) => divergence(b) - divergence(a))[0];
  const atm = atmosphere(
    hours.flatMap((h) => (h.p ? [h.p] : [])),
    mode,
  );
  const clearSlots = hours.filter((h) => h.clear);
  const clear = longestWindow(clearSlots);
  const darkClear = longestWindow(clearSlots, astro.moonless);
  const clearHours = (r?: Interval) => (r ? Math.floor(duration(r) / 360000) / 10 : 0);

  const windows: ObservingWindow[] = primary.choices.map((c) => ({
    start: iso(c.start)!,
    end: iso(c.end)!,
    target: primary.meta.code,
    tier: c.tier,
    rankingQuality: c.rankingQuality,
    score: Math.round(c.ledger.cumulative[6]),
    confidence: c.confidence,
    minConfidence: c.minConfidence,
    continuousMinutes: Math.floor(duration(c.run) / MINUTE),
    shortfallMinutes: Math.max(0, desiredMinutes - Math.floor(duration(c) / MINUTE)),
    modelCount: Math.min(...c.samples.map((s) => s.hour.quality.modelCount)),
    moonFree: astro.moonless.some((r) => r.start <= c.start && r.end >= c.end),
    rain: Math.max(...c.samples.map((s) => s.hour.p!.precipProb!)),
    ...travelDetails(c, estDriveMin, setupMinutes, weather, originWeather),
  }));
  const best = windows[0];
  const tier = best?.tier ?? (preview ? "reference" : "unavailable");
  const plan = tier === "recommended" ? choice : undefined;
  const ledger = choice?.ledger ?? preview?.ledger ?? null;
  const scores = describeScore(ledger, estDriveMin, settings.mode, choice?.rankingQuality);
  const potential = sitePotential(primary.profile, ledger);
  const forecastConfidence =
    choice?.confidence ??
    preview?.hour.quality.confidence ??
    (validMs
      ? Math.round(validHours.reduce((sum, h) => sum + h.quality.confidence! * duration(h), 0) / validMs)
      : null);
  const selected = choice ?? preview;
  const selectedSamples = choice?.samples ?? (preview ? [preview] : []);
  const scoreAdvisories = [...new Set(selectedSamples.flatMap((s) => s.hour.quality.advisories))];
  if (selected && profiles[primary.profile].k[0] && lightPollution.source === "LORENZ_2025")
    scoreAdvisories.push("SQM 由 Lorenz 2025 天顶亮度模型估算，未经现场校准。预报可信度不含光害误差，建议补充无月实测值。");
  let nextVisibleStart: string | null = null;
  if (!primary.visible.length && !isWater) {
    for (let offset = 1; offset <= 4 - day && !nextVisibleStart; offset++) {
      const next = computeAstronomy(lat, lon, shiftDate(date, offset));
      const [first] = targetVisibility(
        primary.meta,
        lat,
        lon,
        { start: +next.nightStart, end: +next.nightEnd },
        horizonDeg,
      );
      nextVisibleStart = iso(first?.start);
    }
  }
  const profile = profiles[primary.profile];
  const target = primary.meta.code;
  const span = (r: Interval) => localRange(zone, r.start, r.end);
  const problems = new Map<string, number>();
  let eligible = 0;
  for (const s of primary.samples) {
    if (s.state === "eligible") eligible += duration(s);
    const why = s.reason || (s.end <= arrival ? "抵达并准备前" : (s.score ?? 0) < 55 ? "时片低于 55 分" : "");
    if (why) problems.set(why, (problems.get(why) ?? 0) + duration(s));
  }
  const limitations = [...problems.keys()].sort((a, b) => problems.get(b)! - problems.get(a)!);
  function limitation(): string {
    if (!weather.decisionOrder.length) return "所有气象模型已关闭";
    if (plan) return "";
    if (tier === "short") return "可短拍，缺 " + best.shortfallMinutes + " 分钟";
    if (tier === "fair") return `可尝试拍摄，窗口不足 ${DAILY_MIN_SCORE} 分`;
    if (isWater) return "海域仅供参考";
    if (end <= start) return "无可用天文暗夜";
    if (!primary.visible.length) return "目标高度不足或受地形遮挡";
    if (arrival >= end) return "抵达并准备后已无暗夜";
    if (preview?.reason) return preview.reason;
    if (preview) return preview.score! < 55 ? "拍摄条件低于 55 分" : "连续可拍不足 30 分钟";
    const first = primary.samples.find((s) => s.state !== "hidden" && s.end > arrival);
    return first?.reason || "抵达后目标不可见";
  }
  const reason = limitation();
  const localWeather = best?.score < 70 && (potential?.attainmentPct ?? 0) >= 80;
  const shootingTag = best?.shortfallMinutes ? "弹性推荐" : best?.score >= 85 ? "优选" : "推荐";
  const observationTag = {
    recommended: localWeather ? shootingTag + " · 本地好天气" : shootingTag,
    short: "可短拍",
    fair: "可尝试",
    reference: "仅供参考",
    unavailable: "暂无评分",
  }[tier];
  const travelWarning = best && estDriveMin > 0 && (best.travelRain == null || best.travelRain >= 40);
  const equipmentWarning = selectedSamples.some((s) => s.hour.quality.equipmentWarning);
  const trip = tripAdvice(tier, scores.total, estDriveMin, travelWarning || equipmentWarning);
  const nightVote = computeMagiConsensus(votes);
  const summary = [
    primary.meta.name,
    primary.event ? "活动期 " + primary.event.activity + " UTC · " + primary.event.status : "",
    selected ? span(selected) : "",
    reason || observationTag,
    best?.shortfallMinutes
      ? `选取 ${desiredMinutes - best.shortfallMinutes}/${desiredMinutes} 分钟`
      : best
        ? "连续可拍 " + best.continuousMinutes + " 分钟"
        : "",
    travelWarning ? "请核对行车时段降水" : "",
    equipmentWarning ? "请核对风速和结露风险" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  // Compare each individual model over the exact same target and time range.
  // A gap invalidates its score, even when the other models cover that interval.
  // Skip per-model timeline, target list formatting, and targetPlan on non-selected nights
  // where buildCalendars only retains NightForecastSummary.
  const timeline: TimelineSlot[] = summaryOnly ? [] : views.map(({ track, snapshot, samples, position: sky }) => {
    const { hour } = snapshot;
    const { cloud, atm: a, quality } = hour;
    const hasLayers = cloud && hour.active.every((m) => !m.fallback);
    return {
      start: iso(hour.start)!,
      end: iso(hour.end)!,
      quality,
      score: snapshot.score,
      reason: snapshot.reason,
      samples: samples.map(({ start, end, state, reason, score }) => ({ start, end, state, reason, score })),
      cloud: cloud?.total ?? null,
      effectiveCloud: hour.eff,
      cloudLow: hasLayers ? cloud.low : null,
      cloudMid: hasLayers ? cloud.mid : null,
      cloudHigh: hasLayers ? cloud.high : null,
      transparency: a.transparencyIndex,
      seeing: a.seeingIndex,
      humidity: a.humidityPct,
      dewSpreadC: a.dewSpreadC,
      windSpeed10m: a.windSpeed10m,
      jetStreamKmh: a.jetStreamKmh,
      precipProb: a.precipProbPct,
      moonAlt: round1(sky.moonAlt),
      moonSep: sky.moonSep == null ? null : Math.round(sky.moonSep),
      target:
        track.meta.body != null || track.event || track.profile === "milkyway"
          ? track.meta.name
          : track.meta.code,
      track: track.meta.code,
      minimumAltitude: profiles[track.profile].min,
      clear: hour.clear,
      aod: a.aod,
      altitude: round1(sky.altitude),
      azimuth: round1(sky.azimuth),
      modelScores: { ecmwf: null, aifs: null, icon: null, gfs: null },
      modelClouds: { ecmwf: null, aifs: null, icon: null, gfs: null },
      models: { ecmwf: null, aifs: null, icon: null, gfs: null },
    };
  });
  const enriched = summaryOnly ? models : models.map((m, i): ModelForecast => {
    const shared = new Set<string>();
    const points: HourlyPoint[] = [];
    const clear: Hour[] = [];
    const ledgers = [];
    let coverage = 0,
      missingRain = 0,
      effSum = 0;
    for (const [j, h] of hours.entries()) {
      const t = Math.floor(h.start / HOUR) * HOUR;
      const q = weather.series[i].get(t);
      const c = q ? cloudAt(q) : null;
      if (q?.precipProb == null) missingRain += duration(h);
      if (!q) continue;
      const gfsVisibility = h.active.some((a) => a.model === "gfs")
        ? (weather.series[3].get(t)?.visibilityKm ?? null)
        : null;
      const point = modelPoint(q, h.p, gfsVisibility);
      if (q.visibilityKm == null && point.visibilityKm != null) shared.add("能见度");
      if (point.aod != null || point.pm25 != null) shared.add("AOD/PM2.5");
      points.push(point);
      const a = atmosphere([point], mode);
      const valid = validReport(q, m.timing);
      if (valid && c) {
        coverage += duration(h);
        effSum += c.eff * duration(h);
        if (c.eff <= 25 && q.precipProb! < 25) clear.push(h);
      }
      const scoreAt = (s: Sample, key: typeof primary.profile) =>
        !valid || s.state === "hidden"
          ? null
          : scoreSample(key, s.sky, lightPollution, a, c?.eff ?? null, m.model).ledger;
      const ledger = scoreAt(views[j].snapshot, views[j].track.profile);
      const score = ledger ? Math.round(ledger.cumulative[6]) : null;
      const slot: ModelTimelineSlot = {
        score,
        cloud: q.cloudTotal,
        cloudLow: q.cloudLow,
        cloudMid: q.cloudMid,
        cloudHigh: q.cloudHigh,
        precipProb: q.precipProb,
        transparency: a.transparencyIndex,
        seeing: a.seeingIndex,
        humidity: q.humidity,
        dewSpreadC: a.dewSpreadC,
        windSpeed10m: q.windSpeed10m,
        jetStreamKmh: q.jetStreamKmh,
        missingPrecip: q.precipProb == null,
      };
      timeline[j].models![m.model] = slot;
      timeline[j].modelScores![m.model] = score;
      timeline[j].modelClouds![m.model] = q.cloudTotal;
      for (const sample of selectedSamples)
        if (sample.hour === h)
          ledgers.push({ ledger: scoreAt(sample, primary.profile), ms: overlap(sample, selected!) });
    }
    const ledger =
      selected && ledgers.reduce((n, s) => n + s.ms, 0) === duration(selected)
        ? averageLedger(ledgers)
        : null;
    const a = atmosphere(points, mode);
    return {
      ...m,
      summary: {
        stargazingIndex: ledger ? Math.round(ledger.cumulative[6]) : null,
        clearHours: clearHours(longestWindow(clear)),
        avgEffCloud: coverage ? round1(effSum / coverage) : null,
        maxPrecipProb: a.precipProbPct,
        transparencyIndex: a.transparencyIndex,
        seeingIndex: a.seeingIndex,
        sharedFields: [...shared],
        coveragePct: Math.round((100 * coverage) / totalNightMs),
        missingPrecipHours: round1(missingRain / HOUR),
      },
    };
  });
  // Preserve the planner’s choice order, including confidence and duration tie-breaks.
  const rankedTargets = summaryOnly ? [] : tracks.flatMap((tr) => {
    const best = tr.choices[0];
    const range = best ?? longestWindow(tr.visible);
    if (!range && tr !== primary) return [];
    const { code, name, type, constellation, magnitude, sizeArcmin, paDeg, raHours, decDeg } = tr.meta;
    const { category, categoryLabel } = targetCategoryInfo(tr.meta);
    const event = tr.event;
    const note = event
      ? "活动期 " + event.activity + " UTC · " + event.status
      : (astro.recommendedTargets.find((t) => t.code === code)?.note ?? profiles[tr.profile].label);

    const windowMinutes = best ? Math.round(duration(best) / MINUTE) : 0;
    const visibleMinutes = Math.round(tr.visible.reduce((n, r) => n + duration(r), 0) / MINUTE);
    const peakSamples = best ? best.samples : tr.samples;
    const peakAltRaw = peakSamples.reduce((max, s) => Math.max(max, s.sky.altitude), -90);
    const peakAltitudeDeg = peakSamples.length ? round1(peakAltRaw) : null;
    const score = best ? Math.round(best.ledger.cumulative[6]) : (tr.preview?.score ?? null);
    const tier: PlanTier = best ? best.tier : tr.preview ? "reference" : "unavailable";
    const rankingScore = best?.rankingQuality ?? tr.preview?.score ?? 0;

    const formatDur = (mins: number) =>
      mins >= 60 ? `${round1(mins / 60)}h` : `${mins}m`;

    const item: SkyTarget = {
      code,
      name,
      type,
      category,
      categoryLabel,
      constellation,
      magnitude,
      sizeArcmin: sizeArcmin ?? null,
      paDeg: paDeg ?? null,
      raDeg: raHours != null ? Math.round(raHours * 15 * 10000) / 10000 : null,
      decDeg: decDeg ?? null,
      note,
      score,
      rankingScore,
      windowMinutes,
      visibleMinutes,
      peakAltitudeDeg,
      tier,
      bestWindow: range
        ? (best
            ? (best.tier === "short"
                ? "短窗 "
                : best.tier === "fair"
                  ? "可尝试 "
                  : duration(best) < desiredMinutes * MINUTE
                    ? "弹性 "
                    : "") +
              Math.round(best.ledger.cumulative[6]) +
              " 分 · " +
              span(range) +
              ` (${formatDur(windowMinutes)})`
            : `可见 ${span(range)} (${formatDur(Math.round(duration(range) / MINUTE))})`)
        : "高度不足",
    };
    return [item];
  });

  const categoryCounters = new Map<SkyTargetCategory, number>();
  const targets: SkyTarget[] = summaryOnly ? [] : rankedTargets.map((item, idx) => {
    const cat = item.category ?? "other";
    const catRank = (categoryCounters.get(cat) ?? 0) + 1;
    categoryCounters.set(cat, catRank);
    return {
      ...item,
      rank: idx + 1,
      categoryRank: catRank,
    };
  });
  const targetPlan = !summaryOnly && settings.targetCode
    ? computeTargetPlan({
        code: target,
        lat,
        lon,
        noonMs: +date,
        // Describe the full dark night, even when only future windows are bookable.
        nightStart: +astro.nightStart,
        nightEnd: end,
        clearIntervals: clearSlots,
        observableRanges: primary.visible,
        recommended: choice,
        lightPollution,
        horizonDeg,
      })
    : null;
  return {
    ...site,
    isWater,
    zone,
    moon,
    twilight,
    targets,
    targetPlan,
    target,
    profile: profile.label,
    durationMode,
    desiredMinutes,
    setupMinutes,
    tier,
    status: plan ? "ready" : scores.total == null ? "unavailable" : "limited",
    reason,
    summary,
    observationTag,
    scores,
    potential,
    trip,
    grade: gradeFor(scores.total),
    nextVisibleStart,
    scoreAdvisories,
    scoreStart: iso(selected?.start),
    scoreEnd: iso(selected?.end),
    coveragePct: Math.round((eligible / totalNightMs) * 100),
    longestMinutes: Math.floor(primary.longest / MINUTE),
    limitations: limitations.slice(0, 3),
    modelCount,
    decisionModelCount: weather.decisionOrder.length,
    modelAgreementPct,
    elevationM: weather.elevation == null ? null : Math.round(weather.elevation),
    horizonDeg: horizonDeg ?? null,
    lightPollution,
    ecmwf: enriched[0],
    aifs: enriched[1],
    icon: enriched[2],
    gfs: enriched[3],
    atmosphere: atm,
    consensusCloud: consensus,
    magiConsensus:
      (!plan && nightVote === "APPROVED") || (plan && (nightVote === "ABORT" || travelWarning || equipmentWarning))
        ? "CAUTION"
        : nightVote,
    magiVotes: votes,
    estDriveMin,
    bestClearHours: clearHours(clear),
    bestClearStart: iso(clear?.start),
    bestClearEnd: iso(clear?.end),
    darkClearStart: iso(darkClear?.start),
    darkClearEnd: iso(darkClear?.end),
    recommendedStart: iso(plan?.start),
    recommendedEnd: iso(plan?.end),
    leaveAt: plan && (trip.status === "recommended" || trip.status === "onsite")
      ? iso(Math.max(+now, plan.start - (estDriveMin + setupMinutes) * MINUTE))
      : null,
    windows,
    forecastConfidence,
    worstDisagreement: worst && divergence(worst) > 0 ? iso(worst.start) : null,
    timeline,
  };
}

export function recommendable(s: CandidateSpot) {
  return s.trip.status === "recommended" || s.trip.status === "onsite";
}
export function rank(a: CandidateSpot, b: CandidateSpot) {
  return (
    Number(recommendable(b)) - Number(recommendable(a)) ||
    priority[b.tier] - priority[a.tier] ||
    (b.scores.rankScore ?? -Infinity) - (a.scores.rankScore ?? -Infinity) ||
    (b.forecastConfidence ?? 0) - (a.forecastConfidence ?? 0) ||
    (b.windows[0]?.continuousMinutes ?? 0) - (a.windows[0]?.continuousMinutes ?? 0) ||
    Date.parse(a.scoreStart ?? "") - Date.parse(b.scoreStart ?? "") ||
    a.distanceKm - b.distanceKm
  );
}

const WEEKDAYS_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function summarizeNight(spot: CandidateSpot, date: TZDate, day: number): NightForecastSummary {
  const dow = date.getDay();
  return {
    dayOffset: day,
    dateLabel: String(date.getMonth() + 1).padStart(2, "0") + "/" + String(date.getDate()).padStart(2, "0"),
    weekdayCn: day === 0 ? "今夜" : day === 1 ? "明夜" : WEEKDAYS_CN[dow],
    isWeekend: dow === 5 || dow === 6,
    moonIllumPct: spot.moon.illuminationPct,
    avgCloudPct: spot.consensusCloud ? Math.round(spot.consensusCloud.total) : null,
    confidence: spot.forecastConfidence,
    bestScore: spot.scores.total,
    potential: spot.potential,
    trip: spot.trip,
    grade: spot.grade,
    tier: spot.tier,
    target: spot.target,
    shortfallMinutes: spot.windows[0]?.shortfallMinutes ?? 0,
    bestName: recommendable(spot) ? spot.name : null,
  };
}

// Keep full details for the selected night only. Rank can change nightly, so
// join summaries by the stable site IDs within this scan, never by rank.
export function buildCalendars(
  dates: TZDate[],
  dayOffset: number,
  evaluateDay: (date: TZDate, day: number, summaryOnly: boolean) => CandidateSpot[],
): { spots: SpotForecast[]; fiveNights: NightForecastSummary[] } {
  const bySite = new Map<string, NightForecastSummary[]>();
  let selected: CandidateSpot[] = [];
  const fiveNights = dates.map((date, day) => {
    const ranked = evaluateDay(date, day, day !== dayOffset).sort(rank);
    if (day === dayOffset) selected = ranked;
    for (const spot of ranked) {
      const calendar = bySite.get(spot.id) ?? [];
      calendar.push(summarizeNight(spot, date, day));
      bySite.set(spot.id, calendar);
    }
    return bySite.get(ranked[0].id)![day];
  });
  const spots = selected.map((spot) => ({ ...spot, fiveNights: bySite.get(spot.id)! }));
  return { spots, fiveNights };
}
