import React, { useCallback, useEffect, useState } from "react";
import { api, BoundingBox, OceanDates, PointResult, RegionSummary } from "./api/client";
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
          if (timeMode === "latest" || !prev) return info.dates[info.dates.length - 1];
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
  }, [dataset, activeLayer, depthM, timeMode]);

  // 4. Load spatial map overlay for active dataset / layer / date
  useEffect(() => {
    const resolved = resolveLayer(activeLayer, dataset, depthM);
    if (!resolved || !currentDate) {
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

  // 5. Load real point measurements whenever point or date/dataset changes
  useEffect(() => {
    if (!point || !currentDate || inspectorTarget !== "point") return;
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
  }, [point, currentDate, dataset, activeLayer.isSubsurface, depthM, inspectorTarget, timeMode, datesInfo?.end]);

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
      if (mode === "latest" && datesInfo?.dates.length) {
        setCurrentDate(datesInfo.dates[datesInfo.dates.length - 1]);
      } else if (mode === "forecast" && forecastRun?.future_forecast?.length) {
        setCurrentDate(forecastRun.future_forecast[0].date);
      } else if (mode === "historical" && datesInfo?.dates.length) {
        const mid = Math.max(0, Math.floor(datesInfo.dates.length * 0.5));
        setCurrentDate(datesInfo.dates[mid]);
      }
    },
    [datesInfo, forecastRun]
  );

  const handleDateChange = useCallback((date: string, mode: TimeMode) => {
    setCurrentDate(date);
    setTimeMode(mode);
  }, []);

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
