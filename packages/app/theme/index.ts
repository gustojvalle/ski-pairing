import { useColorScheme } from 'react-native';

/**
 * One neutral ramp, one accent. Nothing else. Every component reads from
 * here -- there are no hardcoded colours anywhere else in the app.
 */
export interface Palette {
  /** Page background. */
  bg: string;
  /** Slightly raised background: inputs, sheets, selected rows. */
  bgRaised: string;
  /** Primary text. */
  fg: string;
  /** Secondary text: metadata, captions. */
  fgMuted: string;
  /** Tertiary text: placeholders, disabled. */
  fgFaint: string;
  /** Hairline separators and input borders. */
  line: string;
  /** The one accent. Primary action, "you're going". */
  accent: string;
  /** Text/icon drawn on top of `accent`. */
  onAccent: string;
  /** Accent at low opacity, for the "going" chip background. */
  accentSoft: string;
  /** Errors. Deliberately close to the neutral ramp -- non-shouty. */
  danger: string;
  dangerSoft: string;
  /** Full-bleed scrim behind modals and sheets. */
  scrim: string;
}

const light: Palette = {
  bg: '#FBFBFA',
  bgRaised: '#F1F1EF',
  fg: '#16161A',
  fgMuted: '#61615E',
  fgFaint: '#9A9A96',
  line: '#E2E2DE',
  accent: '#0B63E5',
  onAccent: '#FFFFFF',
  accentSoft: '#E4EDFD',
  danger: '#9E2B25',
  dangerSoft: '#F7E7E5',
  scrim: 'rgba(22, 22, 26, 0.32)',
};

const dark: Palette = {
  bg: '#121213',
  bgRaised: '#1D1D1F',
  fg: '#F2F2F0',
  fgMuted: '#A0A09C',
  fgFaint: '#6C6C69',
  line: '#2C2C2E',
  accent: '#6BA1FF',
  onAccent: '#0B1220',
  accentSoft: '#1B2740',
  danger: '#E88F86',
  dangerSoft: '#33201E',
  scrim: 'rgba(0, 0, 0, 0.55)',
};

export const colors = { light, dark } as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radii = {
  sm: 6,
  md: 10,
  lg: 14,
  pill: 999,
} as const;

/** A single type scale. Sizes are the only thing that varies. */
export const type = {
  display: { fontSize: 27, lineHeight: 34, fontWeight: '600' },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
  subtitle: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  caption: { fontSize: 12, lineHeight: 17, fontWeight: '400' },
} as const;

/** Minimum touch target, per the platform guidelines. */
export const HIT = 44;

/** Hairline that stays a hairline on every density. */
export const hairline = 1;

export interface Theme {
  colors: Palette;
  spacing: typeof spacing;
  radii: typeof radii;
  type: typeof type;
  scheme: 'light' | 'dark';
}

export function useTheme(): Theme {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return { colors: colors[scheme], spacing, radii, type, scheme };
}
