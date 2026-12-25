import type { HourlyPoint, ModelForecast, CloudLayers, ModelTiming } from "./types";
import { memoizeAsync } from "./cache";
import { round1 } from "./utils";
import { modelWeights, voteForModel } from "./scoring";
import { fallbackOrder, modelIds as models } from "./forecastModels";

type Model = ModelForecast["model"];
type Data = { time: string[]; [key: string]: (number | null)[] | string[] };
type Raw = { hourly?: Data; elevation?: number };
const fields =
  "cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,precipitation_probability";
const withWind80m = fields + ",wind_speed_80m";
const withUpperAir = withWind80m + ",wind_speed_250hPa";
const extended = withUpperAir + ",visibility";
const sources = {
  // Open-Meteo does not supply pressure-level winds on the native HRES grid.
  ecmwf: ["ecmwf_ifs", withWind80m, "MELCHIOR-1", "ECMWF IFS HRES 9 km"],
  aifs: ["ecmwf_aifs025_single", withUpperAir, "AIFS-AI", "ECMWF AIFS 0.25° (AI)"],
  icon: ["icon_seamless", withUpperAir, "BALTHASAR-2", "DWD ICON SEAMLESS"],
  gfs: ["gfs_seamless", extended, "CASPER-3", "NOAA GFS SEAMLESS"],
} as const;
type Batch = { rows: Raw[]; fetched: number; publication: Publication | null };
type Publication = { run: number; published: number; interval: number };
// Seamless forecasts blend grids. These two metadata feeds describe their global components.
const metadataIds = {
  ecmwf: sources.ecmwf[0],
  aifs: sources.aifs[0],
  icon: "dwd_icon",
  gfs: "ncep_gfs013",
};
const publications = memoizeAsync<Publication | null>(4, 5 * 60_000);
function publication(model: Model) {
  return publications(model, async () => {
    const meta = await json<Record<string, number>>(
      `https://api.open-meteo.com/data/${metadataIds[model]}/static/meta.json`,
      2000,
    );
    if (!meta) return null;
    const run = meta.last_run_initialisation_time * 1000;
    const published = meta.last_run_availability_time * 1000;
    const interval = meta.update_interval_seconds * 1000;
    if (!(run > 0 && published >= run && published <= Date.now() && interval > 0)) return null;
    return { run, published, interval };
  });
}

function timing(batch: Batch | null, now: number): ModelTiming {
  const meta = batch?.publication;
  return {
    runAt: meta ? new Date(meta.run).toISOString() : null,
    publishedAt: meta ? new Date(meta.published).toISOString() : null,
    fetchedAt: batch ? new Date(batch.fetched).toISOString() : null,
    cacheAgeMinutes: batch ? Math.max(0, Math.floor((now - batch.fetched) / 60000)) : null,
    freshness: !batch
      ? "offline"
      : !meta
        ? "unknown"
        : now - meta.published > meta.interval * 2
          ? "stale"
          : "fresh",
  };
}

const weatherCache = memoizeAsync<Batch | null>(48, 15 * 60_000);
const airCache = memoizeAsync<Batch | null>(16, 30 * 60_000);
const elevationCache = memoizeAsync<number[] | null>(256, 30 * 86400_000);
export async function json<T>(url: string, ms = 6500): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
function batch(url: string, n: number, model?: Model, ms = model ? 6500 : 4500) {
  const air = !model;
  return (air ? airCache : weatherCache)(
    url,
    async () => {
      const [payload, meta] = await Promise.all([
        json<Raw | Raw[]>(url, ms).then((raw) => ({ raw, fetched: Date.now() })),
        model ? publication(model) : null,
      ]);
      const { raw, fetched } = payload;
      if (!raw) return null;
      const rows = Array.isArray(raw) ? raw : [raw];
      if (rows.length !== n) return null;
      return { rows, fetched, publication: meta && meta.published <= fetched ? meta : null };
    },
    (r) =>
      !!r &&
      r.rows.length === n &&
      r.rows.every(
        (x) =>
          x?.hourly?.time?.length &&
          (air ||
            x.hourly.cloud_cover?.some(Number.isFinite) ||
            x.hourly.precipitation_probability?.some(Number.isFinite)),
      ),
  );
}

