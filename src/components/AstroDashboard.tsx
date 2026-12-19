"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  Wind,
} from "lucide-react";
import { ForecastCalendar } from "./ForecastCalendar";
import { TargetList } from "./TargetList";
import { SpotRanking } from "./SpotRanking";
import { WeatherCharts } from "./WeatherCharts";
import { EvaLevelBars } from "@/components/evangelion/level-bars";

import { EvaMeter } from "@/components/evangelion/meter";
import { EvaProgress } from "@/components/evangelion/progress";
import { EvaShell } from "@/components/evangelion/shell";
import { EvaStatTile } from "@/components/evangelion/sync/stat-tile";
import type { EvaTheme } from "@/components/evangelion/theme";
import { MoonPhaseVisual } from "@/components/MoonPhaseVisual";
import { TacticalMap } from "@/components/TacticalMap";
import type { CandidateSpot, MagiVote } from "@/lib/types";

import { useScan } from "@/hooks/useScan";
import { NightPlan, localTime, pct, lightLabel } from "./NightPlan";

const PRESET_CITIES = [
  { name: "北京", lat: 39.9042, lon: 116.4074 },
  { name: "上海", lat: 31.2304, lon: 121.4737 },
  { name: "成都", lat: 30.5728, lon: 104.0668 },
  { name: "杭州", lat: 30.2741, lon: 120.1551 },
  { name: "深圳", lat: 22.5431, lon: 114.0579 },
  { name: "拉萨", lat: 29.6525, lon: 91.1721 },
  { name: "东京", lat: 35.6762, lon: 139.6503 },
];

