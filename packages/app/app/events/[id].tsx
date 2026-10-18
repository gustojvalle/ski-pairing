import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  DISCIPLINE_LABEL,
  HUMAN_ERROR,
  type ApiErrorCode,
  type EventDetail,
  type JoinEventInput,
} from '@ski/shared';
import {
  Avatar,
  Button,
  ErrorState,
  Header,
  LoadingList,
  Notice,
  Screen,
  Separator,
  Tag,
  Text,
} from '../../components/ui';
import { ApiError, errorMessage } from '../../lib/api';
import { formatDistance, formatSkillRange, formatSpots, formatWindow } from '../../lib/format';
import { pushLocation } from '../../lib/location';
import { useCancelEvent, useEvent, useJoinEvent, useLeaveEvent } from '../../lib/queries';
import { HIT, spacing } from '../../theme';

/** Copy for the failures the join button can actually produce. */
const JOIN_COPY: Partial<Record<ApiErrorCode, string>> = {
  event_full: 'Someone took the last spot while you were deciding.',
  event_closed: 'This meet-up is closed — it was cancelled or it has already finished.',
  not_at_resort:
    "You are too far from the resort to RSVP. Join once you have arrived.",
  location_required:
    'We need your location to check you are at the resort. Nobody else ever sees it.',
  contact_required: 'Add at least one way for people to reach you before joining.',
  profile_required: 'Finish setting up your profile before joining.',
};

