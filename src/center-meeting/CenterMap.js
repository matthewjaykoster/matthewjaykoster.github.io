import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { getVenueColor } from './venuePresentation';

const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

function createVenueIcon(index) {
    const color = getVenueColor(index);

    return L.divIcon({
        className: 'venue-marker-icon',
        html: `<span class="venue-map-pin" style="--pin-color: ${color}"><span>${index + 1}</span></span>`,
        iconSize: [26, 32],
        iconAnchor: [13, 29],
        tooltipAnchor: [0, -24],
    });
}

export default function CenterMap({ center, radiusMiles, venues = [] }) {
    const mapElementRef = useRef(null);
    const mapRef = useRef(null);
    const [tilesLoading, setTilesLoading] = useState(true);

    useEffect(() => {
        const map = L.map(mapElementRef.current, {
            scrollWheelZoom: false,
        }).setView([center.latitude, center.longitude], 13);
        const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: TILE_ATTRIBUTION,
            maxZoom: 19,
        });
        const handleTileLoading = () => setTilesLoading(true);
        const handleTileLoad = () => setTilesLoading(false);

        tileLayer.on('loading', handleTileLoading);
        tileLayer.on('load', handleTileLoad);
        tileLayer.addTo(map);
        mapRef.current = map;

        return () => {
            tileLayer.off('loading', handleTileLoading);
            tileLayer.off('load', handleTileLoad);
            map.remove();
            mapRef.current = null;
        };
    }, []);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) {
            return undefined;
        }

        const overlayLayer = L.layerGroup().addTo(map);
        const radiusCircle = L.circle([center.latitude, center.longitude], {
            radius: radiusMiles * 1609.344,
            color: '#087e8b',
            weight: 2,
            fillColor: '#20a4a8',
            fillOpacity: 0.12,
        }).addTo(overlayLayer);
        const bounds = radiusCircle.getBounds();

        venues.forEach((venue, index) => {
            if (!Number.isFinite(venue.latitude) || !Number.isFinite(venue.longitude)) {
                return;
            }

            const marker = L.marker([venue.latitude, venue.longitude], {
                icon: createVenueIcon(index),
                title: venue.name || `Suggested place ${index + 1}`,
            }).addTo(overlayLayer);
            const label = document.createElement('span');
            label.textContent = venue.name || `Suggested place ${index + 1}`;
            marker.bindTooltip(label, { direction: 'top', offset: [0, -5] });
            bounds.extend([venue.latitude, venue.longitude]);
        });

        map.fitBounds(bounds.pad(0.12), { maxZoom: 14, padding: [20, 20] });

        return () => overlayLayer.remove();
    }, [center.latitude, center.longitude, radiusMiles, venues]);

    return (
        <div ref={mapElementRef} className="leaflet-map" aria-label="Map of the meetup midpoint and suggested venues">
            {tilesLoading && <div className="map-loading" role="status">Loading map tiles…</div>}
        </div>
    );
}