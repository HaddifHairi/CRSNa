import React, { useEffect, useId, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { onPages, requestApi } from '../app-endpoints.mjs';

export function FleetMap({ nodes, action }) {
  const heading = useId();
  const surface = useRef(null);
  const markers = useRef(new Map());
  const [counts, setCounts] = useState(null);
  const [tilesAvailable, setTilesAvailable] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    async function refreshCounts() {
      try {
        const response = await requestApi('/api/staff/node-scans', { signal: controller.signal });
        if (!response.ok) throw new Error('Scan counts unavailable');
        setCounts(await response.json());
      } catch (error) {
        if (error.name !== 'AbortError') setCounts(null);
      }
    }
    refreshCounts();
    const timer = setInterval(refreshCounts, 5000);
    window.addEventListener('focus', refreshCounts);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', refreshCounts);
    };
  }, []);

  useEffect(() => {
    const map = L.map(surface.current, { scrollWheelZoom: false });
    map.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).on('tileerror', () => setTilesAvailable(false))
      .on('tileload', () => setTilesAvailable(true))
      .addTo(map);
    const points = nodes.map(node => [node.lat, node.lng]);
    map.fitBounds(points, { padding: [30, 34], maxZoom: 15 });
    const activeMarkers = markers.current;
    nodes.forEach((node, index) => {
      const icon = L.divIcon({ className: 'fleet-pin', html: String(index + 1), iconSize: [30, 30] });
      const marker = L.marker([node.lat, node.lng], { icon, alt: node.site }).addTo(map);
      const tooltip = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = node.site;
      const id = document.createElement('div');
      id.textContent = node.id;
      const count = document.createElement('div');
      tooltip.append(name, id, count);
      marker.bindTooltip(tooltip, { direction: 'top', offset: [0, -15] });
      marker.on('click', () => marker.openTooltip());
      activeMarkers.set(node.id, { count, element: marker.getElement(), node });
    });
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(surface.current);
    return () => { resize.disconnect(); map.remove(); activeMarkers.clear(); };
  }, [nodes]);

  useEffect(() => {
    for (const [id, { count, element, node }] of markers.current) {
      const total = counts?.[id] ?? 0;
      const unit = onPages ? 'visit' : 'scan';
      const label = counts ? total.toLocaleString() + ' ' + unit + (total === 1 ? '' : 's')
        : onPages ? 'Visit count unavailable' : 'Scan count unavailable';
      count.textContent = label;
      element?.setAttribute('aria-label', node.site + ', ' + id + ', ' + label);
    }
  }, [counts, nodes]);

  return <section className="fleet-map-section" aria-labelledby={heading}>
    <header className="map-heading"><h2 id={heading}>Node map</h2>{action}</header>
    <div className="fleet-map" ref={surface} role="region" aria-label="Map of CRSNa nodes around Ganesha, Bandung" />
    {!tilesAvailable && <p className="fleet-map-message">Street map unavailable</p>}
  </section>;
}
