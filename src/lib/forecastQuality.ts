import type { Interval } from "./astronomy";
import type { HourlyPoint, HourQuality, ModelForecast, ObservingWindow } from "./types";
import { HOUR, type Weather } from "./weather";

function spread(values: number[]) {
  return values.length < 2 ? null : Math.round(Math.max(...values) - Math.min(...values));
}

// Planning index, not a calibrated probability. Unknown publication time is a warning,
// while a run older than two publication cycles cannot supply the second vote.
export function qualityAt(models: ModelForecast[], weather: Weather, time: number, now: number): HourQuality {
  const hours = Math.max(0, (time - now) / HOUR);
  const leadBand = hours < 24 ? "0–24h" : hours < 48 ? "24–48h" : hours < 72 ? "48–72h" : "72h+";
  const leadPenalty = hours < 24 ? 0 : hours < 48 ? 7 : hours < 72 ? 14 : 22;
  const clouds: number[] = [];
  const rains: number[] = [];
  let modelCount = 0;
  let unknown = 0;
  for (const [i, model] of models.entries()) {
    const point = weather.series[i].get(time);
    if (point?.cloudTotal != null) clouds.push(point.cloudTotal);
    if (point?.precipProb != null) rains.push(point.precipProb);
    if (
      !model.available ||
      point?.cloudTotal == null ||
      point.precipProb == null ||
      model.timing.freshness === "stale"
    )
      continue;
    modelCount++;
    if (model.timing.freshness === "unknown") unknown++;
  }
  const p = weather.merged.get(time);
  const missing: string[] = [];
  if (!clouds.length) missing.push("云量");
  if (!rains.length) missing.push("降水");
  if (modelCount < 2) missing.push("有效模型不足两个");
  if (p?.windSpeed10m == null) missing.push("地面风");
  if (p?.windSpeed80m == null) missing.push("80m 风");
  if (p?.humidity == null) missing.push("湿度");
  if (p?.dewPoint == null || p?.temp == null) missing.push("露点差");
  if (p?.visibilityKm == null && p?.aod == null) missing.push("能见度或 AOD");
  if (p?.jetStreamKmh == null) missing.push("高空急流");
  const cloudSpread = spread(clouds);
  const rainSpread = spread(rains);
  const confidence =
    modelCount === 0
      ? null
      : Math.max(
          0,
          Math.round(
            100 -
              leadPenalty -
              (4 - modelCount) * 9 -
              unknown * 2 -
              (cloudSpread ?? 0) * 0.4 -
              (rainSpread ?? 0) * 0.35 -
              missing.length * 10,
          ),
        );
  return { confidence, missing, modelCount, leadBand, cloudSpread, rainSpread };
}

export interface QualitySlot extends Interval {
  score: number | null;
  quality: HourQuality;
  p?: HourlyPoint;
}

export function windowDetails(
  range: Interval,
  slots: QualitySlot[],
  moonless: Interval[],
  driveMinutes: number,
  destination: Weather,
  origin?: Weather,
): ObservingWindow {
  const overlapping = slots.filter((s) => s.start < range.end && s.end > range.start);
  const mean = (read: (s: QualitySlot) => number) =>
    Math.round(
      overlapping.reduce(
        (total, s) => total + read(s) * (Math.min(s.end, range.end) - Math.max(s.start, range.start)),
        0,
      ) /
        (range.end - range.start),
    );
  const leave = range.start - driveMinutes * 60000;
  const departureHour = Math.floor(leave / HOUR) * HOUR;
  const departureRain = origin?.merged.get(departureHour)?.precipProb ?? null;
  // Both endpoints during the drive, including hours before dusk. Never imply route coverage.
  const enRoute: number[] = [];
  let complete = true;
  for (let t = departureHour; t < range.start && driveMinutes > 0; t += HOUR) {
    for (const point of [origin, destination]) {
      const risk = point?.merged.get(t)?.precipProb;
      if (risk == null) complete = false;
      else enRoute.push(risk);
    }
  }
  return {
    start: new Date(range.start).toISOString(),
    end: new Date(range.end).toISOString(),
    score: mean((s) => s.score!),
    confidence: mean((s) => s.quality.confidence!),
    modelCount: Math.min(...overlapping.map((s) => s.quality.modelCount)),
    moonFree: moonless.some((r) => r.start <= range.start && r.end >= range.end),
    rain: Math.max(...overlapping.map((s) => s.p!.precipProb!)),
    departureRain: driveMinutes > 0 ? departureRain : null,
    travelRain: complete && enRoute.length ? Math.max(...enRoute) : null,
  };
}
