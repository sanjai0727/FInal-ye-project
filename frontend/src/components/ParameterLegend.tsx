import React from "react";
import { gradientCss } from "../explorer/palettes";
import type { LayerDef } from "../explorer/layers";

interface Props {
  layer: LayerDef;
  range: [number, number];
  rangeFromData: boolean;
  compact?: boolean;
}

function ticks(min: number, max: number, n = 5): string[] {
  const span = max - min;
  const dec = span < 3 ? 2 : span < 30 ? 1 : 0;
  return Array.from({ length: n }, (_, i) => (min + (span * i) / (n - 1)).toFixed(dec));
}

export const ParameterLegend: React.FC<Props> = ({ layer, range, rangeFromData, compact }) => (
  <div className={compact ? "flex items-center gap-3" : ""}>
    <div className={`text-xs font-semibold ${compact ? "" : "mb-1.5"}`}>
      {layer.short} <span className="text-text-muted font-normal">({layer.unit})</span>
    </div>
    <div className={compact ? "w-44" : ""}>
      <div className="h-2.5 rounded-full border border-border-ocean" style={{ background: gradientCss(layer.palette) }} />
      <div className="flex justify-between mt-1 font-mono text-[10px] text-text-secondary tabular-nums">
        {ticks(range[0], range[1]).map((t, i) => (
          <span key={i}>{t}</span>
        ))}
      </div>
      {!compact && rangeFromData && <div className="text-[10px] text-text-muted mt-1">Scale follows the loaded data</div>}
    </div>
  </div>
);
