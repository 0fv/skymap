import { Body, Equator, Horizon, Observer } from "astronomy-engine";
import SunCalc from "suncalc";
import { intervals, type Interval } from "./astronomy";
import type { LightPollutionInfo, SkyTarget, TargetMode, TargetPlanInfo } from "./types";
import { clearsHorizon, horizonAt } from "./terrain";
import { clamp, round1 } from "./utils";
import { getUpcomingMeteorEvents } from "./spaceWeather";

export interface CatalogTargetMeta {
  code: string;
  name: string;
  type: string;
  constellation: string;
  magnitude: string;
  raHours?: number;
  decDeg?: number;
  body?: Body;
}

export const TARGET_CATALOG: CatalogTargetMeta[] = [
  { code: "M31", name: "仙女座大星系", type: "螺旋星系", constellation: "仙女座", magnitude: "3.4m", raHours: 0.712, decDeg: 41.269 },
  { code: "M42", name: "猎户座大星云", type: "发射星云", constellation: "猎户座", magnitude: "4.0m", raHours: 5.588, decDeg: -5.391 },
  { code: "M45", name: "昴星团 (七姊妹)", type: "疏散星团", constellation: "金牛座", magnitude: "1.6m", raHours: 3.791, decDeg: 24.117 },
  { code: "M33", name: "三角座星系", type: "螺旋星系", constellation: "三角座", magnitude: "5.7m", raHours: 1.564, decDeg: 30.66 },
  { code: "NGC 2244", name: "玫瑰星云", type: "发射星云", constellation: "麒麟座", magnitude: "4.8m", raHours: 6.532, decDeg: 4.948 },
  { code: "IC 434", name: "马头星云", type: "暗/发射星云", constellation: "猎户座", magnitude: "6.8m", raHours: 5.683, decDeg: -2.458 },
  { code: "IC 1805", name: "心脏星云", type: "发射星云", constellation: "仙后座", magnitude: "6.5m", raHours: 2.545, decDeg: 61.45 },
  { code: "NGC 869/884", name: "英仙座双星团", type: "疏散星团", constellation: "英仙座", magnitude: "3.7m", raHours: 2.33, decDeg: 57.13 },
  { code: "M81/M82", name: "波德 & 雪茄星系", type: "星系对", constellation: "大熊座", magnitude: "6.9m", raHours: 9.926, decDeg: 69.065 },
  { code: "M51", name: "涡状星系", type: "螺旋星系", constellation: "猎犬座", magnitude: "8.4m", raHours: 13.498, decDeg: 47.195 },
  { code: "M101", name: "风车星系", type: "螺旋星系", constellation: "大熊座", magnitude: "7.9m", raHours: 14.053, decDeg: 54.349 },
  { code: "M44", name: "鬼星团 (蜂巢)", type: "疏散星团", constellation: "巨蟹座", magnitude: "3.7m", raHours: 8.673, decDeg: 19.67 },
  { code: "M104", name: "草帽星系", type: "螺旋星系", constellation: "室女座", magnitude: "8.0m", raHours: 12.667, decDeg: -11.623 },
  { code: "Sgr A*", name: "银河核心 (银心)", type: "银心结构", constellation: "人马座", magnitude: "—", raHours: 17.761, decDeg: -29.008 },
  { code: "M8/M20", name: "礁湖 & 三叶星云", type: "发射星云", constellation: "人马座", magnitude: "6.0m", raHours: 18.06, decDeg: -24.38 },
  { code: "M16", name: "鹰状星云 (创生之柱)", type: "发射星云", constellation: "巨蛇座", magnitude: "6.4m", raHours: 18.313, decDeg: -13.783 },
  { code: "M17", name: "奥米茄星云", type: "发射星云", constellation: "人马座", magnitude: "6.0m", raHours: 18.346, decDeg: -16.177 },
  { code: "M13", name: "武仙座球状星团", type: "球状星团", constellation: "武仙座", magnitude: "5.8m", raHours: 16.695, decDeg: 36.461 },
  { code: "M57", name: "环状星云", type: "行星状星云", constellation: "天琴座", magnitude: "8.8m", raHours: 18.893, decDeg: 33.029 },
  { code: "M27", name: "哑铃星云", type: "行星状星云", constellation: "狐狸座", magnitude: "7.5m", raHours: 19.993, decDeg: 22.721 },
  { code: "NGC 7000", name: "北美洲星云", type: "发射星云", constellation: "天鹅座", magnitude: "4.0m", raHours: 20.988, decDeg: 44.33 },
  { code: "NGC 6992", name: "东面纱星云", type: "超新星遗迹", constellation: "天鹅座", magnitude: "7.0m", raHours: 20.94, decDeg: 31.72 },
  { code: "JUPITER", name: "木星", type: "行星", constellation: "太阳系", magnitude: "-2.5m", body: Body.Jupiter },
  { code: "SATURN", name: "土星", type: "行星", constellation: "太阳系", magnitude: "0.6m", body: Body.Saturn },
  { code: "MARS", name: "火星", type: "行星", constellation: "太阳系", magnitude: "-0.5m", body: Body.Mars },
  { code: "MOON", name: "月面", type: "天然卫星", constellation: "太阳系", magnitude: "-12m", body: Body.Moon },
];

