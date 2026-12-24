import { NextResponse } from "next/server";
import { searchCatalogTargets, TARGET_CATALOG } from "@/lib/targets";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const rawLimit = Number(searchParams.get("limit") ?? 40);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100) : 40;

  const results = searchCatalogTargets(q, limit).map(
    ({ code, name, type, constellation, magnitude, sizeArcmin, paDeg, raHours, decDeg }) => ({
      code,
      name,
      type,
      constellation,
      magnitude,
      sizeArcmin: sizeArcmin ?? null,
      paDeg: paDeg ?? null,
      raDeg: raHours != null ? Math.round(raHours * 15 * 10000) / 10000 : null,
      decDeg: decDeg ?? null,
    }),
  );

  return NextResponse.json(
    { results, total: TARGET_CATALOG.length },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
