import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  DISCIPLINE_LABEL,
  SKILL_LABEL,
  createEventSchema,
  disciplineSchema,
  skillLevelSchema,
  visibilitySchema,
  type Discipline,
  type Resort,
  type ResortPresence,
  type SkillLevel,
  type Visibility,
} from '@ski/shared';
import { ResortPicker } from '../../components/ResortPicker';
import {
  Button,
  Choice,
  Field,
  Header,
  Notice,
  Screen,
  Separator,
  Text,
} from '../../components/ui';
import { ApiError, errorMessage } from '../../lib/api';
import { formatDistance, toDateInput, toIsoDateTime, toTimeInput } from '../../lib/format';
import { pushLocation } from '../../lib/location';
import { useCreateEvent, useResortPresence } from '../../lib/queries';
import { spacing } from '../../theme';

const disciplineOptions = disciplineSchema.options.map((value) => ({
  value,
  label: DISCIPLINE_LABEL[value],
}));
const skillOptions = skillLevelSchema.options.map((value) => ({
  value,
  label: SKILL_LABEL[value],
}));
const visibilityOptions = visibilitySchema.options.map((value) => ({
  value,
  label: value === 'public' ? 'Anyone can see it' : 'Only people with the link',
}));
const capacityOptions = ['2', '3', '4', '6', '8', '12', '20'].map((value) => ({
  value,
  label: value,
}));

type Key =
  | 'resortId'
  | 'title'
  | 'description'
  | 'startsAt'
  | 'endsAt'
  | 'capacity'
  | 'meetingPoint'
  | 'meetingPointLng';

