"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Aperture,
  Bookmark,
  Camera,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Image as ImageIcon,
  RotateCw,
  Trash2,
} from "lucide-react";
import {
  CAMERA_GROUPS,
  CAMERA_PRESETS,
  REDUCER_PRESETS,
  TELESCOPE_BRANDS,
  TELESCOPE_PRESETS,
  findCameraPreset,
  findTelescopePreset,
  type CameraGroup,
  type TelescopeBrand,
} from "@/data/equipment";
import {
  SKY_SURVEYS,
  evaluateTargetFraming,
  formatAngleDeg,
  formatTargetSize,
  type EquipmentConfig,
  type FramingGrade,
  type OpticalMetrics,
  type SavedEquipmentProfile,
  type SkySurveyId,
  type TargetFraming,
} from "@/lib/optics";
import { renderChinaVoCutout } from "@/lib/hips";
import type { SkyTarget, SkyTargetCategory } from "@/lib/types";

export function framingTone(grade: FramingGrade): { color: string; bg: string } {
  switch (grade) {
    case "ideal":
      return {
        color: "var(--eu-mint)",
        bg: "color-mix(in srgb, var(--eu-mint) 14%, var(--eu-surface-2))",
      };
    case "wide":
      return {
        color: "#38bdf8",
        bg: "color-mix(in srgb, #38bdf8 14%, var(--eu-surface-2))",
      };
    case "mosaic":
      return {
        color: "var(--eu-accent)",
        bg: "color-mix(in srgb, var(--eu-accent) 14%, var(--eu-surface-2))",
      };
    case "small":
      return {
        color: "var(--eu-alert)",
        bg: "color-mix(in srgb, var(--eu-alert) 12%, var(--eu-surface-2))",
      };
    default:
      return {
        color: "var(--eu-muted)",
        bg: "var(--eu-surface-2)",
      };
  }
}

export interface PreviewTarget {
  code: string;
  name: string;
  category?: SkyTargetCategory;
  sizeArcmin?: [number, number] | null;
  paDeg?: number | null;
  raDeg?: number | null;
  decDeg?: number | null;
}

