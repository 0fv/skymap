import { Body, Equator, Horizon, Observer } from "astronomy-engine";
import SunCalc from "suncalc";
import type { SkyTarget, TargetMode } from "./types";
import { clamp } from "./utils";
import { getUpcomingMeteorEvents } from "./spaceWeather";

// Approximate catalog centers in hours of right ascension and degrees of declination.
const centers: Record<string, [number, number]> = {
  M42: [5.59, -5.39],
  M45: [3.79, 24.12],
  M31: [0.71, 41.27],
  "NGC 2244": [6.53, 4.94],
  "M81/M82": [9.93, 69.3],
  M51: [13.5, 47.2],
  M44: [8.67, 19.7],
  M104: [12.67, -11.62],
  "Sgr A*": [17.761, -29.008],
  "M8/M20": [18.05, -24],
  M13: [16.69, 36.46],
  "NGC 7000": [20.98, 44.33],
  M33: [1.56, 30.66],
  "NGC 869/884": [2.33, 57.1],
  M27: [19.99, 22.72],
  Quadrantids: [15.33, 49],
  Lyrids: [18.07, 34],
  "Eta Aquariids": [22.53, -1],
  Perseids: [3.2, 58],
  Orionids: [6.33, 16],
  Leonids: [10.13, 22],
  Geminids: [7.47, 33],
  Ursids: [14.47, 76],
};
const bodies = [
  [Body.Jupiter, "木星"],
  [Body.Saturn, "土星"],
  [Body.Mars, "火星"],
  [Body.Venus, "金星"],
  [Body.Moon, "月面"],
] as const;
const rad = Math.PI / 180;

export function skyAt(lat: number, lon: number, date: Date, mode: TargetMode, targets: SkyTarget[]) {
  const observer = new Observer(lat, lon, 0);
  const moon = SunCalc.getMoonPosition(date, lat, lon);
  const catalog = targets.map((t) => {
    const pos = Horizon(date, observer, ...centers[t.code]);
    const alt = pos.altitude * rad;
    const separation =
      Math.acos(
        clamp(
          Math.sin(alt) * Math.sin(moon.altitude) +
            Math.cos(alt) * Math.cos(moon.altitude) * Math.cos(pos.azimuth * rad - moon.azimuth - Math.PI),
          -1,
          1,
        ),
      ) / rad;
    const penalty =
      moon.altitude <= 0 ? 0 : Math.max(0, 1 - separation / 60) * SunCalc.getMoonIllumination(date).fraction;
    return { name: t.code, alt: pos.altitude, weight: 1 - 0.55 * penalty };
  });
  let options = catalog;
  if (mode === "milkyway")
    options = [{ name: "银心", alt: Horizon(date, observer, ...centers["Sgr A*"]).altitude, weight: 1 }];
  if (mode === "planetary")
    options = bodies.map(([body, name]) => {
      const eq = Equator(body, date, observer, true, true);
      return { name, alt: Horizon(date, observer, eq.ra, eq.dec).altitude, weight: 1 };
    });
  if (mode === "meteor") {
    const event = getUpcomingMeteorEvents(date)[0];
    options = [
      {
        name: event.name,
        alt: Horizon(date, observer, ...centers[event.en]).altitude,
        weight: clamp(1 - Math.abs(event.daysUntil) / 5, 0, 1),
      },
    ];
  }
  const best = [...options].sort((a, b) => b.alt * b.weight - a.alt * a.weight)[0];
  const factor = best.alt <= 0 ? 0 : clamp(best.alt / (mode === "milkyway" ? 25 : 45), 0.1, 1) * best.weight;
  return {
    azimuth: mode === "milkyway" ? Horizon(date, observer, ...centers["Sgr A*"]).azimuth : 0,
    moonAlt: moon.altitude / rad,
    target: best.name,
    altitude: best.alt,
    factor,
    catalog,
  };
}
