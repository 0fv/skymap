import { Body, Equator, Observer, SearchHourAngle, SiderealTime } from "astronomy-engine";
import { TZDate } from "@date-fns/tz";
import {
  bodyRiseSet, catalogEquator, catalogPosition, fastHorizon, GALACTIC_CENTER,
  intervals, moonPosition, nightAltitude, type Interval,
} from "./astronomy";
import { shiftDate, zoneAt } from "./observingDate";
import type { LightPollutionInfo, SkyTargetCategory, TargetMode, TargetPlanInfo } from "./types";
import { clearsHorizon, horizonAt } from "./terrain";
import { clamp, round1 } from "./utils";
import { defaultProfile, profiles, type Profile } from "./profiles";
import { MAJOR_SHOWERS } from "./spaceWeather";
import openNgcRaw from "../data/openngc.json";

export interface CatalogTargetMeta {
  code: string;
  name: string;
  type: string;
  constellation: string;
  magnitude: string;
  sizeArcmin?: [number, number];
  paDeg?: number;
  raHours?: number;
  decDeg?: number;
  body?: Body;
  aliases?: string[];
  featured?: boolean;
}

const CURATED_TARGETS: CatalogTargetMeta[] = [
  { code: "M31", name: "仙女座大星系", type: "螺旋星系", constellation: "仙女座", magnitude: "3.4m", sizeArcmin: [178, 63], paDeg: 35, raHours: 0.712, decDeg: 41.269, featured: true },
  { code: "M42", name: "猎户座大星云", type: "发射星云", constellation: "猎户座", magnitude: "4.0m", sizeArcmin: [90, 60], raHours: 5.588, decDeg: -5.391, featured: true },
  { code: "M45", name: "昴星团 (七姊妹)", type: "疏散星团", constellation: "金牛座", magnitude: "1.6m", sizeArcmin: [110, 110], raHours: 3.791, decDeg: 24.117, featured: true },
  { code: "M33", name: "三角座星系", type: "螺旋星系", constellation: "三角座", magnitude: "5.7m", sizeArcmin: [68, 42], paDeg: 23, raHours: 1.564, decDeg: 30.66, featured: true },
  { code: "NGC 2244", name: "玫瑰星云", type: "发射星云", constellation: "麒麟座", magnitude: "4.8m", sizeArcmin: [80, 60], raHours: 6.532, decDeg: 4.948, featured: true },
  { code: "IC 434", name: "马头星云", type: "暗/发射星云", constellation: "猎户座", magnitude: "6.8m", sizeArcmin: [60, 10], raHours: 5.683, decDeg: -2.458, featured: true },
  { code: "IC 1805", name: "心脏星云", type: "发射星云", constellation: "仙后座", magnitude: "6.5m", sizeArcmin: [150, 150], raHours: 2.545, decDeg: 61.45, featured: true },
  { code: "IC 1848", name: "灵魂星云", type: "发射星云", constellation: "仙后座", magnitude: "6.5m", sizeArcmin: [150, 75], raHours: 2.855, decDeg: 60.433, featured: true },
  { code: "NGC 1499", name: "加利福尼亚星云", type: "发射星云", constellation: "英仙座", magnitude: "5.0m", sizeArcmin: [145, 40], raHours: 4.054, decDeg: 36.42, featured: true },
  { code: "IC 443", name: "水母星云", type: "超新星遗迹", constellation: "双子座", magnitude: "7.0m", sizeArcmin: [50, 40], raHours: 6.283, decDeg: 22.517, featured: true },
  { code: "M78", name: "猎户座反射星云", type: "发射星云", constellation: "猎户座", magnitude: "8.3m", sizeArcmin: [8, 6], raHours: 5.779, decDeg: 0.08, featured: true },
  { code: "M1", name: "蟹状星云", type: "超新星遗迹", constellation: "金牛座", magnitude: "8.4m", sizeArcmin: [6, 4], raHours: 5.575, decDeg: 22.015, featured: true },
  { code: "NGC 281", name: "吃豆人星云", type: "发射星云", constellation: "仙后座", magnitude: "7.4m", sizeArcmin: [35, 30], raHours: 0.881, decDeg: 56.628, featured: true },
  { code: "NGC 869/884", name: "英仙座双星团", type: "疏散星团", constellation: "英仙座", magnitude: "3.7m", sizeArcmin: [60, 30], raHours: 2.33, decDeg: 57.13, featured: true },
  { code: "M81/M82", name: "波德 & 雪茄星系", type: "星系对", constellation: "大熊座", magnitude: "6.9m", sizeArcmin: [48, 25], raHours: 9.926, decDeg: 69.065, featured: true },
  { code: "M51", name: "涡状星系", type: "螺旋星系", constellation: "猎犬座", magnitude: "8.4m", sizeArcmin: [11, 7], raHours: 13.498, decDeg: 47.195, featured: true },
  { code: "M101", name: "风车星系", type: "螺旋星系", constellation: "大熊座", magnitude: "7.9m", sizeArcmin: [28, 27], raHours: 14.053, decDeg: 54.349, featured: true },
  { code: "M44", name: "鬼星团 (蜂巢)", type: "疏散星团", constellation: "巨蟹座", magnitude: "3.7m", sizeArcmin: [95, 95], raHours: 8.673, decDeg: 19.67, featured: true },
  { code: "M104", name: "草帽星系", type: "螺旋星系", constellation: "室女座", magnitude: "8.0m", sizeArcmin: [9, 4], paDeg: 89, raHours: 12.667, decDeg: -11.623, featured: true },
  { code: "NGC 253", name: "玉夫座星系 (银币星系)", type: "螺旋星系", constellation: "玉夫座", magnitude: "7.2m", sizeArcmin: [27.5, 6.8], paDeg: 52, raHours: 0.793, decDeg: -25.288, featured: true },
  { code: "Sgr A*", name: "银河核心 (银心)", type: "银心结构", constellation: "人马座", magnitude: "—", ...GALACTIC_CENTER, featured: true },
  { code: "M8/M20", name: "礁湖 & 三叶星云", type: "发射星云", constellation: "人马座", magnitude: "6.0m", sizeArcmin: [110, 60], raHours: 18.06, decDeg: -24.38, featured: true },
  { code: "M16", name: "鹰状星云 (创生之柱)", type: "发射星云", constellation: "巨蛇座", magnitude: "6.4m", sizeArcmin: [35, 28], raHours: 18.313, decDeg: -13.783, featured: true },
  { code: "M17", name: "奥米茄星云", type: "发射星云", constellation: "人马座", magnitude: "6.0m", sizeArcmin: [46, 37], raHours: 18.346, decDeg: -16.177, featured: true },
  { code: "M13", name: "武仙座球状星团", type: "球状星团", constellation: "武仙座", magnitude: "5.8m", sizeArcmin: [20, 20], raHours: 16.695, decDeg: 36.461, featured: true },
  { code: "M57", name: "环状星云", type: "行星状星云", constellation: "天琴座", magnitude: "8.8m", sizeArcmin: [1.4, 1.0], raHours: 18.893, decDeg: 33.029, featured: true },
  { code: "M27", name: "哑铃星云", type: "行星状星云", constellation: "狐狸座", magnitude: "7.5m", sizeArcmin: [8, 5.6], raHours: 19.993, decDeg: 22.721, featured: true },
  { code: "NGC 7000", name: "北美洲星云", type: "发射星云", constellation: "天鹅座", magnitude: "4.0m", sizeArcmin: [120, 100], raHours: 20.988, decDeg: 44.33, featured: true },
  { code: "IC 5070", name: "鹈鹕星云", type: "发射星云", constellation: "天鹅座", magnitude: "8.0m", sizeArcmin: [60, 50], raHours: 20.85, decDeg: 44.367, featured: true },
  { code: "IC 1396", name: "象鼻星云", type: "发射星云", constellation: "仙王座", magnitude: "3.5m", sizeArcmin: [170, 140], raHours: 21.651, decDeg: 57.5, featured: true },
  { code: "NGC 6888", name: "新月星云", type: "发射星云", constellation: "天鹅座", magnitude: "7.4m", sizeArcmin: [20, 10], raHours: 20.201, decDeg: 38.355, featured: true },
  { code: "NGC 6992", name: "东面纱星云", type: "超新星遗迹", constellation: "天鹅座", magnitude: "7.0m", sizeArcmin: [60, 15], raHours: 20.94, decDeg: 31.72, featured: true },
  { code: "NGC 6960", name: "西面纱星云 (女巫扫帚)", type: "超新星遗迹", constellation: "天鹅座", magnitude: "7.0m", sizeArcmin: [70, 15], raHours: 20.761, decDeg: 30.717, featured: true },
  { code: "NGC 7293", name: "螺旋星云 (上帝之眼)", type: "行星状星云", constellation: "宝瓶座", magnitude: "7.6m", sizeArcmin: [16, 12], raHours: 22.494, decDeg: -20.837, featured: true },
  { code: "JUPITER", name: "木星", type: "行星", constellation: "太阳系", magnitude: "-2.5m", sizeArcmin: [0.72, 0.67], body: Body.Jupiter, featured: true },
  { code: "SATURN", name: "土星", type: "行星", constellation: "太阳系", magnitude: "0.6m", sizeArcmin: [0.3, 0.3], body: Body.Saturn, featured: true },
  { code: "MARS", name: "火星", type: "行星", constellation: "太阳系", magnitude: "-0.5m", sizeArcmin: [0.22, 0.22], body: Body.Mars, featured: true },
  { code: "VENUS", name: "金星", type: "行星", constellation: "太阳系", magnitude: "—", sizeArcmin: [0.35, 0.35], body: Body.Venus, featured: true },
  { code: "MOON", name: "月面", type: "天然卫星", constellation: "太阳系", magnitude: "-12m", sizeArcmin: [31.1, 31.1], body: Body.Moon, featured: true },
];