function parse(h?: Data) {
  const points = new Map<number, HourlyPoint>();
  if (!h) return points;
  const times = h.time.map((time) => Date.parse(time.endsWith("Z") ? time : time + "Z"));
  // Open-Meteo labels probability by the END of the preceding hour. Never
  // shift instantaneous observations or bridge a gap with the next array row.
  const rainByStart = new Map<number, number>();
  times.forEach((t, i) => {
    const rain = h.precipitation_probability?.[i];
    if (Number.isFinite(t) && typeof rain === "number" && rain >= 0 && rain <= 100)
      rainByStart.set(t - HOUR, rain);
  });
  times.forEach((t, i) => {
    if (!Number.isFinite(t)) return;
    const get = (key: string) => {
      const value = h[key]?.[i];
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    };
    const pctField = (key: string) => {
      const v = get(key);
      return v !== null && v >= 0 && v <= 100 ? v : null;
    };
    const cloudTotal = pctField("cloud_cover");
    const cloudLow = pctField("cloud_cover_low");
    const cloudMid = pctField("cloud_cover_mid");
    const cloudHigh = pctField("cloud_cover_high");
    const temp = get("temperature_2m");
    const humidity = pctField("relative_humidity_2m");
    const dewPoint = get("dew_point_2m");
    const windSpeed10m = get("wind_speed_10m");
    const windSpeed80m = get("wind_speed_80m");
    const jetStreamKmh = get("wind_speed_250hPa");
    const visibility = get("visibility");
    const visibilityKm = visibility === null || visibility < 0 ? null : visibility / 1000;
    const precipProb = rainByStart.get(t) ?? null;

    if (
      cloudTotal === null &&
      cloudLow === null &&
      cloudMid === null &&
      cloudHigh === null &&
      temp === null &&
      humidity === null &&
      dewPoint === null &&
      windSpeed10m === null &&
      windSpeed80m === null &&
      jetStreamKmh === null &&
      visibilityKm === null &&
      precipProb === null
    ) {
      return;
    }

    points.set(t, {
      time: new Date(t).toISOString(),
      cloudTotal,
      cloudLow,
      cloudMid,
      cloudHigh,
      temp,
      humidity,
      dewPoint,
      windSpeed10m,
      windSpeed80m,
      jetStreamKmh,
      visibilityKm,
      precipProb,
      aod: null,
      pm25: null,
    });
  });
  return points;
}

export function windShearOf(p: HourlyPoint & { windShear?: number | null }) {
  if (p.windShear !== undefined) return p.windShear;
  return p.windSpeed80m == null || p.windSpeed10m == null ? null : Math.abs(p.windSpeed80m - p.windSpeed10m);
}
export function dewSpreadOf(p: HourlyPoint & { dewSpreadC?: number | null }) {
  if (p.dewSpreadC !== undefined) return p.dewSpreadC;
  return p.temp == null || p.dewPoint == null ? null : Math.max(0, p.temp - p.dewPoint);
}

type MergedPoint = HourlyPoint & { windShear: number | null; dewSpreadC: number | null };
function weightedMedian(
  points: { raw: HourlyPoint; weight: number }[],
  read: (p: HourlyPoint) => number | null,
) {
  const values = points
    .flatMap(({ raw, weight }) => {
      const value = read(raw);
      return value == null ? [] : [{ value, weight }];
    })
    .sort((a, b) => a.value - b.value);
  const half = values.reduce((sum, v) => sum + v.weight, 0) / 2;
  let cumulative = 0;
  for (const v of values) {
    cumulative += v.weight;
    if (cumulative >= half) return v.value;
  }
  return null;
}
export function elevationsFor(coords: { lat: number; lon: number }[]) {
  if (!coords.length) return Promise.resolve(null);
  const location =
    "latitude=" +
    coords.map((p) => p.lat.toFixed(4)).join(",") +
    "&longitude=" +
    coords.map((p) => p.lon.toFixed(4)).join(",");
  return elevationCache(location, async () => {
    const data = await json<{ elevation: number[] }>(
      "https://api.open-meteo.com/v1/elevation?" + location,
      3200,
    );
    return data?.elevation?.length === coords.length ? data.elevation : null;
  });
}

export function validReport(p: HourlyPoint | undefined, timing: ModelTiming):
  p is HourlyPoint & { cloudTotal: number; precipProb: number } {
  return timing.freshness !== "stale" && p?.cloudTotal != null && p.precipProb != null;
}

