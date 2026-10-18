import { useState } from 'react';
import { View } from 'react-native';
import {
  PLATFORM_LABEL,
  socialPlatformSchema,
  socialsPayloadSchema,
  type SocialHandle,
  type SocialPlatform,
} from '@ski/shared';
import { errorMessage } from '../../lib/api';
import { useSaveSocials } from '../../lib/queries';
import { spacing } from '../../theme';
import { Button, Choice, Field, Notice, Separator, Text } from '../ui';

const platformOptions = socialPlatformSchema.options.map((value) => ({
  value,
  label: PLATFORM_LABEL[value],
}));

const placeholderFor: Record<SocialPlatform, string> = {
  instagram: 'yourhandle',
  tiktok: 'yourhandle',
  x: 'yourhandle',
  telegram: 'yourhandle',
  strava: '12345678',
  whatsapp: '+41791234567',
  phone: '+41791234567',
  email: 'you@example.com',
};

interface Draft {
  key: string;
  platform: SocialPlatform;
  handle: string;
}

const MAX = 6;

let counter = 0;
const newDraft = (platform: SocialPlatform = 'instagram'): Draft => ({
  key: `row-${(counter += 1)}`,
  platform,
  handle: '',
});

/** Shared by onboarding and by editing your contacts later. */
export function ContactsForm({
  initial,
  submitLabel,
  onDone,
}: {
  initial: SocialHandle[];
  submitLabel: string;
  onDone: () => void;
}) {
  const save = useSaveSocials();
  const [rows, setRows] = useState<Draft[]>(() =>
    initial.length > 0
      ? initial.map((s) => ({ ...newDraft(s.platform), handle: s.handle }))
      : [newDraft()],
  );
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const patch = (index: number, next: Partial<Draft>) =>
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...next } : row)));

  const submit = () => {
    setFormError(null);
    const payload = {
      socials: rows
        .filter((row) => row.handle.trim().length > 0)
        .map((row) => ({ platform: row.platform, handle: row.handle.trim() })),
    };

    const parsed = socialsPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      const next: Record<number, string> = {};
      for (const issue of parsed.error.issues) {
        const index = issue.path[1];
        if (typeof index === 'number') next[index] ??= issue.message;
      }
      setRowErrors(next);
      if (Object.keys(next).length === 0) {
        setFormError(
          payload.socials.length === 0
            ? 'Add at least one way for people to reach you.'
            : 'Check the handles above and try again.',
        );
      }
      return;
    }

    setRowErrors({});
    save.mutate(parsed.data, {
      onSuccess: () => onDone(),
      onError: (error) => setFormError(errorMessage(error)),
    });
  };

  return (
    <View style={{ gap: spacing.xl }}>
      {rows.map((row, index) => (
        <View key={row.key} style={{ gap: spacing.md }}>
          {index > 0 ? <Separator /> : null}
          <Choice
            options={platformOptions}
            value={row.platform}
            onChange={(platform) => patch(index, { platform })}
          />
          <Field
            label={PLATFORM_LABEL[row.platform]}
            value={row.handle}
            onChangeText={(handle) => patch(index, { handle })}
            placeholder={placeholderFor[row.platform]}
            autoCapitalize="none"
            keyboardType={
              row.platform === 'phone' || row.platform === 'whatsapp'
                ? 'phone-pad'
                : row.platform === 'email'
                  ? 'email-address'
                  : 'default'
            }
            error={rowErrors[index]}
          />
          {rows.length > 1 ? (
            <Button
              label="Remove"
              variant="quiet"
              block={false}
              onPress={() => setRows((prev) => prev.filter((_, i) => i !== index))}
            />
          ) : null}
        </View>
      ))}

      {rows.length < MAX ? (
        <Button
          label="Add another"
          variant="secondary"
          onPress={() => setRows((prev) => [...prev, newDraft()])}
        />
      ) : (
        <Text variant="caption" tone="faint">
          {MAX} is the maximum.
        </Text>
      )}

      {formError ? <Notice message={formError} tone="danger" /> : null}

      <Button label={submitLabel} loading={save.isPending} onPress={submit} />
    </View>
  );
}
