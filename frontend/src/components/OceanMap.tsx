import React, { useEffect, useRef } from "react";
import L from "leaflet";
import type { BoundingBox } from "../api/client";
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
/* Animated current streamlines driven by the real u/v vector field.    */
/* ------------------------------------------------------------------ */
class ParticleCanvas {
  private canvas: HTMLCanvasElement;
  private raf = 0;
  private lats: number[] = [];
  private lons: number[] = [];
  private U: number[][] = [];
  private V: number[][] = [];
  private active = false;
  private parts: { lat: number; lon: number; age: number; max: number }[] = [];
  private readonly count = 900;

  constructor(private map: L.Map) {
    this.canvas = document.createElement("canvas");
    const s = this.canvas.style;
    s.position = "absolute";
    s.top = "0";
    s.left = "0";
    s.width = "100%";
    s.height = "100%";
    s.zIndex = "450";
    s.pointerEvents = "none";
    map.getContainer().appendChild(this.canvas);
    map.on("move zoom resize", this.reset, this);
  }

  setField(vectors: VectorPoint[] | null) {
    if (!vectors || vectors.length < 4) {
      this.stop();
      return;
    }
    this.lats = Array.from(new Set(vectors.map((v) => v.lat))).sort((a, b) => a - b);
    this.lons = Array.from(new Set(vectors.map((v) => v.lon))).sort((a, b) => a - b);
    const li = new Map(this.lats.map((v, i) => [v, i]));
    const lj = new Map(this.lons.map((v, i) => [v, i]));
    this.U = this.lats.map(() => this.lons.map(() => NaN));
    this.V = this.lats.map(() => this.lons.map(() => NaN));
    for (const v of vectors) {
      const i = li.get(v.lat)!;
      const j = lj.get(v.lon)!;
      this.U[i][j] = v.u;
      this.V[i][j] = v.v;
    }
    this.parts = [];
    this.start();
  }

  private sample(lat: number, lon: number): [number, number] | null {
    const { lats, lons } = this;
    if (lat < lats[0] || lat > lats[lats.length - 1] || lon < lons[0] || lon > lons[lons.length - 1]) return null;
    let i = 0;
    while (i < lats.length - 2 && lat > lats[i + 1]) i++;
    let j = 0;
    while (j < lons.length - 2 && lon > lons[j + 1]) j++;
    const ty = (lat - lats[i]) / (lats[i + 1] - lats[i] || 1);
    const tx = (lon - lons[j]) / (lons[j + 1] - lons[j] || 1);
    let u = 0;
    let v = 0;
    let ws = 0;
    const cells: [number, number, number][] = [
      [i, j, (1 - ty) * (1 - tx)],
      [i, j + 1, (1 - ty) * tx],
      [i + 1, j, ty * (1 - tx)],
      [i + 1, j + 1, ty * tx],
    ];
    for (const [a, b, w] of cells) {
      const uu = this.U[a][b];
      if (!Number.isNaN(uu) && w > 0) {
        u += uu * w;
        v += this.V[a][b] * w;
        ws += w;
      }
    }
    if (ws < 0.5) return null; // too close to land / missing data
    return [u / ws, v / ws];
  }

  private spawn() {
    const b = this.map.getBounds();
    for (let tries = 0; tries < 12; tries++) {
      const lat = b.getSouth() + Math.random() * (b.getNorth() - b.getSouth());
      const lon = b.getWest() + Math.random() * (b.getEast() - b.getWest());
      if (this.sample(lat, lon)) return { lat, lon, age: 0, max: 60 + Math.random() * 80 };
    }
    return null;
  }

  private reset() {
    const size = this.map.getSize();
    if (this.canvas.width !== size.x || this.canvas.height !== size.y) {
      this.canvas.width = size.x;
      this.canvas.height = size.y;
    }
    this.canvas.getContext("2d")?.clearRect(0, 0, size.x, size.y);
  }

  private start() {
    this.active = true;
    this.reset();
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this.active) return;
      this.frame();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.reset();
    this.parts = [];
  }

  private frame() {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const size = this.map.getSize();
    if (this.canvas.width !== size.x) this.reset();
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,0.07)";
    ctx.fillRect(0, 0, size.x, size.y);
    ctx.globalCompositeOperation = "source-over";
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath();
    while (this.parts.length < this.count) {
      const p = this.spawn();
      if (!p) break;
      this.parts.push(p);
    }
    const k = 2.4; // pixels per frame per (m/s)
    for (let n = 0; n < this.parts.length; n++) {
      const p = this.parts[n];
      const uv = this.sample(p.lat, p.lon);
      const a = this.map.latLngToContainerPoint([p.lat, p.lon]);
      if (!uv || p.age > p.max || a.x < 0 || a.y < 0 || a.x > size.x || a.y > size.y) {
        const s = this.spawn();
        if (s) this.parts[n] = s;
        continue;
      }
      const b = L.point(a.x + uv[0] * k, a.y - uv[1] * k);
      const ll = this.map.containerPointToLatLng(b);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      p.lat = ll.lat;
      p.lon = ll.lng;
      p.age++;
    }
    ctx.stroke();
  }

  dispose() {
    this.stop();
    this.map.off("move zoom resize", this.reset, this);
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
      minZoom: 3,
      maxZoom: 9,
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
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
      attribution: "Tiles &copy; Esri, HERE, Garmin, OpenStreetMap contributors",
      maxZoom: 16,
    }).addTo(map);
    const labels = map.createPane("labelsPane");
    labels.style.zIndex = "350";
    labels.style.pointerEvents = "none";
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
      pane: "labelsPane",
      maxZoom: 16,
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

  /* ---- current streamlines ---- */
  useEffect(() => {
    particleRef.current?.setField(grid && vectors && vectors.length ? vectors : null);
  }, [grid, vectors]);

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
