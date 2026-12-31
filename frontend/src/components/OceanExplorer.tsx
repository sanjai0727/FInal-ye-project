import React, { useMemo, useState } from "react";
import type { BoundingBox, GlobalCurrentPoint, GlobalCurrentsGrid, GlobalCurrentsMeta, OceanDates, PointResult } from "../api/client";
import { LayerDef, LayerId, SourceId, sourceName, unavailableReason } from "../explorer/layers";
import { dataRange } from "../explorer/palettes";
import type { NamedRegion } from "../explorer/regions";
import { OceanMap, GridData, VectorPoint, ObsPoint, Tool, MapView } from "./OceanMap";
import { MapToolbar, TimeMode } from "./MapToolbar";
import { OceanLayerPanel } from "./OceanLayerPanel";
import { LocationInspector } from "./LocationInspector";
import { RegionInspector, RegionStats } from "./RegionInspector";
import { TimelineControl, ForecastPoint } from "./TimelineControl";

interface Props {
  dataset: SourceId;
  onDataset: (s: SourceId) => void;
  activeLayer: LayerDef;
  onSelectLayer: (id: LayerId) => void;
  depthM: number;
  onDepthM: (d: number) => void;
  tool: Tool;
  onTool: (t: Tool) => void;
  timeMode: TimeMode;
  onTimeMode: (m: TimeMode) => void;
  datesInfo: OceanDates | null;
  datesLoading: boolean;
  currentDate: string;
  onDateChange: (date: string, mode: TimeMode) => void;
  forecastRun: any | null;
  // Map data
  mapData: any | null;
  mapLoading: boolean;
  mapError: string | null;
  // Global surface currents (GLOBAL_ANALYSISFORECAST_PHY_001_024)
  currentsMeta: GlobalCurrentsMeta | null;
  currentsGrid: GlobalCurrentsGrid | null;
  currentsPoint: GlobalCurrentPoint | null;
  currentsLoading: boolean;
  currentsError: string | null;
  onRefreshCurrents: () => void;
  // Selection & Inspector
  point: { lat: number; lon: number } | null;
  pointData: PointResult | null;
  pointLoading: boolean;
  pointError: string | null;
  selection: BoundingBox | null;
  regionName: string | null;
  regionStats: RegionStats | null;
  regionUnits?: string;
  regionLoading: boolean;
  regionError: string | null;
  inspectorTarget: "point" | "region" | null;
  onSelectPoint: (lat: number, lon: number) => void;
  onSelectArea: (bbox: BoundingBox, name?: string | null) => void;
  onClearSelection: () => void;
  onCloseInspector: () => void;
  onAnalyzeRegion: () => void;
  onOpenAi: () => void;
  mapView: MapView | null;
  onSearchRegion: (r: NamedRegion) => void;
  onSearchPoint: (lat: number, lon: number) => void;
}

