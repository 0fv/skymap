import { NextResponse } from "next/server";

const ALLOWED_SURVEYS = new Set([
  "CDS/P/DSS2/color",
  "CDS/P/DSS2/red",
  "CDS/P/2MASS/color",
]);

const MIRRORS = [
  "https://alasky.cds.unistra.fr/hips-image-services/hips2fits",
  "https://alasky.cds.unistra.fr/hips-image-services/hips2fits",
  "https://alaskybis.cds.unistra.fr/hips-image-services/hips2fits",
];

// Lightweight in-memory LRU cache (up to 80 cutouts) so repeated previews are instant
const imageCache = new Map<string, { data: ArrayBuffer; contentType: string }>();
const MAX_CACHE_ENTRIES = 80;

function cachePut(key: string, value: { data: ArrayBuffer; contentType: string }) {
  if (imageCache.has(key)) imageCache.delete(key);
  imageCache.set(key, value);
  if (imageCache.size > MAX_CACHE_ENTRIES) {
    const oldest = imageCache.keys().next().value;
    if (oldest) imageCache.delete(oldest);
  }
}

async function fetchCutout(url: string): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "image/jpeg,image/png,*/*" },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) return null;
    const data = await res.arrayBuffer();
    if (data.byteLength < 512) return null;
    return { data, contentType };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const ra = Number(searchParams.get("ra"));
  const dec = Number(searchParams.get("dec"));
  const fov = Number(searchParams.get("fov"));
  const width = Math.min(800, Math.max(160, Math.round(Number(searchParams.get("width") ?? 640))));
  const height = Math.min(600, Math.max(120, Math.round(Number(searchParams.get("height") ?? 440))));
  const surveyRaw = searchParams.get("hips") ?? "CDS/P/DSS2/color";
  const hips = ALLOWED_SURVEYS.has(surveyRaw) ? surveyRaw : "CDS/P/DSS2/color";

  if (
    !Number.isFinite(ra) ||
    !Number.isFinite(dec) ||
    !Number.isFinite(fov) ||
    ra < 0 ||
    ra > 360 ||
    dec < -90 ||
    dec > 90 ||
    fov <= 0 ||
    fov > 30
  ) {
    return NextResponse.json({ error: "Invalid sky cutout parameters" }, { status: 400 });
  }

  const query = new URLSearchParams({
    hips,
    ra: ra.toFixed(4),
    dec: dec.toFixed(4),
    fov: fov.toFixed(4),
    width: String(width),
    height: String(height),
    projection: "TAN",
    format: "jpg",
  });
  const cacheKey = query.toString();
  const cached = imageCache.get(cacheKey);
  if (cached) {
    return new NextResponse(cached.data, {
      status: 200,
      headers: {
        "Content-Type": cached.contentType,
        "Cache-Control": "public, max-age=86400, immutable",
        "X-Sky-Cache": "HIT",
      },
    });
  }

  for (const base of MIRRORS) {
    const result = await fetchCutout(`${base}?${cacheKey}`);
    if (result) {
      cachePut(cacheKey, result);
      return new NextResponse(result.data, {
        status: 200,
        headers: {
          "Content-Type": result.contentType,
          "Cache-Control": "public, max-age=86400, immutable",
          "X-Sky-Cache": "MISS",
        },
      });
    }
  }

  return NextResponse.json({ error: "Sky survey upstream unavailable" }, { status: 502 });
}
