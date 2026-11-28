"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Itinerary, Mode, Place, SearchRequest, SearchResponse, StationSummary } from "@/lib/types";
import { ALL_MODES, SEARCH_MODE_LABELS } from "@/lib/types";
import type { SearchMode } from "@/lib/types";
import PlaceInput, { buildIndex, type PlaceValue } from "./PlaceInput";
import ModeSelector from "./ModeSelector";
import WalkLimitInput from "./WalkLimitInput";
import ItineraryList from "./ItineraryList";
import RealtimeStatus from "./RealtimeStatus";
import { useVehicles } from "./useVehicles";
import { nowJst } from "./format";
import { DEFAULT_SETTINGS, loadSettings, sanitize, saveSettings, type Settings } from "./settings";
import { MOCK_RESPONSE } from "./mockData";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="map-container map-loading">地図を読み込み中…</div>,
});

const EMPTY: PlaceValue = { text: "", place: null };

function placeToParams(p: PlaceValue, k: "f" | "t", q: URLSearchParams) {
  const pl = p.place;
  if (!pl) return;
  if (pl.type === "station") {
    q.set(`${k}k`, pl.key);
    q.set(`${k}n`, pl.name);
  } else {
    q.set(`${k}lat`, String(pl.lat));
    q.set(`${k}lon`, String(pl.lon));
    q.set(`${k}n`, pl.name);
  }
}

function placeFromParams(k: "f" | "t", q: URLSearchParams): PlaceValue {
  const name = q.get(`${k}n`) ?? "";
  const key = q.get(`${k}k`);
  if (key && name) return { text: name, place: { type: "station", key, name } };
  const lat = Number(q.get(`${k}lat`));
  const lon = Number(q.get(`${k}lon`));
  if (q.has(`${k}lat`) && Number.isFinite(lat) && Number.isFinite(lon)) {
    const n = name || "地図で指定した地点";
    return { text: n, place: { type: "point", lat, lon, name: n } };
  }
  return EMPTY;
}

