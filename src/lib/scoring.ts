import type {
  AtmosphericInfo,
  CloudLayers,
  LightPollutionInfo,
  MagiVote,
  ModelForecast,
  MoonInfo,
  SpotScores,
  TargetMode,
} from "./types";
import { clamp, round1 } from "./utils";

/**
 * Effective cloud obstruction weights:
 * Low stratus blocks almost completely (1.0), mid alto strongly (0.8),
 * high thin cirrus partially transparent (0.45).
 */
export function effectiveCloudPct(c: CloudLayers): number {
  const layered = c.low * 0.52 + c.mid * 0.32 + c.high * 0.16;
  return round1(clamp(c.total * 0.55 + layered * 0.45, 0, 100));
}

export function voteForModel(
  avgCloud: CloudLayers,
  precipProbPct: number,
): { vote: MagiVote; reason: string } {
  const eff = effectiveCloudPct(avgCloud);
  if (precipProbPct >= 40 || eff >= 52) {
    return {
      vote: "ABORT",
      reason:
        precipProbPct >= 40
          ? `降水风险 ${Math.round(precipProbPct)}% · 有效云量 ${Math.round(eff)}%`
          : `高云量遮蔽 (${Math.round(eff)}%)`,
    };
  }
  if (precipProbPct >= 20 || eff >= 26) {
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

export function computeConsensusClouds(models: ModelForecast[]): {
  consensus: CloudLayers | null;
  agreementPct: number | null;
} {
  const valid = models.filter((m) => m.available && m.nightAvgCloud);
  if (valid.length === 0) {
    return {
      consensus: null,
      agreementPct: null,
    };
  }

  const weightMap: Record<ModelForecast["model"], number> = {
    ecmwf: 0.32,
    aifs: 0.28,
    icon: 0.24,
    gfs: 0.16,
  };

  let wSum = 0;
  let total = 0;
  let low = 0;
  let mid = 0;
  let high = 0;

  for (const m of valid) {
    const w = weightMap[m.model];
    wSum += w;
    total += m.nightAvgCloud!.total * w;
    low += m.nightAvgCloud!.low * w;
    mid += m.nightAvgCloud!.mid * w;
    high += m.nightAvgCloud!.high * w;
  }

  const consensus: CloudLayers = {
    total: round1(total / wSum),
    low: round1(low / wSum),
    mid: round1(mid / wSum),
    high: round1(high / wSum),
  };

  let maxSpread = 0;
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const diff = Math.abs(valid[i].nightAvgCloud!.total - valid[j].nightAvgCloud!.total);
      if (diff > maxSpread) maxSpread = diff;
    }
  }
  const agreementPct = Math.round(clamp(100 - maxSpread * 1.15, 25, 100));

  return { consensus, agreementPct: valid.length > 1 ? agreementPct : null };
}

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
    const clouds = slice.models
      .map((m) => m.effCloud ?? m.cloudTotal)
      .filter((v): v is number => v !== null);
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

    const precips = slice.models
      .map((m) => m.precipProb)
      .filter((v): v is number => v !== null);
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

