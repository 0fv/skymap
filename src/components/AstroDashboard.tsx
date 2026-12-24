"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  Bookmark,
  Check,
  Compass,
  Copy,
  Crosshair,
  Eye,
  ExternalLink,
  Layers,
  Moon,
  Mountain,
  Radar,
  RefreshCw,
  Search,
  ToggleLeft,
  ToggleRight,
  Wind,
} from "lucide-react";
import { ForecastCalendar } from "./ForecastCalendar";
import { EquipmentPanel, type PreviewTarget } from "./EquipmentPanel";
import { TargetList } from "./TargetList";
import { SpotRanking } from "./SpotRanking";
import { WeatherCharts } from "./WeatherCharts";
import { PlanningControls } from "./PlanningControls";
import { TeslaFullscreenControl } from "./TeslaFullscreenControl";
import {
  DEFAULT_EQUIPMENT_CONFIG,
  computeOpticalMetrics,
  type EquipmentConfig,
  type SavedEquipmentProfile,
} from "@/lib/optics";

import { EvaMeter } from "@/components/evangelion/meter";
import { EvaProgress } from "@/components/evangelion/progress";
import { EvaShell } from "@/components/evangelion/shell";
import { EvaStatTile } from "@/components/evangelion/sync/stat-tile";
import type { EvaTheme } from "@/components/evangelion/theme";
import { MoonPhaseVisual } from "@/components/MoonPhaseVisual";
import { MoonEvents } from "./MoonEvents";
import type { CandidateSpot, MagiVote } from "@/lib/types";
import { recommendedModeForClientTarget } from "@/lib/featuredTargets";

const TacticalMap = dynamic(
  () => import("@/components/TacticalMap").then((m) => m.TacticalMap),
  {
    ssr: false,
    loading: () => (
      <div
        className="eva-card flex items-center justify-center text-xs"
        style={{ height: 500, color: "var(--eu-muted)", fontFamily: "var(--eva-mono), monospace" }}
      >
        正在加载战术星图与图层引擎...
      </div>
    ),
  },
);

import { modelIds, modelNames } from "@/lib/forecastModels";
import { amapMarker, type CoordinateSource } from "@/lib/coordinates";
import { useScan } from "@/hooks/useScan";
import { NightPlan, SkyDetails, num, pct, lightLabel, travelLabel } from "./NightPlan";
import { eventTime, localRange } from "@/lib/localTime";

const targetModes = [
  { id: "deepsky", label: "综合深空" },
  { id: "nebula", label: "星云星系" },
  { id: "cluster", label: "星团" },
  { id: "milkyway", label: "广角银河" },
  { id: "planetary", label: "行星月面" },
  { id: "meteor", label: "流星雨" },
] as const;

const PRESET_CITIES = [
  { name: "北京", lat: 39.9042, lon: 116.4074 },
  { name: "上海", lat: 31.2304, lon: 121.4737 },
  { name: "成都", lat: 30.5728, lon: 104.0668 },
  { name: "杭州", lat: 30.2741, lon: 120.1551 },
  { name: "深圳", lat: 22.5431, lon: 114.0579 },
  { name: "拉萨", lat: 29.6525, lon: 91.1721 },
  { name: "东京", lat: 35.6762, lon: 139.6503 },
];

