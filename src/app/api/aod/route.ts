import { aodLayer, aodTimeWindow, aodWmsBase, type AodTimeWindow } from "@/lib/aod";
import { memoizeAsync } from "@/lib/cache";

export const dynamic = "force-dynamic";
const cached = memoizeAsync<AodTimeWindow | null>(1, 30 * 60000);

async function readWindow() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(aodWmsBase + "&service=WMS&version=1.3.0&request=GetCapabilities", {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok || !response.body) return null;
    // ECMWF lists all public WMS layers here. Stop as soon as the CAMS AOD time dimension arrives.
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };
    controller.signal.addEventListener("abort", onAbort, { once: true });
    let xml = "";
    try {
      for (;;) {
        if (controller.signal.aborted) return null;
        const { value, done } = await reader.read();
        if (done) return null;
        xml += value;
        const window = aodTimeWindow(xml);
        if (window) return window;
        if (!xml.includes(">" + aodLayer + "</Name>")) xml = xml.slice(-128);
      }
    } finally {
      controller.signal.removeEventListener("abort", onAbort);
      await reader.cancel().catch(() => {});
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  const window = await cached(aodLayer, readWindow).catch(() => null);
  return Response.json(
    { window },
    { headers: { "Cache-Control": window ? "public, max-age=600" : "no-store" } },
  );
}