export function computeAtmosphereIndices(params: {
  aod: number | null;
  pm25: number | null;
  visibilityKm: number | null;
  humidityPct: number | null;
  tempC: number | null;
  dewPointC: number | null;
  windSpeed10m: number | null;
  windSpeed80m: number | null;
  jetStreamKmh: number | null;
  precipProbPct: number | null;
}): AtmosphericInfo {
  const dewSpreadC =
    params.tempC === null || params.dewPointC === null
      ? null
      : round1(Math.max(0, params.tempC - params.dewPointC));
  const windShear =
    params.windSpeed80m === null || params.windSpeed10m === null
      ? null
      : round1(Math.abs(params.windSpeed80m - params.windSpeed10m));

  // Seeing (1-5): upper-air 250 hPa jet stream (primary turbulence driver) + surface wind + shear
  let seeing = params.jetStreamKmh === null ? 4 : 5;
  if (params.jetStreamKmh !== null) {
    // < 60 km/h: calm; 90 km/h: moderate; 140+ km/h: strong jet stream turbulence
    if (params.jetStreamKmh > 150) seeing -= 2.0;
    else if (params.jetStreamKmh > 110) seeing -= 1.3;
    else if (params.jetStreamKmh > 75) seeing -= 0.6;
  }
  if (params.windSpeed10m === null) seeing -= 0.7;
  else if (params.windSpeed10m > 32) seeing -= 1.2;
  else if (params.windSpeed10m > 18) seeing -= 0.5;
  if (windShear === null) seeing -= 0.4;
  else if (windShear > 18) seeing -= 0.9;
  else if (windShear > 10) seeing -= 0.4;
  if (params.humidityPct === null) seeing -= 0.3;
  else if (params.humidityPct > 90) seeing -= 0.4;
  const seeingIndex = round1(clamp(seeing, 1, 5));

  // Transparency (1-5): AOD + Visibility + Humidity
  let trans = 5.0;
  const aod = params.aod ?? 0.3;
  if (aod > 0.6) trans -= 2.2;
  else if (aod > 0.35) trans -= 1.3;
  else if (aod > 0.2) trans -= 0.6;

  if (params.visibilityKm === null) trans -= 0.8;
  else if (params.visibilityKm < 6) trans -= 1.8;
  else if (params.visibilityKm < 12) trans -= 1.0;
  else if (params.visibilityKm < 20) trans -= 0.4;

  if (params.humidityPct === null) trans -= 0.5;
  else if (params.humidityPct > 88) trans -= 0.9;
  else if (params.humidityPct > 75) trans -= 0.4;

  const transparencyIndex = round1(clamp(trans, 1, 5));

  return {
    aod: params.aod !== null ? round1(params.aod * 100) / 100 : null,
    pm25: params.pm25 !== null ? round1(params.pm25) : null,
    visibilityKm: params.visibilityKm === null ? null : round1(params.visibilityKm),
    humidityPct: params.humidityPct === null ? null : Math.round(params.humidityPct),
    dewSpreadC,
    windSpeed10m: params.windSpeed10m === null ? null : round1(params.windSpeed10m),
    windShear,
    jetStreamKmh: params.jetStreamKmh !== null ? Math.round(params.jetStreamKmh) : null,
    seeingIndex,
    transparencyIndex,
    tempC: params.tempC === null ? null : round1(params.tempC),
    precipProbPct: params.precipProbPct === null ? null : Math.round(params.precipProbPct),
  };
}

/**
 * Physics-based sky brightness addition (artificial skyglow + natural moonlight flux in linear units).
 * Returns effective SQM (mag/arcsec²) and effective darkness score (0-100).
 */
function computeEffectiveSkyBrightness(
  siteSqm: number,
  moon: MoonInfo,
): { effectiveSqm: number; effectiveDarknessScore: number } {
  // Base site sky flux relative to SQM 22.0 (natural airglow = 1.0)
  const siteFlux = Math.pow(10, -0.4 * (siteSqm - 22.0));

  // Moonlight flux contribution during astronomical dark window
  // Opposition surge: lunar brightness scales non-linearly (~fraction^2.2)
  let moonFlux = 0;
  if (moon.nightMaxAltitudeDeg > 0 && moon.fraction > 0.04) {
    const altRad =
      (clamp(Math.max(moon.nightAvgAltitudeDeg, moon.nightMaxAltitudeDeg * 0.55), 0, 90) * Math.PI) / 180;
    const altFactor = Math.sin(altRad);
    // If there is a moonless dark window, moonlight only affects part of the night
    const moonlessRelief = 1 - moon.moonlessFraction;
    // Full moon overhead ≈ SQM 18.8 -> flux ~19x natural airglow
    moonFlux = 19.0 * Math.pow(moon.fraction, 2.2) * altFactor * moonlessRelief;
  }

  const totalFlux = siteFlux + moonFlux;
  const effectiveSqm = round1(clamp(22.0 - 2.5 * Math.log10(totalFlux), 17.2, 22.0));

  // Map effective SQM [17.4 .. 22.0] -> [10 .. 100]
  const effectiveDarknessScore = Math.round(
    clamp(((effectiveSqm - 17.4) / (22.0 - 17.4)) * 90 + 10, 10, 100),
  );

  return { effectiveSqm, effectiveDarknessScore };
}

/**
 * V2 Physics-Based Stargazing Suitability Engine:
 * Total = WeatherVetoGate * (EffectiveSkyDarkness + Atmosphere + Elevation + Proximity)
 */
