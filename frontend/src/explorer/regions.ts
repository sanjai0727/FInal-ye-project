import type { BoundingBox } from "../api/client";
import { STUDY_DOMAIN } from "./layers";

export interface NamedRegion {
  id: string;
  label: string;
  bbox: BoundingBox;
}

export const NAMED_REGIONS: NamedRegion[] = [
  { id: "indian_ocean", label: "Indian Ocean", bbox: { lon_min: 20, lon_max: 120, lat_min: -60, lat_max: 30 } },
  { id: "arabian_sea", label: "Arabian Sea", bbox: { lon_min: 50, lon_max: 78, lat_min: 5, lat_max: 25 } },
  { id: "bay_of_bengal", label: "Bay of Bengal", bbox: { lon_min: 78, lon_max: 98, lat_min: 5, lat_max: 23 } },
  { id: "equatorial", label: "Equatorial Indian Ocean", bbox: { lon_min: 45, lon_max: 100, lat_min: -10, lat_max: 10 } },
  { id: "somali", label: "Somali Upwelling Zone", bbox: { lon_min: 45, lon_max: 60, lat_min: 2, lat_max: 12 } },
  { id: "southern", label: "Southern Indian Ocean", bbox: { lon_min: 30, lon_max: 115, lat_min: -55, lat_max: -15 } },
  { id: "gulf_of_aden", label: "Gulf of Aden", bbox: { lon_min: 43, lon_max: 52, lat_min: 10, lat_max: 15.5 } },
  { id: "andaman", label: "Andaman Sea", bbox: { lon_min: 92, lon_max: 99, lat_min: 6, lat_max: 17 } },
  { id: "mozambique", label: "Mozambique Channel", bbox: { lon_min: 32, lon_max: 46, lat_min: -26, lat_max: -10 } },
];

export function searchRegions(query: string): NamedRegion[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return NAMED_REGIONS.filter((r) => r.label.toLowerCase().includes(q));
}

export type ParsedQuery =
  | { kind: "coords"; lat: number; lon: number }
  | { kind: "outside"; lat: number; lon: number }
  | { kind: "region"; region: NamedRegion }
  | { kind: "none" };

/** Parses "13.5, 72.1" style coordinates or a region name. */
export function parseSearch(query: string): ParsedQuery {
  const q = query.trim();
  if (!q) return { kind: "none" };
  const m = q.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (m) {
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    const d = STUDY_DOMAIN;
    if (lat < d.lat_min || lat > d.lat_max || lon < d.lon_min || lon > d.lon_max) return { kind: "outside", lat, lon };
    return { kind: "coords", lat, lon };
  }
  const hits = searchRegions(q);
  const exact = hits.find((r) => r.label.toLowerCase() === q.toLowerCase());
  const region = exact ?? hits[0];
  return region ? { kind: "region", region } : { kind: "none" };
}

export function clampBbox(b: BoundingBox): BoundingBox {
  const d = STUDY_DOMAIN;
  const c = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const r = (v: number) => Math.round(v * 100) / 100;
  return {
    lon_min: r(c(Math.min(b.lon_min, b.lon_max), d.lon_min, d.lon_max)),
    lon_max: r(c(Math.max(b.lon_min, b.lon_max), d.lon_min, d.lon_max)),
    lat_min: r(c(Math.min(b.lat_min, b.lat_max), d.lat_min, d.lat_max)),
    lat_max: r(c(Math.max(b.lat_min, b.lat_max), d.lat_min, d.lat_max)),
  };
}

export function bboxAround(lat: number, lon: number, half: number): BoundingBox {
  return clampBbox({ lon_min: lon - half, lon_max: lon + half, lat_min: lat - half, lat_max: lat + half });
}

export function sameBbox(a: BoundingBox | null, b: BoundingBox | null, tol = 0.05): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.lat_min - b.lat_min) <= tol &&
    Math.abs(a.lat_max - b.lat_max) <= tol &&
    Math.abs(a.lon_min - b.lon_min) <= tol &&
    Math.abs(a.lon_max - b.lon_max) <= tol
  );
}

export function fmtLat(v: number): string {
  return `${Math.abs(v).toFixed(2)}°${v >= 0 ? "N" : "S"}`;
}
export function fmtLon(v: number): string {
  return `${Math.abs(v).toFixed(2)}°${v >= 0 ? "E" : "W"}`;
}

/** Approximate area in km² of a lat/lon box. */
export function bboxAreaKm2(b: BoundingBox): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  return Math.abs(R * R * toRad(b.lon_max - b.lon_min) * (Math.sin(toRad(b.lat_max)) - Math.sin(toRad(b.lat_min))));
}
