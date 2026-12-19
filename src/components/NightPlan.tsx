import { localRange, localTime, slotTime } from "@/lib/localTime";
import { DAILY_MIN_SCORE, tripDescription } from "@/lib/recommendation";
import { ForecastTrust } from "./ForecastTrust";
import { useState } from "react";
import type { CandidateSpot, TimelineSlot } from "@/lib/types";

type ModelView = "consensus" | "ecmwf" | "aifs" | "icon" | "gfs";

export function pct(v?: number | null) {
  return v == null ? "—" : Math.round(v) + "%";
}
/** Fixed decimals, so raw floats such as 0.14300000000000002 never reach the page. */
export function num(v: number | null | undefined, digits = 1) {
  return v == null ? "—" : v.toFixed(digits);
}
export function lightLabel(s: CandidateSpot) {
  const l = s.lightPollution;
  if (l.source === "ESTIMATED") return "光害未知 · 暗空目标需补充实测 SQM";
  const value = l.source === "CALIBRATED" ? "用户实测 SQM " + l.sqm : "VIIRS 2016 估算 SQM " + num(l.sqm);
  return value + " · 约 B" + l.bortle;
}

export function travelLabel(s: CandidateSpot) {
  const description = tripDescription(s.trip, s.estDriveMin);
  if (!s.leaveAt || (!s.estDriveMin && !s.setupMinutes)) return description;
  const action = s.estDriveMin ? "预计出发" : "开始准备";
  return description + " · " + action + " " + localTime(s.zone, s.leaveAt, true);
}

export function SkyDetails({ spot }: { spot: CandidateSpot }) {
  const sky = spot.scores.deductions.filter((d) => d.key === "light" || d.key === "moon");
  if (!sky.length) return null;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="天光扣分">
      {sky.map((d) => (
        <span key={d.key}>
          {d.label} {d.delta}
        </span>
      ))}
      <span>{sky.at(-1)!.detail}</span>
    </span>
  );
}

function toneColor(level: "good" | "warn" | "bad" | "neutral"): string | undefined {
  if (level === "good") return "var(--eu-mint)";
  if (level === "warn") return "var(--eu-accent)";
  if (level === "bad") return "var(--eu-alert)";
  return undefined;
}

