import { Observer } from "astronomy-engine";
import { moonFraction, moonPosition } from "./astronomy";
import type { CandidateSpot, TimelineSlot } from "./types";
import { trackPosition } from "./targets";
import { horizonAt, ridgeMarginDeg } from "./terrain";
import { destinationPoint } from "./utils";

const COMPASS_8 = ["正北", "东北", "正东", "东南", "正南", "西南", "正西", "西北"];

export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function compassLabel(deg: number): string {
  const idx = Math.round(normalizeDeg(deg) / 45) % 8;
  return COMPASS_8[idx];
}

export interface TargetAzimuthSector {
  label: string;
  startAz: number;
  endAz: number;
  peakAz: number;
  peakAlt: number;
  polygon: [number, number][];
  peakLine: [[number, number], [number, number]];
  labelPoint: [number, number];
}

export type TerrainRingSeverity = "moderate" | "high";

export interface TerrainRingArc {
  severity: TerrainRingSeverity;
  points: [number, number][];
}

export interface TerrainRingOverlay {
  radiusKm: number;
  maxAngleDeg: number;
  maxBearingDeg: number;
  maxDirectionLabel: string;
  arcs: TerrainRingArc[];
  labelPoint: [number, number];
}

type Bearing = Pick<TimelineSlot, "altitude" | "azimuth" | "target">;
type State = "best" | "usable" | "unknown" | "blocked" | "poor" | "down";
export const sightColors: Record<State, string> = {
  best: "#5ee39b",
  usable: "#38bdf8",
  unknown: "#ffbf68",
  blocked: "#ff6259",
  poor: "#f79565",
  down: "#aa9c97",
};

function assess(
  spot: CandidateSpot,
  slot: TimelineSlot,
  time: number,
  altitude: number,
  ridge: number | null,
): [State, string] {
  if (altitude <= 0) return ["down", "目标在地平线以下"];
  if (ridge !== null && altitude < ridge + ridgeMarginDeg)
    return ["blocked", altitude <= ridge ? "山脊遮挡" : "距山脊不足 " + ridgeMarginDeg + "°"];
  if (altitude < slot.minimumAltitude) return ["blocked", "低于拍摄下限 " + slot.minimumAltitude + "°"];
  if (spot.isWater) return ["poor", "水域仅供参考"];
  const sample = slot.samples.find((s) => s.start <= time && time < s.end);
  if (!sample) return ["unknown", "缺少评分时片"];
  if (sample.state === "hidden") return ["blocked", sample.reason];
  if (sample.state === "weather") return ["poor", sample.reason];
  if (sample.state === "missing" || sample.state === "reference") return ["unknown", sample.reason];
  if (ridge === null) return ["unknown", "地形未核验"];
  if (slot.quality.missing.length) return ["unknown", "缺报 · " + slot.quality.missing.join("、")];
  if (!slot.clear) return ["poor", "天气不宜"];
  const window = spot.windows.find(
    (w) => w.target === slot.track && Date.parse(w.start) <= time && time < Date.parse(w.end),
  );
  if (!window) {
    if ((sample.score ?? 0) < 55) return ["poor", "时片不足 55 分"];
    return ["usable", "窗口外可拍"];
  }
  if (window.tier === "fair") return ["usable", "可尝试拍摄"];
  if (window.tier === "short") return ["usable", "可短拍 · 缺 " + window.shortfallMinutes + " 分钟"];
  if (window.start !== spot.recommendedStart) return ["usable", "备选可拍"];
  return ["best", window.shortfallMinutes ? "弹性推荐 · 缺 " + window.shortfallMinutes + " 分钟" : "推荐可拍"];
}

export function buildSightlineTimeline(spot: CandidateSpot) {
  const observer = new Observer(spot.lat, spot.lon, 0);
  const step = 5 * 60000;
  const frames = spot.timeline.flatMap((slot) => {
    const start = Date.parse(slot.start),
      end = Date.parse(slot.end);
    const times = [];
    for (let t = Math.ceil(start / step) * step; t < end; t += step) times.push(t);
    if (!times.length && start < end) times.push((start + end) / 2);
    return times.map((time) => {
      const date = new Date(time);
      const { altitude, azimuth } = trackPosition(slot.track, date, observer);
      const ridge = horizonAt(spot.horizonDeg, azimuth);
      const [state, reason] = assess(spot, slot, time, altitude, ridge);
      const { altitude: moonAlt, azimuth: moonAz } = moonPosition(date, observer);
      const moonRidge = horizonAt(spot.horizonDeg, moonAz);
      return {
        time,
        score:
          state === "down" || state === "blocked"
            ? null
            : (slot.samples.find((s) => s.start <= time && time < s.end)?.score ?? null),
        slot,
        target: slot.target,
        altitude,
        azimuth,
        ridge,
        state,
        reason,
        moonAz,
        moonAlt,
        moonUp: moonAlt > (moonRidge ?? 0),
        illumination: Math.round(moonFraction(date) * 100),
      };
    });
  });
  const mid = (Date.parse(spot.scoreStart ?? "") + Date.parse(spot.scoreEnd ?? "")) / 2;
  const preferred = Number.isFinite(mid)
    ? frames.reduce((i, f, j) => (Math.abs(f.time - mid) < Math.abs(frames[i].time - mid) ? j : i), 0)
    : frames.reduce((i, f, j) => (f.altitude > frames[i].altitude ? j : i), 0);
  // Split at target, status and time boundaries. Never sweep through a blocked gap.
  const runs: { first: number; last: number }[] = [];
  frames.forEach((frame, i) => {
    const prev = frames[i - 1];
    if (
      !prev ||
      frame.target !== prev.target ||
      frame.state !== prev.state ||
      frame.time - prev.time > step ||
      Math.abs(normalizeDeg(frame.azimuth - prev.azimuth + 180) - 180) > 30
    )
      runs.push({ first: i, last: i });
    else runs[runs.length - 1].last = i;
  });
  return { frames, preferred, runs };
}