const catalogMap = new Map(TARGET_CATALOG.map((t) => [t.code.toUpperCase(), t]));

// Approximate catalog centers in hours of right ascension and degrees of declination.
const centers: Record<string, [number, number]> = {
  ...Object.fromEntries(
    TARGET_CATALOG.filter((t) => t.raHours !== undefined && t.decDeg !== undefined).map((t) => [
      t.code,
      [t.raHours!, t.decDeg!] as [number, number],
    ]),
  ),
  Quadrantids: [15.33, 49],
  Lyrids: [18.07, 34],
  "Eta Aquariids": [22.53, -1],
  Perseids: [3.2, 58],
  Orionids: [6.33, 16],
  Leonids: [10.13, 22],
  Geminids: [7.47, 33],
  Ursids: [14.47, 76],
};

const bodies = [
  [Body.Jupiter, "木星"],
  [Body.Saturn, "土星"],
  [Body.Mars, "火星"],
  [Body.Venus, "金星"],
  [Body.Moon, "月面"],
] as const;

const rad = Math.PI / 180;
const DIRS_CN = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];

export function findCatalogTarget(code?: string | null): CatalogTargetMeta | null {
  if (!code) return null;
  return catalogMap.get(code.trim().toUpperCase()) ?? null;
}

export function recommendedModeForTarget(code?: string | null): TargetMode | null {
  const meta = findCatalogTarget(code);
  if (!meta) return null;
  if (meta.body !== undefined) return "planetary";
  if (meta.code === "Sgr A*") return "milkyway";
  return "deepsky";
}

function targetHorizon(meta: CatalogTargetMeta, date: Date, observer: Observer) {
  if (meta.body !== undefined) {
    const eq = Equator(meta.body, date, observer, true, true);
    return Horizon(date, observer, eq.ra, eq.dec);
  }
  return Horizon(date, observer, meta.raHours!, meta.decDeg!);
}

// Keep the same object for the whole slot, including when automatic selection
// changes at the next hour. Radiants use the English key in centers.
export function trackPosition(track: string, date: Date, observer: Observer) {
  const meta = findCatalogTarget(track);
  if (meta) return targetHorizon(meta, date, observer);
  const planet = bodies.find(([, name]) => name === track);
  if (planet) {
    const eq = Equator(planet[0], date, observer, true, true);
    return Horizon(date, observer, eq.ra, eq.dec);
  }
  return Horizon(date, observer, ...centers[track]);
}

function moonSeparationDeg(altDeg: number, azDeg: number, moon: { altitude: number; azimuth: number }) {
  const alt = altDeg * rad;
  return (
    Math.acos(
      clamp(
        Math.sin(alt) * Math.sin(moon.altitude) +
          Math.cos(alt) * Math.cos(moon.altitude) * Math.cos(azDeg * rad - moon.azimuth - Math.PI),
        -1,
        1,
      ),
    ) / rad
  );
}

function visibility(
  range: Interval,
  position: (date: Date) => { altitude: number; azimuth: number },
  minimum: number,
  profile?: number[] | null,
) {
  if (range.end <= range.start) return [];
  return intervals(range.start, range.end, (t) => {
    const pos = position(new Date(t));
    return clearsHorizon(pos.altitude, pos.azimuth, profile, minimum);
  }, profile ? 120_000 : 300_000);
}

function minimumAltitude(code: string) {
  return code === "Sgr A*" ? 12 : 20;
}

export function targetVisibility(
  meta: CatalogTargetMeta, lat: number, lon: number, range: Interval, profile?: number[] | null,
) {
  const observer = new Observer(lat, lon, 0);
  return visibility(range, (date) => targetHorizon(meta, date, observer), minimumAltitude(meta.code), profile);
}

