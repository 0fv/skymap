import { MapPin } from "lucide-react";
import { pct } from "./NightPlan";
import type { CandidateSpot, ScanResponse, MagiVote } from "@/lib/types";
function voteLabelCn(vote: MagiVote): string {
  if (vote === "APPROVED") return "可決 · 适观";
  if (vote === "CAUTION") return "保留 · 谨慎";
  return "否決 · 遮蔽";
}

function voteColor(vote: MagiVote): string {
  if (vote === "APPROVED") return "var(--eu-mint)";
  if (vote === "CAUTION") return "var(--eu-accent)";
  return "var(--eu-alert)";
}

export function SpotRanking({
  data,
  selectedSpot,
  setSelectedSpotId,
}: {
  data: ScanResponse;
  selectedSpot: CandidateSpot;
  setSelectedSpotId: (id: string) => void;
}) {
  return (
    <div
      className="xl:col-span-8 overflow-x-auto"
      style={{
        background: "var(--eu-surface)",
        border: "1.5px solid var(--eu-border)",
      }}
    >
      <div
        className="px-3.5 py-2.5 flex items-center justify-between text-xs"
        style={{
          background: "var(--eu-surface-2)",
          borderBottom: "1px solid var(--eu-border)",
          fontFamily: "var(--eva-mono), monospace",
        }}
      >
        <span className="font-bold flex items-center gap-1.5" style={{ color: "var(--eu-accent)" }}>
          <MapPin className="w-3.5 h-3.5" />
          周边 {data.radiusKm}KM 观星候选点战术排行 // SECTOR RANKING
        </span>
        <span style={{ color: "var(--eu-muted)" }}>共 {data.spots.length} 个采样扇区 · 点击行切换遥测</span>
      </div>

      <table
        className="spot-ranking w-full text-left border-collapse text-xs"
        style={{ fontFamily: "var(--eva-mono), monospace" }}
      >
        <thead>
          <tr
            style={{
              background: "var(--eu-surface-2)",
              borderBottom: "1px solid var(--eu-border)",
              color: "var(--eu-accent)",
            }}
          >
            <th className="px-3 py-2">排名/编号</th>
            <th className="px-3 py-2">真实观测点与车程</th>
            <th className="px-3 py-2">综合分</th>
            <th className="px-3 py-2">EC云量</th>
            <th className="px-3 py-2">ICON云量</th>
            <th className="px-3 py-2">GFS云量</th>
            <th className="px-3 py-2">光害</th>
            <th className="px-3 py-2">海拔</th>
            <th className="px-3 py-2">MAGI决议</th>
          </tr>
        </thead>
        <tbody>
          {data.spots.map((spot, idx) => {
            const isSelected = spot.id === selectedSpot.id;
            const isBest = spot.id === data.bestSpotId;
            return (
              <tr
                key={spot.id}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setSelectedSpotId(spot.id);
                }}
                onClick={() => setSelectedSpotId(spot.id)}
                className="cursor-pointer transition-colors hover:bg-[rgba(240,135,36,0.12)]"
                style={{
                  background: isSelected ? "rgba(240,135,36,0.18)" : "transparent",
                  borderBottom: "1px solid var(--eu-border-soft)",
                }}
              >
                <td className="px-3 py-2 font-bold whitespace-nowrap">
                  <span style={{ color: isBest ? "var(--eu-mint)" : "var(--eu-muted)" }}>#{idx + 1}</span>{" "}
                  <span style={{ color: isBest ? "var(--eu-mint)" : "var(--eu-ink)" }}>{spot.id}</span>
                  {isBest && (
                    <span
                      className="ml-1.5 px-1 py-0.2 text-[10px]"
                      style={{
                        background: "var(--eu-mint)",
                        color: "#060405",
                      }}
                    >
                      BEST
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold">{spot.name}</span>
                    <span
                      className="px-1 py-0.2 text-[10px]"
                      style={{
                        border: "1px solid var(--eu-border-soft)",
                        color: spot.source === "CURATED" ? "var(--eu-mint)" : "var(--eu-accent)",
                      }}
                    >
                      {spot.category}
                    </span>
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                    {spot.distanceKm === 0
                      ? "原点"
                      : `${spot.distanceKm}km · 约${spot.estDriveMin}分钟 · ${spot.accessNote}`}
                  </div>
                </td>
                <td className="px-3 py-2 font-bold whitespace-nowrap">
                  <span
                    style={{
                      color:
                        spot.scores.total >= 75
                          ? "var(--eu-mint)"
                          : spot.scores.total >= 55
                            ? "var(--eu-accent)"
                            : "var(--eu-alert)",
                    }}
                  >
                    {spot.status === "unavailable" ? "—" : spot.scores.total}
                  </span>{" "}
                  <span className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                    {spot.status === "unavailable" ? "" : "(" + spot.grade + ")"}
                  </span>
                </td>
                <td className="px-3 py-2">{pct(spot.ecmwf.nightAvgCloud?.total)}</td>
                <td className="px-3 py-2">{pct(spot.icon.nightAvgCloud?.total)}</td>
                <td className="px-3 py-2">{pct(spot.gfs.nightAvgCloud?.total)}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {spot.lightPollution.source === "ESTIMATED" ? "—" : "约 B" + spot.lightPollution.bortle}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{spot.elevationM ?? "—"}m</td>
                <td
                  className="px-3 py-2 font-bold whitespace-nowrap"
                  style={{ color: voteColor(spot.magiConsensus) }}
                >
                  {voteLabelCn(spot.magiConsensus)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