// Approximate catalog centers in hours of right ascension and degrees of declination.
const centers: Record<string, [number, number]> = {
  Quadrantids: [15.33, 49],
  Lyrids: [18.07, 34],
  "Eta Aquariids": [22.53, -1],
  Perseids: [3.2, 58],
  Orionids: [6.33, 16],
  Leonids: [10.13, 22],
  Geminids: [7.47, 33],
  Ursids: [14.47, 76],
};

for (const shower of MAJOR_SHOWERS) {
  const [raHours, decDeg] = centers[shower.en];
  CURATED_TARGETS.push({
    code: shower.en,
    name: shower.name,
    type: "流星雨",
    constellation: "辐射点",
    magnitude: "—",
    raHours,
    decDeg,
    featured: true,
  });
}

export const FEATURED_TARGETS: CatalogTargetMeta[] = [...CURATED_TARGETS];

type OpenNgcRow = [
  string,
  string,
  number,
  number,
  number | null,
  number,
  number,
  (string | null)?,
  (number | null)?,
  (number | null)?,
  (number | null)?,
];
const openNgc = openNgcRaw as unknown as {
  types: string[];
  constellations: string[];
  objects: OpenNgcRow[];
};

const EXTRA_SOLAR_SYSTEM: CatalogTargetMeta[] = [
  { code: "MERCURY", name: "水星", type: "行星", constellation: "太阳系", magnitude: "-0.4m", body: Body.Mercury },
  { code: "URANUS", name: "天王星", type: "行星", constellation: "太阳系", magnitude: "5.7m", body: Body.Uranus },
  { code: "NEPTUNE", name: "海王星", type: "行星", constellation: "太阳系", magnitude: "7.8m", body: Body.Neptune },
];

