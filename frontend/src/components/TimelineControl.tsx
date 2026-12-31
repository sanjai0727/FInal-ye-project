import React, { useEffect } from "react";
import type { OceanDates } from "../api/client";
import type { TimeMode } from "./MapToolbar";

export interface ForecastPoint {
  date: string;
  predicted: number;
}

interface Props {
  datesInfo: OceanDates | null;
  forecastPoints: ForecastPoint[];
  timeMode: TimeMode;
  currentDate: string;
  onDateChange: (date: string, mode: TimeMode) => void;
  playing: boolean;
  onPlaying: (p: boolean) => void;
  speed: number;
  onSpeed: (s: number) => void;
  loading?: boolean;
}

const SPEEDS = [1, 2, 4];

export const TimelineControl: React.FC<Props> = ({
  datesInfo,
  forecastPoints,
  timeMode,
  currentDate,
  onDateChange,
  playing,
  onPlaying,
  speed,
  onSpeed,
  loading,
}) => {
  const obsDates = datesInfo?.dates ?? [];
  const fcDates = forecastPoints.map((f) => f.date);
  const allDates = timeMode === "forecast" && fcDates.length > 0 ? [...obsDates, ...fcDates] : obsDates;
  const maxIdx = Math.max(0, allDates.length - 1);

  let idx = allDates.indexOf(currentDate);
  if (idx < 0 && allDates.length > 0) idx = maxIdx;

  const isPredicted = idx >= obsDates.length && fcDates.length > 0;
  const obsCountForDay =
    datesInfo?.source === "argo" && datesInfo.observation_counts && idx >= 0 && idx < datesInfo.observation_counts.length
      ? datesInfo.observation_counts[idx]
      : null;

  useEffect(() => {
    if (!playing || allDates.length < 2) return;
    const ms = Math.max(350, Math.round(1200 / speed));
    const timer = window.setInterval(() => {
      const next = idx + 1 >= allDates.length ? 0 : idx + 1;
      const nextDate = allDates[next];
      const nextMode: TimeMode = next >= obsDates.length ? "forecast" : next === obsDates.length - 1 ? "latest" : "historical";
      onDateChange(nextDate, nextMode);
    }, ms);
    return () => window.clearInterval(timer);
  }, [playing, speed, idx, allDates, obsDates.length, onDateChange]);

  const stepBy = (delta: number) => {
    if (allDates.length === 0) return;
    const next = Math.min(maxIdx, Math.max(0, idx + delta));
    const nextDate = allDates[next];
    const nextMode: TimeMode = next >= obsDates.length ? "forecast" : next === obsDates.length - 1 ? "latest" : "historical";
    onDateChange(nextDate, nextMode);
  };

  const isModelAnalysis = Boolean(datesInfo?.resolution?.includes("model"));
  const fmtDateShort = (d: string) => (d.includes("T") ? d.slice(0, 16).replace("T", " ") + "Z" : d);
  const firstLabel = allDates[0] ? (allDates[0].includes("T") ? fmtDateShort(allDates[0]) : allDates[0].slice(0, 4)) : "2020";
  const midLabel = allDates[Math.floor(allDates.length / 2)]
    ? allDates[Math.floor(allDates.length / 2)].includes("T")
      ? fmtDateShort(allDates[Math.floor(allDates.length / 2)])
      : allDates[Math.floor(allDates.length / 2)].slice(0, 7)
    : "";
  const latestObsLabel = obsDates[obsDates.length - 1] ? fmtDateShort(obsDates[obsDates.length - 1]) : "";
  const forecastEndLabel = fcDates.length > 0 ? fmtDateShort(fcDates[fcDates.length - 1]) : null;

  return (
    <footer
      aria-label="Ocean Timeline"
      className="h-[96px] shrink-0 bg-secondary-bg border-t border-border-ocean px-4 py-2 flex flex-col justify-center gap-1.5 z-30"
    >
      <div className="flex items-center gap-3">
        {/* Playback controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={allDates.length === 0 || idx <= 0}
            onClick={() => stepBy(-1)}
            aria-label="Previous timestep"
            title="Previous timestep"
            className="w-8 h-8 rounded-full bg-panel-bg border border-border-ocean text-text-secondary hover:text-text-primary disabled:opacity-40 flex items-center justify-center"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">skip_previous</span>
          </button>
          <button
            type="button"
            disabled={allDates.length < 2}
            onClick={() => onPlaying(!playing)}
            aria-label={playing ? "Pause timeline" : "Play timeline"}
            className="w-9 h-9 rounded-full bg-primary-accent text-on-primary-accent hover:bg-highlight disabled:opacity-40 flex items-center justify-center transition-colors"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">{playing ? "pause" : "play_arrow"}</span>
          </button>
          <button
            type="button"
            disabled={allDates.length === 0 || idx >= maxIdx}
            onClick={() => stepBy(1)}
            aria-label="Next timestep"
            title="Next timestep"
            className="w-8 h-8 rounded-full bg-panel-bg border border-border-ocean text-text-secondary hover:text-text-primary disabled:opacity-40 flex items-center justify-center"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">skip_next</span>
          </button>
          <button
            type="button"
            onClick={() => onSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
            title="Playback speed"
            className="h-8 px-2.5 rounded-full bg-panel-bg border border-border-ocean font-mono text-[11px] text-text-primary hover:border-primary-accent tabular-nums"
          >
            {speed}x
          </button>
        </div>

        {/* Slider + ticks */}
        <div className="flex-1 min-w-[160px] flex flex-col gap-1">
          <input
            type="range"
            min={0}
            max={maxIdx}
            value={Math.max(0, idx)}
            disabled={allDates.length === 0}
            onChange={(e) => {
              const next = Number(e.target.value);
              const nextDate = allDates[next];
              if (!nextDate) return;
              const nextMode: TimeMode = next >= obsDates.length ? "forecast" : next === obsDates.length - 1 ? "latest" : "historical";
              onDateChange(nextDate, nextMode);
            }}
            aria-label="Ocean timeline scrubber"
            className="time-slider w-full"
          />
          <div className="flex items-center justify-between font-mono text-[10px] text-text-muted tabular-nums">
            <span>{firstLabel}</span>
            <span className="hidden sm:inline">{midLabel}</span>
            <span className="text-highlight">
              {latestObsLabel
                ? `${latestObsLabel} (${isModelAnalysis ? "Latest analysis" : "Latest archived"})`
                : loading
                ? "Reading dataset dates..."
                : "No dates"}
            </span>
            {timeMode === "forecast" && forecastEndLabel && (
              <span className="text-warning">Forecast → {forecastEndLabel}</span>
            )}
          </div>
        </div>

        {/* Active date & provenance badge */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="px-3 py-1.5 rounded-lg bg-panel-bg border border-border-ocean flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${isPredicted ? "bg-warning" : "bg-highlight"}`}
              aria-hidden="true"
            />
            <div className="leading-tight">
              <div className="font-mono text-xs font-semibold text-text-primary tabular-nums">
                {currentDate ? fmtDateShort(currentDate) : "—"}
              </div>
              <div className="text-[10px] text-text-secondary">
                {isPredicted
                  ? "Forecast (model)"
                  : isModelAnalysis
                  ? timeMode === "latest"
                    ? "Latest model analysis"
                    : "Historical analysis"
                  : datesInfo
                  ? `Observed · ${datesInfo.resolution}${obsCountForDay !== null ? ` (${obsCountForDay} pts)` : ""}`
                  : "Archived observation"}
              </div>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
};
