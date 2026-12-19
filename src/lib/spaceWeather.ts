import type { MeteorEvent, SpaceWeatherInfo } from "./types";

interface MeteorCatalogItem {
  name: string;
  en: string;
  month: number;
  day: number;
  zhr: number;
  note: string;
}

const MAJOR_SHOWERS: MeteorCatalogItem[] = [
  { name: "象限仪座流星雨", en: "Quadrantids", month: 1, day: 4, zhr: 110, note: "北半球三大流星雨之一，极大期极短" },
  { name: "天琴座流星雨", en: "Lyrids", month: 4, day: 22, zhr: 18, note: "偶有明亮火流星划过夏季大三角" },
  { name: "宝瓶座η流星雨", en: "Eta Aquariids", month: 5, day: 6, zhr: 50, note: "哈雷彗星母体，后半夜低空辐射点" },
  { name: "英仙座流星雨", en: "Perseids", month: 8, day: 13, zhr: 100, note: "盛夏最稳定壮观，亮流星比例高" },
  { name: "猎户座流星雨", en: "Orionids", month: 10, day: 21, zhr: 20, note: "速度极快，常留持久余迹" },
  { name: "狮子座流星雨", en: "Leonids", month: 11, day: 17, zhr: 15, note: "经典快速流星雨，午夜后辐射点升高" },
  { name: "双子座流星雨", en: "Geminids", month: 12, day: 14, zhr: 120, note: "全年流量最大最稳定，整夜可观" },
  { name: "小熊座流星雨", en: "Ursids", month: 12, day: 22, zhr: 10, note: "冬至前后高纬地区整夜不落" },
];

export function getUpcomingMeteorEvents(now = new Date()): MeteorEvent[] {
  const year = now.getUTCFullYear();
  const nowMs = now.getTime();

  const list = MAJOR_SHOWERS.map((s) => {
    let peak = new Date(Date.UTC(year, s.month - 1, s.day, 12, 0, 0));
    let diffDays = Math.round((peak.getTime() - nowMs) / 86400_000);
    const lastYear=Date.UTC(year-1,s.month-1,s.day,12);
    if(nowMs-lastYear<=5*86400_000) diffDays=Math.round((lastYear-nowMs)/86400_000);
    if (diffDays < -5) {
      peak = new Date(Date.UTC(year + 1, s.month - 1, s.day, 12, 0, 0));
      diffDays = Math.round((peak.getTime() - nowMs) / 86400_000);
    }
    const status =
      Math.abs(diffDays) <= 2
        ? "ACTIVE 极大活跃期"
        : diffDays > 0
        ? `T-${diffDays} 天`
        : "刚刚过峰";
    return {
      name: s.name,
      en: s.en,
      peakDate: `${String(s.month).padStart(2, "0")}-${String(s.day).padStart(2, "0")}`,
      daysUntil: diffDays,
      zhr: s.zhr,
      status,
      note: s.note,
    };
  });

  return list.sort((a, b) => Math.abs(a.daysUntil) - Math.abs(b.daysUntil)).slice(0, 3);
}

export async function fetchSpaceWeather(lat: number): Promise<SpaceWeatherInfo> {
  try {

    const res = await fetch(
      "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json",
      { signal: AbortSignal.timeout(3200), next: { revalidate: 900 } }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = (await res.json()) as string[][];
    if (!Array.isArray(rows) || rows.length < 2) throw new Error("empty");
    const last = rows[rows.length - 1];
    const kp = Math.round(parseFloat(last[1]) * 10) / 10;
    if (!Number.isFinite(kp)) throw new Error("invalid kp");
    const observedAt = last[0] || new Date().toISOString();

    let stormScale = "G0 静稳";
    let auroraAlert = "低地磁活动 · 极光仅限极圈高纬";
    if (kp >= 8) {
      stormScale = "G4+ 强地磁暴";
      auroraAlert =
        Math.abs(lat) >= 35
          ? "⚠ 高能极光预警！中纬度(如华北/东北/新疆)北向低空可见红绿极光"
          : "强地磁暴活跃 · 北方中纬度大范围可见极光";
    } else if (kp >= 7) {
      stormScale = "G3 强地磁暴";
      auroraAlert =
        Math.abs(lat) >= 40
          ? "⚠ 极光可能触及北纬 40°+！建议关注正北地平线"
          : "G3 级地磁暴 · 东北/内蒙古/北疆有望观测极光";
    } else if (kp >= 6) {
      stormScale = "G2 中等地磁暴";
      auroraAlert = "漠河/阿勒泰/北海道等北纬 45°+ 区域有望见微弱极光";
    } else if (kp >= 5) {
      stormScale = "G1 弱地磁暴";
      auroraAlert = "高纬度极光活跃 · 漠河/北极圈附近适宜观测";
    }

    return {
      kp,
      stormScale,
      auroraAlert,
      observedAt,
      available: true,
    };
  } catch {
    return {
      kp: 0,
      stormScale: "G0 静稳",
      auroraAlert: "NOAA 实时地磁通道暂忙 · 暂无数据",
      observedAt: new Date().toISOString(),
      available: false,
    };
  }
}
