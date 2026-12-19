import { useState } from "react";
import type { CandidateSpot } from "@/lib/types";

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
export function lightLabel(s: CandidateSpot) {
  const l = s.lightPollution;
  return l.source === "ESTIMATED"
    ? "光害未知 · 评分采用中性假设"
    : (l.source === "CALIBRATED" ? "用户实测" : "VIIRS 2016 估算") + " SQM " + l.sqm + " · 约 B" + l.bortle;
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
  const time = (v: string | null) => localTime(s.zone, v);
  const good = !!s.recommendedStart;
  return (
    <section className="night-plan text-xs space-y-3 p-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <strong>
          逐时观测计划 · {s.name} / {s.zone}
        </strong>
        <span>
          可用模型 {s.modelCount}/3 · 一致度 {pct(s.modelAgreementPct)}
        </span>
      </div>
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
      {!!s.timeline.length && (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-center">
            <tbody>
              {["当地时间", "综合分", "云量", "月高", "目标", "目标高度"].map((label, i) => (
                <tr key={label}>
                  <th>{label}</th>
                  {s.timeline.map((p) => (
                    <td
                      key={p.start}
                      style={{
                        color: i === 1 && p.score !== null && p.score >= 68 ? "var(--eu-mint)" : undefined,
                      }}
                    >
                      {
                        [
                          time(p.start),
                          s.status === "unavailable" ? "—" : (p.score ?? "—"),
                          pct(p.cloud),
                          p.moonAlt + "°",
                          p.target,
                          p.altitude + "°",
                        ][i]
                      }
                    </td>
                  ))}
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
        逐时分按时段中点的目标高度估算，夜间总分还考虑连续晴窗。银河模式参考银心方向 8 和 24
        公里的灯光。流星雨按常年峰期和近似辐射点估算。地形遮挡与道路通行情况需另行确认。
      </p>
    </section>
  );
}
