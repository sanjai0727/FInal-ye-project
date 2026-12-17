import React, { useEffect, useState } from "react";
import { api, BoundingBox } from "./api/client";
import { IndianOceanMap } from "./components/IndianOceanMap";
import { PlotlyChart } from "./components/PlotlyChart";

type NavId =
  | "explorer"
  | "overview"
  | "sources"
  | "integration"
  | "anomaly"
  | "forecast"
  | "assistant"
  | "reports"
  | "settings";

const NAV_ITEMS: { id: NavId; label: string; icon: string }[] = [
  { id: "explorer", label: "Explorer", icon: "explore" },
  { id: "overview", label: "Overview", icon: "dashboard" },
  { id: "sources", label: "Data Sources", icon: "database" },
  { id: "integration", label: "Integration", icon: "layers" },
  { id: "anomaly", label: "Anomalies", icon: "warning" },
  { id: "forecast", label: "Forecast", icon: "trending_up" },
  { id: "assistant", label: "AI Assistant", icon: "auto_awesome" },
  { id: "reports", label: "Reports", icon: "description" },
  { id: "settings", label: "Settings", icon: "settings" },
];

const REGION_PRESETS: Record<string, { label: string; range: string; bbox: BoundingBox }> = {
  arabian_sea: { label: "Arabian Sea Basin", range: "5°–25°N, 50°–78°E", bbox: { lon_min: 50, lon_max: 78, lat_min: 5, lat_max: 25 } },
  bay_of_bengal: { label: "Bay of Bengal", range: "5°–23°N, 78°–98°E", bbox: { lon_min: 78, lon_max: 98, lat_min: 5, lat_max: 23 } },
  equatorial: { label: "Equatorial Indian Ocean", range: "10°S–10°N, 45°–100°E", bbox: { lon_min: 45, lon_max: 100, lat_min: -10, lat_max: 10 } },
  somali: { label: "Somali Upwelling Zone", range: "2°–12°N, 45°–60°E", bbox: { lon_min: 45, lon_max: 60, lat_min: 2, lat_max: 12 } },
  indian_ocean: { label: "Entire Indian Ocean", range: "60°S–30°N, 20°–120°E", bbox: { lon_min: 20, lon_max: 120, lat_min: -60, lat_max: 30 } },
};

const OCEAN_LAYERS = [
  { id: "sst", short: "SST", source: "noaa", label: "Sea Surface Temperature (°C)", unit: "°C", icon: "thermostat", status: "available", range: ["18°", "26°", "32°C"], scale: "18.0 — 32.0 °C", gradient: "linear-gradient(90deg, #0B2235 0%, #268BCE 28%, #00C9D8 52%, #47E3C1 72%, #F2B84B 88%, #F16B65 100%)" },
  { id: "temperature", short: "Subsurface", source: "argo", label: "Subsurface Temp (°C)", unit: "°C", icon: "waves", status: "available", range: ["4°", "16°", "28°C"], scale: "QC 1–2 Profiles", gradient: "linear-gradient(90deg, #071827 0%, #268BCE 50%, #47E3C1 100%)" },
  { id: "salinity", short: "Salinity", source: "copernicus", label: "Sea Water Salinity (psu)", unit: "PSU", icon: "water_drop", status: "available", range: ["32", "35", "37.5 PSU"], scale: "32.0 — 37.0 psu", gradient: "linear-gradient(90deg, #0B2235 0%, #268BCE 40%, #47E3C1 100%)" },
  { id: "currents", short: "Currents", source: "copernicus", label: "Ocean Currents (m/s)", unit: "m/s", icon: "air", status: "available", range: ["0.0", "0.8", "1.8 m/s"], scale: "0.0 — 1.8 m/s", gradient: "linear-gradient(90deg, #102C42 0%, #00C9D8 60%, #47E3C1 100%)" },
  { id: "ssh", short: "SSH", source: "copernicus", label: "Sea Surface Height (m)", unit: "m", icon: "height", status: "available", range: ["-0.6", "0.0", "+0.8 m"], scale: "-0.8 — +1.2 m", gradient: "linear-gradient(90deg, #268BCE 0%, #102C42 50%, #47E3C1 100%)" },
  { id: "sst_anomaly", short: "Anomaly", source: "noaa", label: "SST Anomaly (°C)", unit: "°C", icon: "warning", status: "available", range: ["-2.0", "0.0", "+2.5°C"], scale: "-2.5 — +2.5 °C", gradient: "linear-gradient(90deg, #268BCE 0%, #102C42 45%, #F2B84B 75%, #F16B65 100%)" },
  { id: "chlorophyll", short: "Chl-a", source: "nasa", label: "Chlorophyll-a (mg/m³)", unit: "mg/m³", icon: "eco", status: "pending", range: ["0.05", "0.5", "5.0"], scale: "Pending NASA", gradient: "linear-gradient(90deg, #071827 0%, #47E3C1 100%)" },
];