export type SightlineTimeline = ReturnType<typeof buildSightlineTimeline>;

// Only trace the contiguous arc for a single object. A single sample is a ray.
export function buildTargetSector(
  spot: CandidateSpot,
  radiusKm: number,
  samples: Bearing[] = spot.timeline,
): TargetAzimuthSector | null {
  const visible = (s: Bearing) => Number.isFinite(s.azimuth) && Number.isFinite(s.altitude) && s.altitude > 0;
  const first = samples.findIndex(visible);
  if (first < 0) return null;
  const best = samples[first];
  let peakAz = normalizeDeg(best.azimuth);
  let peakAlt = best.altitude;
  const label = spot.targetPlan?.name ?? best.target;
  const unwrapped = [peakAz];
  for (const s of samples.slice(first + 1)) {
    if (!visible(s) || s.target !== best.target) break;
    const prev = unwrapped[unwrapped.length - 1];
    unwrapped.push(prev + normalizeDeg(s.azimuth - prev + 180) - 180);
    if (s.altitude > peakAlt) {
      peakAlt = s.altitude;
      peakAz = normalizeDeg(s.azimuth);
    }
  }
  const minAz = Math.min(...unwrapped),
    maxAz = Math.max(...unwrapped);
  const origin: [number, number] = [spot.lat, spot.lon];
  const polygon: [number, number][] = [origin];
  const step = 4;
  for (let az = minAz; az < maxAz; az += step) {
    const pt = destinationPoint(spot.lat, spot.lon, normalizeDeg(az), radiusKm);
    polygon.push([pt.lat, pt.lon]);
  }
  const endPt = destinationPoint(spot.lat, spot.lon, normalizeDeg(maxAz), radiusKm);
  polygon.push([endPt.lat, endPt.lon]);
  polygon.push(origin);

  const peakPt = destinationPoint(spot.lat, spot.lon, peakAz, radiusKm);
  const labelPt = destinationPoint(spot.lat, spot.lon, peakAz, radiusKm * 1.08);

  return {
    label,
    startAz: normalizeDeg(Math.round(unwrapped[0])),
    endAz: normalizeDeg(Math.round(unwrapped[unwrapped.length - 1])),
    peakAz: normalizeDeg(Math.round(peakAz)),
    peakAlt,
    polygon,
    peakLine: [origin, [peakPt.lat, peakPt.lon]],
    labelPoint: [labelPt.lat, labelPt.lon],
  };
}

/**
 * Build a fixed-radius 360-degree azimuth color ring from the elevation profile
 * in `spot.horizonDeg`, segmented by obstruction severity (5°+ moderate, 10°+ high).
 */
export function buildTerrainRing(
  spot: CandidateSpot,
  radiusKm: number,
): TerrainRingOverlay | null {
  const profile = spot.horizonDeg;
  if (!Array.isArray(profile) || profile.length < 12) return null;

  const n = profile.length;
  const stepDeg = 360 / n;
  let maxAngleDeg = 0;
  let maxBearingDeg = 0;

  const ringPoint = (bearing: number): [number, number] => {
    const pt = destinationPoint(spot.lat, spot.lon, normalizeDeg(bearing), radiusKm);
    return [pt.lat, pt.lon];
  };

  const runs: { severity: TerrainRingSeverity; indices: number[] }[] = [];
  for (let i = 0; i < n; i++) {
    const angle = Math.max(0, Number(profile[i]) || 0);
    const bearing = i * stepDeg;
    if (angle > maxAngleDeg) {
      maxAngleDeg = angle;
      maxBearingDeg = bearing;
    }

    const severity: TerrainRingSeverity | null = angle >= 10 ? "high" : angle >= 5 ? "moderate" : null;
    if (!severity) continue;

    const prev = runs[runs.length - 1];
    if (prev && prev.severity === severity && prev.indices[prev.indices.length - 1] === i - 1) {
      prev.indices.push(i);
    } else {
      runs.push({ severity, indices: [i] });
    }
  }

  if (
    runs.length >= 2 &&
    runs[0].indices[0] === 0 &&
    runs[runs.length - 1].indices[runs[runs.length - 1].indices.length - 1] === n - 1 &&
    runs[0].severity === runs[runs.length - 1].severity
  ) {
    runs[runs.length - 1].indices.push(...runs.shift()!.indices);
  }

  const arcs: TerrainRingArc[] = runs.map(({ severity, indices }) => {
    if (indices.length === n) {
      const full = indices.map((i) => ringPoint(i * stepDeg));
      full.push(full[0]);
      return { severity, points: full };
    }
    const points: [number, number][] = [
      ringPoint((indices[0] - 0.5) * stepDeg),
      ...indices.map((i) => ringPoint(i * stepDeg)),
      ringPoint((indices[indices.length - 1] + 0.5) * stepDeg),
    ];
    return { severity, points };
  });

  const labelPt = destinationPoint(spot.lat, spot.lon, maxBearingDeg, radiusKm * 1.12);

  return {
    radiusKm,
    maxAngleDeg: Math.round(maxAngleDeg * 10) / 10,
    maxBearingDeg: Math.round(maxBearingDeg),
    maxDirectionLabel: compassLabel(maxBearingDeg),
    arcs,
    labelPoint: [labelPt.lat, labelPt.lon],
  };
}
