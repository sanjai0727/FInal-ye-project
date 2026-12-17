export interface BoundingBox {
  lon_min: number;
  lon_max: number;
  lat_min: number;
  lat_max: number;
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
