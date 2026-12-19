import { useState } from "react";
import { horizonAt } from "@/lib/terrain";
import type { CandidateSpot } from "@/lib/types";
import { pct } from "./NightPlan";
import { eventTime, localTime, slotTime } from "@/lib/localTime";
import { EvaLineChart } from "./evangelion/line-chart";
import { EvaBarChart } from "./evangelion/bar-chart";

type LayerSource = "auto" | "ecmwf" | "aifs" | "icon" | "gfs";
const LAYER_SOURCES: ReadonlyArray<{ id: LayerSource; label: string }> = [
  { id: "auto", label: "自动" },
  { id: "ecmwf", label: "ECMWF" },
  { id: "aifs", label: "AIFS" },
  { id: "icon", label: "ICON" },
  { id: "gfs", label: "GFS" },
];

const DIRS_CN = ["北 N", "东北 NE", "东 E", "东南 SE", "南 S", "西南 SW", "西 W", "西北 NW"];

function glowTone(v: number | null): { label: string; color: string } {
  if (v === null) return { label: "未知", color: "var(--eu-muted)" };
  if (v <= 35) return { label: `低 (${Math.round(v)})`, color: "var(--eu-mint)" };
  if (v <= 95) return { label: `中 (${Math.round(v)})`, color: "var(--eu-accent)" };
  return { label: `强 (${Math.round(v)})`, color: "var(--eu-alert)" };
}

function horizonTone(deg: number | null): { label: string; color: string } {
  if (deg === null) return { label: "—", color: "var(--eu-muted)" };
  if (deg < 6) return { label: `${deg.toFixed(1)}°`, color: "var(--eu-mint)" };
  if (deg < 15) return { label: `${deg.toFixed(1)}°`, color: "var(--eu-accent)" };
  return { label: `${deg.toFixed(1)}° 遮挡`, color: "var(--eu-alert)" };
}

