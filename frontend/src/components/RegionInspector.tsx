import React from "react";
import type { BoundingBox } from "../api/client";
import { LayerDef, SourceId, sourceName } from "../explorer/layers";
import { bboxAreaKm2, fmtLat, fmtLon } from "../explorer/regions";

export interface RegionStats {
  count: number;
  mean: number | null;
  min: number | null;
  max: number | null;
  std?: number | null;
}

interface Props {
  bbox: BoundingBox;
  regionName: string | null;
  date: string;
  dateRangeLabel?: string;
  dataset: SourceId;
  activeLayer: LayerDef;
  stats: RegionStats | null;
  units?: string;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onAnalyze: () => void;
  onAskAi: () => void;
}

export const RegionInspector: React.FC<Props> = ({
  bbox,
  regionName,
  date,
  dateRangeLabel,
  dataset,
  activeLayer,
  stats,
  units,
  loading,
  error,
  onClose,
  onAnalyze,
  onAskAi,
}) => {
  const area = bboxAreaKm2(bbox);
  const areaStr = area >= 1e6 ? `${(area / 1e6).toFixed(2)}M km²` : `${Math.round(area).toLocaleString()} km²`;
  const u = units || activeLayer.unit;

  return (
    <aside
      aria-label="Selected Ocean Region"
      className="absolute z-30 right-0 inset-y-0 w-[340px] max-w-[92vw] lg:static lg:z-auto shrink-0 bg-secondary-bg border-l border-border-ocean flex flex-col shadow-2xl lg:shadow-none"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-border-ocean flex items-start justify-between gap-2 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[19px] text-primary-accent" aria-hidden="true">crop_free</span>
            <h2 className="text-sm font-semibold text-text-primary">Selected Ocean Region</h2>
          </div>
          <p className="text-xs text-text-secondary mt-0.5">
            {regionName || "Custom Bounding Box"} · <span className="font-mono text-primary-accent">{areaStr}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close region inspector"
          className="w-8 h-8 rounded-md text-text-secondary hover:text-text-primary hover:bg-panel-bg flex items-center justify-center"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
        </button>
      </div>

      {/* Body */}
      <div className="p-4 flex-1 overflow-y-auto ocean-scroll space-y-3.5">
        {/* Geographic Bounds */}
        <div className="p-3 rounded-lg bg-primary-bg/60 border border-border-ocean grid grid-cols-2 gap-2 text-xs">
          <div>
            <span className="text-[11px] text-text-muted block">North</span>
            <span className="font-mono text-text-primary tabular-nums">{fmtLat(bbox.lat_max)}</span>
          </div>
          <div>
            <span className="text-[11px] text-text-muted block">South</span>
            <span className="font-mono text-text-primary tabular-nums">{fmtLat(bbox.lat_min)}</span>
          </div>
          <div>
            <span className="text-[11px] text-text-muted block">West</span>
            <span className="font-mono text-text-primary tabular-nums">{fmtLon(bbox.lon_min)}</span>
          </div>
          <div>
            <span className="text-[11px] text-text-muted block">East</span>
            <span className="font-mono text-text-primary tabular-nums">{fmtLon(bbox.lon_max)}</span>
          </div>
        </div>

        {/* Parameter / Date / Source */}
        <div className="p-3 rounded-lg bg-primary-bg/60 border border-border-ocean space-y-1.5 text-xs">
          <div className="flex justify-between">
            <span className="text-text-muted">Parameter</span>
            <span className="text-text-primary font-medium">{activeLayer.label}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">Date</span>
            <span className="font-mono text-text-primary tabular-nums">{dateRangeLabel || date || "—"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">Data Source</span>
            <span className="text-primary-accent font-medium">{sourceName(dataset)}</span>
          </div>
        </div>

        {/* Calculated Regional Statistics */}
        <div>
          <div className="text-xs font-semibold text-text-secondary mb-2">Regional Statistics</div>
          {error ? (
            <div className="p-3 rounded-lg bg-anomaly/15 border border-anomaly/40 text-anomaly text-xs">{error}</div>
          ) : loading ? (
            <div className="grid grid-cols-2 gap-2.5">
              {["Mean", "Minimum", "Maximum", "Valid Samples"].map((label) => (
                <div key={label} className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                  <div className="text-[11px] text-text-secondary">{label}</div>
                  <div className="h-6 w-20 mt-1.5 rounded bg-panel-elevated animate-pulse" />
                </div>
              ))}
            </div>
          ) : stats && stats.count > 0 && stats.mean !== null ? (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                <div className="text-[11px] text-text-secondary">Mean</div>
                <div className="font-mono text-base font-semibold text-text-primary mt-1 tabular-nums">
                  {stats.mean.toFixed(2)} <span className="text-xs font-normal text-text-secondary">{u}</span>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                <div className="text-[11px] text-text-secondary">Valid Samples</div>
                <div className="font-mono text-base font-semibold text-highlight mt-1 tabular-nums">
                  {stats.count.toLocaleString()}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                <div className="text-[11px] text-text-secondary">Minimum</div>
                <div className="font-mono text-base font-semibold text-text-primary mt-1 tabular-nums">
                  {stats.min !== null ? stats.min.toFixed(2) : "—"} <span className="text-xs font-normal text-text-secondary">{u}</span>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean">
                <div className="text-[11px] text-text-secondary">Maximum</div>
                <div className="font-mono text-base font-semibold text-text-primary mt-1 tabular-nums">
                  {stats.max !== null ? stats.max.toFixed(2) : "—"} <span className="text-xs font-normal text-text-secondary">{u}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-xs text-text-secondary">
              No valid ocean observations found inside this bounding box for the selected dataset and date.
            </div>
          )}
        </div>
      </div>

      {/* Footer Actions */}
      <div className="p-3.5 border-t border-border-ocean space-y-2 shrink-0">
        <button
          type="button"
          onClick={onAnalyze}
          className="w-full h-10 rounded-lg bg-primary-accent text-on-primary-accent text-xs font-semibold hover:bg-highlight transition-colors inline-flex items-center justify-center gap-2"
        >
          <span className="material-symbols-outlined text-[17px]" aria-hidden="true">analytics</span>
          Analyze Selected Region
        </button>
        <button
          type="button"
          onClick={onAskAi}
          className="w-full h-9 rounded-lg bg-panel-bg border border-primary-accent/60 text-primary-accent text-xs font-semibold hover:bg-primary-accent/10 transition-colors inline-flex items-center justify-center gap-2"
        >
          <span className="material-symbols-outlined text-[17px]" aria-hidden="true">auto_awesome</span>
          Ask Ocean AI About This Region
        </button>
      </div>
    </aside>
  );
};
