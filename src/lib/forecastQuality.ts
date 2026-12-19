import type { Interval } from "./astronomy";
import type {
  AtmosphericInfo,
  HourlyPoint,
  HourQuality,
  ModelForecast,
  ObservingWindow,
  TargetMode,
} from "./types";
import { dewSpreadOf, HOUR, validReport, windShearOf, type Weather } from "./weather";
import { atmosphereFactors, effectiveCloudPct, modelWeights, WIND_LIMIT_KMH } from "./scoring";
import { round1 } from "./utils";
import { defaultProfile } from "./profiles";

export function atmosphere(points: HourlyPoint[], mode?: TargetMode): AtmosphericInfo {
  return atmosphericSummary(points, mode).atm;
}

function atmosphericSummary(points: HourlyPoint[], mode?: TargetMode) {
  const average = (get: (p: HourlyPoint) => number | null, max = false) => {
    const values = points.map(get).filter((v): v is number => v != null);
    return !values.length
      ? null
      : max
        ? Math.max(...values)
        : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1e6) / 1e6;
  };
  const a = {
    aod: average((p) => p.aod),
    pm25: average((p) => p.pm25),
    humidityPct: average((p) => p.humidity),
    tempC: average((p) => p.temp),
    windSpeed10m: average((p) => p.windSpeed10m),
    jetStreamKmh: average((p) => p.jetStreamKmh),
    visibilityKm: average((p) => p.visibilityKm),
    precipProbPct: average((p) => p.precipProb, true),
    dewSpreadC: average(dewSpreadOf),
    windShear: average(windShearOf),
  };
  const factors = atmosphereFactors(a, mode && defaultProfile(mode));
  const { transparency, seeing } = factors;
  // The pro clock displays the same proxy quantities on its existing 1–5 scale.
  const atm = {
    ...a,
    transparencyIndex: transparency == null ? null : round1(1 + 4 * transparency),
    seeingIndex: seeing == null ? null : round1(1 + 4 * seeing),
  };
  return { atm, factors };
}

export function cloudAt(p: HourlyPoint) {
  if (p.cloudTotal == null) return null;
  const fallback = p.cloudLow == null || p.cloudMid == null || p.cloudHigh == null;
  const total = p.cloudTotal;
  const layers = fallback
    ? { total, low: total, mid: total, high: total }
    : { total, low: p.cloudLow!, mid: p.cloudMid!, high: p.cloudHigh! };
  return { layers, fallback, eff: fallback ? total : effectiveCloudPct(layers) };
}

function spread(values: number[]) {
  return values.length < 2 ? null : Math.round(Math.max(...values) - Math.min(...values));
}

