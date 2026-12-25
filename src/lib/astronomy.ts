import { TZDate } from "@date-fns/tz";
import {
  Body, Equator, EquatorFromVector, Illumination, MoonPhase, Observer,
  Refraction, RotateVector, Rotation_EQJ_EQD, SearchAltitude, SearchMoonPhase,
  SearchRiseSet, SiderealTime, Spherical, VectorFromSphere,
} from "astronomy-engine";
import { isAstronomicalNight, shiftDate } from "./observingDate";
import { memoizeSync } from "./cache";
import type { MoonInfo, SkyTarget, TwilightWindow } from "./types";
import { clamp, round1 } from "./utils";

const PHASE_NAMES: Array<{ max: number; cn: string; en: string }> = [
  { max: 0.03, cn: "新月", en: "NEW MOON" },
  { max: 0.22, cn: "蛾眉月", en: "WAXING CRESCENT" },
  { max: 0.28, cn: "上弦月", en: "FIRST QUARTER" },
  { max: 0.47, cn: "盈凸月", en: "WAXING GIBBOUS" },
  { max: 0.53, cn: "满月", en: "FULL MOON" },
  { max: 0.72, cn: "亏凸月", en: "WANING GIBBOUS" },
  { max: 0.78, cn: "下弦月", en: "LAST QUARTER" },
  { max: 0.97, cn: "残月", en: "WANING CRESCENT" },
  { max: 1.01, cn: "新月", en: "NEW MOON" },
];

export const GALACTIC_CENTER = { raHours: 17.761, decDeg: -29.008 };

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const HOUR2RAD = Math.PI / 12;
const SIDEREAL_HOURS_PER_MS = 1.002737909350795 / 3_600_000;

const eqjEqdByDay = new Map<number, ReturnType<typeof Rotation_EQJ_EQD>>();
const gmstByDay = new Map<number, number>();
const catalogEquatorByKey = new Map<string, { ra: number; dec: number; sinDec: number; cosDec: number }>();

function gmstHours(ms: number): number {
  const day = Math.floor(ms / 86_400_000);
  const midMs = (day + 0.5) * 86_400_000;
  let base = gmstByDay.get(day);
  if (base === undefined) {
    if (gmstByDay.size >= 64) gmstByDay.clear();
    base = SiderealTime(new Date(midMs));
    gmstByDay.set(day, base);
  }
  return base + (ms - midMs) * SIDEREAL_HOURS_PER_MS;
}

function catalogEquatorEntry(date: Date, raHours: number, decDeg: number) {
  const day = Math.floor(date.getTime() / 86_400_000);
  const key = `${day}:${raHours}:${decDeg}`;
  let entry = catalogEquatorByKey.get(key);
  if (!entry) {
    if (catalogEquatorByKey.size >= 2048) catalogEquatorByKey.clear();
    const midDay = new Date((day + 0.5) * 86_400_000);
    let rot = eqjEqdByDay.get(day);
    if (!rot) {
      if (eqjEqdByDay.size >= 64) eqjEqdByDay.clear();
      rot = Rotation_EQJ_EQD(midDay);
      eqjEqdByDay.set(day, rot);
    }
    const vector = VectorFromSphere(new Spherical(decDeg, 15 * raHours, 1), midDay);
    const eq = EquatorFromVector(RotateVector(rot, vector));
    const decRad = eq.dec * DEG2RAD;
    entry = { ra: eq.ra, dec: eq.dec, sinDec: Math.sin(decRad), cosDec: Math.cos(decRad) };
    catalogEquatorByKey.set(key, entry);
  }
  return entry;
}

// OpenNGC coordinates are J2000. Horizon and local sidereal time use the
// true equator and equinox of the observation date (precession and nutation).
export function catalogEquator(date: Date, raHours: number, decDeg: number) {
  const { ra, dec } = catalogEquatorEntry(date, raHours, decDeg);
  return { ra, dec };
}

export function fastHorizon(
  date: Date,
  observer: Observer,
  ra: number,
  dec: number,
  sinDec?: number,
  cosDec?: number,
) {
  const latRad = observer.latitude * DEG2RAD;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sDec = sinDec ?? Math.sin(dec * DEG2RAD);
  const cDec = cosDec ?? Math.cos(dec * DEG2RAD);
  const haRad = (gmstHours(date.getTime()) + observer.longitude / 15 - ra) * HOUR2RAD;
  const cosHa = Math.cos(haRad);
  const sinHa = Math.sin(haRad);
  const pz = sinLat * sDec + cosLat * cDec * cosHa;
  const pn = cosLat * sDec - sinLat * cDec * cosHa;
  const pw = cDec * sinHa;
  const proj = Math.hypot(pn, pw);
  let azimuth = 0;
  if (proj > 0) {
    azimuth = -RAD2DEG * Math.atan2(pw, pn);
    if (azimuth < 0) azimuth += 360;
  }
  const rawAlt = 90 - RAD2DEG * Math.atan2(proj, pz);
  const altitude = rawAlt + Refraction("normal", rawAlt);
  return { altitude, azimuth };
}

