export const colors = {
  brand: '#C2410C',
  brandDark: '#9A3412',
  brandBright: '#F26522',
  brandSoft: '#FFF1E8',
  accent: '#F26522',
  accentSoft: '#FFF1E8',
  background: '#F5F7FA',
  surface: '#FFFFFF',
  surfaceMuted: '#F2F4F7',
  text: '#142B43',
  muted: '#475467',
  border: '#DCE3EC',
  infoSoft: '#EDF3FB',
  danger: '#B42318',
  dangerSoft: '#FEE4E2',
  success: '#067647',
  successSoft: '#ECFDF3',
  warning: '#B54708',
  warningSoft: '#FEF0C7',
  white: '#FFFFFF',
  overlay: 'rgba(16, 24, 40, 0.45)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const typography = {
  title: { fontSize: 22, fontWeight: '800', color: colors.text },
  body: { fontSize: 16, color: colors.text },
  caption: { fontSize: 14, color: colors.muted },
  amount: { fontSize: 22, fontWeight: '800', color: colors.brand, fontVariant: 'tabular-nums' },
} as const;
