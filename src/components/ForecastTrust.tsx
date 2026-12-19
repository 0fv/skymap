import type { CandidateSpot } from "@/lib/types";

const states = {
  fresh: "正常",
  unknown: "发布时间未知",
  stale: "更新延迟",
  offline: "未取到预报",
};

const tone = (score: number | null) =>
  score === null
    ? "var(--eu-muted)"
    : score >= 80
      ? "var(--eu-mint)"
      : score >= 60
        ? "var(--eu-accent)"
        : "var(--eu-alert)";

export function ForecastTrust({
  spot,
  format,
}: {
  spot: CandidateSpot;
  format: (v: string | null, date?: boolean) => string;
}) {
  const models = [spot.ecmwf, spot.aifs, spot.icon, spot.gfs];
  const worst = spot.timeline.find((s) => s.start === spot.worstDisagreement);
  const gaps = spot.timeline.filter((s) => s.quality.missing.length);
  const flags = models.filter(
    (m) => !m.available || m.timing.freshness !== "fresh" || (m.summary?.coveragePct ?? 0) < 100,
  );
  const rain = (v: number | null) => (v === null ? "缺报" : Math.round(v) + "%");
  const main = spot.windows.find((w) => w.start === spot.recommendedStart && w.end === spot.recommendedEnd);
  const forecastTime = models
    .map((m) => m.timing.fetchedAt)
    .filter((v): v is string => v !== null)
    .sort()[0];
  return (
    <div
      className="space-y-2 p-3"
      style={{ background: "var(--eu-surface-2)", border: "1px solid var(--eu-border-soft)" }}
    >
      <div className="flex flex-wrap gap-x-5 gap-y-1 items-center">
        <b style={{ color: tone(spot.forecastConfidence) }}>
          {main ? "推荐窗口" : "整晚"}预报可信度{" "}
          {spot.forecastConfidence == null ? "—" : spot.forecastConfidence + "/100"}
        </b>
        <span>
          整晚评分 {spot.nightScore ?? "—"} · 最高降水 {rain(spot.atmosphere.precipProbPct)}
        </span>
        {forecastTime && <span>预报取数 {format(forecastTime, true)} · 当地时间</span>}
      </div>
      {spot.windows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-center" aria-label="可观测窗口与降水风险">
            <thead>
              <tr>
                <th>观测窗口</th>
                <td>评分</td>
                <td>可信度</td>
                <td>有效模型</td>
                <td>拍摄降水</td>
                {spot.estDriveMin > 0 && (
                  <>
                    <td>出发降水</td>
                    <td>车程两端最高</td>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {spot.windows.map((w) => (
                <tr key={w.start + w.end}>
                  <th className="text-left">
                    {w === main ? "★ " : ""}
                    {format(w.start)}–{format(w.end)} {w.moonFree && "无月"}
                  </th>
                  <td>{w.score}</td>
                  <td style={{ color: tone(w.confidence) }}>{w.confidence}/100</td>
                  <td>{w.modelCount}/4</td>
                  <td>{rain(w.rain)}</td>
                  {spot.estDriveMin > 0 && (
                    <>
                      <td>{rain(w.departureRain)}</td>
                      <td
                        style={{
                          color: w.travelRain === null || w.travelRain >= 40 ? "var(--eu-alert)" : undefined,
                        }}
                      >
                        {rain(w.travelRain)}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {main && spot.estDriveMin > 0 && (
        <div
          style={{
            color: main.travelRain === null || main.travelRain >= 40 ? "var(--eu-accent)" : "var(--eu-muted)",
          }}
        >
          {main.travelRain === null
            ? "行车时段降水资料不全。"
            : main.travelRain >= 40
              ? "行车时段有降水风险。"
              : ""}
          车程降水仅参考出发地和机位，途中天气需另行核对。
        </div>
      )}
      {worst && (
        <div>
          模型分歧最大 · {format(worst.start)}–{format(worst.end)} · 云量相差{" "}
          {worst.quality.cloudSpread ?? "—"}，降水概率相差 {worst.quality.rainSpread ?? "—"} 个百分点
        </div>
      )}
      {!!flags.length && (
        <div style={{ color: "var(--eu-accent)" }}>
          {flags
            .map(
              (m) =>
                `${m.model.toUpperCase()} ${!m.available ? "云量不足" : states[m.timing.freshness]}${(m.summary?.coveragePct ?? 0) < 100 ? " · 覆盖 " + (m.summary?.coveragePct ?? 0) + "%" : ""}`,
            )
            .join("　")}
        </div>
      )}
      <details>
        <summary className="cursor-pointer">
          模型更新时间与可信度依据{gaps.length > 0 ? ` · ${gaps.length} 个时段资料不足，已排除` : ""}
        </summary>
        <div className="mt-2 space-y-2">
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-center" aria-label="预报来源和时效">
              <thead>
                <tr>
                  <th>模型</th>
                  <td>起报</td>
                  <td>上游发布</td>
                  <td>取数</td>
                  <td>缓存年龄</td>
                  <td>覆盖</td>
                  <td>状态</td>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={m.model}>
                    <th>
                      {m.model.toUpperCase()}
                      {["icon", "gfs"].includes(m.model) ? "*" : ""}
                    </th>
                    <td>{format(m.timing.runAt, true)}</td>
                    <td>{format(m.timing.publishedAt, true)}</td>
                    <td>{format(m.timing.fetchedAt, true)}</td>
                    <td>{m.timing.cacheAgeMinutes == null ? "—" : m.timing.cacheAgeMinutes + " 分钟"}</td>
                    <td>{m.summary?.coveragePct ?? 0}%</td>
                    <td>{states[m.timing.freshness]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            * ICON、GFS 组合预报参考全球主模型。时间取自
            Open-Meteo，表示取数时可见的最新批次。缓存年龄按扫描时计算，天气缓存 15
            分钟。超过两个更新周期的模型不计入有效票。
          </p>
          <p>
            可信度是经验分，不能当作晴天概率。按提前量 0–24、24–48、48–72、72 小时以上分别扣 0、7、14、22
            分，另考虑有效模型数、云雨分歧、时效和缺报。窗口按时长加权，低于 40 分的时段不推荐。
          </p>
          {gaps.map((s) => (
            <div key={s.start}>
              {format(s.start)}–{format(s.end)} · 缺少{s.quality.missing.join("、")}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