export const TARGET_CATALOG: CatalogTargetMeta[] = [...CURATED_TARGETS, ...EXTRA_SOLAR_SYSTEM];

function normalizeKey(raw: string): string {
  const upper = raw.trim().toUpperCase();
  const catalog = upper.match(/^(M|NGC|IC)\s*0*(\d+[A-Z]?)$/);
  if (catalog) return `${catalog[1]}${catalog[2]}`;
  return upper.replace(/\s+/g, " ");
}

const catalogMap = new Map<string, CatalogTargetMeta>();
const aliasMap = new Map<string, CatalogTargetMeta>();

function registerTarget(item: CatalogTargetMeta) {
  const upper = item.code.toUpperCase();
  catalogMap.set(upper, item);
  const compact = normalizeKey(item.code);
  if (!catalogMap.has(compact)) catalogMap.set(compact, item);
  if (item.aliases) {
    for (const alias of item.aliases) {
      const aKey = normalizeKey(alias);
      if (!aliasMap.has(aKey)) aliasMap.set(aKey, item);
    }
  }
}

for (const item of TARGET_CATALOG) registerTarget(item);

for (const row of openNgc.objects) {
  const [code, name, typeIdx, conIdx, mag, raHours, decDeg, aliasStr, majArcmin, minArcmin, paDeg] = row;
  const aliases = aliasStr ? aliasStr.split("|").filter(Boolean) : undefined;
  const sizeArcmin: [number, number] | undefined =
    typeof majArcmin === "number" && majArcmin > 0
      ? [majArcmin, typeof minArcmin === "number" && minArcmin > 0 ? minArcmin : majArcmin]
      : undefined;
  const existing = catalogMap.get(code.toUpperCase());
  if (existing) {
    if (!existing.sizeArcmin && sizeArcmin) existing.sizeArcmin = sizeArcmin;
    if (existing.paDeg == null && typeof paDeg === "number") existing.paDeg = paDeg;
    if (aliases?.length) {
      existing.aliases = existing.aliases ? [...new Set([...existing.aliases, ...aliases])] : aliases;
      for (const alias of existing.aliases) {
        const aKey = normalizeKey(alias);
        if (!aliasMap.has(aKey)) aliasMap.set(aKey, existing);
      }
    }
    continue;
  }
  const item: CatalogTargetMeta = {
    code,
    name,
    type: openNgc.types[typeIdx] ?? "深空天体",
    constellation: openNgc.constellations[conIdx] ?? "—",
    magnitude: mag !== null ? `${mag.toFixed(1)}m` : "—",
    ...(sizeArcmin ? { sizeArcmin } : {}),
    ...(typeof paDeg === "number" ? { paDeg } : {}),
    raHours,
    decDeg,
    ...(aliases?.length ? { aliases } : {}),
  };
  TARGET_CATALOG.push(item);
  registerTarget(item);
}

