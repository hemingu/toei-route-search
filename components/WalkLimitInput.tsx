"use client";

import { useId } from "react";
import type { WalkSettings } from "./settings";

interface Props {
  value: WalkSettings;
  onChange: (v: WalkSettings) => void;
}

function NumberField({
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
}) {
  const id = useId();
  return (
    <div className="num-field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="num-row">
        <input
          id={id}
          type="number"
          className="text-input num"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
          onBlur={() => {
            const n = Number.isFinite(value) ? value : min;
            onChange(Math.min(max, Math.max(min, n)));
          }}
        />
        <span className="unit">{unit}</span>
      </div>
    </div>
  );
}

export default function WalkLimitInput({ value, onChange }: Props) {
  const set = (p: Partial<WalkSettings>) => onChange({ ...value, ...p });
  return (
    <fieldset className="fieldset">
      <legend className="field-label">乗換時の徒歩上限</legend>
      <div className="segmented" role="group" aria-label="徒歩上限の指定方法">
        {(["time", "distance"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={value.type === t}
            className={value.type === t ? "seg on" : "seg"}
            onClick={() => set({ type: t })}
          >
            {t === "time" ? "時間" : "距離"}
          </button>
        ))}
      </div>
      <div className="num-grid">
        {value.type === "time" ? (
          <NumberField label="徒歩乗換の上限" unit="分" min={0} max={25} step={1}
            value={value.timeValue} onChange={(n) => set({ timeValue: n })} />
        ) : (
          <NumberField label="徒歩乗換の上限" unit="m" min={0} max={2000} step={50}
            value={value.distanceValue} onChange={(n) => set({ distanceValue: n })} />
        )}
        <NumberField label="歩く速さ" unit="m/分" min={50} max={120} step={5}
          value={value.walkSpeed} onChange={(n) => set({ walkSpeed: n })} />
        <NumberField label="最寄り停留所までの徒歩" unit="m" min={0} max={2000} step={50}
          value={value.accessLimit} onChange={(n) => set({ accessLimit: n })} />
      </div>
      <p className="hint">0 にすると駅構内の乗換のみ。徒歩の距離は OpenStreetMap の道のりで計算します。</p>
    </fieldset>
  );
}
