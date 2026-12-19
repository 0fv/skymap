export const aodLayer = "MODIS_Combined_Value_Added_AOD";
export const aodBase = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";

export function aodUrl(date: string, tile = "{z}/{y}/{x}") {
  return `${aodBase}/${aodLayer}/default/${date}/GoogleMapsCompatible_Level6/${tile}.png`;
}

export function aodObservationDate(xml: string) {
  const start = xml.indexOf(">" + aodLayer + "</ows:Identifier>");
  if (start < 0) return null;
  const layer = xml.slice(start).split("</Layer>", 1)[0];
  const date = layer.match(
    /<ows:Identifier>Time<\/ows:Identifier>[^]*?<Default>(\d{4}-\d\d-\d\d)<\/Default>/,
  )?.[1];
  return date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date)
    ? date
    : null;
}