const rad = Math.PI / 180;
const DIRS_CN = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];

export function findCatalogTarget(code?: string | null): CatalogTargetMeta | null {
  if (!code) return null;
  const trimmed = code.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  const compact = normalizeKey(trimmed);
  return catalogMap.get(upper) ?? catalogMap.get(compact) ?? aliasMap.get(compact) ?? null;
}

function numericMag(magnitude: string): number {
  const n = Number.parseFloat(magnitude);
  return Number.isFinite(n) ? n : 99;
}

interface SearchEntry {
  item: CatalogTargetMeta;
  codeLower: string;
  codeCompact: string;
  nameLower: string;
  constellationLower: string;
  typeLower: string;
  aliasesLower: string[];
  aliasesCompact: string[];
  mag: number;
}

const searchIndex: SearchEntry[] = TARGET_CATALOG.map((item) => ({
  item,
  codeLower: item.code.toLowerCase(),
  codeCompact: normalizeKey(item.code).toLowerCase(),
  nameLower: item.name.toLowerCase(),
  constellationLower: item.constellation.toLowerCase(),
  typeLower: item.type.toLowerCase(),
  aliasesLower: item.aliases ? item.aliases.map((a) => a.toLowerCase()) : [],
  aliasesCompact: item.aliases ? item.aliases.map((a) => normalizeKey(a).toLowerCase()) : [],
  mag: numericMag(item.magnitude),
}));

export function searchCatalogTargets(query: string, limit = 50): CatalogTargetMeta[] {
  const trimmed = query.trim();
  if (!trimmed) return FEATURED_TARGETS.slice(0, limit);

  const qLower = trimmed.toLowerCase();
  const qCompact = normalizeKey(trimmed).toLowerCase();
  const scored: Array<{ item: CatalogTargetMeta; rank: number; mag: number }> = [];

  for (const entry of searchIndex) {
    let rank = -1;

    if (entry.codeLower === qLower || entry.codeCompact === qCompact) {
      rank = 0;
    } else if (
      entry.aliasesCompact.includes(qCompact) ||
      entry.aliasesLower.includes(qLower)
    ) {
      rank = 1;
    } else if (entry.codeLower.startsWith(qLower) || entry.codeCompact.startsWith(qCompact)) {
      rank = 2;
    } else if (entry.nameLower.startsWith(qLower)) {
      rank = 3;
    } else if (
      entry.nameLower.includes(qLower) ||
      entry.codeLower.includes(qLower) ||
      entry.constellationLower.includes(qLower) ||
      entry.typeLower.includes(qLower) ||
      entry.aliasesLower.some((a) => a.includes(qLower))
    ) {
      rank = entry.item.featured ? 4 : 5;
    }

    if (rank >= 0) {
      scored.push({ item: entry.item, rank, mag: entry.mag });
    }
  }

  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      Number(Boolean(b.item.featured)) - Number(Boolean(a.item.featured)) ||
      a.mag - b.mag,
  );
  return scored.slice(0, limit).map((s) => s.item);
}

