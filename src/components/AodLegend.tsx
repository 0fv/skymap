import { useEffect, useState } from "react";
import type { AodTimeWindow } from "@/lib/aod";
import { localTime } from "@/lib/localTime";

export function AodLegend({
  zone,
  time,
  clamped,
  spotAod,
  onWindow,
  failed,
}: {
  zone: string;
  time: string | null;
  clamped: boolean;
  spotAod: number | null;
  onWindow: (window: AodTimeWindow | null) => void;
  failed: boolean;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    function update() {
      fetch("/api/aod", { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((result) => {
          if (controller.signal.aborted) return;
          const value: AodTimeWindow | null = result?.window ?? null;
          setStatus(value ? "ready" : "error");
          onWindow(value);
        });
    }
    update();
    const timer = window.setInterval(update, 30 * 60000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      onWindow(null);
    };
  }, [retry, onWindow]);

  return (
    <aside aria-label="气溶胶观测图例" className="map-time flex flex-wrap items-center justify-between gap-2">
      <div>
        <strong>
          CAMS 模式估算 ·{" "}
          {status === "ready" && time
            ? localTime(zone, time, true)
            : status === "error"
              ? "预报时间获取失败，图层已停用"
              : "读取预报时间中"}
        </strong>
        {status === "ready" && (
          <span>
            {spotAod != null && ` · 时间轴逐小时机位 AOD ${spotAod.toFixed(2)}`}
            {clamped && " · 超出模式时效，已显示最近时刻"}
            {failed && " · 部分瓦片加载失败"}
          </span>
        )}
        {status === "error" && (
          <button
            type="button"
            onClick={() => {
              setStatus("loading");
              setRetry((v) => v + 1);
            }}
          >
            重试
          </button>
        )}
        <div className="text-[var(--eu-muted)]">
          全球连续模式预报（ECMWF CAMS 550 nm）· 随观测夜与时间轴按 3 小时同步
        </div>
      </div>
      {/* Sampled from ECMWF CAMS composition_aod550 style sh_BuYlRd_aod_lowthreshold (0.01 - 3). */}
      <div className="w-48 max-w-full text-[10px]">
        <div
          className="h-2"
          style={{
            background: "linear-gradient(90deg,#cfd6ea,#8b96be,#a0a68b,#e8e517,#f5a600,#f05a00,#e60000)",
          }}
        />
        <div className="flex justify-between">
          <span>0.01</span>
          <span>0.2</span>
          <span>0.4</span>
          <span>0.6</span>
          <span>高 AOD</span>
        </div>
      </div>
    </aside>
  );
}