export function catalogPosition(date: Date, observer: Observer, raHours: number, decDeg: number) {
  const eq = catalogEquatorEntry(date, raHours, decDeg);
  return fastHorizon(date, observer, eq.ra, eq.dec, eq.sinDec, eq.cosDec);
}

function computeMilkyWayCore(observer: Observer, start: number, end: number) {
  const { raHours, decDeg } = GALACTIC_CENTER;
  const altitude = nightAltitude(start, end, (t) =>
    catalogPosition(new Date(t), observer, raHours, decDeg).altitude,
  );
  if (!altitude) return { milkyWayStatus: "无天文暗夜", milkyWayPeakAlt: null };
  const peakAlt = altitude.peak;
  let status = "银心位于地平线以下";
  if (peakAlt >= 25) status = `银心高悬 · 最佳拍摄高度 ${Math.round(peakAlt)}°`;
  else if (peakAlt >= 10) status = `银心低空可见 · 最高仰角 ${Math.round(peakAlt)}°`;
  else if (peakAlt >= 0) status = `银心贴近地平线 · 最高 ${Math.round(peakAlt)}°`;

  return { milkyWayStatus: status, milkyWayPeakAlt: peakAlt };
}

export type Interval = { start: number; end: number };

// Locate threshold crossings to within one second, including split moonless windows.
export function intervals(start: number, end: number, inside: (t: number) => boolean, step = 300000) {
  const ranges: Interval[] = [];
  let left = inside(start) ? start : null;
  for (let t = start; t < end; t += step) {
    let lo = t,
      hi = Math.min(t + step, end);
    if (inside(hi) === (left !== null)) continue;
    while (hi - lo > 1000) {
      const mid = Math.floor((hi + lo) / 2);
      if (inside(mid) === (left !== null)) lo = mid;
      else hi = mid;
    }
    if (left === null) left = hi;
    else {
      ranges.push({ start: left, end: hi });
      left = null;
    }
  }
  if (left !== null && left < end) ranges.push({ start: left, end });
  return ranges;
}

const moonFractionByBucket = new Map<number, number>();

// Apparent lunar center in degrees, with azimuth measured clockwise from north.
export function moonPosition(date: Date, observer: Observer) {
  const eq = Equator(Body.Moon, date, observer, true, true);
  return fastHorizon(date, observer, eq.ra, eq.dec);
}

export function moonFraction(date: Date) {
  const bucket = Math.round(date.getTime() / 300_000);
  let frac = moonFractionByBucket.get(bucket);
  if (frac === undefined) {
    if (moonFractionByBucket.size >= 1024) moonFractionByBucket.clear();
    frac = Illumination(Body.Moon, new Date(bucket * 300_000)).phase_fraction;
    moonFractionByBucket.set(bucket, frac);
  }
  return frac;
}

// Include both twilight boundaries. The maximum can occur at either one,
// even when there is no meridian transit during the night.
export function nightAltitude(start: number, end: number, altitude: (time: number) => number) {
  if (end <= start) return null;
  const steps = Math.ceil((end - start) / 600000);
  const step = (end - start) / steps;
  let peak = -Infinity, time = start, sum = 0;
  function sample(t: number) {
    const alt = altitude(t);
    if (alt > peak) {
      peak = alt;
      time = t;
    }
    return alt;
  }
  for (let i = 0; i <= steps; i++) {
    const alt = sample(start + i * step);
    sum += i === 0 || i === steps ? alt / 2 : alt;
  }
  const until = Math.min(time + step, end);
  for (let t = Math.max(start, time - step); t < until; t += 60000) sample(t);
  return { peak: round1(peak), time: new Date(time).toISOString(), average: round1(sum / steps) };
}

// Rise/set use the upper limb and standard refraction over an unobstructed horizon.
// Local noon to next noon can span 23 or 25 hours across a DST change.
export function bodyRiseSet(body: Body, observer: Observer, start: number, end: number) {
  const event = (direction: 1 | -1) => {
    const time = SearchRiseSet(body, observer, direction, new Date(start), (end - start) / 86400000);
    return time && +time.date < end ? time.date.toISOString() : null;
  };
  return { riseTime: event(1), setTime: event(-1) };
}

