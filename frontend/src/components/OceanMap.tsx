import React, { useEffect, useRef } from "react";
import L from "leaflet";
import type { BoundingBox, GlobalCurrentsGrid } from "../api/client";
import type { PaletteId } from "../explorer/layers";
import { colorFor, getLut } from "../explorer/palettes";
import { clampBbox } from "../explorer/regions";

export interface GridData {
  lat: number[];
  lon: number[];
  z: (number | null)[][];
}
export interface VectorPoint {
  lat: number;
  lon: number;
  u: number;
  v: number;
  speed: number;
}
export interface ObsPoint {
  lat: number;
  lon: number;
  value: number;
  time?: string;
  pres_dbar?: number;
  platform?: number | null;
}
export type Tool = "hand" | "point" | "area";
export type MapView = { nonce: number } & (
  | { kind: "bounds"; bbox: BoundingBox }
  | { kind: "point"; lat: number; lon: number; zoom: number }
);

interface Props {
  grid: GridData | null;
  vectors: VectorPoint[] | null;
  globalCurrents?: GlobalCurrentsGrid | null;
  animPlaying?: boolean;
  animSpeed?: number;
  observations: ObsPoint[] | null;
  palette: PaletteId;
  range: [number, number];
  unit: string;
  tool: Tool;
  point: { lat: number; lon: number } | null;
  selection: BoundingBox | null;
  onPoint: (lat: number, lon: number) => void;
  onSelection: (b: BoundingBox) => void;
  view: MapView | null;
  /** Non-interactive preview (analysis page). */
  preview?: boolean;
}

/* ------------------------------------------------------------------ */
/* Heat map canvas: samples the real data grid per screen pixel so the  */
/* overlay stays geographically exact under Web Mercator.               */
/* ------------------------------------------------------------------ */
class HeatCanvas {
  private canvas: HTMLCanvasElement;
  private off: HTMLCanvasElement;
  private raf = 0;
  private grid: GridData | null = null;
  private lut = getLut("thermal");
  private min = 0;
  private max = 1;
  opacity = 0.82;

  constructor(private map: L.Map) {
    const pane = map.createPane("heatPane");
    pane.style.zIndex = "250";
    pane.style.pointerEvents = "none";
    this.canvas = L.DomUtil.create("canvas", "", pane) as HTMLCanvasElement;
    this.canvas.style.position = "absolute";
    this.canvas.style.top = "0";
    this.canvas.style.left = "0";
    this.off = document.createElement("canvas");
    map.on("move zoom resize viewreset", this.schedule, this);
  }

