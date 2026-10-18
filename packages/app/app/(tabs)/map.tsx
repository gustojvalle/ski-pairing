import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DISCIPLINE_LABEL, disciplineSchema, type Discipline, type EventCard, type Resort } from '@ski/shared';
import EventsMap from '../../components/map/EventsMap';
import type { MapRegion } from '../../components/map/types';
import { ResortPicker } from '../../components/ResortPicker';
import {
  Button,
  Choice,
  ErrorState,
  Notice,
  Screen,
  Separator,
  Sheet,
  Tag,
  Text,
} from '../../components/ui';
import { formatSpots, formatWindow } from '../../lib/format';
import { currentPermission, pushLocation, type LocationPermission } from '../../lib/location';
import { useEventSearch, useResortSearch } from '../../lib/queries';
import { HIT, spacing, useTheme } from '../../theme';

/** Somewhere snowy, so the first frame is never an empty ocean. */
const FALLBACK_CENTER = { lat: 45.9237, lng: 6.8694 };
const DEFAULT_RADIUS_M = 40_000;
const LOCATION_INTERVAL_MS = 120_000;

type WhenFilter = 'any' | 'today' | 'week';

const whenOptions = [
  { value: 'any' as const, label: 'Anytime' },
  { value: 'today' as const, label: 'Today' },
  { value: 'week' as const, label: 'Next 7 days' },
];

const disciplineOptions = [
  { value: 'all' as const, label: 'All' },
  ...disciplineSchema.options.map((value) => ({ value, label: DISCIPLINE_LABEL[value] })),
];

function windowFor(filter: WhenFilter): { from?: string; to?: string } {
  if (filter === 'any') return {};
  const now = new Date();
  const from = now.toISOString();
  const end = new Date(now);
  if (filter === 'today') end.setHours(23, 59, 59, 0);
  else end.setDate(end.getDate() + 7);
  return { from, to: end.toISOString() };
}

