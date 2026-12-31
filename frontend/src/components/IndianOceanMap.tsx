import React, { useEffect, useRef } from "react";
import L from "leaflet";

interface PointItem {
  lat: number;
  lon: number;
  value?: number;
  anomaly_score?: number;
  time?: string;
  label?: string;
}

interface BBox {
  lon_min: number;
  lon_max: number;
  lat_min: number;
  lat_max: number;
}

interface Props {
  bbox: BBox;
  points?: PointItem[];
  pointColor?: string;
  height?: string;
  fullBleed?: boolean;
  showBbox?: boolean;
  selectionMode?: boolean;
  onSelectLocation?: (lat: number, lon: number) => void;
  onSelectBbox?: (bbox: BBox) => void;
}

export const IndianOceanMap: React.FC<Props> = ({
  bbox,
  points = [],
  pointColor = "#22d3ee",
  height = "340px",
  fullBleed = false,
  showBbox = true,
  selectionMode = false,
  onSelectLocation,
  onSelectBbox,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectLocation);
  const onSelectBboxRef = useRef(onSelectBbox);
  const selectionModeRef = useRef(selectionMode);
  onSelectRef.current = onSelectLocation;
  onSelectBboxRef.current = onSelectBbox;
  selectionModeRef.current = selectionMode;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [-10, 72],
      zoom: 4,
      minZoom: 2,
      maxZoom: 18,
      worldCopyJump: true,
      zoomControl: !fullBleed,
    });
    // Official Esri World Imagery service (ArcGIS Online item 10df2279f9684e4a9f6a7f08febac2a9)
    L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      attribution: "Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community",
      maxNativeZoom: 18,
      maxZoom: 18,
    }).addTo(map);
    L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", {
      opacity: 0.85,
      maxNativeZoom: 18,
      maxZoom: 18,
    }).addTo(map);
    const group = L.layerGroup().addTo(map);

    const container = map.getContainer();
    let dragStartLatLng: L.LatLng | null = null;
    let dragStartPx: { x: number; y: number } | null = null;
    let isDraggingBox = false;
    let previewRect: L.Rectangle | null = null;

    const onPointerDown = (e: PointerEvent) => {
      if (!selectionModeRef.current || e.button !== 0) return;
      // Ignore clicks on Leaflet controls/popups
      if ((e.target as HTMLElement)?.closest(".leaflet-control, .leaflet-popup")) return;
      e.preventDefault();
      e.stopPropagation();
      dragStartPx = { x: e.clientX, y: e.clientY };
      dragStartLatLng = map.mouseEventToLatLng(e as unknown as MouseEvent);
      isDraggingBox = false;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!selectionModeRef.current || !dragStartLatLng || !dragStartPx) return;
      const dx = Math.abs(e.clientX - dragStartPx.x);
      const dy = Math.abs(e.clientY - dragStartPx.y);
      if (!isDraggingBox && (dx >= 6 || dy >= 6)) {
        isDraggingBox = true;
        previewRect = L.rectangle(L.latLngBounds(dragStartLatLng, dragStartLatLng), {
          color: "#00C9D8",
          weight: 2,
          dashArray: "6 4",
          fillOpacity: 0.18,
        }).addTo(map);
      }
      if (isDraggingBox && previewRect) {
        const cur = map.mouseEventToLatLng(e as unknown as MouseEvent);
        previewRect.setBounds(L.latLngBounds(dragStartLatLng, cur));
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragStartLatLng) return;
      const endLatLng = map.mouseEventToLatLng(e as unknown as MouseEvent);
      if (previewRect) {
        previewRect.remove();
        previewRect = null;
      }
      if (isDraggingBox) {
        const latMin = Number(Math.min(dragStartLatLng.lat, endLatLng.lat).toFixed(2));
        const latMax = Number(Math.max(dragStartLatLng.lat, endLatLng.lat).toFixed(2));
        const lonMin = Number(Math.min(dragStartLatLng.lng, endLatLng.lng).toFixed(2));
        const lonMax = Number(Math.max(dragStartLatLng.lng, endLatLng.lng).toFixed(2));
        if (Math.abs(latMax - latMin) >= 0.1 && Math.abs(lonMax - lonMin) >= 0.1) {
          onSelectBboxRef.current?.({
            lat_min: latMin,
            lat_max: latMax,
            lon_min: lonMin,
            lon_max: lonMax,
          });
        }
      } else if (selectionModeRef.current) {
        onSelectRef.current?.(Number(endLatLng.lat.toFixed(2)), Number(endLatLng.lng.toFixed(2)));
      }
      dragStartLatLng = null;
      dragStartPx = null;
      isDraggingBox = false;
    };

    container.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    mapRef.current = map;
    layerRef.current = group;

    return () => {
      container.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      map.remove();
      mapRef.current = null;
    };
  }, [fullBleed]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (selectionMode) {
      map.dragging.disable();
      map.getContainer().style.cursor = "crosshair";
    } else {
      map.dragging.enable();
      map.getContainer().style.cursor = "";
    }
  }, [selectionMode]);

  useEffect(() => {
    const group = layerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    const bounds: L.LatLngBoundsExpression = [
      [bbox.lat_min, bbox.lon_min],
      [bbox.lat_max, bbox.lon_max],
    ];
    if (showBbox) {
      L.rectangle(bounds, {
        color: "#00C9D8",
        weight: 2,
        fillOpacity: 0.08,
      }).addTo(group);
    }

    points.slice(0, 600).forEach((pt) => {
      const marker = L.circleMarker([pt.lat, pt.lon], {
        radius: pt.anomaly_score ? 5 : 3.5,
        color: pointColor,
        fillColor: pointColor,
        fillOpacity: 0.78,
        weight: 1,
      });
      const lines = [
        `Lat: ${pt.lat}°, Lon: ${pt.lon}°`,
        pt.value !== undefined ? `Value: ${pt.value}` : "",
        pt.anomaly_score !== undefined ? `Anomaly Score: ${pt.anomaly_score}` : "",
        pt.time ? `Time: ${pt.time}` : "",
      ].filter(Boolean);
      marker.bindPopup(lines.join("<br/>"));
      marker.addTo(group);
    });

    if (showBbox) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 6 });
    }
  }, [bbox, points, pointColor, showBbox]);

  return (
    <div
      ref={containerRef}
      style={fullBleed ? { height: "100%", width: "100%" } : { height, width: "100%" }}
      className={fullBleed ? "w-full h-full" : "border border-sky-900/60 rounded-xl"}
    />
  );
};
