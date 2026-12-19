import type {
  AtmosphericInfo,
  CloudLayers,
  DurationMode,
  LightPollutionInfo,
  MagiVote,
  ModelForecast,
  PhotoSample,
  ScoreDeduction,
  SitePotential,
  SpotScores,
} from "./types";
import { clamp, round1 } from "./utils";
import { profiles, type Profile } from "./profiles";

export { profiles, type Profile };
export { profileFor } from "./targets";

/**
 * Blend total cover with a low/middle/high cloud proxy.
 */
export function effectiveCloudPct(c: CloudLayers): number {
  const layered = c.low * 0.52 + c.mid * 0.32 + c.high * 0.16;
  return clamp(c.total * 0.55 + layered * 0.45, 0, 100);
}

export function voteForModel(
  avgCloud: CloudLayers,
  precipProbPct: number,
): { vote: MagiVote; reason: string } {
  const eff = effectiveCloudPct(avgCloud);
  if (precipProbPct >= 25 || eff >= 40) {
    return {
      vote: "ABORT",
      reason:
        precipProbPct >= 25
          ? `降水风险 ${Math.round(precipProbPct)}% · 有效云量 ${Math.round(eff)}%`
          : `高云量遮蔽 (${Math.round(eff)}%)`,
    };
  }
  if (precipProbPct >= 20 || eff > 25) {
    return {
      vote: "CAUTION",
      reason: `局部间歇云层 (${Math.round(eff)}%) · 需抓晴窗`,
    };
  }
  return {
    vote: "APPROVED",
    reason: `晴空通透 · 有效云量 ${Math.round(eff)}%`,
  };
}

export const modelWeights: Record<ModelForecast["model"], number> = {
  ecmwf: 0.32,
  aifs: 0.28,
  icon: 0.24,
  gfs: 0.16,
};

export interface HourlyAgreementSlice {
  durationMs: number;
  models: Array<{
    cloudTotal: number | null;
    effCloud: number | null;
    precipProb: number | null;
  }>;
}

/**
 * Hourly multi-model agreement (0-100, or null when < 2 models are available).
 * Combines:
 * - Hourly cloud spread (mean + peak)
 * - Clear-window overlap across models
 * - Precipitation disagreement across models
 * - Valid model count & night coverage
 */
export function computeHourlyModelAgreement(params: {
  slices: HourlyAgreementSlice[];
  availableModelCount: number;
  coverage: number;
}): number | null {
  if (params.availableModelCount < 2) return null;

  let totalWeight = 0;
  let weightedCloudSpread = 0;
  let peakCloudSpread = 0;
  let clearUnionWeight = 0;
  let clearIntersectWeight = 0;
  let precipWeight = 0;
  let weightedPrecipSpread = 0;
  let precipConflictWeight = 0;

  for (const slice of params.slices) {
    const w = Math.max(1, slice.durationMs);
    const clouds = slice.models.map((m) => m.effCloud ?? m.cloudTotal).filter((v): v is number => v !== null);
    if (clouds.length >= 2) {
      const spread = Math.max(...clouds) - Math.min(...clouds);
      weightedCloudSpread += spread * w;
      totalWeight += w;
      if (spread > peakCloudSpread) peakCloudSpread = spread;

      const clearFlags = clouds.map((c) => c <= 25);
      if (clearFlags.some(Boolean)) {
        clearUnionWeight += w;
        if (clearFlags.every(Boolean)) clearIntersectWeight += w;
      }
    }

    const precips = slice.models.map((m) => m.precipProb).filter((v): v is number => v !== null);
    if (precips.length >= 2) {
      const pSpread = Math.max(...precips) - Math.min(...precips);
      weightedPrecipSpread += pSpread * w;
      precipWeight += w;
      const rainyFlags = precips.map((p) => p >= 25);
      if (rainyFlags.some(Boolean) && !rainyFlags.every(Boolean)) {
        precipConflictWeight += w;
      }
    }
  }

  if (totalWeight === 0) return null;

  const avgCloudSpread = weightedCloudSpread / totalWeight;
  // Blend mean hourly spread (70%) and peak spread (30%) so brief major splits still penalize confidence.
  const effectiveCloudSpread = avgCloudSpread * 0.7 + peakCloudSpread * 0.3;
  let score = 100 - effectiveCloudSpread * 0.95;

  // Penalize non-overlapping clear windows (e.g. opposite-phase clear/cloudy schedules).
  if (clearUnionWeight > 0) {
    const clearOverlap = clearIntersectWeight / clearUnionWeight;
    score -= (1 - clearOverlap) * 24;
  }

  // Penalize precipitation disagreement across models.
  if (precipWeight > 0) {
    const avgPrecipSpread = weightedPrecipSpread / precipWeight;
    const conflictRatio = precipConflictWeight / precipWeight;
    score -= avgPrecipSpread * 0.25 + conflictRatio * 18;
  }

  // Slight penalty when only 2 of 3 models are available or night coverage is partial.
  if (params.availableModelCount === 2) score -= 5;
  if (params.coverage < 0.9) score -= (0.9 - params.coverage) * 25;

  return Math.round(clamp(score, 10, 100));
}

