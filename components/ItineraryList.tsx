"use client";

import { useState } from "react";
import type { Itinerary, Leg, WalkLeg } from "@/lib/types";
import { fmtDistance, fmtDuration, fmtTime } from "./format";

const WALK_KIND_LABEL: Record<WalkLeg["kind"], string> = {
  station: "駅構内乗換",
  transfer: "徒歩乗換",
  access: "出発地から",
  egress: "目的地まで",
};

function LegView({ leg }: { leg: Leg }) {
  const [open, setOpen] = useState(false);
  if (leg.type === "walk") {
    const min = Math.max(1, Math.round((leg.arrival - leg.departure) / 60));
    return (
      <li className="leg walk">
        <div className="leg-head">
          <span className="walk-icon" aria-hidden="true">
            🚶
          </span>
          <span className="walk-kind">{WALK_KIND_LABEL[leg.kind]}</span>
          <span>
            徒歩 約{min}分（約{Math.round(leg.distance)}m）
          </span>
        </div>
        <div className="leg-sub">
          {leg.from.name} → {leg.to.name}
        </div>
      </li>
    );
  }
  const mids = leg.stops.slice(1, -1);
  const delay = leg.delay ?? 0;
  const delayed = delay >= 60;
  const delayMin = Math.round(delay / 60);
  const timeView = (t: number) =>
    delayed ? (
      <span className="t">
        <s className="sched" aria-label={`定刻 ${fmtTime(t - delay)}`}>{fmtTime(t - delay)}</s>{" "}
        <span className="rt-time">{fmtTime(t)}</span>
      </span>
    ) : (
      <span className="t">{fmtTime(t)}</span>
    );
  return (
    <li className="leg transit" style={{ borderLeftColor: leg.color }}>
      <div className="leg-head">
        <span className="line-badge" style={{ background: leg.color, color: leg.textColor }}>
          {leg.routeName}
        </span>
        {leg.headsign && <span className="headsign">{leg.headsign}行</span>}
        {delayed && (
          <span className="delay-badge">
            <span aria-hidden="true">⏱ </span>約{delayMin}分遅れ{leg.delaySource === "bus" ? "（推定）" : ""}
          </span>
        )}
      </div>
      <div className="leg-stop">
        {timeView(leg.departure)}
        <span>{leg.from.name}</span>
      </div>
      {mids.length > 0 ? (
        <div className="leg-mid">
          <button
            type="button"
            className="link-btn"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "▼" : "▶"} {mids.length + 1}区間（途中 {mids.length} 停留所）
          </button>
          {open && (
            <ul className="mid-list">
              {mids.map((s, i) => (
                <li key={i}>
                  <span className="t">{fmtTime(s.arrival)}</span>
                  <span>{s.name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="leg-mid muted">1区間</div>
      )}
      <div className="leg-stop">
        {timeView(leg.arrival)}
        <span>{leg.to.name}</span>
      </div>
    </li>
  );
}

interface Props {
  itineraries: Itinerary[];
  selected: number;
  onSelect: (i: number) => void;
}

export default function ItineraryList({ itineraries, selected, onSelect }: Props) {
  return (
    <ol className="itins">
      {itineraries.map((it, i) => {
        const isSel = i === selected;
        const walkMin = Math.round(
          it.legs.reduce((s, l) => (l.type === "walk" ? s + (l.arrival - l.departure) : s), 0) / 60,
        );
        return (
          <li key={i} className={isSel ? "itin selected" : "itin"}>
            <button
              type="button"
              className="itin-head"
              aria-expanded={isSel}
              onClick={() => onSelect(i)}
            >
              <span className="itin-times">
                {fmtTime(it.departure)} → {fmtTime(it.arrival)}
              </span>
              <span className="itin-dur">{fmtDuration(it.duration)}</span>
              <span className="itin-meta">
                <span>乗換{it.transfers}回</span>
                <span>
                  徒歩 約{walkMin}分（{fmtDistance(it.walkDistance)}）
                </span>
              </span>
              {it.legs.some((l) => l.type === "transit" && (l.delay ?? 0) >= 60) && (
                <span className="delay-badge small">遅延あり</span>
              )}
              <span className="itin-badges" aria-hidden="true">
                {it.legs
                  .filter((l) => l.type === "transit")
                  .map((l, k) =>
                    l.type === "transit" ? (
                      <span key={k} className="dot" style={{ background: l.color }} />
                    ) : null,
                  )}
              </span>
            </button>
            {isSel && (
              <ol className="legs">
                {it.legs.map((l, k) => (
                  <LegView key={k} leg={l} />
                ))}
              </ol>
            )}
          </li>
        );
      })}
    </ol>
  );
}
