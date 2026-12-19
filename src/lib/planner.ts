import { Observer } from "astronomy-engine";
import { moonFraction, moonPosition, type Interval } from "./astronomy";
import type { qualityAt } from "./forecastQuality";
import { DAILY_MIN_SCORE } from "./recommendation";
import {
  minimumRecommendedMinutes,
  profileFor,
  profiles,
  scoreSample,
  type Ledger,
  type SkySample,
} from "./scoring";
import { meteorEvents } from "./spaceWeather";
import {
  FEATURED_TARGETS,
  findCatalogTarget,
  moonSeparationDeg,
  recommendedModeForTarget,
  targetVisibility,
  trackPosition,
} from "./targets";
import { horizonAt, ridgeMarginDeg } from "./terrain";
import type { DurationMode, LightPollutionInfo, PhotoSample, PlanTier, TargetMode } from "./types";

export const MINUTE = 60_000;
const STEP = 5 * MINUTE;
export const duration = (r: Interval) => r.end - r.start;
export const overlap = (a: Interval, b: Interval) =>
  Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
export const priority: Record<PlanTier, number> = {
  recommended: 4,
  short: 3,
  fair: 2,
  reference: 1,
  unavailable: 0,
};

export type Hour = Interval & ReturnType<typeof qualityAt>;
export interface Sample extends PhotoSample {
  ledger: Ledger | null;
  sky: SkySample;
  hour: Hour;
  track: string;
}

export interface Choice extends Interval {
  run: Interval;
  samples: Sample[];
  ledger: Ledger;
  confidence: number;
  minConfidence: number;
  rankingQuality: number;
  tier: PlanTier;
}

export function averageLedger(parts: { ledger: Ledger | null; ms: number }[]): Ledger | null {
  let total = 0,
    sqm = 0,
    withoutMoon = 0,
    known = true;
  let baseSqm: number | null = null;
  const cumulative = Array<number>(7).fill(0);
  for (const { ledger, ms } of parts) {
    if (ms <= 0) continue;
    if (!ledger) return null;
    baseSqm = ledger.baseSqm; // All samples belong to one site.
    total += ms;
    withoutMoon += ledger.withoutMoon * ms;
    if (ledger.effectiveSqm == null) known = false;
    else sqm += ledger.effectiveSqm * ms;
    for (let i = 0; i < 7; i++) cumulative[i] += ledger.cumulative[i] * ms;
  }
  return total
    ? {
        baseSqm,
        withoutMoon: withoutMoon / total,
        cumulative: cumulative.map((n) => n / total),
        effectiveSqm: known ? sqm / total : null,
      }
    : null;
}

type RankedRange = Pick<Choice, "start" | "end" | "tier" | "rankingQuality" | "run" | "confidence">;
export function compareChoices(a: RankedRange, b: RankedRange) {
  return (
    priority[b.tier] - priority[a.tier] ||
    b.rankingQuality - a.rankingQuality ||
    b.confidence - a.confidence ||
    duration(b.run) - duration(a.run) ||
    a.start - b.start
  );
}

