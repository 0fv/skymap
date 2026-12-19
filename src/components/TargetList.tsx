"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Telescope, Sparkles, Crosshair, Search, X } from "lucide-react";
import {
  FEATURED_TARGETS,
  findCatalogTarget,
  minimumAltitude,
  searchCatalogTargets,
  TARGET_CATALOG,
} from "@/lib/targets";
import type { CandidateSpot, SkyTarget, SkyTargetCategory } from "@/lib/types";
import { eventTime, localRange } from "@/lib/localTime";
import { MoonEvents } from "./MoonEvents";

const CATEGORY_COLORS: Record<SkyTargetCategory, string> = {
  nebula: "#ff6b9d",
  galaxy: "var(--eu-accent)",
  cluster: "#38bdf8",
  remnant: "#c084fc",
  planet: "#fbbf24",
  lunar: "#cbd5e1",
  milkyway: "var(--eu-mint)",
  meteor: "#fb923c",
  other: "var(--eu-muted)",
};

function glowRating(glow: number | null): { label: string; color: string } {
  if (glow === null) return { label: "未知", color: "var(--eu-muted)" };
  if (glow <= 35) return { label: `低光害 (${Math.round(glow)})`, color: "var(--eu-mint)" };
  if (glow <= 95) return { label: `中等光害 (${Math.round(glow)})`, color: "var(--eu-accent)" };
  return { label: `较强光害 (${Math.round(glow)})`, color: "var(--eu-alert)" };
}

