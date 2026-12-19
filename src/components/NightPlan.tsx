import { ForecastTrust } from "./ForecastTrust";
import { useState } from "react";
import type { CandidateSpot, TimelineSlot } from "@/lib/types";

type ModelView = "consensus" | "ecmwf" | "aifs" | "icon" | "gfs";

export function localTime(zone: string, iso: string | null, withDate = false) {
  return iso
    ? new Date(iso).toLocaleString("zh-CN", {
        timeZone: zone,
        hourCycle: "h23",
        hour: "2-digit",
        minute: "2-digit",
        ...(withDate ? { month: "2-digit", day: "2-digit" } : {}),
      })
    : "—";
}
export function pct(v?: number | null) {
  return v == null ? "—" : Math.round(v) + "%";
}
/** Fixed decimals, so raw floats such as 0.14300000000000002 never reach the page. */
export function num(v: number | null | undefined, digits = 1) {
  return v == null ? "—" : v.toFixed(digits);
}
export function lightLabel(s: CandidateSpot) {
  const l = s.lightPollution;
  return l.source === "ESTIMATED"
    ? "光害未知 · 评分采用中性假设"
    : (l.source === "CALIBRATED" ? "用户实测" : "VIIRS 2016 估算") + " SQM " + l.sqm + " · 约 B" + l.bortle;
}

function toneColor(level: "good" | "warn" | "bad" | "neutral"): string | undefined {
  if (level === "good") return "var(--eu-mint)";
  if (level === "warn") return "var(--eu-accent)";
  if (level === "bad") return "var(--eu-alert)";
  return undefined;
}

function scoreTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v >= 68) return "good";
  if (v >= 45) return "warn";
  return "bad";
}

function cloudTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v <= 15) return "good";
  if (v <= 45) return "warn";
  return "bad";
}

function indexTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v >= 3.8) return "good";
  if (v >= 2.8) return "warn";
  return "bad";
}

function dewTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v >= 3.5) return "good";
  if (v >= 1.8) return "warn";
  return "bad";
}

function windTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v <= 15) return "good";
  if (v <= 26) return "warn";
  return "bad";
}

function jetTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v <= 75) return "good";
  if (v <= 115) return "warn";
  return "bad";
}

function precipTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v < 15) return "good";
  if (v < 35) return "warn";
  return "bad";
}

function slotMetricsForModel(p: TimelineSlot, view: ModelView) {
  if (view === "consensus") {
    return {
      score: p.score,
      cloud: p.cloud,
      cloudLow: p.cloudLow,
      cloudMid: p.cloudMid,
      cloudHigh: p.cloudHigh,
      precipProb: p.precipProb,
      transparency: p.transparency,
      seeing: p.seeing,
      humidity: p.humidity,
      dewSpreadC: p.dewSpreadC,
      windSpeed10m: p.windSpeed10m,
      jetStreamKmh: p.jetStreamKmh,
      missingPrecip: p.precipProb === null,
    };
  }
  const m = p.models?.[view];
  if (!m) {
    return {
      score: p.modelScores?.[view] ?? null,
      cloud: p.modelClouds?.[view] ?? null,
      cloudLow: null,
      cloudMid: null,
      cloudHigh: null,
      precipProb: null,
      transparency: null,
      seeing: null,
      humidity: null,
      dewSpreadC: null,
      windSpeed10m: null,
      jetStreamKmh: null,
      missingPrecip: true,
    };
  }
  return m;
}