export function computeMagiConsensus(votes: {
  melchior: MagiVote;
  aifs?: MagiVote;
  balthasar: MagiVote;
  casper: MagiVote;
}): MagiVote {
  const list = [votes.melchior, ...(votes.aifs ? [votes.aifs] : []), votes.balthasar, votes.casper];
  const approved = list.filter((v) => v === "APPROVED").length;
  const aborted = list.filter((v) => v === "ABORT").length;
  if (list.length >= 4) {
    if (approved >= 3 || (approved >= 2 && aborted === 0)) return "APPROVED";
    if (aborted >= 3 || (aborted >= 2 && approved === 0)) return "ABORT";
    return "CAUTION";
  }
  if (approved >= 2) return "APPROVED";
  if (aborted >= 2) return "ABORT";
  return "CAUTION";
}

export function minimumRecommendedMinutes(desired: number, mode: DurationMode) {
  return Math.max(30, desired * (mode === "strict" ? 1 : 0.75));
}

const linear = (x: number, a: number, b: number) => clamp((x - a) / (b - a), 0, 1);
const sin = (degrees: number) => Math.sin((degrees * Math.PI) / 180);
const skyQuality = (sqm: number) => linear(sqm, 18, 21.6);

// Only the moonless sky background limits this hypothetical ideal exposure.
// Compare the same rounded numbers the photographer sees on the score card.
export function sitePotential(profile: Profile, ledger: Ledger | null): SitePotential | null {
  if (!ledger) return null;
  const loss = profiles[profile].k[0];
  if (loss && ledger.baseSqm == null) return null;
  const darkness = ledger.baseSqm == null ? 1 : skyQuality(ledger.baseSqm);
  const ceiling = Math.round(100 * (1 - loss * (1 - darkness)));
  const score = Math.round(ledger.cumulative[6]);
  return { ceiling, attainmentPct: clamp(Math.round((100 * score) / ceiling), 0, 100) };
}
export const WIND_LIMIT_KMH = 40;

export function atmosphereFactors(
  a: Pick<
    AtmosphericInfo,
    "aod" | "visibilityKm" | "windSpeed10m" | "windShear" | "jetStreamKmh" | "dewSpreadC"
  >,
  profile?: Profile,
) {
  const aod = a.aod == null ? null : linear(a.aod, 0.65, 0.1);
  const visibility = a.visibilityKm == null ? null : linear(a.visibilityKm, 4, 20);
  const transparency = aod == null ? visibility : visibility == null ? aod : Math.min(aod, visibility);
  const aodConflict = visibility != null && aod != null && visibility - aod >= 0.4;
  const estimatedSeeing =
    a.jetStreamKmh == null && a.windShear != null && (profile === "deepsky" || profile === "cluster");
  const jet = a.jetStreamKmh != null ? linear(a.jetStreamKmh, 160, 60) : estimatedSeeing ? 0.5 : null;
  const seeing = jet == null || a.windShear == null ? null : Math.min(jet, linear(a.windShear, 24, 8));
  const stability =
    a.windSpeed10m == null
      ? null
      : Math.min(
          linear(a.windSpeed10m, WIND_LIMIT_KMH, 8),
          a.dewSpreadC == null ? 1 : linear(a.dewSpreadC, 0, 4),
        );
  const transparencyConflict = visibility != null && aod != null && Math.abs(visibility - aod) >= 0.4;
  return { transparency, seeing, stability, estimatedSeeing, aodConflict, transparencyConflict };
}

export interface SkySample {
  altitude: number;
  azimuth: number;
  moonAlt: number;
  moonSep: number | null;
  fraction: number;
}

export interface Ledger {
  cumulative: number[];
  baseSqm: number | null;
  withoutMoon: number;
  effectiveSqm: number | null;
}

export type Assessment = Pick<PhotoSample, "state" | "reason"> & { ledger: Ledger | null };

