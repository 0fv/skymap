import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultCoordinateSource, parseCoordinateInput, toWgs84 } from "../src/lib/coordinates";
import {
  mergeGeocodeResults,
  normalizePlaceName,
  parseCoordinateQuery,
  parseNominatimResults,
  parseOpenMeteoResults,
  searchLocations,
} from "../src/lib/geocode";

test("parseCoordinateQuery parses comma, Chinese comma, and space separated coordinates", () => {
  const a = parseCoordinateQuery("31.78, 104.74");
  assert.ok(a);
  assert.equal(a.lat, 31.78);
  assert.equal(a.lon, 104.74);

  const b = parseCoordinateQuery("31.7809，104.7427");
  assert.ok(b);
  assert.equal(b.lat, 31.7809);
  assert.equal(b.lon, 104.7427);

  const c = parseCoordinateQuery("-33.8688 151.2093");
  assert.ok(c);
  assert.equal(c.lat, -33.8688);
  assert.equal(c.lon, 151.2093);

  assert.equal(parseCoordinateQuery("95, 104"), null);
  assert.equal(parseCoordinateQuery("江油"), null);
});

test("coordinate input preserves precision, accepts map order and distinguishes errors from place names", () => {
  assert.deepEqual(parseCoordinateInput("116.40337249°，+39.91793075°"), { lat: 39.91793075, lon: 116.40337249 });
  assert.deepEqual(parseCoordinateInput("−33.86 18.4"), { lat: -33.86, lon: 18.4 });
  assert.deepEqual(parseCoordinateInput("0,0"), { lat: 0, lon: 0 });
  assert.deepEqual(parseCoordinateInput("-85,180"), { lat: -85, lon: 180 });
  for (const query of ["39.91,", "86,116", "0,-181", "1,2,3"]) {
    const result = parseCoordinateInput(query);
    assert.ok(result && "error" in result);
  }
  assert.equal(parseCoordinateInput("上海"), null);
  assert.equal(parseCoordinateInput("Paris, France"), null);
});

test("manual points default to GCJ-02 on the mainland and WGS-84 in nearby regions", () => {
  for (const [lat, lon] of [[39.9, 116.4], [43.82, 87.62], [18.25, 109.5]]) {
    assert.equal(defaultCoordinateSource({ lat, lon }), "GCJ02");
  }
  for (const [lat, lon] of [[22.3, 114.17], [22.2, 113.55], [25, 121], [37.56, 126.97], [47.9, 106.9], [0, 0]]) {
    assert.equal(defaultCoordinateSource({ lat, lon }), "WGS84");
  }
});

test("GCJ-02 and BD-09 inputs resolve to the same Beijing site while GPS stays unchanged", () => {
  const gps = { lat: 39.916527, lon: 116.397128 };
  assert.deepEqual(toWgs84(gps, "WGS84"), gps);
  for (const point of [
    toWgs84({ lat: 39.91793075, lon: 116.40337249 }, "GCJ02"),
    toWgs84({ lat: 39.92426929, lon: 116.40973934 }, "BD09"),
  ]) {
    assert.ok(Math.abs(point.lat - gps.lat) < 0.000002);
    assert.ok(Math.abs(point.lon - gps.lon) < 0.000002);
  }
});

test("normalizePlaceName strips Chinese administrative suffixes for matching", () => {
  assert.equal(normalizePlaceName("江油市"), "江油");
  assert.equal(normalizePlaceName("冷湖镇"), "冷湖");
  assert.equal(normalizePlaceName("都江堰市"), "都江堰");
  assert.equal(normalizePlaceName("江油"), "江油");
});

test("deduplicates Nominatim boundary polygon and city node for Jiangyou, keeping city center", () => {
  const candidates = parseNominatimResults([
    {
      place_id: 241581999,
      lat: "31.9525495",
      lon: "104.9347205",
      category: "boundary",
      type: "administrative",
      importance: 0.517,
      name: "江油市",
      display_name: "江油市, 绵阳市, 四川省, 中国",
      address: {
        county: "江油市",
        city: "绵阳市",
        state: "四川省",
        country: "中国",
        country_code: "cn",
      },
    },
    {
      place_id: 240815593,
      lat: "31.7809840",
      lon: "104.7427532",
      category: "place",
      type: "city",
      importance: 0.517,
      name: "江油市",
      display_name: "江油市, 绵阳市, 四川省, 中国",
      address: {
        city: "江油市",
        state: "四川省",
        country: "中国",
        country_code: "cn",
      },
    },
  ]);

  const merged = mergeGeocodeResults("江油", candidates);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, "江油市");
  assert.equal(merged[0].lat, 31.780984);
  assert.equal(merged[0].lon, 104.7427532);
  assert.equal(merged[0].displayName, "江油市 · 四川省 · 中国");
});

test("ranks Chinese Lenghu ahead of Canadian Cold Lake and cleans multilingual OSM labels", () => {
  const om = parseOpenMeteoResults([
    {
      id: 1280748,
      name: "冷湖",
      latitude: 38.73741,
      longitude: 93.33199,
      elevation: 2779,
      feature_code: "PPLA4",
      country_code: "CN",
      country: "中国",
      admin1: "青海",
      admin2: "海西蒙古族藏族自治州",
    },
  ]);
  const nom = parseNominatimResults([
    {
      place_id: 375893112,
      lat: "54.4604600",
      lon: "-110.1928710",
      category: "boundary",
      type: "administrative",
      importance: 0.516,
      name: "冷湖",
      display_name: "冷湖, 艾伯塔省;亞伯達省, 加拿大",
      address: {
        city: "冷湖",
        state: "艾伯塔省;亞伯達省",
        country: "加拿大",
        country_code: "ca",
      },
    },
    {
      place_id: 212846884,
      lat: "38.7367371",
      lon: "93.3334920",
      category: "boundary",
      type: "administrative",
      importance: 0.29,
      name: "冷湖镇",
      display_name: "冷湖镇, 茫崖市, 海西蒙古族藏族自治州, 青海省, 中国",
      address: {
        town: "冷湖镇",
        city: "茫崖市",
        region: "海西蒙古族藏族自治州",
        state: "青海省",
        country: "中国",
        country_code: "cn",
      },
    },
  ]);

  const merged = mergeGeocodeResults("冷湖", [...om, ...nom]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, "om:1280748");
  assert.equal(merged[0].displayName, "冷湖 · 海西蒙古族藏族自治州 · 青海 · 中国");
  assert.equal(merged[1].displayName, "冷湖 · 艾伯塔省 · 加拿大");
});

test("searchLocations falls back to Nominatim when Open-Meteo returns empty for Jiangyou", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    const href = String(url);
    if (href.includes("geocoding-api.open-meteo.com")) {
      return new Response(JSON.stringify({ generationtime_ms: 0.12 }), { status: 200 });
    }
    if (href.includes("nominatim.openstreetmap.org")) {
      return new Response(
        JSON.stringify([
          {
            place_id: 240815593,
            lat: "31.7809840",
            lon: "104.7427532",
            category: "place",
            type: "city",
            importance: 0.517,
            name: "江油市",
            display_name: "江油市, 绵阳市, 四川省, 中国",
            address: {
              city: "江油市",
              state: "四川省",
              country: "中国",
              country_code: "cn",
            },
          },
        ]),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  });

  const results = await searchLocations("江油");
  assert.equal(results.length, 1);
  assert.equal(results[0].name, "江油市");
  assert.equal(results[0].lat, 31.780984);
  assert.equal(results[0].lon, 104.7427532);
});
