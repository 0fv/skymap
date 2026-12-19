import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim();

  if (!q || q.length < 1) {
    return NextResponse.json({ results: [] });
  }

  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      q,
    )}&count=8&language=zh&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), next: { revalidate: 3600 } });
    if (!res.ok) {
      return NextResponse.json({ results: [] }, { status: 200 });
    }
    const data = await res.json();
    const results = (data.results ?? []).map(
      (item: {
        id: number;
        name: string;
        latitude: number;
        longitude: number;
        elevation?: number;
        country?: string;
        admin1?: string;
      }) => ({
        id: item.id,
        name: item.name,
        lat: item.latitude,
        lon: item.longitude,
        elevation: item.elevation ?? 0,
        country: item.country ?? "",
        admin1: item.admin1 ?? "",
        displayName: [item.name, item.admin1, item.country].filter(Boolean).join(" · "),
      }),
    );
    return NextResponse.json({ results });
  } catch {
    return NextResponse.json({ results: [] }, { status: 200 });
  }
}
