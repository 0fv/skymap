import gcoord from "gcoord";
import tzLookup from "tz-lookup";

type Point = { lat: number; lon: number };
export type CoordinateSource = "GCJ02" | "BD09" | "WGS84";

// null keeps place names on the normal geocoding path.
export function parseCoordinateInput(query: string): Point | { error: string } | null {
  const text = query.trim().replaceAll("−", "-");
  if (!/^[+\d.,，°\s-]+$/.test(text)) return null;
  const pair = text.match(/^([+-]?\d+(?:\.\d+)?)°?(?:\s*[,，]\s*|\s+)([+-]?\d+(?:\.\d+)?)°?$/);
  if (!pair) return { error: "请输入纬度，经度，例如 31.78, 104.74" };
  let lat = Number(pair[1]);
  let lon = Number(pair[2]);
  // Some map apps copy longitude first. Only swap when the order is unambiguous.
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 85) [lat, lon] = [lon, lat];
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180)
    return { error: "纬度范围为 −85° 至 85°，经度范围为 −180° 至 180°" };
  return { lat, lon };
}

export function defaultCoordinateSource({ lat, lon }: Point): CoordinateSource {
  // A bounding box alone would also offset points in e.g. Korea and Mongolia.
  const zone = tzLookup(lat, lon);
  return zone === "Asia/Shanghai" || zone === "Asia/Urumqi" ? "GCJ02" : "WGS84";
}

export function toWgs84(point: Point, source: CoordinateSource): Point {
  if (source === "WGS84") return point;
  const [lon, lat] = gcoord.transform([point.lon, point.lat], gcoord[source], gcoord.WGS84);
  return { lat: +lat.toFixed(7), lon: +lon.toFixed(7) };
}

export function amapMarker(point: Point, name: string) {
  return `https://uri.amap.com/marker?position=${point.lon},${point.lat}&coordinate=wgs84&name=${encodeURIComponent(name)}`;
}
