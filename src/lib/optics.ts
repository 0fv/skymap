import {
  DEFAULT_CAMERA_ID,
  DEFAULT_TELESCOPE_ID,
  findCameraPreset,
  findTelescopePreset,
} from "../data/equipment";
import type { SkyTargetCategory } from "./types";

export interface EquipmentConfig {
  telescopeId: string; // preset id or "custom"
  customApertureMm: number;
  customFocalLengthMm: number;
  customImageCircleMm: number;
  reducerFactor: number; // e.g. 0.75, 1.0, 2.0
  cameraId: string; // preset id or "custom"
  customSensorWidthMm: number;
  customSensorHeightMm: number;
  customPixelSizeUm: number;
  rotationDeg: number; // 0 or 90 (or custom)
}

export interface SavedEquipmentProfile {
  id: string;
  label: string;
  config: EquipmentConfig;
}

export interface OpticalMetrics {
  telescopeName: string;
  cameraName: string;
  apertureMm: number;
  nativeFocalLengthMm: number;
  reducerFactor: number;
  effectiveFocalLengthMm: number;
  effectiveFRatio: number;
  sensorWidthMm: number;
  sensorHeightMm: number;
  sensorDiagonalMm: number;
  pixelSizeUm: number;
  imageCircleMm: number | null;
  imageCircleStatus: "covered" | "tight" | "vignette" | "unknown";
  imageCircleNote: string;
  fovWidthDeg: number;
  fovHeightDeg: number;
  fovWidthArcmin: number;
  fovHeightArcmin: number;
  fovDiagonalDeg: number;
  pixelScaleArcsec: number;
  samplingStatus: "undersampled" | "optimal" | "oversampled";
  samplingLabel: string;
  dawesLimitArcsec: number;
  rotationDeg: number;
}

export type FramingGrade = "ideal" | "wide" | "mosaic" | "small" | "unknown";

export interface TargetFraming {
  grade: FramingGrade;
  label: string;
  detail: string;
  /** 0–100 suitability score for sorting/filtering */
  fitScore: number;
  /** Target major-axis share of the best-aligned frame dimension (0..∞, e.g. 0.55 = 55%) */
  fillRatio: number | null;
  /** Recommended mosaic grid [cols, rows] if target exceeds single frame */
  mosaicGrid: [number, number] | null;
  /** Whether rotating the camera 90° improves framing */
  betterRotated: boolean;
  /** Target angular size in arcminutes [major, minor] */
  sizeArcmin: [number, number] | null;
}

export const DEFAULT_EQUIPMENT_CONFIG: EquipmentConfig = {
  telescopeId: DEFAULT_TELESCOPE_ID,
  customApertureMm: 71,
  customFocalLengthMm: 490,
  customImageCircleMm: 44,
  reducerFactor: 1.0,
  cameraId: DEFAULT_CAMERA_ID,
  customSensorWidthMm: 23.5,
  customSensorHeightMm: 15.7,
  customPixelSizeUm: 3.76,
  rotationDeg: 0,
};

function clampPositive(value: number, fallback: number, min = 0.1): number {
  return Number.isFinite(value) && value >= min ? value : fallback;
}

