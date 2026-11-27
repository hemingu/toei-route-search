"use client";

import type { Mode } from "@/lib/types";
import { ALL_MODES, MODE_LABELS } from "@/lib/types";

interface Props {
  value: Mode[];
  onChange: (v: Mode[]) => void;
}

export default function ModeSelector({ value, onChange }: Props) {
  const toggle = (m: Mode) => {
    if (value.includes(m)) {
      if (value.length === 1) return; // 最低 1 つは必須
      onChange(value.filter((x) => x !== m));
    } else {
      onChange(ALL_MODES.filter((x) => x === m || value.includes(x)));
    }
  };
  return (
    <fieldset className="fieldset">
      <legend className="field-label">使う交通機関（1つ以上）</legend>
      <div className="checks">
        {ALL_MODES.map((m) => (
          <label key={m} className="check">
            <input
              type="checkbox"
              checked={value.includes(m)}
              onChange={() => toggle(m)}
              disabled={value.length === 1 && value.includes(m)}
            />
            <span>{MODE_LABELS[m]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