export function WeatherCharts({ spot: s }: { spot: CandidateSpot }) {
  const [layerSource, setLayerSource] = useState<LayerSource>("auto");
  // Use the exact profile that was used for ranking, even if terrain was unavailable.
  const horizonDeg = s.horizonDeg;

  const models = [s.ecmwf, s.aifs, s.icon, s.gfs];
  const autoOrder = [2, 0, 1, 3].filter((i) => !models[i].referenceOnly);
  const series = models.map((m) => new Map(m.hourly.map((p) => [Date.parse(p.time), p])));
  const start = Date.parse(s.timeline[0]?.start ?? "");
  const end = Date.parse(s.timeline[s.timeline.length - 1]?.end ?? "");
  if (!Number.isFinite(start)) return null;

  const sunsetMs = Date.parse(s.twilight.sunset ?? "");
  const sunriseMs = Date.parse(s.twilight.sunrise ?? "");
  const nightStartMs = Number.isFinite(sunsetMs) ? sunsetMs : start;
  const nightEndMs =
    Number.isFinite(sunriseMs) && sunriseMs > nightStartMs
      ? sunriseMs
      : Number.isFinite(end) && end > nightStartMs
        ? end
        : nightStartMs + 12 * 3600000;

  const firstHour = Math.ceil(nightStartMs / 3600000) * 3600000;
  const lastHour = Math.floor(nightEndMs / 3600000) * 3600000;
  const hourTimestamps: number[] = [];
  for (let t = firstHour; t <= lastHour; t += 3600000) {
    hourTimestamps.push(t);
  }

  const rows = hourTimestamps.map((t) => {
    const [ec, aifs, icon, gfs] = series.map((m) => m.get(t));
    const order = layerSource === "auto" ? autoOrder : [models.findIndex((m) => m.model === layerSource)];
    const source = order.find((i) => {
      const p = series[i]?.get(t);
      return p && [p.cloudLow, p.cloudMid, p.cloudHigh].every(Number.isFinite);
    });
    const layer = source === undefined ? undefined : series[source].get(t);
    return {
      hour: localTime(s.zone, new Date(t).toISOString()),
      ec: ec?.cloudTotal ?? NaN,
      aifs: aifs?.cloudTotal ?? NaN,
      icon: icon?.cloudTotal ?? NaN,
      gfs: gfs?.cloudTotal ?? NaN,
      layer,
      source: source === undefined ? "缺报" : models[source].model.toUpperCase(),
    };
  });
  const layerSourceLabel =
    layerSource === "auto"
      ? `自动 (优先 ICON，缺报回退 ${s.aifs.referenceOnly ? "EC/GFS" : "EC/AIFS/GFS"})`
      : layerSource === "ecmwf"
        ? "ECMWF IFS"
        : layerSource === "aifs"
          ? s.aifs.referenceOnly ? "ECMWF AIFS（仅供参考）" : "ECMWF AIFS (AI)"
          : layerSource.toUpperCase();
  const layerSwitcher = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <span style={{ color: "var(--eu-muted)", fontFamily: "var(--eva-mono), monospace" }}>数据源</span>
      <div className="eva-seg" role="group" aria-label="分层云量数据源">
        {LAYER_SOURCES.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setLayerSource(opt.id)}
            className="eva-seg-btn"
            aria-pressed={layerSource === opt.id}
            data-active={layerSource === opt.id}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
  const layerRows = rows.map(({ hour, source, layer }) => ({
    hour,
    source,
    low: layer?.cloudLow ?? NaN,
    mid: layer?.cloudMid ?? NaN,
    high: layer?.cloudHigh ?? NaN,
  }));
  const reported = layerRows.filter((row) => Number.isFinite(row.low));
  const coverage =
    reported.length +
    "/" +
    rows.length +
    " 小时 · 覆盖 " +
    Math.round((100 * reported.length) / Math.max(1, rows.length)) +
    "%";
  const nightWindowLabel =
    Number.isFinite(sunsetMs) && Number.isFinite(sunriseMs)
      ? `日落 ${eventTime(s.zone, s.twilight.sunset, false)} – 日出 ${eventTime(s.zone, s.twilight.sunrise, false)}`
      : "夜间观测时段";
  const peak = (k: "low" | "mid" | "high") => reported.reduce((m, r) => Math.max(m, r[k]), 0);
  const layerPeak = Math.max(peak("low"), peak("mid"), peak("high"));
  // A clear night draws an empty plot with repeated axis labels, so say so in words instead.
  const clear = reported.length === rows.length && reported.length > 0 && layerPeak === 0;
  // Under 4% the whole-number ticks would repeat ("1% 1% 1%"); show one decimal there.
  const formatLayerY = layerPeak < 4 ? (v: number) => (v === 0 ? "0%" : v.toFixed(1) + "%") : pct;

  // Target & Moon altitude curve + terrain horizon line across the dark night timeline
  const altRows = s.timeline.map((p) => {
    const hDeg = horizonAt(horizonDeg, p.azimuth) ?? NaN;
    return {
      hour: slotTime(s.zone, p),
      targetAlt: Math.max(0, p.altitude),
      moonAlt: Math.max(0, p.moonAlt),
      horizon: hDeg,
    };
  });
  const targetPeakAlt = s.timeline.reduce((m, p) => Math.max(m, p.altitude), -90);
  const moonPeakAlt = s.timeline.reduce((m, p) => Math.max(m, p.moonAlt), -90);
  const minSepSlots = s.timeline
    .filter((p) => p.altitude >= p.minimumAltitude && p.moonAlt > 0 && p.moonSep !== null)
    .map((p) => p.moonSep!);
  const minMoonSep = minSepSlots.length ? Math.min(...minSepSlots) : null;
  const changes = s.timeline.filter((p, i, all) => p.target !== all[i - 1]?.target);
  const automatic = !s.targetPlan && changes.length > 1;
  const targetLabel = s.targetPlan
    ? `[${s.targetPlan.code}] ${s.targetPlan.name}`
    : automatic
      ? "逐时最佳目标"
      : s.timeline[0]?.target;
  const hasHorizon = Boolean(horizonDeg?.length);
  // Automatic timelines can show other targets outside the primary runs.
  const peakSlot = s.timeline
    .filter((p) => p.track === s.target && p.altitude >= p.minimumAltitude)
    .sort((a, b) => b.altitude - a.altitude)[0];
  const direction = s.targetPlan ? s.targetPlan.avgAzimuthDeg : (peakSlot?.azimuth ?? null);
  const targetDirIdx = direction === null ? null : Math.round(direction / 45) % 8;
  const activeGlow = targetDirIdx !== null ? (s.lightPollution.directionGlow?.[targetDirIdx] ?? null) : null;
  const activeHorizon = direction === null ? null : horizonAt(horizonDeg, direction);

  return (
    <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <EvaLineChart
        title="NIGHT MULTI-MODEL CLOUD TRAJECTORY"
        titleJp="四模型夜间云量"
        description={`${s.name} · ${nightWindowLabel} · 缺报留空`}
        data={rows.map(({ hour, ec, aifs, icon, gfs }) => ({ hour, ec, aifs, icon, gfs }))}
        xKey="hour"
        max={100}
        limit={45}
        legend
        height={250}
        curve="linear"
        series={[
          { key: "ec", label: "ECMWF", tone: "amber" },
          { key: "aifs", label: s.aifs.referenceOnly ? "AIFS（参考）" : "AIFS(AI)", tone: "red" },
          { key: "icon", label: "ICON", tone: "mint" },
          { key: "gfs", label: "GFS", tone: "blue" },
        ]}
        formatY={pct}
        status={models.map((m) => ({
          label: m.model === "aifs" ? "AIFS" : m.model.toUpperCase(),
          value: pct(m.nightAvgCloud?.total),
        }))}
      />
      {reported.length ? (
        <EvaBarChart
          title="CLOUD LAYER THICKNESS PROFILE"
          titleJp="分层云量"
          description={
            clear
              ? `${layerSourceLabel} · ${nightWindowLabel} · ${coverage} · 低 / 中 / 高云均为 0%`
              : `${layerSourceLabel} · ${nightWindowLabel} · ${coverage}${reported.length < rows.length ? " · × 缺报" : ""}`
          }
          data={layerRows}
          tooltipLabel={(row) => row.hour + " · " + row.source}
          formatX={(v) => String(v).replace(/:00$/, "")}
          xKey="hour"
          series={[
            { key: "low", label: "低云", tone: "amber" },
            { key: "mid", label: "中云", tone: "mint" },
            { key: "high", label: "高云", tone: "blue" },
          ]}
          axes={!clear}
          legend
          height={250}
          formatY={formatLayerY}
          tags={
            clear
              ? [`低云 ${pct(peak("low"))}`, `中云 ${pct(peak("mid"))}`, `高云 ${pct(peak("high"))}`]
              : undefined
          }
          footer={layerSwitcher}
        />
      ) : (
        <div className="eva-card flex flex-col justify-between">
          <div>
            <div className="eva-card-head">
              <span className="eva-card-title">CLOUD LAYER THICKNESS PROFILE · 分层云量</span>
            </div>
            <p className="p-3 text-xs m-0" style={{ color: "var(--eu-muted)" }}>
              {layerSourceLabel} 分层云量暂无数据 · {coverage}
            </p>
          </div>
          <div className="px-3 pb-3">{layerSwitcher}</div>
        </div>
      )}

      {altRows.length > 0 && (
        <EvaLineChart
          title="TARGET & MOON ALTITUDE CURVE"
          titleJp={automatic ? "逐时最佳目标与月亮高度" : "目标与月亮高度"}
          description={
            automatic
              ? changes.map((p) => `${slotTime(s.zone, p)} ${p.target}`).join(" → ")
              : `${targetLabel} · 时段中点高度，地平线以下按 0° 显示`
          }
          data={altRows}
          xKey="hour"
          max={90}
          legend
          height={250}
          curve="linear"
          series={[
            { key: "targetAlt", label: automatic ? "逐时最佳目标仰角" : "目标仰角", tone: "mint" },
            { key: "moonAlt", label: "月亮高度", tone: "amber" },
            ...(hasHorizon ? [{ key: "horizon", label: "地形遮挡", tone: "red" as const }] : []),
          ]}
          formatY={(v) => `${Math.round(v)}°`}
          status={[
            { label: "逐时目标峰值", value: `${Math.round(targetPeakAlt)}°` },
            { label: "逐时月亮峰值", value: moonPeakAlt > 0 ? `${Math.round(moonPeakAlt)}°` : "地平线下" },
            {
              label: "逐时最小月距",
              value: minMoonSep !== null ? `${minMoonSep}°` : "—",
            },
          ]}
        />
      )}

      <div className="eva-card flex flex-col">
        <div className="eva-card-head">
          <span className="eva-card-title">AZIMUTH LIGHT & TERRAIN HORIZON · 方位光害与地形遮挡</span>
          <span className="eva-card-note">{hasHorizon ? "72 方位 · 0.2–50 km" : "地形未核验"}</span>
        </div>
        <div className="p-3 space-y-2.5 text-xs flex-1" style={{ fontFamily: "var(--eva-mono), monospace" }}>
          <div
            className="px-2.5 py-1.5 text-[11px]"
            style={{
              background: "var(--eu-surface-2)",
              border: "1px solid var(--eu-border-soft)",
            }}
          >
            {targetDirIdx !== null ? (
              <>
                <span style={{ color: "var(--eu-muted)" }}>
                  {s.targetPlan ? "目标平均方位 " : `${s.target} 逐时峰值方位 `}
                </span>
                <b style={{ color: "var(--eu-mint)" }}>{DIRS_CN[targetDirIdx]}</b>
                <span style={{ color: "var(--eu-muted)" }}> · 光害 </span>
                <b style={{ color: glowTone(activeGlow).color }}>{glowTone(activeGlow).label}</b>
                <span style={{ color: "var(--eu-muted)" }}> · 地形遮挡 </span>
                <b style={{ color: horizonTone(activeHorizon).color }}>{horizonTone(activeHorizon).label}</b>
              </>
            ) : (
              <span style={{ color: "var(--eu-muted)" }}>暂无主目标可用方位，以下为全向光害与地形遮挡参考</span>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-[11px]">
            {DIRS_CN.map((dir, i) => {
              const glow = s.lightPollution.directionGlow?.[i] ?? null;
              const hDeg = horizonAt(horizonDeg, i * 45);
              const isTargetDir = i === targetDirIdx;
              const g = glowTone(glow);
              const h = horizonTone(hDeg);
              return (
                <div
                  key={dir}
                  className="p-2"
                  style={{
                    background: isTargetDir
                      ? "color-mix(in srgb, var(--eu-mint) 12%, var(--eu-surface-2))"
                      : "var(--eu-surface-2)",
                    border: isTargetDir ? "1px solid var(--eu-mint)" : "1px solid var(--eu-border-soft)",
                  }}
                >
                  <div className="font-bold flex items-center justify-between">
                    <span style={{ color: isTargetDir ? "var(--eu-mint)" : "var(--eu-ink)" }}>{dir}</span>
                    {isTargetDir && (
                      <span className="text-[9px]" style={{ color: "var(--eu-mint)" }}>
                        目标
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[10px]" style={{ color: g.color }}>
                    光害 {g.label}
                  </div>
                  <div className="text-[10px]" style={{ color: h.color }}>
                    遮挡 {h.label}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[10px] m-0" style={{ color: "var(--eu-muted)" }}>
            光害取自 NASA VIIRS 8 和 24 公里亮度，机位高程来自 Open-Meteo / Copernicus。
            {hasHorizon
              ? "地形每隔 5° 采样 40 个距离，按目标方位预留 2° 余量。上表列出八个主要方位。"
              : "地形数据暂缺，评分和时段未计入山体遮挡。"}
            树木、建筑和局部山脊请现场确认。
            <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noreferrer">
              Mapzen Terrain Tiles
            </a>
            {" · "}
            <a
              href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"
              target="_blank"
              rel="noreferrer"
            >
              地形数据署名
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}