export function TargetList({
  selectedSpot,
  targetCode,
  onSelectTarget,
}: {
  selectedSpot: CandidateSpot;
  targetCode: string | null;
  onSelectTarget: (code: string | null) => void;
}) {
  const plan = selectedSpot.targetPlan ?? null;

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<SkyTargetCategory | "all">("all");
  const [groupByType, setGroupByType] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  const categories = useMemo(() => {
    const map = new Map<SkyTargetCategory, { key: SkyTargetCategory; label: string; items: SkyTarget[] }>();
    for (const item of selectedSpot.targets) {
      const key = item.category ?? "other";
      const label = item.categoryLabel ?? item.type;
      const existing = map.get(key);
      if (existing) existing.items.push(item);
      else map.set(key, { key, label, items: [item] });
    }
    return [...map.values()];
  }, [selectedSpot.targets]);

  const effectiveCategory =
    selectedCategory !== "all" && categories.some((c) => c.key === selectedCategory)
      ? selectedCategory
      : "all";

  const visibleTargets = useMemo(
    () =>
      effectiveCategory === "all"
        ? selectedSpot.targets
        : selectedSpot.targets.filter((item) => (item.category ?? "other") === effectiveCategory),
    [effectiveCategory, selectedSpot.targets],
  );

  const lockedMeta = useMemo(() => findCatalogTarget(targetCode), [targetCode]);
  const selectOptions = useMemo(() => {
    if (!lockedMeta || FEATURED_TARGETS.some((item) => item.code === lockedMeta.code)) {
      return FEATURED_TARGETS;
    }
    return [lockedMeta, ...FEATURED_TARGETS];
  }, [lockedMeta]);

  const searchResults = useMemo(() => {
    if (!query.trim()) return [];
    return searchCatalogTargets(query, 40);
  }, [query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const chooseTarget = (code: string) => {
    onSelectTarget(code);
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="eva-card xl:col-span-4 flex flex-col">
      <div className="eva-card-head">
        <span className="eva-card-title">
          <Telescope className="w-3.5 h-3.5" />
          指定天体观测计划 // TARGET PLANNER
        </span>
        <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--eu-mint)" }} />
      </div>

      <div className="p-3 space-y-2.5 flex-1 min-w-0">
        {/* Full-catalog instant search (Messier / NGC / IC / Solar System / Meteors) */}
        <div
          ref={searchBoxRef}
          className="relative"
          style={{ fontFamily: "var(--eva-mono), monospace" }}
        >
          <div className="relative flex items-center">
            <Search
              className="w-3.5 h-3.5 absolute left-2 pointer-events-none"
              style={{ color: "var(--eu-muted)" }}
            />
            <input
              type="text"
              aria-label="搜索星表天体"
              value={query}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onKeyDown={(e) => {
                if (!open || !searchResults.length) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.min(i + 1, searchResults.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const hit = searchResults[activeIdx] ?? searchResults[0];
                  if (hit) chooseTarget(hit.code);
                } else if (e.key === "Escape") {
                  setOpen(false);
                }
              }}
              placeholder={`搜索星表 (${TARGET_CATALOG.length.toLocaleString()} 天体: M / NGC / IC / 中文名)`}
              className="eva-input min-w-0 w-full text-xs py-1.5 pr-7"
              style={{ paddingLeft: "1.75rem" }}
            />
            {query && (
              <button
                type="button"
                aria-label="清空星表搜索"
                onClick={() => {
                  setQuery("");
                  setOpen(false);
                }}
                className="absolute right-2 cursor-pointer"
                style={{ color: "var(--eu-muted)" }}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          {open && query.trim() && (
            <div
              role="listbox"
              aria-label="星表搜索结果"
              className="absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-y-auto shadow-lg"
              style={{
                background: "var(--eu-surface-2)",
                border: "1px solid var(--eu-accent)",
              }}
            >
              {searchResults.length === 0 ? (
                <div className="px-2.5 py-2 text-[11px]" style={{ color: "var(--eu-muted)" }}>
                  未在 {TARGET_CATALOG.length.toLocaleString()} 个星表天体中找到 “{query.trim()}”
                </div>
              ) : (
                searchResults.map((item, idx) => (
                  <button
                    key={item.code}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIdx}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => chooseTarget(item.code)}
                    className="w-full text-left px-2.5 py-1.5 cursor-pointer flex items-center justify-between gap-2 text-[11px]"
                    style={{
                      background:
                        idx === activeIdx
                          ? "color-mix(in srgb, var(--eu-accent) 18%, var(--eu-surface-2))"
                          : "transparent",
                      borderBottom: "1px solid var(--eu-border-soft)",
                    }}
                  >
                    <span className="truncate">
                      <b style={{ color: "var(--eu-accent)" }}>[{item.code}]</b>{" "}
                      <span style={{ color: "var(--eu-ink)" }}>{item.name}</span>
                    </span>
                    <span className="shrink-0 text-[10px]" style={{ color: "var(--eu-muted)" }}>
                      {item.constellation} · {item.type} · {item.magnitude}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Curated quick-select picker */}
        <div
          className="flex items-center gap-2"
          style={{ fontFamily: "var(--eva-mono), monospace" }}
        >
          <select
            aria-label="选择指定拍摄天体"
            value={targetCode ?? ""}
            onChange={(e) => onSelectTarget(e.target.value || null)}
            className="eva-input min-w-0 flex-1 text-xs py-1.5 px-2"
            style={{ paddingLeft: "0.5rem" }}
          >
            <option value="">按模式自动选择</option>
            {selectOptions.map((item) => (
              <option key={item.code} value={item.code}>
                [{item.code}] {item.name} · {item.constellation} ({item.magnitude})
              </option>
            ))}
          </select>
          {targetCode && (
            <button
              type="button"
              onClick={() => onSelectTarget(null)}
              title="恢复自动目标"
              className="eva-btn"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Dedicated Target Plan Card when a specific object is locked */}
        {plan && (
          <div
            className="p-2.5 space-y-2 text-[11px]"
            style={{
              background: "color-mix(in srgb, var(--eu-mint) 8%, var(--eu-surface-2))",
              border: "1.5px solid var(--eu-mint)",
              fontFamily: "var(--eva-mono), monospace",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-xs" style={{ color: "var(--eu-mint)" }}>
                <Crosshair className="w-3 h-3 inline mr-1" />
                锁定目标 [{plan.code}] {plan.name}
              </span>
              <span style={{ color: "var(--eu-muted)" }}>
                {plan.constellation} · {plan.magnitude}
              </span>
            </div>
            <div className="break-all" style={{ color: "var(--eu-muted)" }}>
              {selectedSpot.name} · 当地中午至次日中午
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              {plan.horizonState !== "crossing" ? (
                <div className="col-span-2">
                  {plan.horizonState === "above" ? "全程在地平线上方" : "全程在地平线下方"}
                </div>
              ) : plan.code === "MOON" ? (
                <div className="col-span-2">
                  <MoonEvents zone={selectedSpot.zone} rise={plan.riseTime} set={plan.setTime} />
                </div>
              ) : (
                <div className="col-span-2">
                  <span style={{ color: "var(--eu-muted)" }}>升起 / 落下: </span>
                  <b>
                    {plan.riseTime ? eventTime(selectedSpot.zone, plan.riseTime) : "无"} /{" "}
                    {plan.setTime ? eventTime(selectedSpot.zone, plan.setTime) : "无"}
                  </b>
                </div>
              )}
              <div className="col-span-2">
                <span style={{ color: "var(--eu-muted)" }}>过中天 </span>
                <b>
                  {plan.transitTime
                    ? `${eventTime(selectedSpot.zone, plan.transitTime)} (${plan.transitAltitudeDeg}°)`
                    : "本时段无过中天"}
                </b>
              </div>
              <div className="col-span-2">
                <span style={{ color: "var(--eu-muted)" }}>暗夜最高仰角 </span>
                <b
                  style={{
                    color:
                      plan.nightMaxAltitudeDeg == null ? undefined : plan.nightMaxAltitudeDeg >= 30
                        ? "var(--eu-mint)"
                        : plan.nightMaxAltitudeDeg >= minimumAltitude(plan.code)
                          ? "var(--eu-accent)"
                          : "var(--eu-alert)",
                  }}
                >
                  {plan.nightPeakTime
                    ? `${plan.nightMaxAltitudeDeg}° (${eventTime(selectedSpot.zone, plan.nightPeakTime)})`
                    : "无天文暗夜"}
                </b>
              </div>
              <div>
                <span style={{ color: "var(--eu-muted)" }}>最小月距: </span>
                <b
                  style={{
                    color:
                      plan.minMoonSeparationDeg === null
                        ? undefined
                        : plan.minMoonSeparationDeg < 30
                          ? "var(--eu-alert)"
                          : plan.minMoonSeparationDeg < 60
                            ? "var(--eu-accent)"
                            : "var(--eu-mint)",
                  }}
                >
                  {plan.minMoonSeparationDeg === null ? "—" : `${plan.minMoonSeparationDeg}°`}
                </b>
              </div>
              <div>
                <span style={{ color: "var(--eu-muted)" }}>方位光害: </span>
                <b style={{ color: glowRating(plan.directionGlow).color }}>
                  {plan.avgAzimuthDeg == null
                    ? "—"
                    : `${plan.directionLabel}(${plan.avgAzimuthDeg}°) · ${glowRating(plan.directionGlow).label}`}
                </b>
              </div>
              {plan.horizonObstructionDeg !== null && (
                <div>
                  <span style={{ color: "var(--eu-muted)" }}>方位地形遮挡: </span>
                  <b
                    style={{
                      color:
                        plan.horizonObstructionDeg >= 15
                          ? "var(--eu-alert)"
                          : plan.horizonObstructionDeg >= 6
                            ? "var(--eu-accent)"
                            : "var(--eu-mint)",
                    }}
                  >
                    {plan.horizonObstructionDeg}°
                    {plan.horizonObstructionDeg >= 15
                      ? " (山体遮挡明显)"
                      : plan.horizonObstructionDeg >= 6
                        ? " (轻度遮挡)"
                        : " (视野开阔)"}
                  </b>
                </div>
              )}
              <div className="col-span-2">
                <span style={{ color: "var(--eu-muted)" }}>晴空与可见交集: </span>
                <b
                  style={{
                    color: plan.clearObservableHours > 0 ? "var(--eu-mint)" : "var(--eu-alert)",
                  }}
                >
                  {!plan.nightPeakTime ? "无天文暗夜" : plan.clearObservableStart && plan.clearObservableEnd
                    ? `${localRange(selectedSpot.zone, plan.clearObservableStart, plan.clearObservableEnd)} (${plan.clearObservableHours}h)`
                    : plan.observableHours > 0
                      ? `天体可见 ${plan.observableHours}h，但云量/降水受阻`
                      : selectedSpot.horizonDeg ? "高度不足或受地形遮挡，暂不可拍" : "当晚高度不足，暂不可拍"}
                </b>
              </div>
            </div>
          </div>
        )}

        {/* Ranked tonight targets (window-aware + categorized by object type) */}
        <div className="space-y-1.5">
          <div
            className="flex flex-wrap items-center justify-between gap-1 text-[10px] tracking-wider uppercase"
            style={{ color: "var(--eu-muted)", fontFamily: "var(--eva-mono), monospace" }}
          >
            <span>当晚最适合拍摄目标（按窗口与画质排序 · 点击锁定）</span>
            {categories.length > 1 && effectiveCategory === "all" && (
              <button
                type="button"
                onClick={() => setGroupByType((v) => !v)}
                className="px-1.5 py-0.5 cursor-pointer text-[10px]"
                style={{
                  border: "1px solid var(--eu-border)",
                  color: groupByType ? "var(--eu-mint)" : "var(--eu-muted)",
                  background: groupByType
                    ? "color-mix(in srgb, var(--eu-mint) 12%, var(--eu-surface-2))"
                    : "transparent",
                }}
              >
                {groupByType ? "按类分组" : "综合排行"}
              </button>
            )}
          </div>

          {categories.length > 1 && (
            <div
              role="tablist"
              aria-label="按天体类型筛选"
              className="flex flex-wrap gap-1"
              style={{ fontFamily: "var(--eva-mono), monospace" }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveCategory === "all"}
                onClick={() => setSelectedCategory("all")}
                className="px-1.5 py-0.5 text-[10px] cursor-pointer"
                style={{
                  border:
                    effectiveCategory === "all"
                      ? "1px solid var(--eu-accent)"
                      : "1px solid var(--eu-border-soft)",
                  color: effectiveCategory === "all" ? "var(--eu-accent)" : "var(--eu-muted)",
                  background:
                    effectiveCategory === "all"
                      ? "color-mix(in srgb, var(--eu-accent) 14%, var(--eu-surface-2))"
                      : "var(--eu-surface-2)",
                }}
              >
                全部 ({selectedSpot.targets.length})
              </button>
              {categories.map((cat) => {
                const isSelected = effectiveCategory === cat.key;
                const color = CATEGORY_COLORS[cat.key];
                return (
                  <button
                    key={cat.key}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSelectedCategory(cat.key)}
                    className="px-1.5 py-0.5 text-[10px] cursor-pointer"
                    style={{
                      border: isSelected ? `1px solid ${color}` : "1px solid var(--eu-border-soft)",
                      color: isSelected ? color : "var(--eu-muted)",
                      background: isSelected
                        ? `color-mix(in srgb, ${color} 14%, var(--eu-surface-2))`
                        : "var(--eu-surface-2)",
                    }}
                  >
                    {cat.label} ({cat.items.length})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!selectedSpot.targets.length && <p className="text-xs">当晚暂无符合高度条件的目录目标</p>}

        {(() => {
          const renderCard = (item: SkyTarget, showCategoryRank = false) => {
            const active = targetCode?.toUpperCase() === item.code.toUpperCase();
            const cat = item.category ?? "other";
            const catColor = CATEGORY_COLORS[cat];
            const displayRank = showCategoryRank ? (item.categoryRank ?? item.rank) : item.rank;
            const rankColor =
              displayRank === 1
                ? "var(--eu-mint)"
                : displayRank === 2
                  ? "var(--eu-accent)"
                  : "var(--eu-muted)";

            return (
              <button
                key={item.code}
                type="button"
                onClick={() => onSelectTarget(active ? null : item.code)}
                className="w-full text-left p-2.5 cursor-pointer transition-colors"
                style={{
                  background: active
                    ? "color-mix(in srgb, var(--eu-accent) 14%, var(--eu-surface-2))"
                    : "var(--eu-surface-2)",
                  border: active ? "1px solid var(--eu-accent)" : "1px solid var(--eu-border-soft)",
                  fontFamily: "var(--eva-mono), monospace",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 min-w-0">
                    {displayRank != null && (
                      <span
                        className="text-[10px] font-bold px-1 py-0.25 shrink-0"
                        style={{
                          color: rankColor,
                          border: `1px solid ${rankColor}`,
                        }}
                      >
                        #{displayRank}
                      </span>
                    )}
                    <span className="font-bold text-xs truncate" style={{ color: "var(--eu-accent)" }}>
                      [{item.code}] {item.name}
                    </span>
                    {item.categoryLabel && !showCategoryRank && (
                      <span
                        className="text-[9px] px-1 py-0.25 shrink-0"
                        style={{
                          color: catColor,
                          border: `1px solid color-mix(in srgb, ${catColor} 55%, transparent)`,
                        }}
                      >
                        {item.categoryLabel}
                      </span>
                    )}
                  </span>
                  <span
                    className="text-[10px] px-1.5 py-0.5 shrink-0"
                    style={{
                      border: "1px solid var(--eu-border)",
                      color:
                        item.tier === "recommended"
                          ? "var(--eu-mint)"
                          : item.tier === "short" || item.tier === "fair"
                            ? "var(--eu-accent)"
                            : "var(--eu-muted)",
                    }}
                  >
                    {item.bestWindow}
                  </span>
                </div>
                <div className="text-[11px] mt-1" style={{ color: "var(--eu-muted)" }}>
                  {item.constellation} · {item.type} · 星等 {item.magnitude}
                  {item.peakAltitudeDeg != null && item.peakAltitudeDeg > 0 && (
                    <> · {item.windowMinutes ? "窗口内" : "剩余暗夜"}最高 {item.peakAltitudeDeg}°</>
                  )}
                  {showCategoryRank && item.rank != null && <> · 总排 #{item.rank}</>}
                </div>
                <div className="text-[11px] mt-1" style={{ color: "var(--eu-ink)" }}>
                  {item.note}
                </div>
              </button>
            );
          };

          if (groupByType && effectiveCategory === "all" && categories.length > 1) {
            return (
              <div className="space-y-3">
                {categories.map((cat) => {
                  const catColor = CATEGORY_COLORS[cat.key];
                  return (
                    <div key={cat.key} className="space-y-1.5">
                      <div
                        className="flex items-center justify-between text-[10px] pb-0.5"
                        style={{
                          color: catColor,
                          borderBottom: `1px solid color-mix(in srgb, ${catColor} 35%, transparent)`,
                          fontFamily: "var(--eva-mono), monospace",
                        }}
                      >
                        <span className="font-bold">
                          {cat.label} ({cat.items.length})
                        </span>
                        <span style={{ color: "var(--eu-muted)" }}>
                          首选 [{cat.items[0]?.code}]
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {cat.items.map((item) => renderCard(item, true))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          }

          return <div className="space-y-1.5">{visibleTargets.map((item) => renderCard(item, false))}</div>;
        })()}
      </div>

      <div
        className="px-3.5 py-2 text-[10px]"
        style={{
          borderTop: "1px solid var(--eu-border-soft)",
          color: "var(--eu-muted)",
          fontFamily: "var(--eva-mono), monospace",
        }}
      >
        数据源: Open-Meteo (ECMWF IFS 0.25° / ECMWF AIFS AI / DWD ICON / NOAA GFS / Elevation / AQ) · NASA GIBS VIIRS Black
        Marble · NASA GIBS IR · OpenNGC (KStars) · Astronomy Engine
      </div>
    </div>
  );
}
