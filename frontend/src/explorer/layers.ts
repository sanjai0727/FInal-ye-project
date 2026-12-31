import type { BoundingBox } from "../api/client";

export type SourceId = "noaa" | "copernicus" | "argo";
export type LayerId = "sst" | "subsurface" | "salinity" | "currents" | "ssh" | "sst_anomaly" | "chlorophyll";
export type PaletteId = "thermal" | "diverging" | "haline" | "speed" | "subsurface";

export interface SourceDef {
  id: SourceId;
  name: string;
  resolution: string;
  description: string;
}

export const SOURCES: SourceDef[] = [
  { id: "noaa", name: "NOAA OISST", resolution: "Daily, 0.25°", description: "Daily Optimum Interpolation SST v2.1 (satellite + in-situ blend)." },
  { id: "copernicus", name: "Copernicus Marine", resolution: "Monthly, 0.083°", description: "Global ocean physics multi-year reanalysis (GLOBAL_MULTIYEAR_PHY_001_030)." },
  { id: "argo", name: "ARGO", resolution: "Float profiles", description: "In-situ float observations. Irregular in space and time, not a continuous grid." },
];

export interface LayerSourceMap {
  parameter: string;
  /** Fixed depth in metres (undefined = use the user-selected depth for subsurface). */
  depth_m?: number;
}

export interface LayerDef {
  id: LayerId;
  label: string;
  short: string;
  icon: string;
  unit: string;
  tooltip: string;
  palette: PaletteId;
  /** Fixed legend range. Undefined means the range follows the loaded data. */
  range?: [number, number];
  sources: Partial<Record<SourceId, LayerSourceMap>>;
  isSubsurface?: boolean;
}

export const LAYERS: LayerDef[] = [
  {
    id: "sst",
    label: "Sea Surface Temperature",
    short: "SST",
    icon: "thermostat",
    unit: "°C",
    tooltip: "Temperature of the top of the ocean. Drives monsoons, cyclones and marine heatwaves.",
    palette: "thermal",
    range: [14, 32],
    sources: { noaa: { parameter: "sst", depth_m: 0.5 }, copernicus: { parameter: "sst", depth_m: 0.5 }, argo: { parameter: "temperature", depth_m: 5 } },
  },
  {
    id: "subsurface",
    label: "Subsurface Temperature",
    short: "Subsurface Temp",
    icon: "waves",
    unit: "°C",
    tooltip: "Temperature below the surface at the depth you choose. Shows the thermocline and heat stored in the ocean.",
    palette: "subsurface",
    sources: { copernicus: { parameter: "temperature" }, argo: { parameter: "temperature" } },
    isSubsurface: true,
  },
  {
    id: "salinity",
    label: "Salinity",
    short: "Salinity",
    icon: "water_drop",
    unit: "PSU",
    tooltip: "How salty the water is (practical salinity units). Reveals river outflow, evaporation and water masses.",
    palette: "haline",
    range: [32, 37.5],
    sources: { copernicus: { parameter: "salinity", depth_m: 0.5 }, argo: { parameter: "salinity", depth_m: 5 } },
  },
  {
    id: "currents",
    label: "Ocean Currents",
    short: "Currents",
    icon: "air",
    unit: "m/s",
    tooltip: "Speed and direction of surface water movement. Animated streaks follow the flow direction.",
    palette: "speed",
    range: [0, 1.2],
    sources: { copernicus: { parameter: "currents", depth_m: 0.5 } },
  },
  {
    id: "ssh",
    label: "Sea Surface Height",
    short: "Sea Surface Height",
    icon: "height",
    unit: "m",
    tooltip: "Height of the sea surface relative to the long-term geoid. High values mark warm, expanded water and eddies.",
    palette: "diverging",
    range: [-0.8, 1.2],
    sources: { copernicus: { parameter: "ssh", depth_m: 0.5 } },
  },
  {
    id: "sst_anomaly",
    label: "SST Anomaly",
    short: "SST Anomaly",
    icon: "warning",
    unit: "°C",
    tooltip: "How much warmer (red) or cooler (blue) the surface is than the 1971–2000 climatology.",
    palette: "diverging",
    range: [-3, 3],
    sources: { noaa: { parameter: "sst_anomaly", depth_m: 0.5 } },
  },
  {
    id: "chlorophyll",
    label: "Chlorophyll-a",
    short: "Chlorophyll-a",
    icon: "eco",
    unit: "mg/m³",
    tooltip: "Phytoplankton concentration. Requires NASA Aqua MODIS data, which is not integrated yet.",
    palette: "haline",
    sources: {},
  },
];

export const DEFAULT_SUBSURFACE_DEPTH = 100;
export const SUBSURFACE_DEPTHS = [10, 50, 100, 200, 500, 1000];

export function getLayer(id: LayerId): LayerDef {
  return LAYERS.find((l) => l.id === id) ?? LAYERS[0];
}

export function resolveLayer(layer: LayerDef, source: SourceId, subsurfaceDepth: number): { parameter: string; depth_m: number } | null {
  const m = layer.sources[source];
  if (!m) return null;
  return { parameter: m.parameter, depth_m: m.depth_m ?? subsurfaceDepth };
}

export function sourceName(id: SourceId | string): string {
  return SOURCES.find((s) => s.id === id)?.name ?? String(id).toUpperCase();
}

/** Human-readable reason a layer cannot be shown for a dataset. */
export function unavailableReason(layer: LayerDef, source: SourceId): string | null {
  if (layer.id === "chlorophyll") return "Awaiting NASA Aqua MODIS data integration.";
  if (layer.sources[source]) return null;
  const alt = (Object.keys(layer.sources) as SourceId[]).map(sourceName);
  return `Not provided by ${sourceName(source)}. Available in: ${alt.join(", ")}.`;
}

export const STUDY_DOMAIN: BoundingBox = { lon_min: 20, lon_max: 120, lat_min: -60, lat_max: 30 };