export function computeOpticalMetrics(
  config: EquipmentConfig,
  seeingIndex?: number | null,
): OpticalMetrics {
  const scope = config.telescopeId === "custom" ? undefined : findTelescopePreset(config.telescopeId);
  const cam = config.cameraId === "custom" ? undefined : findCameraPreset(config.cameraId);

  const apertureMm = clampPositive(scope ? scope.apertureMm : config.customApertureMm, 71, 1);
  const nativeFocalLengthMm = clampPositive(
    scope ? scope.focalLengthMm : config.customFocalLengthMm,
    490,
    5,
  );
  const reducerFactor = clampPositive(config.reducerFactor, 1.0, 0.2);
  const effectiveFocalLengthMm = nativeFocalLengthMm * reducerFactor;
  const effectiveFRatio = effectiveFocalLengthMm / apertureMm;

  const sensorWidthMm = clampPositive(cam ? cam.sensorWidthMm : config.customSensorWidthMm, 23.5, 1);
  const sensorHeightMm = clampPositive(
    cam ? cam.sensorHeightMm : config.customSensorHeightMm,
    15.7,
    1,
  );
  const pixelSizeUm = clampPositive(cam ? cam.pixelSizeUm : config.customPixelSizeUm, 3.76, 0.5);
  const sensorDiagonalMm = Math.hypot(sensorWidthMm, sensorHeightMm);

  const rawImageCircle = scope ? scope.imageCircleMm : config.customImageCircleMm;
  // Reducers shrink the usable image circle roughly proportionally (capped at native)
  const imageCircleMm =
    Number.isFinite(rawImageCircle) && rawImageCircle > 0
      ? reducerFactor < 1
        ? rawImageCircle * Math.max(0.75, reducerFactor + 0.15)
        : rawImageCircle
      : null;

  let imageCircleStatus: OpticalMetrics["imageCircleStatus"] = "unknown";
  let imageCircleNote = "未标定像场";
  if (imageCircleMm != null) {
    if (sensorDiagonalMm <= imageCircleMm * 0.96) {
      imageCircleStatus = "covered";
      imageCircleNote = `像场充裕 (${sensorDiagonalMm.toFixed(1)} / ${Math.round(imageCircleMm)}mm)`;
    } else if (sensorDiagonalMm <= imageCircleMm * 1.06) {
      imageCircleStatus = "tight";
      imageCircleNote = `贴近像场边缘 (${sensorDiagonalMm.toFixed(1)} / ${Math.round(imageCircleMm)}mm)`;
    } else {
      imageCircleStatus = "vignette";
      imageCircleNote = `超出标称像场，边角易暗角/拉星 (${sensorDiagonalMm.toFixed(1)} > ${Math.round(imageCircleMm)}mm)`;
    }
  }

  const radToDeg = 180 / Math.PI;
  const rotNorm = ((Math.round(config.rotationDeg) % 360) + 360) % 360;

  const fovWidthDeg = 2 * Math.atan(sensorWidthMm / (2 * effectiveFocalLengthMm)) * radToDeg;
  const fovHeightDeg = 2 * Math.atan(sensorHeightMm / (2 * effectiveFocalLengthMm)) * radToDeg;
  const fovDiagonalDeg = 2 * Math.atan(sensorDiagonalMm / (2 * effectiveFocalLengthMm)) * radToDeg;
  const fovWidthArcmin = fovWidthDeg * 60;
  const fovHeightArcmin = fovHeightDeg * 60;

  const pixelScaleArcsec = (206.265 * pixelSizeUm) / effectiveFocalLengthMm;
  const dawesLimitArcsec = 116 / apertureMm;

  // Approximate seeing FWHM in arcsec from 0-5 seeingIndex (higher index = better seeing)
  const estSeeingFwhm =
    seeingIndex != null && Number.isFinite(seeingIndex)
      ? Math.max(1.2, 4.5 - seeingIndex * 0.65)
      : 2.5;
  const optimalMin = estSeeingFwhm / 3.2;
  const optimalMax = estSeeingFwhm / 1.1;

  let samplingStatus: OpticalMetrics["samplingStatus"] = "optimal";
  let samplingLabel = "深空黄金采样";
  if (pixelScaleArcsec > Math.max(2.6, optimalMax)) {
    samplingStatus = "undersampled";
    samplingLabel = pixelScaleArcsec > 5 ? "广域欠采样 (适合大星云)" : "轻度欠采样";
  } else if (pixelScaleArcsec < Math.min(0.75, optimalMin)) {
    samplingStatus = "oversampled";
    samplingLabel = "过采样 (对导星与视宁度要求高)";
  }

  return {
    telescopeName: scope ? scope.name : `自定义 ${Math.round(apertureMm)}/${Math.round(nativeFocalLengthMm)}mm`,
    cameraName: cam ? cam.name : `自定义 ${sensorWidthMm.toFixed(1)}×${sensorHeightMm.toFixed(1)}mm`,
    apertureMm,
    nativeFocalLengthMm,
    reducerFactor,
    effectiveFocalLengthMm,
    effectiveFRatio,
    sensorWidthMm,
    sensorHeightMm,
    sensorDiagonalMm,
    pixelSizeUm,
    imageCircleMm,
    imageCircleStatus,
    imageCircleNote,
    fovWidthDeg,
    fovHeightDeg,
    fovWidthArcmin,
    fovHeightArcmin,
    fovDiagonalDeg,
    pixelScaleArcsec,
    samplingStatus,
    samplingLabel,
    dawesLimitArcsec,
    rotationDeg: rotNorm,
  };
}

export function formatAngleDeg(deg: number): string {
  if (!Number.isFinite(deg) || deg <= 0) return "—";
  if (deg >= 10) return `${deg.toFixed(1)}°`;
  if (deg >= 1) return `${deg.toFixed(2)}°`;
  const arcmin = deg * 60;
  if (arcmin >= 10) return `${arcmin.toFixed(1)}'`;
  return `${arcmin.toFixed(2)}'`;
}

