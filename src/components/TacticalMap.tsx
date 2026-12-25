"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CandidateSpot, ScanResponse } from "@/lib/types";
import { buildTargetSector, buildTerrainRing, buildSightlineTimeline, sightColors } from "@/lib/mapOverlay";
import { atlasNorth, atlasRoot, atlasSouth, lightYear } from "@/lib/nightSky";
import { destinationPoint } from "@/lib/utils";

import { layoutMapLabels } from "./mapLabelLayout";
import { MapTimeline } from "./MapTimeline";
import { aodLayer, aodStyle, aodWmsBase, snapAodTime, type AodTimeWindow } from "@/lib/aod";
import { createIrCloudLayer, type IrCloudLayer } from "@/lib/irCloudLayer";
import { AodLegend } from "./AodLegend";
import { pct } from "./NightPlan";
function escapeText(s: string) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function spotColor(spot: CandidateSpot, bestId: string | null) {
  if (spot.id === "PROBE") return "#4c96ff";
  if (spot.id === bestId) return "#5ee39b";
  if (spot.tier==="recommended") return "#f08724";
  return (spot.scores.total??0) >= 55 ? "#d5b465" : "#ff6259";
}

function selectedIcon(L: typeof import("leaflet"), color: string) {
  return L.divIcon({
    className: "eva-map-marker map-selected",
    html: `<span style="background:${color}"></span>`,
    iconSize: [30, 30],
  });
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
    baseSat?: import("leaflet").TileLayer;
    atlas?: import("leaflet").TileLayer;
    aod?: import("leaflet").TileLayer.WMS;
    irSat?: IrCloudLayer;
    sightlinesGroup?: import("leaflet").LayerGroup;
    bearingsGroup?: import("leaflet").LayerGroup;
    markersGroup?: import("leaflet").LayerGroup;
    gridGroup?: import("leaflet").LayerGroup;
  }>({});

  const activeSpot =
    (selectedSpotId === "PROBE" && probedSpot) ||
    data.spots.find((s) => s.id === selectedSpotId) ||
    data.spots.find((s) => s.id === data.bestSpotId) ||
    data.spots[0];
  const timeline = useMemo(() => activeSpot && buildSightlineTimeline(activeSpot), [activeSpot]);
  const [cursor, setCursor] = useState<{ spot: CandidateSpot; index: number } | null>(null);
  const index = cursor && cursor.spot === activeSpot ? cursor.index : (timeline?.preferred ?? 0);
  const [aodWindow, setAodWindow] = useState<AodTimeWindow | null>(null);
  const [aodFailed, setAodFailed] = useState(false);
  const activeFrame = timeline?.frames[index] ?? null;
  const resolvedAod = useMemo(
    () => (aodWindow ? snapAodTime(aodWindow, activeFrame?.time) : null),
    [aodWindow, activeFrame?.time],
  );
  const aodTime = resolvedAod?.time ?? null;
  const aodTimeRef = useRef(aodTime);
  aodTimeRef.current = aodTime;
  const [focused, setFocused] = useState(false);
  const [ready, setReady] = useState(false);
  const [baseMode, setBaseMode] = useState<"dark" | "topo" | "satellite">("dark");
  const [atlasFailed, setAtlasFailed] = useState(false);
  const [showAtlas, setShowAtlas] = useState(true);
  const [showAod, setShowAod] = useState(false);
  const [showIrSat, setShowIrSat] = useState(true);
  const [showSightlines, setShowSightlines] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [atlasOpacity, setAtlasOpacity] = useState(0.58);
  const [aodOpacity, setAodOpacity] = useState(0.55);
  const aodOpacityRef = useRef(aodOpacity);
  aodOpacityRef.current = aodOpacity;
  const [irOpacity, setIrOpacity] = useState(0.78);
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
      const layer = createIrCloudLayer(L, data.satellite.irTileUrl, {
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
            `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoKey)}`,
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

      const baseSat = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 18, zIndex: 1, className: "eva-sat-base-layer" },
      );

      const atlas = L.tileLayer(
        `${atlasRoot}/image_tiles/tiles${lightYear}/tile_{z}_{x}_{y}.png`,
        {
          tileSize: 1024,
          zoomOffset: -2,
          minZoom: 2,
          maxNativeZoom: 8,
          maxZoom: 18,
          bounds: [[atlasSouth, -180], [atlasNorth, 180]],
          opacity: atlasOpacity,
          zIndex: 10,
          className: "eva-atlas-layer",
        },
      );
      atlas.on("loading", () => setAtlasFailed(false));
      atlas.on("tileerror", () => setAtlasFailed(true));

      baseDark.addTo(mapInstance);
      atlas.addTo(mapInstance);

      const gridGroup = L.layerGroup().addTo(mapInstance);
      const sightlinesGroup = L.layerGroup().addTo(mapInstance);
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
        baseSat,
        atlas,
        gridGroup,
        sightlinesGroup,
        bearingsGroup: L.layerGroup().addTo(mapInstance),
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

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !showSightlines) return;
    let frame = 0;
    const arrange = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        layoutMapLabels(map.getContainer());
      });
    };
    const events = "layeradd layerremove resize moveend zoomend";
    map.on(events, arrange);
    arrange();
    return () => {
      map.off(events, arrange);
      cancelAnimationFrame(frame);
    };
  }, [ready, showSightlines, focused]);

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

      const color = spotColor(spot, scan.bestSpotId);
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
            background: rgba(6,4,5,0.92);
            color: ${color};
            border: 1.5px solid ${color};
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
            ${escapeText(spot.category)} · SQM ${spot.lightPollution.sqm?.toFixed(2) ?? "—"} · ☁${pct(spot.consensusCloud?.total)}
          </div>
        </div>
      `;

      const icon = isSelected
        ? selectedIcon(L, color)
        : L.divIcon({
            html: `<div class="map-detail">${html}</div><div class="map-pin" style="color:${color}">${isBest ? "★" : spot.id.slice(-2)}</div>`,
            className: "eva-map-marker",
            iconSize: [0, 0],
          });

      const marker = L.marker([spot.lat, spot.lon], {
        icon,
        zIndexOffset: isSelected ? 1000 : isBest ? 800 : isOrigin ? 600 : 200,
      });

      marker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectRef.current(spot.id);
      });

      marker.on("add", () => marker.getElement()?.setAttribute("aria-label", spot.name));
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
            background: rgba(6,4,5,0.94);
            color: #7cc0ff;
            border: 2px solid #4c96ff;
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
            点选 · SQM ${probedSpot.lightPollution.sqm?.toFixed(2) ?? "—"} · ☁${pct(probedSpot.consensusCloud?.total)} · ${probedSpot.elevationM ?? "—"}m
          </div>
        </div>
      `;
      const probeMarker = L.marker([probedSpot.lat, probedSpot.lon], {
        icon: isSelected
          ? selectedIcon(L, "#4c96ff")
          : L.divIcon({
              html: `<div class="map-detail">${probeHtml}</div><div class="map-pin" style="color:#7cc0ff">⊕</div>`,
              className: "eva-map-marker",
              iconSize: [0, 0],
            }),
        zIndexOffset: isSelected ? 1400 : 400,
      });
      probeMarker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectRef.current("PROBE");
      });
      probeMarker.on("add", () => probeMarker.getElement()?.setAttribute("aria-label", probedSpot.name));
      probeMarker.addTo(markersGroup);
    }
  }

  // Keep the compass legible in screen space at both regional and site zoom.
  const [radius, setRadius] = useState(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !activeSpot || !ready) return;
    const measure = () => {
      setFocused(map.getZoom() >= 10);
      const p = map.latLngToLayerPoint([activeSpot.lat, activeSpot.lon]);
      const pixels = Math.min(125, Math.min(map.getSize().x, map.getSize().y) * 0.23);
      setRadius(
        map.distance([activeSpot.lat, activeSpot.lon], map.layerPointToLatLng(p.add([pixels, 0]))) / 1000,
      );
    };
    measure();
    map.on("zoomend resize", measure);
    return () => {
      map.off("zoomend resize", measure);
    };
  }, [ready, activeSpot]);

  useEffect(() => {
    const group = layersRef.current.sightlinesGroup;
    if (!ready || !group || !activeSpot || !radius) return;
    let active = true;
    import("leaflet").then(({ default: L }) => {
      if (!active) return;
      const sightlinesGroup = group;
      const overlayRadiusKm = radius;
      const ringRadiusKm = overlayRadiusKm * 0.72;
      // 1) 360° minimal azimuth obstruction ring (from 72-bearing horizonDeg)
      const ring = buildTerrainRing(activeSpot, ringRadiusKm);
      if (ring) {
        L.circle([activeSpot.lat, activeSpot.lon], {
          radius: ringRadiusKm * 1000,
          color: "#ffffff",
          weight: 1.5,
          opacity: 0.18,
          dashArray: "3 4",
          fill: false,
          interactive: false,
        }).addTo(sightlinesGroup);

        for (const arc of ring.arcs) {
          const isHigh = arc.severity === "high";
          L.polyline(arc.points, {
            color: isHigh ? "#ff3b30" : "#f08724",
            weight: isHigh ? 5.5 : 3.5,
            opacity: isHigh ? 0.95 : 0.85,
            lineCap: "butt",
            interactive: false,
          }).addTo(sightlinesGroup);
        }

        if (ring.maxAngleDeg >= 2) {
          const ridgeHtml = `<i class="map-leader" style="color:#ff736b"></i><div class="map-ridge">⛰ 山脊 ${ring.maxAngleDeg}° (${escapeText(ring.maxDirectionLabel)})</div>`;
          L.marker(ring.labelPoint, {
            keyboard: false,
            icon: L.divIcon({ html: ridgeHtml, className: "eva-map-marker", iconSize: [0, 0] }),
            interactive: false,
            zIndexOffset: 420,
          }).addTo(sightlinesGroup);
        }
      }
    });
    return () => {
      active = false;
      group.clearLayers();
    };
  }, [activeSpot, ready, radius]);

  useEffect(() => {
    const group = layersRef.current.bearingsGroup;
    const frame = timeline?.frames[index];
    if (!group || !frame || !radius || !ready || !showSightlines) return;
    let active = true;
    import("leaflet").then(({ default: L }) => {
      if (!active) return;
      const { lat, lon } = activeSpot;
      const origin: [number, number] = [lat, lon];
      const ray = (az: number, color: string, text: string, dashed: boolean, scale: number) => {
        const tip = destinationPoint(lat, lon, az, radius * scale);
        L.polyline([origin, [tip.lat, tip.lon]], {
          color,
          weight: dashed ? 2 : 3,
          dashArray: dashed ? "5 4" : undefined,
          interactive: false,
        }).addTo(group);
        const html = `<i class="map-leader" style="color:${color}"></i><div class="map-bearing" style="color:${color}">${escapeText(text)}</div>`;
        L.marker([tip.lat, tip.lon], {
          icon: L.divIcon({ html, className: "eva-map-marker", iconSize: [0, 0] }),
          interactive: false,
          keyboard: false,
          zIndexOffset: 1100,
        }).addTo(group);
      };
      const color = sightColors[frame.state];
      const usable = frame.state === "best" || frame.state === "usable";
      if (usable) {
        const run = timeline.runs.find((r) => r.first <= index && r.last >= index)!;
        const sector = buildTargetSector(
          activeSpot,
          radius * 1.18,
          timeline.frames.slice(run.first, run.last + 1),
        );
        if (sector && run.first !== run.last)
          L.polygon(sector.polygon, {
            className: "map-usable-sector",
            color,
            weight: 1,
            opacity: 0.85,
            fillColor: color,
            fillOpacity: 0.2,
            interactive: false,
          }).addTo(group);
      }
      if (frame.moonUp && !["MOON", "月面"].includes(frame.target)) {
        // Keep the Moon label away from the site badge and stagger near-conjunction labels.
        const separation = Math.abs(((frame.moonAz - frame.azimuth + 540) % 360) - 180);
        const scale = frame.altitude > 0 && separation < 30 ? 0.78 : 1.34;
        ray(frame.moonAz, "#facc15", "☾ " + (Math.round(frame.moonAz) % 360) + "°", true, scale);
      }
      if (frame.altitude > 0) {
        ray(frame.azimuth, color, frame.target + " " + (Math.round(frame.azimuth) % 360) + "°", !usable, 1.18);
      }
    });
    return () => {
      active = false;
      group.clearLayers();
    };
  }, [activeSpot, timeline, index, ready, showSightlines, radius]);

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

  const overview = useMemo(() => data.spots.map((s) => [s.lat, s.lon] as [number, number]), [data.spots]);
  function fitOverview(map: import("leaflet").Map, bounds: [number, number][]) {
    if (!bounds.length) return;
    map.fitBounds(bounds, {
      paddingTopLeft: [42, 36],
      paddingBottomRight: [42, 54],
      maxZoom: 9,
      animate: false,
    });
  }
  useEffect(() => {
    if (ready && mapRef.current) fitOverview(mapRef.current, overview);
  }, [ready, overview]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !activeSpot) return;
    const coord: [number, number] = [activeSpot.lat, activeSpot.lon];
    if (!map.getBounds().pad(-0.15).contains(coord)) map.panTo(coord, { animate: false });
  }, [ready, activeSpot]);

  // Base layer toggle
  useEffect(() => {
    const map = mapRef.current;
    const { baseDark, baseTopo, baseSat } = layersRef.current;
    if (!map || !baseDark || !baseTopo || !baseSat) return;
    const bases = {
      dark: baseDark,
      topo: baseTopo,
      satellite: baseSat,
    } as const;
    (Object.keys(bases) as Array<keyof typeof bases>).forEach((key) => {
      const layer = bases[key];
      if (key === baseMode) {
        if (!map.hasLayer(layer)) layer.addTo(map);
        layer.bringToBack();
      } else if (map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
    });
  }, [ready, baseMode]);

  // Bind the CAMS WMS layer once capabilities confirm the forecast time window.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !showAod || !aodWindow) return;
    let active = true;
    import("leaflet").then(({ default: L }) => {
      if (!active) return;
      setAodFailed(false);
      const time = aodTimeRef.current ?? aodWindow.defaultTime;
      const layer = L.tileLayer.wms(aodWmsBase, {
        layers: aodLayer,
        styles: aodStyle,
        format: "image/png",
        transparent: true,
        version: "1.3.0",
        tileSize: 512,
        maxNativeZoom: 7,
        maxZoom: 18,
        zIndex: 15,
        className: "eva-aod-layer",
        opacity: aodOpacityRef.current,
        ...({ time } as Record<string, unknown>),
      });
      layer.on("loading", () => setAodFailed(false));
      layer.on("tileerror", () => setAodFailed(true));
      layersRef.current.aod = layer.addTo(map);
    });
    return () => {
      active = false;
      // Leaflet unregisters its map zoom handlers in the layer's remove event.
      layersRef.current.aod?.remove().off();
      layersRef.current.aod = undefined;
    };
  }, [ready, showAod, aodWindow]);

  useEffect(() => {
    const layer = layersRef.current.aod;
    if (!layer || !aodTime) return;
    setAodFailed(false);
    layer.setParams({ time: aodTime } as unknown as import("leaflet").WMSParams);
  }, [aodTime]);

  // Overlay toggles
  useEffect(() => {
    const map = mapRef.current;
    const { atlas, aod, irSat, sightlinesGroup, gridGroup } = layersRef.current;
    if (!map) return;

    if (atlas) {
      atlas.setOpacity(atlasOpacity);
      if (showAtlas && !map.hasLayer(atlas)) atlas.addTo(map);
      if (!showAtlas && map.hasLayer(atlas)) map.removeLayer(atlas);
    }
    if (aod) {
      aod.setOpacity(aodOpacity);
    }
    if (irSat) {
      irSat.setOpacity(irOpacity);
      if (showIrSat && !map.hasLayer(irSat)) irSat.addTo(map);
      if (!showIrSat && map.hasLayer(irSat)) map.removeLayer(irSat);
    }
    if (sightlinesGroup) {
      if (showSightlines && !map.hasLayer(sightlinesGroup)) sightlinesGroup.addTo(map);
      if (!showSightlines && map.hasLayer(sightlinesGroup)) map.removeLayer(sightlinesGroup);
    }
    if (gridGroup) {
      if (showGrid && !map.hasLayer(gridGroup)) gridGroup.addTo(map);
      if (!showGrid && map.hasLayer(gridGroup)) map.removeLayer(gridGroup);
    }
  }, [
    ready,
    irReady,
    showAtlas,
    showAod,
    showIrSat,
    showSightlines,
    showGrid,
    atlasOpacity,
    aodOpacity,
    irOpacity,
  ]);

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
          <button
            type="button"
            onClick={() => setBaseMode("satellite")}
            className="px-2 py-0.5 uppercase tracking-wider cursor-pointer transition-colors"
            style={{
              background: baseMode === "satellite" ? "var(--eu-accent)" : "transparent",
              color: baseMode === "satellite" ? "var(--eu-accent-ink)" : "var(--eu-ink)",
              border: "1px solid var(--eu-border)",
            }}
          >
            卫星影像
          </button>
          <span style={{ color: "var(--eu-border)" }}>|</span>
          <button
            type="button"
            onClick={() => setShowAtlas((v) => !v)}
            className="px-2 py-0.5 cursor-pointer"
            style={{
              background: showAtlas ? "rgba(240,135,36,0.22)" : "transparent",
              color: showAtlas ? "var(--eu-accent)" : "var(--eu-muted)",
              border: `1px solid ${showAtlas ? "var(--eu-accent)" : "var(--eu-border-soft)"}`,
            }}
          >
            {showAtlas ? "●" : "○"} 天顶光害 {lightYear}
          </button>
          <button
            type="button"
            onClick={() => setShowAod((v) => !v)}
            className="px-2 py-0.5 cursor-pointer"
            style={{
              background: showAod ? "rgba(213,180,101,0.22)" : "transparent",
              color: showAod ? "#e8c97a" : "var(--eu-muted)",
              border: `1px solid ${showAod ? "#e8c97a" : "var(--eu-border-soft)"}`,
            }}
          >
            {showAod ? "●" : "○"} 气溶胶 AOD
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
            onClick={() => setShowSightlines((v) => !v)}
            className="px-2 py-0.5 cursor-pointer"
            style={{
              background: showSightlines ? "rgba(56,189,248,0.2)" : "transparent",
              color: showSightlines ? "#7dd3fc" : "var(--eu-muted)",
              border: `1px solid ${showSightlines ? "#38bdf8" : "var(--eu-border-soft)"}`,
            }}
          >
            {showSightlines ? "●" : "○"} 视野/方位
          </button>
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

        <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: "var(--eu-muted)" }}>
          {showAtlas && (
            <label className="flex items-center gap-1.5">
              <span>光害</span>
              <input
                type="range"
                min={0.15}
                max={0.95}
                step={0.05}
                value={atlasOpacity}
                onChange={(e) => setAtlasOpacity(parseFloat(e.target.value))}
                className="w-16 accent-[var(--eu-accent)]"
              />
            </label>
          )}
          {showAod && (
            <label className="flex items-center gap-1.5">
              <span>气溶胶</span>
              <input
                type="range"
                min={0.15}
                max={0.9}
                step={0.05}
                value={aodOpacity}
                onChange={(e) => setAodOpacity(parseFloat(e.target.value))}
                className="w-16 accent-[#e8c97a]"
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

      {showAtlas && (
        <div className="atlas-legend" aria-label="天顶光害图例">
          <span>暗</span><i aria-hidden="true" /><span>亮</span>
          <a href={`${atlasRoot}/lp/colors.html`} target="_blank" rel="noreferrer">
            David Lorenz {lightYear} · 天顶亮度
          </a>
          <span>南纬 65° 至北纬 75° · 颜色不代表 Bortle 等级</span>
          {atlasFailed && <span style={{ color: "var(--eu-accent)" }}>部分光害图块未加载</span>}
        </div>
      )}
      {showIrSat && (
        <div className="ir-legend" aria-label="红外卫星云图图例">
          <span>晴空透明</span><i aria-hidden="true" /><span>厚云/高云顶</span>
          <span>
            {data.satellite.irSourceName} · Infra+ 增强 · {activeIrFrame?.label ?? "最新 LIVE"}
          </span>
        </div>
      )}
      {showAod && activeSpot && (
        <AodLegend
          zone={activeSpot.zone}
          time={aodTime}
          clamped={resolvedAod?.clamped ?? false}
          spotAod={activeFrame?.slot.aod ?? null}
          failed={aodFailed}
          onWindow={setAodWindow}
        />
      )}
      {activeSpot && (
        <div className="map-site-summary" aria-label="当前机位">
          <strong>
            <span className="map-site-dot" style={{ background: spotColor(activeSpot, data.bestSpotId) }} />
            {activeSpot.id === data.bestSpotId ? "★ " : activeSpot.id === data.originSpotId ? "◎ " : ""}
            {activeSpot.name}
          </strong>
          <span>{activeSpot.status === "unavailable" ? "暂无评分" : activeSpot.target+" · "+activeSpot.scores.total + " 分 · "+activeSpot.observationTag}</span>
          <span>{activeSpot.category}</span>
          <span>
            无月 SQM {activeSpot.lightPollution.sqm?.toFixed(2) ?? "—"}
          </span>
          <span>云量 {pct(activeSpot.consensusCloud?.total)}</span>
          {activeSpot.id === "PROBE" && <span>海拔 {activeSpot.elevationM ?? "—"} m</span>}
        </div>
      )}
      {/* Map Canvas */}
      <div className="relative flex-1 min-h-[430px] w-full">
        <div
          ref={containerRef}
          data-overview={!focused}
          data-sightlines={showSightlines}
          className="w-full h-full min-h-[430px]"
          style={{
            background: "#060405",
          }}
        />
        {/* Corner HUD Hint */}
        <div
          className="map-hint pointer-events-none absolute bottom-2 left-2 max-w-[75%] z-[500] px-2 py-1 text-[10px] uppercase tracking-wider"
          style={{
            background: "rgba(6,4,5,0.88)",
            border: "1px solid var(--eu-border)",
            color: "var(--eu-muted)",
            fontFamily: "var(--eva-mono), monospace",
          }}
        >
          点击空白探测 · 点击标记选点 · ★ 最佳推荐 · 方位环{" "}
          <span style={{ color: "#f08724" }}>橙5°+</span>/
          <span style={{ color: "#ff3b30" }}>红10°+</span>山脊
        </div>
      </div>
      {showSightlines && activeSpot && timeline && (
        <MapTimeline
          spot={activeSpot}
          timeline={timeline}
          index={index}
          select={(i) => setCursor({ spot: activeSpot, index: i })}
          focused={focused}
          focus={() => {
            const map = mapRef.current;
            if (!map) return;
            if (focused) fitOverview(map, [...overview, [activeSpot.lat, activeSpot.lon]]);
            else map.setView([activeSpot.lat, activeSpot.lon], 11, { animate: false });
          }}
        />
      )}
    </div>
  );
}
