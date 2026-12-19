import { memoizeAsync } from "./cache";
import { haversineKm } from "./utils";

export interface GeocodeResult {
  id: string;
  name: string;
  lat: number;
  lon: number;
  elevation: number;
  country: string;
  admin1: string;
  displayName: string;
}

export interface RawGeoCandidate extends GeocodeResult {
  source: "coord" | "open-meteo" | "nominatim" | "photon";
  countryCode: string;
  population?: number;
  featureCode?: string;
  importance?: number;
  category?: string;
  type?: string;
  isBoundary?: boolean;
}

const NOMINATIM_HEADERS = {
  "User-Agent": "terra-astro-magi/1.0 (astronomy-site-finder)",
  "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
};

const HAN_RE = /[\u4e00-\u9fff]/;
const ADMIN_SUFFIX_RE = /(特别行政区|自治州|自治县|自治区|地区|盟|市|县|区|镇|乡|省)$/;

export function normalizePlaceName(name: string): string {
  const cleaned = name.trim().toLowerCase().replace(/\s+/g, " ");
  if (HAN_RE.test(cleaned) && cleaned.length > 2) {
    return cleaned.replace(ADMIN_SUFFIX_RE, "");
  }
  return cleaned;
}

function cleanLabel(value?: string | null): string {
  if (!value) return "";
  // OSM sometimes returns semicolon-separated multilingual labels like "艾伯塔省;亞伯達省"
  return value.split(";")[0].trim();
}

function buildDisplayName(parts: Array<string | undefined | null>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts) {
    const part = cleanLabel(raw);
    if (!part) continue;
    const norm = normalizePlaceName(part);
    if (seen.has(part.toLowerCase()) || (norm && seen.has(norm))) continue;
    seen.add(part.toLowerCase());
    if (norm) seen.add(norm);
    out.push(part);
  }
  return out.join(" · ");
}

export function parseCoordinateQuery(q: string): GeocodeResult | null {
  const match = q.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,，\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  const latStr = lat.toFixed(4);
  const lonStr = lon.toFixed(4);
  return {
    id: `coord:${latStr},${lonStr}`,
    name: `${latStr}, ${lonStr}`,
    lat,
    lon,
    elevation: 0,
    country: "",
    admin1: "",
    displayName: `坐标定位 · ${latStr}°, ${lonStr}°`,
  };
}

interface OpenMeteoItem {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  elevation?: number;
  country?: string;
  country_code?: string;
  admin1?: string;
  admin2?: string;
  population?: number;
  feature_code?: string;
}

export function parseOpenMeteoResults(items: OpenMeteoItem[]): RawGeoCandidate[] {
  return items
    .filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude) && item.name)
    .map((item) => {
      const name = cleanLabel(item.name);
      const admin1 = cleanLabel(item.admin1);
      const admin2 = cleanLabel(item.admin2);
      const country = cleanLabel(item.country);
      return {
        id: `om:${item.id}`,
        name,
        lat: item.latitude,
        lon: item.longitude,
        elevation: item.elevation ?? 0,
        country,
        admin1,
        displayName: buildDisplayName([name, admin2, admin1, country]),
        source: "open-meteo",
        countryCode: (item.country_code ?? "").toLowerCase(),
        population: item.population,
        featureCode: item.feature_code,
        isBoundary: false,
      };
    });
}

interface NominatimItem {
  place_id: number;
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  category?: string;
  type?: string;
  importance?: number;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    region?: string;
    state?: string;
    province?: string;
    country?: string;
    country_code?: string;
  };
}

const NOISY_CATEGORIES = new Set(["highway", "railway", "building", "amenity", "shop", "office"]);

export function parseNominatimResults(items: NominatimItem[]): RawGeoCandidate[] {
  const out: RawGeoCandidate[] = [];
  for (const item of items) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const addr = item.address ?? {};
    const fallbackName = item.display_name?.split(",")[0] ?? "";
    const name = cleanLabel(item.name || fallbackName);
    if (!name) continue;
    const admin1 = cleanLabel(addr.state || addr.province);
    const subAdmin = cleanLabel(addr.city || addr.region || addr.county || addr.town);
    const country = cleanLabel(addr.country);
    out.push({
      id: `osm:${item.place_id}`,
      name,
      lat,
      lon,
      elevation: 0,
      country,
      admin1,
      displayName: buildDisplayName([name, subAdmin, admin1, country]),
      source: "nominatim",
      countryCode: (addr.country_code ?? "").toLowerCase(),
      importance: item.importance,
      category: item.category,
      type: item.type,
      isBoundary: item.category === "boundary" && item.type === "administrative",
    });
  }
  return out;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
    countrycode?: string;
  };
}

export function parsePhotonResults(features: PhotonFeature[]): RawGeoCandidate[] {
  const out: RawGeoCandidate[] = [];
  for (const feature of features) {
    const coords = feature.geometry?.coordinates;
    const props = feature.properties;
    if (!coords || coords.length < 2 || !props?.name) continue;
    const [lon, lat] = coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const name = cleanLabel(props.name);
    const subAdmin = cleanLabel(props.city || props.county);
    const admin1 = cleanLabel(props.state);
    const country = cleanLabel(props.country);
    out.push({
      id: `photon:${props.osm_type ?? "x"}${props.osm_id ?? `${lat.toFixed(3)},${lon.toFixed(3)}`}`,
      name,
      lat,
      lon,
      elevation: 0,
      country,
      admin1,
      displayName: buildDisplayName([name, subAdmin, admin1, country]),
      source: "photon",
      countryCode: (props.countrycode ?? "").toLowerCase(),
      category: props.osm_key,
      type: props.osm_value,
      isBoundary: props.osm_type === "R",
    });
  }
  return out;
}

