import type { Mode, SearchMode } from "@/lib/types";
import { ALL_MODES } from "@/lib/types";

export interface WalkSettings {
  type: "time" | "distance";
  timeValue: number;
  distanceValue: number;
  walkSpeed: number;
  accessLimit: number;
}

export interface Settings {
  timeType: "depart" | "arrive";
  mode: SearchMode;
  modes: Mode[];
  walk: WalkSettings;
  realtime: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  timeType: "depart",
  mode: "fastest",
  modes: [...ALL_MODES],
  walk: { type: "time", timeValue: 5, distanceValue: 400, walkSpeed: 80, accessLimit: 1000 },
  realtime: true,
};

const KEY = "toei-route-search:settings:v1";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return sanitize(JSON.parse(raw));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できなくても動作に影響しない */
  }
}

const num = (v: unknown, min: number, max: number, def: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;

export function sanitize(raw: unknown): Settings {
  const r = (raw ?? {}) as Partial<Settings> & { walk?: Partial<WalkSettings> };
  const w: Partial<WalkSettings> = r.walk ?? {};
  const modes = Array.isArray(r.modes) ? r.modes.filter((m): m is Mode => ALL_MODES.includes(m as Mode)) : [];
  const d = DEFAULT_SETTINGS;
  return {
    timeType: r.timeType === "arrive" ? "arrive" : "depart",
    mode: r.mode === "fewest_transfers" ? "fewest_transfers" : "fastest",
    modes: modes.length ? modes : [...d.modes],
    walk: {
      type: w.type === "distance" ? "distance" : "time",
      timeValue: num(w.timeValue, 0, 25, d.walk.timeValue),
      distanceValue: num(w.distanceValue, 0, 2000, d.walk.distanceValue),
      walkSpeed: num(w.walkSpeed, 50, 120, d.walk.walkSpeed),
      accessLimit: num(w.accessLimit, 0, 2000, d.walk.accessLimit),
    },
    realtime: r.realtime !== false,
  };
}
