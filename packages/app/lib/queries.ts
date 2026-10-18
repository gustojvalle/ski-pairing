import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import type {
  BlockInput,
  CreateEventInput,
  CreateProfileInput,
  CreateReportInput,
  CreateStayInput,
  EventCard,
  EventDetail,
  JoinEventInput,
  MyProfile,
  PublicProfile,
  Resort,
  ResortPresence,
  ResortStay,
  SocialHandle,
  SocialsInput,
  UpdateProfileInput,
  Visibility,
} from '@ski/shared';
import { ApiError, api, type EventSearchParams, type ResortSearchParams } from './api';

export const qk = {
  me: ['me'] as const,
  socials: ['me', 'socials'] as const,
  stays: ['me', 'stays'] as const,
  blocks: ['blocks'] as const,
  myEvents: (role?: string, when?: string) => ['me', 'events', role ?? 'all', when ?? 'all'] as const,
  events: (params: EventSearchParams) => ['events', params] as const,
  event: (id: string) => ['event', id] as const,
  resorts: (params: ResortSearchParams) => ['resorts', params] as const,
  resort: (idOrSlug: string) => ['resort', idOrSlug] as const,
  resortPresence: (resortId: string) => ['resort', resortId, 'presence'] as const,
  profile: (handle: string) => ['profile', handle] as const,
};

// --- me --------------------------------------------------------------------

export function useMe(enabled = true): UseQueryResult<MyProfile | null> {
  return useQuery({
    queryKey: qk.me,
    enabled,
    retry: (count, error) => !(error instanceof ApiError) && count < 2,
    queryFn: async () => (await api.me()).profile,
  });
}

export function useCreateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateProfileInput) => (await api.createProfile(input)).profile,
    onSuccess: (profile) => {
      qc.setQueryData(qk.me, profile);
      qc.setQueryData(qk.socials, profile.socials);
    },
  });
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateProfileInput) => (await api.updateProfile(input)).profile,
    onSuccess: (profile) => qc.setQueryData(qk.me, profile),
  });
}

export function useSocials(enabled = true): UseQueryResult<SocialHandle[]> {
  return useQuery({
    queryKey: qk.socials,
    enabled,
    queryFn: async () => (await api.socials()).socials,
  });
}

export function useSaveSocials() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: SocialsInput) => (await api.putSocials(input)).socials,
    onSuccess: (socials) => {
      qc.setQueryData(qk.socials, socials);
      qc.setQueryData<MyProfile | null>(qk.me, (prev) => (prev ? { ...prev, socials } : prev));
    },
  });
}

// --- trips -----------------------------------------------------------------

export function useStays(enabled = true): UseQueryResult<ResortStay[]> {
  return useQuery({
    queryKey: qk.stays,
    enabled,
    queryFn: async () => (await api.stays()).stays,
  });
}

export function useCreateStay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateStayInput) => (await api.createStay(input)).stay,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.stays }),
  });
}

export function useUpdateStay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string; visibility: Visibility }) =>
      (await api.updateStay(vars.id, { visibility: vars.visibility })).stay,
    onSuccess: (stay) => {
      qc.setQueryData<ResortStay[]>(qk.stays, (prev) =>
        prev?.map((s) => (s.id === stay.id ? stay : s)),
      );
    },
  });
}

export function useDeleteStay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteStay(id),
    onSuccess: (_r, id) => {
      qc.setQueryData<ResortStay[]>(qk.stays, (prev) => prev?.filter((s) => s.id !== id));
    },
  });
}

// --- events ----------------------------------------------------------------

export function useMyEvents(params: {
  role?: 'hosting' | 'joined';
  when?: 'upcoming' | 'past';
  enabled?: boolean;
}): UseQueryResult<EventCard[]> {
  const { role, when, enabled = true } = params;
  return useQuery({
    queryKey: qk.myEvents(role, when),
    enabled,
    queryFn: async () => (await api.myEvents({ role, when })).events,
  });
}

export function useEventSearch(
  params: EventSearchParams | null,
): UseQueryResult<EventCard[]> {
  return useQuery({
    queryKey: qk.events(params ?? { lat: 0, lng: 0 }),
    enabled: params !== null,
    placeholderData: (prev) => prev,
    queryFn: async () => (await api.events(params as EventSearchParams)).events,
  });
}

