import { Telescope, Sparkles } from "lucide-react";
import type { CandidateSpot } from "@/lib/types";
export function TargetList({ selectedSpot }: { selectedSpot: CandidateSpot }) {
  return (
    <div
      className="xl:col-span-4 flex flex-col"
      style={{
        background: "var(--eu-surface)",
        border: "1.5px solid var(--eu-border)",
      }}
    >
      <div
        className="px-3.5 py-2.5 flex items-center justify-between text-xs"
        style={{
          background: "var(--eu-surface-2)",
          borderBottom: "1px solid var(--eu-border)",
          fontFamily: "var(--eva-mono), monospace",
        }}
      >
        <span className="font-bold flex items-center gap-1.5" style={{ color: "var(--eu-accent)" }}>
          <Telescope className="w-3.5 h-3.5" />
          当晚深空目标 · 高度 ≥20° // TARGET LIST
        </span>
        <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--eu-mint)" }} />
      </div>

      <div className="p-3 space-y-2.5 flex-1">
        {!selectedSpot.targets.length && <p>当晚暂无符合高度条件的目录目标</p>}
        {selectedSpot.targets.map((t) => (
          <div
            key={t.code}
            className="p-2.5"
            style={{
              background: "var(--eu-surface-2)",
              border: "1px solid var(--eu-border-soft)",
              fontFamily: "var(--eva-mono), monospace",
            }}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-xs" style={{ color: "var(--eu-accent)" }}>
                [{t.code}] {t.name}
              </span>
              <span
                className="text-[10px] px-1.5 py-0.5"
                style={{
                  border: "1px solid var(--eu-border)",
                  color: "var(--eu-mint)",
                }}
              >
                {t.bestWindow}
              </span>
            </div>
            <div className="text-[11px] mt-1" style={{ color: "var(--eu-muted)" }}>
              {t.constellation} · {t.type} · 星等 {t.magnitude}
            </div>
            <div className="text-[11px] mt-1" style={{ color: "var(--eu-ink)" }}>
              {t.note}
            </div>
          </div>
        ))}
      </div>

      <div
        className="px-3.5 py-2 text-[10px]"
        style={{
          borderTop: "1px solid var(--eu-border-soft)",
          color: "var(--eu-muted)",
          fontFamily: "var(--eva-mono), monospace",
        }}
      >
        数据源: Open-Meteo (ECMWF IFS 0.25° / DWD ICON / NOAA GFS / Elevation / AQ) · NASA GIBS VIIRS Black
        Marble · NASA GIBS IR · SunCalc Ephemeris
      </div>
    </div>
  );
}
