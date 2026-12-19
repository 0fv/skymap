import { TZDate } from "@date-fns/tz";
import tzLookup from "tz-lookup";
import SunCalc from "suncalc";

export function zoneAt(lat: number, lon: number) {
  return tzLookup(lat, lon);
}

// Anchor the observing date at local noon. Before dawn keep the night in progress.
export function observingDate(lat: number, lon: number, now: Date, offset: number) {
  const zone = zoneAt(lat, lon);
  const local = new TZDate(now, zone);
  const noon = new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), 12, zone);
  const previous = local.getHours() < 12 && SunCalc.getPosition(now, lat, lon).altitude < -Math.PI / 10;
  noon.setDate(noon.getDate() + offset - Number(previous));
  return noon;
}

export function shiftDate(noon: TZDate, days: number) {
  const date = new TZDate(+noon, noon.timeZone);
  date.setDate(date.getDate() + days);
  return date;
}

// Keep all candidate spots in a scan anchored to the origin's observing calendar date.
export function anchorObservingDate(lat: number, lon: number, anchor: TZDate) {
  const zone = zoneAt(lat, lon);
  return new TZDate(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 12, zone);
}
