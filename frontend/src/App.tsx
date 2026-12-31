import React, { useCallback, useEffect, useState } from "react";
import { api, BoundingBox, GlobalCurrentPoint, GlobalCurrentsGrid, GlobalCurrentsMeta, OceanDates, PointResult, RegionSummary } from "./api/client";
import {
  DEFAULT_SUBSURFACE_DEPTH,
  LAYERS,
  LayerId,
  STUDY_DOMAIN,
  SourceId,
  getLayer,
  resolveLayer,
  unavailableReason,
} from "./explorer/layers";
import { NAMED_REGIONS, NamedRegion, bboxAround } from "./explorer/regions";
import { TopNavigation, AppView } from "./components/TopNavigation";
import { OceanExplorer } from "./components/OceanExplorer";
import { RegionAnalysis } from "./components/RegionAnalysis";
import { OceanAIAssistant } from "./components/OceanAIAssistant";
import type { Tool, MapView } from "./components/OceanMap";
import type { TimeMode } from "./components/MapToolbar";
import type { RegionStats } from "./components/RegionInspector";
import LegacyModules from "./pages/LegacyModules";

export default function App() {
  const [view, setView] = useState<AppView>("explorer");
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  // Shared Explorer state
  const [dataset, setDataset] = useState<SourceId>("noaa");
  const [layerId, setLayerId] = useState<LayerId>("sst");
  const [depthM, setDepthM] = useState<number>(DEFAULT_SUBSURFACE_DEPTH);
  const [tool, setTool] = useState<Tool>("hand");
  const [timeMode, setTimeMode] = useState<TimeMode>("latest");

  // Dates & Forecast
  const [datesInfo, setDatesInfo] = useState<OceanDates | null>(null);
  const [datesLoading, setDatesLoading] = useState(false);
  const [currentDate, setCurrentDate] = useState<string>("");
  const [forecastRun, setForecastRun] = useState<any | null>(null);

  // Map overlay data
  const [mapData, setMapData] = useState<any | null>(null);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  // Global surface currents (GLOBAL_ANALYSISFORECAST_PHY_001_024)
  const [currentsMeta, setCurrentsMeta] = useState<GlobalCurrentsMeta | null>(null);
  const [currentsGrid, setCurrentsGrid] = useState<GlobalCurrentsGrid | null>(null);
  const [currentsPoint, setCurrentsPoint] = useState<GlobalCurrentPoint | null>(null);
  const [currentsLoading, setCurrentsLoading] = useState(false);
  const [currentsError, setCurrentsError] = useState<string | null>(null);
  const [currentTimeIso, setCurrentTimeIso] = useState<string>("");

  // Contextual selection (hidden until user clicks a point or draws a region)
  const [point, setPoint] = useState<{ lat: number; lon: number } | null>(null);
  const [pointData, setPointData] = useState<PointResult | null>(null);
  const [pointLoading, setPointLoading] = useState(false);
  const [pointError, setPointError] = useState<string | null>(null);

  const [selection, setSelection] = useState<BoundingBox | null>(null);
  const [regionName, setRegionName] = useState<string | null>(null);
  const [regionStats, setRegionStats] = useState<RegionStats | null>(null);
  const [regionUnits, setRegionUnits] = useState<string | undefined>(undefined);
  const [regionLoading, setRegionLoading] = useState(false);
  const [regionError, setRegionError] = useState<string | null>(null);

  const [inspectorTarget, setInspectorTarget] = useState<"point" | "region" | null>(null);
  const [mapView, setMapView] = useState<MapView | null>(null);

  // AI Assistant slide-in panel
  const [aiOpen, setAiOpen] = useState(false);
  const [aiSummary, setAiSummary] = useState<RegionSummary | null>(null);

  const activeLayer = getLayer(layerId);

  // 1. Check backend health & load latest trained forecast run
  useEffect(() => {
    api
      .health()
      .then(() => setApiOnline(true))
      .catch(() => setApiOnline(false));
    api
      .forecastResults()
      .then((runs) => {
        if (runs?.length) setForecastRun(runs[0]);
      })
      .catch(() => {});
  }, []);

  // 2. When switching dataset, ensure an available layer is active
  const handleDatasetChange = useCallback(
    (nextSource: SourceId) => {
      setDataset(nextSource);
      const current = getLayer(layerId);
      if (unavailableReason(current, nextSource) !== null) {
        const fallback = LAYERS.find((l) => unavailableReason(l, nextSource) === null);
        if (fallback) setLayerId(fallback.id);
      }
    },
    [layerId]
  );

  // 3. Load real available dates whenever dataset or parameter changes
  useEffect(() => {
    if (activeLayer.id === "currents") {
      let cancelled = false;
      setDatesLoading(true);
      api
        .currentsMetadata()
        .then((meta) => {
          if (cancelled) return;
          setCurrentsMeta(meta);
          setCurrentTimeIso((prev) => prev || meta.default_timestamp);
          setCurrentDate((prev) => (prev && prev.includes("T") ? prev : meta.default_timestamp));
        })
        .catch((e) => {
          if (!cancelled) setCurrentsError(e.message || "Failed to load global currents metadata.");
        })
        .finally(() => {
          if (!cancelled) setDatesLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    const resolved = resolveLayer(activeLayer, dataset, depthM);
    if (!resolved) {
      setDatesInfo(null);
      return;
    }
    let cancelled = false;
    setDatesLoading(true);
    api
      .oceanDates(dataset, resolved.parameter)
      .then((info) => {
        if (cancelled) return;
        setDatesInfo(info);
        setCurrentDate((prev) => {
          if (!info.dates.length) return "";
          if (timeMode === "latest" || !prev || prev.includes("T")) return info.dates[info.dates.length - 1];
          if (info.dates.includes(prev)) return prev;
          const target = new Date(prev).getTime();
          let best = info.dates[info.dates.length - 1];
          let bestDiff = Infinity;
          for (const d of info.dates) {
            const diff = Math.abs(new Date(d).getTime() - target);
            if (diff < bestDiff) {
              bestDiff = diff;
              best = d;
            }
          }
          return best;
        });
      })
      .catch(() => {
        if (!cancelled) setDatesInfo(null);
      })
      .finally(() => {
        if (!cancelled) setDatesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataset, activeLayer, depthM]);

  // 4a. Load global hourly ocean currents grid ONLY when Ocean Currents is active and timestamp changes
  useEffect(() => {
    if (activeLayer.id !== "currents") return;
    const reqTime = currentTimeIso || currentsMeta?.default_timestamp;
    if (!reqTime) return;
    let cancelled = false;
    setCurrentsLoading(true);
    setCurrentsError(null);
    api
      .currentsGrid(reqTime, 6)
      .then((res) => {
        if (cancelled) return;
        setCurrentsGrid(res);
        setCurrentDate(res.timestamp);
        setTimeMode(res.data_type === "forecast" ? "forecast" : res.data_type === "latest_analysis" ? "latest" : "historical");
      })
      .catch((e) => {
        if (!cancelled) {
          setCurrentsGrid(null);
          setCurrentsError(e.message || "Could not load global ocean currents.");
        }
      })
      .finally(() => {
        if (!cancelled) setCurrentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLayer.id, currentTimeIso, currentsMeta?.default_timestamp]);

  // 4b. Load spatial map overlay for non-current layers
  useEffect(() => {
    if (activeLayer.id === "currents") return;
    const resolved = resolveLayer(activeLayer, dataset, depthM);
    if (!resolved || !currentDate || currentDate.includes("T")) {
      setMapData(null);
      return;
    }
    const queryDate =
      timeMode === "forecast" && datesInfo?.end && currentDate > datesInfo.end ? datesInfo.end : currentDate;

    let cancelled = false;
    setMapLoading(true);
    setMapError(null);
    api
      .oceanMap({
        source: dataset,
        parameter: resolved.parameter,
        start_date: queryDate,
        end_date: queryDate,
        lon_min: STUDY_DOMAIN.lon_min,
        lon_max: STUDY_DOMAIN.lon_max,
        lat_min: STUDY_DOMAIN.lat_min,
        lat_max: STUDY_DOMAIN.lat_max,
        depth_m: resolved.depth_m,
      })
      .then((res) => {
        if (!cancelled) setMapData(res);
      })
      .catch((e) => {
        if (!cancelled) {
          setMapData(null);
          setMapError(e.message || "Could not load ocean layer.");
        }
      })
      .finally(() => {
        if (!cancelled) setMapLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataset, activeLayer, depthM, currentDate, timeMode, datesInfo?.end]);

  // 5. Load real point measurements (global currents OR Indian Ocean multi-source point)
  useEffect(() => {
    if (!point || inspectorTarget !== "point") return;
    if (activeLayer.id === "currents") {
      const reqTime = currentTimeIso || currentsGrid?.timestamp || currentsMeta?.default_timestamp;
      if (!reqTime) return;
      let cancelled = false;
      setPointLoading(true);
      setPointError(null);
      api
        .currentsPoint(point.lat, point.lon, reqTime, 6)
        .then((res) => {
          if (!cancelled) setCurrentsPoint(res);
        })
        .catch((e) => {
          if (!cancelled) {
            setCurrentsPoint(null);
            setPointError(e.message || "Failed to load surface current values.");
          }
        })
        .finally(() => {
          if (!cancelled) setPointLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (!currentDate || currentDate.includes("T")) return;
    const queryDate =
      timeMode === "forecast" && datesInfo?.end && currentDate > datesInfo.end ? datesInfo.end : currentDate;
    let cancelled = false;
    setPointLoading(true);
    setPointError(null);
    api
      .oceanPoint({
        lat: point.lat,
        lon: point.lon,
        date: queryDate,
        source: dataset,
        depth_m: activeLayer.isSubsurface ? depthM : 0.5,
      })
      .then((res) => {
        if (!cancelled) setPointData(res);
      })
      .catch((e) => {
        if (!cancelled) setPointError(e.message || "Failed to load point measurements.");
      })
      .finally(() => {
        if (!cancelled) setPointLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [point, currentDate, currentTimeIso, currentsGrid?.timestamp, currentsMeta?.default_timestamp, dataset, activeLayer.id, activeLayer.isSubsurface, depthM, inspectorTarget, timeMode, datesInfo?.end]);

  // 6. Load real regional stats whenever selection or active layer/date changes
  useEffect(() => {
    if (!selection || !currentDate || inspectorTarget !== "region") return;
    const resolved = resolveLayer(activeLayer, dataset, depthM);
    if (!resolved) {
      setRegionStats(null);
      setRegionError(unavailableReason(activeLayer, dataset));
      return;
    }
    const queryDate =
      timeMode === "forecast" && datesInfo?.end && currentDate > datesInfo.end ? datesInfo.end : currentDate;
    let cancelled = false;
    setRegionLoading(true);
    setRegionError(null);
    api
      .oceanMap({
        source: dataset,
        parameter: resolved.parameter,
        start_date: queryDate,
        end_date: queryDate,
        lon_min: selection.lon_min,
        lon_max: selection.lon_max,
        lat_min: selection.lat_min,
        lat_max: selection.lat_max,
        depth_m: resolved.depth_m,
      })
      .then((res) => {
        if (cancelled) return;
        setRegionStats(res.stats ?? null);
        setRegionUnits(res.units || activeLayer.unit);
      })
      .catch((e) => {
        if (!cancelled) {
          setRegionStats(null);
          setRegionError(e.message || "Failed to compute regional statistics.");
        }
      })
      .finally(() => {
        if (!cancelled) setRegionLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selection, currentDate, dataset, activeLayer, depthM, inspectorTarget, timeMode, datesInfo?.end]);

  // Handlers
  const handleSelectPoint = useCallback((lat: number, lon: number) => {
    setPoint({ lat, lon });
    setInspectorTarget("point");
  }, []);

  const handleSelectArea = useCallback((bbox: BoundingBox, name?: string | null) => {
    setSelection(bbox);
    setRegionName(name ?? null);
    setInspectorTarget("region");
  }, []);

  const handleSearchRegion = useCallback((r: NamedRegion) => {
    setSelection(r.bbox);
    setRegionName(r.label);
    setInspectorTarget("region");
    setMapView({ nonce: Date.now(), kind: "bounds", bbox: r.bbox });
  }, []);

  const handleSearchPoint = useCallback((lat: number, lon: number) => {
    setPoint({ lat, lon });
    setInspectorTarget("point");
    setMapView({ nonce: Date.now(), kind: "point", lat, lon, zoom: 6 });
  }, []);

  const handleTimeMode = useCallback(
    (mode: TimeMode) => {
      setTimeMode(mode);
      if (activeLayer.id === "currents" && currentsMeta) {
        if (mode === "latest") {
          setCurrentTimeIso(currentsMeta.latest_analysis_time);
          setCurrentDate(currentsMeta.latest_analysis_time);
        } else if (mode === "forecast") {
          const firstFc = currentsMeta.timeline.find((t) => t.data_type === "forecast");
          if (firstFc) {
            setCurrentTimeIso(firstFc.timestamp);
            setCurrentDate(firstFc.timestamp);
          }
        } else {
          const firstHist = currentsMeta.cached_timestamps[0] || currentsMeta.timeline[0]?.timestamp;
          if (firstHist) {
            setCurrentTimeIso(firstHist);
            setCurrentDate(firstHist);
          }
        }
        return;
      }
      if (mode === "latest" && datesInfo?.dates.length) {
        setCurrentDate(datesInfo.dates[datesInfo.dates.length - 1]);
      } else if (mode === "forecast" && forecastRun?.future_forecast?.length) {
        setCurrentDate(forecastRun.future_forecast[0].date);
      } else if (mode === "historical" && datesInfo?.dates.length) {
        const mid = Math.max(0, Math.floor(datesInfo.dates.length * 0.5));
        setCurrentDate(datesInfo.dates[mid]);
      }
    },
    [activeLayer.id, currentsMeta, datesInfo, forecastRun]
  );

  const handleDateChange = useCallback(
    (date: string, mode: TimeMode) => {
      setCurrentDate(date);
      if (activeLayer.id === "currents") setCurrentTimeIso(date);
      setTimeMode(mode);
    },
    [activeLayer.id]
  );

  const handleRefreshCurrents = useCallback(() => {
    const reqTime = currentTimeIso || currentsGrid?.timestamp || currentsMeta?.default_timestamp;
    if (!reqTime) return;
    setCurrentsLoading(true);
    setCurrentsError(null);
    api
      .currentsGrid(reqTime, 6, true)
      .then((res) => {
        setCurrentsGrid(res);
        setCurrentDate(res.timestamp);
        setTimeMode(res.data_type === "forecast" ? "forecast" : res.data_type === "latest_analysis" ? "latest" : "historical");
      })
      .catch((e) => {
        setCurrentsError(e.message || "Could not refresh global ocean currents.");
      })
      .finally(() => {
        setCurrentsLoading(false);
      });
  }, [currentTimeIso, currentsGrid?.timestamp, currentsMeta?.default_timestamp]);

  const analysisBbox: BoundingBox =
    selection ?? (point ? bboxAround(point.lat, point.lon, 5) : NAMED_REGIONS[1].bbox);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-primary-bg text-text-primary">
      <TopNavigation
        view={view}
        onView={setView}
        aiOpen={aiOpen}
        onToggleAi={() => setAiOpen((o) => !o)}
        apiOnline={apiOnline}
      />

      <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {view === "explorer" && (
          <OceanExplorer
            dataset={dataset}
            onDataset={handleDatasetChange}
            activeLayer={activeLayer}
            onSelectLayer={setLayerId}
            depthM={depthM}
            onDepthM={setDepthM}
            tool={tool}
            onTool={setTool}
            timeMode={timeMode}
            onTimeMode={handleTimeMode}
            datesInfo={datesInfo}
            datesLoading={datesLoading}
            currentDate={currentDate}
            onDateChange={handleDateChange}
            forecastRun={forecastRun}
            mapData={mapData}
            mapLoading={mapLoading}
            mapError={mapError}
            currentsMeta={currentsMeta}
            currentsGrid={currentsGrid}
            currentsPoint={currentsPoint}
            currentsLoading={currentsLoading}
            currentsError={currentsError}
            onRefreshCurrents={handleRefreshCurrents}
            point={point}
            pointData={pointData}
            pointLoading={pointLoading}
            pointError={pointError}
            selection={selection}
            regionName={regionName}
            regionStats={regionStats}
            regionUnits={regionUnits}
            regionLoading={regionLoading}
            regionError={regionError}
            inspectorTarget={inspectorTarget}
            onSelectPoint={handleSelectPoint}
            onSelectArea={handleSelectArea}
            onClearSelection={() => {
              setSelection(null);
              setRegionName(null);
              if (inspectorTarget === "region") setInspectorTarget(null);
            }}
            onCloseInspector={() => setInspectorTarget(null)}
            onAnalyzeRegion={() => setView("analysis")}
            onOpenAi={() => setAiOpen(true)}
            mapView={mapView}
            onSearchRegion={handleSearchRegion}
            onSearchPoint={handleSearchPoint}
          />
        )}

        {view === "analysis" && (
          <RegionAnalysis
            bbox={analysisBbox}
            regionName={regionName || (point ? "Selected Location Area" : "Arabian Sea")}
            date={currentDate}
            dataset={dataset}
            activeLayer={activeLayer}
            depthM={depthM}
            forecastRun={forecastRun}
            onReturnToExplorer={() => setView("explorer")}
            onAskAi={(sum) => {
              setAiSummary(sum);
              setAiOpen(true);
            }}
          />
        )}

        {(view === "anomaly" || view === "forecast" || view === "sources") && (
          <LegacyModules nav={view} bbox={analysisBbox} />
        )}
      </main>

      <OceanAIAssistant
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        context={{
          point,
          selection,
          regionName,
          layer: activeLayer,
          date: currentDate,
          dataset,
          depthM,
          pointData,
          regionSummary: aiSummary,
        }}
      />
    </div>
  );
}
