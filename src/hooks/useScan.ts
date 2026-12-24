import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CandidateSpot, PlanningOptions, SavedSpot, ScanResponse, SpotForecast, TargetMode } from "@/lib/types";
import { parseSpots } from "@/lib/request";
import { defaultCoordinateSource, parseCoordinateInput, toWgs84, type CoordinateSource } from "@/lib/coordinates";
import { fetchJsonWithRetry, formatFetchError } from "@/lib/fetchJson";
import { parseDisabledModels, type ModelId } from "@/lib/forecastModels";
import { haversineKm } from "@/lib/utils";

const key = "terra_astro_saved_spots_v1";
const modelsKey = "terra_astro_disabled_models_v1";
const fallback = { name: "北京（默认）", lat: 39.9042, lon: 116.4074 };
type City = { name: string; lat: number; lon: number; isWater?: boolean };
type Geo = City & { displayName: string; id: string | number };
const same = (a: City, b: City) => haversineKm(a.lat, a.lon, b.lat, b.lon) < 0.05;
function favoritePayloads(items: SavedSpot[]) {
  return items.map(({ lat, lon, name, sqm, category, accessNote, isWater }) => ({
    lat,
    lon,
    name,
    sqm,
    category,
    accessNote,
    isWater: Boolean(isWater || category === "海域点选"),
  }));
}

async function probeAt(
  lat: number,
  lon: number,
  scanBody: string,
  scanTimestamp: string,
  signal: AbortSignal,
): Promise<SpotForecast> {
  const base = JSON.parse(scanBody);
  const data = await fetchJsonWithRetry<{ spot: SpotForecast }>(
    "/api/probe",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...base, originLat: base.lat, originLon: base.lon, lat, lon, scanTimestamp }),
      signal,
      cache: "no-store",
    },
    {
      retries: 2,
      timeoutMs: 20_000,
      httpErrorPrefix: "锁定机位刷新失败，请重试或解除锁定",
    },
  );
  return data.spot;
}

