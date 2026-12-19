import { Observer } from "astronomy-engine";
import SunCalc from "suncalc";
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

export interface TerrainContourOverlay {
  maxAngleDeg: number;
  maxBearingDeg: number;
  maxDirectionLabel: string;
  polygon: [number, number][];
  highBlocks: [number, number][][];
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
  if (slot.quality.missing.length) return ["unknown", "缺报 · " + slot.quality.missing.join("、")];
  if (!slot.clear) return ["poor", (slot.precipProb ?? 0) >= 25 ? "降水风险" : "有效云量过高"];
  if ((slot.quality.confidence ?? 0) < 40) return ["unknown", "预报可信度不足"];
  if (spot.status !== "ready") return ["poor", spot.reason || "暂无可靠窗口"];
  const best = time >= Date.parse(spot.recommendedStart ?? "") && time < Date.parse(spot.recommendedEnd ?? "");
  if (
    !best &&
    !spot.windows.some((w) => w.score >= 52 && Date.parse(w.start) <= time && time < Date.parse(w.end))
  )
    return ["poor", "不在抵达后的可用窗口"];
  if (ridge === null) return ["unknown", best ? "推荐时段 · 地形未核验" : "地形未核验"];
  return best ? ["best", "推荐可拍"] : ["usable", "备选可拍"];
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
      const moon = SunCalc.getMoonPosition(date, spot.lat, spot.lon);
      const moonAlt = (moon.altitude * 180) / Math.PI;
      const moonAz = normalizeDeg((moon.azimuth * 180) / Math.PI + 180);
      const moonRidge = horizonAt(spot.horizonDeg, moonAz);
      return {
        time,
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
        illumination: Math.round(SunCalc.getMoonIllumination(date).fraction * 100),
      };
    });
  });
  const mid = (Date.parse(spot.recommendedStart ?? "") + Date.parse(spot.recommendedEnd ?? "")) / 2;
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
 * Build a 360-degree radial terrain horizon obstruction contour from
 * the 72-bearing (5-degree step) elevation profile in `spot.horizonDeg`.
 * Larger radial extension = higher mountain ridge obstruction in that direction.
 */
export function buildTerrainContour(
  spot: CandidateSpot,
  maxRadiusKm: number,
  maxScaleDeg = 30,
): TerrainContourOverlay | null {
  const profile = spot.horizonDeg;
  if (!Array.isArray(profile) || profile.length < 12) return null;

  const stepDeg = 360 / profile.length;
  let maxAngleDeg = 0;
  let maxBearingDeg = 0;

  const polygon: [number, number][] = [];
  const highBlocks: [number, number][][] = [];
  let currentBlock: [number, number][] = [];

  for (let i = 0; i < profile.length; i++) {
    const angle = Math.max(0, Number(profile[i]) || 0);
    const bearing = i * stepDeg;
    if (angle > maxAngleDeg) {
      maxAngleDeg = angle;
      maxBearingDeg = bearing;
    }

    const ratio = 0.16 + (0.84 * Math.min(angle, maxScaleDeg)) / maxScaleDeg;
    const pt = destinationPoint(spot.lat, spot.lon, bearing, maxRadiusKm * ratio);
    const coord: [number, number] = [pt.lat, pt.lon];
    polygon.push(coord);

    if (angle >= 10) {
      currentBlock.push(coord);
    } else if (currentBlock.length > 0) {
      highBlocks.push(currentBlock);
      currentBlock = [];
    }
  }
  if (currentBlock.length) {
    if (currentBlock.length === profile.length) currentBlock.push(polygon[0]);
    else if (profile[0] >= 10) currentBlock.push(...highBlocks.shift()!);
    highBlocks.push(currentBlock);
  }
  // An isolated high sample covers half a bearing step on either side.
  for (const block of highBlocks) {
    if (block.length !== 1) continue;
    const i = polygon.indexOf(block[0]);
    const radius = maxRadiusKm * (0.16 + (0.84 * Math.min(profile[i], maxScaleDeg)) / maxScaleDeg);
    const edge = (offset: number): [number, number] => {
      const pt = destinationPoint(spot.lat, spot.lon, (i + offset) * stepDeg, radius);
      return [pt.lat, pt.lon];
    };
    block.unshift(edge(-0.5));
    block.push(edge(0.5));
  }

  const labelRatio = 0.16 + (0.84 * Math.min(Math.max(maxAngleDeg, 8), maxScaleDeg)) / maxScaleDeg;
  const labelPt = destinationPoint(spot.lat, spot.lon, maxBearingDeg, maxRadiusKm * labelRatio * 1.06);

  return {
    maxAngleDeg: Math.round(maxAngleDeg * 10) / 10,
    maxBearingDeg: Math.round(maxBearingDeg),
    maxDirectionLabel: compassLabel(maxBearingDeg),
    polygon,
    highBlocks,
    labelPoint: [labelPt.lat, labelPt.lon],
  };
}
