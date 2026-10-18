import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { createStaySchema, visibilitySchema, type Resort, type Visibility } from '@ski/shared';
import { ResortPicker } from '../../components/ResortPicker';
import { Button, Choice, Field, Header, Notice, Screen, Separator, Text } from '../../components/ui';
import { ApiError, errorMessage } from '../../lib/api';
import { toDateInput } from '../../lib/format';
import { useCreateStay } from '../../lib/queries';
import { spacing } from '../../theme';

const visibilityOptions = visibilitySchema.options.map((value) => ({
  value,
  label: value === 'public' ? 'Visible to others' : 'Just for me',
}));

export default function NewTripScreen() {
  const router = useRouter();
  const create = useCreateStay();

  const today = new Date();
  const [resort, setResort] = useState<Resort | null>(null);
  const [startsOn, setStartsOn] = useState(toDateInput(today));
  const [endsOn, setEndsOn] = useState(toDateInput(new Date(today.getTime() + 5 * 86_400_000)));
  const [visibility, setVisibility] = useState<Visibility>('public');
  const [errors, setErrors] = useState<Partial<Record<'resortId' | 'startsOn' | 'endsOn', string>>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const submit = () => {
    setFormError(null);
    if (!resort) {
      setErrors({ resortId: 'Pick a resort.' });
      return;
    }

    const parsed = createStaySchema.safeParse({
      resortId: resort.id,
      startsOn: startsOn.trim(),
      endsOn: endsOn.trim(),
      visibility,
    });

    if (!parsed.success) {
      const next: Partial<Record<'resortId' | 'startsOn' | 'endsOn', string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'resortId' || key === 'startsOn' || key === 'endsOn') next[key] ??= issue.message;
      }
      setErrors(next);
      if (Object.keys(next).length === 0) setFormError('Check the dates and try again.');
      return;
    }

    setErrors({});
    create.mutate(parsed.data, {
      onSuccess: () => router.back(),
      onError: (error) => {
        if (error instanceof ApiError) {
          const start = error.fieldError('startsOn');
          const end = error.fieldError('endsOn');
          if (start || end) {
            setErrors({ ...(start ? { startsOn: start } : {}), ...(end ? { endsOn: end } : {}) });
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
        title="Add a trip"
        subtitle="When you are at a resort, so people there can find you."
        onBack={() => router.back()}
      />

      <ResortPicker selected={resort} onSelect={setResort} />
      {errors.resortId ? (
        <Text variant="caption" tone="danger">
          {errors.resortId}
        </Text>
      ) : null}

      <Separator />

      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Field
          label="First day"
          value={startsOn}
          onChangeText={setStartsOn}
          placeholder="YYYY-MM-DD"
          autoCapitalize="none"
          error={errors.startsOn}
          style={{ flex: 1 }}
        />
        <Field
          label="Last day"
          value={endsOn}
          onChangeText={setEndsOn}
          placeholder="YYYY-MM-DD"
          autoCapitalize="none"
          error={errors.endsOn}
          style={{ flex: 1 }}
        />
      </View>

      <Choice
        label="Who can see this trip"
        options={visibilityOptions}
        value={visibility}
        onChange={setVisibility}
        hint="A private trip is never shown to anyone else. You can switch it later."
      />

      {formError ? <Notice message={formError} tone="danger" /> : null}

      <Button label="Save the trip" loading={create.isPending} onPress={submit} />
    </Screen>
  );
}
