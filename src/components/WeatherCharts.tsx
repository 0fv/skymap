import type { CandidateSpot } from "@/lib/types";
import { localTime, pct } from "./NightPlan";
import { EvaLineChart } from "./evangelion/line-chart";
import { EvaBarChart } from "./evangelion/bar-chart";

export function WeatherCharts({ spot: s }: { spot: CandidateSpot }) {
  const models = [s.ecmwf, s.icon, s.gfs];
  const series = models.map((m) => new Map(m.hourly.map((p) => [Date.parse(p.time), p])));
  const start = Date.parse(s.timeline[0]?.start ?? "");
  if (!Number.isFinite(start)) return null;
  const rows = Array.from({ length: 24 }, (_, i) => {
    const t = (Math.floor(start / 3600000) - 4 + i) * 3600000;
    const [ec, icon, gfs] = series.map((m) => m.get(t));
    const layer = [icon, gfs, ec].find(
      (p) => p?.cloudLow != null && p.cloudMid !== null && p.cloudHigh !== null,
    );
    return {
      hour: localTime(s.zone, new Date(t).toISOString()),
      ec: ec?.cloudTotal ?? NaN,
      icon: icon?.cloudTotal ?? NaN,
      gfs: gfs?.cloudTotal ?? NaN,
      layer,
    };
  });
  return (
    <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <EvaLineChart
        title="24H MULTI-MODEL CLOUD TRAJECTORY"
        titleJp="三模型云量"
        description={s.name + " · 当晚前后 24 小时 · 缺报留空"}
        data={rows.map(({ hour, ec, icon, gfs }) => ({ hour, ec, icon, gfs }))}
        xKey="hour"
        max={100}
        limit={45}
        legend
        height={250}
        curve="linear"
        series={[
          { key: "ec", label: "ECMWF", tone: "amber" },
          { key: "icon", label: "ICON", tone: "mint" },
          { key: "gfs", label: "GFS", tone: "blue" },
        ]}
        formatY={pct}
        status={models.map((m) => ({ label: m.model.toUpperCase(), value: pct(m.nightAvgCloud?.total) }))}
      />
      {rows.slice(0, 18).some((r) => r.layer) ? (
        <EvaBarChart
          title="CLOUD LAYER THICKNESS PROFILE"
          titleJp="分层云量"
          description="逐时分层 · 优先 ICON，缺报时参考 GFS、ECMWF，仅显示有数据的时次"
          data={rows
            .slice(0, 18)
            .flatMap(({ hour, layer: p }) =>
              p ? [{ hour: hour.slice(0, 2), low: p.cloudLow!, mid: p.cloudMid!, high: p.cloudHigh! }] : [],
            )}
          xKey="hour"
          series={[
            { key: "low", label: "低云", tone: "amber" },
            { key: "mid", label: "中云", tone: "mint" },
            { key: "high", label: "高云", tone: "blue" },
          ]}
          axes
          legend
          height={250}
          formatY={pct}
        />
      ) : (
        <p className="p-3 text-xs">分层云量暂无数据</p>
      )}
    </section>
  );
}