export default function EventDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === 'string' ? params.id : undefined;

  const query = useEvent(id);
  const join = useJoinEvent(id ?? '');
  const leave = useLeaveEvent(id ?? '');
  const cancel = useCancelEvent(id ?? '');

  const [joinError, setJoinError] = useState<ApiErrorCode | null>(null);
  const [joinMessage, setJoinMessage] = useState<string | null>(null);

  /**
   * Send a fresh fix first, then RSVP. Joining is never optimistic: the last
   * spot can be taken between render and response, so we re-render from the
   * server's answer.
   */
  const attemptJoin = useCallback(
    async (askForLocation: boolean) => {
      setJoinError(null);
      setJoinMessage(null);
      const fix = await pushLocation({ ask: askForLocation });
      const input: JoinEventInput = fix
        ? { lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM, capturedAt: fix.capturedAt }
        : {};

      join.mutate(input, {
        onError: (error) => {
          if (error instanceof ApiError) {
            setJoinError(error.code);
            setJoinMessage(JOIN_COPY[error.code] ?? error.humanMessage ?? HUMAN_ERROR[error.code]);
          } else {
            setJoinMessage(errorMessage(error));
          }
        },
      });
    },
    [join],
  );

  if (!id) {
    return (
      <Screen scroll>
        <Header title="Meet-up" onBack={() => router.back()} />
        <Notice message="That link is missing an event id." tone="danger" />
      </Screen>
    );
  }

  if (query.isPending) {
    return (
      <Screen scroll>
        <Header title="Meet-up" onBack={() => router.back()} />
        <LoadingList rows={4} />
      </Screen>
    );
  }

  if (query.isError) {
    return (
      <Screen scroll>
        <Header title="Meet-up" onBack={() => router.back()} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }

  const event: EventDetail = query.data;
  const going = event.viewerIsMember;
  const joined = event.participants.filter((p) => p.status === 'joined');

  return (
    <Screen scroll>
      <Header
        title={event.title}
        subtitle={`${event.resort.name} · ${formatWindow(event.startsAt, event.endsAt)}`}
        onBack={() => router.back()}
        backLabel="Back"
      />

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {going ? <Tag label="You're going" accent /> : null}
        {event.viewerIsHost ? <Tag label="You're hosting" /> : null}
        <Tag label={DISCIPLINE_LABEL[event.discipline]} />
        <Tag label={formatSkillRange(event.skillMin, event.skillMax)} />
        <Tag label={event.status === 'open' ? formatSpots(event) : event.status === 'cancelled' ? 'Cancelled' : 'Finished'} />
      </View>

      {event.description ? <Text variant="body">{event.description}</Text> : null}

      <Separator />

      <View style={{ gap: spacing.sm }}>
        <Text variant="title">Where you meet</Text>
        {event.meetingPoint ? (
          <>
            <Text variant="body">{event.meetingPoint}</Text>
            {event.meetingPointLat !== null && event.meetingPointLng !== null ? (
              <Text variant="caption" tone="faint">
                {event.meetingPointLat.toFixed(5)}, {event.meetingPointLng.toFixed(5)}
              </Text>
            ) : null}
          </>
        ) : (
          <Text variant="body" tone="muted">
            The meeting point and everyone&apos;s contacts unlock on the morning of the event
            {going ? '.' : ', for people who have joined.'}
          </Text>
        )}
      </View>

      <Separator />

      <View style={{ gap: spacing.sm }}>
        <Text variant="title">Who is going</Text>
        <Text variant="caption" tone="faint">
          {joined.length} of {event.capacity}
        </Text>
        <View>
          {joined.map((participant, index) => (
            <View key={participant.profile.id}>
              {index > 0 ? <Separator /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${participant.profile.displayName}'s profile`}
                onPress={() => router.push(`/profile/${participant.profile.handle}`)}
                style={({ pressed }) => ({
                  minHeight: HIT,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                  paddingVertical: spacing.md,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Avatar
                  name={participant.profile.displayName}
                  uri={participant.profile.avatarUrl}
                  size={36}
                />
                <View style={{ flex: 1 }}>
                  <Text variant="body">{participant.profile.displayName}</Text>
                  <Text variant="caption" tone="faint">
                    @{participant.profile.handle}
                  </Text>
                </View>
                {participant.isHost ? <Tag label="Host" /> : null}
              </Pressable>
            </View>
          ))}
        </View>
      </View>

      <Separator />

      {joinMessage ? (
        <Notice
          message={joinMessage}
          tone="danger"
          actionLabel={
            joinError === 'location_required'
              ? 'Share my location'
              : joinError === 'not_at_resort'
                ? 'Try again'
                : joinError === 'contact_required'
                ? 'Add contacts'
                  : joinError === 'profile_required'
                    ? 'Finish my profile'
                    : joinError === 'event_full' || joinError === 'event_closed'
                      ? 'Refresh'
                      : undefined
          }
          onAction={
            joinError === 'location_required' || joinError === 'not_at_resort'
              ? () => void attemptJoin(true)
              : joinError === 'contact_required'
                ? () => router.push('/settings/contacts')
                : joinError === 'profile_required'
                  ? () => router.push('/settings/profile')
                  : joinError === 'event_full' || joinError === 'event_closed'
                    ? () => void query.refetch()
                    : undefined
          }
        />
      ) : null}

      {going ? (
        <Button
          label={event.viewerIsHost ? "You're hosting this" : 'Leave this meet-up'}
          variant={event.viewerIsHost ? 'secondary' : 'danger'}
          disabled={event.viewerIsHost}
          loading={leave.isPending}
          onPress={() => leave.mutate()}
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          <Button
            label="Join this meet-up"
            loading={join.isPending}
            disabled={event.status !== 'open' || event.spotsLeft <= 0}
            onPress={() => void attemptJoin(true)}
            accessibilityHint="We send your position first so the resort check can pass."
          />
          {event.status === 'open' && !event.canJoin && event.joinBlockedReason ? (
            <Text variant="caption" tone="muted">
              {blockedCopy(event)}
            </Text>
          ) : (
            <Text variant="caption" tone="faint">
              We send your position when you tap join, so the resort check can pass.
            </Text>
          )}
        </View>
      )}

      {leave.isError ? <Notice message={errorMessage(leave.error)} tone="danger" /> : null}

      {event.viewerIsHost && event.status === 'open' ? (
        <View style={{ gap: spacing.sm, marginTop: spacing.lg }}>
          <Separator />
          <Button
            label="Cancel this meet-up"
            variant="danger"
            loading={cancel.isPending}
            onPress={() => cancel.mutate()}
          />
          {cancel.isError ? <Notice message={errorMessage(cancel.error)} tone="danger" /> : null}
          <Text variant="caption" tone="faint">
            Everyone who joined keeps seeing it, marked cancelled.
          </Text>
        </View>
      ) : null}
    </Screen>
  );
}

/**
 * Why the join button will not work yet. `location_required` and
 * `not_at_resort` are deliberately different messages: one asks for a
 * permission, the other says you are in the wrong place, and telling someone
 * to "share your location" when they already have is just confusing.
 */
function blockedCopy(event: EventDetail): string {
  switch (event.joinBlockedReason) {
    case 'full':
      return 'Every spot is taken.';
    case 'closed':
      return 'This one is no longer open.';
    case 'location_required':
      return 'Share your location when you tap join, so we can check you are at the resort.';
    case 'not_at_resort': {
      const away = formatDistance(event.viewerDistanceToResortM);
      return away
        ? `You are about ${away} from ${event.resort.name}. You have to be there to RSVP.`
        : `You have to be at ${event.resort.name} to RSVP.`;
    }
    case 'contact_required':
      return 'Add a contact handle in your profile first.';
    case 'blocked':
      return 'You cannot join this one.';
    case null:
      return '';
  }
}
