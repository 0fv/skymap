import { Telescope, Sparkles, Crosshair, X } from "lucide-react";
import { TARGET_CATALOG } from "@/lib/targets";
import type { CandidateSpot } from "@/lib/types";
import { localTime } from "./NightPlan";

function glowRating(glow: number | null): { label: string; color: string } {
  if (glow === null) return { label: "未知", color: "var(--eu-muted)" };
  if (glow <= 35) return { label: `低光害 (${Math.round(glow)})`, color: "var(--eu-mint)" };
  if (glow <= 95) return { label: `中等光害 (${Math.round(glow)})`, color: "var(--eu-accent)" };
  return { label: `较强光害 (${Math.round(glow)})`, color: "var(--eu-alert)" };
}

export function TargetList({
  selectedSpot,
  targetCode,
  onSelectTarget,
}: {
  selectedSpot: CandidateSpot;
  targetCode: string | null;
  onSelectTarget: (code: string | null) => void;
}) {
  const plan = selectedSpot.targetPlan ?? null;
  const t = (iso: string | null) => localTime(selectedSpot.zone, iso);

  return (
    <div className="eva-card xl:col-span-4 flex flex-col">
      <div className="eva-card-head">
        <span className="eva-card-title">
          <Telescope className="w-3.5 h-3.5" />
          指定天体观测计划 // TARGET PLANNER
        </span>
        <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--eu-mint)" }} />
      </div>

      <div className="p-3 space-y-2.5 flex-1">
        {/* Custom target picker */}
        <div
          className="flex items-center gap-2"
          style={{ fontFamily: "var(--eva-mono), monospace" }}
        >
          <select
            aria-label="选择指定拍摄天体"
            value={targetCode ?? ""}
            onChange={(e) => onSelectTarget(e.target.value || null)}
            className="eva-input flex-1 text-xs py-1.5 px-2"
            style={{ paddingLeft: "0.5rem" }}
          >
            <option value="">自动季节目录目标（按模式）</option>
            {TARGET_CATALOG.map((item) => (
              <option key={item.code} value={item.code}>
                [{item.code}] {item.name} · {item.constellation} ({item.magnitude})
              </option>
            ))}
          </select>
          {targetCode && (
            <button
              type="button"
              onClick={() => onSelectTarget(null)}
              title="恢复自动目标"
              className="eva-btn"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Dedicated Target Plan Card when a specific object is locked */}
        {plan && (
          <div
            className="p-2.5 space-y-2 text-[11px]"
            style={{
              background: "color-mix(in srgb, var(--eu-mint) 8%, var(--eu-surface-2))",
              border: "1.5px solid var(--eu-mint)",
              fontFamily: "var(--eva-mono), monospace",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-xs" style={{ color: "var(--eu-mint)" }}>
                <Crosshair className="w-3 h-3 inline mr-1" />
                锁定目标 [{plan.code}] {plan.name}
              </span>
              <span style={{ color: "var(--eu-muted)" }}>
                {plan.constellation} · {plan.magnitude}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <div>
                <span style={{ color: "var(--eu-muted)" }}>升起 / 落下: </span>
                <b>
                  {plan.riseTime ? t(plan.riseTime) : plan.transitAltitudeDeg > 0 ? "整夜可见" : "—"} /{" "}
                  {plan.setTime ? t(plan.setTime) : plan.transitAltitudeDeg > 0 ? "不落" : "—"}
                </b>
              </div>
              <div>
                <span style={{ color: "var(--eu-muted)" }}>真实过中天: </span>
                <b>
                  {t(plan.transitTime)} ({plan.transitAltitudeDeg}°)
                </b>
              </div>
              <div>
                <span style={{ color: "var(--eu-muted)" }}>暗夜最高仰角: </span>
                <b
                  style={{
                    color:
                      plan.nightMaxAltitudeDeg >= 30
                        ? "var(--eu-mint)"
                        : plan.nightMaxAltitudeDeg >= 15
                          ? "var(--eu-accent)"
                          : "var(--eu-alert)",
                  }}
                >
                  {plan.nightMaxAltitudeDeg}° ({t(plan.nightPeakTime)})
                </b>
              </div>
              <div>
                <span style={{ color: "var(--eu-muted)" }}>最小月距: </span>
                <b
                  style={{
                    color:
                      plan.minMoonSeparationDeg === null
                        ? undefined
                        : plan.minMoonSeparationDeg < 30
                          ? "var(--eu-alert)"
                          : plan.minMoonSeparationDeg < 60
                            ? "var(--eu-accent)"
                            : "var(--eu-mint)",
                  }}
                >
                  {plan.minMoonSeparationDeg === null ? "—" : `${plan.minMoonSeparationDeg}°`}
                </b>
              </div>
              <div>
                <span style={{ color: "var(--eu-muted)" }}>方位光害: </span>
                <b style={{ color: glowRating(plan.directionGlow).color }}>
                  {plan.directionLabel}({plan.avgAzimuthDeg}°) · {glowRating(plan.directionGlow).label}
                </b>
              </div>
              {plan.horizonObstructionDeg !== null && (
                <div>
                  <span style={{ color: "var(--eu-muted)" }}>方位地形遮挡: </span>
                  <b
                    style={{
                      color:
                        plan.horizonObstructionDeg >= 15
                          ? "var(--eu-alert)"
                          : plan.horizonObstructionDeg >= 6
                            ? "var(--eu-accent)"
                            : "var(--eu-mint)",
                    }}
                  >
                    {plan.horizonObstructionDeg}°
                    {plan.horizonObstructionDeg >= 15
                      ? " (山体遮挡明显)"
                      : plan.horizonObstructionDeg >= 6
                        ? " (轻度遮挡)"
                        : " (视野开阔)"}
                  </b>
                </div>
              )}
              <div className="col-span-2">
                <span style={{ color: "var(--eu-muted)" }}>晴空可拍窗口: </span>
                <b
                  style={{
                    color: plan.clearObservableHours > 0 ? "var(--eu-mint)" : "var(--eu-alert)",
                  }}
                >
                  {plan.clearObservableStart && plan.clearObservableEnd
                    ? `${t(plan.clearObservableStart)}–${t(plan.clearObservableEnd)} (${plan.clearObservableHours}h)`
                    : plan.observableHours > 0
                      ? `天体可见 ${plan.observableHours}h，但云量/降水受阻`
                      : selectedSpot.horizonDeg ? "高度不足或受地形遮挡，暂不可拍" : "当晚高度不足，暂不可拍"}
                </b>
              </div>
            </div>
          </div>
        )}

        {/* Seasonal targets list (clicking any locks onto it) */}
        <div
          className="text-[10px] tracking-wider uppercase"
          style={{ color: "var(--eu-muted)", fontFamily: "var(--eva-mono), monospace" }}
        >
          当季推荐目标（点击可锁定并重排最佳机位）
        </div>
        {!selectedSpot.targets.length && <p className="text-xs">当晚暂无符合高度条件的目录目标</p>}
        {selectedSpot.targets.map((item) => {
          const active = targetCode?.toUpperCase() === item.code.toUpperCase();
          return (
            <button
              key={item.code}
              type="button"
              onClick={() => onSelectTarget(active ? null : item.code)}
              className="w-full text-left p-2.5 cursor-pointer transition-colors"
              style={{
                background: active
                  ? "color-mix(in srgb, var(--eu-accent) 14%, var(--eu-surface-2))"
                  : "var(--eu-surface-2)",
                border: active ? "1px solid var(--eu-accent)" : "1px solid var(--eu-border-soft)",
                fontFamily: "var(--eva-mono), monospace",
              }}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs" style={{ color: "var(--eu-accent)" }}>
                  [{item.code}] {item.name}
                </span>
                <span
                  className="text-[10px] px-1.5 py-0.5"
                  style={{
                    border: "1px solid var(--eu-border)",
                    color: "var(--eu-mint)",
                  }}
                >
                  {item.bestWindow}
                </span>
              </div>
              <div className="text-[11px] mt-1" style={{ color: "var(--eu-muted)" }}>
                {item.constellation} · {item.type} · 星等 {item.magnitude}
              </div>
              <div className="text-[11px] mt-1" style={{ color: "var(--eu-ink)" }}>
                {item.note}
              </div>
            </button>
          );
        })}
      </div>

      <div
        className="px-3.5 py-2 text-[10px]"
        style={{
          borderTop: "1px solid var(--eu-border-soft)",
          color: "var(--eu-muted)",
          fontFamily: "var(--eva-mono), monospace",
        }}
      >
        数据源: Open-Meteo (ECMWF IFS 0.25° / ECMWF AIFS AI / DWD ICON / NOAA GFS / Elevation / AQ) · NASA GIBS VIIRS Black
        Marble · NASA GIBS IR · SunCalc / Astronomy Engine
      </div>
    </div>
  );
}
