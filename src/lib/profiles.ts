import type { TargetMode } from "./types";

// Maximum relative losses, in order: sky, transparency, seeing, height, equipment.
export const profiles = {
  deepsky: { label: "星云星系", k: [0.55, 0.55, 0.15, 0.35, 0.35], min: 20, full: 55, minutes: 90 },
  cluster: { label: "星团", k: [0.3, 0.4, 0.25, 0.3, 0.3], min: 20, full: 55, minutes: 90 },
  milkyway: { label: "银河", k: [0.68, 0.55, 0, 0.4, 0.25], min: 12, full: 30, minutes: 30 },
  planetary: { label: "行星月面", k: [0, 0.2, 0.7, 0.45, 0.25], min: 20, full: 60, minutes: 30 },
  meteor: { label: "流星雨", k: [0.6, 0.45, 0, 0.65, 0.2], min: 0, full: 65, minutes: 60 },
} as const;

export type Profile = keyof typeof profiles;

export function defaultProfile(mode: TargetMode): Profile {
  return mode === "nebula" ? "deepsky" : mode;
}
