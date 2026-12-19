import { compassLabel, sightColors, type SightlineTimeline } from "@/lib/mapOverlay";
import type { CandidateSpot } from "@/lib/types";
import { pct } from "./NightPlan";
import { localRange, localTime } from "@/lib/localTime";

export function MapTimeline({
  spot,
  timeline,
  index,
  select,
  focus,
  focused,
}: {
  spot: CandidateSpot;
  timeline: SightlineTimeline;
  index: number;
  select: (index: number) => void;
  focus: () => void;
  focused: boolean;
}) {
  const { frames, preferred, runs } = timeline;
  const f = frames[index];
  if (!f) return <div className="map-time">{spot.reason || "无可用天文暗夜"}</div>;
  const time = (i: number, date = false) =>
    localTime(spot.zone, frames[i].time, date);
  const label = spot.targetPlan?.name ?? f.target;
  const color = sightColors[f.state];
  const targets = frames.flatMap((frame, i) => (frames[i - 1]?.target === frame.target ? [] : [i]));
  const run = runs.find((r) => r.first <= index && r.last >= index)!;
  const degrees = (v: number) => (Math.round(v) % 360) + "°";
  return (
    <section className="map-time" aria-label="拍摄方位时间轴">
      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
        <strong className="text-sm">{time(index, true)}</strong>
        <strong style={{ color }}>
          {label} · {f.reason}
        </strong>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={focus}>
            {focused ? "返回全图" : "聚焦机位"}
          </button>
          <button type="button" onClick={() => select(preferred)}>
            {spot.recommendedStart ? "回到推荐" : spot.scoreStart ? "回到评分" : "最高点"}
          </button>
        </div>
      </div>
      {targets.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="逐时目标切换">
          {targets.map((i, k) => {
            const end = targets[k + 1] ?? frames.length;
            const current = index >= i && index < end;
            const best = frames.slice(i, end).findIndex((frame) => frame.state === "best");
            const usable =
              best >= 0 ? best : frames.slice(i, end).findIndex((frame) => frame.state === "usable");
            return (
              <button
                type="button"
                key={i}
                aria-pressed={current}
                style={{ color: current ? color : "var(--eu-muted)" }}
                onClick={() => select(i + Math.max(0, usable))}
              >
                {time(i)} {frames[i].target}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-2 my-2">
        <button type="button" aria-label="上一时刻" disabled={!index} onClick={() => select(index - 1)}>
          −
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex gap-px h-1" aria-hidden="true">
            {runs.map((r) => (
              <span
                key={r.first}
                style={{ flex: r.last - r.first + 1, background: sightColors[frames[r.first].state] }}
              />
            ))}
          </div>
          <input
            type="range"
            aria-label="地图观测时间"
            aria-valuetext={time(index, true) + " " + label}
            className="w-full block cursor-pointer h-5"
            style={{ accentColor: color }}
            min={0}
            max={frames.length - 1}
            value={index}
            disabled={frames.length === 1}
            onChange={(e) => select(Number(e.currentTarget.value))}
          />
          <div className="flex justify-between text-[10px] text-[var(--eu-muted)]">
            <span>{time(0)}</span>
            <span>当地时间 · 5 分钟</span>
            <span>{time(frames.length - 1)}</span>
          </div>
        </div>
        <button
          type="button"
          aria-label="下一时刻"
          disabled={index === frames.length - 1}
          onClick={() => select(index + 1)}
        >
          +
        </button>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <span style={{ color }}>
          目标 {f.altitude > 0 ? compassLabel(f.azimuth) + " " + degrees(f.azimuth) : "未升起或已落下"} · 高度{" "}
          {f.altitude.toFixed(1)}°
        </span>
        <span>山脊 {f.ridge === null ? "未核验" : f.ridge.toFixed(1) + "°"}</span>
        <span style={{ color: "#facc15" }}>
          月亮 {f.moonUp ? degrees(f.moonAz) : f.moonAlt <= 0 ? "地平线下" : "山后"} · 高度{" "}
          {f.moonAlt.toFixed(1)}° · 月照 {f.illumination}%
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 mt-1">
        <span>时片 {f.score ?? "—"} 分</span>
        <span>逐时预报</span>
        <span>
          云量 {pct(f.slot.cloud)} · 有效 {pct(f.slot.effectiveCloud)}
        </span>
        <span>降水 {pct(f.slot.precipProb)}</span>
        <span>可信度 {f.slot.quality.confidence ?? "—"}</span>
        <span>AOD {f.slot.aod?.toFixed(2) ?? "—"}</span>
      </div>
      {f.slot.quality.advisories.map((note) => (
        <p key={note} style={{ color: "var(--eu-accent)" }}>
          {note}
        </p>
      ))}
      {(f.state === "best" || f.state === "usable") && run.last > run.first && (
        <div style={{ color }}>
          可拍方向 {localRange(spot.zone, frames[run.first].time, frames[run.last].time)} · {degrees(frames[run.first].azimuth)} →{" "}
          {degrees(frames[run.last].azimuth)}
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 mt-2 text-[10px]">
        <span style={{ color: sightColors.best }}>● 推荐可拍</span>
        <span style={{ color: sightColors.usable }}>● 备选可拍</span>
        <span style={{ color: sightColors.blocked }}>● 遮挡 / 过低</span>
        <span style={{ color: sightColors.poor }}>● 条件不足</span>
        <span style={{ color: sightColors.unknown }}>● 待核验</span>
        <span style={{ color: sightColors.down }}>● 地平线下</span>
        <span style={{ color: "var(--eu-muted)" }}>黄虚线为月亮 · 红弧为 ≥10° 山脊 · 轮廓表示遮挡角</span>
      </div>
    </section>
  );
}
