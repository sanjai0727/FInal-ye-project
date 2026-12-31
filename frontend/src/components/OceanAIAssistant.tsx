import React, { useState } from "react";
import { api, BoundingBox, PointResult, RegionSummary } from "../api/client";
import { LayerDef, SourceId, sourceName } from "../explorer/layers";
import { bboxAround, fmtLat, fmtLon } from "../explorer/regions";

export interface AiContext {
  point: { lat: number; lon: number } | null;
  selection: BoundingBox | null;
  regionName: string | null;
  layer: LayerDef;
  date: string;
  dataset: SourceId;
  depthM: number;
  pointData: PointResult | null;
  regionSummary: RegionSummary | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  context: AiContext;
}

const SUGGESTED = [
  "What is happening in this ocean region?",
  "How has temperature changed?",
  "Compare historical and predicted temperature.",
  "Are there unusual ocean conditions?",
  "Explain the detected anomaly.",
];

export const OceanAIAssistant: React.FC<Props> = ({ open, onClose, context }) => {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<{ role: "user" | "assistant"; text: string; mode?: string }[]>([]);

  if (!open) return null;

  const effectiveBbox: BoundingBox | undefined = context.selection
    ? context.selection
    : context.point
    ? bboxAround(context.point.lat, context.point.lon, 2.0)
    : undefined;

  const contextLabel = context.selection
    ? `${context.regionName || "Selected Region"} (${fmtLat(context.selection.lat_min)}–${fmtLat(context.selection.lat_max)}, ${fmtLon(context.selection.lon_min)}–${fmtLon(context.selection.lon_max)})`
    : context.point
    ? `Point (${fmtLat(context.point.lat)}, ${fmtLon(context.point.lon)})`
    : "Indian Ocean";

  const send = async (preset?: string) => {
    const q = (preset ?? input).trim();
    if (!q || loading) return;
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text: q }]);
    setLoading(true);
    try {
      const year = context.date ? context.date.slice(0, 4) : "2024";
      const res = await api.assistantChat({
        question: q,
        bbox: effectiveBbox,
        start_date: `${year}-01-01`,
        end_date: context.date || "2024-12-31",
        depth_m: context.depthM,
      });
      setMessages((prev) => [...prev, { role: "assistant", text: res.answer, mode: res.mode }]);
    } catch (e: any) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Could not complete analysis: ${e.message || "Backend request failed."}` },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <aside
      aria-label="Ocean AI Assistant"
      className="fixed right-0 top-16 bottom-0 w-[380px] max-w-[94vw] z-50 bg-secondary-bg border-l border-primary-accent/60 shadow-2xl flex flex-col"
    >
      {/* Header */}
      <header className="px-4 py-3 border-b border-border-ocean flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-primary-accent text-[20px]" aria-hidden="true">auto_awesome</span>
          <div>
            <h2 className="text-sm font-semibold text-text-primary">Ocean AI Assistant</h2>
            <p className="text-[10px] text-text-muted">Grounded in real Indian Ocean NetCDF data</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Ocean AI Assistant"
          className="w-8 h-8 rounded-md text-text-secondary hover:text-text-primary hover:bg-panel-bg flex items-center justify-center"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
        </button>
      </header>

      {/* Active Context Banner */}
      <div className="px-4 py-2.5 bg-primary-bg/70 border-b border-border-ocean text-[11px] space-y-0.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <span className="text-highlight font-semibold">Context:</span>
          <span className="text-text-primary truncate">{contextLabel}</span>
        </div>
        <div className="font-mono text-[10px] text-text-muted">
          {context.layer.short} · {sourceName(context.dataset)} · {context.date || "Latest"}
        </div>
      </div>

      {/* Messages */}
      <div className="p-4 flex-1 overflow-y-auto ocean-scroll space-y-3 text-xs">
        {messages.length === 0 && (
          <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-text-secondary leading-relaxed">
            Ask a scientific question about <strong className="text-text-primary">{contextLabel}</strong>. Responses are computed directly from the NOAA OISST, Copernicus Marine, and ARGO archives.
          </div>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={`p-3 rounded-lg border whitespace-pre-wrap leading-relaxed ${
              m.role === "user"
                ? "bg-primary-accent/15 border-primary-accent/40 text-text-primary ml-6"
                : "bg-panel-bg border-border-ocean text-text-primary mr-4"
            }`}
          >
            {m.role === "assistant" && m.mode && (
              <div className="text-[10px] font-mono text-text-muted mb-1">{m.mode}</div>
            )}
            {m.text}
          </div>
        ))}
        {loading && (
          <div className="p-3 rounded-lg bg-panel-bg border border-border-ocean text-primary-accent animate-pulse">
            Querying NetCDF datasets and analytical tools...
          </div>
        )}
      </div>

      {/* Suggested Questions */}
      <div className="px-3.5 py-2 border-t border-border-ocean flex flex-wrap gap-1.5 shrink-0">
        {SUGGESTED.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => send(q)}
            className="px-2.5 py-1 rounded-full bg-panel-bg border border-border-ocean hover:border-primary-accent text-[11px] text-text-secondary hover:text-text-primary transition-colors text-left disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="p-3 border-t border-border-ocean flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about this ocean location or region..."
          aria-label="Ask Ocean AI"
          className="flex-1 h-9 px-3 rounded-lg bg-primary-bg border border-border-ocean text-xs text-text-primary placeholder:text-text-muted focus:border-primary-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="h-9 px-3.5 rounded-lg bg-primary-accent text-on-primary-accent text-xs font-semibold hover:bg-highlight disabled:opacity-40 transition-colors"
        >
          Ask
        </button>
      </form>
    </aside>
  );
};
