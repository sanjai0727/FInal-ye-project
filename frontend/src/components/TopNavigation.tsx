import React from "react";

export type AppView = "explorer" | "analysis" | "anomaly" | "forecast" | "sources";

const ITEMS: { id: AppView; label: string; icon: string }[] = [
  { id: "explorer", label: "Ocean Explorer", icon: "explore" },
  { id: "analysis", label: "Analysis", icon: "analytics" },
  { id: "anomaly", label: "Anomaly", icon: "warning" },
  { id: "forecast", label: "Forecast", icon: "trending_up" },
  { id: "sources", label: "Data Sources", icon: "database" },
];

interface Props {
  view: AppView;
  onView: (v: AppView) => void;
  aiOpen: boolean;
  onToggleAi: () => void;
  apiOnline: boolean | null;
}

export const TopNavigation: React.FC<Props> = ({ view, onView, aiOpen, onToggleAi, apiOnline }) => (
  <header className="h-16 shrink-0 bg-secondary-bg border-b border-border-ocean px-4 flex items-center gap-4 z-40">
    <button type="button" onClick={() => onView("explorer")} className="flex items-center gap-2.5 shrink-0" aria-label="OceanMind AI home">
      <span className="material-symbols-outlined text-primary-accent text-[30px]" aria-hidden="true">tsunami</span>
      <span className="text-left leading-tight">
        <span className="block text-lg font-bold tracking-tight">OceanMind AI</span>
        <span className="hidden xl:block text-[10px] text-text-secondary">Multimodal Ocean Intelligence Platform</span>
      </span>
    </button>

    <nav aria-label="Primary" className="flex items-center gap-1 overflow-x-auto ocean-scroll flex-1 min-w-0">
      {ITEMS.map((it) => {
        const active = view === it.id;
        return (
          <button
            key={it.id}
            type="button"
            onClick={() => onView(it.id)}
            aria-current={active ? "page" : undefined}
            className={`h-10 px-3.5 inline-flex items-center gap-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
              active ? "bg-primary-accent/15 text-primary-accent border border-primary-accent/50" : "text-text-secondary hover:text-text-primary hover:bg-panel-bg border border-transparent"
            }`}
          >
            <span className="material-symbols-outlined text-[19px]" aria-hidden="true">{it.icon}</span>
            <span className="hidden md:inline">{it.label}</span>
          </button>
        );
      })}
    </nav>

    <div className="flex items-center gap-3 shrink-0">
      <span
        className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-text-muted"
        title={apiOnline === null ? "Checking backend" : apiOnline ? "Backend API connected" : "Backend API unreachable — start the FastAPI server"}
      >
        <span className={`w-2 h-2 rounded-full ${apiOnline === null ? "bg-warning" : apiOnline ? "bg-highlight" : "bg-anomaly"}`} />
        {apiOnline === null ? "Connecting" : apiOnline ? "API online" : "API offline"}
      </span>
      <button
        type="button"
        onClick={onToggleAi}
        aria-pressed={aiOpen}
        className={`h-10 px-4 inline-flex items-center gap-2 rounded-full text-sm font-semibold border transition-colors ${
          aiOpen ? "bg-primary-accent text-on-primary-accent border-primary-accent" : "text-primary-accent border-primary-accent/70 hover:bg-primary-accent/10"
        }`}
      >
        <span className="material-symbols-outlined text-[19px]" aria-hidden="true">auto_awesome</span>
        <span className="hidden sm:inline">AI Assistant</span>
      </button>
    </div>
  </header>
);