export function skyAt(
  lat: number,
  lon: number,
  date: Date,
  mode: TargetMode,
  targets: SkyTarget[],
  customTargetCode?: string | null,
  profile?: number[] | null,
  range?: Interval,
) {
  const observer = new Observer(lat, lon, 0);
  const moon = SunCalc.getMoonPosition(date, lat, lon);
  const moonFrac = SunCalc.getMoonIllumination(date).fraction;
  const catalog = targets.map((t) => {
    const pos = Horizon(date, observer, ...centers[t.code]);
    const separation = moonSeparationDeg(pos.altitude, pos.azimuth, moon);
    const penalty = moon.altitude <= 0 ? 0 : Math.max(0, 1 - separation / 60) * moonFrac;
    return {
      name: t.code,
      alt: pos.altitude,
      az: pos.azimuth,
      moonSep: separation,
      weight: 1 - 0.55 * penalty,
    };
  });

  const custom = findCatalogTarget(customTargetCode);
  if (custom) {
    const pos = targetHorizon(custom, date, observer);
    const separation = custom.body === Body.Moon ? null : moonSeparationDeg(pos.altitude, pos.azimuth, moon);
    const isBrightBody = custom.body !== undefined;
    const penalty =
      isBrightBody || moon.altitude <= 0 || separation === null
        ? 0
        : Math.max(0, 1 - separation / 60) * moonFrac;
    const weight = 1 - 0.55 * penalty;
    const minRefAlt = custom.code === "Sgr A*" ? 25 : 45;
    const factor = pos.altitude <= 0 ? 0 : clamp(pos.altitude / minRefAlt, 0.1, 1) * weight;
    return {
      azimuth: pos.azimuth,
      moonAlt: moon.altitude / rad,
      moonSep: separation,
      target: custom.code,
      track: custom.code,
      minimum: minimumAltitude(custom.code),
      visible: range ? targetVisibility(custom, lat, lon, range, profile) : [],
      altitude: pos.altitude,
      factor,
      catalog,
    };
  }

  type Option = { name: string; alt: number; az: number; weight: number; body?: Body; center?: string };
  let options: Option[] = catalog;
  if (mode === "milkyway") {
    const pos = Horizon(date, observer, ...centers["Sgr A*"]);
    options = [{ name: "银心", center: "Sgr A*", alt: pos.altitude, az: pos.azimuth, weight: 1 }];
  }
  if (mode === "planetary")
    options = bodies.map(([body, name]) => {
      const eq = Equator(body, date, observer, true, true);
      const pos = Horizon(date, observer, eq.ra, eq.dec);
      return { name, body, alt: pos.altitude, az: pos.azimuth, weight: 1 };
    });
  if (mode === "meteor") {
    const event = getUpcomingMeteorEvents(date)[0];
    const pos = Horizon(date, observer, ...centers[event.en]);
    options = [
      {
        name: event.name,
        center: event.en,
        alt: pos.altitude,
        az: pos.azimuth,
        weight: clamp(1 - Math.abs(event.daysUntil) / 5, 0, 1),
      },
    ];
  }
  const minimum = mode === "milkyway" ? 12 : mode === "meteor" ? 0 : 20;
  const sorted = [...options].sort((a, b) => b.alt * b.weight - a.alt * a.weight);
  const best = sorted.find((o) => clearsHorizon(o.alt, o.az, profile, minimum)) ?? sorted[0];
  // Follow the same object throughout this hour, even when another one overtakes it.
  const track = best.center ?? best.name;
  const position = (at: Date) => trackPosition(track, at, observer);
  const factor = best.alt <= 0 ? 0 : clamp(best.alt / (mode === "milkyway" ? 25 : 45), 0.1, 1) * best.weight;
  const moonSep = best.name === "月面" ? null : moonSeparationDeg(best.alt, best.az, moon);
  return {
    azimuth: best.az,
    moonAlt: moon.altitude / rad,
    moonSep,
    target: best.name,
    track,
    minimum,
    visible: range ? visibility(range, position, minimum, profile) : [],
    altitude: best.alt,
    factor,
    catalog,
  };
}