export default function SearchApp() {
  const [from, setFrom] = useState<PlaceValue>(EMPTY);
  const [to, setTo] = useState<PlaceValue>(EMPTY);
  // 日時は datetime-local の値（"YYYY-MM-DDTHH:MM"）で持ち、検索時に日付と時刻へ分ける
  const [dateTime, setDateTime] = useState("");
  const [date, time] = dateTime ? dateTime.split("T") : ["", ""];
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [stations, setStations] = useState<StationSummary[]>([]);
  const [picking, setPicking] = useState<"from" | "to" | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [selected, setSelected] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const mock = useRef(false);
  const autoSearched = useRef(false);

  // 初期化：使う交通機関・徒歩の上限・リアルタイム反映はブラウザの保存値だけを使う。
  // URL（共有リンク）には出発地・目的地・日時・出発/到着・検索タイプだけを載せ、保存値を上書きしない。
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    mock.current = q.get("mock") === "1";
    const base = loadSettings();
    const merged = sanitize({ ...base, timeType: q.get("tt") ?? base.timeType, mode: q.get("m") ?? base.mode });
    const now = nowJst();
    setSettings(merged);
    const d = q.get("d");
    const t = q.get("t");
    const validUrlDate = d && t && /^\d{4}-\d{2}-\d{2}$/.test(d) && /^\d{1,2}:\d{2}$/.test(t);
    setDateTime(validUrlDate ? `${d}T${t.padStart(5, "0")}` : `${now.date}T${now.time}`);
    setFrom(placeFromParams("f", q));
    setTo(placeFromParams("t", q));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) saveSettings(settings);
  }, [settings, hydrated]);

  // 駅一覧の読み込み
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let res = await fetch("/stations.json");
        if (!res.ok) res = await fetch("/stations.sample.json");
        if (!res.ok) return;
        const data = (await res.json()) as StationSummary[];
        if (!cancelled) setStations(data);
      } catch {
        /* 候補が出ないだけで検索は可能 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const index = useMemo(() => buildIndex(stations), [stations]);
  const stationMap = useMemo(() => new Map(stations.map((s) => [s.key, s])), [stations]);

  const coordOf = useCallback(
    (p: Place | null) => {
      if (!p) return null;
      if (p.type === "point") return { lat: p.lat, lon: p.lon };
      const s = stationMap.get(p.key);
      return s ? { lat: s.lat, lon: s.lon } : null;
    },
    [stationMap],
  );
  const fromCoord = useMemo(() => coordOf(from.place), [coordOf, from.place]);
  const toCoord = useMemo(() => coordOf(to.place), [coordOf, to.place]);

  const walkValue = settings.walk.type === "time" ? settings.walk.timeValue : settings.walk.distanceValue;
  const walkValid =
    Number.isFinite(walkValue) &&
    Number.isFinite(settings.walk.walkSpeed) &&
    Number.isFinite(settings.walk.accessLimit);

  const runSearch = useCallback(
    async (f: PlaceValue, t: PlaceValue, d: string, tm: string, s: Settings) => {
      setError("");
      setResult(null);
      setSelected(0);
      if (mock.current) {
        setLoading(true);
        await new Promise((r) => setTimeout(r, 500));
        setResult(MOCK_RESPONSE);
        setLoading(false);
        return;
      }
      if (!f.place || !t.place) {
        setError("出発地と目的地を候補から選ぶか、「現在地」「地図で指定」で設定してください。");
        return;
      }
      if (!d || !tm) {
        setError("日時を入力してください。");
        return;
      }
      const w = s.walk;
      const body: SearchRequest = {
        from: f.place,
        to: t.place,
        date: d,
        time: tm,
        timeType: s.timeType,
        mode: s.mode,
        modes: s.modes,
        walkLimit: { type: w.type, value: w.type === "time" ? w.timeValue : w.distanceValue },
        walkSpeed: w.walkSpeed,
        accessLimit: w.accessLimit,
        realtime: s.realtime,
      };

      // 共有用に URL へ反映
      try {
        const q = new URLSearchParams();
        placeToParams(f, "f", q);
        placeToParams(t, "t", q);
        q.set("d", d);
        q.set("t", tm);
        q.set("tt", s.timeType);
        q.set("m", s.mode);
        if (mock.current) q.set("mock", "1");
        window.history.replaceState(null, "", `?${q.toString()}`);
      } catch {
        /* 無視 */
      }

      setLoading(true);
      try {
        const res = await fetch("/api/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = (await res.json().catch(() => null)) as (SearchResponse & { error?: string }) | null;
        if (!res.ok || !data || data.error) {
          setError(data?.error ?? `検索に失敗しました（HTTP ${res.status}）`);
          return;
        }
        setResult(data);
      } catch {
        setError("通信に失敗しました。時間をおいてもう一度お試しください。");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // URL に出発地・目的地があれば初回に自動検索
  useEffect(() => {
    if (!hydrated || autoSearched.current) return;
    autoSearched.current = true;
    if (from.place && to.place) void runSearch(from, to, date, time, settings);
  }, [hydrated, from, to, date, time, settings, runSearch]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkValid) {
      setError("数値の入力を確認してください。");
      return;
    }
    void runSearch(from, to, date, time, settings);
  };

  // 入力と結果を消して初期状態に戻す（使う交通機関・徒歩の上限などの保存設定はそのまま）
  const clearAll = () => {
    const n = nowJst();
    setFrom(EMPTY);
    setTo(EMPTY);
    setDateTime(`${n.date}T${n.time}`);
    setPicking(null);
    setError("");
    setResult(null);
    setSelected(0);
    try {
      window.history.replaceState(null, "", mock.current ? "/?mock=1" : "/");
    } catch {
      /* 無視 */
    }
  };

  const swap = () => {
    setFrom(to);
    setTo(from);
  };

  const onPick = useCallback(
    (lat: number, lon: number) => {
      const name = "地図で指定した地点";
      const v: PlaceValue = { text: name, place: { type: "point", lat, lon, name } };
      if (picking === "from") setFrom(v);
      else if (picking === "to") setTo(v);
      setPicking(null);
    },
    [picking],
  );

  const itineraries: Itinerary[] = result?.itineraries ?? [];
  const current = itineraries[selected] ?? null;
  const vehicles = useVehicles(current, !loading && result?.realtime?.status === "applied");
  const setS = (p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p }));

  return (
    <div className="app">
      <div className="side">
        <form className="panel form" onSubmit={onSubmit}>
          <h1 className="title">都営ルート検索<span>（非公式）</span></h1>
          <p className="lead">都営地下鉄・都営バス・都電荒川線・日暮里・舎人ライナーだけで探します。</p>

          <PlaceInput
            label="出発地"
            value={from}
            onChange={setFrom}
            index={index}
            picking={picking === "from"}
            onPickRequest={() => setPicking(picking === "from" ? null : "from")}
          />
          <div className="swap-row">
            <button type="button" className="btn small" onClick={swap} aria-label="出発地と目的地を入れ替える">
              ⇅ 入れ替え
            </button>
          </div>
          <PlaceInput
            label="目的地"
            value={to}
            onChange={setTo}
            index={index}
            picking={picking === "to"}
            onPickRequest={() => setPicking(picking === "to" ? null : "to")}
          />

          <div className="datetime">
            <div className="segmented" role="group" aria-label="時刻の種類">
              {(["depart", "arrive"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={settings.timeType === t}
                  className={settings.timeType === t ? "seg on" : "seg"}
                  onClick={() => setS({ timeType: t })}
                >
                  {t === "depart" ? "出発" : "到着"}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="datetime">日時</label>
            <input
              id="datetime"
              type="datetime-local"
              className="text-input"
              value={dateTime}
              onChange={(e) => setDateTime(e.target.value)}
              required
            />
            <button
              type="button"
              className="btn small"
              onClick={() => {
                const n = nowJst();
                setDateTime(`${n.date}T${n.time}`);
              }}
            >
              現在時刻
            </button>
          </div>

          <fieldset className="fieldset">
            <legend className="field-label">検索タイプ</legend>
            <div className="segmented" role="group" aria-label="検索タイプ">
              {(Object.keys(SEARCH_MODE_LABELS) as SearchMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={settings.mode === m}
                  className={settings.mode === m ? "seg on" : "seg"}
                  onClick={() => setS({ mode: m })}
                >
                  {SEARCH_MODE_LABELS[m]}
                </button>
              ))}
            </div>
          </fieldset>

          <ModeSelector value={settings.modes as Mode[]} onChange={(modes) => setS({ modes: ALL_MODES.filter((m) => modes.includes(m)) })} />
          <WalkLimitInput value={settings.walk} onChange={(walk) => setS({ walk })} />

          <div className="fieldset rt-option">
            <label className="check">
              <input
                type="checkbox"
                checked={settings.realtime}
                onChange={(e) => setS({ realtime: e.target.checked })}
                aria-describedby="rt-help"
              />
              リアルタイムの遅延を反映
            </label>
            <p id="rt-help" className="help">
              現在時刻付近の検索のみ。地下鉄・都電は実績、バスは車両位置からの推定
            </p>
          </div>

          <div className="submit-row">
            <button type="submit" className="btn primary large" disabled={loading}>
              {loading ? "検索中…" : "検索"}
            </button>
            <button type="button" className="btn large" onClick={clearAll}>
              クリア
            </button>
          </div>
        </form>

        <section className="panel results" aria-live="polite" aria-label="検索結果">
          {loading && (
            <div className="loading">
              <span className="spinner" aria-hidden="true" />
              経路を検索しています…
            </div>
          )}
          {error && (
            <p className="msg error" role="alert">
              {error}
            </p>
          )}
          {!loading && result && itineraries.length === 0 && (
            <p className="msg">{result.message ?? "条件に合う経路が見つかりませんでした。"}</p>
          )}
          {!loading && result?.realtime && <RealtimeStatus info={result.realtime} />}
          {!loading && itineraries.length > 0 && (
            <>
              {result?.message && <p className="msg">{result.message}</p>}
              <ItineraryList itineraries={itineraries} selected={selected} onSelect={setSelected} vehicles={vehicles} />
            </>
          )}
        </section>
      </div>

      <div className="mapwrap">
        {picking && (
          <div className="map-banner" role="status">
            地図をクリックして{picking === "from" ? "出発地" : "目的地"}を指定
            <button type="button" className="btn small" onClick={() => setPicking(null)}>
              キャンセル
            </button>
          </div>
        )}
        <MapView
          from={fromCoord}
          to={toCoord}
          itinerary={current}
          vehicles={vehicles}
          picking={picking !== null}
          onPick={onPick}
        />
      </div>
    </div>
  );
}
