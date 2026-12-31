import type { PaletteId } from "./layers";

type Stop = [number, string];

const STOPS: Record<PaletteId, Stop[]> = {
  // perceptually ordered blue -> cyan -> green -> yellow -> red (Windy/ocean style)
  thermal: [
    [0.0, "#1b1f7a"], [0.14, "#2a5cc9"], [0.3, "#1fb4e8"], [0.46, "#31d2a8"],
    [0.6, "#a5e35b"], [0.74, "#f5dd3a"], [0.88, "#f58a2a"], [1.0, "#d62d2d"],
  ],
  subsurface: [
    [0.0, "#0a1b3d"], [0.25, "#16508f"], [0.5, "#1fa6c9"], [0.75, "#6fe0b4"], [1.0, "#f3e46a"],
  ],
  diverging: [
    [0.0, "#2166ac"], [0.25, "#67a9cf"], [0.5, "#e8eef2"], [0.75, "#ef8a62"], [1.0, "#b2182b"],
  ],
  haline: [
    [0.0, "#10224f"], [0.25, "#2a5fa8"], [0.5, "#27a3a8"], [0.75, "#7ccf7a"], [1.0, "#f0eb7b"],
  ],
  speed: [
    [0.0, "#0f2c47"], [0.3, "#1b6ea8"], [0.55, "#1cc3d6"], [0.8, "#9af0d4"], [1.0, "#fbf7c8"],
  ],
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const LUT_CACHE = new Map<PaletteId, Uint8ClampedArray>();

/** 256-entry RGB lookup table (3 bytes per entry). */
export function getLut(palette: PaletteId): Uint8ClampedArray {
  const cached = LUT_CACHE.get(palette);
  if (cached) return cached;
  const stops = STOPS[palette].map(([p, c]) => [p, hexToRgb(c)] as [number, [number, number, number]]);
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [p0, c0] = stops[k];
    const [p1, c1] = stops[k + 1];
    const f = p1 === p0 ? 0 : Math.min(1, Math.max(0, (t - p0) / (p1 - p0)));
    for (let ch = 0; ch < 3; ch++) lut[i * 3 + ch] = Math.round(c0[ch] + (c1[ch] - c0[ch]) * f);
  }
  LUT_CACHE.set(palette, lut);
  return lut;
}

export function colorFor(palette: PaletteId, value: number, min: number, max: number): string {
  const lut = getLut(palette);
  const t = max === min ? 0 : Math.min(1, Math.max(0, (value - min) / (max - min)));
  const i = Math.round(t * 255) * 3;
  return `rgb(${lut[i]},${lut[i + 1]},${lut[i + 2]})`;
}

export function gradientCss(palette: PaletteId): string {
  const stops = STOPS[palette].map(([p, c]) => `${c} ${(p * 100).toFixed(0)}%`).join(", ");
  return `linear-gradient(90deg, ${stops})`;
}

/** Percentile range of a 2D grid so data-driven legends ignore extreme outliers. */
export function dataRange(z: (number | null)[][], lo = 0.02, hi = 0.98): [number, number] | null {
  const vals: number[] = [];
  for (const row of z) for (const v of row) if (v !== null && Number.isFinite(v)) vals.push(v);
  if (vals.length < 4) return null;
  vals.sort((a, b) => a - b);
  const a = vals[Math.floor(vals.length * lo)];
  const b = vals[Math.min(vals.length - 1, Math.floor(vals.length * hi))];
  return a === b ? [a - 0.5, b + 0.5] : [a, b];
}