export function computeTargetPlan(params: {
  code: string;
  lat: number;
  lon: number;
  noonMs: number;
  nightStart: number;
  nightEnd: number;
  clearIntervals: Interval[];
  observableRanges?: Interval[];
  recommended?: Interval;
  lightPollution: LightPollutionInfo;
  horizonDeg?: number[] | null;
}): TargetPlanInfo | null {
  const meta = findCatalogTarget(params.code);
  if (!meta) return null;

  const observer = new Observer(params.lat, params.lon, 0);
  const dayStart = params.noonMs;
  const dayEnd = params.noonMs + 86400_000;
  const altAt = (t: number) => targetHorizon(meta, new Date(t), observer).altitude;

  const aboveHorizon = intervals(dayStart, dayEnd, (t) => altAt(t) > 0, 300_000);
  const rise = aboveHorizon.find((r) => r.start > dayStart)?.start ?? null;
  const set = aboveHorizon.find((r) => r.end < dayEnd)?.end ?? null;

  // 1. True astronomical transit (culmination) across the full 24h observing day.
  let transitAlt = -90;
  let transitMs: number | null = null;
  const coarseStep = 300_000; // 5 min resolution
  for (let t = dayStart; t <= dayEnd; t += coarseStep) {
    const alt = altAt(t);
    if (alt > transitAlt) {
      transitAlt = alt;
      transitMs = t;
    }
  }
  if (transitMs !== null) {
    const refineStart = Math.max(dayStart, transitMs - coarseStep);
    const refineEnd = Math.min(dayEnd, transitMs + coarseStep);
    for (let t = refineStart; t <= refineEnd; t += 60_000) {
      const alt = altAt(t);
      if (alt > transitAlt) {
        transitAlt = alt;
        transitMs = t;
      }
    }
  }

  // 2. Highest altitude, moon separation, and average azimuth during astronomical dark window.
  const scanStart = params.nightEnd > params.nightStart ? params.nightStart : dayStart;
  const scanEnd = params.nightEnd > params.nightStart ? params.nightEnd : dayEnd;
  let nightMaxAlt = -90;
  let nightPeakMs: number | null = null;
  let minMoonSep: number | null = null;
  let sinAzSum = 0;
  let cosAzSum = 0;
  let azCount = 0;

  const stepMs = 600_000; // 10 min resolution
  for (let t = scanStart; t <= scanEnd; t += stepMs) {
    const d = new Date(t);
    const pos = targetHorizon(meta, d, observer);
    if (pos.altitude > nightMaxAlt) {
      nightMaxAlt = pos.altitude;
      nightPeakMs = t;
    }
    if (pos.altitude >= 15) {
      const moon = SunCalc.getMoonPosition(d, params.lat, params.lon);
      const sep = moonSeparationDeg(pos.altitude, pos.azimuth, moon);
      if (minMoonSep === null || sep < minMoonSep) minMoonSep = sep;
      sinAzSum += Math.sin(pos.azimuth * rad);
      cosAzSum += Math.cos(pos.azimuth * rad);
      azCount++;
    }
  }

  const avgAz =
    azCount > 0
      ? ((Math.atan2(sinAzSum / azCount, cosAzSum / azCount) / rad) + 360) % 360
      : nightPeakMs !== null
        ? targetHorizon(meta, new Date(nightPeakMs), observer).azimuth
        : 180;
  const dirIdx = Math.round(avgAz / 45) % 8;
  const directionLabel = DIRS_CN[dirIdx];
  const directionGlow = params.lightPollution.directionGlow?.[dirIdx] ?? null;
  const horizonObstructionDeg = horizonAt(params.horizonDeg, avgAz);

  const observableRanges = params.observableRanges ?? targetVisibility(
    meta, params.lat, params.lon, { start: params.nightStart, end: params.nightEnd }, params.horizonDeg,
  );
  const longestObs = [...observableRanges].sort((a, b) => b.end - b.start - (a.end - a.start))[0] ?? null;

  // Intersect observableRanges with clearIntervals
  const clearObsRuns: Interval[] = [];
  for (const o of observableRanges) {
    for (const c of params.clearIntervals) {
      const s = Math.max(o.start, c.start);
      const e = Math.min(o.end, c.end);
      if (e > s) {
        const prev = clearObsRuns.at(-1);
        if (prev && prev.end === s) prev.end = e;
        else clearObsRuns.push({ start: s, end: e });
      }
    }
  }
  const recommended = params.recommended;
  const clearWindow = (recommended && clearObsRuns.find((r) => r.start <= recommended.start && r.end >= recommended.end))
    ?? [...clearObsRuns].sort((a, b) => b.end - b.start - (a.end - a.start))[0] ?? null;

  return {
    code: meta.code,
    name: meta.name,
    type: meta.type,
    constellation: meta.constellation,
    magnitude: meta.magnitude,
    riseTime: rise ? new Date(rise).toISOString() : null,
    setTime: set ? new Date(set).toISOString() : null,
    transitTime: transitMs ? new Date(transitMs).toISOString() : null,
    transitAltitudeDeg: round1(transitAlt),
    maxAltitudeDeg: round1(nightMaxAlt),
    nightMaxAltitudeDeg: round1(nightMaxAlt),
    nightPeakTime: nightPeakMs ? new Date(nightPeakMs).toISOString() : null,
    minMoonSeparationDeg: meta.body !== Body.Moon && minMoonSep !== null ? Math.round(minMoonSep) : null,
    avgAzimuthDeg: Math.round(avgAz),
    directionLabel,
    directionGlow,
    horizonObstructionDeg,
    observableStart: longestObs ? new Date(longestObs.start).toISOString() : null,
    observableEnd: longestObs ? new Date(longestObs.end).toISOString() : null,
    observableHours: longestObs ? round1((longestObs.end - longestObs.start) / 3600_000) : 0,
    clearObservableStart: clearWindow ? new Date(clearWindow.start).toISOString() : null,
    clearObservableEnd: clearWindow ? new Date(clearWindow.end).toISOString() : null,
    clearObservableHours: clearWindow
      ? round1((clearWindow.end - clearWindow.start) / 3600_000)
      : 0,
  };
}