export const OceanExplorer: React.FC<Props> = ({
  dataset,
  onDataset,
  activeLayer,
  onSelectLayer,
  depthM,
  onDepthM,
  tool,
  onTool,
  timeMode,
  onTimeMode,
  datesInfo,
  datesLoading,
  currentDate,
  onDateChange,
  forecastRun,
  mapData,
  mapLoading,
  mapError,
  currentsMeta,
  currentsGrid,
  currentsPoint,
  currentsLoading,
  currentsError,
  onRefreshCurrents,
  point,
  pointData,
  pointLoading,
  pointError,
  selection,
  regionName,
  regionStats,
  regionUnits,
  regionLoading,
  regionError,
  inspectorTarget,
  onSelectPoint,
  onSelectArea,
  onClearSelection,
  onCloseInspector,
  onAnalyzeRegion,
  onOpenAi,
  mapView,
  onSearchRegion,
  onSearchPoint,
}) => {
  const [layersOpen, setLayersOpen] = useState(() => (typeof window !== "undefined" ? window.innerWidth >= 1024 : true));
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [animPlaying, setAnimPlaying] = useState(true);
  const [animSpeed, setAnimSpeed] = useState(1);

  const isCurrents = activeLayer.id === "currents";
  const layerUnavailable = isCurrents ? null : unavailableReason(activeLayer, dataset);

  const grid: GridData | null = useMemo(() => {
    if (isCurrents) return null; // keep Esri World Imagery visible beneath animated streamlines
    if (!mapData || (mapData.kind !== "grid" && mapData.kind !== "grid_vectors")) return null;
    return { lat: mapData.lat, lon: mapData.lon, z: mapData.z };
  }, [mapData, isCurrents]);

  const vectors: VectorPoint[] | null = useMemo(() => {
    if (isCurrents) return null;
    if (!mapData || mapData.kind !== "grid_vectors") return null;
    return mapData.vectors ?? null;
  }, [mapData, isCurrents]);

  const observations: ObsPoint[] | null = useMemo(() => {
    if (isCurrents) return null;
    if (!mapData || mapData.kind !== "points") return null;
    return mapData.points ?? null;
  }, [mapData, isCurrents]);

  const effectiveDatesInfo: OceanDates | null = useMemo(() => {
    if (!isCurrents || !currentsMeta) return datesInfo;
    const obsSteps = currentsMeta.timeline.filter((t) => t.data_type !== "forecast").map((t) => t.timestamp);
    return {
      source: "copernicus",
      parameter: "currents",
      resolution: "hourly (model analysis)",
      start: obsSteps[0] ?? currentsMeta.coverage_start,
      end: obsSteps[obsSteps.length - 1] ?? currentsMeta.latest_analysis_time,
      count: obsSteps.length,
      dates: obsSteps,
    };
  }, [isCurrents, currentsMeta, datesInfo]);

  const { range, rangeFromData } = useMemo(() => {
    if (activeLayer.range) return { range: activeLayer.range, rangeFromData: false };
    if (grid) {
      const r = dataRange(grid.z);
      if (r) return { range: r, rangeFromData: true };
    }
    return { range: [0, 30] as [number, number], rangeFromData: true };
  }, [activeLayer.range, grid]);

  const forecastPoints: ForecastPoint[] = useMemo(() => {
    if (isCurrents && currentsMeta) {
      return currentsMeta.timeline
        .filter((t) => t.data_type === "forecast")
        .map((t) => ({ date: t.timestamp, predicted: 0 }));
    }
    return (forecastRun?.future_forecast ?? []).map((f: any) => ({
      date: f.date,
      predicted: f.predicted,
    }));
  }, [isCurrents, currentsMeta, forecastRun]);

  const activeForecastPoint = useMemo(() => {
    if (timeMode !== "forecast") return null;
    return forecastPoints.find((f) => f.date === currentDate) ?? null;
  }, [timeMode, forecastPoints, currentDate]);

  const dataSourceLine =
    mapData && currentDate
      ? `${sourceName(dataset)} · ${currentDate}${mapData.depth_m !== undefined && mapData.depth_m !== null ? ` · ${Number(mapData.depth_m).toFixed(1)} m` : ""}`
      : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* B. Compact Map Toolbar */}
      <MapToolbar
        tool={tool}
        onTool={onTool}
        dataset={dataset}
        onDataset={onDataset}
        timeMode={timeMode}
        onTimeMode={onTimeMode}
        hasForecast={forecastPoints.length > 0}
        selection={selection}
        onClearSelection={onClearSelection}
        onAnalyzeRegion={onAnalyzeRegion}
        onSearchRegion={onSearchRegion}
        onSearchPoint={onSearchPoint}
        loading={isCurrents ? currentsLoading : mapLoading || datesLoading}
      />

      {/* Middle Workspace: Left Layers + Center Map (75–85%) + Contextual Right Inspector */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Left Panel: Ocean Layers */}
        <OceanLayerPanel
          open={layersOpen}
          onToggle={() => setLayersOpen((o) => !o)}
          activeLayer={activeLayer}
          dataset={dataset}
          onSelect={onSelectLayer}
          depthM={depthM}
          onDepth={onDepthM}
          range={range}
          rangeFromData={rangeFromData}
          dataSourceLine={dataSourceLine}
          currentsMeta={currentsMeta}
          currentsGrid={currentsGrid}
          animPlaying={animPlaying}
          onAnimPlaying={setAnimPlaying}
          animSpeed={animSpeed}
          onAnimSpeed={setAnimSpeed}
        />

        {/* Center: Main Interactive Global Ocean Map */}
        <div className="flex-1 relative min-w-0 bg-primary-bg">
          <OceanMap
            grid={layerUnavailable ? null : grid}
            vectors={layerUnavailable ? null : vectors}
            globalCurrents={isCurrents ? currentsGrid : null}
            animPlaying={animPlaying}
            animSpeed={animSpeed}
            observations={layerUnavailable ? null : observations}
            palette={activeLayer.palette}
            range={range}
            unit={activeLayer.unit}
            tool={tool}
            point={point}
            selection={selection}
            onPoint={onSelectPoint}
            onSelection={(b) => onSelectArea(b, null)}
            view={mapView}
          />

          {/* Subtle status banners only when needed (no fake data) */}
          {layerUnavailable && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-md px-4 py-2 rounded-lg bg-secondary-bg/95 border border-warning/60 text-xs text-text-primary shadow-lg flex items-center gap-2">
              <span className="material-symbols-outlined text-warning text-[18px]" aria-hidden="true">info</span>
              <span>{layerUnavailable}</span>
            </div>
          )}

          {!layerUnavailable && (isCurrents ? currentsError : mapError) && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-md px-4 py-2 rounded-lg bg-secondary-bg/95 border border-anomaly/60 text-xs text-anomaly shadow-lg">
              {isCurrents ? currentsError : mapError}
            </div>
          )}

          {isCurrents && currentsGrid && (
            <div className="absolute top-3 left-3 z-20 px-3 py-1.5 rounded-lg bg-secondary-bg/90 backdrop-blur border border-border-ocean text-[11px] shadow flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  currentsGrid.is_forecast ? "bg-warning" : "bg-highlight"
                }`}
                aria-hidden="true"
              />
              <span className="font-mono text-text-primary">{currentsGrid.timestamp}</span>
              <span className="text-text-muted">·</span>
              <span className={currentsGrid.is_forecast ? "text-warning font-medium" : "text-highlight font-medium"}>
                {currentsGrid.data_type === "forecast"
                  ? "Forecast"
                  : currentsGrid.data_type === "latest_analysis"
                  ? "Latest Analysis"
                  : "Historical Analysis"}
              </span>
              <button
                type="button"
                onClick={onRefreshCurrents}
                disabled={currentsLoading}
                title="Refresh ocean current data from Copernicus Marine"
                aria-label="Refresh ocean current data"
                className="ml-1 w-6 h-6 rounded-md bg-panel-bg border border-border-ocean hover:border-primary-accent text-text-secondary hover:text-primary-accent inline-flex items-center justify-center disabled:opacity-50 transition-colors"
              >
                <span
                  className={`material-symbols-outlined text-[15px] ${currentsLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                >
                  refresh
                </span>
              </button>
            </div>
          )}

          {!layerUnavailable && !mapLoading && !mapError && mapData?.stats?.count === 0 && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-md px-4 py-2 rounded-lg bg-secondary-bg/95 border border-border-ocean text-xs text-text-secondary shadow-lg">
              No valid observations for {activeLayer.short} on {currentDate}. Try another date or dataset.
            </div>
          )}

          {/* Forecast banner when viewing a model-predicted date */}
          {timeMode === "forecast" && activeForecastPoint && forecastRun && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-lg bg-secondary-bg/95 border border-warning/70 text-xs shadow-lg flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-warning shrink-0" aria-hidden="true" />
              <span className="text-text-primary">
                <strong className="text-warning">Model Forecast ({String(forecastRun.model_type).toUpperCase()})</strong> ·{" "}
                <span className="font-mono">{activeForecastPoint.date}</span>:{" "}
                <strong className="font-mono">{Number(activeForecastPoint.predicted).toFixed(2)} °C</strong>{" "}
                <span className="text-text-muted">(MAE {forecastRun.metrics?.mae}, RMSE {forecastRun.metrics?.rmse})</span>
              </span>
            </div>
          )}

          {/* Active tool hint when in Point or Select Area mode */}
          {tool !== "hand" && (
            <div className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-lg bg-secondary-bg/90 border border-primary-accent/50 text-[11px] text-text-secondary shadow">
              {tool === "point"
                ? "Click any ocean coordinate to inspect measurements"
                : "Click and drag on the map to draw a region"}
            </div>
          )}

          {/* Floating Ocean AI button near bottom-right of map */}
          <button
            type="button"
            onClick={onOpenAi}
            className="absolute bottom-4 right-4 z-20 h-10 px-4 rounded-full bg-secondary-bg/95 backdrop-blur border border-primary-accent text-primary-accent hover:bg-primary-accent hover:text-on-primary-accent text-xs font-semibold shadow-xl inline-flex items-center gap-2 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">auto_awesome</span>
            Ocean AI
          </button>
        </div>

        {/* Right Panel: Contextual Inspector (Hidden until user selects a point or region) */}
        {inspectorTarget === "point" && point && (
          <LocationInspector
            point={point}
            date={currentDate}
            dataset={dataset}
            activeLayer={activeLayer}
            depthM={depthM}
            pointData={pointData}
            currentPoint={currentsPoint}
            loading={isCurrents ? pointLoading : pointLoading}
            error={pointError}
            onClose={onCloseInspector}
            onExploreAnalysis={onAnalyzeRegion}
          />
        )}

        {inspectorTarget === "region" && selection && (
          <RegionInspector
            bbox={selection}
            regionName={regionName}
            date={currentDate}
            dataset={dataset}
            activeLayer={activeLayer}
            stats={regionStats}
            units={regionUnits}
            loading={regionLoading}
            error={regionError}
            onClose={onCloseInspector}
            onAnalyze={onAnalyzeRegion}
            onAskAi={onOpenAi}
          />
        )}
      </div>

      {/* Bottom Timeline */}
      <TimelineControl
        datesInfo={effectiveDatesInfo}
        forecastPoints={forecastPoints}
        timeMode={timeMode}
        currentDate={currentDate}
        onDateChange={onDateChange}
        playing={playing}
        onPlaying={setPlaying}
        speed={speed}
        onSpeed={setSpeed}
        loading={isCurrents ? currentsLoading : datesLoading}
      />
    </div>
  );
};
