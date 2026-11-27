"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type { AddressHit } from "@/lib/address/types";
import type { Place, StationSummary } from "@/lib/types";
import { normalizeText } from "./format";

export interface PlaceValue {
  text: string;
  place: Place | null;
}

export interface StationIndexEntry {
  s: StationSummary;
  n: string;
}

export function buildIndex(stations: StationSummary[]): StationIndexEntry[] {
  return stations.map((s) => ({ s, n: normalizeText(s.name) }));
}

function search(index: StationIndexEntry[], q: string, limit = 8): StationSummary[] {
  const nq = normalizeText(q);
  if (!nq) return [];
  const prefix: StationSummary[] = [];
  const partial: StationSummary[] = [];
  for (const e of index) {
    if (e.n.startsWith(nq)) prefix.push(e.s);
    else if (e.n.includes(nq)) partial.push(e.s);
  }
  const byKind = (a: StationSummary, b: StationSummary) =>
    a.kind === b.kind ? 0 : a.kind === "rail" ? -1 : 1;
  return [...prefix.sort(byKind), ...partial.sort(byKind)].slice(0, limit);
}

/** 候補（駅・停留所 または 住所） */
type Option = { kind: "station"; s: StationSummary } | { kind: "address"; h: AddressHit };

/** 住所の候補を取得する（入力が止まってから 250ms 後、古い応答は捨てる） */
function useAddressHits(text: string, enabled: boolean): AddressHit[] {
  const [state, setState] = useState<{ q: string; hits: AddressHit[] }>({ q: "", hits: [] });
  const q = text.trim();
  const active = enabled && normalizeText(q).length >= 2;
  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/address?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((j: { results?: AddressHit[] }) => setState({ q, hits: j.results ?? [] }))
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, active]);
  return active && state.q === q ? state.hits : [];
}

interface Props {
  label: string;
  value: PlaceValue;
  onChange: (v: PlaceValue) => void;
  index: StationIndexEntry[];
  picking: boolean;
  onPickRequest: () => void;
}

export default function PlaceInput({ label, value, onChange, index, picking, onPickRequest }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [geoError, setGeoError] = useState("");
  const [locating, setLocating] = useState(false);

  const stations = useMemo(
    () => (value.place ? [] : search(index, value.text, 6)),
    [index, value.text, value.place],
  );
  const addresses = useAddressHits(value.text, !value.place);
  const candidates: Option[] = useMemo(
    () => [
      ...stations.map((s) => ({ kind: "station" as const, s })),
      ...addresses.slice(0, 5).map((h) => ({ kind: "address" as const, h })),
    ],
    [stations, addresses],
  );
  const showList = open && candidates.length > 0;

  const choose = (o: Option) => {
    if (o.kind === "station") {
      onChange({ text: o.s.name, place: { type: "station", key: o.s.key, name: o.s.name } });
    } else {
      onChange({ text: o.h.label, place: { type: "point", lat: o.h.lat, lon: o.h.lon, name: o.h.label } });
    }
    setOpen(false);
    setActive(-1);
  };

  const locate = () => {
    setGeoError("");
    if (!navigator.geolocation) {
      setGeoError("このブラウザでは現在地を取得できません");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onChange({
          text: "現在地",
          place: { type: "point", lat: pos.coords.latitude, lon: pos.coords.longitude, name: "現在地" },
        });
      },
      () => {
        setLocating(false);
        setGeoError("現在地を取得できませんでした（位置情報の許可を確認してください）");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <div className="place">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="place-box">
        <input
          id={id}
          type="text"
          className="text-input"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          placeholder="駅名・バス停名・住所"
          value={value.text}
          onChange={(e) => {
            onChange({ text: e.target.value, place: null });
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (!showList) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => (a + 1) % candidates.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => (a <= 0 ? candidates.length - 1 : a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(candidates[active >= 0 ? active : 0]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {showList && (
          <ul id={listId} role="listbox" className="suggest">
            {candidates.map((o, i) => (
              <li
                key={o.kind === "station" ? o.s.key : "addr:" + o.h.label}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "suggest-item active" : "suggest-item"}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
              >
                {o.kind === "station" ? (
                  <>
                    <span className="suggest-name">{o.s.name}</span>
                    <span className={`kind-badge ${o.s.kind}`}>{o.s.kind === "rail" ? "駅" : "バス停"}</span>
                    <span className="suggest-detail">{o.s.detail}</span>
                  </>
                ) : (
                  <>
                    <span className="suggest-name">{o.h.label}</span>
                    <span className="kind-badge address">住所</span>
                    <span className="suggest-detail">{o.h.level === "block" ? "街区" : "町丁目の代表地点"}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="place-actions">
        <button type="button" className="btn small" onClick={locate} disabled={locating}>
          {locating ? "取得中…" : "現在地"}
        </button>
        <button
          type="button"
          className={picking ? "btn small primary" : "btn small"}
          aria-pressed={picking}
          onClick={onPickRequest}
        >
          {picking ? "地図をクリック…" : "地図で指定"}
        </button>
        {value.place?.type === "point" && <span className="hint">地点指定：{value.place.name}</span>}
      </div>
      {geoError && (
        <p className="msg error" role="alert">
          {geoError}
        </p>
      )}
    </div>
  );
}
