import type { TZDate } from "@date-fns/tz";
import { computeAstronomy, type Interval } from "./astronomy";
import { anchorObservingDate, observingDate } from "./observingDate";
import {
  computeAtmosphereIndices,
  computeConsensusClouds,
  computeHourlyModelAgreement,
  computeMagiConsensus,
  effectiveCloudPct,
  gradeFor,
  scoreCandidateSpot,
  type HourlyAgreementSlice,
} from "./scoring";
import { computeTargetPlan, findCatalogTarget, skyAt } from "./targets";
import type { RealSpotCandidate } from "./spots";
import type {
  CandidateSpot,
  CloudLayers,
  HourlyPoint,
  LightPollutionInfo,
  ModelForecast,
  ModelScoreSummary,
  ModelTimelineSlot,
  ScanResponse,
} from "./types";
import { qualityAt, windowDetails } from "./forecastQuality";
import { clearsHorizon } from "./terrain";
import { round1 } from "./utils";
import { HOUR, nightModels, type Weather } from "./weather";

export type Settings = Pick<ScanResponse, "radiusKm" | "mode" | "targetMode"> & {
  targetCode?: string | null;
};
const iso = (t?: number) => (t == null ? null : new Date(t).toISOString());
const duration = (r: Interval) => r.end - r.start;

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

function atmosphere(points: HourlyPoint[]) {
  function sample(key: keyof HourlyPoint, max = false) {
    const values = points.map((p) => p[key]).filter((n): n is number => typeof n === "number");
    return !values.length
      ? null
      : max
        ? Math.max(...values)
        : values.reduce((a, b) => a + b, 0) / values.length;
  }
  return computeAtmosphereIndices({
    aod: sample("aod"),
    pm25: sample("pm25"),
    humidityPct: sample("humidity"),
    tempC: sample("temp"),
    dewPointC: sample("dewPoint"),
    windSpeed10m: sample("windSpeed10m"),
    windSpeed80m: sample("windSpeed80m"),
    visibilityKm: sample("visibilityKm"),
    jetStreamKmh: sample("jetStreamKmh"),
    precipProbPct: sample("precipProb", true),
  });
}

