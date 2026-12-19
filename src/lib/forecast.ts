import { computeAstronomy, type Interval } from "./astronomy";
import { observingDate } from "./observingDate";
import {
  computeAtmosphereIndices,
  computeConsensusClouds,
  computeMagiConsensus,
  effectiveCloudPct,
  scoreCandidateSpot,
} from "./scoring";
import { skyAt } from "./targets";
import type { RealSpotCandidate } from "./spots";
import type { CandidateSpot, HourlyPoint, LightPollutionInfo, ScanResponse } from "./types";
import { round1 } from "./utils";
import { HOUR, nightModels, type Weather } from "./weather";

export type Settings = Pick<ScanResponse, "radiusKm" | "mode" | "targetMode">;
const iso = (t?: number) => (t == null ? null : new Date(t).toISOString());
const duration = (r: Interval) => r.end - r.start;

export function longestWindow(parts: Interval[], allowed?: Interval[]) {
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
  return runs.sort((a, b) => duration(b) - duration(a))[0] as Interval | undefined;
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

export function evaluate(
  site: RealSpotCandidate,
  weather: Weather,
  lightPollution: LightPollutionInfo,
  settings: Settings,
  now: Date,
  day: number,
): CandidateSpot {
  const { lat, lon, distanceKm } = site;
  const date = observingDate(lat, lon, now, day);
  const zone = date.timeZone!;
  const astro = computeAstronomy(lat, lon, date);
  const { moon, twilight } = astro;
  const start = Math.max(+astro.nightStart, +now),
    end = +astro.nightEnd;
  const models = nightModels(weather, start, end);
  const [ecmwf, icon, gfs] = models;
  const modelCount = models.filter((m) => m.available).length;
  const { consensus, agreementPct } = computeConsensusClouds(models);
  const votes = { melchior: ecmwf.magiVote, balthasar: icon.magiVote, casper: gfs.magiVote };
  const elevationM = weather.elevation == null ? null : Math.round(weather.elevation);
  const common = {
    ...settings,
    lightPollution,
    distanceKm,
    elevationM: elevationM ?? 0,
    modelAgreementPct: agreementPct ?? 0,
  };
  const slots = [];
  for (let t = Math.floor(start / HOUR) * HOUR; t < end; t += HOUR) {
    const range = { start: Math.max(t, start), end: Math.min(t + HOUR, end) };
    const sky = skyAt(
      lat,
      lon,
      new Date((range.start + range.end) / 2),
      settings.targetMode,
      astro.recommendedTargets,
    );
    const p = weather.merged.get(t);
    const slices = models.map((m, i) => {
      const q = weather.series[i].get(t);
      return {
        ...m,
        nightAvgCloud:
          m.available && q
            ? {
                total: q.cloudTotal,
                low: q.cloudLow ?? q.cloudTotal,
                mid: q.cloudMid ?? q.cloudTotal,
                high: q.cloudHigh ?? q.cloudTotal,
              }
            : null,
      };
    });
    const { consensus: cloud, agreementPct: agree } = computeConsensusClouds(slices);
    const eff = cloud ? effectiveCloudPct(cloud) : null;
    const glow = lightPollution.directionGlow?.[Math.round(sky.azimuth / 45) % 8];
    const factor =
      sky.factor * (settings.targetMode === "milkyway" && glow != null ? 1 - (0.35 * glow) / 255 : 1);
    const valid = p && p.precipProb !== null && cloud;
    const score = valid
      ? scoreCandidateSpot({
          ...common,
          consensusCloud: cloud,
          modelAgreementPct: agree ?? 0,
          atmosphere: atmosphere([p]),
          bestClearHours: 0,
          bestWindowAvgEffCloud: null,
          targetFactor: factor,
          moon: {
            ...moon,
            nightMaxAltitudeDeg: sky.moonAlt,
            nightAvgAltitudeDeg: sky.moonAlt,
            moonlessStart: null,
            moonlessEnd: null,
            moonlessFraction: sky.moonAlt < 0 ? 1 : 0,
          },
        }).scores.total
      : null;
    const clear = eff !== null && eff <= 25 && p?.precipProb != null && p.precipProb < 25;
    slots.push({ ...range, sky, p, score, cloud, eff, clear, factor, agree });
  }
  const points = slots.flatMap((s) => (s.p && s.cloud ? [s.p] : []));
  const atm = atmosphere(points);
  const clearSlots = slots.filter((s) => s.clear);
  const clear = longestWindow(clearSlots);
  const darkClear = longestWindow(clearSlots, astro.moonless);
  const clearHours = clear ? Math.floor(duration(clear) / 360000) / 10 : 0;
  const bestEff = clearSlots
    .filter((s) => clear && s.start >= clear.start && s.end <= clear.end)
    .map((s) => s.eff!);
  const coverage =
    slots.reduce((sum, s) => sum + (s.score === null ? 0 : duration(s)), 0) / Math.max(1, end - start);
  const targetSlots = slots.filter((s) => s.factor > 0.1);
  const estDriveMin = Math.round(((distanceKm * 1.28) / 58) * 60);
  const arrival = +now + estDriveMin * 60000;
  const useful = targetSlots
    .filter((s) => s.clear && s.agree !== null && (s.score ?? 0) >= 45 && s.end > arrival)
    .map((s) => ({ start: Math.max(arrival, s.start), end: s.end }));
  const moonFree = longestWindow(useful, astro.moonless);
  const preferred =
    settings.targetMode !== "planetary" && moonFree && duration(moonFree) >= HOUR / 2
      ? moonFree
      : longestWindow(useful);
  const peak = Math.max(0, ...targetSlots.map((s) => s.factor * (s.clear ? 1 : 0.7)));
  const visibleHours = targetSlots.reduce((n, s) => n + duration(s) / HOUR, 0);
  const targetFactor = peak * Math.min(1, visibleHours / 2);
  const unavailable =
    end <= start
      ? "无可用天文暗夜"
      : !consensus
        ? "当晚云量资料不足"
        : coverage < 0.6
          ? "云量或降水预报覆盖不足"
          : site.category === "海域点选"
            ? "海域仅供参考"
            : "";
  const insufficient =
    atm.windSpeed10m === null || atm.humidityPct === null || (atm.visibilityKm === null && atm.aod === null);
  const limited =
    modelCount < 2
      ? "仅一个模型可用"
      : coverage < 0.9
        ? "部分小时缺报"
        : insufficient
          ? "风、湿度或透明度资料不足"
          : !targetSlots.length
            ? "目标不在可观测时段"
            : !preferred || duration(preferred) < HOUR / 2
              ? "抵达后暂无至少 30 分钟的可靠观测窗口"
              : "";
  const status = unavailable ? "unavailable" : limited ? "limited" : "ready";

  const result = scoreCandidateSpot({
    ...common,
    moon,
    atmosphere: atm,
    consensusCloud: consensus ?? { total: 100, low: 100, mid: 100, high: 100 },
    targetFactor: unavailable ? 0 : targetFactor,
    bestClearHours: clearHours,
    bestWindowAvgEffCloud: bestEff.length ? bestEff.reduce((a, b) => a + b) / bestEff.length : null,
  });
  const magiConsensus = computeMagiConsensus(votes);
  const plan =
    status === "ready" && result.scores.total >= 52 && magiConsensus !== "ABORT" ? preferred : undefined;
  const reason = unavailable || limited || (!plan ? "综合条件欠佳，暂不建议出行" : "");
  const hm = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const evaluated = slots;
  const targets = astro.recommendedTargets.flatMap((target, i) => {
    const r = longestWindow(evaluated.filter((s) => s.sky.catalog[i].alt >= 20));
    return r ? [{ ...target, bestWindow: hm.format(r.start) + "–" + hm.format(r.end) }] : [];
  });
  return {
    ...site,
    ...result,
    zone,
    moon,
    twilight,
    targets,
    status,
    reason,
    modelCount,
    summary: reason || result.summary,
    observationTag: reason || result.observationTag,
    elevationM,
    lightPollution,
    ecmwf,
    icon,
    gfs,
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
    timeline: slots.map((s) => ({
      start: iso(s.start)!,
      end: iso(s.end)!,
      score: s.score,
      cloud: s.cloud?.total ?? null,
      moonAlt: round1(s.sky.moonAlt),
      target: s.sky.target,
      altitude: round1(s.sky.altitude),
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
    a.distanceKm - b.distanceKm
  );
}