function solarEvents(observer: Observer, start: number, end: number) {
  const { riseTime, setTime } = bodyRiseSet(Body.Sun, observer, start, end);
  // Twilight uses the geometric center of the Sun, without refraction.
  const crossing = (direction: 1 | -1, altitude: number) =>
    SearchAltitude(Body.Sun, observer, direction, new Date(start), (end - start) / 86400000, altitude)?.date;
  const dusk = crossing(-1, -18);
  const dawn = crossing(1, -18);
  // Near the poles a window can start or finish in darkness, or span both boundaries.
  const ranges: Interval[] = [];
  if (isAstronomicalNight(new Date(start), observer)) {
    ranges.push({ start, end: dawn ? +dawn : end });
  }
  if (dusk) ranges.push({ start: +dusk, end: dawn && dawn > dusk ? +dawn : end });
  return {
    dark: ranges.filter((r) => r.end > r.start).sort((a, b) => b.end - b.start - (a.end - a.start))[0],
    sunset: setTime,
    sunrise: riseTime,
    dusk: crossing(-1, -6)?.toISOString() ?? null,
    nauticalDusk: crossing(-1, -12)?.toISOString() ?? null,
    astronomicalDusk: dusk?.toISOString() ?? null,
    astronomicalDawn: dawn?.toISOString() ?? null,
  };
}

const astronomyCache = memoizeSync<ReturnType<typeof computeAstronomyUncached>>(512);

