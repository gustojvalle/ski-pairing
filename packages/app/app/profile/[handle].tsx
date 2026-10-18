import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  DISCIPLINE_LABEL,
  PLATFORM_LABEL,
  SKILL_LABEL,
  contactUrl,
  reportReasonSchema,
  type ReportReason,
} from '@ski/shared';
import {
  Avatar,
  Button,
  Choice,
  ErrorState,
  Field,
  Header,
  LoadingList,
  Notice,
  Screen,
  Separator,
  Sheet,
  Tag,
  Text,
} from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useBlock, usePublicProfile, useReport } from '../../lib/queries';
import { HIT, spacing } from '../../theme';

const REASON_LABEL: Record<ReportReason, string> = {
  harassment: 'Harassment',
  no_show: 'Did not show up',
  unsafe_behaviour: 'Unsafe on the hill',
  spam: 'Spam',
  impersonation: 'Impersonation',
  other: 'Something else',
};

const reasonOptions = reportReasonSchema.options.map((value) => ({
  value,
  label: REASON_LABEL[value],
}));

export default function PublicProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ handle?: string }>();
  const handle = typeof params.handle === 'string' ? params.handle : undefined;

  const query = usePublicProfile(handle);
  const block = useBlock();
  const report = useReport();

  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<ReportReason>('no_show');
  const [details, setDetails] = useState('');
  const [sent, setSent] = useState(false);

  if (query.isPending) {
    return (
      <Screen scroll>
        <Header title="Profile" onBack={() => router.back()} />
        <LoadingList rows={3} />
      </Screen>
    );
  }

  if (query.isError) {
    return (
      <Screen scroll>
        <Header title="Profile" onBack={() => router.back()} />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }

  const profile = query.data;
  const socials = profile.socials ?? [];

  return (
    <Screen scroll>
      <Header
        title={profile.displayName}
        subtitle={`@${profile.handle}`}
        onBack={() => router.back()}
      />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.lg }}>
        <Avatar name={profile.displayName} uri={profile.avatarUrl} size={56} />
        <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Tag label={DISCIPLINE_LABEL[profile.discipline]} />
          <Tag label={SKILL_LABEL[profile.skillLevel]} />
          {profile.homeCountry ? <Tag label={profile.homeCountry} /> : null}
        </View>
      </View>

      {profile.bio ? <Text variant="body">{profile.bio}</Text> : null}

      <Text variant="caption" tone="faint">
        On the app since {formatDate(profile.createdAt)}
      </Text>

      <Separator />

      <View style={{ gap: spacing.sm }}>
        <Text variant="title">Contacts</Text>
        {socials.length === 0 ? (
          <Text variant="body" tone="muted">
            Contacts appear here on the morning of a meet-up you are both going to, and stay
            visible until a day after it ends.
          </Text>
        ) : (
          <View>
            {socials.map((social, index) => {
              const url = contactUrl(social);
              return (
                <View key={`${social.platform}-${social.handle}`}>
                  {index > 0 ? <Separator /> : null}
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`${PLATFORM_LABEL[social.platform]}: ${social.handle}`}
                    disabled={!url}
                    onPress={() => {
                      if (url) void Linking.openURL(url);
                    }}
                    style={({ pressed }) => ({
                      minHeight: HIT,
                      justifyContent: 'center',
                      paddingVertical: spacing.md,
                      gap: 2,
                      opacity: pressed ? 0.6 : 1,
                    })}
                  >
                    <Text variant="label" tone="muted">
                      {PLATFORM_LABEL[social.platform]}
                    </Text>
                    <Text variant="body" tone={url ? 'accent' : 'default'}>
                      {social.handle}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}
      </View>

      <Separator />

      <View style={{ gap: spacing.sm }}>
        {block.isSuccess ? (
          <Notice message={`You have blocked @${profile.handle}.`} />
        ) : (
          <Button
            label="Block this person"
            variant="danger"
            loading={block.isPending}
            onPress={() => block.mutate({ profileId: profile.id })}
          />
        )}
        {block.isError ? <Notice message={errorMessage(block.error)} tone="danger" /> : null}
        <Button label="Report" variant="quiet" onPress={() => setReporting(true)} />
        <Text variant="caption" tone="faint">
          Blocking hides their meet-ups from you and yours from them. Reports go to a human.
        </Text>
      </View>

      <Sheet visible={reporting} title={`Report @${profile.handle}`} onClose={() => setReporting(false)}>
        {sent ? (
          <Notice message="Thanks. Somebody will look at this." />
        ) : (
          <>
            <Choice label="What happened?" options={reasonOptions} value={reason} onChange={setReason} />
            <Field
              label="Anything else we should know"
              value={details}
              onChangeText={setDetails}
              multiline
              maxLength={2000}
              hint="Optional."
            />
            {report.isError ? <Notice message={errorMessage(report.error)} tone="danger" /> : null}
            <Button
              label="Send the report"
              loading={report.isPending}
              onPress={() =>
                report.mutate(
                  {
                    subjectProfileId: profile.id,
                    reason,
                    ...(details.trim().length > 0 ? { details } : {}),
                  },
                  { onSuccess: () => setSent(true) },
                )
              }
            />
          </>
        )}
      </Sheet>
    </Screen>
  );
}
