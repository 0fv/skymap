import { useCallback, useEffect, useRef, useState } from "react";
import type { CandidateSpot, SavedSpot, ScanResponse, TargetMode } from "@/lib/types";
import { parseSpots } from "@/lib/request";
import { haversineKm } from "@/lib/utils";

const key = "terra_astro_saved_spots_v1";
const fallback = { name: "北京（默认）", lat: 39.9042, lon: 116.4074 };
type City = typeof fallback;
type Geo = City & { displayName: string; id: number };
const same = (a: City, b: City) => haversineKm(a.lat, a.lon, b.lat, b.lon) < 0.05;
function favorites(items: SavedSpot[]) {
  return JSON.stringify(items.map(({ lat, lon, name, sqm }) => ({ lat, lon, name, sqm })));
}

export function useScan() {
  const [origin, setOrigin] = useState(fallback);
  const [radiusKm, setRadiusKm] = useState(120);
  const [mode, setMode] = useState<ScanResponse["mode"]>("balanced");
  const [targetMode, setTargetMode] = useState<TargetMode>("deepsky");
  const [dayOffset, setDayOffset] = useState(0);
  const [savedSpots, setSavedSpots] = useState<SavedSpot[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setResults] = useState<Geo[]>([]);
  const [searching, setSearching] = useState(false);
  const [data, setData] = useState<ScanResponse | null>(null);
  const [selectedSpotId, select] = useState("");
  const [probedSpot, setProbed] = useState<CandidateSpot | null>(null);
  const [probingCoord, setProbing] = useState<{ lat: number; lon: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [version, refresh] = useState(0);
  const locationId = useRef(0);
  const savedFocus = useRef<City | null>(null);
  const scan = useRef<AbortController | null>(null);
  const probe = useRef<AbortController | null>(null);

  const runScan = useCallback(() => {
    savedFocus.current = null;
    ++locationId.current;
    scan.current?.abort();
    probe.current?.abort();
    setReady(true);
    setLoading(true);
    setProbing(null);
    refresh((i) => i + 1);
  }, []);
  const handleSelectCity = useCallback(
    (city: City) => {
      setOrigin(city);
      setSearchQuery("");
      setResults([]);
      runScan();
    },
    [runScan],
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
        if (id === locationId.current) handleSelectCity(city);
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
            });
        },
        fail,
        { timeout: 4500, maximumAge: 300000 },
      );
    },
    [handleSelectCity],
  );
  useEffect(() => {
    try {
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
    const q = searchQuery.trim();
    setResults([]);
    setSearching(false);
    if (!q) return;
    const c = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch("/api/geocode?q=" + encodeURIComponent(q), { signal: c.signal });
        const json = await res.json();
        if (!c.signal.aborted) setResults(json.results ?? []);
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
  }, [searchQuery]);
  const customSpots = favorites(savedSpots);
  useEffect(() => {
    if (!ready) return;
    const c = new AbortController();
    scan.current = c;
    probe.current?.abort();
    setProbing(null);
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      lat: String(origin.lat),
      lon: String(origin.lon),
      name: origin.name,
      radius: String(radiusKm),
      mode,
      targetMode,
      day: String(dayOffset),
      customSpots,
    });
    (async () => {
      try {
        const res = await fetch("/api/scan?" + params, { signal: c.signal, cache: "no-store" });
        if (!res.ok) throw new Error("扫描失败 HTTP " + res.status);
        const next: ScanResponse = await res.json();
        if (c.signal.aborted) return;
        setData(next);
        setProbed(null);
        const focus = savedFocus.current;
        savedFocus.current = null;
        select(
          (focus ? next.spots.find((s) => same(s, focus))?.id : null) ?? next.bestSpotId ?? next.spots[0].id,
        );
      } catch (e) {
        if (!c.signal.aborted) {
          setData(null);
          setError(e instanceof Error ? e.message : "扫描失败");
        }
      } finally {
        if (!c.signal.aborted) setLoading(false);
      }
    })();
    return () => c.abort();
  }, [origin, radiusKm, mode, targetMode, dayOffset, customSpots, version, ready]);

  const setSelectedSpotId = (id: string) => {
    probe.current?.abort();
    setProbing(null);
    select(id);
  };
  const handleProbePoint = async (lat: number, lon: number) => {
    if (loading) return;
    probe.current?.abort();
    const c = new AbortController();
    probe.current = c;
    setProbing({ lat, lon });
    setError(null);
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      originLat: String(origin.lat),
      originLon: String(origin.lon),
      radius: String(radiusKm),
      mode,
      targetMode,
      day: String(dayOffset),
      customSpots,
    });
    try {
      const res = await fetch("/api/probe?" + params, { signal: c.signal });
      if (!res.ok) throw new Error();
      const { spot } = await res.json();
      if (!c.signal.aborted) {
        setProbed(spot);
        select("PROBE");
      }
    } catch {
      if (!c.signal.aborted) setError("单点探测失败");
    } finally {
      if (!c.signal.aborted) setProbing(null);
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
            id: "fav-" + Date.now(),
          },
          ...remaining,
        ];
    try {
      localStorage.setItem(key, JSON.stringify(next));
      savedFocus.current = spot;
      setSavedSpots(next);
    } catch {
      setError("浏览器未允许保存收藏");
    }
  }
  return {
    origin,
    radiusKm,
    mode,
    targetMode,
    dayOffset,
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
    handleLocateMe: () => locate(),
    handleProbePoint,
    isSpotSaved,
    toggleSaveSpot: (spot: CandidateSpot) => save(spot, undefined, isSpotSaved(spot)),
    save,
    setRadiusKm,
    setMode,
    setTargetMode,
    setDayOffset,
  };
}