export function targetCategoryInfo(
  meta: Pick<CatalogTargetMeta, "code" | "type" | "body">,
): { category: SkyTargetCategory; categoryLabel: string } {
  if (meta.type === "流星雨") return { category: "meteor", categoryLabel: "流星雨" };
  if (meta.body !== undefined) {
    return meta.body === Body.Moon
      ? { category: "lunar", categoryLabel: "月面" }
      : { category: "planet", categoryLabel: "行星" };
  }
  if (meta.code === "Sgr A*" || meta.type.includes("银心")) {
    return { category: "milkyway", categoryLabel: "银河" };
  }
  if (meta.type.includes("星系")) return { category: "galaxy", categoryLabel: "星系" };
  if (meta.type.includes("星团") || meta.type.includes("星群")) {
    return { category: "cluster", categoryLabel: "星团" };
  }
  if (meta.type.includes("行星状") || meta.type.includes("超新星")) {
    return { category: "remnant", categoryLabel: "行星状/遗迹" };
  }
  if (meta.type.includes("星云")) return { category: "nebula", categoryLabel: "星云" };
  return { category: "other", categoryLabel: "深空天体" };
}

export function recommendedModeForTarget(code?: string | null): TargetMode | null {
  const meta = findCatalogTarget(code);
  if (!meta) return null;
  if(meta.type==="流星雨")return "meteor";
  if (meta.body !== undefined) return "planetary";
  if (meta.code === "Sgr A*") return "milkyway";
  return "deepsky";
}

const planetOrigin = new Observer(0, 0, 0);
const planetEquatorCache = new Map<string, { ra: number; dec: number }>();

function targetHorizon(meta: CatalogTargetMeta, date: Date, observer: Observer) {
  if (meta.body !== undefined) {
    if (meta.body !== Body.Moon) {
      const bucket = Math.round(date.getTime() / 1_800_000);
      const key = `${meta.body}:${bucket}`;
      let eq = planetEquatorCache.get(key);
      if (!eq) {
        if (planetEquatorCache.size >= 1024) planetEquatorCache.clear();
        const raw = Equator(meta.body, new Date(bucket * 1_800_000), planetOrigin, true, true);
        eq = { ra: raw.ra, dec: raw.dec };
        planetEquatorCache.set(key, eq);
      }
      return fastHorizon(date, observer, eq.ra, eq.dec);
    }
    const eq = Equator(meta.body, date, observer, true, true);
    return fastHorizon(date, observer, eq.ra, eq.dec);
  }
  return catalogPosition(date, observer, meta.raHours!, meta.decDeg!);
}

export function trackPosition(track: string, date: Date, observer: Observer) {
  const meta = findCatalogTarget(track) ?? TARGET_CATALOG.find(t=>t.name===track);
  if (!meta) throw new Error("Unknown target "+track);
  return targetHorizon(meta, date, observer);
}

