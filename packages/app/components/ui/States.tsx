import { View } from 'react-native';
import { radii, spacing, useTheme } from '../../theme';
import { errorMessage } from '../../lib/api';
import { Button } from './Button';
import { Text } from './Text';

/** Skeleton rows. Deliberately not a spinner that can hang forever. */
export function LoadingList({ rows = 3 }: { rows?: number }) {
  const t = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading" style={{ gap: spacing.lg }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ gap: spacing.sm, paddingVertical: spacing.sm }}>
          <View
            style={{
              height: 14,
              width: `${62 + ((i * 11) % 24)}%`,
              borderRadius: radii.sm,
              backgroundColor: t.colors.bgRaised,
            }}
          />
          <View
            style={{
              height: 12,
              width: `${34 + ((i * 7) % 18)}%`,
              borderRadius: radii.sm,
              backgroundColor: t.colors.bgRaised,
            }}
          />
        </View>
      ))}
    </View>
  );
}

export function EmptyState({
  title,
  body,
  actionLabel,
  onAction,
}: {
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={{ paddingVertical: spacing.xxl, gap: spacing.sm, alignItems: 'flex-start' }}>
      <Text variant="subtitle">{title}</Text>
      {body ? (
        <Text variant="body" tone="muted">
          {body}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} variant="secondary" block={false} onPress={onAction} style={{ marginTop: spacing.sm }} />
      ) : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <View style={{ paddingVertical: spacing.xxl, gap: spacing.sm, alignItems: 'flex-start' }}>
      <Text variant="subtitle">That did not load.</Text>
      <Text variant="body" tone="muted">
        {errorMessage(error)}
      </Text>
      {onRetry ? (
        <Button label="Try again" variant="secondary" block={false} onPress={onRetry} style={{ marginTop: spacing.sm }} />
      ) : null}
    </View>
  );
}

/**
 * Inline message. Quiet by design -- an error the user can act on should read
 * like a sentence, not an alarm.
 */
export function Notice({
  message,
  tone = 'neutral',
  actionLabel,
  onAction,
}: {
  message: string;
  tone?: 'neutral' | 'danger' | 'accent';
  actionLabel?: string;
  onAction?: () => void;
}) {
  const t = useTheme();
  const background = {
    neutral: t.colors.bgRaised,
    danger: t.colors.dangerSoft,
    accent: t.colors.accentSoft,
  }[tone];

  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: background,
        borderRadius: radii.md,
        padding: spacing.md,
        gap: spacing.sm,
      }}
    >
      <Text variant="body" tone={tone === 'danger' ? 'danger' : 'default'}>
        {message}
      </Text>
      {actionLabel && onAction ? (
        <Button label={actionLabel} variant="secondary" block={false} onPress={onAction} />
      ) : null}
    </View>
  );
}
