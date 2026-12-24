"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Telescope, Sparkles, Crosshair, Search, X } from "lucide-react";
import {
  CLIENT_CATALOG_COUNT,
  CLIENT_FEATURED_TARGETS,
  filterFeaturedTargets,
  minimumAltitudeForTarget,
  type ClientTargetMeta,
} from "@/lib/featuredTargets";
import type { CandidateSpot, SkyTarget, SkyTargetCategory } from "@/lib/types";
import { glowTone } from "./glowTone";
import { framingTone, type PreviewTarget } from "./EquipmentPanel";
import { eventTime, localRange } from "@/lib/localTime";
import {
  evaluateTargetFraming,
  formatTargetSize,
  type OpticalMetrics,
} from "@/lib/optics";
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

export const TargetList = memo(function TargetList({
  selectedSpot,
  targetCode,
  previewTargetCode,
  onSelectTarget,
  onPreviewTarget,
  equipmentMetrics,
}: {
  selectedSpot: CandidateSpot;
  targetCode: string | null;
  previewTargetCode?: string | null;
  onSelectTarget: (code: string | null) => void;
  onPreviewTarget?: (target: PreviewTarget) => void;
  equipmentMetrics?: OpticalMetrics;
}) {
  const plan = selectedSpot.targetPlan ?? null;

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<SkyTargetCategory | "all">("all");
  const [groupByType, setGroupByType] = useState(false);
  const [onlyFitted, setOnlyFitted] = useState(false);
  const [sortByFov, setSortByFov] = useState(false);
  const [searchResults, setSearchResults] = useState<ClientTargetMeta[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(CLIENT_CATALOG_COUNT);
  const [searching, setSearching] = useState(false);
  const [pickedMeta, setPickedMeta] = useState<ClientTargetMeta | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  const framingByCode = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateTargetFraming>>();
    if (!equipmentMetrics) return map;
    for (const item of selectedSpot.targets) {
      map.set(item.code, evaluateTargetFraming(equipmentMetrics, item));
    }
    return map;
  }, [equipmentMetrics, selectedSpot.targets]);

  const planFraming = useMemo(() => {
    if (!equipmentMetrics || !plan) return null;
    return evaluateTargetFraming(equipmentMetrics, {
      code: plan.code,
      sizeArcmin: plan.sizeArcmin,
    });
  }, [equipmentMetrics, plan]);

  const processedTargets = useMemo(() => {
    let list = selectedSpot.targets;
    if (equipmentMetrics && onlyFitted) {
      list = list.filter((item) => {
        const f = framingByCode.get(item.code);
        return !f || f.grade === "ideal" || f.grade === "wide" || f.fitScore >= 60;
      });
    }
    if (equipmentMetrics && sortByFov) {
      list = [...list].sort((a, b) => {
        const fa = framingByCode.get(a.code)?.fitScore ?? 50;
        const fb = framingByCode.get(b.code)?.fitScore ?? 50;
        const sa = (a.rankingScore ?? 0) * 0.55 + fa * 0.45;
        const sb = (b.rankingScore ?? 0) * 0.55 + fb * 0.45;
        return sb - sa || fb - fa;
      });
    }
    return list;
  }, [equipmentMetrics, framingByCode, onlyFitted, selectedSpot.targets, sortByFov]);

  const categories = useMemo(() => {
    const map = new Map<SkyTargetCategory, { key: SkyTargetCategory; label: string; items: SkyTarget[] }>();
    for (const item of processedTargets) {
      const key = item.category ?? "other";
      const label = item.categoryLabel ?? item.type;
      const existing = map.get(key);
      if (existing) existing.items.push(item);
      else map.set(key, { key, label, items: [item] });
    }
    return [...map.values()];
  }, [processedTargets]);

  const effectiveCategory =
    selectedCategory !== "all" && categories.some((c) => c.key === selectedCategory)
      ? selectedCategory
      : "all";

  const visibleTargets = useMemo(
    () =>
      effectiveCategory === "all"
        ? processedTargets
        : processedTargets.filter((item) => (item.category ?? "other") === effectiveCategory),
    [effectiveCategory, processedTargets],
  );

  const lockedMeta = useMemo<ClientTargetMeta | null>(() => {
    if (!targetCode) return null;
    const upper = targetCode.trim().toUpperCase();
    const featured = CLIENT_FEATURED_TARGETS.find((item) => item.code.toUpperCase() === upper);
    if (featured) return featured;
    if (pickedMeta && pickedMeta.code.toUpperCase() === upper) return pickedMeta;
    if (plan && plan.code.toUpperCase() === upper) {
      return {
        code: plan.code,
        name: plan.name,
        type: plan.type,
        constellation: plan.constellation,
        magnitude: plan.magnitude,
      };
    }
    return { code: targetCode, name: targetCode, type: "深空天体", constellation: "—", magnitude: "—" };
  }, [targetCode, pickedMeta, plan]);
  const selectOptions = useMemo(() => {
    if (!lockedMeta || CLIENT_FEATURED_TARGETS.some((item) => item.code === lockedMeta.code)) {
      return CLIENT_FEATURED_TARGETS;
    }
    return [lockedMeta, ...CLIENT_FEATURED_TARGETS];
  }, [lockedMeta]);

  useEffect(() => {
    const trimmed = query.trim();
    setActiveIdx(0);
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearchResults(filterFeaturedTargets(trimmed, 40));
    setSearching(true);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/targets?q=${encodeURIComponent(trimmed)}&limit=40`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const json = (await res.json()) as { results?: ClientTargetMeta[]; total?: number };
        if (!controller.signal.aborted) {
          if (Array.isArray(json.results)) setSearchResults(json.results);
          if (typeof json.total === "number" && json.total > 0) setCatalogTotal(json.total);
        }
      } catch {
        /* stale or aborted */
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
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

  const chooseTarget = (code: string, meta?: ClientTargetMeta) => {
    if (meta) {
      setPickedMeta(meta);
      if (onPreviewTarget) {
        const upper = meta.code.toUpperCase();
        const category: SkyTargetCategory | undefined =
          upper === "MOON"
            ? "lunar"
            : ["JUPITER", "SATURN", "MARS", "VENUS", "MERCURY", "URANUS", "NEPTUNE"].includes(upper)
              ? "planet"
              : upper === "SGR A*"
                ? "milkyway"
                : undefined;
        onPreviewTarget({
          code: meta.code,
          name: meta.name,
          category,
          sizeArcmin: meta.sizeArcmin,
          paDeg: meta.paDeg,
          raDeg: meta.raDeg,
          decDeg: meta.decDeg,
        });
        setQuery("");
        setOpen(false);
        return;
      }
    }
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
                  if (hit) chooseTarget(hit.code, hit);
                } else if (e.key === "Escape") {
                  setOpen(false);
                }
              }}
              placeholder={`搜索星表 (${catalogTotal.toLocaleString()} 天体: M / NGC / IC / 中文名)`}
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
                  {searching
                    ? "正在检索完整星表..."
                    : `未在 ${catalogTotal.toLocaleString()} 个星表天体中找到 “${query.trim()}”`}
                </div>
              ) : (
                searchResults.map((item, idx) => (
                  <button
                    key={item.code}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIdx}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => chooseTarget(item.code, item)}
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
                    <span className="shrink-0 text-[10px] flex items-center gap-1.5" style={{ color: "var(--eu-muted)" }}>
                      {item.sizeArcmin && <span>{formatTargetSize(item.sizeArcmin)}</span>}
                      {equipmentMetrics && item.sizeArcmin && (() => {
                        const f = evaluateTargetFraming(equipmentMetrics, {
                          code: item.code,
                          sizeArcmin: item.sizeArcmin,
                        });
                        const t = framingTone(f.grade);
                        return (
                          <span style={{ color: t.color }}>
                            {f.label}
                          </span>
                        );
                      })()}
                      <span>
                        {item.constellation} · {item.magnitude}
                      </span>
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
                        : plan.nightMaxAltitudeDeg >= minimumAltitudeForTarget(plan.code, plan.type)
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
                <span style={{ color: "var(--eu-muted)" }}>方位灯光 (nW/cm²/sr) · </span>
                <b style={{ color: glowTone(plan.directionGlow).color }}>
                  {plan.avgAzimuthDeg == null
                    ? "—"
                    : `${plan.directionLabel}(${plan.avgAzimuthDeg}°) · ${glowTone(plan.directionGlow).label}`}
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
              {planFraming && (
                <div className="col-span-2">
                  <span style={{ color: "var(--eu-muted)" }}>当前器材构图: </span>
                  <b style={{ color: framingTone(planFraming.grade).color }}>
                    {planFraming.label}
                  </b>
                  {plan.sizeArcmin && (
                    <span style={{ color: "var(--eu-muted)" }}>
                      {" "}
                      (视尺寸 {formatTargetSize(plan.sizeArcmin)})
                    </span>
                  )}
                  <div className="text-[10px] mt-0.5" style={{ color: "var(--eu-muted)" }}>
                    {planFraming.detail}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Ranked tonight targets (window-aware + categorized by object type) */}
        <div className="space-y-1.5">
          <div
            className="flex flex-wrap items-center justify-between gap-1 text-[10px] tracking-wider uppercase"
            style={{ color: "var(--eu-muted)", fontFamily: "var(--eva-mono), monospace" }}
          >
            <span>当晚最适合拍摄目标（点击秒切构图预览 · 右侧可锁定重算）</span>
            <div className="flex flex-wrap items-center gap-1">
              {equipmentMetrics && (
                <>
                  <button
                    type="button"
                    onClick={() => setOnlyFitted((v) => !v)}
                    className="px-1.5 py-0.5 cursor-pointer text-[10px]"
                    style={{
                      border: "1px solid var(--eu-border)",
                      color: onlyFitted ? "var(--eu-mint)" : "var(--eu-muted)",
                      background: onlyFitted
                        ? "color-mix(in srgb, var(--eu-mint) 12%, var(--eu-surface-2))"
                        : "transparent",
                    }}
                  >
                    {onlyFitted ? "✓ 仅看适配" : "仅看适配"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortByFov((v) => !v)}
                    className="px-1.5 py-0.5 cursor-pointer text-[10px]"
                    style={{
                      border: "1px solid var(--eu-border)",
                      color: sortByFov ? "var(--eu-accent)" : "var(--eu-muted)",
                      background: sortByFov
                        ? "color-mix(in srgb, var(--eu-accent) 12%, var(--eu-surface-2))"
                        : "transparent",
                    }}
                  >
                    {sortByFov ? "✓ 器材优先" : "器材优先"}
                  </button>
                </>
              )}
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
                全部 ({processedTargets.length})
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

        {!processedTargets.length && (
          <p className="text-xs" style={{ color: "var(--eu-muted)" }}>
            {selectedSpot.targets.length > 0 && onlyFitted
              ? "当前筛选下暂无适配该焦段的目录目标，可关闭「仅看适配」或调整器材倍率"
              : "当晚暂无符合高度条件的目录目标"}
          </p>
        )}

        {(() => {
          const renderCard = (item: SkyTarget, showCategoryRank = false) => {
            const active = targetCode?.toUpperCase() === item.code.toUpperCase();
            const previewing =
              !active && previewTargetCode?.toUpperCase() === item.code.toUpperCase();
            const cat = item.category ?? "other";
            const catColor = CATEGORY_COLORS[cat];
            const displayRank = showCategoryRank ? (item.categoryRank ?? item.rank) : item.rank;
            const rankColor =
              displayRank === 1
                ? "var(--eu-mint)"
                : displayRank === 2
                  ? "var(--eu-accent)"
                  : "var(--eu-muted)";
            const framing = framingByCode.get(item.code);
            const fTone = framing ? framingTone(framing.grade) : null;
            const sizeText = formatTargetSize(item.sizeArcmin);

            return (
              <div
                key={item.code}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (onPreviewTarget) {
                    onPreviewTarget({
                      code: item.code,
                      name: item.name,
                      category: item.category,
                      sizeArcmin: item.sizeArcmin,
                      paDeg: item.paDeg,
                      raDeg: item.raDeg,
                      decDeg: item.decDeg,
                    });
                  } else {
                    onSelectTarget(active ? null : item.code);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (onPreviewTarget) {
                      onPreviewTarget({
                        code: item.code,
                        name: item.name,
                        category: item.category,
                        sizeArcmin: item.sizeArcmin,
                        paDeg: item.paDeg,
                        raDeg: item.raDeg,
                        decDeg: item.decDeg,
                      });
                    } else {
                      onSelectTarget(active ? null : item.code);
                    }
                  }
                }}
                className="w-full text-left p-2.5 cursor-pointer transition-colors"
                style={{
                  background: active
                    ? "color-mix(in srgb, var(--eu-accent) 14%, var(--eu-surface-2))"
                    : previewing
                      ? "color-mix(in srgb, var(--eu-mint) 10%, var(--eu-surface-2))"
                      : "var(--eu-surface-2)",
                  border: active
                    ? "1px solid var(--eu-accent)"
                    : previewing
                      ? "1px solid var(--eu-mint)"
                      : "1px solid var(--eu-border-soft)",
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
                  <span className="flex items-center gap-1 shrink-0">
                    <span
                      className="text-[10px] px-1.5 py-0.5"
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
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectTarget(active ? null : item.code);
                      }}
                      className="text-[10px] px-1.5 py-0.5 cursor-pointer"
                      style={{
                        border: active
                          ? "1px solid var(--eu-accent)"
                          : "1px solid var(--eu-border-soft)",
                        color: active ? "var(--eu-accent)" : "var(--eu-muted)",
                        background: active
                          ? "color-mix(in srgb, var(--eu-accent) 16%, transparent)"
                          : "transparent",
                      }}
                      title={active ? "取消锁定目标" : "锁定此目标并重算全网机位观测窗口"}
                    >
                      {active ? "已锁定" : "锁定"}
                    </button>
                  </span>
                </div>
                <div className="text-[11px] mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5" style={{ color: "var(--eu-muted)" }}>
                  <span>
                    {item.constellation} · {item.type} · 星等 {item.magnitude}
                    {sizeText && <> · 视尺寸 {sizeText}</>}
                    {item.peakAltitudeDeg != null && item.peakAltitudeDeg > 0 && (
                      <> · {item.windowMinutes ? "窗口内" : "剩余暗夜"}最高 {item.peakAltitudeDeg}°</>
                    )}
                    {showCategoryRank && item.rank != null && <> · 总排 #{item.rank}</>}
                  </span>
                  {framing && fTone && (
                    <span
                      className="text-[10px] px-1 py-0.25 shrink-0"
                      style={{
                        color: fTone.color,
                        background: fTone.bg,
                        border: `1px solid color-mix(in srgb, ${fTone.color} 60%, transparent)`,
                      }}
                    >
                      {framing.label}
                    </span>
                  )}
                </div>
                <div className="text-[11px] mt-1" style={{ color: "var(--eu-ink)" }}>
                  {item.note}
                </div>
              </div>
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
        数据源: Open-Meteo ({selectedSpot.ecmwf.label} / ECMWF AIFS AI / DWD ICON / NOAA GFS / Elevation / AQ) · David Lorenz Light Pollution Atlas 2025 · VIIRS 2025 (Source: EOG, Colorado School of Mines) · NASA GIBS IR · OpenNGC (KStars) · Astronomy Engine
      </div>
    </div>
  );
});