function Clock() {
  const [clockText, setClockText] = useState("");

  // Live command console clock
  useEffect(() => {
    const update = () => {
      const now = new Date();
      setClockText(
        now.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, []);

  return <>{clockText}</>;
}

function voteLabelCn(vote: MagiVote): string {
  if (vote === "APPROVED") return "可決 · 适观";
  if (vote === "CAUTION") return "保留 · 谨慎";
  return "否決 · 遮蔽";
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

  const {
    origin,
    radiusKm,
    mode,
    targetMode,
    savedSpots,
    searchQuery,
    setSearchQuery,
    searchResults,
    searching,
    data,
    selectedSpotId,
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
    setDayOffset,
  } = useScan();
  const [copiedBrief, setCopiedBrief] = useState(false);
  const handleCopyBriefing = useCallback(async () => {
    if (!data) return;
    const spot =
      (selectedSpotId === "PROBE" && probedSpot ? probedSpot : null) ??
      data.spots.find((s) => s.id === selectedSpotId) ??
      data.spots[0];
    if (!spot) return;
    const nightMeta = data.fiveNights[data.dayOffset];
    const time = (v: string | null) => localTime(spot.zone, v);
    const clearTxt = spot.bestClearStart ? time(spot.bestClearStart) + "–" + time(spot.bestClearEnd) : "—";
    const modeLabel = { deepsky: "深空长焦", milkyway: "广角银河", planetary: "行星月面", meteor: "流星雨" }[
      data.targetMode
    ];
    const text = [
      `【TERRA MAGI 观星简报】${nightMeta.dateLabel} · ${modeLabel} · ${spot.zone}`,
      `观测点 ${spot.name} · ${spot.status === "unavailable" ? "暂无评分" : spot.scores.total + "/100"} · ${spot.observationTag}`,
      `晴窗 ${clearTxt} · 云量 ${pct(spot.consensusCloud?.total)} · 可用模型 ${spot.modelCount}/3`,
      `${lightLabel(spot)} · 月照 ${spot.moon.illuminationPct}%`,
      spot.recommendedStart
        ? `建议观测 ${time(spot.recommendedStart)}–${time(spot.recommendedEnd)} · 预计出发 ${localTime(spot.zone, spot.leaveAt, true)}`
        : "暂不建议出行",
      `海拔 ${spot.elevationM ?? "—"}m · 高空急流 ${spot.atmosphere.jetStreamKmh ?? "—"}km/h · Kp ${data.spaceWeather.available ? data.spaceWeather.kp : "—"}`,
      `高德地图 https://uri.amap.com/marker?position=${spot.lon},${spot.lat}&name=${encodeURIComponent(spot.name)}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 2200);
    } catch {
      // ignore
    }
  }, [data, selectedSpotId, probedSpot]);

  const selectedSpot = useMemo<CandidateSpot | null>(() => {
    if (!data) return null;
    if (selectedSpotId === "PROBE" && probedSpot) return probedSpot;
    return data.spots.find((s) => s.id === selectedSpotId) ?? data.spots[0] ?? null;
  }, [data, selectedSpotId, probedSpot]);

  const bestSpot = useMemo<CandidateSpot | null>(() => {
    if (!data) return null;
    return data.spots.find((s) => s.id === data.bestSpotId) ?? data.spots[0] ?? null;
  }, [data]);

  const formatLocalTime = (v: string | null) => localTime(selectedSpot?.zone ?? "UTC", v);
  return (
    <div className={redVision ? "eva-red-night-vision" : undefined}>
      <EvaShell theme={theme} postProcessing={halation} className="min-h-screen">
        {/* STICKY NERV COMMAND TOPBAR */}
        <header
          className="relative md:sticky top-0 z-[1000] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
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
                  TERRA // 天象戦術観測網
                </h1>
                <span
                  className="text-[11px] hidden sm:inline"
                  style={{
                    color: "var(--eu-muted)",
                    fontFamily: "var(--eva-mono), monospace",
                  }}
                >
                  LOCAL <Clock />
                </span>
              </div>
            </div>
          </div>

          {/* Location Search + GPS */}
          <div className="city-search relative flex items-center gap-2 flex-1 max-w-md min-w-[240px]">
            <div className="relative flex-1">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: "var(--eu-accent)" }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="搜索观测地"
                placeholder="搜索任意城市 / 观测地 (如: 丽江, 稻城, 敦煌...)"
                className="w-full pl-8 pr-3 py-1.5 text-xs outline-none"
                style={{
                  background: "var(--eu-surface)",
                  border: "1px solid var(--eu-border)",
                  color: "var(--eu-ink)",
                  fontFamily: "var(--eva-mono), monospace",
                }}
              />
              {(searchResults.length > 0 || searching) && (
                <div
                  className="absolute left-0 right-0 top-full mt-1 z-[1100] max-h-60 overflow-y-auto"
                  style={{
                    background: "var(--eu-surface)",
                    border: "1.5px solid var(--eu-accent)",
                    boxShadow: "0 12px 30px rgba(0,0,0,0.85)",
                  }}
                >
                  {searching && (
                    <div
                      className="px-3 py-2 text-xs"
                      style={{ color: "var(--eu-muted)", fontFamily: "var(--eva-mono), monospace" }}
                    >
                      QUERYING GEOCODING NETWORK...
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
                      className="w-full text-left px-3 py-2 text-xs flex items-center justify-between hover:bg-[rgba(240,135,36,0.18)] cursor-pointer"
                      style={{
                        borderBottom: "1px solid var(--eu-border-soft)",
                        color: "var(--eu-ink)",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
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
              className="px-2.5 py-1.5 text-xs flex items-center gap-1 cursor-pointer uppercase tracking-wider"
              style={{
                background: "var(--eu-surface-2)",
                border: "1px solid var(--eu-border)",
                color: "var(--eu-accent)",
                fontFamily: "var(--eva-mono), monospace",
              }}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span className="hidden md:inline">定位</span>
            </button>
          </div>

          {/* Theme Switcher (Original / Modern / Mono) & Halation */}
          <div
            className="flex items-center gap-1 text-[11px]"
            style={{ fontFamily: "var(--eva-mono), monospace" }}
          >
            {(["original", "modern", "mono"] as EvaTheme[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                className="px-2 py-1 uppercase cursor-pointer"
                style={{
                  background: theme === t ? "var(--eu-accent)" : "var(--eu-surface)",
                  color: theme === t ? "var(--eu-accent-ink)" : "var(--eu-muted)",
                  border: "1px solid var(--eu-border)",
                }}
              >
                {t === "original" ? "NERV" : t}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setRedVision((r) => !r)}
              title="野外暗夜红光护眼模式（保护暗适应）"
              className="px-2 py-1 uppercase cursor-pointer ml-1 flex items-center gap-1"
              style={{
                background: redVision ? "#e02018" : "var(--eu-surface)",
                color: redVision ? "#060405" : "var(--eu-alert)",
                border: "1px solid var(--eu-alert)",
                fontWeight: redVision ? 700 : 500,
              }}
            >
              <Eye className="w-3 h-3" />
              红光护眼
            </button>
            <button
              type="button"
              onClick={() => setHalation((h) => !h)}
              className="px-2 py-1 uppercase cursor-pointer ml-1"
              style={{
                background: halation ? "rgba(94,227,155,0.16)" : "var(--eu-surface)",
                color: halation ? "var(--eu-mint)" : "var(--eu-muted)",
                border: "1px solid var(--eu-border-soft)",
              }}
            >
              FX:{halation ? "ON" : "OFF"}
            </button>
          </div>
        </header>

        {/* CONTROL & PRESET STRIP */}
        <div
          className="px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs"
          style={{
            background: "var(--eu-surface)",
            borderBottom: "1px solid var(--eu-border-soft)",
            fontFamily: "var(--eva-mono), monospace",
          }}
        >
          {/* Preset Cities */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span style={{ color: "var(--eu-muted)" }}>快速观测点:</span>
            {PRESET_CITIES.map((c) => {
              const active = origin.name === c.name;
              return (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => handleSelectCity(c)}
                  className="px-2 py-0.5 cursor-pointer transition-colors"
                  style={{
                    background: active ? "var(--eu-accent)" : "transparent",
                    color: active ? "var(--eu-accent-ink)" : "var(--eu-ink)",
                    border: `1px solid ${active ? "var(--eu-accent)" : "var(--eu-border-soft)"}`,
                  }}
                >
                  {c.name}
                </button>
              );
            })}
          </div>

          {/* Radius + Optimization Mode + Rescan */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1">
              <span style={{ color: "var(--eu-muted)" }}>半径:</span>
              {[60, 120, 180, 240].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRadiusKm(r);
                    runScan();
                  }}
                  className="px-1.5 py-0.5 cursor-pointer"
                  style={{
                    background: radiusKm === r ? "var(--eu-accent)" : "transparent",
                    color: radiusKm === r ? "var(--eu-accent-ink)" : "var(--eu-muted)",
                    border: "1px solid var(--eu-border-soft)",
                  }}
                >
                  {r}km
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <span style={{ color: "var(--eu-muted)" }}>目标:</span>
              {(
                [
                  { id: "deepsky", label: "深空长焦" },
                  { id: "milkyway", label: "广角银河" },
                  { id: "planetary", label: "行星月面" },
                  { id: "meteor", label: "流星雨" },
                ] as const
              ).map((tm) => (
                <button
                  key={tm.id}
                  type="button"
                  onClick={() => {
                    setTargetMode(tm.id);
                    runScan();
                  }}
                  className="px-2 py-0.5 cursor-pointer"
                  style={{
                    background: targetMode === tm.id ? "var(--eu-mint)" : "transparent",
                    color: targetMode === tm.id ? "#060405" : "var(--eu-ink)",
                    border: `1px solid ${targetMode === tm.id ? "var(--eu-mint)" : "var(--eu-border-soft)"}`,
                    fontWeight: targetMode === tm.id ? 700 : 400,
                  }}
                >
                  {tm.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <span style={{ color: "var(--eu-muted)" }}>策略:</span>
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
                  className="px-2 py-0.5 cursor-pointer"
                  style={{
                    background: mode === m.id ? "var(--eu-accent)" : "transparent",
                    color: mode === m.id ? "var(--eu-accent-ink)" : "var(--eu-muted)",
                    border: "1px solid var(--eu-border-soft)",
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => runScan()}
              className="px-2.5 py-0.5 flex items-center gap-1 cursor-pointer uppercase"
              style={{
                background: "var(--eu-surface-2)",
                border: "1px solid var(--eu-accent)",
                color: "var(--eu-accent)",
              }}
            >
              <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
              重新扫描
            </button>
          </div>
        </div>

        {/* LOADING PROGRESS BAR */}
        {loading && (
          <div className="px-4 py-3" style={{ background: "var(--eu-surface-2)" }}>
            <EvaProgress
              indeterminate
              tone="amber"
              size="md"
              label={`MAGI 并发采集遥测中 // ECMWF IFS + DWD ICON + NOAA GFS + NASA VIIRS + 地形海拔 (${origin.name} ${radiusKm}km 周边机位)...`}
            />
          </div>
        )}

        {/* ERROR BANNER */}
        {error && (
          <div
            className="mx-4 mt-3 px-4 py-2.5 text-xs flex items-center justify-between"
            style={{
              background: "rgba(227, 28, 24, 0.16)",
              border: "1.5px solid var(--eu-alert)",
              color: "var(--eu-ink)",
              fontFamily: "var(--eva-mono), monospace",
            }}
          >
            <span>[ALERT] {error}</span>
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
        {data && bestSpot && selectedSpot && (
          <main
            className="p-2 sm:p-4 w-full max-w-[1680px] mx-auto space-y-4"
            aria-busy={loading}
            inert={loading}
          >
            <ForecastCalendar
              data={data}
              savedCount={savedSpots.length}
              onDay={(day) => {
                setDayOffset(day);
                runScan();
              }}
            />
            {/* SECTION 1: OPTIMAL RECOMMENDATION & MAGI 3-NODE CONSENSUS */}
            <section
              style={{
                background: "var(--eu-surface)",
                border: "1.5px solid var(--eu-border)",
                boxShadow: "var(--eu-glow)",
              }}
            >
              <div
                className={bestSpot.magiConsensus === "ABORT" ? "eva-hazard-bar-alert" : "eva-hazard-bar"}
              />
              <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                {/* Optimal Spot Verdict */}
                <div className="lg:col-span-7 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest"
                      style={{
                        background:
                          bestSpot.magiConsensus === "APPROVED"
                            ? "var(--eu-mint)"
                            : bestSpot.magiConsensus === "CAUTION"
                              ? "var(--eu-accent)"
                              : "var(--eu-alert)",
                        color: "#060405",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
                    >
                      {data.bestSpotId ? "★ 推荐观星机位" : "暂无出行推荐 · 参考点"} // {bestSpot.id}
                    </span>
                    <span
                      className="px-2 py-0.5 text-[11px]"
                      style={{
                        border: "1px solid var(--eu-mint)",
                        color: "var(--eu-mint)",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
                    >
                      {bestSpot.category}
                    </span>
                    <span
                      className="px-2 py-0.5 text-[11px]"
                      style={{
                        border: "1px solid var(--eu-border)",
                        color: "var(--eu-accent)",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
                    >
                      {bestSpot.status === "unavailable"
                        ? "暂无评分"
                        : bestSpot.grade + " · " + bestSpot.scores.total + "/100"}{" "}
                      · {bestSpot.observationTag}
                    </span>
                    <span
                      className="text-[11px]"
                      style={{
                        color: "var(--eu-muted)",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
                    >
                      可用模型 {bestSpot.modelCount}/3
                    </span>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-3">
                    <h2
                      className="text-2xl sm:text-3xl font-bold tracking-wide m-0"
                      style={{
                        fontFamily: "var(--eva-mincho), serif",
                        color: "var(--eu-ink)",
                      }}
                    >
                      {bestSpot.name}
                    </h2>
                    <span
                      className="text-xs"
                      style={{
                        color: "var(--eu-mint)",
                        fontFamily: "var(--eva-mono), monospace",
                      }}
                    >
                      {bestSpot.distanceKm === 0
                        ? "扫描原点"
                        : `直线 ${bestSpot.distanceKm} km · 预计车程 ~${bestSpot.estDriveMin} 分钟`}
                    </span>
                  </div>

                  <p
                    className="text-xs m-0"
                    style={{
                      color: "var(--eu-ink)",
                      fontFamily: "var(--eva-mono), monospace",
                    }}
                  >
                    实景说明: {bestSpot.accessNote}
                  </p>
                  <p
                    className="text-xs m-0"
                    style={{
                      color: "var(--eu-muted)",
                      fontFamily: "var(--eva-mono), monospace",
                    }}
                  >
                    {bestSpot.summary} · 坐标 {bestSpot.lat.toFixed(4)}°, {bestSpot.lon.toFixed(4)}° · 海拔{" "}
                    {bestSpot.elevationM ?? "—"}m · {lightLabel(bestSpot)}
                  </p>

                  <div
                    className="flex flex-wrap items-center gap-2 pt-1 text-xs"
                    style={{ fontFamily: "var(--eva-mono), monospace" }}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSpotId(bestSpot.id)}
                      className="px-3 py-1 cursor-pointer flex items-center gap-1.5"
                      style={{
                        background: "var(--eu-accent)",
                        color: "var(--eu-accent-ink)",
                        fontWeight: 700,
                      }}
                    >
                      <Radar className="w-3.5 h-3.5" />
                      锁定该点详细遥测
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSaveSpot(bestSpot)}
                      className="px-2.5 py-1 flex items-center gap-1 cursor-pointer"
                      style={{
                        border: `1px solid ${isSpotSaved(bestSpot) ? "var(--eu-mint)" : "var(--eu-border)"}`,
                        color: isSpotSaved(bestSpot) ? "var(--eu-mint)" : "var(--eu-ink)",
                      }}
                    >
                      <Bookmark className="w-3 h-3" />
                      {isSpotSaved(bestSpot) ? "已收藏机位" : "收藏机位"}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyBriefing}
                      className="px-2.5 py-1 flex items-center gap-1 cursor-pointer"
                      style={{
                        border: "1px solid var(--eu-border)",
                        color: copiedBrief ? "var(--eu-mint)" : "var(--eu-ink)",
                      }}
                    >
                      {copiedBrief ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedBrief ? "已复制战报" : "复制选中点简报"}
                    </button>
                    <a
                      href={`https://uri.amap.com/marker?position=${bestSpot.lon},${bestSpot.lat}&name=${encodeURIComponent(
                        `观测点 ${bestSpot.name}`,
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 flex items-center gap-1"
                      style={{
                        border: "1px solid var(--eu-border)",
                        color: "var(--eu-ink)",
                      }}
                    >
                      高德导航 <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${bestSpot.lat},${bestSpot.lon}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 flex items-center gap-1"
                      style={{
                        border: "1px solid var(--eu-border)",
                        color: "var(--eu-ink)",
                      }}
                    >
                      Google Maps <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {/* MAGI 3-Node Consensus Chambers (ECMWF / ICON / GFS) */}
                <div className="lg:col-span-5">
                  <div
                    className="text-[10px] uppercase tracking-widest mb-1.5 flex items-center justify-between"
                    style={{
                      color: "var(--eu-muted)",
                      fontFamily: "var(--eva-mono), monospace",
                    }}
                  >
                    <span>MAGI 三核气象模型决议 // {selectedSpot.id}</span>
                    <span style={{ color: voteColor(selectedSpot.magiConsensus) }}>
                      FINAL: {voteLabelCn(selectedSpot.magiConsensus)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[selectedSpot.ecmwf, selectedSpot.icon, selectedSpot.gfs].map((m) => (
                      <div
                        key={m.model}
                        className="eva-magi-chamber"
                        data-vote={m.magiVote}
                        style={{ fontFamily: "var(--eva-mono), monospace" }}
                      >
                        <div className="text-[10px] tracking-wider" style={{ color: "var(--eu-muted)" }}>
                          {m.magiNode}
                        </div>
                        <div className="text-xs font-bold truncate" style={{ color: "var(--eu-ink)" }}>
                          {m.model.toUpperCase()}
                        </div>
                        <div
                          className="text-lg font-bold leading-tight my-0.5"
                          style={{ color: voteColor(m.magiVote) }}
                        >
                          {pct(m.nightAvgCloud?.total)}
                        </div>
                        <div className="text-[10px] font-bold" style={{ color: voteColor(m.magiVote) }}>
                          {m.available ? voteLabelCn(m.magiVote) : "无数据"}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <NightPlan
              key={selectedSpot.lat + "," + selectedSpot.lon + selectedSpot.lightPollution.source}
              spot={selectedSpot}
              save={save}
              saved={isSpotSaved(selectedSpot)}
              toggle={toggleSaveSpot}
            />
            {/* SECTION 2: 4-COLUMN KPI TELEMETRY TILES */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <EvaStatTile
                label="STARGAZING INDEX"
                labelJp="観星適性 (物理門控)"
                value={selectedSpot.status === "unavailable" ? "—" : selectedSpot.scores.total}
                unit={selectedSpot.status === "unavailable" ? "" : `/ 100 (${selectedSpot.grade})`}
                caption={selectedSpot.observationTag}
                tone={gradeTone(selectedSpot.grade)}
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
                    ? `${formatLocalTime(selectedSpot.bestClearStart)}–${formatLocalTime(
                        selectedSpot.bestClearEnd,
                      )} · 均云 ${pct(selectedSpot.consensusCloud?.total)}`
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
                  selectedSpot.lightPollution.source === "ESTIMATED" ? "—" : selectedSpot.scores.effectiveSqm
                }
                unit="SQM"
                caption={`${lightLabel(selectedSpot)} · 月照 ${selectedSpot.moon.illuminationPct}%`}
                tone={
                  selectedSpot.scores.effectiveSqm >= 20.6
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
                caption={`${formatLocalTime(selectedSpot.twilight.astronomicalDusk)} – ${formatLocalTime(
                  selectedSpot.twilight.astronomicalDawn,
                )} · 月照 ${selectedSpot.moon.illuminationPct}%`}
                tone={selectedSpot.moon.interferenceScore >= 70 ? "ok" : "warn"}
              />
            </section>

            {/* SECTION 3: TACTICAL MAP (7 COLS) + SELECTED SITE TELEMETRY & MOON (5 COLS) */}
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              {/* Interactive Tactical Map */}
              <div
                className="xl:col-span-7 flex flex-col"
                style={{
                  background: "var(--eu-surface)",
                  border: "1.5px solid var(--eu-border)",
                }}
              >
                <div
                  className="px-3 py-2 flex items-center justify-between text-xs"
                  style={{
                    borderBottom: "1px solid var(--eu-border)",
                    background: "var(--eu-surface-2)",
                    fontFamily: "var(--eva-mono), monospace",
                  }}
                >
                  <span className="flex items-center gap-2 font-bold" style={{ color: "var(--eu-accent)" }}>
                    <Layers className="w-3.5 h-3.5" />
                    TACTICAL SKY MAP // 地形 · VIIRS 光污染 · 红外卫星云图
                  </span>
                  <span style={{ color: "var(--eu-muted)" }}>IR SAT: {data.satellite.irSourceName}</span>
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
                <div
                  className="p-3.5 space-y-3"
                  style={{
                    background: "var(--eu-surface)",
                    border: "1.5px solid var(--eu-border)",
                  }}
                >
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 pb-2 text-xs"
                    style={{
                      borderBottom: "1px solid var(--eu-border-soft)",
                      fontFamily: "var(--eva-mono), monospace",
                    }}
                  >
                    <span
                      className="font-bold flex items-center gap-1.5"
                      style={{ color: selectedSpot.id === "PROBE" ? "var(--eu-blue)" : "var(--eu-accent)" }}
                    >
                      <Compass className="w-3.5 h-3.5" />
                      {probingCoord
                        ? `正在探测 (${probingCoord.lat.toFixed(3)}°, ${probingCoord.lon.toFixed(3)}°)...`
                        : `${selectedSpot.id === "PROBE" ? "⊕ 地图点选实况" : `当前锁定: ${selectedSpot.id}`} · ${selectedSpot.name}`}
                    </span>
                    <span style={{ color: "var(--eu-muted)" }}>
                      <Mountain className="w-3 h-3 inline mr-1" />
                      {selectedSpot.elevationM ?? "—"}m · {selectedSpot.distanceKm}km
                    </span>
                  </div>

                  {selectedSpot.id === "PROBE" && (
                    <div
                      className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      style={{
                        background: "rgba(76, 150, 255, 0.12)",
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
                          className="px-2 py-0.5 cursor-pointer"
                          style={{
                            border: `1px solid ${isSpotSaved(selectedSpot) ? "var(--eu-mint)" : "var(--eu-border)"}`,
                            color: isSpotSaved(selectedSpot) ? "var(--eu-mint)" : "var(--eu-ink)",
                          }}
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
                            };
                            handleSelectCity(next);
                          }}
                          className="px-2 py-0.5 cursor-pointer font-bold"
                          style={{
                            background: "var(--eu-blue)",
                            color: "#060405",
                          }}
                        >
                          以此为中心扫描周边
                        </button>
                        <a
                          href={`https://uri.amap.com/marker?position=${selectedSpot.lon},${selectedSpot.lat}&name=${encodeURIComponent(
                            selectedSpot.name,
                          )}`}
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
                      <EvaLevelBars
                        box
                        label="六维观星评分解析 // SUITABILITY MATRIX"
                        threshold={60}
                        thresholdLabel="PASS 60"
                        segments={8}
                        columns={[
                          { key: "cloud", label: "云量", value: selectedSpot.scores.cloud },
                          { key: "light", label: "暗夜", value: selectedSpot.scores.lightPollution },
                          { key: "atm", label: "大气", value: selectedSpot.scores.atmosphere },
                          { key: "moon", label: "月相", value: selectedSpot.scores.moon },
                          { key: "elev", label: "海拔", value: selectedSpot.scores.elevation },
                          { key: "prox", label: "距离", value: selectedSpot.scores.proximity },
                        ]}
                      />
                      {/* Atmospheric Transparency, Seeing & Dew Risk Meters */}
                      <div className="grid grid-cols-2 gap-3 pt-1">
                        <EvaMeter
                          label="大气透明度 (AOD/能见度)"
                          value={selectedSpot.atmosphere.transparencyIndex}
                          min={0}
                          max={5}
                          low={2}
                          high={3.8}
                          optimum={5}
                          segments={10}
                          showValue
                          formatValue={(v) => `${v.toFixed(1)}/5`}
                        />
                        <EvaMeter
                          label="天文视宁度 (风切变)"
                          value={selectedSpot.atmosphere.seeingIndex}
                          min={0}
                          max={5}
                          low={2}
                          high={3.8}
                          optimum={5}
                          segments={10}
                          showValue
                          formatValue={(v) => `${v.toFixed(1)}/5`}
                        />
                      </div>
                      <div
                        className="grid grid-cols-3 gap-2 pt-1 text-[11px]"
                        style={{ fontFamily: "var(--eva-mono), monospace" }}
                      >
                        <div
                          className="p-2"
                          style={{
                            background: "var(--eu-surface-2)",
                            border: "1px solid var(--eu-border-soft)",
                          }}
                        >
                          <div style={{ color: "var(--eu-muted)" }}>气温 / 露点差</div>
                          <div
                            className="text-sm font-bold"
                            style={{
                              color:
                                (selectedSpot.atmosphere.dewSpreadC ?? 3) < 2
                                  ? "var(--eu-alert)"
                                  : "var(--eu-ink)",
                            }}
                          >
                            {selectedSpot.atmosphere.tempC ?? "—"}°C / Δ
                            {selectedSpot.atmosphere.dewSpreadC ?? "—"}°
                          </div>
                          <div className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                            {selectedSpot.atmosphere.dewSpreadC === null
                              ? "露点未知"
                              : (selectedSpot.atmosphere.dewSpreadC ?? 3) < 2
                                ? "⚠ 易结露起雾"
                                : "镜片结露风险低"}
                          </div>
                        </div>
                        <div
                          className="p-2"
                          style={{
                            background: "var(--eu-surface-2)",
                            border: "1px solid var(--eu-border-soft)",
                          }}
                        >
                          <div style={{ color: "var(--eu-muted)" }}>地面风 / 高空急流</div>
                          <div
                            className="text-sm font-bold"
                            style={{
                              color:
                                (selectedSpot.atmosphere.jetStreamKmh ?? 0) >= 120
                                  ? "var(--eu-alert)"
                                  : "var(--eu-ink)",
                            }}
                          >
                            {selectedSpot.atmosphere.windSpeed10m ?? "—"} /{" "}
                            {selectedSpot.atmosphere.jetStreamKmh !== null
                              ? `${selectedSpot.atmosphere.jetStreamKmh}`
                              : "—"}
                            km/h
                          </div>
                          <div className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                            <Wind className="w-2.5 h-2.5 inline mr-0.5" />
                            250hPa急流 · 湿度 {selectedSpot.atmosphere.humidityPct ?? "—"}%
                          </div>
                        </div>
                        <div
                          className="p-2"
                          style={{
                            background: "var(--eu-surface-2)",
                            border: "1px solid var(--eu-border-soft)",
                          }}
                        >
                          <div style={{ color: "var(--eu-muted)" }}>AOD / 能见度</div>
                          <div className="text-sm font-bold" style={{ color: "var(--eu-ink)" }}>
                            {selectedSpot.atmosphere.aod ?? "—"} ·{" "}
                            {selectedSpot.atmosphere.visibilityKm ?? "—"}km
                          </div>
                          <div className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                            PM2.5: {selectedSpot.atmosphere.pm25 ?? "—"} μg/m³
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Moon Phase & Astronomical Twilight Card */}
                <div
                  className="p-3.5"
                  style={{
                    background: "var(--eu-surface)",
                    border: "1.5px solid var(--eu-border)",
                  }}
                >
                  <div
                    className="flex items-center justify-between pb-2 mb-2.5 text-xs"
                    style={{
                      borderBottom: "1px solid var(--eu-border-soft)",
                      fontFamily: "var(--eva-mono), monospace",
                    }}
                  >
                    <span
                      className="font-bold flex items-center gap-1.5"
                      style={{ color: "var(--eu-accent)" }}
                    >
                      <Moon className="w-3.5 h-3.5" />
                      月相盈亏与天文晨昏 // EPHEMERIS
                    </span>
                    <span style={{ color: "var(--eu-mint)" }}>{selectedSpot.moon.phaseNameEn}</span>
                  </div>

                  <div className="flex items-center gap-4">
                    <MoonPhaseVisual moon={selectedSpot.moon} size={86} />
                    <div
                      className="flex-1 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs"
                      style={{ fontFamily: "var(--eva-mono), monospace" }}
                    >
                      <div>
                        <span style={{ color: "var(--eu-muted)" }}>月相: </span>
                        <b style={{ color: "var(--eu-ink)" }}>
                          {selectedSpot.moon.phaseNameCn} ({selectedSpot.moon.illuminationPct}%)
                        </b>
                      </div>
                      <div>
                        <span style={{ color: "var(--eu-muted)" }}>月龄: </span>
                        <b style={{ color: "var(--eu-ink)" }}>{selectedSpot.moon.ageDays} 天</b>
                      </div>
                      <div>
                        <span style={{ color: "var(--eu-muted)" }}>月出/月落: </span>
                        <b>
                          {formatLocalTime(selectedSpot.moon.moonrise)} /{" "}
                          {formatLocalTime(selectedSpot.moon.moonset)}
                        </b>
                      </div>
                      <div>
                        <span style={{ color: "var(--eu-muted)" }}>夜间最高仰角: </span>
                        <b>
                          {selectedSpot.twilight.astronomicalDusk
                            ? selectedSpot.moon.nightMaxAltitudeDeg + "°"
                            : "—"}
                        </b>
                      </div>
                      <div className="col-span-2">
                        <span style={{ color: "var(--eu-muted)" }}>无月窗口: </span>
                        <b style={{ color: "var(--eu-mint)" }}>
                          {selectedSpot.moon.moonlessStart && selectedSpot.moon.moonlessEnd
                            ? `${formatLocalTime(selectedSpot.moon.moonlessStart)}–${formatLocalTime(
                                selectedSpot.moon.moonlessEnd,
                              )} 无月暗夜`
                            : selectedSpot.moon.moonlessWindow}
                        </b>
                      </div>
                      <div className="col-span-2">
                        <span style={{ color: "var(--eu-muted)" }}>天文暗夜: </span>
                        <b>
                          日落 {formatLocalTime(selectedSpot.twilight.sunset)} → 昏影终{" "}
                          {formatLocalTime(selectedSpot.twilight.astronomicalDusk)} → 晨影始{" "}
                          {formatLocalTime(selectedSpot.twilight.astronomicalDawn)}
                        </b>
                      </div>
                      <div className="col-span-2">
                        <span style={{ color: "var(--eu-muted)" }}>银河核心: </span>
                        <b style={{ color: "var(--eu-accent)" }}>{selectedSpot.twilight.milkyWayStatus}</b>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <WeatherCharts spot={selectedSpot} />
            {/* SECTION 5: ALL CANDIDATE SPOTS RANKING TABLE + DEEP SKY TARGETS */}
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              <SpotRanking data={data} selectedSpot={selectedSpot} setSelectedSpotId={setSelectedSpotId} />
              <TargetList selectedSpot={selectedSpot} />
            </section>
          </main>
        )}
      </EvaShell>
    </div>
  );
}