export function moonSeparationDeg(altDeg: number, azDeg: number, moon: { altitude: number; azimuth: number }) {
  const alt = altDeg * rad;
  const moonAlt = moon.altitude * rad;
  return (
    Math.acos(
      clamp(
        Math.sin(alt) * Math.sin(moonAlt) +
          Math.cos(alt) * Math.cos(moonAlt) * Math.cos((azDeg - moon.azimuth) * rad),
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

export function profileFor(mode: TargetMode, code: string): Profile {
  if (mode !== "deepsky") return defaultProfile(mode);
  const meta = findCatalogTarget(code);
  return meta && targetCategoryInfo(meta).category === "cluster" ? "cluster" : mode;
}

export function minimumAltitude(code: string) {
  return profiles[profileFor(recommendedModeForTarget(code) ?? "deepsky", code)].min;
}

export function targetVisibility(
  meta: CatalogTargetMeta, lat: number, lon: number, range: Interval, profile?: number[] | null,
) {
  const observer = new Observer(lat, lon, 0);
  return visibility(range, (date) => targetHorizon(meta, date, observer), minimumAltitude(meta.code), profile);
}

// Find the first event of each kind in the local noon-to-noon interval.
// Meridian passage and the peak altitude of a moving object need not coincide.
function targetEvents(meta: CatalogTargetMeta, observer: Observer, start: number, end: number) {
  if (meta.body !== undefined) {
    const transit = SearchHourAngle(meta.body, observer, 0, new Date(start)).time.date;
    return {
      ...bodyRiseSet(meta.body, observer, start, end),
      transitTime: +transit < end ? transit.toISOString() : null,
    };
  }

  // A fixed target crosses the horizon at hour angles ±H. Solve directly
  // to retain grazing events shorter than a map sampling interval.
  const { ra, dec } = catalogEquator(new Date((start + end) / 2), meta.raHours!, meta.decDeg!);
  const latitude = observer.latitude * rad;
  const declination = dec * rad;
  const horizon = (-34 / 60) * rad; // standard refraction for a point source
  const cosH = (Math.sin(horizon) - Math.sin(latitude) * Math.sin(declination)) /
    (Math.cos(latitude) * Math.cos(declination));
  const hourAngle = Math.abs(cosH) < 1 ? Math.acos(cosH) / rad / 15 : null;
  const localSidereal = SiderealTime(new Date(start)) + observer.longitude / 15;
  const siderealDayMs = 86_164_091;
  function crossing(angleHours: number) {
    const hours = (ra + angleHours - localSidereal + 72) % 24;
    const time = start + (hours / 24) * siderealDayMs;
    return time < end ? new Date(time).toISOString() : null;
  }
  return {
    riseTime: hourAngle == null ? null : crossing(-hourAngle),
    setTime: hourAngle == null ? null : crossing(hourAngle),
    transitTime: crossing(0),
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
  const dayEnd = +shiftDate(new TZDate(dayStart, zoneAt(params.lat, params.lon)), 1);
  const altAt = (t: number) => targetHorizon(meta, new Date(t), observer).altitude;

  const events = targetEvents(meta, observer, dayStart, dayEnd);
  const horizonState = events.riseTime || events.setTime ? "crossing" : altAt(dayStart) > 0 ? "above" : "below";
  const { nightStart: scanStart, nightEnd: scanEnd } = params;
  const peak = nightAltitude(scanStart, scanEnd, altAt);
  let minMoonSep: number | null = null;
  let sinAzSum = 0;
  let cosAzSum = 0;
  let azCount = 0;

  const minimum = minimumAltitude(meta.code);
  const stepMs = 600_000; // 10 min resolution
  for (let t = scanStart; t < scanEnd; t += stepMs) {
    const d = new Date(t);
    const pos = targetHorizon(meta, d, observer);
    if (pos.altitude >= minimum) {
      if (meta.body !== Body.Moon) {
        const moon = moonPosition(d, observer);
        const sep = moonSeparationDeg(pos.altitude, pos.azimuth, moon);
        if (moon.altitude > 0 && (minMoonSep === null || sep < minMoonSep)) minMoonSep = sep;
      }
      sinAzSum += Math.sin(pos.azimuth * rad);
      cosAzSum += Math.cos(pos.azimuth * rad);
      azCount++;
    }
  }

  const avgAz =
    azCount > 0
      ? ((Math.atan2(sinAzSum / azCount, cosAzSum / azCount) / rad) + 360) % 360
      : peak
        ? targetHorizon(meta, new Date(peak.time), observer).azimuth
        : null;
  const dirIdx = avgAz == null ? null : Math.round(avgAz / 45) % 8;
  const directionLabel = dirIdx == null ? "—" : DIRS_CN[dirIdx];
  const directionGlow = dirIdx == null ? null : params.lightPollution.directionGlow?.[dirIdx] ?? null;
  const horizonObstructionDeg = avgAz == null ? null : horizonAt(params.horizonDeg, avgAz);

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
    sizeArcmin: meta.sizeArcmin ?? null,
    paDeg: meta.paDeg ?? null,
    raDeg: meta.raHours != null ? Math.round(meta.raHours * 15 * 10000) / 10000 : null,
    decDeg: meta.decDeg ?? null,
    ...events,
    horizonState,
    transitAltitudeDeg: events.transitTime ? round1(altAt(Date.parse(events.transitTime))) : null,
    maxAltitudeDeg: peak?.peak ?? null,
    nightMaxAltitudeDeg: peak?.peak ?? null,
    nightPeakTime: peak?.time ?? null,
    minMoonSeparationDeg: minMoonSep !== null ? Math.round(minMoonSep) : null,
    avgAzimuthDeg: avgAz == null ? null : Math.round(avgAz) % 360,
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
