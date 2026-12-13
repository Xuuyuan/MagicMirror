import type { TextStyle } from 'react-native';
import type { MD3Theme } from 'react-native-paper';
import { presetPalettes, type PaletteScheme } from './theme-presets.generated';

/** 默认种子色：蓝。 */
export const defaultSeedColor = '#0B57D0';

// ---- HSV 近似（自定义种子色兜底用；预设色走预生成的官方调色板） ----

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export function hexToHsv(value: string): Hsv {
  const int = parseInt(value.slice(1), 16);
  const r = ((int >> 16) & 255) / 255;
  const g = ((int >> 8) & 255) / 255;
  const b = (int & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const segment = Math.floor(h / 60) % 6;
  const rgb = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][segment];
  const channels = rgb.map((component) => Math.round((component + m) * 255));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function shift(value: string, hueOffset: number, sMul: number, vMul: number, vAdd = 0): string {
  const hsv = hexToHsv(value);
  return hsvToHex({
    h: (hsv.h + hueOffset + 360) % 360,
    s: Math.min(1, hsv.s * sMul),
    v: Math.min(1, Math.max(0, hsv.v * vMul + vAdd)),
  });
}

/** 自定义种子色的近似方案：以种子色相生成明暗梯度，视觉接近 MD3（非官方精确调色板）。 */
function approximateScheme(seed: string, dark: boolean): PaletteScheme {
  if (!dark) {
    return {
      primary: shift(seed, 0, 1, 0.72),
      onPrimary: '#ffffff',
      primaryContainer: shift(seed, 0, 0.45, 0.96),
      onPrimaryContainer: shift(seed, 0, 1, 0.22),
      secondary: shift(seed, 0, 0.42, 0.66),
      onSecondary: '#ffffff',
      secondaryContainer: shift(seed, 0, 0.25, 0.94),
      onSecondaryContainer: shift(seed, 0, 0.5, 0.2),
      tertiary: shift(seed, 60, 0.55, 0.65),
      onTertiary: '#ffffff',
      tertiaryContainer: shift(seed, 60, 0.3, 0.94),
      onTertiaryContainer: shift(seed, 60, 0.4, 0.18),
      background: shift(seed, 0, 0.06, 0.96),
      onBackground: shift(seed, 0, 0.1, 0.12),
      surface: shift(seed, 0, 0.02, 1),
      onSurface: shift(seed, 0, 0.1, 0.12),
      surfaceVariant: shift(seed, 0, 0.14, 0.92),
      onSurfaceVariant: shift(seed, 0, 0.1, 0.3),
      outline: shift(seed, 0, 0.12, 0.5),
      outlineVariant: shift(seed, 0, 0.12, 0.82),
      inverseSurface: shift(seed, 0, 0.08, 0.2),
      inverseOnSurface: shift(seed, 0, 0.06, 0.95),
      inversePrimary: shift(seed, 0, 1, 0.82),
      elevation: {
        level0: 'transparent',
        level1: shift(seed, 0, 0.06, 0.95),
        level2: shift(seed, 0, 0.07, 0.93),
        level3: shift(seed, 0, 0.08, 0.91),
        level4: shift(seed, 0, 0.08, 0.9),
        level5: shift(seed, 0, 0.09, 0.88),
      },
    };
  }
  return {
    primary: shift(seed, 0, 1, 0.55, 0.45),
    onPrimary: shift(seed, 0, 1, 0.2),
    primaryContainer: shift(seed, 0, 1, 0.36),
    onPrimaryContainer: shift(seed, 0, 0.45, 0.92),
    secondary: shift(seed, 0, 0.4, 0.5, 0.5),
    onSecondary: shift(seed, 0, 0.6, 0.16),
    secondaryContainer: shift(seed, 0, 0.4, 0.3),
    onSecondaryContainer: shift(seed, 0, 0.3, 0.9),
    tertiary: shift(seed, 60, 0.45, 0.5, 0.5),
    onTertiary: shift(seed, 60, 0.6, 0.16),
    tertiaryContainer: shift(seed, 60, 0.4, 0.3),
    onTertiaryContainer: shift(seed, 60, 0.3, 0.9),
    background: shift(seed, 0, 0.1, 0.08),
    onBackground: shift(seed, 0, 0.06, 0.9),
    surface: shift(seed, 0, 0.08, 0.13),
    onSurface: shift(seed, 0, 0.06, 0.9),
    surfaceVariant: shift(seed, 0, 0.14, 0.28),
    onSurfaceVariant: shift(seed, 0, 0.06, 0.82),
    outline: shift(seed, 0, 0.06, 0.6),
    outlineVariant: shift(seed, 0, 0.12, 0.3),
    inverseSurface: shift(seed, 0, 0.06, 0.92),
    inverseOnSurface: shift(seed, 0, 0.08, 0.12),
    inversePrimary: shift(seed, 0, 1, 0.72),
    elevation: {
      level0: 'transparent',
      level1: shift(seed, 0, 0.08, 0.16),
      level2: shift(seed, 0, 0.08, 0.18),
      level3: shift(seed, 0, 0.08, 0.2),
      level4: shift(seed, 0, 0.08, 0.22),
      level5: shift(seed, 0, 0.08, 0.24),
    },
  };
}

/** 按官方 MD3 规范把种子色调色板映射到浅色/深色方案；种子色非六位十六进制时回退默认紫。 */
export function schemeColors(seedColor: string, dark: boolean): Partial<MD3Theme['colors']> {
  // 预设色使用预生成的官方调色板（见 tools/generate-theme-palettes.mjs）；自定义色用 HSV 近似。
  const normalized = /^#?[0-9a-fA-F]{6}$/.test(seedColor)
    ? `#${seedColor.replace(/^#/, '').toUpperCase()}`
    : defaultSeedColor.toUpperCase();
  const preset = presetPalettes[normalized];
  const colors = preset ? preset[dark ? 'dark' : 'light'] : approximateScheme(normalized, dark);
  return colors;
}

export const radius = { sm: 10, md: 14, lg: 18, xl: 22, pill: 999 } as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20 } as const;

