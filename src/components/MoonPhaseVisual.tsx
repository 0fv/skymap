"use client";

import type { MoonInfo } from "@/lib/types";

interface MoonPhaseVisualProps {
  moon: MoonInfo;
  size?: number;
}

export function MoonPhaseVisual({ moon, size = 84 }: MoonPhaseVisualProps) {
  // phase: 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter
  const p = moon.phase;
  const r = 34;
  const cx = 42;
  const cy = 42;

  // Calculate SVG terminator path
  const waxing = p <= 0.5;
  const cosPhase = Math.cos(p * 2 * Math.PI); // 1 at new, 0 at quarter, -1 at full
  const rx = Math.abs(cosPhase) * r;
  const sweepOuter = waxing ? 1 : 0;
  const sweepInner = waxing ? (p < 0.25 ? 0 : 1) : p < 0.75 ? 1 : 0;

  const litPath =
    moon.illuminationPct <= 1
      ? ""
      : moon.illuminationPct >= 99
      ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx} ${cy + r} A ${r} ${r} 0 1 1 ${cx} ${cy - r} Z`
      : `M ${cx} ${cy - r} A ${r} ${r} 0 0 ${sweepOuter} ${cx} ${cy + r} A ${rx} ${r} 0 0 ${sweepInner} ${cx} ${cy - r} Z`;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg
        viewBox="0 0 84 84"
        width={size}
        height={size}
        aria-label={`${moon.phaseNameCn} ${moon.illuminationPct}%`}
      >
        {/* Outer tactical crosshair reticle */}
        <circle
          cx={cx}
          cy={cy}
          r={r + 5}
          fill="none"
          stroke="var(--eu-border)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        <line x1={cx} y1={1} x2={cx} y2={6} stroke="var(--eu-accent)" strokeWidth="1.2" />
        <line x1={cx} y1={78} x2={cx} y2={83} stroke="var(--eu-accent)" strokeWidth="1.2" />
        <line x1={1} y1={cy} x2={6} y2={cy} stroke="var(--eu-accent)" strokeWidth="1.2" />
        <line x1={78} y1={cy} x2={83} y2={cy} stroke="var(--eu-accent)" strokeWidth="1.2" />

        {/* Unlit lunar disc */}
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="var(--eu-surface-2)"
          stroke="var(--eu-accent)"
          strokeWidth="1.4"
        />

        {/* Lit lunar portion */}
        {litPath && (
          <path
            d={litPath}
            fill="var(--eu-accent)"
            fillOpacity="0.88"
          />
        )}

        {/* Subtle maria craters */}
        <circle cx={cx - 8} cy={cy - 10} r={5} fill="var(--eu-bg)" fillOpacity="0.18" />
        <circle cx={cx + 10} cy={cy - 4} r={7} fill="var(--eu-bg)" fillOpacity="0.15" />
        <circle cx={cx - 3} cy={cy + 12} r={6} fill="var(--eu-bg)" fillOpacity="0.14" />
      </svg>
    </div>
  );
}