export function computeAstronomy(lat: number, lon: number, noon: TZDate) {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)},${+noon},${noon.timeZone ?? ""}`;
  return astronomyCache(key, () => computeAstronomyUncached(lat, lon, noon));
}

function computeAstronomyUncached(lat: number, lon: number, noon: TZDate) {
  const tomorrow = shiftDate(noon, 1);
  const observer = new Observer(lat, lon, 0);
  const { dark, ...solar } = solarEvents(observer, +noon, +tomorrow);
  const start = dark?.start ?? +noon,
    end = dark?.end ?? +noon;
  const astroDusk = new Date(start),
    astroDawn = new Date(end);
  const darkHours = round1((end - start) / 3600000);
  const now = new Date(dark ? (start + end) / 2 : (+noon + +tomorrow) / 2);
  const phase = MoonPhase(now) / 360;
  const fraction = moonFraction(now);
  const newMoon = SearchMoonPhase(0, now, -32);
  const moonPosNow = moonPosition(now, observer);
  const moonAlt = (t: number) => moonPosition(new Date(t), observer).altitude;
  const moonless = intervals(start, end, (t) => moonAlt(t) < -2);
  const longest = [...moonless].sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  const phaseEntry = PHASE_NAMES.find((p) => phase <= p.max) ?? PHASE_NAMES[0];
  const altitude = nightAltitude(start, end, moonAlt);
  const moonlessRatio = moonless.reduce((sum, r) => sum + r.end - r.start, 0) / Math.max(1, end - start);
  // Compute moon interference score (100 = ideal dark sky, 0 = full moon high overhead all night)
  let interferenceScore = 100;
  if (altitude && altitude.peak > 0) {
    const altFactor = clamp(altitude.peak / 60, 0.15, 1);
    const durationFactor = 1 - moonlessRatio;
    const penalty = fraction * 85 * altFactor * (0.35 + 0.65 * durationFactor);
    interferenceScore = Math.round(clamp(100 - penalty, 8, 100));
  }

  const moonlessWindow = !dark
    ? "无天文暗夜"
    : moonlessRatio === 1
      ? "全夜无月"
      : longest
        ? "部分时段无月"
        : "无完整无月时段";
  const { riseTime, setTime } = bodyRiseSet(Body.Moon, observer, +noon, +tomorrow);

  const moon: MoonInfo = {
    referenceTime: now.toISOString(),
    fraction,
    illuminationPct: Math.round(fraction * 100),
    phase,
    phaseNameCn: phaseEntry.cn,
    phaseNameEn: phaseEntry.en,
    ageDays: newMoon ? round1((+now - +newMoon.date) / 86400000) : null,
    altitudeDeg: round1(moonPosNow.altitude),
    azimuthDeg: round1(moonPosNow.azimuth) % 360,
    nightMaxAltitudeDeg: altitude?.peak ?? null,
    nightAvgAltitudeDeg: altitude?.average ?? null,
    moonrise: riseTime,
    moonset: setTime,
    moonlessStart: longest ? new Date(longest.start).toISOString() : null,
    moonlessEnd: longest ? new Date(longest.end).toISOString() : null,
    moonlessWindow,
    moonlessFraction: moonlessRatio,
    interferenceScore,
  };

  const twilight: TwilightWindow = {
    ...solar,
    darkHours,
    ...computeMilkyWayCore(observer, start, end),
  };

  return {
    moon,
    twilight,
    moonless,
    nightStart: astroDusk,
    nightEnd: astroDawn,
    recommendedTargets: getSeasonalTargets(noon.getMonth() + 1),
  };
}

function getSeasonalTargets(month: number): SkyTarget[] {
  // Northern winter (Nov-Feb)
  if (month >= 11 || month <= 2) {
    return [
      {
        code: "M42",
        name: "猎户座大星云",
        type: "发射星云",
        constellation: "猎户座",
        magnitude: "4.0m",
        bestWindow: "21:00–02:00",
        note: "双筒及肉眼可见核心，冬季深空首选",
      },
      {
        code: "M45",
        name: "昴星团 (七姊妹)",
        type: "疏散星团",
        constellation: "金牛座",
        magnitude: "1.6m",
        bestWindow: "20:00–01:30",
        note: "高透明度下可拍摄蓝色反射星云",
      },
      {
        code: "M31",
        name: "仙女座大星系",
        type: "螺旋星系",
        constellation: "仙女座",
        magnitude: "3.4m",
        bestWindow: "19:30–23:30",
        note: "Bortle ≤ 4 区域肉眼清晰可见纺锤雾斑",
      },
      {
        code: "NGC 2244",
        name: "玫瑰星云",
        type: "发射星云",
        constellation: "麒麟座",
        magnitude: "4.8m",
        bestWindow: "22:00–03:00",
        note: "适合长焦摄影与 H-alpha 窄带观测",
      },
    ];
  }
  // Northern spring (Mar-May)
  if (month >= 3 && month <= 5) {
    return [
      {
        code: "M81/M82",
        name: "波德星系 & 雪茄星系",
        type: "星系对",
        constellation: "大熊座",
        magnitude: "6.9m",
        bestWindow: "21:00–03:00",
        note: "春夜高仰角经典双星系目标",
      },
      {
        code: "M51",
        name: "涡状星系",
        type: "螺旋星系",
        constellation: "猎犬座",
        magnitude: "8.4m",
        bestWindow: "22:00–04:00",
        note: "需 Bortle ≤ 4 暗夜环境观察旋臂结构",
      },
      {
        code: "M44",
        name: "鬼星团 (蜂巢星团)",
        type: "疏散星团",
        constellation: "巨蟹座",
        magnitude: "3.7m",
        bestWindow: "20:00–01:00",
        note: "肉眼与双筒望远镜绝佳目标",
      },
      {
        code: "M104",
        name: "草帽星系",
        type: "螺旋星系",
        constellation: "室女座",
        magnitude: "8.0m",
        bestWindow: "23:00–03:30",
        note: "低空透明度要求高，建议高海拔观测",
      },
    ];
  }
  // Northern summer (Jun-Aug)
  if (month >= 6 && month <= 8) {
    return [
      {
        code: "Sgr A*",
        name: "夏季银河核心",
        type: "银心结构",
        constellation: "人马座",
        magnitude: "—",
        bestWindow: "22:00–03:00",
        note: "Bortle ≤ 3 可见完整暗尘埃带与拱桥",
      },
      {
        code: "M8/M20",
        name: "礁湖星云 & 三叶星云",
        type: "发射星云",
        constellation: "人马座",
        magnitude: "6.0m",
        bestWindow: "22:30–02:30",
        note: "银心亮星云组合，中焦摄影极佳",
      },
      {
        code: "M13",
        name: "武仙座球状星团",
        type: "球状星团",
        constellation: "武仙座",
        magnitude: "5.8m",
        bestWindow: "21:30–03:30",
        note: "北天最壮观的球状星团之一",
      },
      {
        code: "NGC 7000",
        name: "北美洲星云",
        type: "发射星云",
        constellation: "天鹅座",
        magnitude: "4.0m",
        bestWindow: "22:00–04:00",
        note: "天顶高仰角，视宁度与透明度收益大",
      },
    ];
  }
  // Northern autumn (Sep-Oct)
  return [
    {
      code: "M31",
      name: "仙女座大星系",
      type: "螺旋星系",
      constellation: "仙女座",
      magnitude: "3.4m",
      bestWindow: "20:30–03:00",
      note: "秋夜过天顶，全年最佳观测期",
    },
    {
      code: "M33",
      name: "三角座星系",
      type: "螺旋星系",
      constellation: "三角座",
      magnitude: "5.7m",
      bestWindow: "21:30–03:30",
      note: "面亮度低，极度依赖低光害与高透明度",
    },
    {
      code: "NGC 869/884",
      name: "英仙座双星团",
      type: "疏散星团",
      constellation: "英仙座",
      magnitude: "3.7m",
      bestWindow: "21:00–04:00",
      note: "双筒镜下璀璨夺目",
    },
    {
      code: "M27",
      name: "哑铃星云",
      type: "行星状星云",
      constellation: "狐狸座",
      magnitude: "7.5m",
      bestWindow: "20:00–00:30",
      note: "明亮的行星状星云，适合中小口径望远镜",
    },
  ];
}
