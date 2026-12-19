export type Scenario = "rain" | "cloud" | "missing" | "one" | "outage" | "clear" | "noRainData";
export function fixture(scenario: Scenario) {
  return async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const model = url.searchParams.get("models");
    const n = url.searchParams.get("latitude")?.split(",").length ?? 1;
    if (!model || scenario === "outage" || (scenario === "one" && model !== "gfs_seamless"))
      return new Response(null, { status: 503 });
    const hours = Array.from({ length: 192 }, (_, i) => i - 24);
    const data = {
      elevation: 50,
      hourly: {
        time: hours.map((i) => new Date(Date.UTC(2026, 11, 19, i)).toISOString().slice(0, 16)),
        cloud_cover: hours.map((i) =>
          scenario === "missing" ? null : scenario === "cloud" && i >= 48 ? 100 : 0,
        ),
        cloud_cover_low: hours.map(() => (scenario === "cloud" ? 100 : 0)),
        cloud_cover_mid: hours.map(() => 0),
        cloud_cover_high: hours.map(() => 0),
        precipitation_probability: hours.map((i) =>
          scenario === "noRainData" ? null : scenario === "rain" && i >= 48 ? 100 : 0,
        ),
        visibility: hours.map(() => (model === "gfs_seamless" ? 13600 : null)),
        temperature_2m: hours.map(() => 12),
        dew_point_2m: hours.map(() => 3),
        relative_humidity_2m: hours.map(() => 50),
        wind_speed_10m: hours.map(() => 5),
        wind_speed_80m: hours.map(() => 7),
        wind_speed_250hPa: hours.map(() => 50),
      },
    };
    return Response.json(n === 1 ? data : Array(n).fill(data));
  };
}
