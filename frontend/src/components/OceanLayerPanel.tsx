import React from "react";
import {
  LAYERS,
  LayerDef,
  LayerId,
  SourceId,
  SUBSURFACE_DEPTHS,
  sourceName,
  unavailableReason,
} from "../explorer/layers";
import { ParameterLegend } from "./ParameterLegend";

interface Props {
  open: boolean;
  onToggle: () => void;
  activeLayer: LayerDef;
  dataset: SourceId;
  onSelect: (id: LayerId) => void;
  depthM: number;
  onDepth: (d: number) => void;
  range: [number, number];
  rangeFromData: boolean;
  dataSourceLine: string | null;
}

export const OceanLayerPanel: React.FC<Props> = ({
  open,
  onToggle,
  activeLayer,
  dataset,
  onSelect,
  depthM,
  onDepth,
  range,
  rangeFromData,
  dataSourceLine,
}) => {
  if (!open) {
    return (
      <button
        type="button"
        onClick={onToggle}
        aria-label="Open Ocean Layers"
        title="Ocean Layers"
        className="absolute z-30 left-3 top-3 h-10 px-3 inline-flex items-center gap-2 rounded-lg bg-secondary-bg/95 backdrop-blur border border-border-ocean text-sm font-medium hover:border-primary-accent"
      >
        <span className="material-symbols-outlined text-[19px] text-primary-accent" aria-hidden="true">layers</span>
        Layers
      </button>
    );
  }

  return (
    <aside
      aria-label="Ocean Layers"
      className="absolute z-30 inset-y-0 left-0 w-[260px] max-w-[85vw] lg:static lg:z-auto shrink-0 bg-secondary-bg border-r border-border-ocean flex flex-col shadow-2xl lg:shadow-none"
    >
      <div className="h-12 px-3 flex items-center justify-between border-b border-border-ocean shrink-0">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <span className="material-symbols-outlined text-primary-accent text-[19px]" aria-hidden="true">layers</span>
          Ocean Layers
        </h2>
        <button type="button" onClick={onToggle} aria-label="Collapse Ocean Layers" className="w-8 h-8 rounded-md text-text-secondary hover:text-text-primary hover:bg-panel-bg flex items-center justify-center">
          <span className="material-symbols-outlined text-[19px]" aria-hidden="true">chevron_left</span>
        </button>
      </div>

      <ul className="p-2 flex flex-col gap-0.5 overflow-y-auto ocean-scroll flex-1" role="radiogroup" aria-label="Parameter layer">
        {LAYERS.map((l) => {
          const reason = unavailableReason(l, dataset);
          const active = l.id === activeLayer.id;
          const disabled = reason !== null;
          return (
            <li key={l.id}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                title={disabled ? reason ?? undefined : l.tooltip}
                onClick={() => onSelect(l.id)}
                className={`w-full h-10 px-2.5 flex items-center gap-2.5 rounded-lg text-left text-[13px] border transition-colors ${
                  active
                    ? "bg-primary-accent/15 border-primary-accent text-text-primary font-semibold"
                    : disabled
                    ? "border-transparent text-text-muted cursor-not-allowed opacity-60"
                    : "border-transparent text-text-secondary hover:bg-panel-bg hover:text-text-primary"
                }`}
              >
                <span className={`material-symbols-outlined text-[19px] ${active ? "text-primary-accent" : ""}`} aria-hidden="true">{l.icon}</span>
                <span className="flex-1 truncate">{l.short}</span>
                {active && <span className="material-symbols-outlined text-[18px] text-primary-accent" aria-hidden="true">check_circle</span>}
                {disabled && <span className="material-symbols-outlined text-[16px]" aria-hidden="true">block</span>}
              </button>
              {active && l.isSubsurface && (
                <label className="ml-9 mr-1 mt-1 mb-1 flex items-center gap-2 text-xs text-text-secondary">
                  Depth
                  <select
                    value={depthM}
                    onChange={(e) => onDepth(Number(e.target.value))}
                    className="flex-1 h-7 rounded-md bg-panel-bg border border-border-ocean px-1.5 text-text-primary"
                  >
                    {SUBSURFACE_DEPTHS.map((d) => (
                      <option key={d} value={d}>{d} m</option>
                    ))}
                  </select>
                </label>
              )}
            </li>
          );
        })}
      </ul>

      {unavailableReason(activeLayer, dataset) === null && (
        <div className="p-3 border-t border-border-ocean shrink-0 space-y-2">
          <ParameterLegend layer={activeLayer} range={range} rangeFromData={rangeFromData} />
          {dataSourceLine && <p className="text-[10px] leading-snug text-text-muted">{dataSourceLine}</p>}
          <p className="text-[10px] text-text-muted">
            Dataset: <span className="text-text-secondary">{sourceName(dataset)}</span>
          </p>
        </div>
      )}
    </aside>
  );
};