export function NightPlan({
  spot: s,
  save,
  saved,
  toggle,
}: {
  spot: CandidateSpot;
  save: (s: CandidateSpot, v?: number) => void;
  saved: boolean;
  toggle: (s: CandidateSpot) => void;
}) {
  const [value, setValue] = useState(
    s.lightPollution.source === "CALIBRATED" ? String(s.lightPollution.sqm) : "",
  );
  const [modelView, setModelView] = useState<ModelView>("consensus");
  const [proClock, setProClock] = useState(true);
  const time = (v: string | null) => localTime(s.zone, v);
  const good = !!s.recommendedStart;

  const modelCols = [
    {
      key: "ecmwf" as const,
      label: "ECMWF IFS",
      available: s.ecmwf.available,
      index: s.ecmwf.summary?.stargazingIndex ?? null,
      cloud: s.ecmwf.nightAvgCloud?.total ?? null,
      precip: s.ecmwf.summary?.maxPrecipProb ?? null,
      clearH: s.ecmwf.summary?.clearHours ?? 0,
      trans: s.ecmwf.summary?.transparencyIndex ?? null,
      seeing: s.ecmwf.summary?.seeingIndex ?? null,
      shared: s.ecmwf.summary?.sharedFields ?? [],
      missingPrecipHours: s.ecmwf.summary?.missingPrecipHours ?? 0,
    },
    {
      key: "aifs" as const,
      label: "EC AIFS (AI)",
      available: s.aifs.available,
      index: s.aifs.summary?.stargazingIndex ?? null,
      cloud: s.aifs.nightAvgCloud?.total ?? null,
      precip: s.aifs.summary?.maxPrecipProb ?? null,
      clearH: s.aifs.summary?.clearHours ?? 0,
      trans: s.aifs.summary?.transparencyIndex ?? null,
      seeing: s.aifs.summary?.seeingIndex ?? null,
      shared: s.aifs.summary?.sharedFields ?? [],
      missingPrecipHours: s.aifs.summary?.missingPrecipHours ?? 0,
    },
    {
      key: "icon" as const,
      label: "ICON",
      available: s.icon.available,
      index: s.icon.summary?.stargazingIndex ?? null,
      cloud: s.icon.nightAvgCloud?.total ?? null,
      precip: s.icon.summary?.maxPrecipProb ?? null,
      clearH: s.icon.summary?.clearHours ?? 0,
      trans: s.icon.summary?.transparencyIndex ?? null,
      seeing: s.icon.summary?.seeingIndex ?? null,
      shared: s.icon.summary?.sharedFields ?? [],
      missingPrecipHours: s.icon.summary?.missingPrecipHours ?? 0,
    },
    {
      key: "gfs" as const,
      label: "GFS",
      available: s.gfs.available,
      index: s.gfs.summary?.stargazingIndex ?? null,
      cloud: s.gfs.nightAvgCloud?.total ?? null,
      precip: s.gfs.summary?.maxPrecipProb ?? null,
      clearH: s.gfs.summary?.clearHours ?? 0,
      trans: s.gfs.summary?.transparencyIndex ?? null,
      seeing: s.gfs.summary?.seeingIndex ?? null,
      shared: s.gfs.summary?.sharedFields ?? [],
      missingPrecipHours: s.gfs.summary?.missingPrecipHours ?? 0,
    },
    {
      key: "consensus" as const,
      label: "MAGI 整晚",
      available: s.status !== "unavailable",
      index: s.nightScore,
      cloud: s.consensusCloud?.total ?? null,
      precip: s.atmosphere.precipProbPct,
      clearH: s.bestClearHours,
      trans: s.atmosphere.transparencyIndex,
      seeing: s.atmosphere.seeingIndex,
      shared: [],
      missingPrecipHours: 0,
    },
  ];

  const isTransShared = modelCols.some((col) => col.key === modelView && col.shared.length > 0);

  const rows: Array<{
    label: string;
    proOnly?: boolean;
    render: (p: TimelineSlot) => { text: string; color?: string };
  }> = [
    {
      label: "当地时间",
      render: (p) => ({ text: time(p.start) }),
    },
    {
      label: modelView === "consensus" ? "观星指数" : `${modelView.toUpperCase()} 指数`,
      render: (p) => {
        const m = slotMetricsForModel(p, modelView);
        const v = (modelView === "consensus" && s.status === "unavailable") || s.isWater ? null : m.score;
        return { text: v === null ? "—" : String(v), color: toneColor(scoreTone(v)) };
      },
    },
    {
      label: "综合可信度",
      render: (p) => ({text:p.quality.confidence == null ? "—" : String(p.quality.confidence),
        color:p.quality.missing.length ? "var(--eu-alert)" : toneColor(scoreTone(p.quality.confidence))}),
    },
    {
      label: "预报提前量",
      proOnly: true,
      render: (p) => ({text:p.quality.leadBand}),
    },
    {
      label: modelView === "consensus" ? "总云量" : `${modelView.toUpperCase()} 总云`,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).cloud;
        return { text: pct(v), color: toneColor(cloudTone(v)) };
      },
    },
    {
      label: "低云",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).cloudLow;
        return { text: pct(v), color: toneColor(cloudTone(v)) };
      },
    },
    {
      label: "中云",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).cloudMid;
        return { text: pct(v), color: toneColor(cloudTone(v)) };
      },
    },
    {
      label: "高云",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).cloudHigh;
        return { text: pct(v), color: toneColor(cloudTone(v)) };
      },
    },
    {
      label: "降水概率",
      proOnly: true,
      render: (p) => {
        const m = slotMetricsForModel(p, modelView);
        if (m.precipProb === null) {
          return { text: m.missingPrecip ? "缺报" : "—", color: m.missingPrecip ? "var(--eu-accent)" : undefined };
        }
        return { text: pct(m.precipProb), color: toneColor(precipTone(m.precipProb)) };
      },
    },
    {
      label: isTransShared ? "透明度*" : "透明度",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).transparency;
        return { text: num(v), color: toneColor(indexTone(v)) };
      },
    },
    {
      label: "视宁度",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).seeing;
        return { text: num(v), color: toneColor(indexTone(v)) };
      },
    },
    {
      label: "湿度",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).humidity;
        return {
          text: pct(v),
          color:
            v === null
              ? undefined
              : v >= 88
                ? "var(--eu-alert)"
                : v >= 75
                  ? "var(--eu-accent)"
                  : "var(--eu-mint)",
        };
      },
    },
    {
      label: "露点差",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).dewSpreadC;
        return {
          text: v === null ? "—" : `${num(v)}°`,
          color: toneColor(dewTone(v)),
        };
      },
    },
    {
      label: "地面风",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).windSpeed10m;
        return {
          text: v === null ? "—" : `${Math.round(v)}`,
          color: toneColor(windTone(v)),
        };
      },
    },
    {
      label: "高空急流",
      proOnly: true,
      render: (p) => {
        const v = slotMetricsForModel(p, modelView).jetStreamKmh;
        return {
          text: v === null ? "—" : `${Math.round(v)}`,
          color: toneColor(jetTone(v)),
        };
      },
    },
    {
      label: "月亮高度",
      render: (p) => ({
        text: `${p.moonAlt}°`,
        color: p.moonAlt < 0 ? "var(--eu-mint)" : p.moonAlt > 25 ? "var(--eu-accent)" : undefined,
      }),
    },
    {
      label: "目标",
      render: (p) => ({ text: p.target }),
    },
    {
      label: "目标仰角",
      render: (p) => ({
        text: `${p.altitude}°`,
        color: p.altitude >= 30 ? "var(--eu-mint)" : p.altitude < 15 ? "var(--eu-alert)" : undefined,
      }),
    },
    {
      label: "目标月距",
      render: (p) => {
        if (p.moonAlt <= 0 || p.moonSep === null) return { text: "—", color: "var(--eu-muted)" };
        return {
          text: `${p.moonSep}°`,
          color:
            p.moonSep < 30 ? "var(--eu-alert)" : p.moonSep < 60 ? "var(--eu-accent)" : "var(--eu-mint)",
        };
      },
    },
  ];

  const visibleRows = proClock ? rows : rows.filter((r) => !r.proOnly);

  return (
    <section className="night-plan text-xs">
      <div className="eva-card-head flex-wrap gap-2">
        <strong className="eva-card-title">
          专业晴天钟 & 四模型观星指数 · {s.name} / {s.zone}
        </strong>
        <div className="flex flex-wrap items-center gap-2">
          <span className="eva-card-note">
            可用模型 {s.modelCount}/4 · 逐时一致度 {pct(s.modelAgreementPct)}
          </span>
          <div className="eva-seg" role="group" aria-label="气象模型视角">
            {(
              [
                { id: "consensus", label: "MAGI综合" },
                { id: "ecmwf", label: "ECMWF" },
                { id: "aifs", label: "AIFS(AI)" },
                { id: "icon", label: "ICON" },
                { id: "gfs", label: "GFS" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setModelView(opt.id)}
                className="eva-seg-btn"
                data-active={modelView === opt.id}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setProClock((v) => !v)}
            className="eva-btn"
            data-active={proClock}
            data-tone="mint"
          >
            {proClock ? "专业晴天钟" : "精简视图"}
          </button>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {s.status === "unavailable" && <p role="status">当晚资料或观测条件不足，已暂停评分与推荐。</p>}
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <b style={{ color: good ? "var(--eu-mint)" : "var(--eu-accent)" }}>
            {good
              ? "建议观测 " + localTime(s.zone, s.recommendedStart, true) + " – " + time(s.recommendedEnd)
              : s.reason || "条件欠佳，暂不建议出行"}
          </b>
          {good && s.estDriveMin > 0 && (
            <span>预计出发 {localTime(s.zone, s.leaveAt, true)} · 车程按直线距离估算</span>
          )}
          <span>无月晴窗 {s.darkClearStart ? time(s.darkClearStart) + " – " + time(s.darkClearEnd) : "—"}</span>
        </div>

        <ForecastTrust spot={s} format={(v,date) => localTime(s.zone,v,date)} />
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-center">
            <thead>
              <tr>
                <th className="text-left">模型对比</th>
                {modelCols.map((col) => (
                  <th
                    key={col.key}
                    style={{
                      color: modelView === col.key ? "var(--eu-mint)" : undefined,
                      cursor: "pointer",
                    }}
                    onClick={() => setModelView(col.key)}
                  >
                    {col.label}
                    {!col.available && col.key !== "consensus" ? " (缺)" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th className="text-left">观星指数</th>
                {modelCols.map((col) => (
                  <td
                    key={col.key}
                    className="font-bold"
                    style={{ color: toneColor(scoreTone(col.index)) }}
                  >
                    {col.index ?? "—"}
                  </td>
                ))}
              </tr>
              <tr>
                <th className="text-left">总云量</th>
                {modelCols.map((col) => (
                  <td key={col.key} style={{ color: toneColor(cloudTone(col.cloud)) }}>
                    {pct(col.cloud)}
                  </td>
                ))}
              </tr>
              <tr>
                <th className="text-left">最高降水</th>
                {modelCols.map((col) => (
                  <td key={col.key} style={{ color: toneColor(precipTone(col.precip)) }}>
                    {pct(col.precip)}
                  </td>
                ))}
              </tr>
              <tr>
                <th className="text-left">晴空时长</th>
                {modelCols.map((col) => (
                  <td key={col.key}>
                    {col.available ? `${col.clearH}h` : "—"}
                    {col.missingPrecipHours > 0 ? (
                      <span style={{ color: "var(--eu-accent)" }}> (缺降水{col.missingPrecipHours}h)</span>
                    ) : null}
                  </td>
                ))}
              </tr>
              <tr>
                <th className="text-left">透明度*</th>
                {modelCols.map((col) => (
                  <td key={col.key} style={{ color: toneColor(indexTone(col.trans)) }}>
                    {num(col.trans)}
                  </td>
                ))}
              </tr>
              <tr>
                <th className="text-left">视宁度</th>
                {modelCols.map((col) => (
                  <td key={col.key} style={{ color: toneColor(indexTone(col.seeing)) }}>
                    {num(col.seeing)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="text-[11px] mt-1 mb-0" style={{ color: "var(--eu-muted)" }}>
            * 综合云量权重为 IFS 32%、AIFS 28%、ICON 24%、GFS 16%。各模型独立计算天气和晴窗，降水缺报会中断晴窗。透明度可使用 GFS 能见度及共享空气质量数据。
            {modelCols.map((col) => col.shared.length > 0 && (
              <span className="ml-2" key={col.key}>{col.label} 引用{col.shared.join("、")}。</span>
            ))}
          </p>
        </div>

        {/* Pro Clear Sky Clock hourly matrix */}
        {!!s.timeline.length && (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-center">
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.label}>
                    <th className="text-left">{row.label}</th>
                    {s.timeline.map((p) => {
                      const cell = row.render(p);
                      return (
                        <td key={p.start} style={{ color: cell.color }}>
                          {cell.text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span>{lightLabel(s)}</span>
          <button onClick={() => toggle(s)}>{saved ? "取消收藏" : "收藏此点"}</button>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save(s, value ? Number(value) : undefined);
            }}
          >
            <input
              aria-label="实测无月晴夜 SQM"
              type="number"
              min={15}
              max={23}
              step="0.01"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="无月晴夜 SQM"
            />
            <button>{!value && s.lightPollution.source === "CALIBRATED" ? "清除实测值" : "保存至收藏"}</button>
          </form>
        </div>
        <p style={{ color: "var(--eu-muted)" }}>
          逐时分按时段中点的目标高度估算，风速与高空急流单位 km/h。指定天体与银河模式参考对应方位 8 和 24
          公里的光害分布。{s.horizonDeg ? "推荐时段已计入地形遮挡估算。" : "地形未核验，时段未扣除山体遮挡。"}请另行确认道路通行情况。
        </p>
      </div>
    </section>
  );
}
