// Shared by the Leaflet overlay, site selection and the scoring model.
export const lightYear = 2025;
export const atlasRoot = "https://djlorenz.github.io/astronomy";
export const atlasSouth = -65;
export const atlasNorth = 75;
export const naturalSqm = 22;

export function skyQuality(sqm: number) {
  return Math.max(0, Math.min(1, (sqm - 18) / (21.6 - 18)));
}

// Artificial zenith brightness and moonlight are both relative to a natural sky.
export function sqmFromRatio(extraLight: number) {
  return naturalSqm - 2.5 * Math.log10(1 + extraLight);
}

export function longitudeFromDateLine(lon: number) {
  return ((lon + 180) % 360 + 360) % 360;
}
