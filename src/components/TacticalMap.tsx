"use client";

import { useEffect, useRef, useState } from "react";
import type { CandidateSpot, ScanResponse } from "@/lib/types";

import { pct } from "./NightPlan";
function escapeText(s: string) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
interface TacticalMapProps {
  data: ScanResponse;
  selectedSpotId: string;
  probedSpot: CandidateSpot | null;
  probingCoord: { lat: number; lon: number } | null;
  onSelectSpot: (id: string) => void;
  onProbePoint: (lat: number, lon: number) => void;
}

export function TacticalMap({
  data,
  selectedSpotId,
  probedSpot,
  probingCoord,
  onSelectSpot,
  onProbePoint,
}: TacticalMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const layersRef = useRef<{
    baseDark?: import("leaflet").TileLayer;
    baseTopo?: import("leaflet").TileLayer;
    viirs?: import("leaflet").TileLayer;
    irSat?: import("leaflet").TileLayer;
    markersGroup?: import("leaflet").LayerGroup;
    gridGroup?: import("leaflet").LayerGroup;
  }>({});

  const [ready, setReady] = useState(false);
  const [baseMode, setBaseMode] = useState<"dark" | "topo">("dark");
  const [showViirs, setShowViirs] = useState(true);
  const [showIrSat, setShowIrSat] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [viirsOpacity, setViirsOpacity] = useState(0.58);
  const [irOpacity, setIrOpacity] = useState(0.52);
  const [irFrameIdx, setIrFrameIdx] = useState(5);
  const [playingIr, setPlayingIr] = useState(false);

  const irFrames = data.satellite.irFrames ?? [];
  const activeIrFrame = irFrames[Math.min(irFrameIdx, Math.max(0, irFrames.length - 1))] ?? null;

  // Dynamic 3-hour IR cloud loop playback
  useEffect(() => {
    if (!playingIr || irFrames.length <= 1) return;
    if (!showIrSat) setShowIrSat(true);
    const id = window.setInterval(() => {
      setIrFrameIdx((prev) => (prev + 1) % irFrames.length);
    }, 1150);
    return () => window.clearInterval(id);
  }, [playingIr, irFrames.length, showIrSat]);

  const irZoom = data.satellite.irMaxNativeZoom;
  useEffect(() => {
    if (!ready) return;
    let active = true;
    import("leaflet").then(({ default: L }) => {
      if (!active || !mapRef.current) return;
      const layer = L.tileLayer(data.satellite.irTileUrl, {
        maxNativeZoom: irZoom,
        maxZoom: 16,
        zIndex: 20,
        className: "eva-ir-sat-layer",
      });
      layersRef.current.irSat = layer;
      setIrReady((v) => v + 1);
    });
    return () => {
      active = false;
      layersRef.current.irSat?.remove();
      layersRef.current.irSat = undefined;
    };
  }, [ready, irZoom, data.satellite.irTileUrl]);
  const [irReady, setIrReady] = useState(0);
  // Swap IR layer URL cleanly without tearing down layer
  useEffect(() => {
    const irLayer = layersRef.current.irSat;
    if (irLayer && activeIrFrame) {
      irLayer.setUrl(activeIrFrame.tileUrl);
    }
  }, [activeIrFrame, irReady]);

  // Keep latest callbacks in refs to avoid re-initializing map
  const onSelectRef = useRef(onSelectSpot);
  const onProbeRef = useRef(onProbePoint);
  onSelectRef.current = onSelectSpot;
  onProbeRef.current = onProbePoint;

  // Initialize Leaflet map once
  useEffect(() => {
    let mounted = true;
    let mapInstance: import("leaflet").Map | null = null;

    async function init() {
      const L = (await import("leaflet")).default;
      if (!mounted || !containerRef.current || mapRef.current) return;

      mapInstance = L.map(containerRef.current, {
        center: [data.origin.lat, data.origin.lon],
        zoom: data.radiusKm > 160 ? 7 : 8,
        zoomControl: false,
        doubleClickZoom: false,
        attributionControl: false,
      });

      L.control.zoom({ position: "bottomright" }).addTo(mapInstance);

      const cartoKey = process.env.NEXT_PUBLIC_CARTO_API_KEY;
      const baseDark = cartoKey
        ? L.tileLayer(
            `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?apikey=${encodeURIComponent(
              cartoKey,
            )}`,
            { maxZoom: 18, subdomains: "abcd", zIndex: 1 },
          )
        : L.tileLayer(
            "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
            { maxZoom: 16, zIndex: 1 },
          );

      const baseTopo = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 17, zIndex: 1, className: "eva-topo-base-layer" },
      );

      const viirs = L.tileLayer(
        "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png",
        { maxNativeZoom: 8, maxZoom: 14, opacity: viirsOpacity, zIndex: 10, className: "eva-viirs-layer" },
      );

      baseDark.addTo(mapInstance);
      viirs.addTo(mapInstance);

      const gridGroup = L.layerGroup().addTo(mapInstance);
      const markersGroup = L.layerGroup().addTo(mapInstance);

      mapInstance.on("click", (ev: import("leaflet").LeafletMouseEvent) => {
        onProbeRef.current(
          Math.round(ev.latlng.lat * 10000) / 10000,
          Math.round(ev.latlng.wrap().lng * 10000) / 10000,
        );
      });

      const resize = new ResizeObserver(() => mapInstance?.invalidateSize({ pan: false }));
      resize.observe(containerRef.current);
      mapInstance.on("unload", () => resize.disconnect());
      mapRef.current = mapInstance;
      layersRef.current = {
        baseDark,
        baseTopo,
        viirs,
        gridGroup,
        markersGroup,
      };

      setReady(true);
    }

    init();

    return () => {
      mounted = false;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function renderDataLayers(L: typeof import("leaflet"), scan: ScanResponse, activeId: string) {
    const { gridGroup, markersGroup } = layersRef.current;
    if (!gridGroup || !markersGroup) return;

    gridGroup.clearLayers();
    markersGroup.clearLayers();

    // Draw concentric range rings
    const innerR = Math.max(15, Math.round(scan.radiusKm * 0.4)) * 1000;
    const outerR = Math.max(30, Math.round(scan.radiusKm * 0.88)) * 1000;

    L.circle([scan.origin.lat, scan.origin.lon], {
      radius: innerR,
      color: "#f08724",
      weight: 1,
      opacity: 0.45,
      dashArray: "4 6",
      fill: false,
    }).addTo(gridGroup);

    L.circle([scan.origin.lat, scan.origin.lon], {
      radius: outerR,
      color: "#f08724",
      weight: 1.2,
      opacity: 0.65,
      dashArray: "6 4",
      fill: false,
    }).addTo(gridGroup);

    // Draw line from origin to best spot
    const best = scan.spots.find((s) => s.id === scan.bestSpotId);
    if (best && best.distanceKm > 0) {
      L.polyline(
        [
          [scan.origin.lat, scan.origin.lon],
          [best.lat, best.lon],
        ],
        {
          color: "#5ee39b",
          weight: 2,
          dashArray: "5 5",
          opacity: 0.85,
        },
      ).addTo(gridGroup);
    }

    // Plot candidate markers
    scan.spots.forEach((spot: CandidateSpot) => {
      const isBest = spot.id === scan.bestSpotId;
      const isSelected = spot.id === activeId;
      const isOrigin = spot.id === scan.originSpotId;

      const color = isBest
        ? "#5ee39b"
        : spot.scores.total >= 70
          ? "#f08724"
          : spot.scores.total >= 50
            ? "#d5b465"
            : "#e31c18";

      const borderStyle = isSelected
        ? `2px solid #ffffff; box-shadow: 0 0 14px ${color};`
        : `1.5px solid ${color};`;

      const shortName = spot.name.length > 9 ? `${spot.name.slice(0, 8)}…` : spot.name;

      const html = `
        <div style="
          display:flex;
          flex-direction:column;
          align-items:center;
          transform: translate(-50%, -50%);
          cursor:pointer;
          font-family: var(--eva-mono), monospace;
        ">
          <div style="
            background: ${isSelected ? color : "rgba(6,4,5,0.92)"};
            color: ${isSelected ? "#060405" : color};
            ${borderStyle}
            padding: 2px 6px;
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.03em;
            white-space: nowrap;
            line-height: 1.25;
          ">
            ${isBest ? "★ " : isOrigin ? "◎ " : ""}${escapeText(shortName)} · ${spot.status === "unavailable" ? "—" : spot.scores.total}
          </div>
          <div style="
            background: rgba(6,4,5,0.88);
            color: #f4e8dc;
            border: 1px solid rgba(240,135,36,0.4);
            border-top: none;
            padding: 1px 4px;
            font-size: 9px;
            white-space: nowrap;
          ">
            ${escapeText(spot.category)} · B${spot.lightPollution.source === "ESTIMATED" ? "—" : spot.lightPollution.bortle} · ☁${pct(spot.consensusCloud?.total)}
          </div>
        </div>
      `;

      const icon = L.divIcon({
        html: isSelected
          ? html
          : `<div class="map-detail">${html}</div><div class="map-pin" style="color:${color}">${isBest ? "★" : spot.id.slice(-2)}</div>`,
        className: "eva-map-marker",
        iconSize: [0, 0],
      });

      const marker = L.marker([spot.lat, spot.lon], {
        icon,
        title: spot.name,
        zIndexOffset: isSelected ? 1000 : isBest ? 800 : isOrigin ? 600 : 200,
      });

      marker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectRef.current(spot.id);
      });

      marker.addTo(markersGroup);
    });

    // Plot custom probed spot or loading crosshair
    if (probingCoord) {
      const probeHtml = `
        <div style="
          display:flex;
          flex-direction:column;
          align-items:center;
          transform: translate(-50%, -50%);
          font-family: var(--eva-mono), monospace;
        ">
          <div style="
            background: #4c96ff;
            color: #060405;
            border: 2px solid #ffffff;
            box-shadow: 0 0 16px #4c96ff;
            padding: 2px 7px;
            font-size: 11px;
            font-weight: 700;
            white-space: nowrap;
          ">
            ⊕ 探测中...
          </div>
        </div>
      `;
      L.marker([probingCoord.lat, probingCoord.lon], {
        icon: L.divIcon({ html: probeHtml, className: "eva-map-marker", iconSize: [0, 0] }),
        zIndexOffset: 1500,
      }).addTo(markersGroup);
    } else if (probedSpot) {
      const isSelected = activeId === "PROBE";
      const pName = probedSpot.name.length > 10 ? `${probedSpot.name.slice(0, 9)}…` : probedSpot.name;
      const probeHtml = `
        <div style="
          display:flex;
          flex-direction:column;
          align-items:center;
          transform: translate(-50%, -50%);
          cursor:pointer;
          font-family: var(--eva-mono), monospace;
        ">
          <div style="
            background: ${isSelected ? "#4c96ff" : "rgba(6,4,5,0.94)"};
            color: ${isSelected ? "#060405" : "#7cc0ff"};
            border: 2px solid ${isSelected ? "#ffffff" : "#4c96ff"};
            box-shadow: 0 0 16px rgba(76,150,255,0.8);
            padding: 2px 7px;
            font-size: 11px;
            font-weight: 700;
            white-space: nowrap;
          ">
            ⊕ ${escapeText(pName)} · ${probedSpot.status === "unavailable" ? "—" : probedSpot.scores.total}
          </div>
          <div style="
            background: rgba(6,4,5,0.9);
            color: #f4e8dc;
            border: 1px solid #4c96ff;
            border-top: none;
            padding: 1px 5px;
            font-size: 9px;
            white-space: nowrap;
          ">
            点选 · B${probedSpot.lightPollution.source === "ESTIMATED" ? "—" : probedSpot.lightPollution.bortle} · ☁${pct(probedSpot.consensusCloud?.total)} · ${probedSpot.elevationM ?? "—"}m
          </div>
        </div>
      `;
      const probeMarker = L.marker([probedSpot.lat, probedSpot.lon], {
        icon: L.divIcon({ html: probeHtml, className: "eva-map-marker", iconSize: [0, 0] }),
        zIndexOffset: 1400,
      });
      probeMarker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectRef.current("PROBE");
      });
      probeMarker.addTo(markersGroup);
    }
  }

  // Re-render markers & recenter when scan data or selectedSpotId changes
  useEffect(() => {
    let active = true;
    async function sync() {
      const map = mapRef.current;
      if (!map) return;
      const L = (await import("leaflet")).default;
      if (!active) return;
      renderDataLayers(L, data, selectedSpotId);
    }
    sync();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, data, selectedSpotId, probedSpot, probingCoord]);

  // Fit bounds smoothly when scan origin or radius changes so all 13 markers stay clear of HUD bars
  useEffect(() => {
    const map = mapRef.current;
    if (!map || data.spots.length === 0) return;
    import("leaflet").then(({ default: L }) => {
      if (!mapRef.current) return;
      const bounds = L.latLngBounds(data.spots.map((s) => [s.lat, s.lon] as [number, number]));
      mapRef.current.fitBounds(bounds, {
        paddingTopLeft: [42, 36],
        paddingBottomRight: [42, 54],
        maxZoom: 12,
        animate: true,
      });
    });
  }, [ready, data.origin.lat, data.origin.lon, data.radiusKm, data.spots]);

  // Base layer toggle
  useEffect(() => {
    const map = mapRef.current;
    const { baseDark, baseTopo } = layersRef.current;
    if (!map || !baseDark || !baseTopo) return;
    if (baseMode === "dark") {
      if (map.hasLayer(baseTopo)) map.removeLayer(baseTopo);
      if (!map.hasLayer(baseDark)) baseDark.addTo(map);
      baseDark.bringToBack();
    } else {
      if (map.hasLayer(baseDark)) map.removeLayer(baseDark);
      if (!map.hasLayer(baseTopo)) baseTopo.addTo(map);
      baseTopo.bringToBack();
    }
  }, [ready, baseMode]);

  // Overlay toggles
  useEffect(() => {
    const map = mapRef.current;
    const { viirs, irSat, gridGroup } = layersRef.current;
    if (!map) return;

    if (viirs) {
      viirs.setOpacity(viirsOpacity);
      if (showViirs && !map.hasLayer(viirs)) viirs.addTo(map);
      if (!showViirs && map.hasLayer(viirs)) map.removeLayer(viirs);
    }
    if (irSat) {
      irSat.setOpacity(irOpacity);
      if (showIrSat && !map.hasLayer(irSat)) irSat.addTo(map);
      if (!showIrSat && map.hasLayer(irSat)) map.removeLayer(irSat);
    }
    if (gridGroup) {
      if (showGrid && !map.hasLayer(gridGroup)) gridGroup.addTo(map);
      if (!showGrid && map.hasLayer(gridGroup)) map.removeLayer(gridGroup);
    }
  }, [ready, irReady, showViirs, showIrSat, showGrid, viirsOpacity, irOpacity]);

  return (
    <div className="relative flex flex-col w-full h-full">
      {/* Layer Control Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
        style={{
          background: "var(--eu-surface-2)",
          borderBottom: "1px solid var(--eu-border-soft)",
          fontFamily: "var(--eva-mono), monospace",
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setBaseMode("dark")}
            className="px-2 py-0.5 uppercase tracking-wider cursor-pointer transition-colors"
            style={{
              background: baseMode === "dark" ? "var(--eu-accent)" : "transparent",
              color: baseMode === "dark" ? "var(--eu-accent-ink)" : "var(--eu-ink)",
              border: "1px solid var(--eu-border)",
            }}
          >
            战术暗图
          </button>
          <button
            type="button"
            onClick={() => setBaseMode("topo")}
            className="px-2 py-0.5 uppercase tracking-wider cursor-pointer transition-colors"
            style={{
              background: baseMode === "topo" ? "var(--eu-accent)" : "transparent",
              color: baseMode === "topo" ? "var(--eu-accent-ink)" : "var(--eu-ink)",
              border: "1px solid var(--eu-border)",
            }}
          >
            等高地形图
          </button>
          <span style={{ color: "var(--eu-border)" }}>|</span>
          <button
            type="button"
            onClick={() => setShowViirs((v) => !v)}
            className="px-2 py-0.5 cursor-pointer"
            style={{
              background: showViirs ? "rgba(240,135,36,0.22)" : "transparent",
              color: showViirs ? "var(--eu-accent)" : "var(--eu-muted)",
              border: `1px solid ${showViirs ? "var(--eu-accent)" : "var(--eu-border-soft)"}`,
            }}
          >
            {showViirs ? "●" : "○"} VIIRS 光污染
          </button>
          <button
            type="button"
            onClick={() => {
              setPlayingIr(false);
              setShowIrSat((v) => !v);
            }}
            className="px-2 py-0.5 cursor-pointer"
            style={{
              background: showIrSat ? "rgba(76,150,255,0.22)" : "transparent",
              color: showIrSat ? "var(--eu-blue)" : "var(--eu-muted)",
              border: `1px solid ${showIrSat ? "var(--eu-blue)" : "var(--eu-border-soft)"}`,
            }}
          >
            {showIrSat ? "●" : "○"} 实时红外卫星云图
          </button>
          {irFrames.length > 1 && (
            <button
              type="button"
              onClick={() => setPlayingIr((p) => !p)}
              className="px-2 py-0.5 cursor-pointer"
              style={{
                background: playingIr ? "var(--eu-blue)" : "transparent",
                color: playingIr ? "#060405" : "var(--eu-blue)",
                border: "1px solid var(--eu-blue)",
                fontWeight: playingIr ? 700 : 500,
              }}
            >
              {playingIr ? "⏸ 暂停演变" : "▶ 3h云图动态"} ({activeIrFrame?.label ?? "LIVE"})
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className="px-2 py-0.5 cursor-pointer"
            style={{
              background: showGrid ? "rgba(94,227,155,0.18)" : "transparent",
              color: showGrid ? "var(--eu-mint)" : "var(--eu-muted)",
              border: `1px solid ${showGrid ? "var(--eu-mint)" : "var(--eu-border-soft)"}`,
            }}
          >
            {showGrid ? "●" : "○"} 雷达网格
          </button>
        </div>

        <div className="flex items-center gap-3 text-[11px]" style={{ color: "var(--eu-muted)" }}>
          {showViirs && (
            <label className="flex items-center gap-1.5">
              <span>光害</span>
              <input
                type="range"
                min={0.15}
                max={0.95}
                step={0.05}
                value={viirsOpacity}
                onChange={(e) => setViirsOpacity(parseFloat(e.target.value))}
                className="w-16 accent-[var(--eu-accent)]"
              />
            </label>
          )}
          {showIrSat && (
            <label className="flex items-center gap-1.5">
              <span>云图</span>
              <input
                type="range"
                min={0.15}
                max={0.9}
                step={0.05}
                value={irOpacity}
                onChange={(e) => setIrOpacity(parseFloat(e.target.value))}
                className="w-16 accent-[var(--eu-blue)]"
              />
            </label>
          )}
        </div>
      </div>

      {/* Map Canvas */}
      <div className="relative flex-1 min-h-[430px] w-full">
        <div
          ref={containerRef}
          className="w-full h-full min-h-[430px]"
          style={{
            background: "#060405",
          }}
        />
        {/* Corner HUD Hint */}
        <div
          className="pointer-events-none absolute bottom-2 left-2 z-[500] px-2 py-1 text-[10px] uppercase tracking-wider"
          style={{
            background: "rgba(6,4,5,0.88)",
            border: "1px solid var(--eu-border)",
            color: "var(--eu-muted)",
            fontFamily: "var(--eva-mono), monospace",
          }}
        >
          单击地图任意位置: 即时探测该点观星条件 · 点击标记: 切换观测点 · ★ 最佳推荐
        </div>
      </div>
    </div>
  );
}
