import { MapPin } from "lucide-react";
import { pct } from "./NightPlan";
import { tripLabels } from "@/lib/recommendation";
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
    <div className="eva-card xl:col-span-8 overflow-x-auto">
      <div className="eva-card-head">
        <span className="eva-card-title">
          <MapPin className="w-3.5 h-3.5" />
          周边 {data.radiusKm}KM 观星候选点战术排行 // SECTOR RANKING
        </span>
        <span className="eva-card-note">共 {data.spots.length} 个采样扇区 · 点击行切换遥测</span>
      </div>

      <p className="px-3 py-2 text-xs">
        优先列出可原地拍摄或值得前往的机位，再列出仅推荐拍摄、短窗和可尝试的机位。同档先按时长折算，
        {data.mode === "darksky"
          ? "不扣车程分"
          : "单程每 30 分钟减 " + (data.mode === "nearby" ? 6 : 2) + " 排序分"}
        ，不改变拍摄质量。
      </p>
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
            <th className="px-3 py-2">目标 / 拍摄质量</th>
            <th className="px-3 py-2">EC云量</th>
            <th className="px-3 py-2">{selectedSpot.aifs.referenceOnly ? "AIFS（参考）" : "AIFS(AI)"}</th>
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
                className="eva-row"
                data-selected={isSelected}
                style={{ borderBottom: "1px solid var(--eu-border-soft)" }}
              >
                <td className="px-3 py-2 font-bold whitespace-nowrap">
                  <span style={{ color: isBest ? "var(--eu-mint)" : "var(--eu-muted)" }}>#{idx + 1}</span>{" "}
                  <span style={{ color: isBest ? "var(--eu-mint)" : "var(--eu-ink)" }}>{spot.id}</span>
                  {isBest && (
                    <span
                      className="ml-1.5 px-1 py-0.5 text-[10px]"
                      style={{
                        background: "var(--eu-mint)",
                        color: "var(--eu-accent-ink)",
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
                      className="px-1 py-0.5 text-[10px]"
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
                        spot.tier === "recommended"
                          ? "var(--eu-mint)"
                          : (spot.scores.total ?? 0) >= 55
                            ? "var(--eu-accent)"
                            : "var(--eu-alert)",
                    }}
                  >
                    {spot.status === "unavailable" ? "—" : spot.scores.total}
                  </span>{" "}
                  <span className="text-[10px]" style={{ color: "var(--eu-muted)" }}>
                    {spot.status === "unavailable" ? "" : "(" + spot.grade + ")"}
                    <span className="block text-[10px]">
                      {spot.target} · 拍摄{spot.observationTag} · 可信度 {spot.forecastConfidence ?? "—"}
                      <span className="block">
                        {spot.potential && `潜力达成 ${spot.potential.attainmentPct}% · `}
                        {tripLabels[spot.trip.status]}
                      </span>
                      {!!spot.windows[0]?.shortfallMinutes && (
                        <span className="block">
                          缺 {spot.windows[0].shortfallMinutes} 分钟 · 折算{" "}
                          {spot.windows[0].rankingQuality.toFixed(1)} 分
                        </span>
                      )}
                    </span>
                  </span>
                </td>
                <td className="px-3 py-2">{pct(spot.ecmwf.nightAvgCloud?.total)}</td>
                <td className="px-3 py-2">{pct(spot.aifs.nightAvgCloud?.total)}</td>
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