export function useEvent(id: string | undefined): UseQueryResult<EventDetail> {
  return useQuery({
    queryKey: qk.event(id ?? ''),
    enabled: Boolean(id),
    queryFn: async () => (await api.event(id as string)).event,
  });
}

export function useCreateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateEventInput) => (await api.createEvent(input)).event,
    onSuccess: (event) => {
      qc.setQueryData(qk.event(event.id), event);
      void qc.invalidateQueries({ queryKey: ['events'] });
      void qc.invalidateQueries({ queryKey: ['me', 'events'] });
    },
  });
}

/**
 * Joining is NOT optimistic: two people can race for the last spot, so the
 * only truthful answer comes from the server's response.
 */
export function useJoinEvent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: JoinEventInput = {}) => (await api.joinEvent(id, input)).event,
    onSuccess: (event) => {
      qc.setQueryData(qk.event(id), event);
      void qc.invalidateQueries({ queryKey: ['events'] });
      void qc.invalidateQueries({ queryKey: ['me', 'events'] });
    },
  });
}

/** Leaving is safe to show immediately -- it can only ever free a spot. */
export function useLeaveEvent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.leaveEvent(id)).event,
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: qk.event(id) });
      const previous = qc.getQueryData<EventDetail>(qk.event(id));
      if (previous) {
        qc.setQueryData<EventDetail>(qk.event(id), {
          ...previous,
          viewerIsMember: false,
          participantCount: Math.max(0, previous.participantCount - 1),
          spotsLeft: Math.min(previous.capacity, previous.spotsLeft + 1),
          meetingPoint: null,
          meetingPointLat: null,
          meetingPointLng: null,
        });
      }
      return { previous };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) qc.setQueryData(qk.event(id), context.previous);
    },
    onSuccess: (event) => qc.setQueryData(qk.event(id), event),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['events'] });
      void qc.invalidateQueries({ queryKey: ['me', 'events'] });
    },
  });
}

export function useCancelEvent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.cancelEvent(id)).event,
    onSuccess: (event) => {
      qc.setQueryData(qk.event(id), event);
      void qc.invalidateQueries({ queryKey: ['events'] });
      void qc.invalidateQueries({ queryKey: ['me', 'events'] });
    },
  });
}

// --- resorts ---------------------------------------------------------------

export function useResortSearch(
  params: ResortSearchParams | null,
): UseQueryResult<Resort[]> {
  return useQuery({
    queryKey: qk.resorts(params ?? {}),
    enabled: params !== null,
    placeholderData: (prev) => prev,
    queryFn: async () => (await api.resorts(params as ResortSearchParams)).resorts,
  });
}

export function useResort(idOrSlug: string | undefined): UseQueryResult<Resort> {
  return useQuery({
    queryKey: qk.resort(idOrSlug ?? ''),
    enabled: Boolean(idOrSlug),
    queryFn: async () => (await api.resort(idOrSlug as string)).resort,
  });
}

/**
 * Whether the signed-in person is close enough to this resort to host or to
 * RSVP. Refetched often, because it goes stale as soon as they move -- or as
 * soon as their last position ages out.
 */
export function useResortPresence(
  resortId: string | undefined,
): UseQueryResult<ResortPresence> {
  return useQuery({
    queryKey: qk.resortPresence(resortId ?? ''),
    enabled: Boolean(resortId),
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async () => (await api.resortPresence(resortId as string)).presence,
  });
}

// --- other people ----------------------------------------------------------

export function usePublicProfile(handle: string | undefined): UseQueryResult<PublicProfile> {
  return useQuery({
    queryKey: qk.profile(handle ?? ''),
    enabled: Boolean(handle),
    queryFn: async () => (await api.profile(handle as string)).profile,
  });
}

export function useBlocks(enabled = true): UseQueryResult<PublicProfile[]> {
  return useQuery({
    queryKey: qk.blocks,
    enabled,
    queryFn: async () => (await api.blocks()).blocked,
  });
}

export function useBlock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BlockInput) => api.block(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.blocks });
      void qc.invalidateQueries({ queryKey: ['events'] });
    },
  });
}

export function useUnblock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (profileId: string) => api.unblock(profileId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.blocks }),
  });
}

export function useReport() {
  return useMutation({ mutationFn: (input: CreateReportInput) => api.report(input) });
}
