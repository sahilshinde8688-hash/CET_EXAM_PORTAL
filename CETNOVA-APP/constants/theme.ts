export type ColorPreference = 'system' | 'light' | 'dark';

export type AppPalette = {
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  navy: string;
  border: string;
  success: string;
  onAccent: string;
};

export const palettes: Record<'light' | 'dark', AppPalette> = {
  light: {
    background: '#F6F7FA',
    surface: '#FFFFFF',
    text: '#172235',
    muted: '#69768A',
    accent: '#E85F43',
    accentSoft: '#FFF0EA',
    navy: '#172235',
    border: '#E6E9EF',
    success: '#258264',
    onAccent: '#FFFFFF',
  },
  dark: {
    background: '#101725',
    surface: '#192335',
    text: '#F2F4F8',
    muted: '#A8B3C4',
    accent: '#FF8065',
    accentSoft: '#382A30',
    navy: '#0A101A',
    border: '#2A3548',
    success: '#65C6A0',
    onAccent: '#FFFFFF',
  },
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;