export const tabularNumStyle: TextStyle = { fontVariant: ['tabular-nums'] };

export interface BentoTokens {
  dark: boolean;
  canvas: string;
  card: string;
  cardBorder: string;
  subtleSurface: string;
  surfaceHigh: string;
  text: string;
  textMuted: string;
  accent: string;
  onAccent: string;
  accentContainer: string;
  onAccentContainer: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  good: string;
  goodBg: string;
  warn: string;
  warnBg: string;
  bad: string;
  badBg: string;
}

/** 从 Paper MD3Theme 安全派生极简 Bento 设计令牌；精简 mock theme 时自动兜底。 */
export function bentoTokens(theme: MD3Theme): BentoTokens {
  const dark = Boolean(theme.dark);
  const colors = theme.colors;
  const elevation = colors?.elevation;
  return {
    dark,
    canvas: colors?.background ?? (dark ? '#111318' : '#F6F7FA'),
    card: colors?.surface ?? (dark ? '#1B1D23' : '#FFFFFF'),
    cardBorder: dark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.08)',
    subtleSurface: elevation?.level1 ?? colors?.surfaceVariant ?? (dark ? '#23262E' : '#F0F2F8'),
    surfaceHigh: elevation?.level2 ?? colors?.surfaceVariant ?? (dark ? '#2C303A' : '#E6E9F2'),
    text: colors?.onSurface ?? (dark ? '#E4E2E6' : '#1B1B1F'),
    textMuted: colors?.onSurfaceVariant ?? (dark ? '#C5C6D0' : '#45464F'),
    accent: colors?.primary ?? (dark ? '#B2C5FF' : '#0856CF'),
    onAccent: colors?.onPrimary ?? (dark ? '#002B72' : '#FFFFFF'),
    accentContainer: colors?.primaryContainer ?? (dark ? '#0040A1' : '#DAE2FF'),
    onAccentContainer: colors?.onPrimaryContainer ?? (dark ? '#DAE2FF' : '#001847'),
    secondaryContainer: colors?.secondaryContainer ?? (dark ? '#404659' : '#DCE2F9'),
    onSecondaryContainer: colors?.onSecondaryContainer ?? (dark ? '#DCE2F9' : '#151B2C'),
    tertiaryContainer: colors?.tertiaryContainer ?? (dark ? '#5A3D59' : '#FED7F9'),
    onTertiaryContainer: colors?.onTertiaryContainer ?? (dark ? '#FED7F9' : '#2B122B'),
    good: dark ? '#81C784' : '#2E7D32',
    goodBg: dark ? 'rgba(129, 199, 132, 0.16)' : 'rgba(46, 125, 50, 0.11)',
    warn: dark ? '#FFD54F' : '#B26A00',
    warnBg: dark ? 'rgba(255, 213, 79, 0.16)' : 'rgba(249, 171, 0, 0.14)',
    bad: dark ? '#FF8A80' : '#C62828',
    badBg: dark ? 'rgba(255, 138, 128, 0.16)' : 'rgba(198, 40, 40, 0.11)',
  };
}

/** 根据得分率 [0, 1] 返回语义前景色与背景色；非有限数回退主题主色。 */
export function scoreRateColors(ratio: number, tokens: BentoTokens): { fg: string; bg: string } {
  if (!Number.isFinite(ratio)) return { fg: tokens.accent, bg: tokens.accentContainer };
  if (ratio >= 0.85) return { fg: tokens.good, bg: tokens.goodBg };
  if (ratio >= 0.7) return { fg: tokens.accent, bg: tokens.accentContainer };
  if (ratio >= 0.6) return { fg: tokens.warn, bg: tokens.warnBg };
  return { fg: tokens.bad, bg: tokens.badBg };
}