function scoreTone(v: number | null): "good" | "warn" | "bad" | "neutral" {
  if (v === null) return "neutral";
  if (v >= DAILY_MIN_SCORE) return "good";
  if (v >= 55) return "warn";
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
  if (v < 25) return "warn";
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
  const good = !!s.recommendedStart;
  const gap = s.windows[0]?.shortfallMinutes ?? 0;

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
      label: s.aifs.referenceOnly ? "AIFS（仅供参考）" : "EC AIFS (AI)",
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
      label: "MAGI 综合",
      available: s.consensusCloud !== null,
      index: s.scores.total,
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
      label: "当地时间（中点）",
      render: (p) => ({ text: slotTime(s.zone, p) }),
    },
    {
      label: modelView === "consensus" ? "时片质量" : `${modelView.toUpperCase()} 指数`,
      render: (p) => {
        const m = slotMetricsForModel(p, modelView);
        const v = s.isWater ? null : m.score;
        return { text: v === null ? "—" : String(v), color: toneColor(scoreTone(v)) };
      },
    },
    {
      label: "综合有效云量",
      render: (p) => ({ text: pct(p.effectiveCloud) }),
    },
    {
      label: "综合可信度",
      render: (p) => ({
        text: p.quality.confidence == null ? "—" : String(p.quality.confidence),
        color: p.quality.missing.length ? "var(--eu-alert)" : toneColor(scoreTone(p.quality.confidence)),
      }),
    },
    {
      label: "预报提前量",
      proOnly: true,
      render: (p) => ({ text: p.quality.leadBand }),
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
          return {
            text: m.missingPrecip ? "缺报" : "—",
            color: m.missingPrecip ? "var(--eu-accent)" : undefined,
          };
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
        const { seeing: v, jetStreamKmh } = slotMetricsForModel(p, modelView);
        return {
          text: v != null && jetStreamKmh == null ? num(v) + "估" : num(v),
          color: toneColor(indexTone(v)),
        };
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
        color: p.altitude >= 30 ? "var(--eu-mint)" : p.altitude < p.minimumAltitude ? "var(--eu-alert)" : undefined,
      }),
    },
    {
      label: "目标月距",
      render: (p) => {
        if (p.altitude < p.minimumAltitude || p.moonAlt <= 0 || p.moonSep === null)
          return { text: "—", color: "var(--eu-muted)" };
        return {
          text: `${p.moonSep}°`,
          color: p.moonSep < 30 ? "var(--eu-alert)" : p.moonSep < 60 ? "var(--eu-accent)" : "var(--eu-mint)",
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
            可用模型 {s.modelCount}/{s.decisionModelCount} · 逐时一致度 {pct(s.modelAgreementPct)}
          </span>
          <div className="eva-seg" role="group" aria-label="气象模型视角">
            {(
              [
                { id: "consensus", label: "MAGI综合" },
                { id: "ecmwf", label: "ECMWF" },
                { id: "aifs", label: s.aifs.referenceOnly ? "AIFS（参考）" : "AIFS(AI)" },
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <b>
            {s.target} · {s.profile}
          </b>
          <span>
            {s.durationMode === "strict" ? "严格满足" : "弹性时长"} · 期望 {s.desiredMinutes} 分钟 · 准备{" "}
            {s.setupMinutes} 分钟
          </span>
          <span>
            最长连续 {s.longestMinutes} 分钟 · 可评估覆盖 {s.coveragePct}%
          </span>
          {!good && s.scoreStart && (
            <span>
              {s.tier === "reference" ? "参考时片" : "候选窗口"} {localRange(s.zone, s.scoreStart, s.scoreEnd)} ·{" "}
              {s.scores.total} 分
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2" aria-label="拍摄建议">
          <b style={{ color: good ? "var(--eu-mint)" : "var(--eu-accent)" }}>
            拍摄建议 ·{" "}
            {good
              ? s.observationTag + " · " + localRange(s.zone, s.recommendedStart, s.recommendedEnd)
              : s.reason || "暂无可推荐的拍摄窗口"}
          </b>
          {good && gap > 0 && (
            <b style={{ color: "var(--eu-accent)" }}>
              选取 {s.desiredMinutes - gap}/{s.desiredMinutes} 分钟 · 比期望短 {gap} 分钟
            </b>
          )}
          {s.nextVisibleStart && (
            <span>下次达到可见高度 {localTime(s.zone, s.nextVisibleStart, true)}（未考虑天气）</span>
          )}
          <span>
            无月晴窗 {localRange(s.zone, s.darkClearStart, s.darkClearEnd)}
          </span>
        </div>
        <p aria-label="出行建议">
          <b>出行建议 · </b>{travelLabel(s)}
        </p>
        {s.potential && (
          <p>
            <b>机位潜力达成率 {s.potential.attainmentPct}%</b> · {s.tier === "reference" ? "参考时片" : "窗口"}
            {s.scores.total} 分 / 理论上限 {s.potential.ceiling} 分。仅保留本底光害，其余条件按理想值计算。
          </p>
        )}

        {!!s.limitations.length && <p>当晚主要限制 · {s.limitations.join(" / ")}</p>}
        {s.scoreAdvisories.map((note) => (
          <p key={note} style={{ color: "var(--eu-accent)" }}>
            评分时段 · {note}
          </p>
        ))}
        <ForecastTrust spot={s} />
        <p>各模型对比同一评分时段，其他气象指标为整晚概览。单模型分仅供参考。</p>
        {s.scores.total !== null && (
          <div className="flex flex-wrap gap-x-3 gap-y-1" aria-label="拍摄质量明细">
            <b>
              {s.profile} · {s.scores.total} / 100
            </b>
            {s.scores.deductions
              .filter((d) => d.key !== "light" && d.key !== "moon")
              .map((d) => (
                <span key={d.key}>
                  {d.label} {d.delta}
                </span>
              ))}
            <SkyDetails spot={s} />
            <span>日常拍摄从 {DAILY_MIN_SCORE} 分起推荐，须满足时长和预报要求。满时长且达到 85 分为优选。</span>
          </div>
        )}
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
                <th className="text-left">同目标同段评分</th>
                {modelCols.map((col) => (
                  <td key={col.key} className="font-bold" style={{ color: toneColor(scoreTone(col.index)) }}>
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
            * 综合云量按有效模型的相对权重计算。
            {s.aifs.referenceOnly
              ? "IFS、ICON、GFS 为 32∶24∶16，AIFS 仅供参考。"
              : "IFS、AIFS、ICON、GFS 为 32∶28∶24∶16。"}
            各模型独立计算天气和晴窗，降水缺报会中断晴窗。透明度可使用 GFS 能见度及共享空气质量数据。
            {modelCols.map(
              (col) =>
                col.shared.length > 0 && (
                  <span className="ml-2" key={col.key}>
                    {col.label} 引用{col.shared.join("、")}。
                  </span>
                ),
            )}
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
            <button>
              {!value && s.lightPollution.source === "CALIBRATED" ? "清除实测值" : "保存至收藏"}
            </button>
          </form>
        </div>
        <p style={{ color: "var(--eu-muted)" }}>
          逐时分取小时中点所在时片，窗口按重叠时长计算。风速与高空急流单位 km/h。方位灯光只作提示。
          {s.horizonDeg ? "推荐时段已计入地形遮挡估算。" : "地形未核验，时段未扣除山体遮挡。"}
          请另行确认道路通行情况。
        </p>
      </div>
    </section>
  );
}
