"use client";

import { useState } from "react";
import type { RealtimeInfo } from "@/lib/types";
import { fmtClockJst } from "./format";

export default function RealtimeStatus({ info }: { info: RealtimeInfo }) {
  const [open, setOpen] = useState(false);
  const alerts = info.alerts ?? [];
  const collapsible = alerts.length > 2;
  const shown = collapsible && !open ? alerts.slice(0, 2) : alerts;

  return (
    <div className="rt-wrap">
      {info.status === "applied" && (
        <p className="rt-status ok">
          <span className="rt-dot" aria-hidden="true">●</span>
          リアルタイム反映中{info.updatedAt ? `（${fmtClockJst(info.updatedAt)} 更新）` : ""}
          {(info.delayedTrips ?? 0) > 0 && <span className="rt-delayed">遅延中の便 {info.delayedTrips}本</span>}
        </p>
      )}
      {info.status === "not_now" && (
        <p className="rt-status muted-text">
          時刻表どおりの結果です（リアルタイム情報は現在時刻付近の検索にのみ反映）
        </p>
      )}
      {info.status === "unavailable" && (
        <p className="rt-status warn" role="status">
          <span aria-hidden="true">⚠ </span>
          リアルタイム情報を取得できなかったため、時刻表どおりの結果です
        </p>
      )}
      {info.status === "off" && <p className="rt-status muted-text">時刻表どおり</p>}

      {alerts.length > 0 && (
        <div className="rt-alerts" role="region" aria-label="運行情報">
          <ul>
            {shown.map((a, i) => (
              <li key={i} className="rt-alert">
                <strong>
                  <span aria-hidden="true">⚠ </span>
                  {a.header}
                </strong>
                {a.description && <p>{a.description}</p>}
                {a.routes.length > 0 && (
                  <span className="rt-chips">
                    {a.routes.map((r) => (
                      <span key={r} className="rt-chip">
                        {r}
                      </span>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {collapsible && (
            <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? "▲ 折りたたむ" : `▼ 他 ${alerts.length - 2} 件を表示`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