  set(grid: GridData | null, palette: PaletteId, min: number, max: number) {
    this.grid = grid;
    this.lut = getLut(palette);
    this.min = min;
    this.max = max;
    this.schedule();
  }

  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.map.off("move zoom resize viewreset", this.schedule, this);
    this.canvas.remove();
  }

  private draw() {
    const map = this.map;
    const size = map.getSize();
    if (this.canvas.width !== size.x || this.canvas.height !== size.y) {
      this.canvas.width = size.x;
      this.canvas.height = size.y;
    }
    L.DomUtil.setPosition(this.canvas, map.containerPointToLayerPoint(L.point(0, 0)));
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, size.x, size.y);
    const g = this.grid;
    if (!g || g.lat.length < 2 || g.lon.length < 2) return;

    const step = 3;
    const w = Math.ceil(size.x / step);
    const h = Math.ceil(size.y / step);
    this.off.width = w;
    this.off.height = h;
    const octx = this.off.getContext("2d");
    if (!octx) return;
    const img = octx.createImageData(w, h);
    const data = img.data;

    const nLat = g.lat.length;
    const nLon = g.lon.length;
    const lat0 = g.lat[0];
    const lon0 = g.lon[0];
    const dLat = (g.lat[nLat - 1] - lat0) / (nLat - 1);
    const dLon = (g.lon[nLon - 1] - lon0) / (nLon - 1);
    const span = this.max - this.min || 1;

    const lons = new Float64Array(w);
    for (let x = 0; x < w; x++) lons[x] = map.containerPointToLatLng(L.point(x * step + step / 2, 0)).lng;

    for (let y = 0; y < h; y++) {
      const lat = map.containerPointToLatLng(L.point(0, y * step + step / 2)).lat;
      const fy = (lat - lat0) / dLat;
      if (fy < -0.5 || fy > nLat - 0.5) continue;
      const iy0 = Math.min(nLat - 1, Math.max(0, Math.floor(fy)));
      const iy1 = Math.min(nLat - 1, iy0 + 1);
      const ty = Math.min(1, Math.max(0, fy - iy0));
      const iyn = Math.min(nLat - 1, Math.max(0, Math.round(fy)));
      for (let x = 0; x < w; x++) {
        const fx = (lons[x] - lon0) / dLon;
        if (fx < -0.5 || fx > nLon - 0.5) continue;
        const ix0 = Math.min(nLon - 1, Math.max(0, Math.floor(fx)));
        const ix1 = Math.min(nLon - 1, ix0 + 1);
        const tx = Math.min(1, Math.max(0, fx - ix0));
        const ixn = Math.min(nLon - 1, Math.max(0, Math.round(fx)));
        if (g.z[iyn][ixn] === null) continue; // land / masked: stays transparent
        let acc = 0;
        let wsum = 0;
        const c: [number, number, number][] = [
          [iy0, ix0, (1 - ty) * (1 - tx)],
          [iy0, ix1, (1 - ty) * tx],
          [iy1, ix0, ty * (1 - tx)],
          [iy1, ix1, ty * tx],
        ];
        for (const [iy, ix, wt] of c) {
          const v = g.z[iy][ix];
          if (v !== null && wt > 0) {
            acc += v * wt;
            wsum += wt;
          }
        }
        if (wsum === 0) continue;
        const val = acc / wsum;
        const t = Math.min(1, Math.max(0, (val - this.min) / span));
        const li = Math.round(t * 255) * 3;
        const o = (y * w + x) * 4;
        data[o] = this.lut[li];
        data[o + 1] = this.lut[li + 1];
        data[o + 2] = this.lut[li + 2];
        data[o + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.save();
    ctx.globalAlpha = this.opacity;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.off, 0, 0, w, h, 0, 0, w * step, h * step);
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ */
/* Animated global ocean current streamlines driven by real uo / vo.    */
/* Strict land masking (no flow over land), Windy-style luminous flow.  */
/* ------------------------------------------------------------------ */
const SPEED_BUCKETS: { max: number; color: string; width: number }[] = [
  { max: 0.15, color: "rgba(120, 215, 255, 0.72)", width: 1.5 },   // gentle flow
  { max: 0.35, color: "rgba(64, 240, 235, 0.86)", width: 1.75 },   // moderate cyan
  { max: 0.65, color: "rgba(110, 250, 205, 0.94)", width: 2.0 },   // brisk emerald
  { max: 1.0, color: "rgba(255, 204, 82, 0.98)", width: 2.25 },    // strong amber
  { max: Infinity, color: "rgba(255, 118, 108, 1.0)", width: 2.5 }, // intense coral
];

class ParticleCanvas {
  private canvas: HTMLCanvasElement;
  private raf = 0;
  private lat0 = 0;
  private dLat = 1;
  private ny = 0;
  private lon0 = 0;
  private dLon = 1;
  private nx = 0;
  private uBuf: Float32Array | null = null;
  private vBuf: Float32Array | null = null;
  private wrapLon = false;
  private hasData = false;
  private playing = true;
  private speedMult = 1;
  private dpr = 1;
  private parts: { lat: number; lon: number; age: number; max: number }[] = [];
  private readonly maxParticles = 2400;
  private onVis: () => void;

  constructor(private map: L.Map) {
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("data-testid", "currents-canvas");
    const s = this.canvas.style;
    s.position = "absolute";
    s.top = "0";
    s.left = "0";
    s.width = "100%";
    s.height = "100%";
    s.zIndex = "450";
    s.pointerEvents = "none";
    map.getContainer().appendChild(this.canvas);
    map.on("move zoom resize", this.onViewChange, this);
    this.onVis = () => {
      if (document.hidden) {
        cancelAnimationFrame(this.raf);
        this.raf = 0;
      } else if (this.hasData && this.playing) {
        this.scheduleLoop();
      }
    };
    document.addEventListener("visibilitychange", this.onVis);
  }

  setGlobalGrid(g: GlobalCurrentsGrid | null) {
    if (!g || g.ny < 2 || g.nx < 2 || g.u.length !== g.ny * g.nx) {
      this.hasData = false;
      this.uBuf = null;
      this.vBuf = null;
      this.stopLoop();
      this.clearCanvas();
      return;
    }
    this.ny = g.ny;
    this.nx = g.nx;
    this.lat0 = g.lat[0];
    this.dLat = (g.lat[g.ny - 1] - this.lat0) / (g.ny - 1);
    this.lon0 = g.lon[0];
    this.dLon = (g.lon[g.nx - 1] - this.lon0) / (g.nx - 1);
    this.wrapLon = Math.abs((g.lon[g.nx - 1] - g.lon[0]) + this.dLon - 360) < 3;

    const uBuf = new Float32Array(g.ny * g.nx);
    const vBuf = new Float32Array(g.ny * g.nx);
    for (let i = 0; i < uBuf.length; i++) {
      const uv = g.u[i];
      const vv = g.v[i];
      uBuf[i] = uv === null ? NaN : uv;
      vBuf[i] = vv === null ? NaN : vv;
    }
    this.uBuf = uBuf;
    this.vBuf = vBuf;
    this.hasData = true;
    this.parts = [];
    this.clearCanvas();
    if (this.playing) this.scheduleLoop();
  }

  setField(vectors: VectorPoint[] | null) {
    if (!vectors || vectors.length < 4) {
      if (!this.uBuf) this.stopLoop();
      return;
    }
    const lats = Array.from(new Set(vectors.map((v) => v.lat))).sort((a, b) => a - b);
    const lons = Array.from(new Set(vectors.map((v) => v.lon))).sort((a, b) => a - b);
    if (lats.length < 2 || lons.length < 2) return;
    const ny = lats.length;
    const nx = lons.length;
    const li = new Map(lats.map((v, i) => [v, i]));
    const lj = new Map(lons.map((v, i) => [v, i]));
    const uBuf = new Float32Array(ny * nx).fill(NaN);
    const vBuf = new Float32Array(ny * nx).fill(NaN);
    for (const v of vectors) {
      const i = li.get(v.lat)!;
      const j = lj.get(v.lon)!;
      uBuf[i * nx + j] = v.u;
      vBuf[i * nx + j] = v.v;
    }
    this.ny = ny;
    this.nx = nx;
    this.lat0 = lats[0];
    this.dLat = (lats[ny - 1] - this.lat0) / (ny - 1);
    this.lon0 = lons[0];
    this.dLon = (lons[nx - 1] - this.lon0) / (nx - 1);
    this.wrapLon = false;
    this.uBuf = uBuf;
    this.vBuf = vBuf;
    this.hasData = true;
    this.parts = [];
    this.clearCanvas();
    if (this.playing) this.scheduleLoop();
  }

  setPlayback(playing: boolean, speed: number) {
    this.playing = playing;
    this.speedMult = Math.max(0.25, Math.min(3, speed));
    if (!playing) {
      this.stopLoop();
    } else if (this.hasData && !document.hidden) {
      this.scheduleLoop();
    }
  }

  private sample(lat: number, lon: number): [number, number] | null {
    const uBuf = this.uBuf;
    const vBuf = this.vBuf;
    if (!uBuf || !vBuf || this.ny < 2 || this.nx < 2) return null;

    const fy = (lat - this.lat0) / this.dLat;
    if (fy < 0 || fy >= this.ny - 1) return null;

    let lonAdj = lon;
    if (this.wrapLon) {
      lonAdj = (((lon - this.lon0) % 360) + 360) % 360 + this.lon0;
    }
    const fx = (lonAdj - this.lon0) / this.dLon;
    let ix0 = Math.floor(fx);
    let ix1 = ix0 + 1;
    if (this.wrapLon) {
      ix0 = ((ix0 % this.nx) + this.nx) % this.nx;
      ix1 = ((ix1 % this.nx) + this.nx) % this.nx;
    } else if (ix0 < 0 || ix1 >= this.nx) {
      return null;
    }

    const iy0 = Math.floor(fy);
    const iy1 = iy0 + 1;
    const ty = fy - iy0;
    const tx = fx - Math.floor(fx);

    const i00 = iy0 * this.nx + ix0;
    const i01 = iy0 * this.nx + ix1;
    const i10 = iy1 * this.nx + ix0;
    const i11 = iy1 * this.nx + ix1;

    // Strict land mask: reject interpolation if ANY corner is missing/land.
    const u00 = uBuf[i00], u01 = uBuf[i01], u10 = uBuf[i10], u11 = uBuf[i11];
    const v00 = vBuf[i00], v01 = vBuf[i01], v10 = vBuf[i10], v11 = vBuf[i11];
    if (
      Number.isNaN(u00) || Number.isNaN(u01) || Number.isNaN(u10) || Number.isNaN(u11) ||
      Number.isNaN(v00) || Number.isNaN(v01) || Number.isNaN(v10) || Number.isNaN(v11)
    ) {
      return null;
    }

    const w00 = (1 - ty) * (1 - tx);
    const w01 = (1 - ty) * tx;
    const w10 = ty * (1 - tx);
    const w11 = ty * tx;
    return [
      u00 * w00 + u01 * w01 + u10 * w10 + u11 * w11,
      v00 * w00 + v01 * w01 + v10 * w10 + v11 * w11,
    ];
  }

  private spawn() {
    const b = this.map.getBounds();
    const s = Math.max(-79.5, b.getSouth());
    const n = Math.min(89.5, b.getNorth());
    if (n <= s) return null;
    const w = b.getWest();
    const e = b.getEast();
    for (let tries = 0; tries < 20; tries++) {
      const lat = s + Math.random() * (n - s);
      const lon = w + Math.random() * (e - w);
      if (this.sample(lat, lon)) {
        return { lat, lon, age: Math.floor(Math.random() * 20), max: 55 + Math.floor(Math.random() * 65) };
      }
    }
    return null;
  }

  private clearCanvas() {
    const size = this.map.getSize();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(size.x * this.dpr));
    const ph = Math.max(1, Math.round(size.y * this.dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
  }

  private onViewChange() {
    this.clearCanvas();
    this.parts = [];
  }

  private scheduleLoop() {
    if (this.raf) return;
    const tick = () => {
      if (!this.hasData || !this.playing || document.hidden) {
        this.raf = 0;
        return;
      }
      this.frame();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopLoop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private frame() {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const size = this.map.getSize();
    const expectedW = Math.max(1, Math.round(size.x * this.dpr));
    const expectedH = Math.max(1, Math.round(size.y * this.dpr));
    if (this.canvas.width !== expectedW || this.canvas.height !== expectedH) this.clearCanvas();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Smooth fading trail (Windy-style streaks over clear satellite imagery)
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0, 0, 0, 0.085)";
    ctx.fillRect(0, 0, size.x, size.y);
    ctx.globalCompositeOperation = "source-over";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const targetCount = Math.min(this.maxParticles, Math.max(900, Math.round((size.x * size.y) / 420)));
    while (this.parts.length < targetCount) {
      const p = this.spawn();
      if (!p) break;
      this.parts.push(p);
    }
    if (this.parts.length > targetCount) this.parts.length = targetCount;

    // Scale velocity in screen pixels/frame so particles visibly glide at EVERY zoom level
    // (0.2 m/s ≈ 1.4 px/frame; 1.0 m/s ≈ 5+ px/frame), preserving exact compass direction.
    const pxPerMs = 7.5 * this.speedMult;

    const bucketPaths: Path2D[] = SPEED_BUCKETS.map(() => new Path2D());
    const bucketHas: boolean[] = SPEED_BUCKETS.map(() => false);
    const headPath = new Path2D();
    let hasHeads = false;

    for (let n = 0; n < this.parts.length; n++) {
      const p = this.parts[n];
      const uv = this.sample(p.lat, p.lon);
      if (!uv || p.age > p.max) {
        const s = this.spawn();
        if (s) this.parts[n] = s;
        continue;
      }
      const a = this.map.latLngToContainerPoint([p.lat, p.lon]);
      if (a.x < -12 || a.y < -12 || a.x > size.x + 12 || a.y > size.y + 12) {
        const s = this.spawn();
        if (s) this.parts[n] = s;
        continue;
      }

      // Advance in screen space along real (eastward uo, northward vo) direction:
      // +uo -> +x (east), +vo -> -y (north in Web Mercator).
      const spd = Math.hypot(uv[0], uv[1]);
      // Mild nonlinear speed boost keeps calm gyres visible while preserving fast currents.
      const stepPx = Math.min(9.5, Math.max(0.55, Math.pow(spd, 0.72) * pxPerMs));
      const scale = spd > 1e-5 ? stepPx / spd : 0;
      const dx = uv[0] * scale;
      const dy = -uv[1] * scale;
      const bPt = L.point(a.x + dx, a.y + dy);
      const nextLL = this.map.containerPointToLatLng(bPt);

      // Strict land mask: do not step onto land/missing cells.
      if (!this.sample(nextLL.lat, nextLL.lng)) {
        const s = this.spawn();
        if (s) this.parts[n] = s;
        continue;
      }

      let bi = 0;
      while (bi < SPEED_BUCKETS.length - 1 && spd > SPEED_BUCKETS[bi].max) bi++;
      bucketPaths[bi].moveTo(a.x, a.y);
      bucketPaths[bi].lineTo(bPt.x, bPt.y);
      bucketHas[bi] = true;

      // Crisp bright leading speck for strong currents
      if (spd >= 0.3) {
        headPath.moveTo(bPt.x, bPt.y);
        headPath.lineTo(bPt.x + 0.5, bPt.y + 0.5);
        hasHeads = true;
      }

      p.lat = nextLL.lat;
      p.lon = nextLL.lng;
      p.age++;
    }

    // Draw dark halo behind streaks for contrast over bright coastal reefs/clouds
    ctx.strokeStyle = "rgba(3, 12, 24, 0.35)";
    ctx.lineWidth = 3.2;
    for (let i = 0; i < SPEED_BUCKETS.length; i++) {
      if (bucketHas[i]) ctx.stroke(bucketPaths[i]);
    }

    // Draw bright speed-colored current streaks
    for (let i = 0; i < SPEED_BUCKETS.length; i++) {
      if (!bucketHas[i]) continue;
      ctx.strokeStyle = SPEED_BUCKETS[i].color;
      ctx.lineWidth = SPEED_BUCKETS[i].width;
      ctx.stroke(bucketPaths[i]);
    }

    if (hasHeads) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
      ctx.lineWidth = 1.6;
      ctx.stroke(headPath);
    }
  }

  dispose() {
    this.stopLoop();
    document.removeEventListener("visibilitychange", this.onVis);
    this.map.off("move zoom resize", this.onViewChange, this);
    this.canvas.remove();
  }
}

const bboxToLeaflet = (b: BoundingBox): L.LatLngBoundsExpression => [
  [b.lat_min, b.lon_min],
  [b.lat_max, b.lon_max],
];

export const OceanMap: React.FC<Props> = ({
  grid,
  vectors,
  globalCurrents = null,
  animPlaying = true,
  animSpeed = 1,
  observations,
  palette,
  range,
  unit,
  tool,
  point,
  selection,
  onPoint,
  onSelection,
  view,
  preview = false,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const heatRef = useRef<HeatCanvas | null>(null);
  const particleRef = useRef<ParticleCanvas | null>(null);
  const obsGroupRef = useRef<L.LayerGroup | null>(null);
  const selGroupRef = useRef<L.LayerGroup | null>(null);
  const pointMarkerRef = useRef<L.Marker | null>(null);

  const toolRef = useRef(tool);
  const onPointRef = useRef(onPoint);
  const onSelectionRef = useRef(onSelection);
  toolRef.current = tool;
  onPointRef.current = onPoint;
  onSelectionRef.current = onSelection;

  /* ---- map creation ---- */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const map = L.map(host, {
      center: [-6, 76],
      zoom: 4,
      minZoom: 2,
      maxZoom: 18,
      worldCopyJump: true,
      zoomControl: false,
      zoomAnimation: false,
      preferCanvas: true,
      attributionControl: true,
      dragging: !preview,
      scrollWheelZoom: !preview,
      doubleClickZoom: !preview,
      boxZoom: false,
      keyboard: !preview,
      touchZoom: !preview,
    });
    // Official Esri World Imagery service (ArcGIS Online item 10df2279f9684e4a9f6a7f08febac2a9)
    L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      attribution: "Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community",
      maxNativeZoom: 18,
      maxZoom: 18,
    }).addTo(map);
    const labels = map.createPane("labelsPane");
    labels.style.zIndex = "350";
    labels.style.pointerEvents = "none";
    L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", {
      pane: "labelsPane",
      opacity: 0.85,
      maxNativeZoom: 18,
      maxZoom: 18,
    }).addTo(map);

    if (!preview) {
      L.control.zoom({ position: "bottomleft" }).addTo(map);
      L.control.scale({ position: "bottomleft", imperial: false }).addTo(map);
    }

    heatRef.current = new HeatCanvas(map);
    particleRef.current = new ParticleCanvas(map);
    obsGroupRef.current = L.layerGroup().addTo(map);
    selGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    map.fitBounds([[-40, 30], [27, 123]], { animate: false });

    map.on("click", (e: L.LeafletMouseEvent) => {
      if (toolRef.current === "point" && !preview) {
        onPointRef.current(Number(e.latlng.lat.toFixed(3)), Number(e.latlng.lng.toFixed(3)));
      }
    });

    /* Rectangle drawing: pointer events so mouse, pen and touch all work. */
    let startLL: L.LatLng | null = null;
    let startPx: { x: number; y: number } | null = null;
    let rubber: L.Rectangle | null = null;
    let dragging = false;

    const onDown = (e: PointerEvent) => {
      if (toolRef.current !== "area" || preview || e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (t.closest(".leaflet-control, .sel-handle") || t.classList.contains("sel-rect")) return;
      e.preventDefault();
      e.stopPropagation();
      startPx = { x: e.clientX, y: e.clientY };
      startLL = map.mouseEventToLatLng(e as unknown as MouseEvent);
      dragging = false;
    };
    const onMove = (e: PointerEvent) => {
      if (!startLL || !startPx) return;
      if (!dragging && Math.hypot(e.clientX - startPx.x, e.clientY - startPx.y) >= 5) {
        dragging = true;
        rubber = L.rectangle(L.latLngBounds(startLL, startLL), {
          color: "#00C9D8",
          weight: 2,
          dashArray: "6 4",
          fillColor: "#00C9D8",
          fillOpacity: 0.18,
          interactive: false,
        }).addTo(map);
      }
      if (dragging && rubber) {
        rubber.setBounds(L.latLngBounds(startLL, map.mouseEventToLatLng(e as unknown as MouseEvent)));
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!startLL) return;
      const end = map.mouseEventToLatLng(e as unknown as MouseEvent);
      const a = startLL;
      const wasDrag = dragging;
      startLL = null;
      startPx = null;
      dragging = false;
      if (rubber) {
        rubber.remove();
        rubber = null;
      }
      if (!wasDrag) return;
      const box = clampBbox({
        lat_min: Math.min(a.lat, end.lat),
        lat_max: Math.max(a.lat, end.lat),
        lon_min: Math.min(a.lng, end.lng),
        lon_max: Math.max(a.lng, end.lng),
      });
      if (box.lat_max - box.lat_min >= 0.25 && box.lon_max - box.lon_min >= 0.25) onSelectionRef.current(box);
    };
    const container = map.getContainer();
    container.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(host);

    return () => {
      ro.disconnect();
      container.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      heatRef.current?.dispose();
      particleRef.current?.dispose();
      heatRef.current = null;
      particleRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [preview]);

  /* ---- tool: pan vs draw cursor ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || preview) return;
    const c = map.getContainer();
    if (tool === "area") {
      map.dragging.disable();
      c.style.cursor = "crosshair";
      c.style.touchAction = "none";
    } else {
      map.dragging.enable();
      c.style.cursor = tool === "point" ? "crosshair" : "grab";
      c.style.touchAction = "";
    }
  }, [tool, preview]);

  /* ---- heat layer ---- */
  useEffect(() => {
    heatRef.current?.set(grid, palette, range[0], range[1]);
  }, [grid, palette, range]);

  /* ---- current streamlines (global Copernicus hourly grid or regional vectors) ---- */
  useEffect(() => {
    const pc = particleRef.current;
    if (!pc) return;
    if (globalCurrents) {
      pc.setGlobalGrid(globalCurrents);
    } else if (grid && vectors && vectors.length) {
      pc.setField(vectors);
    } else {
      pc.setGlobalGrid(null);
    }
  }, [globalCurrents, grid, vectors]);

  useEffect(() => {
    particleRef.current?.setPlayback(animPlaying, animSpeed);
  }, [animPlaying, animSpeed]);

  /* ---- ARGO observations ---- */
  useEffect(() => {
    const g = obsGroupRef.current;
    if (!g) return;
    g.clearLayers();
    (observations ?? []).forEach((o) => {
      const col = colorFor(palette, o.value, range[0], range[1]);
      L.circleMarker([o.lat, o.lon], { radius: 4.5, color: "#071827", weight: 1, fillColor: col, fillOpacity: 0.95 })
        .bindPopup(
          `<b>${o.value} ${unit}</b><br/>${o.lat.toFixed(2)}°, ${o.lon.toFixed(2)}°` +
            (o.pres_dbar !== undefined ? `<br/>Pressure ${o.pres_dbar} dbar` : "") +
            (o.time ? `<br/>${o.time.replace("T", " ")}` : "") +
            (o.platform ? `<br/>Float ${o.platform}` : "")
        )
        .addTo(g);
    });
  }, [observations, palette, range, unit]);

  /* ---- selected point marker ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    pointMarkerRef.current?.remove();
    pointMarkerRef.current = null;
    if (!point) return;
    pointMarkerRef.current = L.marker([point.lat, point.lon], {
      interactive: false,
      icon: L.divIcon({ className: "point-pin", iconSize: [22, 22], iconAnchor: [11, 11] }),
      zIndexOffset: 900,
    }).addTo(map);
  }, [point]);

  /* ---- selection rectangle with draggable corner handles ---- */
  useEffect(() => {
    const map = mapRef.current;
    const group = selGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    if (!selection) return;

    const rect = L.rectangle(bboxToLeaflet(selection), {
      color: "#00C9D8",
      weight: 2,
      fillColor: "#00C9D8",
      fillOpacity: 0.16,
      className: "sel-rect",
      interactive: !preview,
    }).addTo(group);

    if (preview) return;

    type Corner = { name: "nw" | "ne" | "se" | "sw"; opp: "se" | "sw" | "nw" | "ne" };
    const corners: Corner[] = [
      { name: "nw", opp: "se" },
      { name: "ne", opp: "sw" },
      { name: "se", opp: "nw" },
      { name: "sw", opp: "ne" },
    ];
    const cornerLL = (b: L.LatLngBounds, n: Corner["name"]): L.LatLng =>
      n === "nw" ? b.getNorthWest() : n === "ne" ? b.getNorthEast() : n === "se" ? b.getSouthEast() : b.getSouthWest();

    const handles = new Map<Corner["name"], L.Marker>();
    const placeHandles = (b: L.LatLngBounds, skip?: Corner["name"]) => {
      corners.forEach((c) => {
        if (c.name !== skip) handles.get(c.name)?.setLatLng(cornerLL(b, c.name));
      });
    };
    const emit = (b: L.LatLngBounds) => {
      const box = clampBbox({ lat_min: b.getSouth(), lat_max: b.getNorth(), lon_min: b.getWest(), lon_max: b.getEast() });
      if (box.lat_max - box.lat_min >= 0.25 && box.lon_max - box.lon_min >= 0.25) onSelectionRef.current(box);
    };

    const b0 = rect.getBounds();
    corners.forEach((c) => {
      const m = L.marker(cornerLL(b0, c.name), {
        draggable: true,
        zIndexOffset: 1000,
        icon: L.divIcon({ className: `sel-handle sel-handle-${c.name}`, iconSize: [14, 14], iconAnchor: [7, 7] }),
      }).addTo(group);
      handles.set(c.name, m);
      m.on("drag", () => {
        const opp = cornerLL(rect.getBounds(), c.opp);
        const nb = L.latLngBounds(m.getLatLng(), opp);
        rect.setBounds(nb);
        placeHandles(nb, c.name);
      });
      m.on("dragend", () => emit(rect.getBounds()));
    });

    /* Move the whole box (Select Area tool). */
    rect.on("mousedown", (e: L.LeafletMouseEvent) => {
      if (toolRef.current !== "area") return;
      L.DomEvent.stop(e.originalEvent);
      const start = e.latlng;
      const orig = rect.getBounds();
      const move = (ev: L.LeafletMouseEvent) => {
        const dLat = ev.latlng.lat - start.lat;
        const dLng = ev.latlng.lng - start.lng;
        const nb = L.latLngBounds(
          [orig.getSouth() + dLat, orig.getWest() + dLng],
          [orig.getNorth() + dLat, orig.getEast() + dLng]
        );
        rect.setBounds(nb);
        placeHandles(nb);
      };
      const up = () => {
        map.off("mousemove", move);
        map.off("mouseup", up);
        emit(rect.getBounds());
      };
      map.on("mousemove", move);
      map.on("mouseup", up);
    });
  }, [selection, preview]);

  /* ---- programmatic view changes (search, presets, analysis preview) ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !view) return;
    if (view.kind === "bounds") {
      map.fitBounds(bboxToLeaflet(view.bbox), { padding: [40, 40], maxZoom: 7, animate: !preview });
    } else {
      map.flyTo([view.lat, view.lon], view.zoom, { duration: 0.8 });
    }
  }, [view, preview]);

  return <div ref={hostRef} className="absolute inset-0 bg-primary-bg" data-testid="ocean-map" />;
};
