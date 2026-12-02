"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Itinerary } from "@/lib/types";
import type { VehicleState } from "./useVehicles";
import { VEHICLE_ICON } from "./vehicleIcon";

export interface MapPoint {
  lat: number;
  lon: number;
}

interface Props {
  from: MapPoint | null;
  to: MapPoint | null;
  itinerary: Itinerary | null;
  vehicles: VehicleState | null;
  picking: boolean;
  onPick: (lat: number, lon: number) => void;
}

const SRC = "itin";
const APPROACH_SRC = "approach";

interface Evt {
  fire(t: string): void;
  once(t: string, f: () => void): void;
  off(t: string, f: () => void): void;
}

function pinEl(text: string, cls: string): HTMLElement {
  const el = document.createElement("div");
  el.className = `map-pin ${cls}`;
  el.textContent = text;
  return el;
}

function dotEl(): HTMLElement {
  const el = document.createElement("div");
  el.className = "map-dot";
  return el;
}

/** 現在地を表示・追従するときの拡大率 */
const FOLLOW_ZOOM = 15;

function vehicleEl(icon: string, color: string, title: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "map-vehicle";
  el.style.borderColor = color;
  el.textContent = icon;
  el.title = title;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", title);
  return el;
}

export default function MapView({ from, to, itinerary, vehicles, picking, onPick }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  // WebGL2 が使えないなど、地図を作れなかったときの理由（地図の代わりに案内を出す）
  const [mapError, setMapError] = useState<string | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const vehicleMarkersRef = useRef<maplibregl.Marker[]>([]);
  const pickingRef = useRef(picking);
  const onPickRef = useRef(onPick);
  // 現在地への自動移動の判定用（出発地・目的地があればそちらの表示を優先する）
  const hasPlacesRef = useRef(false);
  hasPlacesRef.current = !!(from || to);
  useEffect(() => {
    pickingRef.current = picking;
    onPickRef.current = onPick;
    const c = mapRef.current?.getCanvas();
    if (c) c.style.cursor = picking ? "crosshair" : "";
  }, [picking, onPick]);

  // 初期化
  useEffect(() => {
    if (!containerRef.current) return;
    maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        center: [139.75, 35.69],
        zoom: 11,
        // 地図の操作ボタンの説明を日本語にする
        locale: {
          "GeolocateControl.FindMyLocation": "現在地を表示",
          "GeolocateControl.LocationNotAvailable": "現在地を取得できません",
          "NavigationControl.ZoomIn": "拡大",
          "NavigationControl.ZoomOut": "縮小",
          "AttributionControl.ToggleAttribution": "出典の表示を切り替え",
        },
        style: {
          version: 8,
          sources: {
            gsi: {
              type: "raster",
              tiles: ["https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"],
              tileSize: 256,
              maxzoom: 18,
              attribution:
                '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>',
            },
          },
          layers: [{ id: "gsi", type: "raster", source: "gsi" }],
        },
      });
    } catch (e) {
      // 地図がなくても検索と経路の一覧は使えるので、画面全体を止めない
      console.error(e);
      setMapError(e instanceof Error ? e.message : String(e));
      return;
    }
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    // 「現在地」ボタン：押すと現在地を表示し、移動に合わせて地図が追従する（カーナビの現在地ボタンと同じ）。
    // 地図を指で動かしたり、検索結果に合わせて地図が動いたりすると追従は止まり（現在地の点は残る）、もう一度押すと再開する。
    const geo = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
      trackUserLocation: true,
      showUserLocation: true,
      // 追従中は利用者が選んだ拡大率を保つ（位置が更新されるたびに拡大率を変えない）
      zoomToUserAccuracy: false,
    });
    map.addControl(geo, "top-right");
    // 追従を始めるとき、広域表示のままなら街の様子がわかる拡大率にする。
    // geolocateSource を付けて、この移動で追従が止まらないようにする
    geo.on("trackuserlocationstart", () => {
      if (map.getZoom() < FOLLOW_ZOOM) map.jumpTo({ zoom: FOLLOW_ZOOM }, { geolocateSource: true });
    });
    // すでに位置情報の利用が許可されていれば、開いたときに現在地へ 1 回だけ移動する。
    // 許可を求めるポップアップは出さず、電池を使い続ける追従も自動では始めない
    map.once("load", () => {
      try {
        navigator.permissions
          ?.query({ name: "geolocation" as PermissionName })
          .then((st) => {
            if (st.state !== "granted" || hasPlacesRef.current) return;
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                if (hasPlacesRef.current) return;
                map.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: FOLLOW_ZOOM, duration: 800 });
              },
              () => {},
              { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
            );
          })
          .catch(() => {});
      } catch {
        /* Permissions API がないブラウザでは何もしない */
      }
    });
    map.on("load", () => {
      map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "itin-casing",
        type: "line",
        source: SRC,
        filter: ["==", ["get", "t"], "transit"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 8 },
      });
      map.addLayer({
        id: "itin-transit",
        type: "line",
        source: SRC,
        filter: ["==", ["get", "t"], "transit"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 5 },
      });
      map.addLayer({
        id: "itin-walk",
        type: "line",
        source: SRC,
        filter: ["==", ["get", "t"], "walk"],
        layout: { "line-join": "round" },
        paint: { "line-color": "#555555", "line-width": 4, "line-dasharray": [1.5, 1.5] },
      });
      // 車両の現在位置から乗車停留所まで（路線の色の点線。経路の線の下に描く）
      map.addSource(APPROACH_SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer(
        {
          id: "approach-casing",
          type: "line",
          source: APPROACH_SRC,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#ffffff", "line-width": 6, "line-opacity": 0.8 },
        },
        "itin-casing",
      );
      map.addLayer(
        {
          id: "approach",
          type: "line",
          source: APPROACH_SRC,
          layout: { "line-join": "round" },
          paint: { "line-color": ["get", "color"], "line-width": 3.5, "line-dasharray": [1, 1.2] },
        },
        "itin-casing",
      );
      readyRef.current = true;
      (map as unknown as Evt).fire("itin-ready");
    });
    map.on("click", (e: maplibregl.MapMouseEvent) => {
      if (pickingRef.current) onPickRef.current(e.lngLat.lat, e.lngLat.lng);
    });
    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      readyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 描画の更新
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      const add = (el: HTMLElement, lon: number, lat: number) =>
        markersRef.current.push(new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map));

      const src = map.getSource(SRC) as maplibregl.GeoJSONSource | undefined;
      const features: GeoJSON.Feature[] = [];
      const bounds = new maplibregl.LngLatBounds();
      let hasBounds = false;
      const extend = (lon: number, lat: number) => {
        bounds.extend([lon, lat]);
        hasBounds = true;
      };

      if (itinerary) {
        const transits = itinerary.legs.filter((l) => l.type === "transit");
        itinerary.legs.forEach((leg) => {
          const coords = leg.geometry.length >= 2 ? leg.geometry : [
            [leg.from.lon, leg.from.lat] as [number, number],
            [leg.to.lon, leg.to.lat] as [number, number],
          ];
          coords.forEach(([lo, la]) => extend(lo, la));
          features.push({
            type: "Feature",
            properties: { t: leg.type, color: leg.type === "transit" ? leg.color : "#555555" },
            geometry: { type: "LineString", coordinates: coords },
          });
        });
        transits.forEach((l, i) => {
          if (i > 0) add(dotEl(), l.from.lon, l.from.lat);
          if (i < transits.length - 1) add(dotEl(), l.to.lon, l.to.lat);
        });
      }
      src?.setData({ type: "FeatureCollection", features });

      if (from) {
        add(pinEl("出", "from"), from.lon, from.lat);
        extend(from.lon, from.lat);
      }
      if (to) {
        add(pinEl("着", "to"), to.lon, to.lat);
        extend(to.lon, to.lat);
      }
      if (hasBounds) {
        const pad = { top: 60, bottom: 60, left: 50, right: 50 };
        if (itinerary || (from && to)) map.fitBounds(bounds, { padding: pad, maxZoom: 16, duration: 600 });
        else map.flyTo({ center: bounds.getCenter(), zoom: Math.max(map.getZoom(), 14), duration: 600 });
      }
    };
    if (readyRef.current) apply();
    else {
      (map as unknown as Evt).once("itin-ready", apply);
      return () => {
        (map as unknown as Evt).off("itin-ready", apply);
      };
    }
  }, [from, to, itinerary]);

  // 乗る便の車両の現在位置（地図の表示範囲は動かさない）
  useEffect(() => {
    const map = mapRef.current;
    vehicleMarkersRef.current.forEach((m) => m.remove());
    vehicleMarkersRef.current = [];
    if (!map) return;
    const lines: GeoJSON.Feature[] = [];
    const drawLines = () =>
      (map.getSource(APPROACH_SRC) as maplibregl.GeoJSONSource | undefined)?.setData({
        type: "FeatureCollection",
        features: lines,
      });
    const flush = () => {
      if (readyRef.current) {
        drawLines();
        return undefined;
      }
      (map as unknown as Evt).once("itin-ready", drawLines);
      return () => (map as unknown as Evt).off("itin-ready", drawLines);
    };
    if (!itinerary || !vehicles) return flush();
    for (const leg of itinerary.legs) {
      if (leg.type !== "transit") continue;
      const v = vehicles.byTrip.get(leg.tripId);
      if (!v) continue;
      if (v.approach && v.approach.length >= 2) {
        lines.push({
          type: "Feature",
          properties: { color: leg.color },
          geometry: { type: "LineString", coordinates: v.approach },
        });
      }
      const title = `${leg.routeName}${leg.headsign ? ` ${leg.headsign}行` : ""}の現在位置${v.source === "train" ? "（おおよそ）" : ""}`;
      vehicleMarkersRef.current.push(
        new maplibregl.Marker({ element: vehicleEl(VEHICLE_ICON[leg.mode], leg.color, title) })
          .setLngLat([v.lon, v.lat])
          .addTo(map),
      );
    }
    return flush();
  }, [itinerary, vehicles]);

  if (mapError) {
    return (
      <div className="map-container map-error" role="note">
        <p>このブラウザでは地図を表示できません。経路の検索と一覧はそのまま使えます。</p>
        <p>
          地図の表示には WebGL2 が必要です。ブラウザの設定でハードウェアアクセラレーションが有効になっているか確認してください。
          Firefox では about:support の「グラフィック」欄で WebGL 2 の状態を確認できます。
        </p>
      </div>
    );
  }
  return <div ref={containerRef} className="map-container" aria-label="地図" />;
}
