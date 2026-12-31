import React, { useState, useRef, useEffect } from "react";
import type { BoundingBox } from "../api/client";
import type { SourceId } from "../explorer/layers";
import { parseSearch, searchRegions, NamedRegion } from "../explorer/regions";
import type { Tool } from "./OceanMap";
import { DatasetSelector } from "./DatasetSelector";

export type TimeMode = "historical" | "latest" | "forecast";

interface Props {
  tool: Tool;
  onTool: (t: Tool) => void;
  dataset: SourceId;
  onDataset: (s: SourceId) => void;
  timeMode: TimeMode;
  onTimeMode: (m: TimeMode) => void;
  hasForecast: boolean;
  selection: BoundingBox | null;
  onClearSelection: () => void;
  onAnalyzeRegion: () => void;
  onSearchRegion: (r: NamedRegion) => void;
  onSearchPoint: (lat: number, lon: number) => void;
  loading?: boolean;
}

export const MapToolbar: React.FC<Props> = ({
  tool,
  onTool,
  dataset,
  onDataset,
  timeMode,
  onTimeMode,
  hasForecast,
  selection,
  onClearSelection,
  onAnalyzeRegion,
  onSearchRegion,
  onSearchPoint,
  loading,
}) => {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const suggestions = query.trim() ? searchRegions(query) : [];

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setSearchOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchError(null);
    const parsed = parseSearch(query);
    if (parsed.kind === "coords") {
      onSearchPoint(parsed.lat, parsed.lon);
      setSearchOpen(false);
    } else if (parsed.kind === "region") {
      onSearchRegion(parsed.region);
      setQuery(parsed.region.label);
      setSearchOpen(false);
    } else if (parsed.kind === "outside") {
      setSearchError("Outside Indian Ocean study domain (60°S–30°N, 20°E–120°E).");
    } else if (query.trim()) {
      setSearchError("Try 'Arabian Sea', 'Bay of Bengal', or '14.5, 66.8'.");
    }
  };

  return (
    <div className="shrink-0 bg-primary-bg border-b border-border-ocean px-3 py-2 flex flex-wrap items-center gap-2 z-30">
      {/* 1. Search Location */}
      <div ref={wrapRef} className="relative w-56 sm:w-64">
        <form onSubmit={submitSearch} className="relative flex items-center">
          <span className="material-symbols-outlined text-[17px] text-text-muted absolute left-2.5 pointer-events-none" aria-hidden="true">
            search
          </span>
          <input
            type="search"
            value={query}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchError(null);
              setSearchOpen(true);
            }}
            placeholder="Search region or lat, lon..."
            aria-label="Search ocean location or coordinates"
            className="w-full h-9 pl-8 pr-3 rounded-lg bg-secondary-bg border border-border-ocean text-xs text-text-primary placeholder:text-text-muted focus:border-primary-accent focus:outline-none"
          />
        </form>
        {searchOpen && (suggestions.length > 0 || searchError) && (
          <div className="absolute left-0 right-0 mt-1 rounded-lg bg-secondary-bg border border-border-ocean shadow-xl z-50 overflow-hidden">
            {searchError && <div className="px-3 py-2 text-[11px] text-warning">{searchError}</div>}
            {suggestions.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  onSearchRegion(r);
                  setQuery(r.label);
                  setSearchOpen(false);
                }}
                className="w-full px-3 py-2 text-left text-xs text-text-primary hover:bg-panel-bg flex items-center justify-between"
              >
                <span>{r.label}</span>
                <span className="font-mono text-[10px] text-text-muted">
                  {r.bbox.lat_min}°..{r.bbox.lat_max}°
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 2, 3, 4. Hand / Point / Select Area */}
      <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary-bg border border-border-ocean" role="group" aria-label="Map interaction mode">
        {(
          [
            { id: "hand", label: "Hand", icon: "pan_tool", title: "Pan and zoom the map" },
            { id: "point", label: "Point", icon: "ads_click", title: "Click any ocean point to inspect measurements" },
            { id: "area", label: "Select Area", icon: "crop_free", title: "Click and drag to draw a rectangular region" },
          ] as { id: Tool; label: string; icon: string; title: string }[]
        ).map((t) => {
          const active = tool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              title={t.title}
              aria-pressed={active}
              onClick={() => onTool(t.id)}
              className={`h-8 px-2.5 inline-flex items-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                active ? "bg-primary-accent text-on-primary-accent font-semibold" : "text-text-secondary hover:text-text-primary"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{t.icon}</span>
              <span className="hidden sm:inline">{t.label}</span>
            </button>
          );
        })}
      </div>

      {selection && (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAnalyzeRegion}
            className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-primary-accent/15 border border-primary-accent/60 text-primary-accent text-xs font-semibold hover:bg-primary-accent hover:text-on-primary-accent transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">analytics</span>
            <span>Analyze Region</span>
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            title="Clear selected area"
            className="h-9 px-2.5 inline-flex items-center gap-1 rounded-lg bg-secondary-bg border border-border-ocean text-text-secondary text-xs hover:text-text-primary hover:border-primary-accent"
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
            <span className="hidden md:inline">Clear</span>
          </button>
        </div>
      )}

      {/* 5. Dataset Selector */}
      <DatasetSelector value={dataset} onChange={onDataset} />

      {/* 6. Historical / Latest / Forecast */}
      <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary-bg border border-border-ocean ml-auto" role="group" aria-label="Temporal mode">
        {(["historical", "latest", "forecast"] as TimeMode[]).map((m) => {
          const active = timeMode === m;
          const disabled = m === "forecast" && !hasForecast;
          return (
            <button
              key={m}
              type="button"
              disabled={disabled}
              title={
                disabled
                  ? "No trained forecast model available yet. Train one in the Forecast tab."
                  : m === "historical"
                  ? "Explore archived observations"
                  : m === "latest"
                  ? "Jump to the latest available observation in this dataset"
                  : "View validated model predictions"
              }
              onClick={() => onTimeMode(m)}
              className={`h-8 px-2.5 rounded-md text-xs font-medium capitalize transition-colors ${
                active
                  ? m === "forecast"
                    ? "bg-warning text-on-warning font-semibold"
                    : "bg-primary-accent text-on-primary-accent font-semibold"
                  : disabled
                  ? "text-text-muted opacity-50 cursor-not-allowed"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {m}
            </button>
          );
        })}
      </div>

      {loading && (
        <span className="inline-flex items-center gap-1.5 text-[11px] text-primary-accent font-medium" role="status">
          <span className="w-2 h-2 rounded-full bg-primary-accent animate-pulse" />
          Loading
        </span>
      )}
    </div>
  );
};
