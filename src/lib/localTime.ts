import type { TimelineSlot } from "./types";

type Instant = string | number | null;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string, withDate: boolean) {
  const key = zone + (withDate ? "/date" : "/time");
  let fmt = formatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("zh-CN", {
      timeZone: zone,
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
      ...(withDate ? { month: "2-digit", day: "2-digit" } : {}),
    });
    formatters.set(key, fmt);
  }
  return fmt;
}

export function localTime(zone: string, iso: Instant, withDate = false) {
  return iso == null ? "—" : formatter(zone, withDate).format(new Date(iso));
}

// Round before formatting the local date in case an event crosses midnight.
export function eventTime(zone: string, iso: string | null, withDate = true) {
  return iso ? localTime(zone, Math.round(Date.parse(iso) / 60000) * 60000, withDate) : "—";
}

export function localRange(zone: string, start: Instant, end: Instant) {
  if (start == null || end == null) return "—";
  return formatter(zone, true).formatRange(new Date(start), new Date(end));
}

// The planner samples positions at the midpoint, including partial first and last hours.
export function slotTime(zone: string, slot: Pick<TimelineSlot, "start" | "end">) {
  return localTime(zone, (Date.parse(slot.start) + Date.parse(slot.end)) / 2);
}