export function formatTargetSize(sizeArcmin?: [number, number] | null): string | null {
  if (!sizeArcmin) return null;
  const [maj, min] = sizeArcmin;
  if (!Number.isFinite(maj) || maj <= 0) return null;
  const fmt = (v: number) => {
    if (v >= 120) return `${(v / 60).toFixed(1)}°`;
    if (v >= 10) return `${Math.round(v)}'`;
    if (v >= 1) return `${v.toFixed(1)}'`;
    return `${Math.round(v * 60)}"`;
  };
  if (!Number.isFinite(min) || min <= 0 || Math.abs(maj - min) / maj < 0.08) {
    return fmt(maj);
  }
  return `${fmt(maj)}×${fmt(min)}`;
}

export type SkySurveyId = "CDS/P/DSS2/color" | "CDS/P/DSS2/red" | "CDS/P/2MASS/color";

export const SKY_SURVEYS: Array<{ id: SkySurveyId; label: string }> = [
  { id: "CDS/P/DSS2/color", label: "DSS2 彩色" },
  { id: "CDS/P/DSS2/red", label: "DSS2 红光" },
  { id: "CDS/P/2MASS/color", label: "2MASS 红外" },
];

export function buildSkySurveyUrl(params: {
  raDeg: number;
  decDeg: number;
  fovWidthDeg: number;
  width?: number;
  height?: number;
  survey?: SkySurveyId;
}): string {
  const width = params.width ?? 640;
  const height = params.height ?? 440;
  const survey = params.survey ?? "CDS/P/DSS2/color";
  const fov = Math.min(24, Math.max(0.05, params.fovWidthDeg));
  const query = new URLSearchParams({
    hips: survey,
    ra: params.raDeg.toFixed(4),
    dec: params.decDeg.toFixed(4),
    fov: fov.toFixed(4),
    width: String(width),
    height: String(height),
  });
  return `/api/sky-image?${query.toString()}`;
}