function Clock({ zone }: { zone: string }) {
  const [clockText, setClockText] = useState("");

  // Live command console clock
  useEffect(() => {
    const clock = new Intl.DateTimeFormat("zh-CN", {
      timeZone: zone,
      timeZoneName: "shortOffset",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const update = () => setClockText(clock.format(new Date()));
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [zone]);

  return <>{clockText}</>;
}

function voteLabelCn(vote: MagiVote): string {
  if (vote === "APPROVED") return "晴朗";
  if (vote === "CAUTION") return "保留 · 谨慎";
  return "云雨风险";
}

function voteColor(vote: MagiVote): string {
  if (vote === "APPROVED") return "var(--eu-mint)";
  if (vote === "CAUTION") return "var(--eu-accent)";
  return "var(--eu-alert)";
}

function gradeTone(grade: CandidateSpot["grade"]): "ok" | "warn" | "alert" | "default" {
  if (grade === "S" || grade === "A") return "ok";
  if (grade === "B") return "warn";
  return "alert";
}

export function AstroDashboard() {
  const [theme, setTheme] = useState<EvaTheme>("original");
  const [halation, setHalation] = useState(true);
  const [redVision, setRedVision] = useState(false);

  const [equipment, setEquipment] = useState<EquipmentConfig>(DEFAULT_EQUIPMENT_CONFIG);
  const [savedEquipment, setSavedEquipment] = useState<SavedEquipmentProfile[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  useEffect(() => {
    try {
      const rawCfg = window.localStorage.getItem("terra.equipment.v1");
      if (rawCfg) {
        const parsed = JSON.parse(rawCfg) as Partial<EquipmentConfig>;
        setEquipment((prev) => ({ ...prev, ...parsed }));
      }
      const rawSaved = window.localStorage.getItem("terra.equipment.profiles.v1");
      if (rawSaved) {
        const parsed = JSON.parse(rawSaved) as SavedEquipmentProfile[];
        if (Array.isArray(parsed)) setSavedEquipment(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleEquipmentChange = useCallback((next: EquipmentConfig) => {
    setEquipment(next);
    try {
      window.localStorage.setItem("terra.equipment.v1", JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);

  const handleSaveEquipmentProfile = useCallback(
    (label: string) => {
      setSavedEquipment((prev) => {
        const next: SavedEquipmentProfile[] = [
          { id: String(Date.now()), label, config: equipment },
          ...prev.filter((p) => p.label !== label),
        ].slice(0, 8);
        try {
          window.localStorage.setItem("terra.equipment.profiles.v1", JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [equipment],
  );

  const handleDeleteEquipmentProfile = useCallback((id: string) => {
    setSavedEquipment((prev) => {
      const next = prev.filter((p) => p.id !== id);
      try {
        window.localStorage.setItem("terra.equipment.profiles.v1", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const {
    origin,
    radiusKm,
    mode,
    disabledModels,
    toggleModel,
    targetMode,
    targetCode,
    planning, setPlanning,
    savedSpots,
    searchQuery,
    setSearchQuery,
    coordinate,
    coordinateError,
    coordinateSource,
    setCoordinateSource,
    handleCoordinate,
    searchResults,
    searching,
    searched,
    data,
    selectedSpotId,
    locked,
    unlock,
    setSelectedSpotId,
    probedSpot,
    probingCoord,
    loading,
    error,
    runScan,
    handleSelectCity,
    handleLocateMe,
    handleProbePoint,
    isSpotSaved,
    toggleSaveSpot,
    save,
    setRadiusKm,
    setMode,
    setTargetMode,
    setTargetCode,
    setDayOffset,
  } = useScan();
  const handleDay = useCallback(
    (day: number) => {
      setDayOffset(day);
      runScan();
    },
    [setDayOffset, runScan],
  );
  const handleSelectTarget = useCallback(
    (code: string | null) => {
      setPreviewTarget(null);
      setTargetCode(code);
      const autoMode = recommendedModeForClientTarget(code);
      if (autoMode) setTargetMode(autoMode);
      runScan();
    },
    [setTargetCode, setTargetMode, runScan],
  );
  const [copiedSpot, setCopiedSpot] = useState<CandidateSpot | null>(null);
  const selectedSpot = useMemo(() => {
    if (!data) return null;
    if (selectedSpotId === "PROBE" && probedSpot) return probedSpot;
    return data.spots.find((s) => s.id === selectedSpotId) ?? data.spots[0] ?? null;
  }, [data, selectedSpotId, probedSpot]);

  const equipmentMetrics = useMemo(
    () => computeOpticalMetrics(equipment, selectedSpot?.atmosphere.seeingIndex),
    [equipment, selectedSpot?.atmosphere.seeingIndex],
  );

  const effectivePreviewTarget = useMemo<PreviewTarget | null>(() => {
    if (previewTarget) return previewTarget;
    const fallback = selectedSpot?.targetPlan ?? selectedSpot?.targets[0] ?? null;
    if (!fallback) return null;
    return {
      code: fallback.code,
      name: fallback.name,
      category: "category" in fallback ? fallback.category : undefined,
      sizeArcmin: fallback.sizeArcmin,
      paDeg: fallback.paDeg,
      raDeg: fallback.raDeg,
      decDeg: fallback.decDeg,
    };
  }, [previewTarget, selectedSpot]);

  const updatingModels = selectedSpot && modelIds.some(
    (id) => selectedSpot[id].referenceOnly !== disabledModels.includes(id),
  );
  const copiedBrief = copiedSpot === selectedSpot;
  useEffect(() => {
    if (!copiedSpot) return;
    const timer = window.setTimeout(() => setCopiedSpot(null), 2200);
    return () => window.clearTimeout(timer);
  }, [copiedSpot]);

  const handleCopyBriefing = useCallback(async () => {
    const spot = selectedSpot;
    if (!data || !spot) return;
    const nightMeta = spot.fiveNights[data.dayOffset];
    const clearTxt = localRange(spot.zone, spot.bestClearStart, spot.bestClearEnd);
    const modeLabel = targetModes.find((m) => m.id === data.targetMode)?.label;
    const excluded = modelIds.filter((id) => spot[id].referenceOnly).map((id) => id.toUpperCase());
    const modelSummary = spot.decisionModelCount
      ? `可用模型 ${spot.modelCount}/${spot.decisionModelCount}${excluded.length ? "（" + excluded.join("、") + " 仅供参考）" : ""}`
      : "所有气象模型已关闭";
    const text = [
      `【FULLOFCLOUDS MAGI 观星简报】${nightMeta.dateLabel} · ${modeLabel} · ${spot.zone}`,
      `观测点 ${spot.name} · ${spot.status === "unavailable" ? "暂无评分" : spot.scores.total + "/100"} · ${spot.observationTag}`,
      ...(spot.potential
        ? [`机位潜力达成率 ${spot.potential.attainmentPct}% · 理论上限 ${spot.potential.ceiling} 分`]
        : []),
      `${spot.target} · ${spot.profile} · 可信度 ${spot.forecastConfidence ?? "—"}/100 · 最长连续 ${spot.longestMinutes} 分钟 · 准备 ${spot.setupMinutes} 分钟`,
      `晴窗 ${clearTxt} · 云量 ${pct(spot.consensusCloud?.total)} · ${modelSummary}`,
      `${lightLabel(spot)} · 月照 ${spot.moon.illuminationPct}%`,
      `月出 ${eventTime(spot.zone, spot.moon.moonrise)} · 月落 ${eventTime(spot.zone, spot.moon.moonset)}`,
      spot.recommendedStart
        ? `拍摄建议 · 建议观测 ${localRange(spot.zone, spot.recommendedStart, spot.recommendedEnd)}`
        : "拍摄建议 · " + spot.summary,
      "出行建议 · " + travelLabel(spot),
      ...(spot.windows[0]?.shortfallMinutes && spot.recommendedStart
        ? [`选取 ${spot.desiredMinutes - spot.windows[0].shortfallMinutes}/${spot.desiredMinutes} 分钟`]
        : []),
      ...spot.scoreAdvisories,
      spot.horizonDeg ? "观测时段已计入地形遮挡估算" : "地形未核验，请确认目标方向视野",
      `海拔 ${spot.elevationM ?? "—"}m · 高空急流 ${spot.atmosphere.jetStreamKmh ?? "—"}km/h · Kp ${data.spaceWeather.available ? data.spaceWeather.kp : "—"}`,
      `高德地图 ${amapMarker(spot, spot.name)}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSpot(spot);
    } catch {
      // ignore
    }
  }, [data, selectedSpot]);

  const skyTime = (iso: string | null) => eventTime(selectedSpot?.zone ?? "UTC", iso);
  const twilight = selectedSpot?.twilight;
  const darkSpan = !twilight?.darkHours
    ? "无天文暗夜"
    : !twilight.astronomicalDusk && !twilight.astronomicalDawn
      ? "全程为天文暗夜"
      : `${twilight.astronomicalDusk ? skyTime(twilight.astronomicalDusk) : "中午"} – ${twilight.astronomicalDawn ? skyTime(twilight.astronomicalDawn) : "次日中午"}`;
  const originSpot = data?.spots.find((spot) => spot.id === data.originSpotId);
  const updatingSky = loading || !!probingCoord;
  return (
    <div className={redVision ? "eva-red-night-vision" : undefined}>
      <EvaShell theme={theme} postProcessing={halation} className="min-h-screen">
        {/* STICKY NERV COMMAND TOPBAR */}
        <header
          className="relative md:sticky top-0 z-[1000] px-4 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
          style={{
            background: "var(--eu-bg)",
            borderBottom: "2px solid var(--eu-accent)",
            boxShadow: "var(--eu-glow)",
          }}
        >
          {/* Brand & Kanji Title */}
          <div className="flex items-center gap-3">
            <div
              className="px-2 py-1 text-xs font-bold tracking-widest"
              style={{
                background: "var(--eu-accent)",
                color: "var(--eu-accent-ink)",
                fontFamily: "var(--eva-telop), sans-serif",
              }}
            >
              MAGI-ASTRO
            </div>
            <div>
              <div className="flex items-baseline gap-2">
                <h1
                  className="text-xl leading-none tracking-wider uppercase m-0"
                  style={{
                    fontFamily: "var(--eva-display), sans-serif",
                    color: "var(--eu-ink)",
                  }}
                >
                  FULLOFCLOUDS // 天象戦術観測網
                </h1>
                <span
                  className="text-[11px] hidden sm:inline"
                  style={{
                    color: "var(--eu-muted)",
                    fontFamily: "var(--eva-mono), monospace",
                  }}
                >
                  {selectedSpot && !updatingSky && <>机位时间 <Clock zone={selectedSpot.zone} /></>}
                </span>
              </div>
            </div>
          </div>

          {/* Location Search + GPS */}
          <div className="city-search relative flex items-center gap-2 flex-1 max-w-md min-w-[240px]">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: "var(--eu-accent)" }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter" && coordinate) {
                    e.preventDefault();
                    handleCoordinate("probe");
                  } else if (e.key === "Enter" && searchResults.length > 0) {
                    e.preventDefault();
                    const top = searchResults[0];
                    handleSelectCity({ name: top.name, lat: top.lat, lon: top.lon });
                  } else if (e.key === "Escape") {
                    setSearchQuery("");
                  }
                }}
                aria-label="搜索观测地"
                placeholder={probingCoord ? "正在探测坐标…" : "搜索城市或输入纬度, 经度"}
                enterKeyHint="search"
                autoComplete="off"
                className="eva-input"
              />
              {(coordinate || coordinateError || searching || searched) && (
                <div
                  className="absolute left-0 right-0 top-full mt-1 z-[1100] max-h-60 overflow-y-auto"
                  style={{
                    background: "var(--eu-surface)",
                    border: "1.5px solid var(--eu-accent)",
                    boxShadow: "0 12px 30px rgba(0,0,0,0.85)",
                  }}
                >
                  {coordinateError && (
                    <div role="status" className="px-3 py-2 text-xs" style={{ color: "var(--eu-accent)" }}>
                      {coordinateError}
                    </div>
                  )}
                  {coordinate && coordinateSource && (
                    <div className="p-2.5 space-y-2 text-xs">
                      <label className="flex flex-wrap items-center gap-2">
                        坐标来源
                        <select
                          className="min-w-0 flex-1 px-1 py-1"
                          style={{ background: "var(--eu-bg)", border: "1px solid var(--eu-border)" }}
                          value={coordinateSource}
                          onChange={(e) => setCoordinateSource(e.target.value as CoordinateSource)}
                        >
                          <option value="GCJ02">高德 / 腾讯 · GCJ-02</option>
                          <option value="BD09">百度 · BD-09</option>
                          <option value="WGS84">GPS · WGS-84</option>
                        </select>
                      </label>
                      <div aria-live="polite" style={{ color: "var(--eu-mint)" }}>
                        WGS-84 · {coordinate.lat.toFixed(6)}°, {coordinate.lon.toFixed(6)}°
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="eva-btn eva-btn-solid flex-1" onClick={() => handleCoordinate("probe")}>
                          探测此点 ↵
                        </button>
                        <button type="button" className="eva-btn flex-1" onClick={() => handleCoordinate("scan")}>
                          扫描周边
                        </button>
                      </div>
                    </div>
                  )}
                  {searching && (
                    <div
                      className="px-3 py-2 text-xs"
                      style={{ color: "var(--eu-muted)", fontFamily: "var(--eva-mono), monospace" }}
                    >
                      QUERYING GEOCODING NETWORK...
                    </div>
                  )}
                  {!searching && searched && searchResults.length === 0 && (
                    <div className="px-3 py-2 text-xs" style={{ color: "var(--eu-muted)" }}>
                      未找到匹配地点，可尝试输入完整地名或经纬度 (如 31.78, 104.74)
                    </div>
                  )}
                  {searchResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        handleSelectCity({
                          name: item.name,
                          lat: item.lat,
                          lon: item.lon,
                        })
                      }
                      className="eva-opt"
                    >
                      <span>{item.displayName}</span>
                      <span style={{ color: "var(--eu-accent)" }}>
                        {item.lat.toFixed(2)}°, {item.lon.toFixed(2)}°
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleLocateMe}
              title="使用当前 GPS 定位"
              className="eva-btn"
              style={{ color: "var(--eu-accent)" }}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span className="hidden md:inline">定位</span>
            </button>
          </div>

          {/* Theme Switcher (Original / Modern / Mono) & Halation */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="eva-seg" role="group" aria-label="界面主题">
              {(["original", "modern", "mono"] as EvaTheme[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTheme(t)}
                  className="eva-seg-btn"
                  data-active={theme === t}
                >
                  {t === "original" ? "NERV" : t}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setRedVision((r) => !r)}
              title="野外暗夜红光护眼模式（保护暗适应）"
              aria-pressed={redVision}
              className="eva-btn"
              data-active={redVision}
              data-tone="alert"
            >
              <Eye className="w-3.5 h-3.5" />
              红光护眼
            </button>
            <button
              type="button"
              onClick={() => setHalation((h) => !h)}
              title="辉光后期开关"
              aria-pressed={halation}
              className="eva-btn"
              data-active={halation}
              data-tone="mint"
            >
              FX:{halation ? "ON" : "OFF"}
            </button>
            <TeslaFullscreenControl />
          </div>
        </header>

        {/* CONTROL & PRESET STRIP */}
        <div className="eva-toolbar">
          {/* Preset Cities */}
          <div className="eva-seg" role="group" aria-label="快速观测点">
            <span className="eva-seg-label">快速观测点</span>
            {PRESET_CITIES.map((c) => (
              <button
                key={c.name}
                type="button"
                onClick={() => handleSelectCity(c)}
                className="eva-seg-btn"
                data-active={origin.name === c.name}
              >
                {c.name}
              </button>
            ))}
          </div>

          {/* Radius + Optimization Mode + Rescan */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="eva-seg" role="group" aria-label="扫描半径">
              <span className="eva-seg-label">半径</span>
              {[60, 120, 180, 240].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRadiusKm(r);
                    runScan();
                  }}
                  className="eva-seg-btn"
                  data-active={radiusKm === r}
                >
                  {r}km
                </button>
              ))}
            </div>

            <div className="eva-seg flex-wrap" role="group" aria-label="观测目标">
              <span className="eva-seg-label">目标</span>
              {targetModes.map((tm) => (
                <button
                  key={tm.id}
                  type="button"
                  onClick={() => {
                    setTargetMode(tm.id);
                    setTargetCode(null);
                    runScan();
                  }}
                  className="eva-seg-btn"
                  data-active={targetMode === tm.id}
                  aria-pressed={targetMode === tm.id}
                  data-tone="mint"
                >
                  {tm.label}
                </button>
              ))}
            </div>

            <PlanningControls mode={targetMode} planning={planning} onChange={setPlanning} />

            <div className="eva-seg" role="group" aria-label="排序策略">
              <span className="eva-seg-label">策略</span>
              {(
                [
                  { id: "balanced", label: "综合平衡" },
                  { id: "darksky", label: "极致暗夜" },
                  { id: "nearby", label: "距离优先" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    runScan();
                  }}
                  className="eva-seg-btn"
                  data-active={mode === m.id}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => runScan()}
              className="eva-btn eva-btn-solid"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              重新扫描
            </button>
          </div>
        </div>

        {/* LOADING PROGRESS BAR */}
        {loading && !updatingModels && (
          <div className="px-4 py-3" style={{ background: "var(--eu-surface-2)" }}>
            <EvaProgress
              indeterminate
              tone="amber"
              size="md"
              label={`MAGI 并发采集遥测中 // ECMWF IFS / AIFS + DWD ICON + NOAA GFS + Lorenz 2025 / VIIRS + 地形海拔 (${origin.name} ${radiusKm}km 周边机位)...`}
            />
          </div>
        )}

        {/* ERROR BANNER */}
        {error && (
          <div
            className="mx-4 mt-3 px-4 py-2.5 text-xs flex items-center justify-between"
            style={{
              background: "color-mix(in srgb, var(--eu-alert) 16%, transparent)",
              border: "1.5px solid var(--eu-alert)",
              color: "var(--eu-ink)",
              fontFamily: "var(--eva-mono), monospace",
            }}
          >
            <span>[ALERT] {error}</span>
            {locked && !data && <button className="eva-btn" onClick={unlock}>解除锁定</button>}
            <button
              type="button"
              onClick={() => runScan()}
              className="underline cursor-pointer"
              style={{ color: "var(--eu-accent)" }}
            >
              重试
            </button>
          </div>
        )}

        {/* MAIN TACTICAL DASHBOARD */}
        {data && selectedSpot && (
          <main
            className="px-3 py-3 sm:px-5 sm:py-4 w-full max-w-[1680px] mx-auto space-y-4"
            aria-busy={loading}
          >
            <div inert={loading}>
              <ForecastCalendar
                data={data}
                lockedSpot={locked ? selectedSpot : null}
                savedCount={savedSpots.length}
                onDay={handleDay}
              />
            </div>
            <section className="eva-hero" aria-label="机位与 MAGI 评估">
              <div
                className={selectedSpot.magiConsensus === "ABORT" ? "eva-hazard-bar-alert" : "eva-hazard-bar"}
              />
              <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-center">
                <div
                  inert={loading}
                  className="lg:col-span-7 space-y-3 min-w-0"
                  style={{ fontFamily: "var(--eva-mono), monospace" }}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="eva-chip eva-chip-solid"
                      data-tone={
                        selectedSpot.magiConsensus === "APPROVED"
                          ? "mint"
                          : selectedSpot.magiConsensus === "CAUTION"
                            ? "accent"
                            : "alert"
                      }
                    >
                      {locked ? "已锁定机位" : data.bestSpotId ? "★ 推荐观星机位" : "暂无出行推荐 · 参考点"} // {selectedSpot.id}
                    </span>
                    {selectedSpot.scores.total != null && (
                      <span className="eva-chip">
                        拍摄质量 {selectedSpot.grade} · {selectedSpot.scores.total}/100
                      </span>
                    )}
                    <span className={selectedSpot.recommendedStart ? "eva-chip eva-chip-mint" : "eva-chip"}>
                      {selectedSpot.scores.total != null && "拍摄 · "}{selectedSpot.observationTag}
                    </span>
                    {selectedSpot.potential && (
                      <span className="eva-chip">机位潜力达成率 {selectedSpot.potential.attainmentPct}%</span>
                    )}
                    <span className="eva-chip">{selectedSpot.category}</span>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-3">
                    <h2
                      className="min-w-0 break-words text-2xl sm:text-3xl font-bold tracking-wide m-0"
                      style={{
                        fontFamily: "var(--eva-mincho), serif",
                        color: "var(--eu-ink)",
                      }}
                    >
                      {selectedSpot.name}
                    </h2>
                    <span
                      className="text-xs"
                      style={{
                        color: "var(--eu-mint)",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
                    >
                      {selectedSpot.id === data.originSpotId
                        ? "扫描原点"
                        : selectedSpot.distanceKm === 0
                          ? "距扫描原点不足 1 km"
                          : `直线 ${selectedSpot.distanceKm} km · 预计车程 ~${selectedSpot.estDriveMin} 分钟`}
                    </span>
                  </div>

                  <div className="eva-note">
                    <p className="m-0">实景说明: {selectedSpot.accessNote}</p>
                    <p className="m-0" style={{ color: "var(--eu-muted)" }}>
                      {selectedSpot.summary} · {selectedSpot.scoreStart ? "" : "有数据时段"}预报可信度{" "}
                      {selectedSpot.forecastConfidence ?? "—"}/100
                      {!selectedSpot.horizonDeg && !selectedSpot.summary.includes("地形未核验") && (
                        <span style={{ color: "var(--eu-accent)" }}> · 地形未核验</span>
                      )}
                    </p>
                    <p className="m-0">出行建议 · {travelLabel(selectedSpot)}</p>
                  </div>
                  <dl className="eva-meta">
                    <div>
                      <dt>坐标 · WGS-84</dt>
                      <dd>
                        {selectedSpot.lat.toFixed(4)}°, {selectedSpot.lon.toFixed(4)}°
                      </dd>
                    </div>
                    <div>
                      <dt>海拔</dt>
                      <dd>{selectedSpot.elevationM ?? "—"}m</dd>
                    </div>
                    <div>
                      <dt>光害</dt>
                      <dd>{lightLabel(selectedSpot)}</dd>
                    </div>
                    <div>
                      <dt>可用模型</dt>
                      <dd>{selectedSpot.decisionModelCount ? `${selectedSpot.modelCount}/${selectedSpot.decisionModelCount}` : "全关"}</dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={locked ? unlock : () => setSelectedSpotId(selectedSpot.id)}
                      className="eva-btn eva-btn-solid"
                    >
                      <Radar className="w-3.5 h-3.5" />
                      {locked ? "解除锁定，跟随推荐" : "锁定当前机位"}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSaveSpot(selectedSpot)}
                      className={isSpotSaved(selectedSpot) ? "eva-btn eva-btn-mint" : "eva-btn"}
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      {isSpotSaved(selectedSpot) ? "已收藏机位" : "收藏机位"}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyBriefing}
                      className={copiedBrief ? "eva-btn eva-btn-mint" : "eva-btn"}
                    >
                      {copiedBrief ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedBrief ? "已复制战报" : "复制选中点简报"}
                    </button>
                    <a
                      href={amapMarker(selectedSpot, `观测点 ${selectedSpot.name}`)}
                      target="_blank"
                      rel="noreferrer"
                      className="eva-btn"
                    >
                      高德导航 <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${selectedSpot.lat},${selectedSpot.lon}`}
                      target="_blank"
                      rel="noreferrer"
                      className="eva-btn"
                    >
                      Google Maps <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                <div className="lg:col-span-5 min-w-0">
                  <div className="eva-caption">
                    <span className="eva-card-title">MAGI 整晚天气 // {selectedSpot.id}</span>
                    <span className="font-bold" aria-live="polite" style={{ color: voteColor(selectedSpot.magiConsensus) }}>
                      {updatingModels ? "重新计算中…" : selectedSpot.decisionModelCount
                        ? "综合 " + voteLabelCn(selectedSpot.magiConsensus)
                        : "决策已暂停"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-label="参与决策的气象模型">
                    {modelIds.map((id) => {
                      const m = selectedSpot[id];
                      const enabled = !disabledModels.includes(id);
                      const name = modelNames[id];
                      const state = !enabled ? "仅供参考"
                        : m.timing.freshness === "stale" ? "已延迟"
                        : m.available ? voteLabelCn(m.magiVote) : "无数据";
                      return (
                        <button
                          key={id}
                          type="button"
                          role="switch"
                          aria-label={name + " 参与决策"}
                          aria-checked={enabled}
                          aria-description={pct(m.nightAvgCloud?.total) + " · " + state}
                          title={enabled ? "点击让 " + name + " 仅供参考" : "点击让 " + name + " 参与决策"}
                          onClick={() => toggleModel(id)}
                          className="eva-magi-chamber text-left"
                          data-vote={enabled ? m.magiVote : undefined}
                          style={{
                            fontFamily: "var(--eva-mono), monospace",
                            color: enabled ? voteColor(m.magiVote) : "var(--eu-muted)",
                          }}
                        >
                          <span className="block text-[10px] tracking-wider" style={{ color: "var(--eu-muted)" }}>
                            {m.magiNode}
                          </span>
                          <span className="flex items-center justify-between gap-1 text-xs font-bold">
                            <span style={{ color: "var(--eu-ink)" }}>{name}</span>
                            {enabled ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                          </span>
                          <span className="block text-lg font-bold leading-tight my-0.5">
                            {pct(m.nightAvgCloud?.total)}
                          </span>
                          <span className="block text-[10px] font-bold">{state}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 mb-0 text-[11px]" style={{ color: "var(--eu-muted)" }}>
                    点击卡片切换参与决策的模型 · 已启用 {modelIds.length - disabledModels.length}/{modelIds.length}
                    {disabledModels.length >= modelIds.length - 1 && " · 推荐需至少两个有效模型"}
                  </p>
                </div>
              </div>
            </section>

            <div inert={loading}>
              <NightPlan
                key={selectedSpot.lat + "," + selectedSpot.lon + selectedSpot.lightPollution.source}
                spot={selectedSpot}
                save={save}
                saved={isSpotSaved(selectedSpot)}
                toggle={toggleSaveSpot}
              />
            </div>
            {/* SECTION 2: 4-COLUMN KPI TELEMETRY TILES */}
            <section inert={loading} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <EvaStatTile
                label="PHOTO QUALITY"
                labelJp="拍摄质量"
                value={selectedSpot.status === "unavailable" ? "—" : selectedSpot.scores.total}
                unit={selectedSpot.status === "unavailable" ? "" : `/ 100 (${selectedSpot.grade})`}
                caption={selectedSpot.target+" · "+selectedSpot.observationTag}
                tone={selectedSpot.tier==="reference"?"default":selectedSpot.tier==="short"?"warn":gradeTone(selectedSpot.grade)}
              />
              <EvaStatTile
                label="CLEAR WINDOW"
                labelJp="連続晴空窓口"
                value={
                  selectedSpot.bestClearHours > 0
                    ? `${selectedSpot.bestClearHours}h`
                    : pct(selectedSpot.consensusCloud?.total)
                }
                unit={selectedSpot.bestClearHours > 0 ? "连续晴" : "云量"}
                caption={
                  selectedSpot.bestClearStart && selectedSpot.bestClearEnd
                    ? `${localRange(selectedSpot.zone, selectedSpot.bestClearStart, selectedSpot.bestClearEnd)} · 均云 ${pct(selectedSpot.consensusCloud?.total)}`
                    : "暂无连续晴窗"
                }
                tone={
                  selectedSpot.bestClearHours >= 4 || (selectedSpot.consensusCloud?.total ?? 100) <= 20
                    ? "ok"
                    : (selectedSpot.consensusCloud?.total ?? 100) <= 50
                      ? "warn"
                      : "alert"
                }
              />
              <EvaStatTile
                label="EFFECTIVE SKY"
                labelJp="有効暗夜 (光害+月光)"
                value={
                  selectedSpot.scores.effectiveSqm ?? "—"
                }
                unit="SQM"
                caption={`${lightLabel(selectedSpot)} · 月照 ${selectedSpot.moon.illuminationPct}%`}
                tone={
                  selectedSpot.scores.effectiveSqm == null ? "default" : selectedSpot.scores.effectiveSqm >= 20.6
                    ? "ok"
                    : selectedSpot.scores.effectiveSqm >= 19.4
                      ? "warn"
                      : "alert"
                }
              />
              <EvaStatTile
                label="DARK WINDOW"
                labelJp="天文暗夜窓口"
                value={selectedSpot.twilight.darkHours}
                unit="HRS"
                caption={`${darkSpan} · 月照 ${selectedSpot.moon.illuminationPct}%`}
                tone={selectedSpot.moon.interferenceScore >= 70 ? "ok" : "warn"}
              />
            </section>

            {/* SECTION 3: TACTICAL MAP (7 COLS) + SELECTED SITE TELEMETRY & MOON (5 COLS) */}
            <section inert={loading} className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              {/* Interactive Tactical Map */}
              <div className="eva-card xl:col-span-7 flex flex-col">
                <div className="eva-card-head">
                  <span className="eva-card-title">
                    <Layers className="w-3.5 h-3.5" />
                    TACTICAL SKY MAP // 地形 · 2025 天顶光害 · 红外卫星云图
                  </span>
                  <span className="eva-card-note">IR SAT: {data.satellite.irSourceName}</span>
                </div>
                <div className="flex-1 min-h-[470px]">
                  <TacticalMap
                    data={data}
                    selectedSpotId={selectedSpot.id}
                    probedSpot={probedSpot}
                    probingCoord={probingCoord}
                    onSelectSpot={setSelectedSpotId}
                    onProbePoint={handleProbePoint}
                  />
                </div>
              </div>

              {/* Right Column: 6-Axis Score Breakdown + Atmospheric Meters + Moon Ephemeris */}
              <div className="xl:col-span-5 flex flex-col gap-4">
                {/* 6-Axis Breakdown + Meters */}
                <div className="eva-card">
                  <div className="eva-card-head">
                    <span
                      className="eva-card-title"
                      style={{ color: selectedSpot.id === "PROBE" ? "var(--eu-blue)" : undefined }}
                    >
                      <Compass className="w-3.5 h-3.5" />
                      {probingCoord
                        ? `正在探测 (${probingCoord.lat.toFixed(3)}°, ${probingCoord.lon.toFixed(3)}°)...`
                        : `${selectedSpot.id === "PROBE" ? "⊕ 单点探测" : `当前锁定: ${selectedSpot.id}`} · ${selectedSpot.name}`}
                    </span>
                    <span className="eva-card-note">
                      <Mountain className="w-3 h-3 inline mr-1" />
                      {selectedSpot.elevationM ?? "—"}m · {selectedSpot.distanceKm}km
                    </span>
                  </div>
                  <div className="p-3.5 space-y-3">

                  {selectedSpot.id === "PROBE" && (
                    <div
                      className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      style={{
                        background: "color-mix(in srgb, var(--eu-blue) 12%, transparent)",
                        border: "1px solid var(--eu-blue)",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
                    >
                      <span style={{ color: "var(--eu-ink)" }}>
                        {selectedSpot.summary} · {selectedSpot.lightPollution.label}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSaveSpot(selectedSpot)}
                          className={isSpotSaved(selectedSpot) ? "eva-btn eva-btn-mint" : "eva-btn"}
                        >
                          {isSpotSaved(selectedSpot) ? "★ 已收藏" : "☆ 收藏此点"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = {
                              name: selectedSpot.name,
                              lat: selectedSpot.lat,
                              lon: selectedSpot.lon,
                              isWater: Boolean(selectedSpot.isWater || selectedSpot.category === "海域点选"),
                            };
                            handleSelectCity(next);
                          }}
                          className="eva-btn eva-btn-blue"
                        >
                          以此为中心扫描周边
                        </button>
                        <a
                          href={amapMarker(selectedSpot, selectedSpot.name)}
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                          style={{ color: "var(--eu-accent)" }}
                        >
                          高德导航
                        </a>
                      </div>
                    </div>
                  )}

                  {selectedSpot.status !== "unavailable" && (
                    <>
                      {" "}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <b>{selectedSpot.profile} · {selectedSpot.target} · {selectedSpot.observationTag}</b>
                        <span>{localRange(selectedSpot.zone, selectedSpot.scoreStart, selectedSpot.scoreEnd)}</span>
                        <span>100 分起算 · 剩余 {selectedSpot.scores.total} 分</span>
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs" aria-label="评分计算过程">
                        <span>各项扣分后剩余</span>
                        {["起始","云量","天光","透明度","视宁度","高度","稳定性"].map((name,i)=>
                          <span key={name}>{i>0?"→ ":""}{name} {selectedSpot.scores.cumulative[i]}</span>)}
                      </div>
                      <SkyDetails spot={selectedSpot} />
                      {/* Atmospheric Transparency, Seeing & Dew Risk Meters */}
                      <div className="grid grid-cols-2 gap-3 pt-1">
                        {selectedSpot.atmosphere.transparencyIndex == null ? <span>整晚透明度 · 缺报</span> : <EvaMeter
                          label="整晚大气透明度 (AOD/能见度)"
                          value={selectedSpot.atmosphere.transparencyIndex}
                          min={0}
                          max={5}
                          low={2}
                          high={3.8}
                          optimum={5}
                          segments={10}
                          showValue
                          formatValue={(v) => `${v.toFixed(1)}/5`}
                        />}
                        {selectedSpot.atmosphere.seeingIndex == null ? <span>整晚视宁度 · 缺报</span> : <EvaMeter
                          label={selectedSpot.atmosphere.jetStreamKmh == null ? "整晚视宁度（急流估算）" : "整晚天文视宁度 (风切变)"}
                          value={selectedSpot.atmosphere.seeingIndex}
                          min={0}
                          max={5}
                          low={2}
                          high={3.8}
                          optimum={5}
                          segments={10}
                          showValue
                          formatValue={(v) => `${v.toFixed(1)}/5`}
                        />}
                      </div>
                      <div
                        className="grid grid-cols-3 gap-2 pt-1 text-[11px]"
                        style={{ fontFamily: "var(--eva-mono), monospace" }}
                      >
                        <div className="eva-mini">
                          <div className="eva-mini-k">气温/露点差</div>
                          <div
                            className="eva-mini-v"
                            style={{
                              color:
                                (selectedSpot.atmosphere.dewSpreadC ?? 3) < 2
                                  ? "var(--eu-alert)"
                                  : undefined,
                            }}
                          >
                            {num(selectedSpot.atmosphere.tempC, 0)}°C/Δ
                            {num(selectedSpot.atmosphere.dewSpreadC)}°
                          </div>
                          <div className="eva-mini-s">
                            {selectedSpot.atmosphere.dewSpreadC === null
                              ? "露点未知"
                              : (selectedSpot.atmosphere.dewSpreadC ?? 3) < 2
                                ? "⚠ 易结露起雾"
                                : "镜片结露风险低"}
                          </div>
                        </div>
                        <div className="eva-mini">
                          <div className="eva-mini-k">地面风/急流</div>
                          <div
                            className="eva-mini-v"
                            style={{
                              color:
                                (selectedSpot.atmosphere.jetStreamKmh ?? 0) >= 120
                                  ? "var(--eu-alert)"
                                  : undefined,
                            }}
                          >
                            {num(selectedSpot.atmosphere.windSpeed10m)} /{" "}
                            {num(selectedSpot.atmosphere.jetStreamKmh, 0)}
                            <span className="eva-mini-u">km/h</span>
                          </div>
                          <div className="eva-mini-s">
                            <Wind className="w-2.5 h-2.5 inline mr-0.5" />
                            250hPa急流 · 湿度 {num(selectedSpot.atmosphere.humidityPct, 0)}%
                          </div>
                        </div>
                        <div className="eva-mini">
                          <div className="eva-mini-k">AOD/能见度 km</div>
                          <div className="eva-mini-v">
                            {num(selectedSpot.atmosphere.aod, 2)} ·{" "}
                            {num(selectedSpot.atmosphere.visibilityKm)}
                          </div>
                          <div className="eva-mini-s">
                            PM2.5: {num(selectedSpot.atmosphere.pm25, 0)} μg/m³
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                  </div>
                </div>

                {/* Moon Phase & Astronomical Twilight Card */}
                <section className="eva-card" aria-label="月相与晨昏" aria-busy={updatingSky}>
                  <div className="eva-card-head">
                    <span className="eva-card-title">
                      <Moon className="w-3.5 h-3.5" />
                      月相盈亏与天文晨昏 // EPHEMERIS
                    </span>
                    {!updatingSky && <span style={{ color: "var(--eu-mint)" }}>{selectedSpot.moon.phaseNameEn}</span>}
                  </div>
                  {updatingSky && (
                    <div className="p-3.5 text-xs" role="status">
                      {probingCoord ? "正在更新所选坐标的月出月落…" : `正在更新${origin.name}的月出月落…`}
                    </div>
                  )}
                  <div className="p-3.5" hidden={updatingSky}>
                    <div className="mb-3 space-y-1.5 text-xs" aria-live="polite">
                      <div style={{ color: "var(--eu-muted)" }}>
                        {selectedSpot.fiveNights[data.dayOffset].dateLabel} 中午至次日中午 · 按所在地时间
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <b className="break-all">
                          {selectedSpot.name} · {selectedSpot.lat.toFixed(4)}°, {selectedSpot.lon.toFixed(4)}°
                        </b>
                        <MoonEvents zone={selectedSpot.zone} rise={selectedSpot.moon.moonrise} set={selectedSpot.moon.moonset} />
                      </div>
                      {!locked && originSpot && originSpot.id !== selectedSpot.id && (
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1" style={{ color: "var(--eu-muted)" }}>
                          <span className="break-all">{originSpot.name}</span>
                          <MoonEvents zone={originSpot.zone} rise={originSpot.moon.moonrise} set={originSpot.moon.moonset} />
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-4">
                      <MoonPhaseVisual moon={selectedSpot.moon} size={86} />
                      <div
                        className="flex-1 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs"
                        style={{ fontFamily: "var(--eva-mono), monospace" }}
                      >
                        <div className="col-span-2" style={{ color: "var(--eu-muted)" }}>
                          月相时刻 {eventTime(selectedSpot.zone, selectedSpot.moon.referenceTime)}
                        </div>
                        <div>
                          <span style={{ color: "var(--eu-muted)" }}>月相: </span>
                          <b style={{ color: "var(--eu-ink)" }}>
                            {selectedSpot.moon.phaseNameCn} ({selectedSpot.moon.illuminationPct}%)
                          </b>
                        </div>
                        <div>
                          <span style={{ color: "var(--eu-muted)" }}>月龄: </span>
                          <b style={{ color: "var(--eu-ink)" }}>
                            {selectedSpot.moon.ageDays == null ? "—" : selectedSpot.moon.ageDays + " 天"}
                          </b>
                        </div>
                        <div className="col-span-2">
                          <span style={{ color: "var(--eu-muted)" }}>夜间最高仰角: </span>
                          <b>
                            {selectedSpot.moon.nightMaxAltitudeDeg != null
                              ? selectedSpot.moon.nightMaxAltitudeDeg + "°"
                              : "—"}
                          </b>
                        </div>
                        <div className="col-span-2">
                          <span style={{ color: "var(--eu-muted)" }}>无月窗口: </span>
                          <b style={{ color: "var(--eu-mint)" }}>
                            {selectedSpot.moon.moonlessStart && selectedSpot.moon.moonlessEnd
                              ? `${skyTime(selectedSpot.moon.moonlessStart)}–${skyTime(
                                  selectedSpot.moon.moonlessEnd,
                                )} 无月暗夜`
                              : selectedSpot.moon.moonlessWindow}
                          </b>
                        </div>
                        <div className="col-span-2">
                          <span style={{ color: "var(--eu-muted)" }}>天文暗夜: </span>
                          <b>
                            {twilight?.astronomicalDusk && twilight.astronomicalDawn
                              ? `昏影终 ${skyTime(twilight.astronomicalDusk)} → 晨影始 ${skyTime(twilight.astronomicalDawn)}`
                              : darkSpan}
                          </b>
                        </div>
                        <div className="col-span-2">
                          <span style={{ color: "var(--eu-muted)" }}>日落 / 日出: </span>
                          <b>
                            {skyTime(selectedSpot.twilight.sunset)} / {skyTime(selectedSpot.twilight.sunrise)}
                          </b>
                        </div>
                        <div className="col-span-2">
                          <span style={{ color: "var(--eu-muted)" }}>银河核心: </span>
                          <b style={{ color: "var(--eu-accent)" }}>{selectedSpot.twilight.milkyWayStatus}</b>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </section>

            <div inert={loading}>
              <WeatherCharts spot={selectedSpot} />
            </div>
            {/* SECTION 4.5: EQUIPMENT & FOV PLANNER (STANDALONE CARD, ALWAYS INTERACTIVE) */}
            <div>
              <EquipmentPanel
                config={equipment}
                metrics={equipmentMetrics}
                savedProfiles={savedEquipment}
                onChange={handleEquipmentChange}
                onSaveProfile={handleSaveEquipmentProfile}
                onDeleteProfile={handleDeleteEquipmentProfile}
                previewTarget={effectivePreviewTarget}
                lockedTargetCode={targetCode}
                tonightTargets={selectedSpot.targets}
                onPreviewTarget={setPreviewTarget}
                onLockTarget={handleSelectTarget}
              />
            </div>
            {/* SECTION 5: ALL CANDIDATE SPOTS RANKING TABLE + DEEP SKY TARGETS */}
            <section inert={loading} className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              <SpotRanking data={data} selectedSpot={selectedSpot} setSelectedSpotId={setSelectedSpotId} />
              <TargetList
                selectedSpot={selectedSpot}
                targetCode={targetCode}
                previewTargetCode={effectivePreviewTarget?.code ?? null}
                onSelectTarget={handleSelectTarget}
                onPreviewTarget={setPreviewTarget}
                equipmentMetrics={equipmentMetrics}
              />
            </section>
          </main>
        )}
      </EvaShell>
    </div>
  );
}
