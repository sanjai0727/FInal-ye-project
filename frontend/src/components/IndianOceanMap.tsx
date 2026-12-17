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

interface Props {
  bbox: { lon_min: number; lon_max: number; lat_min: number; lat_max: number };
  points?: PointItem[];
  pointColor?: string;
  height?: string;
  fullBleed?: boolean;
  onSelectLocation?: (lat: number, lon: number) => void;
}

export const IndianOceanMap: React.FC<Props> = ({
  bbox,
  points = [],
  pointColor = "#22d3ee",
  height = "340px",
  fullBleed = false,
  onSelectLocation,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [-10, 72],
      zoom: 4,
      minZoom: 2,
      maxZoom: 10,
      zoomControl: !fullBleed,
    });
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
      attribution: "&copy; Esri, HERE, Garmin, OpenStreetMap",
      maxZoom: 16,
    }).addTo(map);
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 16,
    }).addTo(map);
    const group = L.layerGroup().addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (onSelectRef.current) {
        onSelectRef.current(Number(e.latlng.lat.toFixed(2)), Number(e.latlng.lng.toFixed(2)));
      }
    });
    mapRef.current = map;
    layerRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [fullBleed]);

  useEffect(() => {
    const group = layerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    const bounds: L.LatLngBoundsExpression = [
      [bbox.lat_min, bbox.lon_min],
      [bbox.lat_max, bbox.lon_max],
    ];
    L.rectangle(bounds, {
      color: "#38bdf8",
      weight: 2,
      fillOpacity: 0.08,
    }).addTo(group);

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

    map.fitBounds(bounds, { padding: [20, 20], maxZoom: 6 });
  }, [bbox, points, pointColor]);

  return (
    <div
      ref={containerRef}
      style={fullBleed ? { height: "100%", width: "100%" } : { height, width: "100%" }}
      className={fullBleed ? "w-full h-full" : "border border-sky-900/60 rounded-xl"}
    />
  );
};