export function scoreSample(
  profile: Profile,
  sky: SkySample,
  light: LightPollutionInfo,
  atm: AtmosphericInfo,
  cloud: number | null,
  rainSource: string,
  reference: string[] = [],
): Assessment {
  const { min, full, k } = profiles[profile];
  if (sky.altitude < min) return { state: "hidden", reason: "低于拍摄下限 " + min + "°", ledger: null };
  const veto = [];
  if (cloud != null && cloud >= 40) veto.push("有效云量 " + round1(cloud) + "%");
  if (atm.precipProbPct != null && atm.precipProbPct >= 25)
    veto.push(rainSource + " 降水风险 " + atm.precipProbPct + "%");
  if (atm.visibilityKm != null && atm.visibilityKm < 4) veto.push("能见度 " + atm.visibilityKm + " km");
  if (atm.windSpeed10m != null && atm.windSpeed10m >= WIND_LIMIT_KMH)
    veto.push("风速 " + atm.windSpeed10m + " km/h");
  if (veto.length) return { state: "weather", reason: veto.join(" · "), ledger: null };

  const { transparency, seeing, stability } = atmosphereFactors(atm, profile);
  const gaps = new Set<string>();
  if (cloud == null) gaps.add("云量");
  if (atm.precipProbPct == null) gaps.add("降水");
  if (transparency == null) gaps.add("能见度或 AOD");
  if (stability == null) gaps.add("地面风");
  if (k[2] && seeing == null) gaps.add("视宁度风场");
  const base = light.source === "ESTIMATED" ? null : light.sqm;
  if (k[0] && base == null) gaps.add("无月 SQM");
  if (gaps.size) return { state: "missing", reason: "缺少" + [...gaps].join("、"), ledger: null };

  const proximity = profile === "meteor" ? 1 : 1 + Math.max(0, 1 - (sky.moonSep ?? 90) / 90) ** 2;
  const moon = 19 * sky.fraction ** 2.2 * Math.max(0, sin(sky.moonAlt)) * proximity;
  const effectiveSqm =
    base == null || moon === 0 ? base : 22 - 2.5 * Math.log10(10 ** (0.4 * (22 - base)) + moon);
  const height = linear(sin(sky.altitude), sin(min), sin(full));
  const qualities = [
    effectiveSqm == null ? 1 : skyQuality(effectiveSqm),
    transparency!,
    seeing ?? 1,
    height,
    stability!,
  ];
  const cumulative = [100, 100 * (1 - 0.6 * (cloud! / 40) ** 1.4)];
  k.forEach((penalty, i) => cumulative.push(cumulative[i + 1] * (1 - penalty * (1 - qualities[i]))));
  // Insert a counterfactual sky step for attribution only, before averaging.
  const withoutMoon =
    base == null || moon === 0 ? cumulative[2] : cumulative[1] * (1 - k[0] * (1 - skyQuality(base)));
  const warnings = [...reference];
  if (cloud! > 25) warnings.push("有效云量超过 25%");
  if (atm.dewSpreadC == null) warnings.push("未计结露风险");
  return {
    state: warnings.length ? "reference" : "eligible",
    reason: warnings.join(" · "),
    ledger: { cumulative, effectiveSqm, baseSqm: base, withoutMoon },
  };
}

const labels: Record<ScoreDeduction["key"], string> = {
  cloud: "云量",
  light: "本底光害",
  moon: "月光",
  transparency: "透明度",
  seeing: "视宁度",
  altitude: "目标高度",
  stability: "稳定性",
};
export function computeRankScore(score: number, minutes: number, mode: "nearby" | "darksky" | "balanced") {
  return score - (minutes / 30) * (mode === "nearby" ? 6 : mode === "balanced" ? 2 : 0);
}

// Round cumulative values exactly once, after any window aggregation.
export function describeScore(
  ledger: Ledger | null,
  drive: number,
  mode: "nearby" | "darksky" | "balanced",
  rankingQuality?: number,
): SpotScores {
  if (!ledger) return { total: null, rankScore: null, effectiveSqm: null, cumulative: [], deductions: [] };
  const cumulative = ledger.cumulative.map(Math.round);
  const total = cumulative[6];
  const steps = [...cumulative.slice(0, 2), Math.round(ledger.withoutMoon), ...cumulative.slice(2)];
  const deductions = (Object.keys(labels) as ScoreDeduction["key"][]).flatMap((key, i) => {
    const delta = steps[i + 1] - steps[i];
    if (!delta) return [];
    let detail = steps[i] + " → " + steps[i + 1];
    if (ledger.baseSqm != null && ledger.effectiveSqm != null) {
      if (key === "light") detail = "无月 SQM " + ledger.baseSqm.toFixed(1);
      if (key === "moon")
        detail = "无月 SQM " + ledger.baseSqm.toFixed(1) + " → 含月 " + ledger.effectiveSqm.toFixed(1);
    }
    return [{ key, label: labels[key], delta, detail }];
  });
  return {
    total,
    rankScore: computeRankScore(rankingQuality ?? total, drive, mode),
    effectiveSqm: ledger.effectiveSqm == null ? null : round1(ledger.effectiveSqm),
    cumulative,
    deductions,
  };
}

export function gradeFor(score: number | null) {
  return score == null ? "D" : score >= 85 ? "S" : score >= 70 ? "A" : score >= 55 ? "B" : "C";
}