function scoreCandidate(item: RawGeoCandidate, query: string): number {
  const qRaw = query.trim().toLowerCase();
  const qNorm = normalizePlaceName(query);
  const nameRaw = item.name.toLowerCase();
  const nameNorm = normalizePlaceName(item.name);

  let score = 0;

  // Name match quality
  if (nameRaw === qRaw) {
    score += 42;
  } else if (nameNorm === qNorm) {
    score += 38;
  } else if (nameRaw.startsWith(qRaw) || nameNorm.startsWith(qNorm)) {
    score += 24;
  } else if (nameRaw.includes(qRaw) || nameNorm.includes(qNorm)) {
    score += 12;
  }

  // Prefer China results when user searches in Chinese characters
  if (HAN_RE.test(query) && (item.countryCode === "cn" || item.country === "中国")) {
    score += 18;
  }

  // Feature / place prominence
  if (item.source === "open-meteo") {
    if (item.featureCode === "PPLC") score += 18;
    else if (item.featureCode === "PPLA") score += 15;
    else if (item.featureCode === "PPLA2") score += 12;
    else if (item.featureCode === "PPLA3" || item.featureCode === "PPLA4") score += 8;
    if (item.population && item.population > 0) {
      score += Math.min(18, Math.log10(item.population) * 2.5);
    }
    score += 6; // Point coordinates + elevation available
  } else {
    if (item.category === "place") score += 12;
    else if (item.category === "boundary") score += 4;
    else if (item.category === "natural" || item.category === "leisure" || item.category === "tourism") {
      score += 7;
    } else if (item.category && NOISY_CATEGORIES.has(item.category)) {
      score -= 18;
    }

    if (typeof item.importance === "number" && Number.isFinite(item.importance)) {
      score += item.importance * 22;
    }

    // Prefer city/town center point over administrative polygon centroid when both exist
    if (!item.isBoundary) {
      score += 6;
    }
  }

  return score;
}

export function mergeGeocodeResults(
  query: string,
  candidates: RawGeoCandidate[],
  limit = 8,
): GeocodeResult[] {
  const scored = candidates
    .map((item) => ({ item, score: scoreCandidate(item, query) }))
    .sort((a, b) => b.score - a.score);

  const kept: RawGeoCandidate[] = [];
  for (const { item } of scored) {
    const norm = normalizePlaceName(item.name);
    const duplicate = kept.some((existing) => {
      const distKm = haversineKm(existing.lat, existing.lon, item.lat, item.lon);
      if (distKm < 2) return true;
      return distKm < 35 && normalizePlaceName(existing.name) === norm;
    });
    if (duplicate) continue;
    kept.push(item);
    if (kept.length >= limit) break;
  }

  return kept.map(({ id, name, lat, lon, elevation, country, admin1, displayName }) => ({
    id,
    name,
    lat,
    lon,
    elevation,
    country,
    admin1,
    displayName,
  }));
}

async function fetchOpenMeteo(q: string): Promise<RawGeoCandidate[]> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    q,
  )}&count=8&language=zh&format=json`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(7000),
    next: { revalidate: 3600 },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return parseOpenMeteoResults(Array.isArray(data.results) ? data.results : []);
}

async function fetchNominatim(q: string): Promise<RawGeoCandidate[]> {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
    q,
  )}&format=jsonv2&addressdetails=1&limit=8`;
  const res = await fetch(url, {
    headers: NOMINATIM_HEADERS,
    signal: AbortSignal.timeout(7000),
    next: { revalidate: 3600 },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return parseNominatimResults(Array.isArray(data) ? data : []);
}

async function fetchPhoton(q: string): Promise<RawGeoCandidate[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(6000),
    next: { revalidate: 3600 },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return parsePhotonResults(Array.isArray(data.features) ? data.features : []);
}

const cachedSearch = memoizeAsync<GeocodeResult[]>(256, 30 * 60 * 1000);

export async function searchLocations(rawQuery: string): Promise<GeocodeResult[]> {
  const q = rawQuery.trim();
  if (!q) return [];

  const coord = parseCoordinateQuery(q);
  if (coord) return [coord];

  return cachedSearch(
    q.toLowerCase(),
    async () => {
      const [omRes, nomRes] = await Promise.allSettled([fetchOpenMeteo(q), fetchNominatim(q)]);
      const candidates: RawGeoCandidate[] = [
        ...(omRes.status === "fulfilled" ? omRes.value : []),
        ...(nomRes.status === "fulfilled" ? nomRes.value : []),
      ];

      if (candidates.length === 0) {
        try {
          candidates.push(...(await fetchPhoton(q)));
        } catch {
          // ignore fallback error
        }
      }

      return mergeGeocodeResults(q, candidates, 8);
    },
    (results) => results.length > 0,
  );
}