export default function NewEventScreen() {
  const router = useRouter();
  const create = useCreateEvent();

  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000);

  const [resort, setResort] = useState<Resort | null>(null);
  // Meet-ups can only be posted by someone in the resort's area. Ask up front
  // rather than letting people fill in the whole form and then refusing it.
  const presence = useResortPresence(resort?.id);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [discipline, setDiscipline] = useState<Discipline>('both');
  const [skillMin, setSkillMin] = useState<SkillLevel>('first_timer');
  const [skillMax, setSkillMax] = useState<SkillLevel>('expert');
  const [date, setDate] = useState(toDateInput(tomorrow));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('13:00');
  const [capacity, setCapacity] = useState('4');
  const [visibility, setVisibility] = useState<Visibility>('public');
  const [meetingPoint, setMeetingPoint] = useState('');
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const submit = () => {
    setFormError(null);
    const startsAt = toIsoDateTime(date, startTime);
    const endsAt = toIsoDateTime(date, endTime);

    if (!resort) {
      setErrors({ resortId: 'Pick a resort.' });
      return;
    }
    if (!startsAt || !endsAt) {
      setErrors({ startsAt: 'Use a date like 2026-02-14 and a time like 09:00.' });
      return;
    }

    const draft = {
      resortId: resort.id,
      title,
      ...(description.trim().length > 0 ? { description } : {}),
      discipline,
      skillMin,
      skillMax,
      startsAt,
      endsAt,
      capacity: Number(capacity),
      visibility,
      meetingPoint,
      ...(pin ? { meetingPointLat: pin.lat, meetingPointLng: pin.lng } : {}),
    };

    const parsed = createEventSchema.safeParse(draft);
    if (!parsed.success) {
      const next: Partial<Record<Key, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === 'string') next[key as Key] ??= issue.message;
      }
      setErrors(next);
      if (Object.keys(next).length === 0) setFormError('Check the form and try again.');
      return;
    }

    setErrors({});
    create.mutate(parsed.data, {
      onSuccess: (event) => router.replace(`/events/${event.id}`),
      onError: (error) => {
        if (error instanceof ApiError && error.details) {
          const next: Partial<Record<Key, string>> = {};
          for (const [path, messages] of Object.entries(error.details)) {
            const key = path.split('.')[0];
            if (key && messages[0]) next[key as Key] ??= messages[0];
          }
          if (Object.keys(next).length > 0) {
            setErrors(next);
            return;
          }
        }
        setFormError(errorMessage(error));
      },
    });
  };

  return (
    <Screen scroll>
      <Header
        title="Host a meet-up"
        subtitle="A time, a place to meet, and how many people you want."
        onBack={() => router.back()}
      />

      <ResortPicker selected={resort} onSelect={setResort} />
      {errors.resortId ? (
        <Text variant="caption" tone="danger">
          {errors.resortId}
        </Text>
      ) : null}
      {resort ? <HostFenceNotice resort={resort} presence={presence.data} /> : null}

      <Separator />

      <Field
        label="Title"
        value={title}
        onChangeText={setTitle}
        placeholder="Morning laps off the Grands Montets"
        maxLength={80}
        error={errors.title}
      />

      <Field
        label="Description"
        value={description}
        onChangeText={setDescription}
        placeholder="What the day looks like, what pace, when we stop for lunch."
        multiline
        maxLength={1000}
        hint="Optional."
        error={errors.description}
      />

      <Choice label="Discipline" options={disciplineOptions} value={discipline} onChange={setDiscipline} />
      <Choice label="Lowest level welcome" options={skillOptions} value={skillMin} onChange={setSkillMin} />
      <Choice label="Highest level welcome" options={skillOptions} value={skillMax} onChange={setSkillMax} />

      <Separator />

      <Field
        label="Date"
        value={date}
        onChangeText={setDate}
        placeholder="YYYY-MM-DD"
        autoCapitalize="none"
        hint={`Today is ${toDateInput(now)}.`}
        error={errors.startsAt}
      />
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Field
          label="Starts"
          value={startTime}
          onChangeText={setStartTime}
          placeholder="09:00"
          autoCapitalize="none"
          style={{ flex: 1 }}
        />
        <Field
          label="Ends"
          value={endTime}
          onChangeText={setEndTime}
          placeholder={toTimeInput(new Date(now.getTime() + 3_600_000))}
          autoCapitalize="none"
          error={errors.endsAt}
          style={{ flex: 1 }}
        />
      </View>

      <Choice label="How many people" options={capacityOptions} value={capacity} onChange={setCapacity} />
      {errors.capacity ? (
        <Text variant="caption" tone="danger">
          {errors.capacity}
        </Text>
      ) : null}

      <Choice label="Who can see it" options={visibilityOptions} value={visibility} onChange={setVisibility} />

      <Separator />

      <Field
        label="Meeting point"
        value={meetingPoint}
        onChangeText={setMeetingPoint}
        placeholder="Bottom of the Bochard gondola, skier's left"
        maxLength={200}
        error={errors.meetingPoint}
        hint="Only people who joined see this, and only from the morning of the event."
      />

      <View style={{ gap: spacing.sm }}>
        <Button
          label={pin ? 'Replace the map pin with where I am now' : 'Drop a map pin where I am now'}
          variant="secondary"
          loading={pinBusy}
          onPress={() => {
            setPinBusy(true);
            void pushLocation({ ask: true })
              .then((fix) => {
                if (fix) setPin({ lat: fix.lat, lng: fix.lng });
              })
              .finally(() => setPinBusy(false));
          }}
        />
        {pin ? (
          <View style={{ gap: spacing.xs }}>
            <Text variant="caption" tone="muted">
              Pin: {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
            </Text>
            <Button label="Remove the pin" variant="quiet" block={false} onPress={() => setPin(null)} />
          </View>
        ) : (
          <Text variant="caption" tone="faint">
            Optional. The exact pin is released on the same schedule as the meeting point text.
          </Text>
        )}
        {errors.meetingPointLng ? (
          <Text variant="caption" tone="danger">
            {errors.meetingPointLng}
          </Text>
        ) : null}
      </View>

      {formError ? <Notice message={formError} tone="danger" /> : null}

      <Button
        label="Create the meet-up"
        loading={create.isPending}
        disabled={presence.data ? !presence.data.canHostHere : false}
        onPress={submit}
      />
    </Screen>
  );
}

/**
 * The host geofence, explained where the decision is made. It exists because
 * meet-ups posted from the other side of the world are spam, not plans -- so
 * the message says that, rather than just refusing.
 */
function HostFenceNotice({
  resort,
  presence,
}: {
  resort: Resort;
  presence: ResortPresence | undefined;
}) {
  const [asking, setAsking] = useState(false);

  if (!presence) return null;
  if (presence.canHostHere) {
    return (
      <Text variant="caption" tone="faint">
        You are in the area, so you can post here.
      </Text>
    );
  }

  const away = formatDistance(presence.distanceM);
  return (
    <Notice
      tone="danger"
      message={
        presence.hasFix && presence.isFresh
          ? `You are ${away ?? 'too far'} from ${resort.name}. ` +
            'Meet-ups can only be posted from the surrounding area, which keeps the map ' +
            'to plans people can actually turn up for.'
          : `We need your location to post a meet-up at ${resort.name}. ` +
            'It is only ever used to check you are in the area — nobody else sees it.'
      }
      actionLabel={asking ? undefined : 'Share my location'}
      onAction={() => {
        setAsking(true);
        void pushLocation({ ask: true }).finally(() => setAsking(false));
      }}
    />
  );
}
