import { useRef, useState } from "react";
import { minimumRecommendedMinutes } from "@/lib/scoring";
import { defaultProfile, profiles } from "@/lib/profiles";
import type { PlanningOptions, TargetMode } from "@/lib/types";

export function PlanningControls({
  mode,
  planning,
  onChange,
}: {
  mode: TargetMode;
  planning: PlanningOptions;
  onChange: (value: PlanningOptions) => void;
}) {
  const [desired, setDesired] = useState(planning.desiredMinutes?.toString() ?? "");
  const [setup, setSetup] = useState(String(planning.setupMinutes));
  const setupField = useRef<HTMLInputElement>(null);
  const defaultMinutes = profiles[defaultProfile(mode)].minutes;
  const { durationMode } = planning;
  const minutes = planning.desiredMinutes ?? defaultMinutes;
  const minimum = minimumRecommendedMinutes(minutes, durationMode);
  function apply(value = desired, policy = durationMode) {
    onChange({
      desiredMinutes: value ? Number(value) : undefined,
      setupMinutes: Number(setup),
      durationMode: policy,
    });
  }
  return (
    <form
      className="flex flex-wrap items-center gap-2 text-xs min-w-0"
      aria-label="拍摄时间设置"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <div className="eva-seg flex-wrap" role="group" aria-label="拍摄时长快捷选择">
        <span className="eva-seg-label">拍摄时长</span>
        {["", "30", "60", "90", "120", "180"].map((value) => (
          <button
            type="button"
            className="eva-seg-btn"
            key={value}
            aria-label={value ? value + " 分钟" : "恢复默认时长"}
            aria-pressed={desired === value}
            data-active={desired === value}
            onClick={() => {
              if (!setupField.current?.reportValidity()) return;
              setDesired(value);
              apply(value);
            }}
          >
            {value || "默认 " + defaultMinutes}
          </button>
        ))}
      </div>
      <div className="eva-seg" role="group" aria-label="时长要求">
        {(["flexible", "strict"] as const).map((policy) => (
          <button
            key={policy}
            type="button"
            className="eva-seg-btn"
            data-tone="mint"
            aria-pressed={durationMode === policy}
            data-active={durationMode === policy}
            onClick={(e) => {
              if (e.currentTarget.form?.reportValidity()) apply(desired, policy);
            }}
          >
            {policy === "flexible" ? "弹性时长" : "严格满足"}
          </button>
        ))}
      </div>
      <label>
        期望拍摄{" "}
        <input
          className="eva-input"
          style={{ width: 90, paddingLeft: 8 }}
          name="desired"
          type="number"
          min={30}
          max={1440}
          value={desired}
          onChange={(e) => setDesired(e.target.value)}
          placeholder={"默认 " + defaultMinutes}
        />{" "}
        分钟
      </label>
      <label>
        抵达后准备{" "}
        <input
          className="eva-input"
          style={{ width: 70, paddingLeft: 8 }}
          name="setup"
          ref={setupField}
          type="number"
          min={0}
          max={1440}
          value={setup}
          onChange={(e) => setSetup(e.target.value)}
          required
        />{" "}
        分钟
      </label>
      <button type="submit" className="eva-btn">
        应用时长
      </button>
      <span style={{ color: "var(--eu-muted)" }}>
        {durationMode === "strict"
          ? "仅推荐满 " + minutes + " 分钟的窗口"
          : "至少 " + minimum + " 分钟可推荐（期望的 75%，最低 30 分钟）"}
      </span>
    </form>
  );
}
