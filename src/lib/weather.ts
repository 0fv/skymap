import type { HourlyPoint, ModelForecast, CloudLayers } from "./types";
import { memoizeAsync } from "./cache";
import { round1 } from "./utils";
import { voteForModel } from "./scoring";

type Model = ModelForecast["model"];
type Data = { time: string[]; [key: string]: (number | null)[] | string[] };
type Raw = { hourly?: Data; elevation?: number };
const fields =
  "cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,precipitation_probability";
const extended = fields + ",wind_speed_80m,visibility";
const sources = {
  ecmwf: ["ecmwf_ifs025", fields, "MELCHIOR-1", "ECMWF IFS 0.25°"],
  icon: ["icon_seamless", extended, "BALTHASAR-2", "DWD ICON SEAMLESS"],
  gfs: ["gfs_seamless", extended + ",wind_speed_250hPa", "CASPER-3", "NOAA GFS SEAMLESS"],
} as const;
export const models = Object.keys(sources) as Model[];
const weatherCache = memoizeAsync<Raw[] | null>(48, 15 * 60_000);
const airCache = memoizeAsync<Raw[] | null>(16, 30 * 60_000);
const elevationCache = memoizeAsync<number[] | null>(256, 30 * 86400_000);
export async function json<T>(url: string, ms = 9500): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
function batch(url: string, n: number, air = false) {
  return (air ? airCache : weatherCache)(
    url,
    async () => {
      const raw = await json<Raw | Raw[]>(url);
      if (!raw) return null;
      const rows = Array.isArray(raw) ? raw : [raw];
      if (rows.length !== n) return null;
      return rows;
    },
    (r) =>
      !!r &&
      r.length === n &&
      r.every((x) => x?.hourly?.time?.length && (air || x.hourly.cloud_cover?.some(Number.isFinite))),
  );
}

function parse(h?: Data) {
  const points = new Map<number, HourlyPoint>();
  h?.time?.forEach((time, i) => {
    const t = Date.parse(time.endsWith("Z") ? time : time + "Z");
    const get = (key: string) => {
      const value = h[key]?.[i];
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    };
    const total = get("cloud_cover");
    if (!Number.isFinite(t) || total === null || total < 0 || total > 100) return;
    const visibility = get("visibility");
    points.set(t, {
      time: new Date(t).toISOString(),
      cloudTotal: total,
      cloudLow: get("cloud_cover_low"),
      cloudMid: get("cloud_cover_mid"),
      cloudHigh: get("cloud_cover_high"),
      temp: get("temperature_2m"),
      humidity: get("relative_humidity_2m"),
      dewPoint: get("dew_point_2m"),
      windSpeed10m: get("wind_speed_10m"),
      windSpeed80m: get("wind_speed_80m"),
      jetStreamKmh: get("wind_speed_250hPa"),
      visibilityKm: visibility === null ? null : round1(visibility / 1000),
      precipProb: get("precipitation_probability"),
      aod: null,
      pm25: null,
    });
  });
  return points;
}
export async function weatherFor(coords: { lat: number; lon: number }[], now: Date) {
  const location =
    "latitude=" +
    coords.map((p) => p.lat.toFixed(4)).join(",") +
    "&longitude=" +
    coords.map((p) => p.lon.toFixed(4)).join(",");
  // Cover both sides of midnight, the date line and the last night's dawn.
  const day = (n: number) => new Date(+now + n * 86400000).toISOString().slice(0, 10);
  const range = location + "&timezone=GMT&start_date=" + day(-1) + "&end_date=" + day(6);
  const [forecasts, air, heights] = await Promise.all([
    Promise.all(
      models.map((m) =>
        batch(
          "https://api.open-meteo.com/v1/forecast?" +
            range +
            "&hourly=" +
            sources[m][1] +
            "&models=" +
            sources[m][0],
          coords.length,
        ),
      ),
    ),
    batch(
      "https://air-quality-api.open-meteo.com/v1/air-quality?" +
        range +
        "&hourly=aerosol_optical_depth,pm2_5",
      coords.length,
      true,
    ),
    elevationCache(
      location,
      async () =>
        (await json<{ elevation: number[] }>("https://api.open-meteo.com/v1/elevation?" + location))
          ?.elevation ?? null,
    ),
  ]);
  return coords.map((_, i) => {
    const aq = air?.[i]?.hourly;
    const times = new Map(aq?.time?.map((s, j) => [Date.parse(s.endsWith("Z") ? s : s + "Z"), j]));
    const series = forecasts.map((f) => parse(f?.[i]?.hourly));
    const merged = new Map<number, HourlyPoint>();
    for (const t of new Set(series.flatMap((s) => [...s.keys()]))) {
      const points = [series[1].get(t), series[2].get(t), series[0].get(t)].filter(
        (p): p is HourlyPoint => !!p,
      );
      const point = { ...points[0] };
      for (const key of [
        "visibilityKm",
        "windSpeed10m",
        "windSpeed80m",
        "temp",
        "humidity",
        "dewPoint",
        "jetStreamKmh",
      ] as const)
        point[key] = points.find((p) => p[key] !== null)?.[key] ?? null;
      const j = times.get(t);
      for (const [key, name] of [
        ["aod", "aerosol_optical_depth"],
        ["pm25", "pm2_5"],
      ] as const) {
        const v = j === undefined ? null : aq?.[name]?.[j];
        point[key] = typeof v === "number" ? v : null;
      }
      const rain = points.flatMap((p) => (p.precipProb === null ? [] : [p.precipProb]));
      point.precipProb = rain.length ? Math.max(...rain) : null;
      merged.set(t, point);
    }
    return {
      series,
      merged,
      elevation: heights?.[i] ?? forecasts.find((f) => f?.[i]?.elevation != null)?.[i]?.elevation ?? null,
    };
  });
}
export type Weather = Awaited<ReturnType<typeof weatherFor>>[number];
export const HOUR = 3600000;
export function nightModels(weather: Weather, start: number, end: number): ModelForecast[] {
  return models.map((model, i) => {
    const [, , magiNode, label] = sources[model];
    const chartStart = Math.floor(start / HOUR) * HOUR - 4 * HOUR;
    const hourly = [...weather.series[i]]
      .filter(([t]) => t >= chartStart && t < Math.max(end, chartStart + 24 * HOUR))
      .map(([, p]) => p);
    const active = hourly.filter(
      (p) => Date.parse(p.time) < end && Date.parse(p.time) + HOUR > start && end > start,
    );
    const duration = (p: HourlyPoint) =>
      Math.min(end, Date.parse(p.time) + HOUR) - Math.max(start, Date.parse(p.time));
    const span = active.reduce((s, p) => s + duration(p), 0);
    const mean = (key: "cloudTotal" | "cloudLow" | "cloudMid" | "cloudHigh") =>
      round1(active.reduce((s, p) => s + (p[key] ?? p.cloudTotal) * duration(p), 0) / span);
    const cloud: CloudLayers | null = span
      ? { total: mean("cloudTotal"), low: mean("cloudLow"), mid: mean("cloudMid"), high: mean("cloudHigh") }
      : null;
    const available = !!cloud && span >= (end - start) * 0.6;
    const { vote, reason } =
      cloud && available
        ? voteForModel(cloud, Math.max(...active.map((p) => p.precipProb ?? 25)))
        : { vote: "CAUTION" as const, reason: "当晚覆盖不足" };
    return {
      model,
      magiNode,
      label,
      available,
      nightAvgCloud: available ? cloud : null,
      hourly,
      magiVote: vote,
      voteReason: reason,
    };
  });
}
