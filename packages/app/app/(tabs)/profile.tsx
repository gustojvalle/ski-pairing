import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DISCIPLINE_LABEL, PLATFORM_LABEL, SKILL_LABEL, type ResortStay } from '@ski/shared';
import {
  Avatar,
  Button,
  EmptyState,
  ErrorState,
  Header,
  LoadingList,
  Notice,
  Screen,
  Separator,
  Tag,
  Text,
} from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDate } from '../../lib/format';
import { useBlocks, useDeleteStay, useMe, useSocials, useStays, useUnblock, useUpdateStay } from '../../lib/queries';
import { HIT, spacing } from '../../theme';

export default function ProfileScreen() {
  const router = useRouter();
  const { signOut } = useAuth();
  const me = useMe();
  const socials = useSocials();
  const stays = useStays();
  const blocks = useBlocks();
  const updateStay = useUpdateStay();
  const deleteStay = useDeleteStay();
  const unblock = useUnblock();
  const [forgetState, setForgetState] = useState<'idle' | 'busy' | 'done' | string>('idle');

  const profile = me.data;

  return (
    <Screen scroll edges={['top']}>
      {me.isPending ? (
        <LoadingList rows={3} />
      ) : me.isError ? (
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      ) : !profile ? (
        <EmptyState
          title="Your profile is not set up yet."
          actionLabel="Set it up"
          onAction={() => router.push('/(onboarding)/profile')}
        />
      ) : (
        <>
          <Header title={profile.displayName} subtitle={`@${profile.handle}`} />

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.lg }}>
            <Avatar name={profile.displayName} uri={profile.avatarUrl} size={56} />
            <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              <Tag label={DISCIPLINE_LABEL[profile.discipline]} />
              <Tag label={SKILL_LABEL[profile.skillLevel]} />
              {profile.homeCountry ? <Tag label={profile.homeCountry} /> : null}
            </View>
          </View>

          {profile.bio ? <Text variant="body">{profile.bio}</Text> : null}

          <Button
            label="Edit profile"
            variant="secondary"
            onPress={() => router.push('/settings/profile')}
          />

          <Section title="Contacts">
            <Text variant="caption" tone="faint">
              Shown only to people you have joined a meet-up with, and only from the morning of
              that meet-up until a day after it ends.
            </Text>
            {socials.isPending ? (
              <LoadingList rows={2} />
            ) : socials.isError ? (
              <ErrorState error={socials.error} onRetry={() => void socials.refetch()} />
            ) : (socials.data?.length ?? 0) === 0 ? (
              <EmptyState
                title="No contact handles yet."
                body="You need at least one to join a meet-up."
              />
            ) : (
              <View>
                {socials.data?.map((social, index) => (
                  <View key={`${social.platform}-${social.handle}`}>
                    {index > 0 ? <Separator /> : null}
                    <View style={{ paddingVertical: spacing.md, gap: 2 }}>
                      <Text variant="label" tone="muted">
                        {PLATFORM_LABEL[social.platform]}
                      </Text>
                      <Text variant="body">{social.handle}</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
            <Button
              label="Edit contacts"
              variant="secondary"
              onPress={() => router.push('/settings/contacts')}
            />
          </Section>

          <Section title="Trips">
            {stays.isPending ? (
              <LoadingList rows={2} />
            ) : stays.isError ? (
              <ErrorState error={stays.error} onRetry={() => void stays.refetch()} />
            ) : (stays.data?.length ?? 0) === 0 ? (
              <EmptyState
                title="No trips planned."
                body="Adding one lets people at the same resort find you."
              />
            ) : (
              <View>
                {stays.data?.map((stay: ResortStay, index) => (
                  <View key={stay.id}>
                    {index > 0 ? <Separator /> : null}
                    <View style={{ paddingVertical: spacing.md, gap: spacing.sm }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Open the ${stay.resort.name} trip`}
                        onPress={() => router.push(`/trips/${stay.id}`)}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: spacing.sm,
                          opacity: pressed ? 0.6 : 1,
                        })}
                      >
                        <Text variant="subtitle" style={{ flex: 1 }}>
                          {stay.resort.name}
                        </Text>
                        {stay.isCurrent ? <Tag label="Now" accent /> : null}
                      </Pressable>
                      <Text variant="body" tone="muted">
                        {formatDate(`${stay.startsOn}T12:00:00Z`)} – {formatDate(`${stay.endsOn}T12:00:00Z`)}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
                        <Pressable
                          accessibilityRole="switch"
                          accessibilityState={{ checked: stay.visibility === 'public' }}
                          disabled={updateStay.isPending}
                          onPress={() =>
                            updateStay.mutate({
                              id: stay.id,
                              visibility: stay.visibility === 'public' ? 'private' : 'public',
                            })
                          }
                          style={({ pressed }) => ({
                            minHeight: HIT,
                            justifyContent: 'center',
                            opacity: pressed ? 0.6 : 1,
                          })}
                        >
                          <Text variant="label" tone="accent">
                            {stay.visibility === 'public' ? 'Public — make private' : 'Private — make public'}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={deleteStay.isPending}
                          onPress={() => deleteStay.mutate(stay.id)}
                          style={({ pressed }) => ({
                            minHeight: HIT,
                            justifyContent: 'center',
                            opacity: pressed ? 0.6 : 1,
                          })}
                        >
                          <Text variant="label" tone="muted">
                            Delete
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            )}
            <Button label="Add a trip" variant="secondary" onPress={() => router.push('/trips/new')} />
          </Section>

          <Section title="Blocked">
            {blocks.isPending ? (
              <LoadingList rows={1} />
            ) : blocks.isError ? (
              <ErrorState error={blocks.error} onRetry={() => void blocks.refetch()} />
            ) : (blocks.data?.length ?? 0) === 0 ? (
              <Text variant="body" tone="muted">
                Nobody. Blocking someone hides their meet-ups from you and yours from them.
              </Text>
            ) : (
              <View>
                {blocks.data?.map((person, index) => (
                  <View key={person.id}>
                    {index > 0 ? <Separator /> : null}
                    <View
                      style={{
                        paddingVertical: spacing.md,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: spacing.md,
                      }}
                    >
                      <Text variant="body" style={{ flex: 1 }}>
                        {person.displayName} · @{person.handle}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => unblock.mutate(person.id)}
                        style={({ pressed }) => ({
                          minHeight: HIT,
                          justifyContent: 'center',
                          opacity: pressed ? 0.6 : 1,
                        })}
                      >
                        <Text variant="label" tone="accent">
                          Unblock
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </Section>

          <Section title="Privacy">
            {typeof forgetState === 'string' && forgetState !== 'idle' && forgetState !== 'busy' && forgetState !== 'done' ? (
              <Notice message={forgetState} tone="danger" />
            ) : null}
            {forgetState === 'done' ? (
              <Notice message="Your last known position has been deleted." />
            ) : null}
            <Button
              label="Forget my last known position"
              variant="secondary"
              loading={forgetState === 'busy'}
              onPress={() => {
                setForgetState('busy');
                api
                  .forgetLocation()
                  .then(() => setForgetState('done'))
                  .catch((e: unknown) => setForgetState(errorMessage(e)));
              }}
            />
            <Text variant="caption" tone="faint">
              We keep one position, only to answer "is this person at the resort?". Deleting it
              means you will be asked to share again next time you RSVP.
            </Text>
          </Section>

          <Button label="Sign out" variant="danger" onPress={() => void signOut()} />
        </>
      )}
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.md, marginTop: spacing.lg }}>
      <Separator />
      <Text variant="title">{title}</Text>
      {children}
    </View>
  );
}