// Search both duration limits in either direction and all intervening
// slice-boundary pairs. Keep one winner per uninterrupted run.
export function windowsFor(
  samples: Sample[],
  arrival: number,
  desiredMinutes: number,
  durationMode: DurationMode = "flexible",
) {
  const runs: Sample[][] = [];
  for (const sample of samples) {
    if (sample.end <= arrival || sample.state !== "eligible" || (sample.score ?? 0) < 55) continue;
    const last = runs.at(-1)?.at(-1);
    if (!last || last.end !== sample.start || last.track !== sample.track) runs.push([]);
    runs.at(-1)!.push(sample);
  }
  const choices: Choice[] = [];
  let longest = 0;
  for (const parts of runs) {
    const run = { start: Math.max(arrival, parts[0].start), end: parts.at(-1)!.end };
    longest = Math.max(longest, duration(run));
    if (duration(run) < 30 * MINUTE) continue;
    const desired = desiredMinutes * MINUTE;
    const required = minimumRecommendedMinutes(desiredMinutes, durationMode) * MINUTE;
    const maxLength = Math.min(duration(run), desired);
    const minLength = Math.min(required, maxLength);
    const boundaries = new Set([run.start, ...parts.map((s) => s.end)]);
    const starts = new Set<number>();
    for (const t of boundaries) {
      if (t + minLength <= run.end) starts.add(t);
      if (t - minLength >= run.start) starts.add(t - minLength);
      if (t - maxLength >= run.start) starts.add(t - maxLength);
    }

    let winner: RankedRange | undefined;
    for (const start of starts) {
      // Accumulate only the final column and confidence during the search.
      // Build the full breakdown once, using identical overlap weights.
      let scoreMs = 0,
        confidenceMs = 0;
      const earliest = start + minLength;
      const latest = Math.min(start + maxLength, run.end);
      for (const s of parts) {
        if (s.end <= start) continue;
        if (s.start >= latest) break;
        const left = Math.max(start, s.start);
        const right = Math.min(latest, s.end);
        const value = s.ledger!.cumulative[6];
        const trust = s.hour.quality.confidence!;
        const consider = (end: number) => {
          const length = end - start;
          // A back-calculated start belongs only to its matching duration.
          if (
            !boundaries.has(start) &&
            (!boundaries.has(end) || (length !== minLength && length !== maxLength))
          )
            return;
          const score = Math.round((scoreMs + value * (end - left)) / length);
          const candidate: RankedRange = {
            start,
            end,
            run,
            confidence: Math.round((confidenceMs + trust * (end - left)) / length),
            rankingQuality: score * (0.6 + 0.4 * (length / desired)),
            tier: score < DAILY_MIN_SCORE ? "fair" : length >= required ? "recommended" : "short",
          };
          if (!winner || compareChoices(candidate, winner) < 0) winner = candidate;
        };
        if (earliest > left && earliest < right) consider(earliest);
        if (right >= earliest) consider(right);
        scoreMs += value * (right - left);
        confidenceMs += trust * (right - left);
      }
    }
    if (winner) {
      const range = winner;
      const included = parts.filter((s) => overlap(s, range) > 0);
      choices.push({
        ...range,
        samples: included,
        ledger: averageLedger(included.map((s) => ({ ledger: s.ledger, ms: overlap(s, range) })))!,
        minConfidence: Math.min(...included.map((s) => s.hour.quality.confidence!)),
      });
    }
  }
  return { choices: choices.sort(compareChoices), longest };
}

