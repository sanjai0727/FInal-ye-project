import React, { useEffect, useState } from "react";
import { api, BoundingBox } from "../api/client";
import { IndianOceanMap } from "../components/IndianOceanMap";
import { PlotlyChart } from "../components/PlotlyChart";

export type LegacyPage = "overview" | "sources" | "integration" | "anomaly" | "forecast" | "reports";

interface Props {
  nav: LegacyPage;
  bbox: BoundingBox;
}

export default function LegacyModules({ nav, bbox }: Props) {
  const [timeMode, setTimeMode] = useState<"historical" | "latest" | "forecast">("latest");
  const [searchQuery, setSearchQuery] = useState("");
  const [summary, setSummary] = useState<any>(null);
  const [datasetsData, setDatasetsData] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Explorer state
  const [expSource, setExpSource] = useState("noaa");
  const [expParam, setExpParam] = useState("sst");
  const [expStart, setExpStart] = useState("2024-01-01");
  const [expEnd, setExpEnd] = useState("2024-06-30");
  const [expDepth, setExpDepth] = useState(5);
  const [expVizType, setExpVizType] = useState<"heatmap" | "contour">("heatmap");
  const [expBbox, setExpBbox] = useState<BoundingBox>(bbox);
  const [selectedCoords, setSelectedCoords] = useState<{ lat: number; lon: number }>({ lat: 14.52, lon: 66.84 });
  const [showRegionPanel, setShowRegionPanel] = useState(false);
  const [hasSelectedArea, setHasSelectedArea] = useState(false);
  const [cursorMode, setCursorMode] = useState<"hand" | "point">("hand");
  const [selMethod, setSelMethod] = useState<"draw" | "coords" | "presets">("draw");
  const [showInspector, setShowInspector] = useState(true);
  const [inspectorMode, setInspectorMode] = useState<"region" | "point">("region");
  const [regionLabel, setRegionLabel] = useState("Arabian Sea Basin");
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [showAnalysisModal, setShowAnalysisModal] = useState(false);
  const [showModulesMenu, setShowModulesMenu] = useState(false);
  const [timelineVal, setTimelineVal] = useState(72);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);
  const [utcTime, setUtcTime] = useState("18:00");
  const [mapResult, setMapResult] = useState<any>(null);
  const [tsResult, setTsResult] = useState<any>(null);
  const [profResult, setProfResult] = useState<any>(null);
  const [expLoading, setExpLoading] = useState(false);

  // Integration state
  const [intSources, setIntSources] = useState<string[]>(["noaa", "copernicus", "argo"]);
  const [intParam, setIntParam] = useState("temperature");
  const [intStart, setIntStart] = useState("2024-01-01");
  const [intEnd, setIntEnd] = useState("2024-02-29");
  const [intDepth, setIntDepth] = useState(5);
  const [intResult, setIntResult] = useState<any>(null);
  const [intLoading, setIntLoading] = useState(false);

  // Anomaly state
  const [anomSource, setAnomSource] = useState("noaa");
  const [anomParam, setAnomParam] = useState("sst_anomaly");
  const [anomStart, setAnomStart] = useState("2024-01-01");
  const [anomEnd, setAnomEnd] = useState("2024-06-30");
  const [anomContam, setAnomContam] = useState(0.03);
  const [anomResult, setAnomResult] = useState<any>(null);
  const [anomLoading, setAnomLoading] = useState(false);

  // Forecast state
  const [fcSource, setFcSource] = useState("noaa");
  const [fcParam, setFcParam] = useState("sst");
  const [fcModel, setFcModel] = useState("gru");
  const [fcHorizon, setFcHorizon] = useState(14);
  const [fcEpochs, setFcEpochs] = useState(12);
  const [fcResult, setFcResult] = useState<any>(null);
  const [fcLoading, setFcLoading] = useState(false);

  // Assistant state
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<{ role: "user" | "assistant"; text: string; mode?: string }[]>([]);
  const [chatLoading, setChatLoading] = useState(false);

  // Reports state
  const [repTitle, setRepTitle] = useState("Indian Ocean Multimodal Intelligence Report");
  const [repRegion, setRepRegion] = useState("Arabian Sea");
  const [repFormat, setRepFormat] = useState<"pdf" | "markdown">("pdf");
  const [repResult, setRepResult] = useState<any>(null);
  const [reportsList, setReportsList] = useState<any[]>([]);
  const [repLoading, setRepLoading] = useState(false);

  useEffect(() => {
    Promise.all([
      api.dashboardSummary(),
      api.datasets(),
      api.health(),
      api.anomalyResults().catch(() => []),
      api.forecastResults().catch(() => []),
      api.listReports().catch(() => []),
    ])
      .then(([sum, ds, hl, anoms, fcs, reps]) => {
        setSummary(sum);
        setDatasetsData(ds);
        setHealth(hl);
        if (anoms?.length) setAnomResult(anoms[0]);
        if (fcs?.length) setFcResult(fcs[0]);
        if (reps?.length) setReportsList(reps);
      })
      .catch((e) => setGlobalError(e.message));
  }, []);

  const loadExplorer = async (overrideSource?: string, overrideParam?: string) => {
    const src = overrideSource ?? expSource;
    const prm = overrideParam ?? expParam;
    setExpLoading(true);
    setGlobalError(null);
    try {
      const m = await api.oceanMap({
        source: src,
        parameter: prm,
        start_date: expStart,
        end_date: expEnd,
        lon_min: expBbox.lon_min,
        lon_max: expBbox.lon_max,
        lat_min: expBbox.lat_min,
        lat_max: expBbox.lat_max,
        depth_m: expDepth,
      });
      setMapResult(m);
      const t = await api.oceanTimeseries({
        source: src,
        parameter: prm,
        start_date: expStart,
        end_date: expEnd,
        lon_min: expBbox.lon_min,
        lon_max: expBbox.lon_max,
        lat_min: expBbox.lat_min,
        lat_max: expBbox.lat_max,
        depth_m: expDepth,
      });
      setTsResult(t);
      if (src === "argo" || (src === "copernicus" && ["temperature", "salinity", "thetao", "so"].includes(prm))) {
        const p = await api.oceanProfile({
          source: src,
          parameter: prm,
          start_date: expStart,
          end_date: expEnd,
          lon_min: expBbox.lon_min,
          lon_max: expBbox.lon_max,
          lat_min: expBbox.lat_min,
          lat_max: expBbox.lat_max,
        });
        setProfResult(p);
      } else {
        setProfResult(null);
      }
    } catch (e: any) {
      setGlobalError(e.message);
    } finally {
      setExpLoading(false);
    }
  };


  useEffect(() => {
    setExpBbox(bbox);
  }, [bbox]);

  const handleRunIntegration = async () => {
    setIntLoading(true);
    setGlobalError(null);
    try {
      const res = await api.runIntegration({
        sources: intSources,
        parameter: intParam,
        start_date: intStart,
        end_date: intEnd,
        bbox: expBbox,
        depth_m: intDepth,
        qc_filter: true,
        save_output: true,
      });
      setIntResult(res);
    } catch (e: any) {
      setGlobalError(e.message);
    } finally {
      setIntLoading(false);
    }
  };

  const handleDetectAnomalies = async () => {
    setAnomLoading(true);
    setGlobalError(null);
    try {
      const res = await api.detectAnomalies({
        source: anomSource,
        parameter: anomParam,
        start_date: anomStart,
        end_date: anomEnd,
        bbox: expBbox,
        contamination: anomContam,
        depth_m: expDepth,
      });
      setAnomResult(res);
    } catch (e: any) {
      setGlobalError(e.message);
    } finally {
      setAnomLoading(false);
    }
  };

  const handleTrainForecast = async () => {
    setFcLoading(true);
    setGlobalError(null);
    try {
      const res = await api.trainForecast({
        source: fcSource,
        parameter: fcParam,
        model_type: fcModel,
        bbox: expBbox,
        start_date: "2020-01-01",
        end_date: "2024-12-31",
        lookback_days: 30,
        horizon_days: fcHorizon,
        epochs: fcEpochs,
      });
      setFcResult(res);
    } catch (e: any) {
      setGlobalError(e.message);
    } finally {
      setFcLoading(false);
    }
  };

  const handleSendChat = async (q?: string) => {
    const question = (q ?? chatInput).trim();
    if (!question) return;
    setChatInput("");
    setChatMessages((prev) => [...prev, { role: "user", text: question }]);
    setChatLoading(true);
    try {
      const res = await api.assistantChat({ question });
      setChatMessages((prev) => [...prev, { role: "assistant", text: res.answer, mode: res.mode }]);
    } catch (e: any) {
      setChatMessages((prev) => [...prev, { role: "assistant", text: `Error: ${e.message}` }]);
    } finally {
      setChatLoading(false);
    }
  };

  const handleGenerateReport = async () => {
    setRepLoading(true);
    setGlobalError(null);
    try {
      const res = await api.generateReport({
        title: repTitle,
        region_name: repRegion,
        bbox: expBbox,
        start_date: expStart,
        end_date: expEnd,
        sources: ["noaa", "copernicus", "argo"],
        format: repFormat,
      });
      setRepResult(res);
      const reps = await api.listReports();
      setReportsList(reps);
    } catch (e: any) {
      setGlobalError(e.message);
    } finally {
      setRepLoading(false);
    }
  };


  return (
    <div className="h-full overflow-y-auto ocean-scroll p-5">
      <div className="max-w-6xl mx-auto">
        {globalError && (
          <div className="mb-4 p-3 rounded-lg bg-anomaly/15 border border-anomaly/50 text-anomaly text-xs flex justify-between items-center">
            <span>{globalError}</span>
            <button onClick={() => setGlobalError(null)} className="underline font-semibold">Dismiss</button>
          </div>
        )}
          {/* 2. OVERVIEW DASHBOARD */}
          {nav === "overview" && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold">Ocean Intelligence Overview</h2>
                <p className="text-xs text-text-secondary">Metrics computed directly from validated Indian Ocean NetCDF archives (2020–2024).</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard title="Total NetCDF Files" value={summary ? String(summary.total_datasets) : "..."} sub={`${summary?.total_storage_gb ?? "..."} GB validated`} />
                <StatCard title="Active Data Sources" value={summary ? `${summary.active_sources} / ${summary.configured_sources}` : "..."} sub="ARGO, Copernicus, NOAA (+NASA)" />
                <StatCard title="Latest Observation" value={summary?.latest_observation_date?.slice(0, 10) ?? "..."} sub="Indian Ocean (20°E–120°E)" />
                <StatCard
                  title="Mean SST (2024-12)"
                  value={summary?.ocean_overview?.mean_sst_c !== undefined ? `${summary.ocean_overview.mean_sst_c} °C` : "..."}
                  sub={`Anomaly: ${summary?.ocean_overview?.mean_sst_anomaly_c ?? "..."} °C`}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-panel-bg border border-border-ocean rounded-xl p-4">
                  <div className="text-xs font-semibold text-primary">Salinity Overview</div>
                  <div className="text-2xl font-bold font-mono mt-1">{summary?.ocean_overview?.mean_surface_salinity_psu ?? "..."} psu</div>
                  <div className="text-xs text-text-muted mt-1">{summary?.ocean_overview?.salinity_reference ?? "Copernicus P1M-m"}</div>
                </div>
                <div className="bg-panel-bg border border-border-ocean rounded-xl p-4">
                  <div className="text-xs font-semibold text-warning">Latest Anomaly Run</div>
                  {summary?.latest_anomaly_summary ? (
                    <>
                      <div className="text-2xl font-bold font-mono mt-1">{summary.latest_anomaly_summary.anomaly_count} flagged</div>
                      <div className="text-xs text-text-muted mt-1">{summary.latest_anomaly_summary.source} / {summary.latest_anomaly_summary.parameter}</div>
                    </>
                  ) : (
                    <div className="text-xs text-text-muted mt-2">Run Isolation Forest in Anomalies tab.</div>
                  )}
                </div>
                <div className="bg-panel-bg border border-border-ocean rounded-xl p-4">
                  <div className="text-xs font-semibold text-highlight">Latest Forecast Model</div>
                  {summary?.latest_forecast_summary ? (
                    <>
                      <div className="text-2xl font-bold font-mono mt-1">{summary.latest_forecast_summary.model_type.toUpperCase()} (MAE {summary.latest_forecast_summary.mae})</div>
                      <div className="text-xs text-text-muted mt-1">RMSE: {summary.latest_forecast_summary.rmse}</div>
                    </>
                  ) : (
                    <div className="text-xs text-text-muted mt-2">Train GRU/LSTM in Forecast tab.</div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 3. DATA SOURCES */}
          {nav === "sources" && (
            <div className="space-y-4">
              <h2 className="text-xl font-bold">Oceanographic Data Sources & Provenance</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(datasetsData?.sources || []).map((s: any) => (
                  <div key={s.id} className="bg-panel-bg border border-border-ocean rounded-xl p-4 space-y-2">
                    <div className="flex justify-between items-center">
                      <h3 className="font-semibold text-base">{s.name}</h3>
                      <span className={`text-[11px] px-2 py-0.5 rounded font-semibold ${s.status === "READY" ? "bg-highlight/20 text-highlight" : "bg-warning/20 text-warning"}`}>
                        {s.status}
                      </span>
                    </div>
                    <p className="text-xs text-text-secondary">{s.description}</p>
                    <div className="text-xs text-text-muted space-y-1 pt-1 font-mono">
                      <div>Files: {s.file_count} (PASS: {s.validated_pass_count}) • Size: {s.total_size_gb} GB</div>
                      <div>Period: {s.start_date || "N/A"} → {s.end_date || "N/A"}</div>
                      <div>Resolution: {s.spatial_resolution}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. DATA INTEGRATION */}
          {nav === "integration" && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-xl font-bold">Multimodal Data Integration</h2>
                  <p className="text-xs text-text-secondary">Align coordinates, units, and ARGO QC flags while preserving provenance.</p>
                </div>
                <button onClick={handleRunIntegration} disabled={intLoading} className="px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs">
                  {intLoading ? "Integrating..." : "Run Multimodal Integration"}
                </button>
              </div>
              <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 flex flex-wrap gap-4 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Parameter</span>
                  <select className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={intParam} onChange={(e) => setIntParam(e.target.value)}>
                    <option value="temperature">Temperature (°C)</option>
                    <option value="salinity">Salinity (psu)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Start</span>
                  <input type="date" className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={intStart} onChange={(e) => setIntStart(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">End</span>
                  <input type="date" className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={intEnd} onChange={(e) => setIntEnd(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Depth (m)</span>
                  <input type="number" className="w-20 bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={intDepth} onChange={(e) => setIntDepth(Number(e.target.value))} />
                </label>
                <div className="flex items-end gap-3">
                  {["noaa", "copernicus", "argo"].map((s) => (
                    <label key={s} className="flex items-center gap-1.5">
                      <input type="checkbox" checked={intSources.includes(s)} onChange={(e) => setIntSources(e.target.checked ? [...intSources, s] : intSources.filter((x) => x !== s))} />
                      {s.toUpperCase()}
                    </label>
                  ))}
                </div>
              </div>
              {intResult && (
                <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 space-y-3 text-xs">
                  <div>Job #{intResult.job_id}: <b>{intResult.total_records}</b> records saved to <code className="text-highlight">{intResult.output_path}</code></div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {Object.entries(intResult.per_source_stats).map(([src, st]: any) => (
                      <div key={src} className="p-3 rounded-lg bg-secondary-bg border border-border-ocean">
                        <div className="font-bold text-primary">{src.toUpperCase()} ({st.status})</div>
                        <div>{st.observation_type}</div>
                        <div className="font-mono mt-1">Count: {st.count} | Mean: {st.mean ?? "N/A"} {st.units ?? ""}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. ANOMALY DETECTION */}
          {nav === "anomaly" && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-xl font-bold">AI Anomaly Detection (Isolation Forest)</h2>
                  <p className="text-xs text-text-secondary">Flags statistical ocean outliers requiring scientific verification.</p>
                </div>
                <button onClick={handleDetectAnomalies} disabled={anomLoading} className="px-4 py-2 rounded-lg bg-warning text-black font-semibold text-xs">
                  {anomLoading ? "Running Isolation Forest..." : "Detect Anomalies"}
                </button>
              </div>
              <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 flex flex-wrap gap-4 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Source</span>
                  <select className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={anomSource} onChange={(e) => setAnomSource(e.target.value)}>
                    <option value="noaa">NOAA OISST v2.1</option>
                    <option value="copernicus">Copernicus P1M-m</option>
                    <option value="argo">ARGO Profiles</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Parameter</span>
                  <select className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={anomParam} onChange={(e) => setAnomParam(e.target.value)}>
                    <option value="sst_anomaly">SST Anomaly (NOAA)</option>
                    <option value="sst">SST (NOAA)</option>
                    <option value="temperature">Temperature</option>
                    <option value="salinity">Salinity</option>
                    <option value="currents">Currents</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Contamination</span>
                  <input type="number" step="0.01" min="0.01" max="0.2" className="w-20 bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={anomContam} onChange={(e) => setAnomContam(Number(e.target.value))} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Start</span>
                  <input type="date" className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={anomStart} onChange={(e) => setAnomStart(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">End</span>
                  <input type="date" className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={anomEnd} onChange={(e) => setAnomEnd(e.target.value)} />
                </label>
              </div>
              {anomResult && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-panel-bg border border-border-ocean rounded-xl p-4">
                    <h3 className="text-xs font-semibold text-anomaly mb-2">Flagged Locations ({anomResult.anomaly_count} / {anomResult.total_samples})</h3>
                    <IndianOceanMap bbox={anomResult.bbox || expBbox} points={anomResult.anomalies || []} pointColor="#F16B65" />
                    <p className="text-[11px] text-text-muted mt-2">{anomResult.model_metadata?.scientific_note}</p>
                  </div>
                  <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 overflow-auto max-h-[420px] ocean-scroll">
                    <h3 className="text-xs font-semibold text-anomaly mb-2">Top Anomaly Scores</h3>
                    <table className="w-full text-xs text-left font-mono">
                      <thead className="text-text-muted border-b border-border-ocean">
                        <tr><th className="py-1.5">Date</th><th>Lat</th><th>Lon</th><th>Value</th><th>Score</th></tr>
                      </thead>
                      <tbody>
                        {(anomResult.anomalies || []).slice(0, 25).map((a: any, idx: number) => (
                          <tr key={idx} className="border-b border-border-subtle">
                            <td className="py-1">{a.time}</td>
                            <td>{a.lat}°</td>
                            <td>{a.lon}°</td>
                            <td>{a.value}</td>
                            <td className="text-anomaly font-semibold">{a.anomaly_score}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 6. PREDICTIVE MONITORING */}
          {nav === "forecast" && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-xl font-bold">Predictive Ocean Monitoring (GRU / LSTM)</h2>
                  <p className="text-xs text-text-secondary">Chronological train/val/test split without leakage; evaluated on held-out test data.</p>
                </div>
                <button onClick={handleTrainForecast} disabled={fcLoading} className="px-4 py-2 rounded-lg bg-highlight text-on-primary font-semibold text-xs">
                  {fcLoading ? "Training Model..." : "Train & Forecast"}
                </button>
              </div>
              <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 flex flex-wrap gap-4 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Source</span>
                  <select className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={fcSource} onChange={(e) => setFcSource(e.target.value)}>
                    <option value="noaa">NOAA OISST v2.1</option>
                    <option value="copernicus">Copernicus P1M-m</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Parameter</span>
                  <select className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={fcParam} onChange={(e) => setFcParam(e.target.value)}>
                    <option value="sst">SST</option>
                    <option value="sst_anomaly">SST Anomaly</option>
                    <option value="temperature">Temperature</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Model</span>
                  <select className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={fcModel} onChange={(e) => setFcModel(e.target.value)}>
                    <option value="gru">GRU</option>
                    <option value="lstm">LSTM</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Horizon</span>
                  <input type="number" className="w-20 bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={fcHorizon} onChange={(e) => setFcHorizon(Number(e.target.value))} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Epochs</span>
                  <input type="number" className="w-20 bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5 font-mono" value={fcEpochs} onChange={(e) => setFcEpochs(Number(e.target.value))} />
                </label>
              </div>
              {fcResult && (
                <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap gap-6 text-xs font-mono">
                    <span>Model: <b>{fcResult.model_type.toUpperCase()}</b></span>
                    <span className="text-highlight">Held-Out MAE: <b>{fcResult.metrics?.mae}</b></span>
                    <span className="text-highlight">Held-Out RMSE: <b>{fcResult.metrics?.rmse}</b></span>
                    <span>Splits: {fcResult.splits?.train} / {fcResult.splits?.val} / {fcResult.splits?.test}</span>
                  </div>
                  <PlotlyChart
                    data={[
                      { type: "scatter", mode: "lines", name: "Held-out Actual", x: (fcResult.test_comparison || []).map((p: any) => p.date), y: (fcResult.test_comparison || []).map((p: any) => p.actual), line: { color: "#00C9D8" } },
                      { type: "scatter", mode: "lines", name: "Test Prediction", x: (fcResult.test_comparison || []).map((p: any) => p.date), y: (fcResult.test_comparison || []).map((p: any) => p.predicted), line: { color: "#F2B84B", dash: "dot" } },
                      { type: "scatter", mode: "lines+markers", name: "Future Forecast", x: (fcResult.future_forecast || []).map((p: any) => p.date), y: (fcResult.future_forecast || []).map((p: any) => p.predicted), line: { color: "#47E3C1", width: 3 } },
                    ]}
                    layout={{ title: "Actual vs Predicted & Future Forecast", xaxis: { title: "Date" }, yaxis: { title: fcResult.units || "Value" } }}
                    height={350}
                  />
                </div>
              )}
            </div>
          )}

          {/* 8. REPORTS */}
          {nav === "reports" && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-xl font-bold">Analytical Reports</h2>
                  <p className="text-xs text-text-secondary">Generate downloadable PDF or Markdown reports from real computed ocean metrics.</p>
                </div>
                <button onClick={handleGenerateReport} disabled={repLoading} className="px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs">
                  {repLoading ? "Generating..." : "Generate Report"}
                </button>
              </div>
              <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 flex flex-wrap gap-4 text-xs">
                <label className="flex flex-col gap-1 flex-1 min-w-[220px]">
                  <span className="text-text-muted">Title</span>
                  <input className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={repTitle} onChange={(e) => setRepTitle(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Region</span>
                  <input className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={repRegion} onChange={(e) => setRepRegion(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">Format</span>
                  <select className="bg-primary-bg border border-border-ocean rounded px-2.5 py-1.5" value={repFormat} onChange={(e) => setRepFormat(e.target.value as any)}>
                    <option value="pdf">PDF</option>
                    <option value="markdown">Markdown (.md)</option>
                  </select>
                </label>
              </div>
              {repResult && (
                <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-highlight">Report #{repResult.report_id} Generated</span>
                    <a href={repResult.download_url} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded bg-highlight text-on-primary font-semibold">
                      Download {repResult.format.toUpperCase()}
                    </a>
                  </div>
                  <pre className="bg-primary-bg p-3 rounded overflow-x-auto text-text-secondary font-mono">{repResult.markdown_preview}</pre>
                </div>
              )}
              <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 text-xs">
                <div className="font-semibold mb-2">Generated Reports History</div>
                {reportsList.map((r) => (
                  <div key={r.report_id} className="flex justify-between py-2 border-b border-border-subtle">
                    <span>#{r.report_id} {r.title} ({r.region_name})</span>
                    <a href={r.download_url} className="text-primary underline">Download {r.format.toUpperCase()}</a>
                  </div>
                ))}
              </div>
            </div>
          )}

      </div>
    </div>
  );
}

function StatCard({ title, value, sub }: { title: string; value: string; sub: string }) {
  return (
    <div className="bg-panel-bg border border-border-ocean rounded-xl p-4">
      <div className="text-xs text-text-muted">{title}</div>
      <div className="text-2xl font-bold font-mono text-text-primary mt-1">{value}</div>
      <div className="text-xs text-primary mt-1">{sub}</div>
    </div>
  );
}
