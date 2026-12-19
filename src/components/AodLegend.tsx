import { useEffect, useState } from "react";
import { aodUrl } from "@/lib/aod";
import { latLonToTilePixel } from "@/lib/utils";

export function AodLegend({
  spot,
  onDate,
  failed,
}: {
  spot: { lat: number; lon: number };
  onDate: (date: string | null) => void;
  failed: boolean;
}) {
  const [date, setDate] = useState<string | null>();
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState(0);
  const { lat, lon } = spot;
  useEffect(() => {
    const controller = new AbortController();
    function update() {
      fetch("/api/aod", { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((result) => {
          if (controller.signal.aborted) return;
          const value = result?.date ?? null;
          setDate(value);
          onDate(value);
        });
    }
    update();
    const timer = window.setInterval(update, 30 * 60000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      onDate(null);
    };
  }, [retry, onDate]);

  useEffect(() => {
    if (!date) return;
    const { tileX, tileY, px, py } = latLonToTilePixel(lat, lon, 6);
    const image = new Image();
    image.crossOrigin = "anonymous";
    setStatus("正在检查机位");
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error();
        ctx.drawImage(image, Math.floor(px), Math.floor(py), 1, 1, 0, 0, 1, 1);
        setStatus(ctx.getImageData(0, 0, 1, 1).data[3] ? "机位有观测" : "机位无观测数据");
      } catch {
        setStatus("机位覆盖未知");
      }
    };
    image.onerror = () => setStatus("机位瓦片加载失败");
    image.src = aodUrl(date, `6/${tileY}/${tileX}`);
    return () => {
      image.onload = image.onerror = null;
    };
  }, [date, lat, lon, retry]);

  return (
    <aside aria-label="气溶胶观测图例" className="map-time flex flex-wrap items-center justify-between gap-2">
      <div>
        <strong>
          MODIS 卫星观测 · {date ? date + " UTC" : date === null ? "日期获取失败，图层已停用" : "读取日期中"}
        </strong>
        {date && (
          <span>
            {" "}
            · {status}
            {failed && " · 部分瓦片加载失败"}
          </span>
        )}
        {date === null && (
          <button
            type="button"
            onClick={() => {
              setDate(undefined);
              setRetry((v) => v + 1);
            }}
          >
            重试
          </button>
        )}
        <div className="text-[var(--eu-muted)]">
          透明区域无数据 · 切换观测夜不会改变卫星日期，逐时预报见时间轴
        </div>
      </div>
      {/* Sampled from the GIBS v1.3 MODIS_Combined_Value_Added_AOD colour map. */}
      <div className="w-48 max-w-full text-[10px]">
        <div
          className="h-2"
          style={{ background: "linear-gradient(90deg,#fffcc7,#ffcb4e,#ff761f,#e8160b,#7d000e)" }}
        />
        <div className="flex justify-between">
          <span>0</span>
          <span>0.18</span>
          <span>0.36</span>
          <span>0.54</span>
          <span>高 AOD</span>
        </div>
      </div>
    </aside>
  );
}
