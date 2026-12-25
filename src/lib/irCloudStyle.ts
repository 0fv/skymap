/**
 * Windy Infra+ inspired transfer function for NASA GIBS geostationary IR tiles
 * (Himawari-9 Band 13 Clean IR, GOES-East Band 13 Clean IR, VIIRS Band I5).
 *
 * Raw NASA GIBS IR tiles paint warm clear ground as opaque mid-gray (~120-158),
 * which washes out dark maps and light-pollution overlays. This mapper:
 * - Makes warm clear sky / ground fully transparent (alpha = 0)
 * - Maps low/thin clouds to soft translucent ice-white
 * - Maps thick mid-level clouds to crisp bright white
 * - Maps cold high cloud tops (and NASA's built-in cold-top cyan/blue/yellow
 *   highlights) to vivid cyan-blue-violet Infra+ accents
 */

export const IR_CLEAR_THRESHOLD = 158;

export function mapIrPixel(
  r: number,
  g: number,
  b: number,
  a: number,
): [number, number, number, number] {
  if (a === 0) return [0, 0, 0, 0];

  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const sat = maxC - minC;

  // NASA GIBS uses colored pixels (cyan/blue/green/yellow/red) for very cold
  // high cloud tops (< -30 °C). Map them to a crisp Windy Infra+ cool-to-violet ramp.
  if (sat > 22) {
    // Deepest convective cores (warm reds/yellows in GIBS ramp) -> vivid violet/magenta
    if (r > b + 20) {
      return [192, 132, 252, 242];
    }
    // Cold high clouds (cyan/blue in GIBS ramp) -> bright icy cyan-blue
    if (b >= g) {
      return [56, 189, 248, 232];
    }
    return [103, 232, 249, 236];
  }

  const lum = 0.299 * r + 0.587 * g + 0.114 * b;

  // Clear warm ground / ocean -> fully transparent
  if (lum <= IR_CLEAR_THRESHOLD) {
    return [0, 0, 0, 0];
  }

  // Thin / low clouds (158..185): gentle ease-in translucent ice-white
  if (lum <= 185) {
    const t = (lum - IR_CLEAR_THRESHOLD) / (185 - IR_CLEAR_THRESHOLD);
    const eased = t * t;
    const red = Math.round(196 + 34 * t);
    const green = Math.round(218 + 24 * t);
    const blue = Math.round(240 + 13 * t);
    const alpha = Math.round(eased * 145);
    return [red, green, blue, alpha];
  }

  // Mid / thick clouds (185..215): crisp white cloud deck
  if (lum <= 215) {
    const t = (lum - 185) / (215 - 185);
    const red = Math.round(230 + 22 * t);
    const green = Math.round(242 + 12 * t);
    const blue = Math.round(253 + 2 * t);
    const alpha = Math.round(145 + t * 80);
    return [red, green, blue, alpha];
  }

  // High cold cloud tops (215..255): bright white transitioning to icy cyan
  const t = Math.min(1, (lum - 215) / 40);
  const red = Math.round(252 - 112 * t);
  const green = Math.round(254 - 22 * t);
  const blue = 255;
  const alpha = Math.round(225 + t * 25);
  return [red, green, blue, alpha];
}

/**
 * In-place RGBA buffer transformation for a 2D canvas ImageData.data array.
 */
export function enhanceIrImageData(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const [nr, ng, nb, na] = mapIrPixel(data[i], data[i + 1], data[i + 2], data[i + 3]);
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
    data[i + 3] = na;
  }
}
