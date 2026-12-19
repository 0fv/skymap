import type { PlanTier, TripAdvice } from "./types";

export const DAILY_MIN_SCORE = 60;

// Interpolate the trip threshold, then show the lowest integer score that passes.
// The camera score and its breakdown never include travel cost.
export function tripMinimumScore(minutes: number) {
  if (minutes <= 30) return DAILY_MIN_SCORE;
  if (minutes <= 60) return DAILY_MIN_SCORE + Math.ceil((minutes - 30) / 6);
  return Math.min(75, 65 + Math.ceil((minutes - 60) / 12));
}

export function tripAdvice(
  tier: PlanTier,
  score: number | null,
  minutes: number,
  needsCheck: boolean,
): TripAdvice {
  const minimumScore = tripMinimumScore(minutes);
  if (tier !== "recommended" || score == null || score < DAILY_MIN_SCORE)
    return { minimumScore, status: "unavailable" };
  if (minutes === 0) return { minimumScore, status: "onsite" };
  if (score < minimumScore) return { minimumScore, status: "belowThreshold" };
  return { minimumScore, status: needsCheck ? "verify" : "recommended" };
}

export const tripLabels: Record<TripAdvice["status"], string> = {
  onsite: "原地拍摄，无需驾车",
  recommended: "值得前往",
  belowThreshold: "不建议专程前往",
  verify: "出发前需核实风险",
  unavailable: "暂无出行推荐",
};

export function tripDescription(trip: TripAdvice, minutes: number) {
  const label = tripLabels[trip.status];
  return minutes > 0 ? `${label} · 单程约 ${minutes} 分钟 · 出行门槛 ${trip.minimumScore} 分` : label;
}
