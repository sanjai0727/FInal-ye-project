import React, { useEffect, useMemo, useState } from "react";
import { api, BoundingBox, RegionSummary } from "../api/client";
import { LayerDef, SourceId, resolveLayer, sourceName } from "../explorer/layers";
import { bboxAreaKm2, fmtLat, fmtLon } from "../explorer/regions";
import { OceanMap } from "./OceanMap";
import { PlotlyChart } from "./PlotlyChart";

interface Props {
  bbox: BoundingBox;
  regionName: string | null;
  date: string;
  dataset: SourceId;
  activeLayer: LayerDef;
  depthM: number;
  forecastRun: any | null;
  onReturnToExplorer: () => void;
  onAskAi: (summary: RegionSummary | null) => void;
}

export const RegionAnalysis: React.FC<Props> = ({
  bbox,
  regionName,
  date,
  dataset,
  activeLayer,
  depthM,
  forecastRun,
  onReturnToExplorer,
  onAskAi,
}) => {
  const [startDate, setStartDate] = useState("2023-01-01");
  const [endDate, setEndDate] = useState(date || "2024-12-31");
  const [summary, setSummary] = useState<RegionSummary | null>(null);
  const [sumLoading, setSumLoading] = useState(false);
  const [sumError, setSumError] = useState<string | null>(null);

  const [tsData, setTsData] = useState<any>(null);
  const [tsLoading, setTsLoading] = useState(false);
  const [profData, setProfData] = useState<any>(null);
  const [profLoading, setProfLoading] = useState(false);

  useEffect(() => {
    if (date) setEndDate(date);
  }, [date]);

  // A & B. Fetch multi-parameter regional summary from real datasets
  useEffect(() => {
    if (!endDate) return;
    let cancelled = false;
    setSumLoading(true);
    setSumError(null);
    api
      .regionSummary(endDate, bbox)
      .then((res) => {
        if (!cancelled) setSummary(res);
      })
      .catch((e) => {
        if (!cancelled) setSumError(e.message || "Failed to calculate regional summary.");
      })
      .finally(() => {
        if (!cancelled) setSumLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [endDate, bbox]);

  // C1. Regional time series for active parameter
  useEffect(() => {
    const resolved = resolveLayer(activeLayer, dataset, depthM);
    if (!resolved || !startDate || !endDate) {
      setTsData(null);
      return;
    }
    let cancelled = false;
    setTsLoading(true);
    api
      .oceanTimeseries({
        source: dataset,
        parameter: resolved.parameter,
        start_date: startDate,
        end_date: endDate,
        lon_min: bbox.lon_min,
        lon_max: bbox.lon_max,
        lat_min: bbox.lat_min,
        lat_max: bbox.lat_max,
        depth_m: resolved.depth_m,
      })
      .then((res) => {
        if (!cancelled) setTsData(res);
      })
      .catch(() => {
        if (!cancelled) setTsData(null);
      })
      .finally(() => {
        if (!cancelled) setTsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLayer, dataset, depthM, startDate, endDate, bbox]);

  // C2. Regional vertical depth profile (Copernicus or ARGO)
  useEffect(() => {
    const profSrc: SourceId = dataset === "argo" ? "argo" : "copernicus";
    const profParam = activeLayer.id === "salinity" ? "salinity" : "temperature";
    if (!endDate) return;
    let cancelled = false;
    setProfLoading(true);
    const profStart = `${endDate.slice(0, 7)}-01`;
    api
      .oceanProfile({
        source: profSrc,
        parameter: profParam,
        start_date: profStart,
        end_date: endDate,
        lon_min: bbox.lon_min,
        lon_max: bbox.lon_max,
        lat_min: bbox.lat_min,
        lat_max: bbox.lat_max,
      })
      .then((res) => {
        if (!cancelled) setProfData(res);
      })
      .catch(() => {
        if (!cancelled) setProfData(null);
      })
      .finally(() => {
        if (!cancelled) setProfLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataset, activeLayer.id, endDate, bbox]);

  const previewView = useMemo(() => ({ nonce: 1, kind: "bounds" as const, bbox }), [bbox]);
  const area = bboxAreaKm2(bbox);
  const areaStr = area >= 1e6 ? `${(area / 1e6).toFixed(2)} million km²` : `${Math.round(area).toLocaleString()} km²`;

  const params = summary?.parameters;
  const availableSources = params
    ? Array.from(new Set(Object.values(params).filter((p) => p.available).map((p) => sourceName(p.source))))
    : [];
  const primaryParamKey =
    activeLayer.id === "salinity"
      ? "salinity"
      : activeLayer.id === "currents"
      ? "currents"
      : activeLayer.id === "ssh"
      ? "ssh"
      : activeLayer.id === "sst_anomaly"
      ? "sst_anomaly"
      : "sst";
  const histParam = params?.[primaryParamKey]?.histogram ? params[primaryParamKey] : params?.sst;

  // Compute observed historical linear trend from real time series
  const trendNote = useMemo(() => {
    const pts = (tsData?.series ?? []).filter((p: any) => p.value !== null && Number.isFinite(p.value));
    if (pts.length < 4) return null;
    const first = pts[0].value as number;
    const last = pts[pts.length - 1].value as number;
    const delta = last - first;
    return {
      firstDate: pts[0].date,
      lastDate: pts[pts.length - 1].date,
      delta,
      count: pts.length,
    };
  }, [tsData]);

  const forecastSeries =
    activeLayer.id === "sst" && forecastRun?.future_forecast?.length ? forecastRun.future_forecast : [];

  return (
    <div className="h-full overflow-y-auto ocean-scroll bg-primary-bg">
      <div className="max-w-6xl mx-auto p-5 space-y-5">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-ocean pb-4">
          <div>
            <button
              type="button"
              onClick={onReturnToExplorer}
              className="inline-flex items-center gap-1.5 text-xs text-primary-accent hover:text-highlight font-medium mb-1.5"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_back</span>
              Return to Ocean Explorer
            </button>
            <h1 className="text-xl font-bold text-text-primary">
              Regional Ocean Analysis — {regionName || "Selected Region"}
            </h1>
            <p className="text-xs text-text-secondary font-mono mt-0.5">
              {fmtLat(bbox.lat_min)} to {fmtLat(bbox.lat_max)} · {fmtLon(bbox.lon_min)} to {fmtLon(bbox.lon_max)} · {areaStr}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-text-secondary bg-secondary-bg border border-border-ocean rounded-lg px-2.5 h-9">
              <span>From</span>
              <input
                type="date"
                min="2020-01-01"
                max="2024-12-31"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="bg-transparent font-mono text-text-primary focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-text-secondary bg-secondary-bg border border-border-ocean rounded-lg px-2.5 h-9">
              <span>To</span>
              <input
                type="date"
                min="2020-01-01"
                max="2024-12-31"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="bg-transparent font-mono text-text-primary focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => onAskAi(summary)}
              className="h-9 px-3.5 rounded-lg bg-primary-accent text-on-primary-accent text-xs font-semibold hover:bg-highlight transition-colors inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[17px]" aria-hidden="true">auto_awesome</span>
              Ask Ocean AI to Interpret
            </button>
          </div>
        </div>

        {/* A. Region Summary + D. Small Map Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-secondary-bg border border-border-ocean rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-text-primary">Region Summary</h2>
              <span className="text-[11px] text-text-muted font-mono">Reference date: {endDate}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-panel-bg border border-border-ocean">
                <span className="text-text-muted block">Bounds (Lat)</span>
                <span className="font-mono text-text-primary">{fmtLat(bbox.lat_min)} – {fmtLat(bbox.lat_max)}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-panel-bg border border-border-ocean">
                <span className="text-text-muted block">Bounds (Lon)</span>
                <span className="font-mono text-text-primary">{fmtLon(bbox.lon_min)} – {fmtLon(bbox.lon_max)}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-panel-bg border border-border-ocean">
                <span className="text-text-muted block">Data Sources</span>
                <span className="text-primary-accent font-medium">
                  {sumLoading ? "Scanning..." : availableSources.length ? availableSources.join(", ") : sourceName(dataset)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-panel-bg border border-border-ocean">
                <span className="text-text-muted block">Valid Grid Cells</span>
                <span className="font-mono text-highlight font-semibold">
                  {sumLoading ? "..." : params?.sst?.stats?.count?.toLocaleString() ?? params?.salinity?.stats?.count?.toLocaleString() ?? "—"}
                </span>
              </div>
            </div>

            {sumError && (
              <div className="p-2.5 rounded-lg bg-anomaly/15 border border-anomaly/40 text-anomaly text-xs">{sumError}</div>
            )}

            {/* B. Parameter Analysis (only supported real values) */}
            <div>
              <h3 className="text-xs font-semibold text-text-secondary mb-2">Calculated Parameter Statistics</h3>
              {sumLoading ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {["Sea Surface Temp", "SST Anomaly", "Salinity", "Current Speed"].map((k) => (
                    <div key={k} className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                      <div className="text-[11px] text-text-secondary">{k}</div>
                      <div className="h-6 w-20 mt-1.5 rounded bg-panel-elevated animate-pulse" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {(
                    [
                      { key: "sst", label: "Mean SST", unit: "°C" },
                      { key: "sst_anomaly", label: "SST Anomaly", unit: "°C" },
                      { key: "salinity", label: "Mean Salinity", unit: "PSU" },
                      { key: "currents", label: "Current Speed", unit: "m/s" },
                    ] as const
                  ).map(({ key, label, unit }) => {
                    const p = params?.[key];
                    return (
                      <div key={key} className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                        <div className="text-[11px] text-text-secondary">{label}</div>
                        {p?.available && p.stats?.mean !== null && p.stats?.mean !== undefined ? (
                          <>
                            <div className="font-mono text-base font-semibold text-text-primary mt-1 tabular-nums">
                              {p.stats.mean.toFixed(2)} <span className="text-xs font-normal text-text-secondary">{unit}</span>
                            </div>
                            <div className="text-[10px] font-mono text-text-muted mt-0.5 tabular-nums">
                              {p.stats.min?.toFixed(2)} – {p.stats.max?.toFixed(2)}
                              {p.mean_direction_to ? ` · ${p.mean_direction_to}` : ""}
                            </div>
                            <div className="text-[10px] text-text-muted mt-0.5">
                              {sourceName(p.source)} · {p.data_date}
                            </div>
                          </>
                        ) : (
                          <div className="text-xs text-text-muted mt-1.5">{p?.reason || "Unavailable"}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* D. Small Map Preview */}
          <div className="bg-secondary-bg border border-border-ocean rounded-xl overflow-hidden flex flex-col min-h-[240px]">
            <div className="px-3.5 py-2 border-b border-border-ocean flex items-center justify-between text-xs">
              <span className="font-semibold text-text-primary">Selected Region Preview</span>
              <span className="font-mono text-[10px] text-text-muted">Indian Ocean</span>
            </div>
            <div className="relative flex-1 min-h-[200px]">
              <OceanMap
                grid={null}
                vectors={null}
                observations={null}
                palette={activeLayer.palette}
                range={activeLayer.range ?? [14, 32]}
                unit={activeLayer.unit}
                tool="hand"
                point={null}
                selection={bbox}
                onPoint={() => {}}
                onSelection={() => {}}
                view={previewView}
                preview
              />
            </div>
          </div>
        </div>

        {/* C. Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Regional Time Series + Historical Trend + Optional Forecast */}
          <section className="bg-secondary-bg border border-border-ocean rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-text-primary">
                Regional Time Series ({activeLayer.short})
              </h2>
              {trendNote && (
                <span className="text-[11px] font-mono text-text-secondary">
                  Δ {trendNote.delta >= 0 ? "+" : ""}{trendNote.delta.toFixed(2)} {activeLayer.unit} ({trendNote.count} pts)
                </span>
              )}
            </div>
            {tsLoading ? (
              <div className="h-[280px] rounded-lg bg-panel-bg animate-pulse flex items-center justify-center text-xs text-text-muted">
                Computing regional time series from NetCDF archives...
              </div>
            ) : tsData?.series?.length ? (
              <PlotlyChart
                data={[
                  {
                    type: "scatter",
                    mode: "lines",
                    name: `Observed (${sourceName(dataset)})`,
                    x: tsData.series.map((p: any) => p.date),
                    y: tsData.series.map((p: any) => p.value),
                    line: { color: "#00C9D8", width: 2 },
                  },
                  ...(forecastSeries.length
                    ? [
                        {
                          type: "scatter",
                          mode: "lines",
                          name: `Model Forecast (${String(forecastRun.model_type || "GRU").toUpperCase()})`,
                          x: forecastSeries.map((f: any) => f.date),
                          y: forecastSeries.map((f: any) => f.predicted),
                          line: { color: "#F2B84B", width: 2, dash: "dash" },
                        },
                      ]
                    : []),
                ]}
                layout={{
                  xaxis: { title: "Date" },
                  yaxis: { title: tsData.units || activeLayer.unit },
                  legend: { orientation: "h", y: 1.12 },
                }}
                height={290}
              />
            ) : (
              <div className="h-[280px] rounded-lg bg-panel-bg flex items-center justify-center text-xs text-text-secondary">
                No time-series data available for {activeLayer.short} in {sourceName(dataset)} over this date range.
              </div>
            )}
          </section>

          {/* Parameter Distribution Histogram */}
          <section className="bg-secondary-bg border border-border-ocean rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-text-primary">
                Parameter Distribution ({histParam?.label || activeLayer.short})
              </h2>
              {histParam?.data_date && (
                <span className="text-[11px] font-mono text-text-muted">{histParam.data_date}</span>
              )}
            </div>
            {sumLoading ? (
              <div className="h-[280px] rounded-lg bg-panel-bg animate-pulse flex items-center justify-center text-xs text-text-muted">
                Computing spatial distribution...
              </div>
            ) : histParam?.histogram ? (
              <PlotlyChart
                data={[
                  {
                    type: "bar",
                    x: histParam.histogram.edges.slice(0, -1).map((e, i) => Number(((e + histParam.histogram!.edges[i + 1]) / 2).toFixed(2))),
                    y: histParam.histogram.counts,
                    marker: { color: "#268BCE" },
                  },
                ]}
                layout={{
                  xaxis: { title: histParam.units || activeLayer.unit },
                  yaxis: { title: "Grid cells" },
                }}
                height={290}
              />
            ) : (
              <div className="h-[280px] rounded-lg bg-panel-bg flex items-center justify-center text-xs text-text-secondary">
                Distribution unavailable for this region.
              </div>
            )}
          </section>

          {/* Vertical Depth Profile */}
          <section className="lg:col-span-2 bg-secondary-bg border border-border-ocean rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-text-primary">Vertical Depth Profile</h2>
              {profData?.source && (
                <span className="text-[11px] text-text-muted">
                  Source: {sourceName(profData.source)} ({profData.parameter})
                </span>
              )}
            </div>
            {profLoading ? (
              <div className="h-[250px] rounded-lg bg-panel-bg animate-pulse flex items-center justify-center text-xs text-text-muted">
                Loading vertical depth profile...
              </div>
            ) : profData?.profile?.length ? (
              <PlotlyChart
                data={[
                  {
                    type: "scatter",
                    mode: "lines+markers",
                    x: profData.profile.map((p: any) => p.value),
                    y: profData.profile.map((p: any) => p.depth),
                    line: { color: "#47E3C1", width: 2 },
                    marker: { size: 5 },
                  },
                ]}
                layout={{
                  xaxis: { title: profData.units || "" },
                  yaxis: { title: `Depth (${profData.depth_units || "m"})`, autorange: "reversed" },
                }}
                height={260}
              />
            ) : (
              <div className="h-[180px] rounded-lg bg-panel-bg flex items-center justify-center text-xs text-text-secondary">
                No vertical depth observations found in this region for the selected period.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