export function evaluateTargetFraming(
  metrics: OpticalMetrics,
  target: {
    code: string;
    category?: SkyTargetCategory;
    sizeArcmin?: [number, number] | null;
  },
): TargetFraming {
  const cat = target.category;
  const upperCode = target.code.trim().toUpperCase();

  // Milky Way / Meteor showers: wide-field lens regimes
  if (cat === "milkyway" || cat === "meteor" || upperCode === "SGR A*") {
    const diag = metrics.fovDiagonalDeg;
    if (diag >= 35) {
      return {
        grade: "ideal",
        label: `广角极佳 (${diag.toFixed(0)}°)`,
        detail: `对角视场 ${diag.toFixed(1)}°，非常适合${cat === "meteor" ? "流星雨广域守候" : "银河与地景构图"}`,
        fitScore: 95,
        fillRatio: null,
        mosaicGrid: null,
        betterRotated: false,
        sizeArcmin: target.sizeArcmin ?? null,
      };
    }
    if (diag >= 15) {
      return {
        grade: "wide",
        label: `中广域 (${diag.toFixed(0)}°)`,
        detail: `对角视场 ${diag.toFixed(1)}°，适合拍摄银河局部结构或拼接`,
        fitScore: 72,
        fillRatio: null,
        mosaicGrid: null,
        betterRotated: false,
        sizeArcmin: target.sizeArcmin ?? null,
      };
    }
    return {
      grade: "mosaic",
      label: "视场过窄",
      detail: `当前对角视场仅 ${formatAngleDeg(diag)}，建议换 14–50mm 广角镜头`,
      fitScore: 22,
      fillRatio: null,
      mosaicGrid: null,
      betterRotated: false,
      sizeArcmin: target.sizeArcmin ?? null,
    };
  }

  // Planets (except Moon): driven by focal length & pixel scale
  if (cat === "planet") {
    const scale = metrics.pixelScaleArcsec;
    const fl = metrics.effectiveFocalLengthMm;
    if (scale <= 0.35 && fl >= 1500) {
      return {
        grade: "ideal",
        label: `行星采样佳 (${scale.toFixed(2)}"/px)`,
        detail: `有效焦距 ${Math.round(fl)}mm，适合行星细节幸运成像`,
        fitScore: 92,
        fillRatio: null,
        mosaicGrid: null,
        betterRotated: false,
        sizeArcmin: target.sizeArcmin ?? null,
      };
    }
    if (scale <= 0.9 && fl >= 800) {
      return {
        grade: "wide",
        label: `可拍行星 (${scale.toFixed(2)}"/px)`,
        detail: `可辨认行星圆面/土星环，加 2×–3× 巴洛镜细节更佳`,
        fitScore: 68,
        fillRatio: null,
        mosaicGrid: null,
        betterRotated: false,
        sizeArcmin: target.sizeArcmin ?? null,
      };
    }
    return {
      grade: "small",
      label: `行星过小 (${scale.toFixed(1)}"/px)`,
      detail: `有效焦距 ${Math.round(fl)}mm 偏短，行星仅占数个像素，建议长焦+巴洛+行星相机`,
      fitScore: 20,
      fillRatio: null,
      mosaicGrid: null,
      betterRotated: false,
      sizeArcmin: target.sizeArcmin ?? null,
    };
  }

  const size = target.sizeArcmin ?? (cat === "lunar" || upperCode === "MOON" ? [31.1, 31.1] : null);
  if (!size || !Number.isFinite(size[0]) || size[0] <= 0) {
    return {
      grade: "unknown",
      label: "视尺寸未知",
      detail: "该天体暂无星表视直径记录，请参考星图确认构图",
      fitScore: 50,
      fillRatio: null,
      mosaicGrid: null,
      betterRotated: false,
      sizeArcmin: null,
    };
  }

  const maj = size[0];
  const min = Number.isFinite(size[1]) && size[1] > 0 ? Math.min(size[1], maj) : maj;
  const fovW = metrics.fovWidthArcmin;
  const fovH = metrics.fovHeightArcmin;

  // Compare current orientation vs 90° rotated orientation
  const ratioCur = Math.max(maj / fovW, min / fovH);
  const ratioRot = Math.max(maj / fovH, min / fovW);
  const betterRotated = ratioRot < ratioCur * 0.92;
  const bestRatio = Math.min(ratioCur, ratioRot);
  const pct = Math.round(bestRatio * 100);

  // Ideal sweet spot: 22% to 78% of the frame
  if (bestRatio >= 0.22 && bestRatio <= 0.78) {
    // Peak score around 50%
    const distFromCenter = Math.abs(bestRatio - 0.5) / 0.28;
    const fitScore = Math.round(100 - distFromCenter * 14);
    return {
      grade: "ideal",
      label: `最佳构图 ${pct}%`,
      detail:
        `目标占画面约 ${pct}%` +
        (betterRotated ? "（旋转相机 90° 更契合）" : "，留白适中，单张直出极佳"),
      fitScore,
      fillRatio: bestRatio,
      mosaicGrid: null,
      betterRotated,
      sizeArcmin: [maj, min],
    };
  }

  // Slightly tight but still fits in a single frame (78%–98%)
  if (bestRatio > 0.78 && bestRatio <= 0.98) {
    return {
      grade: "ideal",
      label: `满幅构图 ${pct}%`,
      detail:
        `目标占画面约 ${pct}%，主体饱满` +
        (betterRotated ? "（建议旋转 90° 以防切边）" : "，构图时注意留出裁切余量"),
      fitScore: 84,
      fillRatio: bestRatio,
      mosaicGrid: null,
      betterRotated,
      sizeArcmin: [maj, min],
    };
  }

  // Exceeds single frame (>98%): mosaic or close-up detail
  if (bestRatio > 0.98) {
    const longFov = Math.max(fovW, fovH);
    const shortFov = Math.min(fovW, fovH);
    // Account for ~15% overlap between mosaic panels
    const cols = Math.max(1, Math.ceil(maj / (longFov * 0.85)));
    const rows = Math.max(1, Math.ceil(min / (shortFov * 0.85)));
    const panels = cols * rows;
    const fitScore = panels <= 2 ? 64 : panels <= 4 ? 52 : 34;
    return {
      grade: "mosaic",
      label: panels <= 1 ? `略超视场 ${pct}%` : `建议 ${cols}×${rows} 拼图`,
      detail:
        panels <= 1
          ? `目标略超出单帧 (${pct}%)，可拍核心局部或换 0.75× 减焦镜`
          : `目标大于单帧视场 (${pct}%)，建议 ${cols}×${rows} 马赛克或拍摄局部特写`,
      fitScore,
      fillRatio: bestRatio,
      mosaicGrid: [cols, rows],
      betterRotated,
      sizeArcmin: [maj, min],
    };
  }

  // Wide field framing (9%–22%)
  if (bestRatio >= 0.09) {
    const fitScore = Math.round(58 + ((bestRatio - 0.09) / 0.13) * 22);
    return {
      grade: "wide",
      label: `广域构图 ${pct}%`,
      detail: `目标占画面约 ${pct}%，适合带周边星场或邻近天体同框`,
      fitScore,
      fillRatio: bestRatio,
      mosaicGrid: null,
      betterRotated,
      sizeArcmin: [maj, min],
    };
  }

  // Too small (<9%)
  const fitScore = Math.max(12, Math.round(15 + (bestRatio / 0.09) * 35));
  return {
    grade: "small",
    label: `目标偏小 ${pct < 1 ? "<1%" : `${pct}%`}`,
    detail: `目标仅占画面约 ${pct < 1 ? "<1%" : `${pct}%`}，建议换更长焦望远镜或小画幅相机`,
    fitScore,
    fillRatio: bestRatio,
    mosaicGrid: null,
    betterRotated,
    sizeArcmin: [maj, min],
  };
}