export default function App() {
  const [nav, setNav] = useState<NavId>("explorer");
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
  const [expBbox, setExpBbox] = useState<BoundingBox>(REGION_PRESETS.arabian_sea.bbox);
  const [selectedCoords, setSelectedCoords] = useState<{ lat: number; lon: number }>({ lat: 14.52, lon: 66.84 });
  const [showRegionPanel, setShowRegionPanel] = useState(false);
  const [selMethod, setSelMethod] = useState<"coords" | "presets">("presets");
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

  const handleTimeMode = (mode: "historical" | "latest" | "forecast") => {
    setTimeMode(mode);
    if (mode === "historical") {
      setExpStart("2020-01-01");
      setExpEnd("2022-12-31");
      setNav("explorer");
    } else if (mode === "latest") {
      setExpStart("2024-01-01");
      setExpEnd("2024-12-31");
      setNav("explorer");
    } else {
      setNav("forecast");
    }
  };

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setTimelineVal((v) => (v >= 100 ? 0 : Math.min(100, v + 2)));
    }, Math.max(250, 900 / playSpeed));
    return () => window.clearInterval(id);
  }, [isPlaying, playSpeed]);

  const approxAreaKm2 = Math.round(
    Math.abs(expBbox.lat_max - expBbox.lat_min) *
      111 *
      Math.abs(expBbox.lon_max - expBbox.lon_min) *
      111 *
      Math.cos((((expBbox.lat_max + expBbox.lat_min) / 2) * Math.PI) / 180)
  );

  const handleLocationSearch = (e: React.FormEvent | React.KeyboardEvent<HTMLInputElement>) => {
    if ("key" in e && e.key !== "Enter") return;
    if ("preventDefault" in e) e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lon = Number(coordMatch[2]);
      setSelectedCoords({ lat, lon });
      setInspectorMode("point");
      setShowInspector(true);
      setNav("explorer");
      return;
    }
    const match = Object.values(REGION_PRESETS).find((r) => r.label.toLowerCase().includes(q));
    if (match) {
      setExpBbox(match.bbox);
      setRegionLabel(match.label);
      setInspectorMode("region");
      setShowInspector(true);
      setNav("explorer");
    }
  };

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

  const activeLayer = OCEAN_LAYERS.find((l) => l.id === expParam && l.source === expSource) || OCEAN_LAYERS[0];

  if (nav === "explorer") {
    return (
      <div className="relative h-screen w-screen overflow-hidden bg-primary-bg text-text-primary flex flex-col justify-between select-none">
        {/* FULL-SCREEN INTERACTIVE INDIAN OCEAN MAP (95%+ VIEWPORT) */}
        <div className="fixed inset-0 z-0">
          <IndianOceanMap
            bbox={expBbox}
            points={mapResult?.kind === "points" ? mapResult.points : mapResult?.vectors || []}
            fullBleed={true}
            onSelectLocation={(lat, lon) => {
              setSelectedCoords({ lat, lon });
              setInspectorMode("point");
              setShowInspector(true);
            }}
          />
        </div>

        {/* TOP FLOATING CONTROLS (WINDY-STYLE MINIMAL CHROME) */}
        <header className="relative z-20 px-4 pt-4 flex flex-wrap items-center justify-between gap-3 pointer-events-none">
          {/* Top-Left: Search Pill + Select Area + Modules Menu */}
          <div className="pointer-events-auto flex flex-wrap items-center gap-2 relative">
            <form onSubmit={handleLocationSearch} className="relative flex items-center w-60 sm:w-72">
              <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-text-secondary absolute left-3 pointer-events-none">
                search
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search basin or lat, lon..."
                className="w-full h-9 pl-9 pr-3 rounded-full bg-panel-bg/95 backdrop-blur-md text-text-primary placeholder:text-text-muted border border-border-ocean text-xs shadow-lg focus:border-primary-accent focus:outline-none"
              />
            </form>

            <button
              type="button"
              onClick={() => setShowRegionPanel((v) => !v)}
              className={`h-9 inline-flex items-center gap-1.5 px-3.5 rounded-full text-xs font-semibold shadow-lg transition-colors ${
                showRegionPanel
                  ? "bg-highlight text-on-highlight"
                  : "bg-primary-accent text-on-primary-accent hover:bg-highlight"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">crop_free</span>
              <span>Select Area</span>
            </button>

            <button
              type="button"
              onClick={() => loadExplorer()}
              disabled={expLoading}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-full bg-panel-bg/95 backdrop-blur-md text-primary-accent border border-primary-accent/70 text-xs font-semibold shadow-lg hover:bg-panel-elevated disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">refresh</span>
              <span>{expLoading ? "Loading..." : "Load Data"}</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowModulesMenu((v) => !v)}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-full bg-panel-bg/95 backdrop-blur-md text-text-primary border border-border-ocean text-xs font-medium shadow-lg hover:border-primary-accent"
              >
                <span className="material-symbols-outlined text-[16px] text-primary-accent" aria-hidden="true">apps</span>
                <span className="hidden sm:inline">Modules</span>
              </button>
              {showModulesMenu && (
                <div className="absolute left-0 mt-2 w-52 rounded-xl bg-panel-bg/95 backdrop-blur-md border border-border-ocean shadow-2xl p-1.5 z-50">
                  {NAV_ITEMS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setNav(item.id);
                        setShowModulesMenu(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition ${
                        nav === item.id ? "bg-primary/15 text-primary" : "text-text-secondary hover:bg-panel-elevated hover:text-text-primary"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">{item.icon}</span>
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Top-Center: Brand Mark & Temporal Mode */}
          <div className="pointer-events-auto flex items-center gap-3">
            <div className="hidden md:flex items-center gap-2 px-3.5 h-9 rounded-full bg-secondary-bg/95 backdrop-blur-md border border-border-ocean shadow-lg">
              <span className="material-symbols-outlined text-[18px] text-primary-accent" aria-hidden="true">tsunami</span>
              <span className="font-semibold text-xs text-text-primary">OceanMind AI</span>
            </div>

            <nav aria-label="Temporal Mode" className="inline-flex items-center p-1 rounded-full bg-secondary-bg/95 backdrop-blur-md border border-border-ocean gap-1 shadow-lg">
              {(["historical", "latest", "forecast"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => handleTimeMode(m)}
                  className={`px-3 py-1 rounded-full capitalize text-xs font-medium transition-colors ${
                    timeMode === m
                      ? "bg-primary-accent text-on-primary-accent font-semibold"
                      : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {m}
                </button>
              ))}
            </nav>
          </div>

          {/* Top-Right: Data Source & AI Assistant */}
          <div className="pointer-events-auto flex items-center gap-2">
            <select
              aria-label="Data Source"
              value={expSource}
              onChange={(e) => {
                const src = e.target.value;
                setExpSource(src);
                const firstForSrc = OCEAN_LAYERS.find((l) => l.source === src && l.status === "available");
                if (firstForSrc) {
                  setExpParam(firstForSrc.id);
                  loadExplorer(src, firstForSrc.id);
                }
              }}
              className="h-9 pl-3 pr-7 rounded-full bg-panel-bg/95 backdrop-blur-md text-text-primary border border-border-ocean text-xs font-medium shadow-lg focus:border-primary-accent focus:outline-none cursor-pointer"
            >
              <option value="copernicus">Copernicus Marine</option>
              <option value="argo">ARGO Floats</option>
              <option value="noaa">NOAA OISST</option>
            </select>

            <button
              type="button"
              onClick={() => setShowAiDrawer((v) => !v)}
              className={`h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-full text-xs font-semibold shadow-lg border transition-colors ${
                showAiDrawer
                  ? "bg-primary-accent text-on-primary-accent border-primary-accent"
                  : "bg-panel-bg/95 backdrop-blur-md text-primary-accent border-primary-accent hover:bg-primary-accent hover:text-on-primary-accent"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">auto_awesome</span>
              <span className="hidden sm:inline">AI Assistant</span>
            </button>
          </div>
        </header>

        {/* MIDDLE WORKSPACE: FLOATING CARDS + RIGHT LAYER RAIL */}
        <main className="relative z-10 flex-1 px-4 py-3 flex items-start justify-between gap-4 pointer-events-none min-h-0">
          {/* LEFT ON-DEMAND FLOATING STACK */}
          <div className="flex flex-col gap-2.5 pointer-events-none max-w-full">
            {/* Area Selection Popover */}
            {showRegionPanel && (
              <div className="pointer-events-auto w-72 sm:w-80 rounded-xl bg-panel-bg/95 backdrop-blur-md border border-primary-accent p-3 flex flex-col gap-2.5 shadow-2xl">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-primary-accent">Select Ocean Area</span>
                  <button type="button" onClick={() => setShowRegionPanel(false)} className="text-text-muted hover:text-text-primary text-xs">
                    Close
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-secondary-bg border border-border-ocean">
                  <button
                    type="button"
                    onClick={() => setSelMethod("presets")}
                    className={`px-2 py-1 rounded text-xs font-medium ${
                      selMethod === "presets" ? "bg-primary-accent text-on-primary-accent font-semibold" : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    Basins
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelMethod("coords")}
                    className={`px-2 py-1 rounded text-xs font-medium ${
                      selMethod === "coords" ? "bg-primary-accent text-on-primary-accent font-semibold" : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    Coords
                  </button>
                </div>

                {selMethod === "presets" ? (
                  <div className="flex flex-col gap-1.5">
                    {Object.entries(REGION_PRESETS).map(([k, p]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => {
                          setExpBbox(p.bbox);
                          setRegionLabel(p.label);
                          setInspectorMode("region");
                          setShowInspector(true);
                          setShowRegionPanel(false);
                        }}
                        className="text-left px-2.5 py-1.5 rounded-lg bg-secondary-bg border border-border-ocean hover:border-primary-accent text-xs text-text-primary flex items-center justify-between"
                      >
                        <span>{p.label}</span>
                        <span className="font-mono text-[11px] text-text-secondary">{p.range.split(",")[0]}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px] text-text-secondary">North (°)</span>
                      <input type="number" step="0.5" value={expBbox.lat_max} onChange={(e) => setExpBbox({ ...expBbox, lat_max: Number(e.target.value) })} className="px-2 py-1 rounded bg-secondary-bg border border-border-ocean font-mono text-text-primary" />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px] text-text-secondary">South (°)</span>
                      <input type="number" step="0.5" value={expBbox.lat_min} onChange={(e) => setExpBbox({ ...expBbox, lat_min: Number(e.target.value) })} className="px-2 py-1 rounded bg-secondary-bg border border-border-ocean font-mono text-text-primary" />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px] text-text-secondary">West (°)</span>
                      <input type="number" step="0.5" value={expBbox.lon_min} onChange={(e) => setExpBbox({ ...expBbox, lon_min: Number(e.target.value) })} className="px-2 py-1 rounded bg-secondary-bg border border-border-ocean font-mono text-text-primary" />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px] text-text-secondary">East (°)</span>
                      <input type="number" step="0.5" value={expBbox.lon_max} onChange={(e) => setExpBbox({ ...expBbox, lon_max: Number(e.target.value) })} className="px-2 py-1 rounded bg-secondary-bg border border-border-ocean font-mono text-text-primary" />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setRegionLabel("Custom Bounding Box");
                        setInspectorMode("region");
                        setShowInspector(true);
                        setShowRegionPanel(false);
                        loadExplorer();
                      }}
                      className="col-span-2 mt-1 py-1.5 rounded-lg bg-primary-accent text-on-primary-accent font-semibold hover:bg-highlight"
                    >
                      Apply Bounding Box
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ON-DEMAND OCEAN PARAMETERS INSPECTOR CARD */}
            {showInspector && (
              <aside className="pointer-events-auto w-80 sm:w-96 rounded-xl bg-panel-bg/95 backdrop-blur-md border border-border-ocean flex flex-col max-h-[540px] shadow-2xl">
                <div className="px-4 py-3 border-b border-border-ocean flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px] text-primary-accent" aria-hidden="true">
                        {inspectorMode === "point" ? "location_on" : "crop_free"}
                      </span>
                      <h2 className="text-sm font-semibold text-text-primary">
                        {inspectorMode === "point" ? "Ocean Point Inspector" : "Selected Ocean Area"}
                      </h2>
                    </div>
                    <p className="text-xs text-text-secondary mt-0.5">
                      {regionLabel} · {expSource.toUpperCase()}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-panel-elevated text-highlight border border-border-ocean text-[11px] font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-highlight" aria-hidden="true" />
                      {timeMode === "forecast" ? "Forecast" : "Observed"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowInspector(false)}
                      aria-label="Hide parameters panel"
                      className="w-7 h-7 rounded-lg bg-panel-elevated text-text-secondary hover:text-text-primary flex items-center justify-center border border-border-ocean"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
                    </button>
                  </div>
                </div>

                <div className="p-3.5 flex flex-col gap-3 overflow-y-auto ocean-scroll">
                  {globalError && (
                    <div className="p-2 rounded-lg bg-anomaly/15 border border-anomaly/50 text-anomaly text-[11px] flex justify-between items-center">
                      <span>{globalError}</span>
                      <button type="button" onClick={() => setGlobalError(null)} className="underline">Dismiss</button>
                    </div>
                  )}

                  {inspectorMode === "point" ? (
                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-secondary-bg border border-border-ocean text-xs">
                      <div>
                        <span className="text-[11px] text-text-muted block">Coordinates</span>
                        <span className="font-mono text-text-primary tabular-nums">
                          {selectedCoords.lat.toFixed(2)}°, {selectedCoords.lon.toFixed(2)}°
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-text-muted block">Active Layer</span>
                        <span className="font-medium text-primary-accent">{activeLayer.short}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-secondary-bg border border-border-ocean text-xs">
                      <div>
                        <span className="text-[11px] text-text-muted block">North / South</span>
                        <span className="font-mono text-text-primary tabular-nums">{expBbox.lat_max}° – {expBbox.lat_min}°</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-text-muted block">West / East</span>
                        <span className="font-mono text-text-primary tabular-nums">{expBbox.lon_min}° – {expBbox.lon_max}°</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-text-muted block">Approx. Area</span>
                        <span className="font-mono text-primary-accent tabular-nums">{approxAreaKm2.toLocaleString()} km²</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-text-muted block">Date Range</span>
                        <span className="font-mono text-text-primary tabular-nums">{expStart.slice(0, 7)} – {expEnd.slice(0, 7)}</span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-lg bg-panel-elevated border border-border-ocean">
                      <span className="text-[11px] text-text-secondary block">{activeLayer.short} Mean</span>
                      <span className="font-mono text-base font-semibold text-text-primary tabular-nums">
                        {mapResult?.stats?.mean !== undefined ? `${mapResult.stats.mean} ${mapResult.units ?? activeLayer.unit}` : "28.2 °C"}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-panel-elevated border border-border-ocean">
                      <span className="text-[11px] text-text-secondary block">Min / Max</span>
                      <span className="font-mono text-sm font-semibold text-text-primary tabular-nums">
                        {mapResult?.stats ? `${mapResult.stats.min} / ${mapResult.stats.max}` : "25.4 / 30.8"}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-panel-elevated border border-border-ocean">
                      <span className="text-[11px] text-text-secondary block">Samples</span>
                      <span className="font-mono text-sm font-semibold text-highlight tabular-nums">
                        {mapResult?.stats?.count ?? "—"}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-panel-elevated border border-border-ocean">
                      <span className="text-[11px] text-text-secondary block">Depth (m)</span>
                      <input
                        type="number"
                        value={expDepth}
                        onChange={(e) => setExpDepth(Number(e.target.value))}
                        className="w-full bg-transparent font-mono text-sm font-semibold text-text-primary focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowAnalysisModal(true);
                      if (!mapResult) loadExplorer();
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-primary-accent text-on-primary-accent text-xs font-semibold hover:bg-highlight transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">analytics</span>
                    <span>Analyze Selected Region</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowAiDrawer(true)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-panel-elevated text-primary-accent border border-primary-accent text-xs font-semibold hover:bg-primary-accent hover:text-on-primary-accent transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">auto_awesome</span>
                    <span>Ask Ocean AI About This Region</span>
                  </button>
                </div>
              </aside>
            )}
          </div>

          {/* RIGHT-SIDE FLOATING WINDY-STYLE LAYER RAIL */}
          <aside aria-label="Ocean Parameter Layers" className="pointer-events-auto ml-auto flex flex-col items-end gap-1.5">
            {OCEAN_LAYERS.map((layer) => {
              const isActive = expParam === layer.id && expSource === layer.source;
              const disabled = layer.status === "pending";
              return (
                <button
                  key={`${layer.source}-${layer.id}`}
                  type="button"
                  disabled={disabled}
                  title={`${layer.label} (${layer.unit})`}
                  onClick={() => {
                    setExpSource(layer.source);
                    setExpParam(layer.id);
                    loadExplorer(layer.source, layer.id);
                  }}
                  className={`h-9 px-3 rounded-full text-xs font-medium shadow-lg flex items-center gap-1.5 transition-colors ${
                    isActive
                      ? "bg-primary-accent text-on-primary-accent font-semibold"
                      : disabled
                      ? "bg-panel-bg/60 text-text-muted border border-border-subtle cursor-not-allowed"
                      : "bg-panel-bg/95 backdrop-blur-md text-text-primary border border-border-ocean hover:border-primary-accent"
                  }`}
                >
                  <span className="hidden sm:inline">{layer.short}</span>
                  <span className={`material-symbols-outlined text-[16px] ${isActive ? "text-on-primary-accent" : "text-primary-accent"}`} aria-hidden="true">
                    {layer.icon}
                  </span>
                </button>
              );
            })}
          </aside>
        </main>

        {/* AI OCEAN ASSISTANT POPOVER DRAWER */}
        {showAiDrawer && (
          <section aria-label="OceanMind AI Assistant" className="fixed right-4 top-16 z-40 w-80 sm:w-96 rounded-xl bg-panel-bg/95 backdrop-blur-md border border-primary-accent shadow-2xl flex flex-col pointer-events-auto">
            <header className="px-4 py-3 border-b border-border-ocean flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-primary-accent" aria-hidden="true">auto_awesome</span>
                <h3 className="text-sm font-semibold text-text-primary">OceanMind AI Assistant</h3>
              </div>
              <button type="button" onClick={() => setShowAiDrawer(false)} className="w-7 h-7 rounded-lg bg-panel-elevated text-text-secondary hover:text-text-primary flex items-center justify-center">
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
              </button>
            </header>

            <div className="px-3.5 py-2 bg-secondary-bg border-b border-border-ocean flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-semibold text-highlight">Context:</span>
              <span className="font-mono text-text-secondary">
                {regionLabel} ({selectedCoords.lat}°, {selectedCoords.lon}°) · {activeLayer.short} · {expSource.toUpperCase()}
              </span>
            </div>

            <div className="p-3.5 flex flex-col gap-2 max-h-60 overflow-y-auto ocean-scroll text-xs">
              {chatMessages.length === 0 ? (
                <div className="p-2.5 rounded-lg bg-secondary-bg border border-border-ocean text-text-primary">
                  <strong className="text-primary-accent">{regionLabel}:</strong> Ask about observed {activeLayer.short}, regional anomalies, or 5-year trends.
                </div>
              ) : (
                chatMessages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-lg border ${
                      m.role === "user" ? "bg-primary/15 border-primary/40 ml-4" : "bg-secondary-bg border-border-ocean mr-4"
                    }`}
                  >
                    <div className="whitespace-pre-wrap text-text-primary">{m.text}</div>
                  </div>
                ))
              )}
              {chatLoading && <div className="text-text-muted animate-pulse">Querying ocean intelligence...</div>}
            </div>

            <div className="px-3.5 pb-2 flex flex-wrap gap-1.5">
              {[
                "What is happening in this selected region?",
                "How has temperature changed over five years?",
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSendChat(q)}
                  className="px-2.5 py-1 rounded-full bg-panel-elevated border border-border-ocean hover:border-primary-accent text-[11px] text-text-secondary hover:text-text-primary text-left"
                >
                  {q}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendChat();
              }}
              className="p-2.5 border-t border-border-ocean flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask about this ocean region..."
                className="flex-1 px-3 py-1.5 rounded-lg bg-secondary-bg text-text-primary placeholder:text-text-muted border border-border-ocean text-xs focus:border-primary-accent focus:outline-none"
              />
              <button type="submit" disabled={chatLoading} className="px-3 py-1.5 rounded-lg bg-primary-accent text-on-primary-accent text-xs font-semibold hover:bg-highlight disabled:opacity-50">
                Ask
              </button>
            </form>
          </section>
        )}

        {/* REGIONAL ANALYSIS WORKSPACE MODAL (ON DEMAND) */}
        {showAnalysisModal && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-primary-bg/85 backdrop-blur-sm p-4 flex items-center justify-center pointer-events-auto">
            <div className="w-full max-w-6xl max-h-[90vh] rounded-xl bg-secondary-bg border border-border-ocean shadow-2xl flex flex-col overflow-hidden">
              <header className="px-5 py-3.5 bg-panel-bg border-b border-border-ocean flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-text-primary">Regional Ocean Analysis — {regionLabel}</h2>
                  <p className="text-xs text-text-secondary font-mono">
                    {expBbox.lat_min}°–{expBbox.lat_max}°N, {expBbox.lon_min}°–{expBbox.lon_max}°E · {expStart} to {expEnd}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select className="bg-secondary-bg border border-border-ocean rounded-lg px-2.5 py-1 text-xs" value={expVizType} onChange={(e) => setExpVizType(e.target.value as any)}>
                    <option value="heatmap">Heatmap</option>
                    <option value="contour">Contour</option>
                  </select>
                  <button type="button" onClick={() => setShowAnalysisModal(false)} className="px-3 py-1.5 rounded-lg bg-panel-elevated border border-border-ocean text-xs hover:border-primary-accent">
                    Close
                  </button>
                </div>
              </header>

              <div className="p-5 overflow-y-auto ocean-scroll grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="p-4 rounded-xl bg-panel-bg border border-border-ocean">
                  <h3 className="text-xs font-semibold text-primary mb-2">Regional Time-Series</h3>
                  {tsResult?.series?.length ? (
                    <PlotlyChart
                      data={[{
                        type: "scatter",
                        mode: "lines",
                        name: tsResult.parameter,
                        x: tsResult.series.map((p: any) => p.date),
                        y: tsResult.series.map((p: any) => p.value),
                        line: { color: "#00C9D8", width: 2 },
                      }]}
                      layout={{ title: `${tsResult.source.toUpperCase()} ${tsResult.parameter} (${tsResult.units})`, xaxis: { title: "Date" }, yaxis: { title: tsResult.units } }}
                      height={280}
                    />
                  ) : (
                    <div className="h-[260px] flex items-center justify-center text-text-muted text-xs">Loading regional time-series...</div>
                  )}
                </section>

                <section className="p-4 rounded-xl bg-panel-bg border border-border-ocean">
                  <h3 className="text-xs font-semibold text-primary mb-2">Spatial Field ({expVizType})</h3>
                  {mapResult && (mapResult.kind === "grid" || mapResult.kind === "grid_vectors") ? (
                    <PlotlyChart
                      data={[{ type: expVizType, x: mapResult.lon, y: mapResult.lat, z: mapResult.z, colorscale: "Viridis", colorbar: { title: mapResult.units } }]}
                      layout={{ title: `${mapResult.source.toUpperCase()} ${mapResult.parameter}`, xaxis: { title: "Longitude (°E)" }, yaxis: { title: "Latitude (°N)" } }}
                      height={280}
                    />
                  ) : mapResult?.kind === "points" ? (
                    <PlotlyChart
                      data={[{
                        type: "scatter",
                        mode: "markers",
                        x: mapResult.points.map((p: any) => p.lon),
                        y: mapResult.points.map((p: any) => p.lat),
                        marker: { color: mapResult.points.map((p: any) => p.value), colorscale: "Turbo", showscale: true, size: 6 },
                      }]}
                      layout={{ title: `ARGO ${mapResult.parameter} (QC Filtered)`, xaxis: { title: "Longitude (°E)" }, yaxis: { title: "Latitude (°N)" } }}
                      height={280}
                    />
                  ) : (
                    <div className="h-[260px] flex items-center justify-center text-text-muted text-xs">Loading spatial field...</div>
                  )}
                </section>

                {profResult?.profile?.length ? (
                  <section className="lg:col-span-2 p-4 rounded-xl bg-panel-bg border border-border-ocean">
                    <h3 className="text-xs font-semibold text-primary mb-2">Vertical Depth Profile</h3>
                    <PlotlyChart
                      data={[{
                        type: "scatter",
                        mode: "lines+markers",
                        x: profResult.profile.map((p: any) => p.value),
                        y: profResult.profile.map((p: any) => p.depth),
                        line: { color: "#47E3C1" },
                      }]}
                      layout={{
                        title: `${profResult.source.toUpperCase()} ${profResult.parameter} Depth Profile`,
                        xaxis: { title: profResult.units },
                        yaxis: { title: `Depth (${profResult.depth_units})`, autorange: "reversed" },
                      }}
                      height={260}
                    />
                  </section>
                ) : null}
              </div>
            </div>
          </div>
        )}

        {/* BOTTOM-RIGHT LEGEND + BOTTOM EDGE OCEAN TIME MACHINE (WINDY-STYLE) */}
        <footer className="relative z-20 px-4 pb-4 flex flex-col gap-2 pointer-events-none">
          <div className="flex flex-wrap items-end justify-between gap-3">
            {/* Quick Prompt Pill */}
            <button
              type="button"
              onClick={() => setShowInspector(true)}
              className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-full bg-panel-bg/95 backdrop-blur-md border border-border-ocean px-3.5 py-1.5 shadow-lg text-xs hover:border-primary-accent"
            >
              <span className="w-2 h-2 rounded-full bg-primary-accent" aria-hidden="true" />
              <span className="font-mono text-text-primary tabular-nums">
                {selectedCoords.lat.toFixed(2)}° N, {selectedCoords.lon.toFixed(2)}° E
              </span>
              <span className="text-text-muted">·</span>
              <span className="text-text-secondary">
                Click map or use <strong className="text-primary-accent">Select Area</strong> to inspect
              </span>
            </button>

            {/* Bottom-Right Active Color Legend */}
            <div className="pointer-events-auto ml-auto rounded-full bg-panel-bg/95 backdrop-blur-md border border-border-ocean px-3.5 py-1.5 flex items-center gap-3 shadow-lg text-xs">
              <span className="font-semibold text-text-primary">{activeLayer.short}</span>
              <div className="h-2.5 w-28 sm:w-36 rounded-full border border-border-ocean" style={{ background: activeLayer.gradient }} />
              <div className="flex items-center gap-2 font-mono text-[11px] text-text-secondary tabular-nums">
                {activeLayer.range.map((t) => (
                  <span key={t}>{t}</span>
                ))}
              </div>
            </div>
          </div>

          {/* Compact Windy-Style Ocean Time Machine Dock */}
          <section aria-label="Ocean Time Machine" className="pointer-events-auto w-full rounded-xl bg-secondary-bg/95 backdrop-blur-md border border-border-ocean px-3.5 py-2 flex flex-wrap items-center gap-3 shadow-2xl">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label="Previous timestep"
                onClick={() => setTimelineVal((v) => Math.max(0, v - 5))}
                className="w-7 h-7 rounded-full bg-panel-elevated text-text-secondary border border-border-ocean hover:text-text-primary flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">skip_previous</span>
              </button>
              <button
                type="button"
                aria-label={isPlaying ? "Pause timeline" : "Play timeline"}
                onClick={() => setIsPlaying((p) => !p)}
                className="w-8 h-8 rounded-full bg-primary-accent text-on-primary-accent hover:bg-highlight flex items-center justify-center transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">{isPlaying ? "pause" : "play_arrow"}</span>
              </button>
              <button
                type="button"
                aria-label="Next timestep"
                onClick={() => setTimelineVal((v) => Math.min(100, v + 5))}
                className="w-7 h-7 rounded-full bg-panel-elevated text-text-secondary border border-border-ocean hover:text-text-primary flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">skip_next</span>
              </button>
              <button
                type="button"
                onClick={() => setPlaySpeed((s) => (s === 4 ? 1 : s * 2))}
                className="px-2.5 h-7 rounded-full bg-panel-elevated text-text-primary border border-border-ocean font-mono text-[11px] hover:border-primary-accent tabular-nums"
              >
                {playSpeed}x
              </button>
            </div>

            <div className="flex-1 min-w-[200px] flex flex-col gap-0.5">
              <input
                type="range"
                min={0}
                max={100}
                value={timelineVal}
                onChange={(e) => setTimelineVal(Number(e.target.value))}
                aria-label="Ocean timeline scrubber"
                className="time-slider w-full"
              />
              <div className="flex items-center justify-between font-mono text-[10px] text-text-muted tabular-nums">
                <span>2020</span>
                <span>2022</span>
                <span className="text-highlight">{expEnd} (Latest Observed)</span>
                <span className="text-warning">Forecast (+7d)</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-panel-bg border border-border-ocean text-[11px] font-mono">
                <span className={`w-2 h-2 rounded-full ${timeMode === "forecast" ? "bg-warning" : "bg-highlight"}`} aria-hidden="true" />
                <span className="text-text-primary tabular-nums">{expEnd} {utcTime} UTC</span>
              </div>
              <input
                type="date"
                min="2020-01-01"
                max="2024-12-31"
                value={expEnd}
                onChange={(e) => setExpEnd(e.target.value)}
                className="px-2.5 py-1 rounded-full bg-panel-bg text-text-primary border border-border-ocean font-mono text-[11px] focus:border-primary-accent focus:outline-none"
              />
              <select
                value={utcTime}
                onChange={(e) => setUtcTime(e.target.value)}
                className="pl-2.5 pr-6 py-1 rounded-full bg-panel-bg text-text-primary border border-border-ocean font-mono text-[11px] focus:border-primary-accent focus:outline-none cursor-pointer"
              >
                {["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"].map((t) => (
                  <option key={t} value={t}>{t} UTC</option>
                ))}
              </select>
            </div>
          </section>
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-primary-bg text-text-primary">
      <header className="h-14 shrink-0 bg-secondary-bg/95 backdrop-blur-md border-b border-border-ocean px-4 flex items-center justify-between gap-4 z-30">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setNav("explorer")}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary-accent text-on-primary-accent text-xs font-semibold hover:bg-highlight transition"
          >
            <span className="material-symbols-outlined text-[16px]">explore</span>
            Back to Explorer
          </button>
          <span className="font-bold text-base tracking-tight text-text-primary">OceanMind AI</span>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {NAV_ITEMS.filter((i) => i.id !== "explorer").map((item) => (
            <button
              key={item.id}
              onClick={() => setNav(item.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition ${
                nav === item.id ? "bg-primary/15 text-primary border border-primary/40" : "text-text-secondary hover:bg-panel-bg hover:text-text-primary"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        <main className="flex-1 p-5 overflow-y-auto ocean-scroll">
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

          {/* 7. OCEAN AI ASSISTANT */}
          {nav === "assistant" && (
            <div className="space-y-4">
              <h2 className="text-xl font-bold">Conversational Ocean AI Assistant (RAG + Tools)</h2>
              <div className="flex flex-wrap gap-2">
                {[
                  "What is the average sea surface temperature in the Arabian Sea in 2024?",
                  "Show the temperature variation in the Bay of Bengal in 2023",
                  "Are there unusual SST observations in the Arabian Sea in 2024?",
                  "What is the salinity distribution at 50m depth in the Arabian Sea?",
                  "What is the predicted temperature trend?",
                ].map((q) => (
                  <button key={q} onClick={() => handleSendChat(q)} className="text-xs px-3 py-1.5 rounded-full bg-panel-bg border border-border-ocean hover:border-primary text-text-secondary hover:text-primary">
                    {q}
                  </button>
                ))}
              </div>
              <div className="bg-panel-bg border border-border-ocean rounded-xl p-4 h-[400px] overflow-y-auto ocean-scroll space-y-3">
                {chatMessages.length === 0 && <p className="text-xs text-text-muted">Ask any scientific question about Indian Ocean SST, salinity, anomalies, or forecasts.</p>}
                {chatMessages.map((m, i) => (
                  <div key={i} className={`p-3 rounded-lg text-xs whitespace-pre-wrap ${m.role === "user" ? "bg-primary/15 border border-primary/30 ml-12" : "bg-secondary-bg border border-border-ocean mr-12"}`}>
                    <div className="text-[10px] text-text-muted mb-1 font-mono">{m.role === "user" ? "Researcher" : `OceanMind AI (${m.mode || "RAG"})`}</div>
                    {m.text}
                  </div>
                ))}
                {chatLoading && <div className="text-xs text-primary">Querying NetCDF datasets and analytical tools...</div>}
              </div>
              <div className="flex gap-2">
                <input
                  className="flex-1 bg-panel-bg border border-border-ocean rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-primary"
                  placeholder="Ask a scientific question about the Indian Ocean..."
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSendChat()}
                />
                <button onClick={() => handleSendChat()} className="px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs">Send</button>
              </div>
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

          {/* 9. SETTINGS */}
          {nav === "settings" && (
            <div className="space-y-4">
              <h2 className="text-xl font-bold">Platform Settings & Architecture</h2>
              <div className="bg-panel-bg border border-border-ocean rounded-xl p-5 space-y-2 text-xs text-text-secondary font-mono">
                <div>Study Domain: Indian Ocean (20°E–120°E, 60°S–30°N, 2020–2024)</div>
                <div>Raw Data Root: C:\projects\final yr project\datasets\raw\ (read-only)</div>
                <div>Processed Outputs: C:\projects\final yr project\datasets\processed\</div>
                <div>Model Artifacts: C:\projects\final yr project\backend\artifacts\</div>
                <div>Database: SQLAlchemy + Alembic (PostgreSQL / SQLite configurable via .env)</div>
                <div>Design System: Pulled from Stitch (OceanMind AI Intelligence Platform)</div>
              </div>
            </div>
          )}
        </main>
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
