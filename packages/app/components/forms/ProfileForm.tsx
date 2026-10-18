import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  DISCIPLINE_LABEL,
  SKILL_LABEL,
  createProfileSchema,
  disciplineSchema,
  skillLevelSchema,
  type Discipline,
  type MyProfile,
  type SkillLevel,
} from '@ski/shared';
import { ApiError, errorMessage } from '../../lib/api';
import { useCreateProfile, useUpdateProfile } from '../../lib/queries';
import { spacing } from '../../theme';
import { Button, Choice, Field, Notice, Text } from '../ui';

const disciplineOptions = disciplineSchema.options.map((value) => ({
  value,
  label: DISCIPLINE_LABEL[value],
}));

const skillOptions = skillLevelSchema.options.map((value) => ({
  value,
  label: SKILL_LABEL[value],
}));

type FieldErrors = Partial<Record<'handle' | 'displayName' | 'bio', string>>;

/**
 * Shared by onboarding and by profile editing. Validation runs through
 * `createProfileSchema` from @ski/shared, so the client and the server agree
 * on what "valid" means.
 */
export function ProfileForm({
  initial,
  submitLabel,
  onDone,
}: {
  initial: MyProfile | null;
  submitLabel: string;
  onDone: () => void;
}) {
  const editing = initial !== null;
  const create = useCreateProfile();
  const update = useUpdateProfile();
  const mutation = editing ? update : create;

  const [handle, setHandle] = useState(initial?.handle ?? '');
  const [displayName, setDisplayName] = useState(initial?.displayName ?? '');
  const [discipline, setDiscipline] = useState<Discipline>(initial?.discipline ?? 'both');
  const [skillLevel, setSkillLevel] = useState<SkillLevel>(initial?.skillLevel ?? 'intermediate');
  const [bio, setBio] = useState(initial?.bio ?? '');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const draft = useMemo(
    () => ({
      handle,
      displayName,
      discipline,
      skillLevel,
      ...(bio.trim().length > 0 ? { bio } : {}),
    }),
    [handle, displayName, discipline, skillLevel, bio],
  );

  const submit = () => {
    setFormError(null);
    const parsed = createProfileSchema.safeParse(draft);
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'handle' || key === 'displayName' || key === 'bio') {
          next[key] ??= issue.message;
        }
      }
      setFieldErrors(next);
      if (Object.keys(next).length === 0) setFormError('Check the form and try again.');
      return;
    }
    setFieldErrors({});

    mutation.mutate(parsed.data, {
      onSuccess: () => onDone(),
      onError: (error) => {
        if (error instanceof ApiError) {
          if (error.code === 'handle_taken') {
            setFieldErrors({ handle: error.humanMessage });
            return;
          }
          const detailed: FieldErrors = {};
          for (const key of ['handle', 'displayName', 'bio'] as const) {
            const message = error.fieldError(key);
            if (message) detailed[key] = message;
          }
          if (Object.keys(detailed).length > 0) {
            setFieldErrors(detailed);
            return;
          }
        }
        setFormError(errorMessage(error));
      },
    });
  };

  return (
    <View style={{ gap: spacing.xl }}>
      <View style={{ gap: spacing.lg }}>
        <Field
          label="Username"
          value={handle}
          onChangeText={setHandle}
          placeholder="powdermitten"
          autoCapitalize="none"
          autoComplete="username"
          maxLength={24}
          hint="3–24 lowercase letters, numbers or underscores. People find you by this."
          error={fieldErrors.handle}
        />
        <Field
          label="Display name"
          value={displayName}
          onChangeText={setDisplayName}
          placeholder="Alex"
          autoCapitalize="words"
          maxLength={60}
          error={fieldErrors.displayName}
        />
      </View>

      <Choice
        label="What do you ride?"
        options={disciplineOptions}
        value={discipline}
        onChange={setDiscipline}
      />

      <Choice
        label="How do you rate yourself?"
        options={skillOptions}
        value={skillLevel}
        onChange={setSkillLevel}
        hint="Hosts use this to set a range for their meet-ups. Be honest rather than modest."
      />

      <Field
        label="A line about you"
        value={bio}
        onChangeText={setBio}
        placeholder="Groomers in the morning, long lunch, one more lap."
        multiline
        maxLength={500}
        hint="Optional."
        error={fieldErrors.bio}
      />

      {formError ? <Notice message={formError} tone="danger" /> : null}

      <View style={{ gap: spacing.sm }}>
        <Button label={submitLabel} loading={mutation.isPending} onPress={submit} />
        <Text variant="caption" tone="faint">
          Your username, name, level and bio are public. Nothing else is.
        </Text>
      </View>
    </View>
  );
}
