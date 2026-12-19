export const aodWmsBase = "https://eccharts.ecmwf.int/wms/?token=public";
export const aodLayer = "composition_aod550";
export const aodStyle = "sh_BuYlRd_aod_lowthreshold";

export interface AodTimeWindow {
  defaultTime: string;
  start: string;
  end: string;
  stepMs: number;
}

function validIso(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace(".000Z", "Z") === value ? value : null;
}

export function aodTimeWindow(xml: string): AodTimeWindow | null {
  const marker = ">" + aodLayer + "</Name>";
  const startIdx = xml.indexOf(marker);
  if (startIdx < 0) return null;
  const layer = xml.slice(startIdx).split("</Layer>", 1)[0];
  const dim = layer.match(/<Dimension\b([^>]*\bname="time"[^>]*)>([^<]+)<\/Dimension>/);
  if (!dim) return null;
  const attrs = dim[1];
  const body = dim[2].trim();
  const defaultRaw = attrs.match(/\bdefault="([^"]+)"/)?.[1];
  const [startRaw, endRaw, stepRaw] = body.split("/");
  const defaultTime = validIso(defaultRaw);
  const start = validIso(startRaw);
  const end = validIso(endRaw);
  const stepHours = stepRaw?.match(/^PT(\d+)H$/)?.[1];
  const stepMs = stepHours ? Number(stepHours) * 3600000 : NaN;
  if (!defaultTime || !start || !end || !Number.isFinite(stepMs) || stepMs <= 0) return null;
  if (Date.parse(start) > Date.parse(end)) return null;
  return { defaultTime, start, end, stepMs };
}

export function snapAodTime(
  window: AodTimeWindow,
  targetMs: number | null | undefined,
): { time: string; clamped: boolean } {
  if (typeof targetMs !== "number" || !Number.isFinite(targetMs)) {
    return { time: window.defaultTime, clamped: false };
  }
  const startMs = Date.parse(window.start);
  const endMs = Date.parse(window.end);
  if (targetMs < startMs) return { time: window.start, clamped: true };
  if (targetMs > endMs) return { time: window.end, clamped: true };
  const steps = Math.round((targetMs - startMs) / window.stepMs);
  const snapped = Math.min(endMs, Math.max(startMs, startMs + steps * window.stepMs));
  return { time: new Date(snapped).toISOString().replace(".000Z", "Z"), clamped: false };
}
