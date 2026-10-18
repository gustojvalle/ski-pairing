import { SKILL_LABEL, type EventCard, type SkillLevel } from '@ski/shared';

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return safe(
    () => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
    iso.slice(0, 10),
  );
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return safe(
    () => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
    iso.slice(11, 16),
  );
}

/** "Sat 14 Feb · 09:00 – 13:00" */
export function formatWindow(startsAt: string, endsAt: string): string {
  const day = formatDate(startsAt);
  const start = formatTime(startsAt);
  const end = formatTime(endsAt);
  if (!day) return '';
  return `${day} · ${start} – ${end}`;
}

/** "today", "tomorrow", or the date. */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return formatDate(iso);
}

export function formatDistance(metres: number | null | undefined): string | null {
  if (metres === null || metres === undefined || !Number.isFinite(metres)) return null;
  if (metres < 950) return `${Math.round(metres / 10) * 10} m away`;
  return `${(metres / 1000).toFixed(metres < 9500 ? 1 : 0)} km away`;
}

export function formatSkillRange(min: SkillLevel, max: SkillLevel): string {
  if (min === max) return SKILL_LABEL[min];
  if (min === 'first_timer' && max === 'expert') return 'All levels';
  return `${SKILL_LABEL[min]} – ${SKILL_LABEL[max]}`;
}

export function formatSpots(event: Pick<EventCard, 'spotsLeft' | 'capacity'>): string {
  if (event.spotsLeft <= 0) return 'Full';
  if (event.spotsLeft === 1) return '1 spot left';
  return `${event.spotsLeft} spots left`;
}

/** `YYYY-MM-DD` for a Date, in the device's own timezone. */
export function toDateInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `HH:MM` for a Date, in the device's own timezone. */
export function toTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Combines a `YYYY-MM-DD` and an `HH:MM` typed by the user into an ISO-8601
 * timestamp with offset, which is what the API expects.
 */
export function toIsoDateTime(date: string, time: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const t = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m || !t) return null;
  const [, y, mo, d] = m;
  const [, h, mi] = t;
  const local = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), 0, 0);
  if (Number.isNaN(local.getTime())) return null;
  return local.toISOString();
}

export function isValidDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}
