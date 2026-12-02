"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Itinerary, Leg, TransitLeg, VehiclePosition, WalkLeg } from "@/lib/types";
import { fmtDistance, fmtDuration, fmtTime } from "./format";
import type { VehicleState } from "./useVehicles";
import { VEHICLE_ICON } from "./vehicleIcon";

const WALK_KIND_LABEL: Record<WalkLeg["kind"], string> = {
  station: "駅構内乗換",
  transfer: "徒歩乗換",
  access: "出発地から",
  egress: "目的地まで",
};

/** 乗車停留所より前の停留所の一覧に、車両の現在位置を重ねて表示する */
function VehicleView({ leg, vehicle, state }: { leg: TransitLeg; vehicle: VehiclePosition | null; state: VehicleState }) {
  const before = leg.before ?? [];
  const board = before.length; // 乗車停留所のパターン内の位置
  const alight = board + leg.stops.length - 1;
  const names = [...before.map((b) => b.name), ...leg.stops.map((s) => s.name)];
  const icon = VEHICLE_ICON[leg.mode];
  // 車両が乗車停留所より手前にいる（乗車停留所に向かっている）か
  const approaching = !!vehicle && (vehicle.pos < board || (vehicle.pos === board && !vehicle.stopped));
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const markRef = useRef<HTMLLIElement>(null);
  // 現在位置が見えるように一覧の中だけをスクロールする（ページ全体は動かさない）
  useEffect(() => {
    const ol = listRef.current, m = markRef.current;
    if (open && ol && m) ol.scrollTop = Math.max(0, m.offsetTop - ol.clientHeight / 2);
  }, [open, vehicle?.pos, vehicle?.stopped]);

  let status: string;
  if (!vehicle) {
    if (state.updatedAt === null && !state.error) status = "現在位置を取得中…";
    else if (state.updatedAt === null) status = "現在位置を取得できませんでした";
    else status = "現在位置の情報なし（まだ走り始めていない便など）";
  } else {
    const at = names[vehicle.pos] ?? "";
    const where = vehicle.stopped ? `${at}に停車中` : `${names[vehicle.pos - 1] ?? ""} → ${at} を走行中`;
    if (vehicle.pos === board && vehicle.stopped) status = `乗車停留所（${at}）に停車中`;
    else if (approaching) status = where;
    else if (vehicle.pos <= alight) status = `乗車停留所を通過済み（${where}）`;
    else status = `降車停留所を通過済み（${where}）`;
  }

  const rows: ReactNode[] = [];
  for (let i = 0; i <= board; i++) {
    const isBoard = i === board;
    const name = isBoard ? leg.from.name : before[i].name;
    const t = isBoard ? leg.departure : before[i].departure;
    if (vehicle && approaching && !vehicle.stopped && vehicle.pos === i) {
      rows.push(
        <li key={`m${i}`} ref={markRef} className="vpos moving">
          <span className="t" />
          <span>
            <span aria-hidden="true">{icon} </span>走行中
          </span>
        </li>,
      );
    }
    const here = !!vehicle && vehicle.stopped && vehicle.pos === i;
    rows.push(
      <li key={i} ref={here ? markRef : undefined} className={[isBoard ? "vboard" : "", here ? "vpos" : ""].join(" ").trim()}>
        <span className="t">{fmtTime(t)}</span>
        <span>
          {here && <span aria-hidden="true">{icon} </span>}
          {name}
          {isBoard && <span className="vtag">乗車</span>}
          {here && <span className="vtag here">停車中</span>}
        </span>
      </li>,
    );
  }

  return (
    <div className="leg-rt">
      <div className="rt-status">
        <span aria-hidden="true">{icon} </span>
        {status}
        {vehicle?.source === "train" && <span className="rt-approx">（駅単位の情報からのおおよその位置）</span>}
      </div>
      {board > 0 && (
        <>
          <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "▼" : "▶"} 乗車前の停留所（{board}）
          </button>
          {open && (
            <ol className="before-list" ref={listRef}>
              {rows}
            </ol>
          )}
        </>
      )}
    </div>
  );
}

/** 前後の便：乗車停留所から降車停留所まで乗り換えずに行ける便（系統・路線を問わない） */
function AlternativesView({ leg }: { leg: TransitLeg }) {
  const [open, setOpen] = useState(false);
  const alts = leg.alternatives ?? [];
  const others = alts.filter((a) => !a.current).length;
  if (others === 0) return null;
  return (
    <div className="leg-alts">
      <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "▼" : "▶"} 前後の便（{leg.from.name} → {leg.to.name}）
      </button>
      {open && (
        <ol className="alt-list">
          {alts.map((a) => {
            const delayed = (a.delay ?? 0) >= 60;
            const notes: string[] = [];
            if (a.from !== leg.from.name) notes.push(`${a.from}から`);
            if (a.to !== leg.to.name) notes.push(`${a.to}まで`);
            return (
              <li key={a.tripId} className={a.current ? "current" : undefined}>
                <span className="alt-time">
                  {fmtTime(a.departure)}→{fmtTime(a.arrival)}
                </span>
                <span className="alt-body">
                  <span className="line-badge small" style={{ background: a.color, color: a.textColor }}>
                    {a.routeName}
                  </span>
                  {a.headsign && <span>{a.headsign}行</span>}
                  {notes.length > 0 && <span className="muted">（{notes.join("、")}）</span>}
                  {delayed && <span className="delay-badge">約{Math.round((a.delay ?? 0) / 60)}分遅れ</span>}
                  {a.current && <span className="vtag">この便</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function LegView({ leg, vehicles }: { leg: Leg; vehicles: VehicleState | null }) {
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
          <span className="walk-times">
            {fmtTime(leg.departure)}→{fmtTime(leg.arrival)}
          </span>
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
      <AlternativesView leg={leg} />
      {vehicles && <VehicleView leg={leg} vehicle={vehicles.byTrip.get(leg.tripId) ?? null} state={vehicles} />}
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
  /** 選んだ経路の車両位置（リアルタイム反映時のみ） */
  vehicles: VehicleState | null;
}

export default function ItineraryList({ itineraries, selected, onSelect, vehicles }: Props) {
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
                <li className="leg-end">
                  <span className="t">{fmtTime(it.departure)}</span>
                  <span>
                    <span className="end-tag">出発</span>
                    {it.legs[0]?.from.name}
                  </span>
                </li>
                {it.legs.map((l, k) => (
                  <LegView key={k} leg={l} vehicles={vehicles} />
                ))}
                <li className="leg-end">
                  <span className="t">{fmtTime(it.arrival)}</span>
                  <span>
                    <span className="end-tag">到着</span>
                    {it.legs[it.legs.length - 1]?.to.name}
                  </span>
                </li>
              </ol>
            )}
          </li>
        );
      })}
    </ol>
  );
}
