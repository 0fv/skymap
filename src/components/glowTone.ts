// Display bands for VIIRS radiance (nW/cm²/sr), independent of sky quality.
export function glowTone(value: number | null) {
  if (value == null) return { label: "未知", color: "var(--eu-muted)" };
  const [label, color] = value < 1 ? ["弱", "mint"] : value < 10 ? ["中", "accent"] : ["强", "alert"];
  return { label: `${label} ${value.toFixed(1)}`, color: `var(--eu-${color})` };
}