export function scoreCandidateSpot(params: {
  consensusCloud: CloudLayers;
  modelAgreementPct: number;
  bestClearHours: number;
  bestWindowAvgEffCloud: number | null;
  lightPollution: LightPollutionInfo;
  atmosphere: AtmosphericInfo;
  moon: MoonInfo;
  elevationM: number;
  distanceKm: number;
  radiusKm: number;
  mode: "balanced" | "darksky" | "nearby";
  targetMode?: TargetMode;
  targetFactor: number;
}): {
  scores: SpotScores;
  grade: "S" | "A" | "B" | "C" | "D";
  observationTag: string;
  summary: string;
} {
  const targetMode: TargetMode = params.targetMode ?? "deepsky";
  const nightEffCloud = effectiveCloudPct(params.consensusCloud);

  // Window-aware effective cloud: reward >= 3h continuous clear windows even if earlier evening was cloudy
  let workingEffCloud = nightEffCloud;
  if (params.bestClearHours >= 4 && params.bestWindowAvgEffCloud !== null) {
    workingEffCloud = round1(nightEffCloud * 0.4 + params.bestWindowAvgEffCloud * 0.6);
  } else if (params.bestClearHours >= 3 && params.bestWindowAvgEffCloud !== null) {
    workingEffCloud = round1(nightEffCloud * 0.6 + params.bestWindowAvgEffCloud * 0.4);
  }

  // 1. Multiplicative Weather Veto Gate G_weather in [0.06 .. 1.0]
  // Smooth physical cloud transmittance: 0%->1.00, 15%->0.91, 30%->0.72, 50%->0.44, 70%->0.22
  let weatherGate = Math.exp(-Math.pow(workingEffCloud / 56, 1.75));

  // Precipitation veto
  if ((params.atmosphere.precipProbPct ?? 25) >= 25) {
    weatherGate *= clamp(1 - ((params.atmosphere.precipProbPct ?? 25) - 20) / 80, 0.12, 1);
  }

  // Radiation fog / heavy haze veto
  if (
    (params.atmosphere.visibilityKm ?? 12) < 5 ||
    ((params.atmosphere.dewSpreadC ?? 2) < 0.8 && (params.atmosphere.humidityPct ?? 75) >= 93)
  ) {
    weatherGate *= 0.45;
  } else if ((params.atmosphere.dewSpreadC ?? 2) < 1.5 && (params.atmosphere.humidityPct ?? 75) >= 88) {
    weatherGate *= 0.82;
  }

  // Severe wind tripod/mount-shake penalty
  if ((params.atmosphere.windSpeed10m ?? 18) > 38) {
    weatherGate *= 0.76;
  } else if (targetMode === "deepsky" && (params.atmosphere.windSpeed10m ?? 18) > 24) {
    // Long-exposure equatorial mounts are sensitive to gusts > 24 km/h
    weatherGate *= 0.88;
  }

  // Slight confidence penalty when EC / ICON / GFS strongly disagree
  if (params.modelAgreementPct < 65) {
    weatherGate *= clamp(0.84 + (params.modelAgreementPct / 65) * 0.16, 0.84, 1);
  }

  weatherGate = clamp(weatherGate, 0.06, 1.0);
  const cloudScore = Math.round(clamp(weatherGate * 100, 0, 100));

  // 2. Effective Sky Darkness (Physical SQM addition of VIIRS light pollution + moonlight)
  const { effectiveSqm, effectiveDarknessScore } = computeEffectiveSkyBrightness(
    params.lightPollution.sqm,
    params.moon,
  );
  const lightScore = Math.round(clamp(100 - (params.lightPollution.bortle - 1) * 11.2, 10, 100));
  const moonScore = params.moon.interferenceScore;

  // 3. Atmosphere score (transparency + seeing including 250hPa jet stream + dew margin)
  const dewBonus =
    (params.atmosphere.dewSpreadC ?? 2) >= 3.5 ? 10 : (params.atmosphere.dewSpreadC ?? 2) >= 1.8 ? 4 : -10;
  const atmScore = Math.round(
    clamp(params.atmosphere.transparencyIndex * 11 + params.atmosphere.seeingIndex * 7.2 + dewBonus, 10, 100),
  );

  // 4. Elevation score (higher altitude = thinner airmass & above valley haze)
  const elevationScore = Math.round(clamp(42 + Math.min(params.elevationM, 2800) * 0.021, 35, 100));

  // 5. Proximity score
  const proximityScore = Math.round(
    clamp(100 - (params.distanceKm / Math.max(params.radiusKm, 25)) * 72, 18, 100),
  );

  // Site intrinsic quality (under clear skies), adapted by targetMode & distance strategy
  let weights =
    params.mode === "darksky"
      ? { sky: 0.56, atm: 0.24, elev: 0.15, prox: 0.05 }
      : params.mode === "nearby"
        ? { sky: 0.34, atm: 0.22, elev: 0.08, prox: 0.36 }
        : { sky: 0.48, atm: 0.24, elev: 0.12, prox: 0.16 };

  if (targetMode === "planetary") {
    // Prioritize seeing over sky brightness for bright targets, while keeping all 3 strategies distinct.
    weights =
      params.mode === "darksky"
        ? { sky: 0.16, atm: 0.68, elev: 0.12, prox: 0.04 }
        : params.mode === "nearby"
          ? { sky: 0.05, atm: 0.56, elev: 0.07, prox: 0.32 }
          : { sky: 0.08, atm: 0.66, elev: 0.1, prox: 0.16 };
  } else if (targetMode === "milkyway" || targetMode === "meteor") {
    weights =
      params.mode === "darksky"
        ? { sky: 0.64, atm: 0.2, elev: 0.12, prox: 0.04 }
        : params.mode === "nearby"
          ? { sky: 0.38, atm: 0.2, elev: 0.08, prox: 0.34 }
          : { sky: 0.52, atm: 0.22, elev: 0.12, prox: 0.14 };
  }

  // For planetary mode, seeing matters even more inside atmScore
  const effectiveAtmScore =
    targetMode === "planetary"
      ? Math.round(
          clamp(params.atmosphere.seeingIndex * 14.5 + params.atmosphere.transparencyIndex * 5.5, 10, 100),
        )
      : atmScore;

  const clearSkyQuality =
    effectiveDarknessScore * weights.sky +
    effectiveAtmScore * weights.atm +
    elevationScore * weights.elev +
    proximityScore * weights.prox;

  // Final Physics-Gated Score
  const totalRounded = Math.round(clamp(weatherGate * clearSkyQuality * params.targetFactor, 0, 100));

  const grade = gradeFor(totalRounded);

  // Observation scenario tag
  let observationTag = "气象受阻 · 不建议出行";
  if (params.targetFactor < 0.5) observationTag = "目标可见性不足";
  else if (weatherGate >= 0.75) {
    if (targetMode === "meteor") observationTag = "流星观测 · 参考辐射点高度";
    else if (targetMode === "planetary") {
      observationTag =
        params.atmosphere.seeingIndex >= 3.8
          ? "行星/月面极佳 · 高倍锐利"
          : params.atmosphere.seeingIndex >= 2.8
            ? "行星/月面可观 · 视宁度中等"
            : "晴空但急流抖动 · 建议中低倍";
    } else if (effectiveSqm >= 20.7) {
      observationTag = targetMode === "milkyway" ? "银河大片极佳" : "深空 / 银河极佳";
    } else if (effectiveSqm >= 19.6) {
      observationTag = "广角星空 / 亮星云";
    } else {
      observationTag = "晴空 · 天光偏亮";
    }
  } else if (weatherGate >= 0.48) {
    observationTag =
      params.bestClearHours >= 3
        ? `间歇晴窗 · 抓拍 ${params.bestClearHours}h 窗口`
        : "云量偏多 · 仅适合短时抓拍";
  }

  // Concise tactical summary
  const highlights: string[] = [observationTag];
  if (params.bestClearHours >= 3) {
    highlights.push(`连续晴空 ${params.bestClearHours}h`);
  } else if (workingEffCloud > 40) {
    highlights.push(`有效云量 ${Math.round(workingEffCloud)}%`);
  }
  if (params.lightPollution.source !== "ESTIMATED") highlights.push(`估算天光 SQM ${effectiveSqm}`);
  if (params.atmosphere.jetStreamKmh !== null && params.atmosphere.jetStreamKmh >= 115) {
    highlights.push(`高空急流偏强(${params.atmosphere.jetStreamKmh}km/h)`);
  }
  if ((params.atmosphere.dewSpreadC ?? 2) < 1.8) highlights.push("注意结露起雾");

  return {
    scores: {
      total: totalRounded,
      weatherGate: Math.round(weatherGate * 100),
      effectiveSqm,
      cloud: cloudScore,
      lightPollution: lightScore,
      atmosphere: effectiveAtmScore,
      moon: moonScore,
      elevation: elevationScore,
      proximity: proximityScore,
    },
    grade,
    observationTag,
    summary: highlights.join(" · "),
  };
}


export function gradeFor(score: number): "S" | "A" | "B" | "C" | "D" {
  return score >= 80 ? "S" : score >= 68 ? "A" : score >= 52 ? "B" : score >= 36 ? "C" : "D";
}