function FovFramingPreview({
  metrics,
  target,
  framing,
  isLocked,
  onSetRotation,
  onLockTarget,
}: {
  metrics: OpticalMetrics;
  target: PreviewTarget | null;
  framing: TargetFraming | null;
  isLocked: boolean;
  onSetRotation: (deg: number) => void;
  onLockTarget?: (code: string) => void;
}) {
  const [surveyMode, setSurveyMode] = useState<SkySurveyId | "schematic">("CDS/P/DSS2/color");
  const [renderState, setRenderState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [retryNonce, setRetryNonce] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const vbW = 640;
  const vbH = 440;
  const cx = vbW / 2;
  const cy = vbH / 2;

  const upperCode = target?.code.trim().toUpperCase() ?? "";
  const isMoon = target?.category === "lunar" || upperCode === "MOON";
  const isPlanet =
    target?.category === "planet" ||
    ["JUPITER", "SATURN", "MARS", "VENUS", "MERCURY", "URANUS", "NEPTUNE"].includes(upperCode);
  const isSolarSystem = isMoon || isPlanet;

  const canUseRealSky =
    surveyMode !== "schematic" &&
    target != null &&
    target.raDeg != null &&
    target.decDeg != null &&
    !isSolarSystem &&
    metrics.fovDiagonalDeg <= 18;

  // Size cutout from sensor diagonal so rotating 0°–359° never clips corners or reloads the sky photo
  const cutoutFovW = Math.min(24, Math.max(0.08, metrics.fovDiagonalDeg * 1.24 * (vbW / vbH)));
  const cutoutFovH = cutoutFovW * (vbH / vbW);

  const raDeg = target?.raDeg ?? null;
  const decDeg = target?.decDeg ?? null;

  useEffect(() => {
    if (!canUseRealSky || raDeg == null || decDeg == null) {
      setRenderState("idle");
      return;
    }
    const controller = new AbortController();
    setRenderState("loading");
    const timer = window.setTimeout(async () => {
      const canvas = canvasRef.current;
      if (!canvas || controller.signal.aborted) return;
      const ok = await renderChinaVoCutout({
        canvas,
        raDeg,
        decDeg,
        fovWidthDeg: cutoutFovW,
        survey: surveyMode as SkySurveyId,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setRenderState(ok ? "ready" : "error");
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [canUseRealSky, cutoutFovW, decDeg, raDeg, retryNonce, surveyMode]);

  const showRealImage = canUseRealSky && renderState === "ready";
  const isImageLoading = canUseRealSky && renderState === "loading";

  // Frame rectangle geometry: exact angular scale when real sky is active, diagonal-safe fit when schematic
  let frameW: number;
  let frameH: number;
  if (showRealImage) {
    frameW = Math.min(vbW - 24, Math.max(24, (metrics.fovWidthDeg / cutoutFovW) * vbW));
    frameH = Math.min(vbH - 24, Math.max(24, (metrics.fovHeightDeg / cutoutFovH) * vbH));
  } else {
    const diagPx = Math.min(vbW, vbH) - 100;
    const aspect = metrics.fovWidthArcmin / Math.max(0.01, metrics.fovHeightArcmin);
    frameH = diagPx / Math.hypot(aspect, 1);
    frameW = frameH * aspect;
  }
  const fx = (vbW - frameW) / 2;
  const fy = (vbH - frameH) / 2;
  const rotTransform = `rotate(${metrics.rotationDeg} ${cx} ${cy})`;

  // Target ellipse scaled to frame pixels (shown in schematic mode or while loading)
  const pxPerArcmin = frameW / Math.max(0.01, metrics.fovWidthArcmin);
  const size = framing?.sizeArcmin ?? target?.sizeArcmin ?? null;
  const rawRx = size ? (size[0] * pxPerArcmin) / 2 : 0;
  const rawRy = size ? (size[1] * pxPerArcmin) / 2 : 0;
  const rx = size ? Math.max(5, Math.min(rawRx, vbW * 0.65)) : 0;
  const ry = size ? Math.max(5, Math.min(rawRy, vbH * 0.65)) : 0;
  const tone = framing ? framingTone(framing.grade) : framingTone("unknown");
  const mosaic = framing?.mosaicGrid;

  return (
    <div
      className="p-2.5 flex flex-col gap-2"
      style={{
        background: "var(--eu-surface-2)",
        border: "1px solid var(--eu-border-soft)",
        fontFamily: "var(--eva-mono), monospace",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <span className="truncate font-bold" style={{ color: "var(--eu-ink)" }}>
          <Crosshair className="w-3 h-3 inline mr-1" style={{ color: "var(--eu-mint)" }} />
          {target ? `构图预览 · [${target.code}] ${target.name}` : "视场构图预览"}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <select
            aria-label="选择巡天底图源"
            value={surveyMode}
            onChange={(e) => setSurveyMode(e.target.value as SkySurveyId | "schematic")}
            className="eva-input text-[10px] py-0.5 px-1.5"
            style={{ paddingLeft: "0.35rem" }}
          >
            {SKY_SURVEYS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
            <option value="schematic">比例示意图</option>
          </select>
          <button
            type="button"
            onClick={() => onSetRotation((metrics.rotationDeg + 90) % 360)}
            className="eva-btn text-[10px] py-0.5 px-1.5 shrink-0"
            title="顺时针旋转 90°"
          >
            <RotateCw className="w-3 h-3 inline mr-1" />
            +90°
          </button>
          {target && onLockTarget && !isLocked && (
            <button
              type="button"
              onClick={() => onLockTarget(target.code)}
              className="eva-btn eva-btn-mint text-[10px] py-0.5 px-1.5 shrink-0"
              title="以此天体锁定并重算全网机位观测窗口"
            >
              锁定测算
            </button>
          )}
        </div>
      </div>

      <div
        className="relative w-full aspect-[16/11] flex items-center justify-center overflow-hidden"
        style={{
          background: "#06090e",
          border: "1px solid var(--eu-border-soft)",
        }}
      >
        {/* Fast domestic China-VO HiPS tile canvas (https://hips.china-vo.org/) */}
        <canvas
          ref={canvasRef}
          width={480}
          height={330}
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover select-none"
          style={{ opacity: showRealImage ? 1 : 0, transition: "opacity 200ms ease" }}
        />

        {/* Exact-scale SVG FOV overlay supporting full 0°–359° rotation */}
        <svg
          viewBox={`0 0 ${vbW} ${vbH}`}
          className="relative z-10 w-full h-full"
          role="img"
          aria-label={
            target
              ? `${target.name} 在当前视场中的构图比例预览（旋转 ${metrics.rotationDeg}°）`
              : "当前器材视场比例预览"
          }
        >
          <defs>
            <mask id="fov-crop-mask">
              <rect x={0} y={0} width={vbW} height={vbH} fill="white" />
              <rect
                x={fx}
                y={fy}
                width={frameW}
                height={frameH}
                fill="black"
                transform={rotTransform}
              />
            </mask>
          </defs>

          {/* Subtle starfield dots only in schematic / fallback mode */}
          {(!showRealImage || isImageLoading) &&
            [
              [50, 44], [140, 88], [260, 36], [470, 62], [580, 118],
              [82, 290], [210, 370], [430, 342], [556, 382], [350, 102],
            ].map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 2 : 1.3} fill="rgba(255,255,255,0.28)" />
            ))}

          {/* Dim outer region outside the rotated sensor crop when real sky photo is loaded */}
          {showRealImage && (
            <rect
              x={0}
              y={0}
              width={vbW}
              height={vbH}
              fill="rgba(4, 7, 12, 0.54)"
              mask="url(#fov-crop-mask)"
            />
          )}

          {/* Rotatable Sensor FOV group */}
          <g transform={rotTransform}>
            {/* Mosaic guide box if target exceeds single frame */}
            {mosaic && (mosaic[0] > 1 || mosaic[1] > 1) && (
              <rect
                x={cx - frameW * 0.65}
                y={cy - frameH * 0.65}
                width={frameW * 1.3}
                height={frameH * 1.3}
                fill="none"
                stroke="var(--eu-accent)"
                strokeWidth={1.5}
                strokeDasharray="6 5"
                opacity={0.55}
              />
            )}

            {/* Sensor FOV Frame */}
            <rect
              x={fx}
              y={fy}
              width={frameW}
              height={frameH}
              fill={showRealImage ? "none" : "rgba(56, 189, 248, 0.06)"}
              stroke="var(--eu-mint)"
              strokeWidth={2.4}
            />

            {/* Top-edge camera orientation tick so 0° vs 180° is unmistakable */}
            <polygon
              points={`${cx},${fy - 8} ${cx - 6},${fy} ${cx + 6},${fy}`}
              fill="var(--eu-mint)"
            />

            {/* Center reticle */}
            <line x1={cx - 12} y1={cy} x2={cx + 12} y2={cy} stroke="rgba(255,255,255,0.45)" strokeWidth={1.2} />
            <line x1={cx} y1={cy - 12} x2={cx} y2={cy + 12} stroke="rgba(255,255,255,0.45)" strokeWidth={1.2} />
          </g>

          {/* Exact-scale Moon disk or schematic target ellipse */}
          {size && (!showRealImage || isImageLoading) && (
            isMoon ? (
              <g>
                <defs>
                  <radialGradient id="moon-disk-grad" cx="38%" cy="35%" r="65%">
                    <stop offset="0%" stopColor="#f8fafc" />
                    <stop offset="68%" stopColor="#cbd5e1" />
                    <stop offset="100%" stopColor="#64748b" />
                  </radialGradient>
                </defs>
                <circle
                  cx={cx}
                  cy={cy}
                  r={rx}
                  fill="url(#moon-disk-grad)"
                  stroke="#e2e8f0"
                  strokeWidth={1.2}
                />
                {/* Subtle lunar maria */}
                <circle cx={cx - rx * 0.25} cy={cy - rx * 0.18} r={rx * 0.28} fill="rgba(71,85,105,0.32)" />
                <circle cx={cx + rx * 0.18} cy={cy - rx * 0.22} r={rx * 0.22} fill="rgba(71,85,105,0.28)" />
                <circle cx={cx + rx * 0.22} cy={cy + rx * 0.14} r={rx * 0.18} fill="rgba(71,85,105,0.24)" />
              </g>
            ) : (
              <g transform={target?.paDeg ? `rotate(${target.paDeg} ${cx} ${cy})` : undefined}>
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={ry}
                  fill={tone.color}
                  fillOpacity={0.2}
                  stroke={tone.color}
                  strokeWidth={2.5}
                  strokeDasharray={rawRx > frameW / 2 ? "8 4" : undefined}
                />
                {rawRx <= 8 && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={15}
                    fill="none"
                    stroke={tone.color}
                    strokeWidth={1.4}
                    strokeDasharray="4 4"
                  />
                )}
              </g>
            )
          )}

          {/* Top HUD: FOV + Rotation angle */}
          <rect x={10} y={10} width={235} height={22} rx={2} fill="rgba(6, 9, 14, 0.78)" />
          <text x={18} y={25} fontSize={12.5} fill="var(--eu-mint)">
            FOV {formatAngleDeg(metrics.fovWidthDeg)}×{formatAngleDeg(metrics.fovHeightDeg)} · 旋转 {metrics.rotationDeg}°
          </text>

          {/* Top-right N↑ compass indicator */}
          <rect x={vbW - 58} y={10} width={48} height={22} rx={2} fill="rgba(6, 9, 14, 0.78)" />
          <text x={vbW - 34} y={25} textAnchor="middle" fontSize={11.5} fill="rgba(255,255,255,0.75)">
            N↑ E←
          </text>

          {size && (
            <>
              <rect x={vbW - 186} y={vbH - 28} width={176} height={20} rx={2} fill="rgba(6, 9, 14, 0.78)" />
              <text
                x={vbW - 98}
                y={vbH - 14}
                textAnchor="middle"
                fontSize={12}
                fill={tone.color}
              >
                目标视尺寸 {formatTargetSize(size)}
              </text>
            </>
          )}
        </svg>

        {/* Loading / source status badge */}
        <div
          className="absolute bottom-1.5 left-1.5 z-20 px-1.5 py-0.5 text-[9px] flex items-center gap-1.5"
          style={{
            background: "rgba(6, 9, 14, 0.82)",
            color: "var(--eu-muted)",
            border: "1px solid var(--eu-border-soft)",
          }}
        >
          <ImageIcon className="w-2.5 h-2.5" />
          <span>
            {isImageLoading
              ? "正在从 China-VO 加载实拍巡天瓦片..."
              : showRealImage
                ? `${SKY_SURVEYS.find((s) => s.id === surveyMode)?.label ?? "DSS2"} · China-VO 国内源`
                : isSolarSystem
                  ? isMoon
                    ? "月面 (视直径 31.1') · 精确比例圆盘"
                    : "太阳系行星 · 比例示意图"
                  : metrics.fovDiagonalDeg > 18
                    ? "超广角视场 (>18°) · 比例示意图"
                    : renderState === "error"
                      ? "巡天底图加载失败 · 已切回示意图"
                      : "比例示意图"}
          </span>
          {renderState === "error" && (
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="underline cursor-pointer"
              style={{ color: "var(--eu-mint)" }}
            >
              重试
            </button>
          )}
        </div>
      </div>

      {/* 0°–359° continuous camera rotation control bar */}
      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
        <span style={{ color: "var(--eu-muted)" }}>旋转角</span>
        <input
          type="range"
          aria-label="相机构图旋转角度 (0至359度)"
          min={0}
          max={359}
          step={1}
          value={metrics.rotationDeg}
          onChange={(e) => onSetRotation(Number(e.target.value))}
          className="flex-1 min-w-[90px] accent-emerald-400 cursor-pointer"
        />
        <span className="w-8 text-right font-bold" style={{ color: "var(--eu-mint)" }}>
          {metrics.rotationDeg}°
        </span>
        {[0, 45, 90, 135].map((deg) => (
          <button
            key={deg}
            type="button"
            onClick={() => onSetRotation(deg)}
            className="px-1.5 py-0.25 cursor-pointer"
            style={{
              border:
                metrics.rotationDeg === deg
                  ? "1px solid var(--eu-mint)"
                  : "1px solid var(--eu-border-soft)",
              color: metrics.rotationDeg === deg ? "var(--eu-mint)" : "var(--eu-muted)",
            }}
          >
            {deg}°
          </button>
        ))}
        {target?.paDeg != null && (
          <button
            type="button"
            onClick={() => onSetRotation(((target.paDeg! % 360) + 360) % 360)}
            className="px-1.5 py-0.25 cursor-pointer"
            style={{
              border: "1px solid var(--eu-accent)",
              color: "var(--eu-accent)",
            }}
            title={`对齐目标星表方位角 PA ${target.paDeg}°`}
          >
            对齐PA({target.paDeg}°)
          </button>
        )}
      </div>

      {framing && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
          <span
            className="px-1.5 py-0.5 font-bold"
            style={{
              color: tone.color,
              background: tone.bg,
              border: `1px solid ${tone.color}`,
            }}
          >
            {framing.label}
          </span>
          <span className="text-[10px] flex-1 text-right" style={{ color: "var(--eu-muted)" }}>
            {framing.detail}
          </span>
        </div>
      )}
    </div>
  );
}

export const EquipmentPanel = memo(function EquipmentPanel({
  config,
  metrics,
  savedProfiles,
  onChange,
  onSaveProfile,
  onDeleteProfile,
  previewTarget,
  lockedTargetCode,
  tonightTargets,
  onPreviewTarget,
  onLockTarget,
}: {
  config: EquipmentConfig;
  metrics: OpticalMetrics;
  savedProfiles: SavedEquipmentProfile[];
  onChange: (next: EquipmentConfig) => void;
  onSaveProfile: (label: string) => void;
  onDeleteProfile: (id: string) => void;
  previewTarget: PreviewTarget | null;
  lockedTargetCode: string | null;
  tonightTargets: SkyTarget[];
  onPreviewTarget: (target: PreviewTarget) => void;
  onLockTarget: (code: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);

  const selectedScope = config.telescopeId === "custom" ? undefined : findTelescopePreset(config.telescopeId);
  const selectedCam = config.cameraId === "custom" ? undefined : findCameraPreset(config.cameraId);

  const [scopeBrand, setScopeBrand] = useState<TelescopeBrand | "custom">(
    selectedScope ? selectedScope.brand : config.telescopeId === "custom" ? "custom" : "sharpstar",
  );
  const [camGroup, setCamGroup] = useState<CameraGroup | "custom">(
    selectedCam ? selectedCam.group : config.cameraId === "custom" ? "custom" : "zwo",
  );

  const activeBrand: TelescopeBrand | "custom" =
    config.telescopeId === "custom" ? "custom" : (selectedScope?.brand ?? scopeBrand);
  const activeCamGroup: CameraGroup | "custom" =
    config.cameraId === "custom" ? "custom" : (selectedCam?.group ?? camGroup);

  const scopesInBrand = useMemo(
    () => (activeBrand === "custom" ? [] : TELESCOPE_PRESETS.filter((t) => t.brand === activeBrand)),
    [activeBrand],
  );
  const camerasInGroup = useMemo(
    () => (activeCamGroup === "custom" ? [] : CAMERA_PRESETS.filter((c) => c.group === activeCamGroup)),
    [activeCamGroup],
  );

  const previewFraming = useMemo(() => {
    if (!previewTarget) return null;
    return evaluateTargetFraming(metrics, {
      code: previewTarget.code,
      category: "category" in previewTarget ? previewTarget.category : undefined,
      sizeArcmin: previewTarget.sizeArcmin,
    });
  }, [metrics, previewTarget]);

  const topFittedTargets = useMemo(() => {
    return tonightTargets
      .map((item) => ({
        item,
        framing: evaluateTargetFraming(metrics, item),
      }))
      .filter((x) => x.framing.grade === "ideal" || x.framing.grade === "wide")
      .sort(
        (a, b) =>
          b.framing.fitScore - a.framing.fitScore ||
          (b.item.rankingScore ?? 0) - (a.item.rankingScore ?? 0),
      )
      .slice(0, 4);
  }, [metrics, tonightTargets]);

  const handleBrandSelect = (brand: TelescopeBrand | "custom") => {
    setScopeBrand(brand);
    if (brand === "custom") {
      onChange({
        ...config,
        telescopeId: "custom",
        customApertureMm: selectedScope?.apertureMm ?? config.customApertureMm,
        customFocalLengthMm: selectedScope?.focalLengthMm ?? config.customFocalLengthMm,
        customImageCircleMm: selectedScope?.imageCircleMm ?? config.customImageCircleMm,
      });
      return;
    }
    const first = TELESCOPE_PRESETS.find((t) => t.brand === brand);
    if (first) {
      onChange({
        ...config,
        telescopeId: first.id,
        reducerFactor: first.recommendedReducers?.[0] ?? 1.0,
      });
    }
  };

  const handleCamGroupSelect = (group: CameraGroup | "custom") => {
    setCamGroup(group);
    if (group === "custom") {
      onChange({
        ...config,
        cameraId: "custom",
        customSensorWidthMm: selectedCam?.sensorWidthMm ?? config.customSensorWidthMm,
        customSensorHeightMm: selectedCam?.sensorHeightMm ?? config.customSensorHeightMm,
        customPixelSizeUm: selectedCam?.pixelSizeUm ?? config.customPixelSizeUm,
      });
      return;
    }
    const first = CAMERA_PRESETS.find((c) => c.group === group);
    if (first) {
      onChange({ ...config, cameraId: first.id });
    }
  };

  const defaultProfileLabel = `${metrics.telescopeName}${
    config.reducerFactor !== 1 ? ` ×${config.reducerFactor}` : ""
  } + ${metrics.cameraName.split(" ")[0]}`;

  return (
    <section className="eva-card" aria-label="器材配置与视场计算">
      <div className="eva-card-head">
        <span className="eva-card-title">
          <Aperture className="w-3.5 h-3.5" />
          器材与视场计算 // OPTICS &amp; FOV PLANNER
        </span>
        <div
          className="flex items-center gap-2 text-[11px]"
          style={{ fontFamily: "var(--eva-mono), monospace" }}
        >
          <span className="hidden sm:inline" style={{ color: "var(--eu-mint)" }}>
            {metrics.telescopeName} ({Math.round(metrics.effectiveFocalLengthMm)}mm f/
            {metrics.effectiveFRatio.toFixed(1)}) · FOV {formatAngleDeg(metrics.fovWidthDeg)}×
            {formatAngleDeg(metrics.fovHeightDeg)} · {metrics.pixelScaleArcsec.toFixed(2)}&quot;/px
          </span>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="eva-btn py-0.5 px-1.5 text-[10px]"
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <>
                展开配置 <ChevronDown className="w-3 h-3 inline" />
              </>
            ) : (
              <>
                收起 <ChevronUp className="w-3 h-3 inline" />
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-3.5 grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left 7 cols: Telescope + Reducer + Camera controls */}
          <div
            className="xl:col-span-7 space-y-3 text-xs min-w-0"
            style={{ fontFamily: "var(--eva-mono), monospace" }}
          >
            {/* Saved equipment profiles bar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase" style={{ color: "var(--eu-muted)" }}>
                快捷组合:
              </span>
              {savedProfiles.map((prof) => (
                <span
                  key={prof.id}
                  className="inline-flex items-center text-[10px]"
                  style={{
                    border: "1px solid var(--eu-border)",
                    background: "var(--eu-surface-2)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onChange(prof.config)}
                    className="px-2 py-0.5 cursor-pointer hover:underline"
                    style={{ color: "var(--eu-ink)" }}
                  >
                    {prof.label}
                  </button>
                  <button
                    type="button"
                    aria-label={`删除器材组合 ${prof.label}`}
                    onClick={() => onDeleteProfile(prof.id)}
                    className="px-1 py-0.5 cursor-pointer"
                    style={{ color: "var(--eu-muted)", borderLeft: "1px solid var(--eu-border-soft)" }}
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={() => onSaveProfile(defaultProfileLabel)}
                className="eva-btn text-[10px] py-0.5 px-2"
              >
                <Bookmark className="w-3 h-3 inline mr-1" />
                保存当前组合
              </button>
            </div>

            {/* Telescope selector */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] mr-1" style={{ color: "var(--eu-muted)" }}>
                  主镜 / 镜头
                </span>
                {TELESCOPE_BRANDS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => handleBrandSelect(b.id)}
                    className="px-2 py-0.5 text-[10px] cursor-pointer"
                    style={{
                      border:
                        activeBrand === b.id
                          ? "1px solid var(--eu-accent)"
                          : "1px solid var(--eu-border-soft)",
                      color: activeBrand === b.id ? "var(--eu-accent)" : "var(--eu-muted)",
                      background:
                        activeBrand === b.id
                          ? "color-mix(in srgb, var(--eu-accent) 14%, var(--eu-surface-2))"
                          : "var(--eu-surface-2)",
                    }}
                  >
                    {b.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleBrandSelect("custom")}
                  className="px-2 py-0.5 text-[10px] cursor-pointer"
                  style={{
                    border:
                      activeBrand === "custom"
                        ? "1px solid var(--eu-mint)"
                        : "1px solid var(--eu-border-soft)",
                    color: activeBrand === "custom" ? "var(--eu-mint)" : "var(--eu-muted)",
                    background:
                      activeBrand === "custom"
                        ? "color-mix(in srgb, var(--eu-mint) 14%, var(--eu-surface-2))"
                        : "var(--eu-surface-2)",
                  }}
                >
                  自定义
                </button>
              </div>

              {activeBrand !== "custom" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="选择望远镜或镜头型号"
                    value={config.telescopeId}
                    onChange={(e) => {
                      const nextScope = findTelescopePreset(e.target.value);
                      onChange({
                        ...config,
                        telescopeId: e.target.value,
                        reducerFactor: nextScope?.recommendedReducers?.[0] ?? 1.0,
                      });
                    }}
                    className="eva-input flex-1 min-w-[200px] text-xs py-1.5 px-2"
                    style={{ paddingLeft: "0.5rem" }}
                  >
                    {scopesInBrand.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} · {t.apertureMm}mm / {t.focalLengthMm}mm (f/
                        {(t.focalLengthMm / t.apertureMm).toFixed(1)}) · {t.design}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="选择减焦镜或巴洛镜倍率"
                    value={String(config.reducerFactor)}
                    onChange={(e) =>
                      onChange({ ...config, reducerFactor: Number(e.target.value) || 1.0 })
                    }
                    className="eva-input text-xs py-1.5 px-2"
                    style={{ width: 128, paddingLeft: "0.5rem" }}
                  >
                    {REDUCER_PRESETS.map((r) => (
                      <option key={r.factor} value={String(r.factor)}>
                        {r.label}
                      </option>
                    ))}
                    {!REDUCER_PRESETS.some((r) => r.factor === config.reducerFactor) && (
                      <option value={String(config.reducerFactor)}>
                        {config.reducerFactor}× 自定义
                      </option>
                    )}
                  </select>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <label>
                    口径(mm){" "}
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      step={1}
                      value={config.customApertureMm}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          customApertureMm: Number(e.target.value) || 71,
                        })
                      }
                      className="eva-input text-xs py-1 px-2"
                      style={{ width: 78, paddingLeft: 8 }}
                    />
                  </label>
                  <label>
                    焦距(mm){" "}
                    <input
                      type="number"
                      min={5}
                      max={10000}
                      step={1}
                      value={config.customFocalLengthMm}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          customFocalLengthMm: Number(e.target.value) || 490,
                        })
                      }
                      className="eva-input text-xs py-1 px-2"
                      style={{ width: 84, paddingLeft: 8 }}
                    />
                  </label>
                  <label>
                    倍率{" "}
                    <input
                      type="number"
                      min={0.3}
                      max={5}
                      step={0.05}
                      value={config.reducerFactor}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          reducerFactor: Number(e.target.value) || 1.0,
                        })
                      }
                      className="eva-input text-xs py-1 px-2"
                      style={{ width: 70, paddingLeft: 8 }}
                    />
                  </label>
                  <label>
                    像场(mm){" "}
                    <input
                      type="number"
                      min={10}
                      max={120}
                      step={1}
                      value={config.customImageCircleMm}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          customImageCircleMm: Number(e.target.value) || 44,
                        })
                      }
                      className="eva-input text-xs py-1 px-2"
                      style={{ width: 68, paddingLeft: 8 }}
                    />
                  </label>
                </div>
              )}

              {selectedScope && (
                <div className="flex flex-wrap items-center gap-2 text-[10px]" style={{ color: "var(--eu-muted)" }}>
                  <span>
                    {selectedScope.design} · 标称像场 {selectedScope.imageCircleMm}mm
                    {selectedScope.note ? ` · ${selectedScope.note}` : ""}
                  </span>
                  {selectedScope.recommendedReducers && selectedScope.recommendedReducers.length > 1 && (
                    <span className="inline-flex items-center gap-1">
                      常用倍率:
                      {selectedScope.recommendedReducers.map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => onChange({ ...config, reducerFactor: f })}
                          className="px-1.5 py-0.25 cursor-pointer"
                          style={{
                            border:
                              config.reducerFactor === f
                                ? "1px solid var(--eu-mint)"
                                : "1px solid var(--eu-border-soft)",
                            color: config.reducerFactor === f ? "var(--eu-mint)" : "var(--eu-muted)",
                          }}
                        >
                          {f}×
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Camera / Sensor selector */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] mr-1" style={{ color: "var(--eu-muted)" }}>
                  <Camera className="w-3 h-3 inline mr-0.5" />
                  相机 / 画幅
                </span>
                {CAMERA_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => handleCamGroupSelect(g.id)}
                    className="px-2 py-0.5 text-[10px] cursor-pointer"
                    style={{
                      border:
                        activeCamGroup === g.id
                          ? "1px solid var(--eu-mint)"
                          : "1px solid var(--eu-border-soft)",
                      color: activeCamGroup === g.id ? "var(--eu-mint)" : "var(--eu-muted)",
                      background:
                        activeCamGroup === g.id
                          ? "color-mix(in srgb, var(--eu-mint) 14%, var(--eu-surface-2))"
                          : "var(--eu-surface-2)",
                    }}
                  >
                    {g.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleCamGroupSelect("custom")}
                  className="px-2 py-0.5 text-[10px] cursor-pointer"
                  style={{
                    border:
                      activeCamGroup === "custom"
                        ? "1px solid var(--eu-accent)"
                        : "1px solid var(--eu-border-soft)",
                    color: activeCamGroup === "custom" ? "var(--eu-accent)" : "var(--eu-muted)",
                    background:
                      activeCamGroup === "custom"
                        ? "color-mix(in srgb, var(--eu-accent) 14%, var(--eu-surface-2))"
                        : "var(--eu-surface-2)",
                  }}
                >
                  自定义靶面
                </button>
              </div>

              {activeCamGroup !== "custom" ? (
                <select
                  aria-label="选择天文相机或相机画幅"
                  value={config.cameraId}
                  onChange={(e) => onChange({ ...config, cameraId: e.target.value })}
                  className="eva-input w-full text-xs py-1.5 px-2"
                  style={{ paddingLeft: "0.5rem" }}
                >
                  {camerasInGroup.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.sensorWidthMm}×{c.sensorHeightMm}mm · {c.pixelSizeUm}μm ({c.sensor})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <label>
                    靶面宽(mm){" "}
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={0.1}
                      value={config.customSensorWidthMm}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          customSensorWidthMm: Number(e.target.value) || 23.5,
                        })
                      }
                      className="eva-input text-xs py-1 px-2"
                      style={{ width: 76, paddingLeft: 8 }}
                    />
                  </label>
                  <label>
                    靶面高(mm){" "}
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={0.1}
                      value={config.customSensorHeightMm}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          customSensorHeightMm: Number(e.target.value) || 15.7,
                        })
                      }
                      className="eva-input text-xs py-1 px-2"
                      style={{ width: 76, paddingLeft: 8 }}
                    />
                  </label>
                  <label>
                    像元(μm){" "}
                    <input
                      type="number"
                      min={0.5}
                      max={20}
                      step={0.05}
                      value={config.customPixelSizeUm}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          customPixelSizeUm: Number(e.target.value) || 3.76,
                        })
                      }
                      className="eva-input text-xs py-1 px-2"
                      style={{ width: 74, paddingLeft: 8 }}
                    />
                  </label>
                </div>
              )}

              {selectedCam?.note && (
                <div className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                  {selectedCam.sensor} · {selectedCam.resolutionX}×{selectedCam.resolutionY}px ·{" "}
                  {selectedCam.note}
                </div>
              )}
            </div>

            {/* 4 Optical Metrics Tiles */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="eva-mini">
                <div className="eva-mini-k">有效焦距 / 焦比</div>
                <div className="eva-mini-v">
                  {Math.round(metrics.effectiveFocalLengthMm)}
                  <span className="eva-mini-u">mm</span>
                </div>
                <div className="eva-mini-s">
                  f/{metrics.effectiveFRatio.toFixed(1)} · 口径 {Math.round(metrics.apertureMm)}mm
                </div>
              </div>
              <div className="eva-mini">
                <div className="eva-mini-k">视场角 FOV</div>
                <div className="eva-mini-v" style={{ color: "var(--eu-mint)" }}>
                  {formatAngleDeg(metrics.fovWidthDeg)}×{formatAngleDeg(metrics.fovHeightDeg)}
                </div>
                <div className="eva-mini-s">
                  {Math.round(metrics.fovWidthArcmin)}&apos;×{Math.round(metrics.fovHeightArcmin)}&apos;
                </div>
              </div>
              <div className="eva-mini">
                <div className="eva-mini-k">像元解析度</div>
                <div
                  className="eva-mini-v"
                  style={{
                    color:
                      metrics.samplingStatus === "optimal"
                        ? "var(--eu-mint)"
                        : "var(--eu-accent)",
                  }}
                >
                  {metrics.pixelScaleArcsec.toFixed(2)}
                  <span className="eva-mini-u">&quot;/px</span>
                </div>
                <div className="eva-mini-s">{metrics.samplingLabel}</div>
              </div>
              <div className="eva-mini">
                <div className="eva-mini-k">像场覆盖</div>
                <div
                  className="eva-mini-v"
                  style={{
                    color:
                      metrics.imageCircleStatus === "covered"
                        ? "var(--eu-mint)"
                        : metrics.imageCircleStatus === "tight"
                          ? "var(--eu-accent)"
                          : metrics.imageCircleStatus === "vignette"
                            ? "var(--eu-alert)"
                            : undefined,
                  }}
                >
                  {metrics.imageCircleStatus === "covered"
                    ? "像场充裕"
                    : metrics.imageCircleStatus === "tight"
                      ? "贴近边缘"
                      : metrics.imageCircleStatus === "vignette"
                        ? "可能暗角"
                        : "未知"}
                </div>
                <div className="eva-mini-s">
                  对角 {metrics.sensorDiagonalMm.toFixed(1)}mm
                  {metrics.imageCircleMm ? ` / ${Math.round(metrics.imageCircleMm)}mm` : ""}
                </div>
              </div>
            </div>

            {/* Quick picks: tonight's best-fitted targets for this rig (instant preview, no global reload) */}
            {topFittedTargets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
                <span style={{ color: "var(--eu-muted)" }}>今晚最契合当前焦段 (点击秒切预览):</span>
                {topFittedTargets.map(({ item, framing }) => {
                  const tone = framingTone(framing.grade);
                  const isPreviewing = previewTarget?.code.toUpperCase() === item.code.toUpperCase();
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() =>
                        onPreviewTarget({
                          code: item.code,
                          name: item.name,
                          category: item.category,
                          sizeArcmin: item.sizeArcmin,
                          paDeg: item.paDeg,
                          raDeg: item.raDeg,
                          decDeg: item.decDeg,
                        })
                      }
                      className="px-2 py-0.5 cursor-pointer transition-colors"
                      style={{
                        border: isPreviewing ? `1.5px solid var(--eu-mint)` : `1px solid ${tone.color}`,
                        background: tone.bg,
                        color: "var(--eu-ink)",
                      }}
                    >
                      <b style={{ color: tone.color }}>[{item.code}]</b> {item.name} ·{" "}
                      {framing.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right 5 cols: Live SVG FOV Framing Preview */}
          <div className="xl:col-span-5 min-w-0">
            <FovFramingPreview
              metrics={metrics}
              target={previewTarget}
              framing={previewFraming}
              isLocked={
                Boolean(
                  previewTarget &&
                    lockedTargetCode &&
                    previewTarget.code.toUpperCase() === lockedTargetCode.toUpperCase(),
                )
              }
              onSetRotation={(deg) =>
                onChange({
                  ...config,
                  rotationDeg: ((Math.round(deg) % 360) + 360) % 360,
                })
              }
              onLockTarget={onLockTarget}
            />
          </div>
        </div>
      )}
    </section>
  );
});