export function useScan() {
  const [origin, setOrigin] = useState<City>(fallback);
  const [radiusKm, setRadiusKm] = useState(120);
  const [mode, setMode] = useState<ScanResponse["mode"]>("balanced");
  const [disabledModels, setDisabledModels] = useState<ModelId[]>([]);
  const [targetMode, setTargetMode] = useState<TargetMode>("deepsky");
  const [targetCode, setTargetCode] = useState<string | null>(null);
  const [planning, setPlanning] = useState<PlanningOptions>({
    durationMode: "flexible",
    setupMinutes: 0,
  });
  const [dayOffset, setDayOffset] = useState(0);
  const [savedSpots, setSavedSpots] = useState<SavedSpot[]>([]);
  const [searchQuery, setQuery] = useState("");
  const [sourceOverride, setSourceOverride] = useState<CoordinateSource | null>(null);
  const input = parseCoordinateInput(searchQuery);
  const placeQuery = input ? "" : searchQuery.trim();
  const point = input && "lat" in input ? input : null;
  const coordinateSource = sourceOverride ?? (point && defaultCoordinateSource(point));
  const coordinate = point && coordinateSource && toWgs84(point, coordinateSource);
  const setSearchQuery = useCallback((query: string) => {
    setQuery(query);
    if (!query.trim()) setSourceOverride(null);
  }, []);
  const [searchResults, setResults] = useState<Geo[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [data, setData] = useState<ScanResponse | null>(null);
  const [selectedSpotId, select] = useState("");
  const [probedSpot, setProbed] = useState<SpotForecast | null>(null);
  const [probingCoord, setProbing] = useState<{ lat: number; lon: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [version, refresh] = useState(0);
  const locationId = useRef(0);
  const pinned = useRef<City | null>(null);
  const [locked, setLocked] = useState(false);
  const pin = useCallback((point: City | null) => {
    pinned.current = point;
    setLocked(!!point);
  }, []);
  const scan = useRef<AbortController | null>(null);
  const probe = useRef<AbortController | null>(null);

  const runScan = useCallback(() => {
    ++locationId.current;
    scan.current?.abort();
    probe.current?.abort();
    setReady(true);
    setLoading(true);
    setProbing(null);
    refresh((i) => i + 1);
  }, []);
  const handleSelectCity = useCallback(
    (city: City, initial = false) => {
      pin(null);
      setOrigin(city);
      if (!initial) {
        setSearchQuery("");
        setResults([]);
      }
      runScan();
    },
    [runScan, pin, setSearchQuery],
  );
  const locate = useCallback(
    (initial = false) => {
      const id = ++locationId.current;
      const fail = async () => {
        if (id !== locationId.current) return;
        if (!initial) {
          setError("定位失败，请手动搜索城市或单击地图");
          return;
        }
        let city = fallback;
        try {
          const res = await fetch("/api/locate");
          if (res.ok) city = await res.json();
        } catch {
          /* default city */
        }
        if (id === locationId.current) handleSelectCity(city, initial);
      };
      if (!navigator.geolocation) {
        void fail();
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (id === locationId.current)
            handleSelectCity({
              name: "当前定位",
              lat: +pos.coords.latitude.toFixed(4),
              lon: +pos.coords.longitude.toFixed(4),
            }, initial);
        },
        fail,
        { timeout: 4500, maximumAge: 300000 },
      );
    },
    [handleSelectCity],
  );
  useEffect(() => {
    try {
      const stored = localStorage.getItem(modelsKey);
      setDisabledModels(parseDisabledModels(
        stored ?? (localStorage.getItem("terra_astro_include_aifs_v1") === "false" ? "aifs" : ""),
      ));
      setSavedSpots(parseSpots(localStorage.getItem(key)));
    } catch {
      /* private browsing */
    }
    locate(true);
    const invalidate = () => {
      locationId.current += 1;
      probe.current?.abort();
    };
    return invalidate;
  }, [locate]);

  useEffect(() => {
    const q = placeQuery;
    setResults([]);
    setSearching(false);
    setSearched(false);
    if (!q) return;
    const c = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch("/api/geocode?q=" + encodeURIComponent(q), { signal: c.signal });
        const json = await res.json();
        if (!c.signal.aborted) {
          setResults(json.results ?? []);
          setSearched(true);
        }
      } catch {
        /* stale search */
      } finally {
        if (!c.signal.aborted) setSearching(false);
      }
    }, 320);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [placeQuery]);
  const body = useMemo(
    () =>
      JSON.stringify({
        lat: origin.lat,
        lon: origin.lon,
        name: origin.name,
        originIsWater: Boolean(origin.isWater),
        radius: radiusKm,
        mode,
        disabledModels,
        targetMode,
        targetCode,
        ...planning,
        day: dayOffset,
        customSpots: favoritePayloads(savedSpots),
      }),
    [
      origin.lat,
      origin.lon,
      origin.name,
      origin.isWater,
      radiusKm,
      mode,
      disabledModels,
      targetMode,
      targetCode,
      planning,
      dayOffset,
      savedSpots,
    ],
  );

  useEffect(() => {
    if (!ready) return;
    const c = new AbortController();
    scan.current = c;
    probe.current?.abort();
    setProbing(null);
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const next = await fetchJsonWithRetry<ScanResponse>(
          "/api/scan",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            signal: c.signal,
            cache: "no-store",
          },
          {
            retries: 2,
            timeoutMs: 25_000,
            httpErrorPrefix: "扫描失败",
          },
        );
        if (c.signal.aborted) return;
        const focus = pinned.current;
        // Candidate IDs are reassigned on every scan. Preserve the coordinate even outside the new radius.
        const match =
          focus &&
          next.spots.find(
            (s) => s.lat === focus.lat && s.lon === focus.lon,
          );
        const extra = focus && !match ? await probeAt(focus.lat, focus.lon, body, next.timestamp, c.signal) : null;
        if (c.signal.aborted) return;
        setData(next);
        setProbed(extra);
        select(extra?.id ?? match?.id ?? next.bestSpotId ?? next.spots[0].id);
      } catch (e) {
        if (!c.signal.aborted) {
          setData(null);
          setError(formatFetchError(e, "扫描失败"));
        }
      } finally {
        if (!c.signal.aborted) setLoading(false);
      }
    })();
    return () => c.abort();
  }, [body, version, ready]);

  useEffect(() => {
    const onOnline = () => {
      if (error && !data && !loading) runScan();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [error, data, loading, runScan]);

  const setSelectedSpotId = useCallback(
    (id: string) => {
      probe.current?.abort();
      setProbing(null);
      pin(id === "PROBE" ? probedSpot : (data?.spots.find((s) => s.id === id) ?? null));
      select(id);
    },
    [data, pin, probedSpot],
  );
  const handleProbePoint = async (lat: number, lon: number) => {
    if (loading || !data) return;
    probe.current?.abort();
    const c = new AbortController();
    probe.current = c;
    setProbing({ lat, lon });
    setError(null);
    try {
      const spot = await probeAt(lat, lon, body, data.timestamp, c.signal);
      if (!c.signal.aborted) {
        pin(spot);
        setProbed(spot);
        select("PROBE");
      }
    } catch {
      if (!c.signal.aborted) setError("单点探测失败");
    } finally {
      if (!c.signal.aborted) setProbing(null);
    }
  };
  const handleCoordinate = (action: "probe" | "scan") => {
    if (!coordinate) return;
    const { lat, lon } = coordinate;
    const site = { lat, lon, name: `${lat.toFixed(5)}, ${lon.toFixed(5)}` };
    if (action === "scan") return handleSelectCity(site);
    setSearchQuery("");
    if (loading || !data) {
      // The initial location or scan may still be pending when the user presses Enter.
      if (!ready) setOrigin(site);
      pin(site);
      runScan();
    } else {
      ++locationId.current;
      void handleProbePoint(lat, lon);
    }
  };
  const isSpotSaved = (spot: City) => savedSpots.some((s) => same(s, spot));
  function save(spot: CandidateSpot, sqm?: number, remove = false) {
    const remaining = savedSpots.filter((s) => !same(s, spot));
    if (!remove && remaining.length >= 8) {
      setError("已收藏 8 个机位，请先移除一个");
      return;
    }
    const next = remove
      ? remaining
      : [
          {
            name: spot.name,
            lat: spot.lat,
            lon: spot.lon,
            sqm,
            category: spot.category,
            accessNote: spot.accessNote,
            isWater: Boolean(spot.isWater || spot.category === "海域点选"),
            id: "fav-" + Date.now(),
          },
          ...remaining,
        ];
    try {
      localStorage.setItem(key, JSON.stringify(next));
      if (!pinned.current) pin(spot);
      setSavedSpots(next);
    } catch {
      setError("浏览器未允许保存收藏");
    }
  }
  return {
    origin,
    radiusKm,
    mode,
    disabledModels,
    toggleModel: (id: ModelId) => {
      const next = disabledModels.includes(id)
        ? disabledModels.filter((m) => m !== id)
        : [...disabledModels, id];
      setDisabledModels(next);
      try {
        localStorage.setItem(modelsKey, next.join(","));
      } catch {
        // Keep the choice for this session when storage is blocked.
      }
    },
    targetMode,
    targetCode,
    dayOffset,
    planning,
    setPlanning,
    savedSpots,
    searchQuery,
    setSearchQuery,
    coordinate,
    coordinateError: input && "error" in input ? input.error : null,
    coordinateSource,
    setCoordinateSource: setSourceOverride,
    handleCoordinate,
    searchResults: placeQuery ? searchResults : [],
    searching: !!placeQuery && searching,
    searched: !!placeQuery && searched,
    data,
    selectedSpotId,
    locked,
    unlock: () => {
      pin(null);
      probe.current?.abort();
      setProbing(null);
      setProbed(null);
      if (data) select(data.bestSpotId ?? data.spots[0].id);
      else runScan();
    },
    setSelectedSpotId,
    probedSpot,
    probingCoord,
    loading,
    error,
    runScan,
    handleSelectCity,
    handleLocateMe: () => locate(),
    handleProbePoint,
    isSpotSaved,
    toggleSaveSpot: (spot: CandidateSpot) => save(spot, undefined, isSpotSaved(spot)),
    save,
    setRadiusKm,
    setMode,
    setTargetMode,
    setTargetCode,
    setDayOffset,
  };
}