function cloudFromPoint(p: HourlyPoint): CloudLayers | null {
  if (p.cloudTotal === null) return null;
  return {
    total: p.cloudTotal,
    low: p.cloudLow ?? p.cloudTotal,
    mid: p.cloudMid ?? p.cloudTotal,
    high: p.cloudHigh ?? p.cloudTotal,
  };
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
): CandidateSpot {
  const { lat, lon, distanceKm } = site;
  const date = anchorDate ? anchorObservingDate(lat, lon, anchorDate) : observingDate(lat, lon, now, day);
  const zone = date.timeZone!;
  const astro = computeAstronomy(lat, lon, date);
  const { moon, twilight } = astro;
  const start = Math.max(+astro.nightStart, +now),
    end = +astro.nightEnd;
  const models = nightModels(weather, start, end, twilight.sunset, twilight.sunrise);
  const [ecmwf, aifs, icon, gfs] = models;
  const modelCount = models.filter((m) => m.available).length;
  const { consensus } = computeConsensusClouds(models);
  const votes = {
    melchior: ecmwf.magiVote,
    aifs: aifs.magiVote,
    balthasar: icon.magiVote,
    casper: gfs.magiVote,
  };
  const elevationM = weather.elevation == null ? null : Math.round(weather.elevation);
  const customTarget = findCatalogTarget(settings.targetCode);
  const isWater = Boolean(site.isWater || site.category === "海域点选");

  const slots: Array<{
    start: number;
    end: number;
    sky: ReturnType<typeof skyAt>;
    p: HourlyPoint | undefined;
    slotAtm: ReturnType<typeof atmosphere> | null;
    score: number | null;
    quality: ReturnType<typeof qualityAt>;
    cloud: CloudLayers | null;
    eff: number | null;
    clear: boolean;
    factor: number;
    agree: number | null;
    modelScores: { ecmwf: number | null; aifs: number | null; icon: number | null; gfs: number | null };
    modelClouds: { ecmwf: number | null; aifs: number | null; icon: number | null; gfs: number | null };
    slotModels: {
      ecmwf: ModelTimelineSlot | null;
      aifs: ModelTimelineSlot | null;
      icon: ModelTimelineSlot | null;
      gfs: ModelTimelineSlot | null;
    };
  }> = [];
  const agreementSlices: HourlyAgreementSlice[] = [];
  const modelSlotEntries: Array<
    Array<{
      start: number;
      end: number;
      clear: boolean;
      eff: number | null;
      factor: number;
      visibleMs: number;
    }>
  > = models.map(() => []);
  const sharedFields = models.map(() => new Set<string>());
  const gfsSeries = weather.series[models.indexOf(gfs)];
  const modelValidMs = models.map(() => 0);
  const modelMissingPrecipMs = models.map(() => 0);
  const modelAtmPoints: HourlyPoint[][] = models.map(() => []);

  for (let t = Math.floor(start / HOUR) * HOUR; t < end; t += HOUR) {
    const range = { start: Math.max(t, start), end: Math.min(t + HOUR, end) };
    const sky = skyAt(
      lat,
      lon,
      new Date((range.start + range.end) / 2),
      settings.targetMode,
      astro.recommendedTargets,
      settings.targetCode,
      horizonDeg,
      range,
    );
    const p = weather.merged.get(t);
    const slices = models.map((m, i) => {
      const q = weather.series[i].get(t);
      const qCloud = q ? cloudFromPoint(q) : null;
      return {
        ...m,
        nightAvgCloud: m.available && qCloud ? qCloud : null,
      };
    });
    const { consensus: cloud, agreementPct: agree } = computeConsensusClouds(slices);
    const eff = cloud ? effectiveCloudPct(cloud) : null;
    const glow = lightPollution.directionGlow?.[Math.round(sky.azimuth / 45) % 8];
    const applyDirGlow =
      glow != null &&
      (settings.targetMode === "milkyway" || (customTarget !== null && customTarget.body === undefined));
    const factor = sky.visible.length ? sky.factor * (applyDirGlow ? 1 - (0.35 * glow) / 255 : 1) : 0;
    const visibleMs = sky.visible.reduce((sum, part) => sum + duration(part), 0);

    const slotMoon = {
      ...moon,
      nightMaxAltitudeDeg: sky.moonAlt,
      nightAvgAltitudeDeg: sky.moonAlt,
      moonlessStart: null,
      moonlessEnd: null,
      moonlessFraction: sky.moonAlt < 0 ? 1 : 0,
    };

    const quality = qualityAt(models, weather, t, +now);
    const slotAtm = p ? atmosphere([p]) : null;
    const valid = p && p.precipProb !== null && cloud && !quality.missing.length;
    const score = valid
      ? scoreCandidateSpot({
          ...settings,
          lightPollution,
          distanceKm,
          elevationM: elevationM ?? 0,
          modelAgreementPct: agree ?? 0,
          consensusCloud: cloud,
          atmosphere: slotAtm!,
          bestClearHours: 0,
          bestWindowAvgEffCloud: null,
          targetFactor: factor,
          moon: slotMoon,
        }).scores.total
      : null;

    // Collect per-model hourly data for agreement & independent model scoring
    const sliceModels: HourlyAgreementSlice["models"] = [];
    const modelScores = {
      ecmwf: null as number | null,
      aifs: null as number | null,
      icon: null as number | null,
      gfs: null as number | null,
    };
    const modelClouds = {
      ecmwf: null as number | null,
      aifs: null as number | null,
      icon: null as number | null,
      gfs: null as number | null,
    };
    const slotModels = {
      ecmwf: null as ModelTimelineSlot | null,
      aifs: null as ModelTimelineSlot | null,
      icon: null as ModelTimelineSlot | null,
      gfs: null as ModelTimelineSlot | null,
    };

    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      const q = weather.series[i].get(t);
      const qCloud = q ? cloudFromPoint(q) : null;
      const qEff = qCloud ? effectiveCloudPct(qCloud) : null;
      modelClouds[m.model] = qCloud ? round1(qCloud.total) : null;
      if (m.available || q?.precipProb != null) {
        sliceModels.push({
          cloudTotal: qCloud ? qCloud.total : null,
          effCloud: qEff,
          precipProb: q?.precipProb ?? null,
        });
      }
      if (q?.precipProb == null) modelMissingPrecipMs[i] += duration(range);
      if (q) {
        const enriched = modelPoint(q, p, gfsSeries.get(t)?.visibilityKm ?? null);
        if (q.visibilityKm === null && enriched.visibilityKm !== null) sharedFields[i].add("能见度");
        if (enriched.aod !== null || enriched.pm25 !== null) sharedFields[i].add("AOD/PM2.5");
        modelAtmPoints[i].push(enriched);
        const qSlotAtm = atmosphere([enriched]);
        const hasPrecip = q.precipProb !== null;
        const qClear =
          qCloud !== null && qEff !== null && qEff <= 25 && q.precipProb !== null && q.precipProb < 25;
        const qValid = qCloud !== null && qEff !== null && hasPrecip;
        const qScore = qValid
          ? scoreCandidateSpot({
              ...settings,
              lightPollution,
              distanceKm,
              elevationM: elevationM ?? 0,
              modelAgreementPct: 100,
              consensusCloud: qCloud,
              atmosphere: qSlotAtm,
              bestClearHours: 0,
              bestWindowAvgEffCloud: null,
              targetFactor: factor,
              moon: slotMoon,
            }).scores.total
          : null;
        modelScores[m.model] = qScore;
        if (qValid) modelValidMs[i] += duration(range);
        modelSlotEntries[i].push({ ...range, clear: qClear, eff: qEff, factor, visibleMs });
        slotModels[m.model] = {
          score: qScore,
          cloud: qCloud ? round1(qCloud.total) : null,
          cloudLow: q.cloudLow,
          cloudMid: q.cloudMid,
          cloudHigh: q.cloudHigh,
          precipProb: qSlotAtm.precipProbPct,
          transparency: qSlotAtm.transparencyIndex,
          seeing: qSlotAtm.seeingIndex,
          humidity: qSlotAtm.humidityPct,
          dewSpreadC: qSlotAtm.dewSpreadC,
          windSpeed10m: qSlotAtm.windSpeed10m,
          jetStreamKmh: qSlotAtm.jetStreamKmh,
          missingPrecip: !hasPrecip,
        };
      }
    }

    agreementSlices.push({ durationMs: duration(range), models: sliceModels });
    const clear = eff !== null && eff <= 25 && p?.precipProb != null && p.precipProb < 25;
    slots.push({
      ...range,
      sky,
      p,
      slotAtm,
      quality,
      score,
      cloud,
      eff,
      clear,
      factor,
      agree,
      modelScores,
      modelClouds,
      slotModels,
    });
  }

  const points = slots.flatMap((s) => (s.p && (s.cloud || s.p.precipProb !== null) ? [s.p] : []));
  const atm = atmosphere(points);
  const clearSlots = slots.filter((s) => s.clear);
  const clear = longestWindow(clearSlots);
  const darkClear = longestWindow(clearSlots, astro.moonless);
  const clearHours = clear ? Math.floor(duration(clear) / 360000) / 10 : 0;
  const bestEff = clearSlots
    .filter((s) => clear && s.start >= clear.start && s.end <= clear.end)
    .map((s) => s.eff!);
  const totalNightMs = Math.max(1, end - start);
  const coverage =
    slots.reduce((sum, s) => sum + (s.cloud && s.p?.precipProb != null ? duration(s) : 0), 0) / totalNightMs;
  const agreementPct = computeHourlyModelAgreement({
    slices: agreementSlices,
    availableModelCount: modelCount,
    coverage,
  });

  const fieldCoverage = (pred: (p: HourlyPoint) => boolean) =>
    slots.reduce((sum, s) => sum + (s.p && pred(s.p) ? duration(s) : 0), 0) / totalNightMs;

  const targetSlots = slots.filter((s) => s.factor > 0.1);
  const estDriveMin = Math.round(((distanceKm * 1.28) / 58) * 60);
  const arrival = +now + estDriveMin * 60000;
  const useful = targetSlots
    .filter(
      (s) =>
        s.clear &&
        s.agree !== null &&
        !s.quality.missing.length &&
        (s.quality.confidence ?? 0) >= 40 &&
        (s.score ?? 0) >= 45 &&
        s.end > arrival,
    )
    .flatMap((s) => s.sky.visible)
    .filter((part) => part.end > arrival)
    .map((part) => ({ start: Math.max(arrival, part.start), end: part.end }));
  const runs = intersectWindows(useful).filter((r) => duration(r) >= HOUR / 2);
  const candidates = runs.flatMap((run) => {
    const dark =
      settings.targetMode === "planetary"
        ? []
        : intersectWindows([run], astro.moonless).filter(
            (r) => duration(r) >= HOUR / 2 && duration(r) < duration(run),
          );
    return [run, ...dark].map((range) => ({
      range,
      detail: windowDetails(range, slots, astro.moonless, estDriveMin, weather, originWeather),
    }));
  });
  // A rain peak outside a usable run stays in the night score, never in the run's score.
  const merit = ({ range, detail }: (typeof candidates)[number]) =>
    detail.score +
    Math.min(4, duration(range) / HOUR) * 3 +
    detail.confidence * 0.1 +
    (settings.targetMode !== "planetary" && detail.moonFree ? 10 : 0) -
    ((detail.travelRain ?? 0) >= 40 ? 12 : 0);
  candidates.sort((a, b) => merit(b) - merit(a));
  const choice = candidates.find((c) => c.detail.score >= 52);
  const preferred = choice?.range;
  const disagreements = slots.filter((s) => s.quality.cloudSpread !== null || s.quality.rainSpread !== null);
  const divergence = (s: (typeof slots)[number]) =>
    Math.max(s.quality.cloudSpread ?? 0, s.quality.rainSpread ?? 0);
  const worst = disagreements.sort((a, b) => divergence(b) - divergence(a))[0];
  const nightConfidence = slots.length
    ? Math.round(slots.reduce((n, s) => n + (s.quality.confidence ?? 0) * duration(s), 0) / totalNightMs)
    : null;
  const peak = Math.max(0, ...targetSlots.map((s) => s.factor * (s.clear ? 1 : 0.7)));
  const visibleHours = targetSlots.flatMap((s) => s.sky.visible).reduce((n, s) => n + duration(s) / HOUR, 0);
  const targetFactor = peak * Math.min(1, visibleHours / 2);

  const unavailable =
    end <= start
      ? "无可用天文暗夜"
      : !consensus
        ? "当晚云量资料不足"
        : coverage < 0.6
          ? "云量或降水预报覆盖不足"
          : isWater
            ? "海域仅供参考"
            : "";
  const insufficient =
    atm.windSpeed10m === null ||
    atm.humidityPct === null ||
    (atm.visibilityKm === null && atm.aod === null) ||
    fieldCoverage((p) => p.windSpeed10m !== null) < 0.5 ||
    fieldCoverage((p) => p.humidity !== null) < 0.5 ||
    fieldCoverage((p) => p.visibilityKm !== null || p.aod !== null) < 0.5;
  const limited =
    modelCount < 2
      ? "仅一个模型可用"
      : coverage < 0.9
        ? "部分小时缺报"
        : insufficient
          ? "风、湿度或透明度资料不足"
          : !targetSlots.length
            ? horizonDeg
              ? "目标高度不足或受地形遮挡"
              : "目标不在可观测时段"
            : !preferred
              ? candidates.length
                ? "可观测时段评分不足 52 分"
                : "抵达后暂无至少 30 分钟的可靠观测窗口"
              : "";
  const status = unavailable ? "unavailable" : limited ? "limited" : "ready";

  const common = {
    ...settings,
    lightPollution,
    distanceKm,
    elevationM: elevationM ?? 0,
    modelAgreementPct: agreementPct ?? 0,
  };

  const night = scoreCandidateSpot({
    ...common,
    moon,
    atmosphere: atm,
    consensusCloud: consensus ?? { total: 100, low: 100, mid: 100, high: 100 },
    targetFactor: unavailable ? 0 : targetFactor,
    bestClearHours: clearHours,
    bestWindowAvgEffCloud: bestEff.length ? bestEff.reduce((a, b) => a + b) / bestEff.length : null,
  });

  // Compute independent per-model summaries with honest shared-field attribution
  const enrichedModels = models.map((m, i): ModelForecast => {
    const mSlots = modelSlotEntries[i];
    const mClearSlots = mSlots.filter((s) => s.clear);
    const mClearWin = longestWindow(mClearSlots);
    const mClearHours = mClearWin ? Math.floor(duration(mClearWin) / 360000) / 10 : 0;
    const mBestEff = mClearWin
      ? mClearSlots
          .filter((s) => s.start >= mClearWin.start && s.end <= mClearWin.end && s.eff !== null)
          .map((s) => s.eff!)
      : [];
    const mTargetSlots = mSlots.filter((s) => s.factor > 0.1);
    const mPeak = Math.max(0, ...mTargetSlots.map((s) => s.factor * (s.clear ? 1 : 0.7)));
    const mVisibleHours = mTargetSlots.reduce((n, s) => n + s.visibleMs / HOUR, 0);
    const mTargetFactor = mPeak * Math.min(1, mVisibleHours / 2);
    const mCoverage = modelValidMs[i] / totalNightMs;
    const mMissingPrecipHours = round1(modelMissingPrecipMs[i] / HOUR);
    const mUnavailable = end <= start || isWater || !m.available || !m.nightAvgCloud || mCoverage < 0.6;
    const mAtm = atmosphere(modelAtmPoints[i]);
    const mAvgEffCloud = m.nightAvgCloud ? effectiveCloudPct(m.nightAvgCloud) : null;
    const mSummary: ModelScoreSummary = {
      stargazingIndex: !mUnavailable
        ? scoreCandidateSpot({
            ...settings,
            lightPollution,
            distanceKm,
            elevationM: elevationM ?? 0,
            modelAgreementPct: 100,
            moon,
            atmosphere: mAtm,
            consensusCloud: m.nightAvgCloud!,
            targetFactor: mTargetFactor,
            bestClearHours: mClearHours,
            bestWindowAvgEffCloud: mBestEff.length
              ? mBestEff.reduce((a, b) => a + b) / mBestEff.length
              : null,
          }).scores.total
        : null,
      clearHours: mClearHours,
      avgEffCloud: mAvgEffCloud,
      maxPrecipProb: mAtm.precipProbPct,
      transparencyIndex: modelAtmPoints[i].length ? mAtm.transparencyIndex : null,
      seeingIndex: modelAtmPoints[i].length ? mAtm.seeingIndex : null,
      sharedFields: [...sharedFields[i]],
      coveragePct: Math.round(mCoverage * 100),
      missingPrecipHours: mMissingPrecipHours,
    };
    return { ...m, summary: mSummary };
  });
  const [ecmwfEnriched, aifsEnriched, iconEnriched, gfsEnriched] = enrichedModels;

  const nightVote = computeMagiConsensus(votes);
  const plan = status === "ready" ? preferred : undefined;
  const reason = unavailable || limited;
  const best = plan ? choice?.detail : undefined;
  const travelWarning = best && estDriveMin > 0 && (best.travelRain === null || best.travelRain >= 40);
  const magiConsensus = best && (nightVote === "ABORT" || travelWarning) ? "CAUTION" : nightVote;
  const result = best
    ? {
        ...night,
        scores: { ...night.scores, total: best.score },
        grade: gradeFor(best.score),
        summary: `拍摄窗口 ${best.score} 分 · 整晚 ${night.scores.total} 分 · 窗内最高降水 ${best.rain}%${travelWarning ? " · 请核对行车时段降水" : ""}`,
        observationTag: best.moonFree ? "无月观测窗口" : "可用观测窗口",
      }
    : night;
  const hm = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const targets = astro.recommendedTargets.flatMap((target, i) => {
    const r = longestWindow(
      slots.filter((s) => {
        const pos = s.sky.catalog[i];
        return clearsHorizon(pos.alt, pos.az, horizonDeg, 20);
      }),
    );
    return r ? [{ ...target, bestWindow: hm.format(r.start) + "–" + hm.format(r.end) }] : [];
  });
  const targetPlan = settings.targetCode
    ? computeTargetPlan({
        code: settings.targetCode,
        lat,
        lon,
        noonMs: +date,
        nightStart: start,
        nightEnd: end,
        clearIntervals: clearSlots,
        observableRanges: intersectWindows(slots.flatMap((s) => s.sky.visible)),
        recommended: plan,
        lightPollution,
        horizonDeg,
      })
    : null;

  return {
    ...site,
    ...result,
    isWater,
    zone,
    moon,
    twilight,
    targets,
    targetPlan,
    status,
    reason,
    modelCount,
    summary: reason || result.summary,
    observationTag: reason || result.observationTag,
    elevationM,
    horizonDeg: horizonDeg ?? null,
    lightPollution,
    ecmwf: ecmwfEnriched,
    aifs: aifsEnriched,
    icon: iconEnriched,
    gfs: gfsEnriched,
    atmosphere: atm,
    consensusCloud: consensus,
    modelAgreementPct: agreementPct,
    magiConsensus: reason && magiConsensus === "APPROVED" ? "CAUTION" : magiConsensus,
    magiVotes: votes,
    estDriveMin,
    bestClearHours: clearHours,
    bestClearStart: iso(clear?.start),
    bestClearEnd: iso(clear?.end),
    darkClearStart: iso(darkClear?.start),
    darkClearEnd: iso(darkClear?.end),
    recommendedStart: iso(plan?.start),
    recommendedEnd: iso(plan?.end),
    leaveAt: plan ? iso(Math.max(+now, plan.start - estDriveMin * 60000)) : null,
    nightScore: unavailable ? null : night.scores.total,
    windows: unavailable ? [] : candidates.map((c) => c.detail),
    forecastConfidence: unavailable ? null : (best?.confidence ?? nightConfidence),
    worstDisagreement: worst && divergence(worst) > 0 ? iso(worst.start) : null,
    timeline: slots.map((s) => ({
      quality: s.quality,
      start: iso(s.start)!,
      end: iso(s.end)!,
      score: s.score,
      cloud: s.cloud?.total ?? null,
      cloudLow: s.cloud?.low ?? null,
      cloudMid: s.cloud?.mid ?? null,
      cloudHigh: s.cloud?.high ?? null,
      transparency: s.slotAtm ? s.slotAtm.transparencyIndex : null,
      seeing: s.slotAtm ? s.slotAtm.seeingIndex : null,
      humidity: s.slotAtm ? s.slotAtm.humidityPct : null,
      dewSpreadC: s.slotAtm ? s.slotAtm.dewSpreadC : null,
      windSpeed10m: s.slotAtm ? s.slotAtm.windSpeed10m : null,
      jetStreamKmh: s.slotAtm ? s.slotAtm.jetStreamKmh : null,
      precipProb: s.slotAtm ? s.slotAtm.precipProbPct : null,
      moonAlt: round1(s.sky.moonAlt),
      moonSep: s.sky.moonSep !== null ? Math.round(s.sky.moonSep) : null,
      target: s.sky.target,
      track: s.sky.track,
      minimumAltitude: s.sky.minimum,
      clear: s.clear,
      aod: s.p?.aod ?? null,
      altitude: round1(s.sky.altitude),
      azimuth: round1(s.sky.azimuth),
      modelScores: s.modelScores,
      modelClouds: s.modelClouds,
      models: s.slotModels,
    })),
  };
}

export function recommendable(s: CandidateSpot) {
  return s.recommendedStart !== null;
}
export function rank(a: CandidateSpot, b: CandidateSpot) {
  return (
    Number(recommendable(b)) - Number(recommendable(a)) ||
    Number(a.status === "unavailable") - Number(b.status === "unavailable") ||
    b.scores.total - a.scores.total ||
    (b.forecastConfidence ?? 0) - (a.forecastConfidence ?? 0) ||
    a.distanceKm - b.distanceKm
  );
}