export function planNight(input: {
  lat: number;
  lon: number;
  start: number;
  end: number;
  hours: Hour[];
  arrival: number;
  mode: TargetMode;
  code?: string | null;
  desiredMinutes: number;
  durationMode: DurationMode;
  light: LightPollutionInfo;
  horizon?: number[] | null;
  water: boolean;
}) {
  const { lat, lon, start, end, hours, mode, arrival, light, horizon } = input;
  const observer = new Observer(lat, lon, 0);
  const locked = findCatalogTarget(input.code);
  const events = mode === "meteor" ? meteorEvents(new Date(start)) : [];
  const active = events.filter((e) => e.activeStart < end && e.activeEnd > start);
  const candidates = locked
    ? [locked]
    : mode === "meteor"
      ? (active.length ? active : events.slice(0, 1)).map((e) => findCatalogTarget(e.en)!)
      : FEATURED_TARGETS.filter((t) => {
          const family = recommendedModeForTarget(t.code);
          if (mode !== "nebula" && mode !== "cluster") return family === mode;
          return family === "deepsky" && profileFor(family, t.code) === profileFor(mode, t.code);
        });
  const moons = new Map<number, { fraction: number; position: ReturnType<typeof moonPosition> }>();
  function skyAt(track: string, t: number): SkySample {
    const date = new Date(t);
    let moon = moons.get(t);
    if (!moon) {
      moon = {
        position: moonPosition(date, observer),
        fraction: moonFraction(date),
      };
      moons.set(t, moon);
    }
    const { altitude, azimuth } = trackPosition(track, date, observer);
    return {
      altitude,
      azimuth,
      moonAlt: moon.position.altitude,
      fraction: moon.fraction,
      moonSep: track === "MOON" ? null : moonSeparationDeg(altitude, azimuth, moon.position),
    };
  }
  const tracks = candidates.map((meta) => {
    const track = meta.code;
    const profile = profileFor(mode, track);
    const visible = targetVisibility(meta, lat, lon, { start, end }, horizon);
    const event = events.find((e) => e.en === track);
    const boundaries = visible.flatMap((r) => [r.start, r.end]).concat(arrival);
    if (event) boundaries.push(event.activeStart, event.activeEnd);
    const byHour = hours.map((hour) => {
      const cuts = [hour.start, hour.end, ...boundaries.filter((t) => t > hour.start && t < hour.end)];
      for (let t = Math.floor(hour.start / STEP) * STEP + STEP; t < hour.end; t += STEP) cuts.push(t);
      const sorted = [...new Set(cuts)].sort((a, b) => a - b);
      const samples: Sample[] = [];
      for (let i = 1; i < sorted.length; i++) {
        const start = sorted[i - 1],
          end = sorted[i],
          mid = (start + end) / 2;
        const sky = skyAt(track, mid);
        const ridge = horizonAt(horizon, sky.azimuth);
        const base = { start, end, sky, hour, track };
        if (
          input.water ||
          !visible.some((r) => mid >= r.start && mid < r.end) ||
          (ridge != null && sky.altitude < ridge + ridgeMarginDeg)
        ) {
          samples.push({
            ...base,
            state: "hidden",
            reason: input.water
              ? "海域仅供参考"
              : sky.altitude < profiles[profile].min
                ? "目标高度不足"
                : "山脊遮挡",
            score: null,
            ledger: null,
          });
          continue;
        }
        const reference = [...(hour.quality.referenceReasons ?? [])];
        if (ridge == null) reference.push("地形未核验");
        if (hour.quality.modelCount < 2) reference.push("有效模型不足两个");
        if ((hour.quality.confidence ?? 0) < 60) reference.push("预报可信度不足 60");
        if (mode === "meteor" && (!event || event.activeEnd <= event.activeStart))
          reference.push("活动期未知");
        else if (event && (mid < event.activeStart || mid >= event.activeEnd)) reference.push("不在活动期");
        const result = scoreSample(profile, sky, light, hour.atm, hour.eff, hour.rainSource, reference);
        samples.push({
          ...base,
          ...result,
          score: result.ledger ? Math.round(result.ledger.cumulative[6]) : null,
        });
      }
      const middle = (hour.start + hour.end) / 2;
      const snapshot = samples.find((s) => s.end > middle)!;
      return { samples, snapshot };
    });
    const samples = byHour.flatMap((h) => h.samples);
    const { choices, longest } = windowsFor(samples, arrival, input.desiredMinutes, input.durationMode);
    // A single instant can be shown as reference, never as a continuous plan.
    const preview = samples
      .filter((s) => s.ledger && s.start >= arrival)
      .sort((a, b) => b.score! - a.score!)[0];
    return { meta, profile, visible, event, byHour, samples, choices, longest, preview };
  });
  tracks.sort((a, b) => {
    const x = a.choices[0],
      y = b.choices[0];
    if (x && y) return compareChoices(x, y);
    return (
      Number(!!y) - Number(!!x) ||
      (b.preview?.score ?? -1) - (a.preview?.score ?? -1) ||
      b.visible.reduce((n, r) => n + duration(r), 0) - a.visible.reduce((n, r) => n + duration(r), 0)
    );
  });
  const primary = tracks[0];
  const choice = primary.choices[0];
  const preview = choice ? undefined : primary.preview;
  // Keep the recommended target throughout its runs. Outside them retain the
  // hourly automatic view, never feeding these switches back into planning.
  const timeline = hours.map((hour, i) => {
    const pinned = primary.choices.some((c) => overlap(c.run, hour) > 0) || preview?.hour === hour;
    const track = pinned
      ? primary
      : tracks.reduce((best, tr) => {
          const merit = (s: Sample) => s.score ?? s.sky.altitude - 100;
          return merit(tr.byHour[i].snapshot) > merit(best.byHour[i].snapshot) ? tr : best;
        });
    return { track, ...track.byHour[i], position: skyAt(track.meta.code, (hour.start + hour.end) / 2) };
  });
  return { tracks, primary, choice, preview, timeline };
}
