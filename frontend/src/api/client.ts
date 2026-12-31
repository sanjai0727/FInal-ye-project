export interface BoundingBox {
  lon_min: number;
  lon_max: number;
  lat_min: number;
  lat_max: number;
}

export interface OceanDates {
  source: string;
  parameter: string;
  resolution: string;
  start: string;
  end: string;
  count: number;
  dates: string[];
  observation_counts?: number[];
}

export interface Measurement {
  label: string;
  source: string;
  variable: string;
  status: "ok" | "no_data" | "out_of_range";
  value: number | null;
  units?: string;
  date?: string;
  depth_m?: number | null;
  note?: string;
  direction_to_deg?: number;
  u?: number;
  v?: number;
}

export interface PointResult {
  lat: number;
  lon: number;
  requested_date: string;
  dataset: string;
  measurements: Record<string, Measurement>;
  argo_nearby?: {
    radius_deg: number;
    window_days: number;
    observation_days: string[];
    platform_count: number;
    near_surface_temperature_c: number | null;
    near_surface_salinity_psu: number | null;
    sample_count: number;
  };
}

export interface RegionParameter {
  label: string;
  source: string;
  available: boolean;
  reason?: string;
  units?: string;
  data_date?: string;
  days_from_requested?: number;
  stats?: { count: number; mean: number | null; min: number | null; max: number | null; std: number | null };
  histogram?: { edges: number[]; counts: number[] } | null;
  mean_direction_to?: string;
  mean_direction_to_deg?: number;
}

export interface RegionSummary {
  requested_date: string;
  bbox: BoundingBox;
  parameters: Record<string, RegionParameter>;
}

export type CurrentDataType = "historical_analysis" | "latest_analysis" | "forecast";

export interface GlobalCurrentsMeta {
  product_id: string;
  dataset_id: string;
  variables: string[];
  units: string;
  depth_m: number;
  temporal_resolution: string;
  native_spatial_resolution_deg: number;
  served_spatial_resolution_deg: number;
  coverage_start: string;
  coverage_end: string;
  latest_analysis_time: string;
  default_timestamp: string;
  freshness_timestamp: string;
  source_status: string;
  auth_configured: boolean;
  cached_timestamps: string[];
  timeline: { timestamp: string; data_type: CurrentDataType }[];
  data_nature: string;
}

export interface GlobalCurrentsGrid {
  product_id: string;
  dataset_id: string;
  timestamp: string;
  data_type: CurrentDataType;
  is_forecast: boolean;
  freshness_timestamp: string;
  depth_m: number;
  units: string;
  stride: number;
  resolution_deg: number;
  ny: number;
  nx: number;
  lat: number[];
  lon: number[];
  u: (number | null)[];
  v: (number | null)[];
  stats: { count: number; mean_speed: number | null; min_speed: number | null; max_speed: number | null };
  cached: boolean;
  data_nature: string;
}

export interface GlobalCurrentPoint {
  status: "ok" | "no_data" | "out_of_range";
  lat: number;
  lon: number;
  cell?: { lat: number; lon: number };
  uo?: number;
  vo?: number;
  speed?: number;
  direction_deg?: number;
  compass?: string;
  direction_label?: string;
  units?: string;
  depth_m?: number;
  timestamp: string;
  data_type: CurrentDataType;
  is_forecast?: boolean;
  freshness_timestamp?: string;
  product_id: string;
  dataset_id: string;
  note?: string;
  data_nature?: string;
}

const API_BASE = import.meta.env.VITE_API_BASE || "";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(options?.headers || {}) },
    ...options,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail || `Request failed (${resp.status})`);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  health: () => request<{ status: string; app: string; version: string }>("/api/health"),
  dashboardSummary: () => request<any>("/api/dashboard/summary"),
  datasets: () => request<any>("/api/datasets"),
  datasetMetadata: (id: string) => request<any>(`/api/datasets/${id}/metadata`),
  oceanMap: (params: Record<string, string | number | boolean>) => {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    return request<any>(`/api/ocean/map?${qs.toString()}`);
  },
  oceanTimeseries: (params: Record<string, string | number | boolean>) => {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    return request<any>(`/api/ocean/timeseries?${qs.toString()}`);
  },
  oceanProfile: (params: Record<string, string | number | boolean>) => {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    return request<any>(`/api/ocean/profile?${qs.toString()}`);
  },
  oceanDates: (source: string, parameter: string) =>
    request<OceanDates>(`/api/ocean/dates?${new URLSearchParams({ source, parameter }).toString()}`),
  oceanPoint: (params: { lat: number; lon: number; date: string; source: string; depth_m?: number }) => {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    return request<PointResult>(`/api/ocean/point?${qs.toString()}`);
  },
  regionSummary: (date: string, bbox: BoundingBox) => {
    const qs = new URLSearchParams({ date, ...Object.fromEntries(Object.entries(bbox).map(([k, v]) => [k, String(v)])) });
    return request<RegionSummary>(`/api/ocean/region-summary?${qs.toString()}`);
  },
  currentsMetadata: () => request<GlobalCurrentsMeta>("/api/currents/metadata"),
  currentsGrid: (time?: string, stride = 6, refresh = false) => {
    const qs = new URLSearchParams({ stride: String(stride) });
    if (time) qs.set("time", time);
    if (refresh) qs.set("refresh", "true");
    return request<GlobalCurrentsGrid>(`/api/currents/grid?${qs.toString()}`);
  },
  currentsPoint: (lat: number, lon: number, time?: string, stride = 6) => {
    const qs = new URLSearchParams({ lat: String(lat), lon: String(lon), stride: String(stride) });
    if (time) qs.set("time", time);
    return request<GlobalCurrentPoint>(`/api/currents/point?${qs.toString()}`);
  },
  runIntegration: (body: any) =>
    request<any>("/api/integration/process", { method: "POST", body: JSON.stringify(body) }),
  integrationJobs: () => request<any[]>("/api/integration/jobs"),
  detectAnomalies: (body: any) =>
    request<any>("/api/anomaly/detect", { method: "POST", body: JSON.stringify(body) }),
  anomalyResults: () => request<any[]>("/api/anomaly/results"),
  trainForecast: (body: any) =>
    request<any>("/api/forecast/train", { method: "POST", body: JSON.stringify(body) }),
  predictForecast: (body: any) =>
    request<any>("/api/forecast/predict", { method: "POST", body: JSON.stringify(body) }),
  forecastResults: () => request<any[]>("/api/forecast/results"),
  assistantChat: (body: any) =>
    request<any>("/api/assistant/chat", { method: "POST", body: JSON.stringify(body) }),
  generateReport: (body: any) =>
    request<any>("/api/reports/generate", { method: "POST", body: JSON.stringify(body) }),
  listReports: () => request<any[]>("/api/reports"),
};
