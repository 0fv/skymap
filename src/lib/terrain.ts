// Profiles start at true north and run clockwise. Older profiles have eight bearings.
export function horizonAt(profile: number[] | null | undefined, azimuth: number): number | null {
  if (!profile?.length) return null;
  const index = Math.round(((((azimuth % 360) + 360) % 360) * profile.length) / 360);
  return profile[index % profile.length] ?? null;
}

export const ridgeMarginDeg = 2;

export function clearsHorizon(
  altitude: number,
  azimuth: number,
  profile: number[] | null | undefined,
  minimum: number,
) {
  const obstruction = horizonAt(profile, azimuth);
  return altitude >= Math.max(minimum, obstruction === null ? 0 : obstruction + ridgeMarginDeg);
}