export function qualityAt(
  models: ModelForecast[],
  weather: Weather,
  time: number,
  now: number,
  mode: TargetMode,
) {
  const p = weather.merged.get(time);
  const active = models.flatMap((m, i) => {
    const raw = weather.series[i].get(time);
    const cloud = raw && cloudAt(raw);
    return !m.referenceOnly && validReport(raw, m.timing) && cloud
      ? [
          {
            ...cloud,
            raw,
            model: m.model,
            unknown: m.timing.freshness === "unknown",
            rain: raw.precipProb,
            weight: modelWeights[m.model],
          },
        ]
      : [];
  });
  const modelCount = active.length;
  const sum = active.reduce((n, v) => n + v.weight, 0);
  const mean = (read: (v: (typeof active)[number]) => number) =>
    Math.round((active.reduce((n, v) => n + v.weight * read(v), 0) / sum) * 1e6) / 1e6;
  const cloud = modelCount
    ? {
        total: mean((v) => v.layers.total),
        low: mean((v) => v.layers.low),
        mid: mean((v) => v.layers.mid),
        high: mean((v) => v.layers.high),
      }
    : null;
  const eff = modelCount ? mean((v) => v.eff) : null;
  const rainSource = active
    .filter((v) => v.rain === p?.precipProb)
    .map((v) => v.model.toUpperCase())
    .join("/");
  const cloudSpread = spread(active.map((v) => v.layers.total));
  const rainSpread = spread(active.map((v) => v.rain));
  const hours = Math.max(0, (time - now) / HOUR);
  const band = hours < 24 ? 0 : hours < 48 ? 1 : hours < 72 ? 2 : 3;
  const { atm, factors } = atmosphericSummary(p ? [p] : [], mode);
  const advisories: string[] = [];
  if (factors.estimatedSeeing)
    advisories.push("250 hPa 急流缺报，急流项按中性值估算，视宁度仍受低空风切变限制。该小时可信度减 10 分。");
  const referenceReasons: string[] = [];
  const needsSeeing = mode !== "meteor" && mode !== "milkyway";
  const strongWind = active.filter(({ raw }) => (raw.windSpeed10m ?? 0) >= WIND_LIMIT_KMH);
  const dewRisk = active.filter(({ raw }) => dewSpreadOf(raw) === 0);
  for (const [reports, risk] of [
    [strongWind, "地面风速达到 " + WIND_LIMIT_KMH + " km/h"],
    [dewRisk, "气温达到露点，有结露风险"],
  ] as const) {
    if (!reports.length) continue;
    const text = reports.map((v) => v.model.toUpperCase()).join("/") + " 预报" + risk;
    advisories.push(text);
    if (reports.length >= 2) referenceReasons.push(text);
  }
  // A spread spanning half of a factor's scoring range signals material
  // disagreement. Ignore upper-air fields for wide-field photography.
  const disagreements: string[] = [];
  function checkSpread(label: string, read: (point: HourlyPoint) => number | null, threshold: number) {
    const values = active.map(({ raw }) => read(raw)).filter((n): n is number => n != null);
    if (values.length >= 2 && Math.max(...values) - Math.min(...values) >= threshold)
      disagreements.push(label);
  }
  checkSpread("地面风", (v) => v.windSpeed10m, 16);
  checkSpread("露点差", dewSpreadOf, 2);
  if (needsSeeing) {
    checkSpread("急流", (v) => v.jetStreamKmh, 50);
    checkSpread("风切变", windShearOf, 8);
  }
  if (disagreements.length)
    advisories.push(
      disagreements.join("、") + "预报分歧较大，可信度减 " + disagreements.length * 10 + " 分。",
    );
  const missing: string[] = [];
  const notes: string[] = [];
  const fallback = active.filter((v) => v.fallback).map((v) => v.model.toUpperCase());
  if (fallback.length) notes.push(fallback.join("/") + " 分层缺报，按总云量计算");
  if (!modelCount) missing.push("同一模型的云量和降水");
  if (modelCount < 2) missing.push("至少两个有效模型");
  if (p?.windSpeed10m == null) missing.push("地面风");
  if (needsSeeing) {
    if (atm.windShear == null) missing.push("80m 风");
    if (p?.jetStreamKmh == null && !factors.estimatedSeeing) missing.push("高空急流");
  }
  if (atm.dewSpreadC == null) missing.push("露点差");
  const singleSource = (p?.aod == null) !== (p?.visibilityKm == null);
  if (p?.aod == null && p?.visibilityKm == null) missing.push("能见度或 AOD");
  else if (singleSource)
    advisories.push(
      (p.aod == null ? "AOD 缺报，透明度仅据能见度" : "能见度缺报，透明度仅据 AOD") + "，可信度减 10 分。",
    );
  else if (factors.transparencyConflict) {
    const high = weather.elevation != null && weather.elevation >= 2000 && factors.aodConflict;
    advisories.push(
      (high ? "高山机位的区域 AOD 可能偏保守" : "AOD 与能见度估算的透明度分歧较大") +
        "，取较低值，可信度减 10 分。",
    );
  } else notes.push("透明度取 AOD 与能见度较差项");
  const evidenceGaps =
    missing.length +
    Number(factors.estimatedSeeing) +
    Number(singleSource || factors.transparencyConflict) +
    disagreements.length;
  const confidence = !modelCount
    ? null
    : Math.max(
        0,
        Math.round(
          100 -
            [0, 7, 14, 22][band] -
            (weather.decisionOrder.length - modelCount) * 9 -
            active.filter((v) => v.unknown).length * 2 -
            (cloudSpread ?? 0) * 0.4 -
            (rainSpread ?? 0) * 0.35 -
            evidenceGaps * 10,
        ),
      );
  const quality: HourQuality = {
    referenceReasons,
    equipmentWarning: strongWind.length > 0 || dewRisk.length > 0,
    modelCount,
    missing,
    notes,
    advisories,
    confidence,
    leadBand: (["0–24h", "24–48h", "48–72h", "72h+"] as const)[band],
    cloudSpread,
    rainSpread,
  };
  return {
    p,
    active,
    quality,
    cloud,
    eff,
    rainSource,
    atm,
    clear: eff != null && eff <= 25 && p?.precipProb != null && p.precipProb < 25,
  };
}

export function travelDetails(
  range: Interval,
  driveMinutes: number,
  setupMinutes: number,
  destination: Weather,
  origin?: Weather,
): Pick<ObservingWindow, "departureRain" | "travelRain"> {
  const arrival = range.start - setupMinutes * 60000;
  const departureHour = Math.floor((arrival - driveMinutes * 60000) / HOUR) * HOUR;
  const departureRain = origin?.merged.get(departureHour)?.precipProb ?? null;
  const enRoute: number[] = [];
  for (let t = departureHour; t < arrival && driveMinutes > 0; t += HOUR) {
    for (const endpoint of [origin, destination]) {
      const risk = endpoint?.merged.get(t)?.precipProb;
      if (risk == null) return { departureRain, travelRain: null };
      enRoute.push(risk);
    }
  }
  return {
    departureRain: driveMinutes > 0 ? departureRain : null,
    travelRain: enRoute.length ? Math.max(...enRoute) : null,
  };
}
