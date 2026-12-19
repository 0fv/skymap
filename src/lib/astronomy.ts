import { TZDate } from "@date-fns/tz";
import { shiftDate } from "./observingDate";
import SunCalc from "suncalc";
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

function validIso(d: Date | undefined | null): string | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

/**
 * Compute approximate peak altitude of Galactic Center (Sgr A*: RA 17h45m40s, Dec -29°00')
 * during tonight's astronomical dark window.
 */
function computeMilkyWayCore(lat: number, lon: number, nightStart: Date, nightEnd: Date) {
  const raDeg = 266.4167;
  const decRad = (-29.0078 * Math.PI) / 180;
  const latRad = (lat * Math.PI) / 180;

  let peakAlt = -90;
  const steps = 16;
  const startMs = nightStart.getTime();
  const endMs = Math.max(startMs + 3600_000, nightEnd.getTime());

  for (let i = 0; i <= steps; i++) {
    const t = new Date(startMs + ((endMs - startMs) * i) / steps);
    // Julian date
    const jd = t.getTime() / 86400000 + 2440587.5;
    const d = jd - 2451545.0;
    // GMST in degrees
    const gmst = (280.46061837 + 360.98564736629 * d) % 360;
    const lst = (gmst + lon + 720) % 360;
    const haRad = (((lst - raDeg + 540) % 360) - 180) * (Math.PI / 180);

    const sinAlt =
      Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad);
    const altDeg = (Math.asin(clamp(sinAlt, -1, 1)) * 180) / Math.PI;
    if (altDeg > peakAlt) peakAlt = altDeg;
  }

  let status = "银心位于地平线以下";
  if (peakAlt >= 25) status = `银心高悬 · 最佳拍摄高度 ${Math.round(peakAlt)}°`;
  else if (peakAlt >= 10) status = `银心低空可见 · 最高仰角 ${Math.round(peakAlt)}°`;
  else if (peakAlt >= 0) status = `银心贴近地平线 · 最高 ${Math.round(peakAlt)}°`;

  return { milkyWayStatus: status, milkyWayPeakAlt: round1(peakAlt) };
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

export function computeAstronomy(lat: number, lon: number, noon: TZDate) {
  const tomorrow = shiftDate(noon, 1);
  const timesToday = SunCalc.getTimes(noon, lat, lon);
  const timesTomorrow = SunCalc.getTimes(tomorrow, lat, lon);
  const dark = intervals(
    +noon,
    +tomorrow,
    (t) => SunCalc.getPosition(new Date(t), lat, lon).altitude < -Math.PI / 10,
  ).sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  const start = dark?.start ?? +noon,
    end = dark?.end ?? +noon;
  const astroDusk = new Date(start),
    astroDawn = new Date(end);
  const darkHours = round1((end - start) / 3600000);
  const now = new Date((start + end) / 2);
  const illum = SunCalc.getMoonIllumination(now);
  const moonPosNow = SunCalc.getMoonPosition(now, lat, lon);
  const moonAlt = (t: number) => (SunCalc.getMoonPosition(new Date(t), lat, lon).altitude * 180) / Math.PI;
  const moonUp = intervals(+noon, +tomorrow, (t) => moonAlt(t) > 0);
  const rise = moonUp.find((r) => r.start > +noon)?.start;
  const set = moonUp.find((r) => r.end < +tomorrow)?.end;
  const moonless = intervals(start, end, (t) => moonAlt(t) < -2);
  const longest = [...moonless].sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  const phaseEntry = PHASE_NAMES.find((p) => illum.phase <= p.max) ?? PHASE_NAMES[0];

  // Sample moon altitude across tonight's astronomical dark window
  const sampleCount = 18;
  let maxAlt = -90;
  let sumAlt = 0;
  for (let i = 0; i <= sampleCount; i++) {
    const t = new Date(astroDusk.getTime() + ((astroDawn.getTime() - astroDusk.getTime()) * i) / sampleCount);
    const pos = SunCalc.getMoonPosition(t, lat, lon);
    const altDeg = (pos.altitude * 180) / Math.PI;
    if (altDeg > maxAlt) maxAlt = altDeg;
    sumAlt += altDeg;
  }
  const avgAlt = sumAlt / (sampleCount + 1);
  const moonlessRatio = moonless.reduce((sum, r) => sum + r.end - r.start, 0) / Math.max(1, end - start);
  // Compute moon interference score (100 = ideal dark sky, 0 = full moon high overhead all night)
  let interferenceScore = 100;
  if (maxAlt > 0) {
    const altFactor = clamp(maxAlt / 60, 0.15, 1);
    const durationFactor = 1 - moonlessRatio;
    const penalty = illum.fraction * 85 * altFactor * (0.35 + 0.65 * durationFactor);
    interferenceScore = Math.round(clamp(100 - penalty, 8, 100));
  }

  const moonlessWindow = !dark
    ? "无天文暗夜"
    : moonlessRatio === 1
      ? "全夜无月"
      : longest
        ? "部分时段无月"
        : "无完整无月时段";
  const mw = computeMilkyWayCore(lat, lon, astroDusk, astroDawn);

  const moon: MoonInfo = {
    fraction: round1(illum.fraction * 100) / 100,
    illuminationPct: Math.round(illum.fraction * 100),
    phase: round1(illum.phase * 1000) / 1000,
    phaseNameCn: phaseEntry.cn,
    phaseNameEn: phaseEntry.en,
    ageDays: round1(illum.phase * 29.53),
    altitudeDeg: round1((moonPosNow.altitude * 180) / Math.PI),
    azimuthDeg: round1(((moonPosNow.azimuth * 180) / Math.PI + 180) % 360),
    nightMaxAltitudeDeg: round1(maxAlt),
    nightAvgAltitudeDeg: round1(avgAlt),
    moonrise: rise ? new Date(rise).toISOString() : null,
    moonset: set ? new Date(set).toISOString() : null,
    moonlessStart: longest ? new Date(longest.start).toISOString() : null,
    moonlessEnd: longest ? new Date(longest.end).toISOString() : null,
    moonlessWindow,
    moonlessFraction: moonlessRatio,
    interferenceScore,
  };

  const twilight: TwilightWindow = {
    sunset: validIso(timesToday.sunset),
    dusk: validIso(timesToday.dusk),
    nauticalDusk: validIso(timesToday.nauticalDusk),
    astronomicalDusk: dark ? validIso(astroDusk) : null,
    astronomicalDawn: dark ? validIso(astroDawn) : null,
    sunrise: validIso(timesTomorrow.sunrise),
    darkHours,
    milkyWayStatus: dark ? mw.milkyWayStatus : "无天文暗夜",
    milkyWayPeakAlt: mw.milkyWayPeakAlt,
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
