import { pct } from "./NightPlan";
import { Calendar, Zap } from "lucide-react";
import type { ScanResponse } from "@/lib/types";
export function ForecastCalendar({
  data,
  savedCount,
  onDay,
}: {
  data: ScanResponse;
  savedCount: number;
  onDay: (day: number) => void;
}) {
  return (
    <section className="grid grid-cols-1 xl:grid-cols-12 gap-3">
      {/* 5-Night Stargazing Calendar */}
      <div className="eva-card xl:col-span-7">
        <div className="eva-card-head">
          <span className="eva-card-title">
            <Calendar className="w-3.5 h-3.5" />
            未来 5 晚观星排期 · 点击切换
          </span>
          <span className="eva-card-note">
            {savedCount > 0 ? `已收藏 ${savedCount} 个私藏机位` : "支持收藏自选机位"}
          </span>
        </div>
        <div className="p-2.5">
          <div className="grid grid-cols-5 gap-1.5">
            {data.fiveNights.map((n) => {
              const active = n.dayOffset === data.dayOffset;
              return (
                <button
                  key={n.dayOffset}
                  type="button"
                  onClick={() => {
                    onDay(n.dayOffset);
                  }}
                  className="p-2 text-left cursor-pointer transition-colors"
                  style={{
                    background: active
                      ? "color-mix(in srgb, var(--eu-accent) 22%, transparent)"
                      : "var(--eu-surface-2)",
                    border: active ? "1.5px solid var(--eu-accent)" : "1px solid var(--eu-border-soft)",
                    fontFamily: "var(--eva-mono), monospace",
                  }}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className="font-bold"
                      style={{ color: active ? "var(--eu-accent)" : "var(--eu-ink)" }}
                    >
                      {n.weekdayCn}
                    </span>
                    {n.isWeekend && (
                      <span
                        className="px-1 text-[9px]"
                        style={{
                          background: "var(--eu-mint)",
                          color: "var(--eu-accent-ink)",
                          fontWeight: 700,
                        }}
                      >
                        周末
                      </span>
                    )}
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                    {n.dateLabel}
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline justify-between">
                    <span
                      className="text-sm font-bold"
                      style={{
                        color:
                          (n.bestScore ?? 0) >= 72
                            ? "var(--eu-mint)"
                            : (n.bestScore ?? 0) >= 52
                              ? "var(--eu-accent)"
                              : "var(--eu-alert)",
                      }}
                    >
                      {n.bestScore ?? "—"}
                    </span>
                    <span className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                      ☁{pct(n.avgCloudPct)} ☽{n.moonIllumPct}%
                    </span>
                  </div>
                  <div className="text-[10px]" style={{color:"var(--eu-muted)"}}>可信度 {n.confidence ?? "—"}</div>
                  <div className="truncate text-[10px]" title={n.bestName ?? ""}>
                    {n.bestName ?? "暂无推荐"}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* NOAA Space Weather Kp + Meteor Shower Alerts */}
      <div
        className="eva-card xl:col-span-5 flex flex-col"
        style={{ borderColor: data.spaceWeather.kp >= 5 ? "var(--eu-alert)" : undefined }}
      >
        <div className="eva-card-head">
          <span className="eva-card-title">
            <Zap className="w-3.5 h-3.5" />
            地磁极光与天象预警 // SPACE WEATHER
          </span>
          <span
            className="px-1.5 py-0.5 text-[10px] font-bold"
            style={{
              background:
                data.spaceWeather.kp >= 5
                  ? "var(--eu-alert)"
                  : "color-mix(in srgb, var(--eu-mint) 16%, transparent)",
              color: data.spaceWeather.kp >= 5 ? "var(--eu-accent-ink)" : "var(--eu-mint)",
            }}
          >
            Kp{" "}
            {data.spaceWeather.available ? data.spaceWeather.kp + " · " + data.spaceWeather.stormScale : "—"}
          </span>
        </div>
        <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
          <div className="text-[11px]" style={{ color: "var(--eu-ink)" }}>
            {data.spaceWeather.auroraAlert}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {data.meteorEvents.map((m) => (
              <div
                key={m.en}
                className="px-2 py-1 text-[10px]"
                style={{
                  background: "var(--eu-surface-2)",
                  border:
                    Math.abs(m.daysUntil) <= 2 ? "1px solid var(--eu-mint)" : "1px solid var(--eu-border-soft)",
                  fontFamily: "var(--eva-mono), monospace",
                }}
              >
                <div className="font-bold truncate" style={{ color: "var(--eu-accent)" }}>
                  {m.name}
                </div>
                <div className="flex items-center justify-between mt-0.5" style={{ color: "var(--eu-muted)" }}>
                  <span>{m.status}</span>
                  <span>ZHR {m.zhr}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
