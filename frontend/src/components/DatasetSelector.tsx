import React from "react";
import { SOURCES, SourceId } from "../explorer/layers";

interface Props {
  value: SourceId;
  onChange: (s: SourceId) => void;
}

export const DatasetSelector: React.FC<Props> = ({ value, onChange }) => {
  const current = SOURCES.find((s) => s.id === value);
  return (
    <label className="inline-flex items-center gap-2 h-9 pl-3 pr-1 rounded-lg bg-secondary-bg border border-border-ocean text-xs" title={current?.description}>
      <span className="text-text-muted">Dataset</span>
      <select
        aria-label="Dataset"
        value={value}
        onChange={(e) => onChange(e.target.value as SourceId)}
        className="bg-transparent text-text-primary font-semibold h-8 pr-1 focus:outline-none cursor-pointer"
      >
        {SOURCES.map((s) => (
          <option key={s.id} value={s.id} className="bg-secondary-bg">
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
};
