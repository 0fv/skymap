import { defaultProfile, profiles } from "./profiles";
import { MAJOR_SHOWERS } from "./spaceWeather";
import type { TargetMode } from "./types";

export interface ClientTargetMeta {
  code: string;
  name: string;
  type: string;
  constellation: string;
  magnitude: string;
  sizeArcmin?: [number, number] | null;
  paDeg?: number | null;
  raDeg?: number | null;
  decDeg?: number | null;
}

export const CLIENT_CATALOG_COUNT = 13983;

const SOLAR_SYSTEM_CODES = new Set([
  "JUPITER",
  "SATURN",
  "MARS",
  "VENUS",
  "MOON",
  "MERCURY",
  "URANUS",
  "NEPTUNE",
]);

const METEOR_CODES = new Set(MAJOR_SHOWERS.map((s) => s.en.toUpperCase()));

export const CLIENT_FEATURED_TARGETS: ClientTargetMeta[] = [
  { code: "M31", name: "仙女座大星系", type: "螺旋星系", constellation: "仙女座", magnitude: "3.4m", sizeArcmin: [178, 63], paDeg: 35 },
  { code: "M42", name: "猎户座大星云", type: "发射星云", constellation: "猎户座", magnitude: "4.0m", sizeArcmin: [90, 60] },
  { code: "M45", name: "昴星团 (七姊妹)", type: "疏散星团", constellation: "金牛座", magnitude: "1.6m", sizeArcmin: [110, 110] },
  { code: "M33", name: "三角座星系", type: "螺旋星系", constellation: "三角座", magnitude: "5.7m", sizeArcmin: [68, 42], paDeg: 23 },
  { code: "NGC 2244", name: "玫瑰星云", type: "发射星云", constellation: "麒麟座", magnitude: "4.8m", sizeArcmin: [80, 60] },
  { code: "IC 434", name: "马头星云", type: "暗/发射星云", constellation: "猎户座", magnitude: "6.8m", sizeArcmin: [60, 10] },
  { code: "IC 1805", name: "心脏星云", type: "发射星云", constellation: "仙后座", magnitude: "6.5m", sizeArcmin: [150, 150] },
  { code: "IC 1848", name: "灵魂星云", type: "发射星云", constellation: "仙后座", magnitude: "6.5m", sizeArcmin: [150, 75] },
  { code: "NGC 1499", name: "加利福尼亚星云", type: "发射星云", constellation: "英仙座", magnitude: "5.0m", sizeArcmin: [145, 40] },
  { code: "IC 443", name: "水母星云", type: "超新星遗迹", constellation: "双子座", magnitude: "7.0m", sizeArcmin: [50, 40] },
  { code: "M78", name: "猎户座反射星云", type: "发射星云", constellation: "猎户座", magnitude: "8.3m", sizeArcmin: [8, 6] },
  { code: "M1", name: "蟹状星云", type: "超新星遗迹", constellation: "金牛座", magnitude: "8.4m", sizeArcmin: [6, 4] },
  { code: "NGC 281", name: "吃豆人星云", type: "发射星云", constellation: "仙后座", magnitude: "7.4m", sizeArcmin: [35, 30] },
  { code: "NGC 869/884", name: "英仙座双星团", type: "疏散星团", constellation: "英仙座", magnitude: "3.7m", sizeArcmin: [60, 30] },
  { code: "M81/M82", name: "波德 & 雪茄星系", type: "星系对", constellation: "大熊座", magnitude: "6.9m", sizeArcmin: [48, 25] },
  { code: "M51", name: "涡状星系", type: "螺旋星系", constellation: "猎犬座", magnitude: "8.4m", sizeArcmin: [11, 7] },
  { code: "M101", name: "风车星系", type: "螺旋星系", constellation: "大熊座", magnitude: "7.9m", sizeArcmin: [28, 27] },
  { code: "M44", name: "鬼星团 (蜂巢)", type: "疏散星团", constellation: "巨蟹座", magnitude: "3.7m", sizeArcmin: [95, 95] },
  { code: "M104", name: "草帽星系", type: "螺旋星系", constellation: "室女座", magnitude: "8.0m", sizeArcmin: [9, 4], paDeg: 89 },
  { code: "NGC 253", name: "玉夫座星系 (银币星系)", type: "螺旋星系", constellation: "玉夫座", magnitude: "7.2m", sizeArcmin: [27.5, 6.8], paDeg: 52 },
  { code: "Sgr A*", name: "银河核心 (银心)", type: "银心结构", constellation: "人马座", magnitude: "—" },
  { code: "M8/M20", name: "礁湖 & 三叶星云", type: "发射星云", constellation: "人马座", magnitude: "6.0m", sizeArcmin: [110, 60] },
  { code: "M16", name: "鹰状星云 (创生之柱)", type: "发射星云", constellation: "巨蛇座", magnitude: "6.4m", sizeArcmin: [35, 28] },
  { code: "M17", name: "奥米茄星云", type: "发射星云", constellation: "人马座", magnitude: "6.0m", sizeArcmin: [46, 37] },
  { code: "M13", name: "武仙座球状星团", type: "球状星团", constellation: "武仙座", magnitude: "5.8m", sizeArcmin: [20, 20] },
  { code: "M57", name: "环状星云", type: "行星状星云", constellation: "天琴座", magnitude: "8.8m", sizeArcmin: [1.4, 1.0] },
  { code: "M27", name: "哑铃星云", type: "行星状星云", constellation: "狐狸座", magnitude: "7.5m", sizeArcmin: [8, 5.6] },
  { code: "NGC 7000", name: "北美洲星云", type: "发射星云", constellation: "天鹅座", magnitude: "4.0m", sizeArcmin: [120, 100] },
  { code: "IC 5070", name: "鹈鹕星云", type: "发射星云", constellation: "天鹅座", magnitude: "8.0m", sizeArcmin: [60, 50] },
  { code: "IC 1396", name: "象鼻星云", type: "发射星云", constellation: "仙王座", magnitude: "3.5m", sizeArcmin: [170, 140] },
  { code: "NGC 6888", name: "新月星云", type: "发射星云", constellation: "天鹅座", magnitude: "7.4m", sizeArcmin: [20, 10] },
  { code: "NGC 6992", name: "东面纱星云", type: "超新星遗迹", constellation: "天鹅座", magnitude: "7.0m", sizeArcmin: [60, 15] },
  { code: "NGC 6960", name: "西面纱星云 (女巫扫帚)", type: "超新星遗迹", constellation: "天鹅座", magnitude: "7.0m", sizeArcmin: [70, 15] },
  { code: "NGC 7293", name: "螺旋星云 (上帝之眼)", type: "行星状星云", constellation: "宝瓶座", magnitude: "7.6m", sizeArcmin: [16, 12] },
  { code: "JUPITER", name: "木星", type: "行星", constellation: "太阳系", magnitude: "-2.5m", sizeArcmin: [0.72, 0.67] },
  { code: "SATURN", name: "土星", type: "行星", constellation: "太阳系", magnitude: "0.6m", sizeArcmin: [0.3, 0.3] },
  { code: "MARS", name: "火星", type: "行星", constellation: "太阳系", magnitude: "-0.5m", sizeArcmin: [0.22, 0.22] },
  { code: "VENUS", name: "金星", type: "行星", constellation: "太阳系", magnitude: "—", sizeArcmin: [0.35, 0.35] },
  { code: "MOON", name: "月面", type: "天然卫星", constellation: "太阳系", magnitude: "-12m", sizeArcmin: [31.1, 31.1] },
  ...MAJOR_SHOWERS.map((shower) => ({
    code: shower.en,
    name: shower.name,
    type: "流星雨",
    constellation: "辐射点",
    magnitude: "—",
  })),
];

export function recommendedModeForClientTarget(code?: string | null): TargetMode | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  if (!upper) return null;
  if (METEOR_CODES.has(upper)) return "meteor";
  if (SOLAR_SYSTEM_CODES.has(upper)) return "planetary";
  if (upper === "SGR A*") return "milkyway";
  return "deepsky";
}

export function minimumAltitudeForTarget(code: string, type: string): number {
  const mode = recommendedModeForClientTarget(code) ?? "deepsky";
  if (mode === "deepsky" && (type.includes("星团") || type.includes("星群"))) {
    return profiles.cluster.min;
  }
  return profiles[defaultProfile(mode)].min;
}

export function filterFeaturedTargets(query: string, limit = 40): ClientTargetMeta[] {
  const q = query.trim().toLowerCase();
  if (!q) return CLIENT_FEATURED_TARGETS.slice(0, limit);
  return CLIENT_FEATURED_TARGETS.filter(
    (item) =>
      item.code.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.constellation.toLowerCase().includes(q) ||
      item.type.toLowerCase().includes(q),
  ).slice(0, limit);
}
