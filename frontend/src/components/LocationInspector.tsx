import React, { useEffect, useState } from "react";
import { api, GlobalCurrentPoint, PointResult } from "../api/client";
import { LayerDef, SourceId, resolveLayer, sourceName } from "../explorer/layers";
import { bboxAround, fmtLat, fmtLon } from "../explorer/regions";
import { PlotlyChart } from "./PlotlyChart";

type Tab = "overview" | "timeseries" | "profile";

interface Props {
  point: { lat: number; lon: number };
  date: string;
  dataset: SourceId;
  activeLayer: LayerDef;
  depthM: number;
  pointData: PointResult | null;
  currentPoint?: GlobalCurrentPoint | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onExploreAnalysis: () => void;
}

export const LocationInspector: React.FC<Props> = ({
  point,
  date,
  dataset,
  activeLayer,
  depthM,
  pointData,
  currentPoint = null,
  loading,
  error,
  onClose,
  onExploreAnalysis,
}) => {
  const [tab, setTab] = useState<Tab>("overview");
  const [tsData, setTsData] = useState<any>(null);
  const [tsLoading, setTsLoading] = useState(false);
  const [tsError, setTsError] = useState<string | null>(null);

  const [profData, setProfData] = useState<any>(null);
  const [profLoading, setProfLoading] = useState(false);
  const [profError, setProfError] = useState<string | null>(null);

  // Fetch real time series when Time Series tab is active
  useEffect(() => {
    if (tab !== "timeseries" || !date) return;
    const resolved = resolveLayer(activeLayer, dataset, depthM);
    if (!resolved) {
      setTsData(null);
      setTsError(`Time series not available for ${activeLayer.short} in ${sourceName(dataset)}.`);
      return;
    }
    let cancelled = false;
    setTsLoading(true);
    setTsError(null);
    const box = bboxAround(point.lat, point.lon, dataset === "argo" ? 2.5 : 0.75);
    const year = date.slice(0, 4);
    const startDate = `${Math.max(2020, Number(year) - 1)}-01-01`;
    api
      .oceanTimeseries({
        source: dataset,
        parameter: resolved.parameter,
        start_date: startDate,
        end_date: date,
        lon_min: box.lon_min,
        lon_max: box.lon_max,
        lat_min: box.lat_min,
        lat_max: box.lat_max,
        depth_m: resolved.depth_m,
      })
      .then((res) => {
        if (!cancelled) setTsData(res);
      })
      .catch((e) => {
        if (!cancelled) setTsError(e.message || "Failed to load time series.");
      })
      .finally(() => {
        if (!cancelled) setTsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, point.lat, point.lon, date, dataset, activeLayer, depthM]);

  // Fetch real depth profile when Depth Profile tab is active
  useEffect(() => {
    if (tab !== "profile" || !date) return;
    const profSource: SourceId = dataset === "argo" ? "argo" : "copernicus";
    const profParam = activeLayer.id === "salinity" ? "salinity" : "temperature";
    let cancelled = false;
    setProfLoading(true);
    setProfError(null);
    const box = bboxAround(point.lat, point.lon, profSource === "argo" ? 2.5 : 0.75);
    const startDate = `${date.slice(0, 7)}-01`;
    api
      .oceanProfile({
        source: profSource,
        parameter: profParam,
        start_date: startDate,
        end_date: date,
        lon_min: box.lon_min,
        lon_max: box.lon_max,
        lat_min: box.lat_min,
        lat_max: box.lat_max,
      })
      .then((res) => {
        if (!cancelled) setProfData(res);
      })
      .catch((e) => {
        if (!cancelled) setProfError(e.message || "No depth profile available for this location/date.");
      })
      .finally(() => {
        if (!cancelled) setProfLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, point.lat, point.lon, date, dataset, activeLayer.id]);

  const m = pointData?.measurements;
  const metrics = [
    { key: "sst", title: "Sea Surface Temp", unit: "°C", item: m?.sst },
    { key: "salinity", title: "Salinity", unit: "PSU", item: m?.salinity },
    { key: "current_speed", title: "Current Speed", unit: "m/s", item: m?.current_speed },
    { key: "ssh", title: "Sea Surface Height", unit: "m", item: m?.ssh },
  ];

  return (
    <aside
      aria-label="Ocean Point Inspector"
      className="absolute z-30 right-0 inset-y-0 w-[340px] max-w-[92vw] lg:static lg:z-auto shrink-0 bg-secondary-bg border-l border-border-ocean flex flex-col shadow-2xl lg:shadow-none"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-border-ocean flex items-start justify-between gap-2 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[19px] text-primary-accent" aria-hidden="true">location_on</span>
            <h2 className="text-sm font-semibold text-text-primary">Ocean Point Inspector</h2>
          </div>
          <p className="font-mono text-xs text-text-secondary mt-0.5 tabular-nums">
            {fmtLat(point.lat)}, {fmtLon(point.lon)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="w-8 h-8 rounded-md text-text-secondary hover:text-text-primary hover:bg-panel-bg flex items-center justify-center"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
        </button>
      </div>

      {/* Metadata strip */}
      <div className="px-4 py-2.5 bg-primary-bg/50 border-b border-border-ocean grid grid-cols-3 gap-2 text-[11px] shrink-0">
        <div>
          <span className="text-text-muted block">Parameter</span>
          <span className="text-text-primary font-medium truncate block">{activeLayer.short}</span>
        </div>
        <div>
          <span className="text-text-muted block">Date</span>
          <span className="font-mono text-text-primary tabular-nums">{date || "—"}</span>
        </div>
        <div>
          <span className="text-text-muted block">Source</span>
          <span className="text-primary-accent font-medium truncate block">{sourceName(dataset)}</span>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2.5 pb-1 border-b border-border-ocean flex gap-1 shrink-0" role="tablist">
        {(
          [
            { id: "overview", label: "Overview" },
            { id: "timeseries", label: "Time Series" },
            { id: "profile", label: "Depth Profile" },
          ] as { id: Tab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 py-1.5 rounded-md text-xs font-medium transition-colors ${
              tab === t.id
                ? "bg-primary-accent/15 text-primary-accent border border-primary-accent/40 font-semibold"
                : "text-text-secondary hover:text-text-primary hover:bg-panel-bg border border-transparent"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="p-4 flex-1 overflow-y-auto ocean-scroll space-y-3">
        {tab === "overview" && (
          <>
            {error && (
              <div className="p-2.5 rounded-lg bg-anomaly/15 border border-anomaly/40 text-anomaly text-xs">
                {error}
              </div>
            )}

            {activeLayer.id === "currents" ? (
              loading ? (
                <div className="grid grid-cols-2 gap-2.5">
                  {["Eastward uo", "Northward vo", "Current Speed", "Direction"].map((lbl) => (
                    <div key={lbl} className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                      <div className="text-[11px] text-text-secondary">{lbl}</div>
                      <div className="h-6 w-20 mt-1.5 rounded bg-panel-elevated animate-pulse" />
                    </div>
                  ))}
                </div>
              ) : currentPoint?.status === "ok" ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                      <div className="text-[11px] text-text-secondary">Eastward (uo)</div>
                      <div className="font-mono text-base font-semibold text-text-primary mt-1 tabular-nums">
                        {currentPoint.uo?.toFixed(3)} <span className="text-xs font-normal text-text-secondary">m/s</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                      <div className="text-[11px] text-text-secondary">Northward (vo)</div>
                      <div className="font-mono text-base font-semibold text-text-primary mt-1 tabular-nums">
                        {currentPoint.vo?.toFixed(3)} <span className="text-xs font-normal text-text-secondary">m/s</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                      <div className="text-[11px] text-text-secondary">Current Speed</div>
                      <div className="font-mono text-base font-semibold text-primary-accent mt-1 tabular-nums">
                        {currentPoint.speed?.toFixed(3)} <span className="text-xs font-normal text-text-secondary">m/s</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                      <div className="text-[11px] text-text-secondary">Flow Direction</div>
                      <div className="font-mono text-sm font-semibold text-highlight mt-1 tabular-nums">
                        {currentPoint.direction_deg?.toFixed(1)}° {currentPoint.compass}
                      </div>
                      <div className="text-[10px] text-text-muted mt-0.5">{currentPoint.direction_label}</div>
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-primary-bg/70 border border-border-ocean text-[11px] space-y-1">
                    <div className="flex justify-between">
                      <span className="text-text-muted">Model time</span>
                      <span className="font-mono text-text-primary">{currentPoint.timestamp}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Data type</span>
                      <span className={currentPoint.is_forecast ? "text-warning font-medium" : "text-highlight font-medium"}>
                        {currentPoint.data_type === "forecast"
                          ? "Forecast"
                          : currentPoint.data_type === "latest_analysis"
                          ? "Latest analysis"
                          : "Historical analysis"}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-text-muted">Source</span>
                      <span className="font-mono text-[10px] text-text-secondary truncate" title={currentPoint.dataset_id}>
                        {currentPoint.dataset_id}
                      </span>
                    </div>
                    <div className="text-[10px] text-text-muted pt-0.5">
                      Depth {currentPoint.depth_m ?? 0.49} m · Copernicus {currentPoint.product_id} (model data, not live observation).
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-xs text-text-secondary">
                  {currentPoint?.note || "No valid surface current value available at this location."}
                </div>
              )
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {metrics.map(({ key, title, unit, item }) => (
                  <div key={key} className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                    <div className="text-[11px] text-text-secondary">{title}</div>
                    {loading ? (
                      <div className="h-6 w-20 mt-1.5 rounded bg-panel-elevated animate-pulse" />
                    ) : item?.status === "ok" && item.value !== null ? (
                      <>
                        <div className="font-mono text-base font-semibold text-text-primary mt-1 tabular-nums">
                          {item.value.toFixed(2)} <span className="text-xs font-normal text-text-secondary">{unit}</span>
                        </div>
                        <div className="text-[10px] text-text-muted mt-1 truncate">
                          {sourceName(item.source)} · {item.date}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-xs text-text-muted mt-1.5">Unavailable</div>
                        {item?.note && <div className="text-[10px] text-text-muted mt-0.5 line-clamp-2">{item.note}</div>}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {pointData?.argo_nearby && (
              <div className="p-3 rounded-lg bg-primary-bg/70 border border-border-ocean text-xs space-y-1">
                <div className="font-semibold text-text-primary">Nearby ARGO Floats (±{pointData.argo_nearby.radius_deg}°)</div>
                <div className="text-text-secondary">
                  {pointData.argo_nearby.sample_count > 0
                    ? `${pointData.argo_nearby.platform_count} floats · ${pointData.argo_nearby.sample_count} QC observations`
                    : "No QC-approved ARGO profiles within ±15 days of this date."}
                </div>
              </div>
            )}
          </>
        )}

        {tab === "timeseries" && (
          <div>
            {tsLoading ? (
              <div className="h-52 rounded-lg bg-panel-bg border border-border-ocean animate-pulse flex items-center justify-center text-xs text-text-muted">
                Loading observed time series...
              </div>
            ) : tsError ? (
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-xs text-text-secondary">{tsError}</div>
            ) : tsData?.series?.length ? (
              <PlotlyChart
                data={[
                  {
                    type: "scatter",
                    mode: "lines",
                    name: activeLayer.short,
                    x: tsData.series.map((p: any) => p.date),
                    y: tsData.series.map((p: any) => p.value),
                    line: { color: "#00C9D8", width: 2 },
                  },
                ]}
                layout={{
                  title: { text: `${activeLayer.short} (${tsData.units || activeLayer.unit})`, font: { size: 12 } },
                  margin: { l: 44, r: 14, t: 32, b: 36 },
                  xaxis: { title: "" },
                  yaxis: { title: tsData.units || activeLayer.unit },
                }}
                height={230}
              />
            ) : (
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-xs text-text-secondary">
                No valid observations found at this location for the selected period.
              </div>
            )}
          </div>
        )}

        {tab === "profile" && (
          <div>
            {profLoading ? (
              <div className="h-52 rounded-lg bg-panel-bg border border-border-ocean animate-pulse flex items-center justify-center text-xs text-text-muted">
                Loading vertical depth profile...
              </div>
            ) : profError ? (
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-xs text-text-secondary">{profError}</div>
            ) : profData?.profile?.length ? (
              <PlotlyChart
                data={[
                  {
                    type: "scatter",
                    mode: "lines+markers",
                    x: profData.profile.map((p: any) => p.value),
                    y: profData.profile.map((p: any) => p.depth),
                    line: { color: "#47E3C1", width: 2 },
                    marker: { size: 4 },
                  },
                ]}
                layout={{
                  title: { text: `${sourceName(profData.source)} Depth Profile`, font: { size: 12 } },
                  margin: { l: 50, r: 14, t: 32, b: 36 },
                  xaxis: { title: profData.units || "" },
                  yaxis: { title: `Depth (${profData.depth_units || "m"})`, autorange: "reversed" },
                }}
                height={240}
              />
            ) : (
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-xs text-text-secondary">
                No vertical depth observations available near this coordinate.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer CTA */}
      <div className="p-3.5 border-t border-border-ocean shrink-0">
        <button
          type="button"
          onClick={onExploreAnalysis}
          className="w-full h-10 rounded-lg bg-primary-accent text-on-primary-accent text-xs font-semibold hover:bg-highlight transition-colors inline-flex items-center justify-center gap-2"
        >
          <span className="material-symbols-outlined text-[17px]" aria-hidden="true">analytics</span>
          Explore Detailed Analysis
        </button>
      </div>
    </aside>
  );
};
