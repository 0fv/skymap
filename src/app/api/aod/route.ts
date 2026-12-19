import { aodBase, aodLayer, aodObservationDate } from "@/lib/aod";
import { memoizeAsync } from "@/lib/cache";

export const dynamic = "force-dynamic";
const cached = memoizeAsync<string | null>(1, 30 * 60000);

async function readDate() {
  const response = await fetch(aodBase + "/1.0.0/WMTSCapabilities.xml", {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok || !response.body) return null;
  // GIBS lists all its layers here. Stop as soon as the AOD time dimension arrives.
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let xml = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      xml += value;
      const date = aodObservationDate(xml);
      if (date) return date;
      if (!xml.includes(">" + aodLayer + "</ows:Identifier>")) xml = xml.slice(-128);
    }
  } finally {
    await reader.cancel();
  }
}

export async function GET() {
  const date = await cached(aodLayer, readDate).catch(() => null);
  return Response.json({ date }, { headers: { "Cache-Control": date ? "public, max-age=600" : "no-store" } });
}