export default function MapScreen() {
  const t = useTheme();
  const router = useRouter();

  const [anchor, setAnchor] = useState(FALLBACK_CENTER);
  const [anchorRadius, setAnchorRadius] = useState(DEFAULT_RADIUS_M);
  const [viewport, setViewport] = useState<MapRegion>({
    ...FALLBACK_CENTER,
    radiusM: DEFAULT_RADIUS_M,
  });
  const [resort, setResort] = useState<Resort | null>(null);
  const [discipline, setDiscipline] = useState<Discipline | 'all'>('all');
  const [when, setWhen] = useState<WhenFilter>('any');
  const [permission, setPermission] = useState<LocationPermission>('unknown');
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState<EventCard | null>(null);

  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchParams = useMemo(
    () => ({
      lat: viewport.lat,
      lng: viewport.lng,
      radiusM: Math.min(500_000, Math.max(1000, Math.round(viewport.radiusM))),
      ...(discipline === 'all' ? {} : { discipline }),
      ...windowFor(when),
      limit: 100,
    }),
    [viewport.lat, viewport.lng, viewport.radiusM, discipline, when],
  );

  const events = useEventSearch(searchParams);
  const resorts = useResortSearch({
    lat: viewport.lat,
    lng: viewport.lng,
    radiusM: Math.min(1_000_000, Math.max(1000, Math.round(viewport.radiusM * 2))),
    limit: 30,
  });

  // Where am I? Asked once on mount, then kept warm on a light interval so a
  // join a few minutes later does not need a cold GPS fix.
  useEffect(() => {
    let cancelled = false;

    const settle = async (ask: boolean) => {
      const fix = await pushLocation({ ask });
      if (cancelled) return;
      const state = await currentPermission();
      if (cancelled) return;
      setPermission(state);
      if (fix) {
        setAnchor({ lat: fix.lat, lng: fix.lng });
        setAnchorRadius(DEFAULT_RADIUS_M);
        setViewport({ lat: fix.lat, lng: fix.lng, radiusM: DEFAULT_RADIUS_M });
      }
    };

    void settle(false);
    const id = setInterval(() => void pushLocation({ ask: false }), LOCATION_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const shareLocation = useCallback(async () => {
    const fix = await pushLocation({ ask: true });
    setPermission(await currentPermission());
    if (fix) {
      setResort(null);
      setAnchor({ lat: fix.lat, lng: fix.lng });
      setAnchorRadius(DEFAULT_RADIUS_M);
      setViewport({ lat: fix.lat, lng: fix.lng, radiusM: DEFAULT_RADIUS_M });
    }
  }, []);

  const onRegionChange = useCallback((region: MapRegion) => {
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => setViewport(region), 400);
  }, []);

  useEffect(
    () => () => {
      if (debounce.current) clearTimeout(debounce.current);
    },
    [],
  );

  const chooseResort = (next: Resort) => {
    setResort(next);
    setPicking(false);
    const radius = Math.max(DEFAULT_RADIUS_M / 2, next.joinRadiusM * 4);
    setAnchor({ lat: next.lat, lng: next.lng });
    setAnchorRadius(radius);
    setViewport({ lat: next.lat, lng: next.lng, radiusM: radius });
  };

  const list = events.data ?? [];

  return (
    <Screen padded={false} edges={['top']}>
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.md, paddingBottom: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Choose a resort"
            onPress={() => setPicking(true)}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: HIT,
              justifyContent: 'center',
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text variant="title" numberOfLines={1}>
              {resort?.name ?? 'Nearby'}
            </Text>
            <Text variant="caption" tone="faint">
              Tap to search a resort
            </Text>
          </Pressable>
          <Button
            label="Host"
            variant="secondary"
            block={false}
            onPress={() => router.push('/events/new')}
          />
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
          <Choice options={disciplineOptions} value={discipline} onChange={setDiscipline} />
          <Choice options={whenOptions} value={when} onChange={setWhen} />
        </View>
      </View>

      <Separator />

      <View style={{ flex: 1 }}>
        <EventsMap
          center={anchor}
          radiusM={anchorRadius}
          events={list}
          resorts={resorts.data ?? []}
          onSelectEvent={setPreview}
          onSelectResort={chooseResort}
          onRegionChange={onRegionChange}
          scheme={t.scheme}
        />
      </View>

      <Separator />

      <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.sm }}>
        {permission !== 'granted' ? (
          <Notice
            message="Share your location so we can confirm you're at the resort when you RSVP. Everything else works without it."
            actionLabel="Share my location"
            onAction={() => void shareLocation()}
          />
        ) : null}

        {events.isError ? (
          <ErrorState error={events.error} onRetry={() => void events.refetch()} />
        ) : events.isPending ? (
          <Text variant="body" tone="muted">
            Looking for meet-ups…
          </Text>
        ) : list.length === 0 ? (
          <Text variant="body" tone="muted">
            Nothing here yet. Pan the map, widen the dates, or host the first one.
          </Text>
        ) : (
          <Text variant="body" tone="muted">
            {list.length} meet-up{list.length === 1 ? '' : 's'} in view. Tap a pin.
          </Text>
        )}
      </View>

      <Sheet visible={picking} title="Which resort?" onClose={() => setPicking(false)}>
        <ResortPicker selected={resort} onSelect={chooseResort} near={viewport} />
      </Sheet>

      <Sheet visible={preview !== null} onClose={() => setPreview(null)}>
        {preview ? (
          <View style={{ gap: spacing.md }}>
            <Text variant="title">{preview.title}</Text>
            <Text variant="body" tone="muted">
              {preview.resort.name} · {formatWindow(preview.startsAt, preview.endsAt)}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {preview.viewerIsMember ? <Tag label="You're going" accent /> : null}
              <Tag label={DISCIPLINE_LABEL[preview.discipline]} />
              <Tag label={formatSpots(preview)} />
            </View>
            <Text variant="caption" tone="faint">
              The pin is near the resort, not the meeting point.
            </Text>
            <Button
              label="Open"
              onPress={() => {
                const id = preview.id;
                setPreview(null);
                router.push(`/events/${id}`);
              }}
            />
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}
