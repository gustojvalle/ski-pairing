import { useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';
import MapView, { Circle, Marker, PROVIDER_DEFAULT, type Region } from 'react-native-maps';
import { colors, radii } from '../../theme';
import { deltaForRadius, type EventsMapProps } from './types';

/**
 * Native map. Same props as the web build; the caller cannot tell them apart.
 */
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
  const mapRef = useRef<MapView | null>(null);
  const applied = useRef<string>('');

  const region = useMemo<Region>(() => {
    const { latitudeDelta, longitudeDelta } = deltaForRadius(center.lat, radiusM);
    return { latitude: center.lat, longitude: center.lng, latitudeDelta, longitudeDelta };
  }, [center.lat, center.lng, radiusM]);

  useEffect(() => {
    const signature = `${center.lat.toFixed(4)},${center.lng.toFixed(4)},${radiusM}`;
    if (applied.current === signature) return;
    applied.current = signature;
    mapRef.current?.animateToRegion(region, 350);
  }, [center.lat, center.lng, radiusM, region]);

  return (
    <View style={{ flex: 1, overflow: 'hidden', backgroundColor: palette.bgRaised }}>
      <MapView
        ref={mapRef}
        provider={PROVIDER_DEFAULT}
        style={{ flex: 1 }}
        initialRegion={region}
        userInterfaceStyle={scheme}
        showsUserLocation
        showsPointsOfInterests={false}
        toolbarEnabled={false}
        onRegionChangeComplete={(next) => {
          if (!onRegionChange) return;
          // Half the visible latitude span, in metres.
          onRegionChange({
            lat: next.latitude,
            lng: next.longitude,
            radiusM: Math.round(Math.max(1000, (next.latitudeDelta * 111_320) / 2)),
          });
        }}
      >
        <Circle
          center={{ latitude: center.lat, longitude: center.lng }}
          radius={radiusM}
          strokeColor={palette.fgFaint}
          strokeWidth={1}
        />

        {resorts.map((resort) => (
          <Marker
            key={`resort-${resort.id}`}
            identifier={`resort-${resort.id}`}
            coordinate={{ latitude: resort.lat, longitude: resort.lng }}
            title={resort.name}
            tracksViewChanges={false}
            onPress={() => onSelectResort?.(resort)}
          >
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: radii.pill,
                borderWidth: 2,
                borderColor: palette.fgMuted,
                opacity: 0.55,
              }}
            />
          </Marker>
        ))}

        {events.map((event) => (
          <Marker
            key={`event-${event.id}`}
            identifier={`event-${event.id}`}
            coordinate={{ latitude: event.pin.lat, longitude: event.pin.lng }}
            title={event.title}
            tracksViewChanges={false}
            onPress={() => onSelectEvent(event)}
          >
            <View
              style={{
                width: event.viewerIsMember ? 18 : 14,
                height: event.viewerIsMember ? 18 : 14,
                borderRadius: radii.pill,
                backgroundColor: event.viewerIsMember ? palette.accent : palette.fg,
                borderWidth: 3,
                borderColor: palette.bg,
              }}
            />
          </Marker>
        ))}
      </MapView>
    </View>
  );
}

export type { EventsMapProps };
