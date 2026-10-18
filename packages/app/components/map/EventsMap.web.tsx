import 'leaflet/dist/leaflet.css';
import './map.web.css';

import * as L from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { View } from 'react-native';
import { colors } from '../../theme';
import { distanceM, zoomForRadius, type EventsMapProps, type LatLng } from './types';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/**
 * Pins are drawn as divIcons rather than image markers: no bundled assets to
 * go missing, and the colours come straight from the theme. The markup is
 * built here from theme values only -- no user-supplied text ever reaches it.
 */
function eventIcon(accent: string, ring: string, going: boolean): L.DivIcon {
  const size = going ? 18 : 14;
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html:
      `<div style="width:${size}px;height:${size}px;border-radius:${size}px;` +
      `background:${accent};box-shadow:0 0 0 3px ${ring};"></div>`,
  });
}

function resortIcon(line: string, fg: string): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [10, 10],
    iconAnchor: [5, 5],
    html:
      `<div style="width:10px;height:10px;border-radius:10px;` +
      `background:transparent;border:2px solid ${fg};opacity:0.55;box-shadow:0 0 0 2px ${line};"></div>`,
  });
}

/** Keeps the leaflet view in sync with the `center`/`radiusM` props. */
function Recenter({ center, radiusM }: { center: LatLng; radiusM: number }) {
  const map = useMap();
  const applied = useRef<string>('');

  useEffect(() => {
    const signature = `${center.lat.toFixed(4)},${center.lng.toFixed(4)},${radiusM}`;
    if (applied.current === signature) return;
    applied.current = signature;
    map.setView([center.lat, center.lng], zoomForRadius(center.lat, radiusM), {
      animate: true,
    });
  }, [map, center.lat, center.lng, radiusM]);

  // Leaflet measures its container on mount; inside a flex layout that can be
  // a beat too early.
  useEffect(() => {
    const id = setTimeout(() => map.invalidateSize(), 0);
    return () => clearTimeout(id);
  }, [map]);

  return null;
}

function RegionWatcher({ onRegionChange }: { onRegionChange?: EventsMapProps['onRegionChange'] }) {
  const map = useMapEvents({
    moveend: () => {
      if (!onRegionChange) return;
      const c = map.getCenter();
      const ne = map.getBounds().getNorthEast();
      onRegionChange({
        lat: c.lat,
        lng: c.lng,
        radiusM: Math.round(
          Math.max(1000, distanceM({ lat: c.lat, lng: c.lng }, { lat: ne.lat, lng: ne.lng })),
        ),
      });
    },
  });
  return null;
}

export default function EventsMap({
  center,
  radiusM,
  events,
  resorts,
  onSelectEvent,
  onSelectResort,
  onRegionChange,
  scheme = 'light',
}: EventsMapProps) {
  const palette = colors[scheme];

  const icons = useMemo(
    () => ({
      going: eventIcon(palette.accent, palette.bg, true),
      open: eventIcon(palette.fg, palette.bg, false),
      resort: resortIcon(palette.bg, palette.fgMuted),
    }),
    [palette.accent, palette.bg, palette.fg, palette.fgMuted],
  );

  return (
    <View style={{ flex: 1, overflow: 'hidden', backgroundColor: palette.bgRaised }}>
      <MapContainer
        center={[center.lat, center.lng]}
        zoom={zoomForRadius(center.lat, radiusM)}
        scrollWheelZoom
        attributionControl
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      >
        <TileLayer
          url={TILE_URL}
          attribution={TILE_ATTRIBUTION}
          maxZoom={18}
          className={scheme === 'dark' ? 'ski-tiles-dark' : 'ski-tiles-light'}
        />
        <Recenter center={center} radiusM={radiusM} />
        <RegionWatcher onRegionChange={onRegionChange} />

        <Circle
          center={[center.lat, center.lng]}
          radius={radiusM}
          pathOptions={{ color: palette.fgFaint, weight: 1, fill: false, dashArray: '3 5' }}
        />

        {resorts.map((resort) => (
          <Marker
            key={`resort-${resort.id}`}
            position={[resort.lat, resort.lng]}
            icon={icons.resort}
            title={resort.name}
            eventHandlers={{ click: () => onSelectResort?.(resort) }}
          />
        ))}

        {events.map((event) => (
          <Marker
            key={`event-${event.id}`}
            position={[event.pin.lat, event.pin.lng]}
            icon={event.viewerIsMember ? icons.going : icons.open}
            title={event.title}
            eventHandlers={{ click: () => onSelectEvent(event) }}
          />
        ))}
      </MapContainer>
    </View>
  );
}

export type { EventsMapProps };