export async function weatherFor(coords: { lat: number; lon: number }[], now: Date, disabledModels: readonly Model[] = []) {
  // Keep all four series for comparison. Only these indices feed the merged forecast and decisions.
  const decisionOrder = fallbackOrder.filter((id) => !disabledModels.includes(id)).map((id) => models.indexOf(id));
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
          m,
        ),
      ),
    ),
    batch(
      "https://air-quality-api.open-meteo.com/v1/air-quality?" +
        range +
        "&hourly=aerosol_optical_depth,pm2_5",
      coords.length,
    ),
    elevationsFor(coords),
  ]);
  return coords.map((_, i) => {
    const aq = air?.rows[i]?.hourly;
    const times = new Map(aq?.time?.map((s, j) => [Date.parse(s.endsWith("Z") ? s : s + "Z"), j]));
    const series = forecasts.map((f) => parse(f?.rows[i]?.hourly));
    const timings = forecasts.map((batch) => timing(batch, Date.now()));
    const merged = new Map<number, MergedPoint>();
    for (const t of new Set(series.flatMap((s) => [...s.keys()]))) {
      const active = decisionOrder.flatMap((index) => {
        const p = series[index].get(t);
        return validReport(p, timings[index])
          ? [{ raw: p, weight: modelWeights[models[index]] }]
          : [];
      });
      if (!active.length) continue;
      const points = active.map(({ raw }) => raw);
      // Calculate paired differences before aggregating, even if one of the
      // models with ground wind has no upper-air observation.
      const point: MergedPoint = {
        ...points[0],
        windSpeed10m: weightedMedian(active, (p) => p.windSpeed10m),
        windSpeed80m: weightedMedian(active, (p) => p.windSpeed80m),
        jetStreamKmh: weightedMedian(active, (p) => p.jetStreamKmh),
        windShear: weightedMedian(active, windShearOf),
        dewSpreadC: weightedMedian(active, dewSpreadOf),
      };
      for (const key of [
        "cloudTotal",
        "cloudLow",
        "cloudMid",
        "cloudHigh",
        "visibilityKm",
        "temp",
        "humidity",
        "dewPoint",
      ] as const)
        point[key] = points.find((p) => p[key] !== null)?.[key] ?? null;
      const j = times.get(t);
      for (const [key, name] of [
        ["aod", "aerosol_optical_depth"],
        ["pm25", "pm2_5"],
      ] as const) {
        const v = j === undefined ? null : aq?.[name]?.[j];
        point[key] = typeof v === "number" && v >= 0 ? v : null;
      }
      const rain = points.flatMap((p) => (p.precipProb === null ? [] : [p.precipProb]));
      point.precipProb = rain.length ? Math.max(...rain) : null;
      merged.set(t, point);
    }
    return {
      decisionOrder,
      series,
      timings,
      merged,
      elevation:
        heights?.[i] ??
        forecasts.find((f, j) => decisionOrder.includes(j) && f?.rows[i]?.elevation != null)?.rows[i]?.elevation ??
        null,
    };
  });
}
export type Weather = Awaited<ReturnType<typeof weatherFor>>[number];
export const HOUR = 3600000;
export function nightModels(
  weather: Weather,
  start: number,
  end: number,
  sunset?: string | null,
  sunrise?: string | null,
): ModelForecast[] {
  return models.map((model, i) => {
    const [, , magiNode, label] = sources[model];
    const chartStart = Math.min(
      Math.floor(start / HOUR) * HOUR - 4 * HOUR,
      sunset ? Date.parse(sunset) : start,
    );
    const chartEnd = Math.max(end, chartStart + 24 * HOUR, sunrise ? Date.parse(sunrise) + HOUR : end);
    const hourly = [...weather.series[i]].filter(([t]) => t >= chartStart && t < chartEnd).map(([, p]) => p);
    const active = hourly.filter(
      (p) => Date.parse(p.time) < end && Date.parse(p.time) + HOUR > start && end > start,
    );
    const stale = weather.timings[i].freshness === "stale";
    const activeCloud = active.filter((p) => validReport(p, weather.timings[i]));
    const duration = (p: HourlyPoint) =>
      Math.min(end, Date.parse(p.time) + HOUR) - Math.max(start, Date.parse(p.time));
    const span = activeCloud.reduce((s, p) => s + duration(p), 0);
    const mean = (key: "cloudTotal" | "cloudLow" | "cloudMid" | "cloudHigh") =>
      round1(activeCloud.reduce((s, p) => s + (p[key] ?? p.cloudTotal!) * duration(p), 0) / span);
    const cloud: CloudLayers | null = span
      ? { total: mean("cloudTotal"), low: mean("cloudLow"), mid: mean("cloudMid"), high: mean("cloudHigh") }
      : null;
    const available = !!cloud;
    const knownPrecip = activeCloud.map((p) => p.precipProb!);
    const missingRain = span < end - start;
    const maxPrecip = knownPrecip.length ? Math.max(...knownPrecip) : null;
    const nativeVote = cloud && maxPrecip != null ? voteForModel(cloud, maxPrecip) : null;
    const isolatedRain = active.some(
      (p) => p.cloudTotal === null && p.precipProb != null && p.precipProb >= 25,
    );
    const { vote, reason } = stale
      ? { vote: "CAUTION" as const, reason: "预报延迟，未参与共识" }
      : nativeVote
        ? missingRain && nativeVote.vote === "APPROVED"
          ? { vote: "CAUTION" as const, reason: "部分时段云量或降水缺报" }
          : nativeVote
        : isolatedRain
          ? { vote: "CAUTION" as const, reason: "单独报雨，云量缺报，未参与共识" }
          : { vote: "CAUTION" as const, reason: "当晚覆盖不足" };
    return {
      model,
      referenceOnly: !weather.decisionOrder.includes(i),
      timing: weather.timings[i],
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
