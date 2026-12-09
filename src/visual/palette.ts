import chroma from 'chroma-js';

export const GOLDEN_FRONTIER = {
  forestCharcoal: '#242B26',
  woodlandGreen: '#3F5140',
  wildSage: '#73845D',
  ancientOak: '#936B40',
  frontierGold: '#D6AB55',
  warmParchment: '#F2DFB3',
} as const;

export type PaletteMode = 'light' | 'dark';

export interface SemanticPalette {
  canvas: string;
  surface: string;
  surfaceRaised: string;
  surfaceSoft: string;
  text: string;
  muted: string;
  accent: string;
  accentContrast: string;
  border: string;
  focus: string;
  wood: string;
  sage: string;
  gold: string;
  success: string;
  info: string;
  warning: string;
  danger: string;
  rarityCommon: string;
  rarityUncommon: string;
  rarityRare: string;
  rarityEpic: string;
  rarityLegendary: string;
}

function readable(color: string, background: string): string {
  if (chroma.contrast(color, background) >= 4.5) return color;
  return chroma(color).darken(2.6).hex();
}

export function createSemanticPalette(mode: PaletteMode): SemanticPalette {
  const dark = mode === 'dark';
  const canvas = dark ? GOLDEN_FRONTIER.forestCharcoal : GOLDEN_FRONTIER.warmParchment;
  const text = dark ? GOLDEN_FRONTIER.warmParchment : GOLDEN_FRONTIER.forestCharcoal;
  const semanticBackground = dark ? GOLDEN_FRONTIER.forestCharcoal : GOLDEN_FRONTIER.warmParchment;
  const success = dark ? '#A8C77B' : '#326B42';
  const info = dark ? '#9BC9D5' : '#326C7A';
  const warning = dark ? '#E7C46E' : '#75501E';
  const danger = dark ? '#F39A83' : '#9C3E32';

  return {
    canvas,
    surface: dark ? '#2D372E' : '#F8EAC9',
    surfaceRaised: dark ? GOLDEN_FRONTIER.woodlandGreen : '#E7D2A6',
    surfaceSoft: dark ? '#313B31' : '#EAD8B2',
    text,
    muted: dark ? '#C2CBA7' : readable(GOLDEN_FRONTIER.woodlandGreen, canvas),
    accent: dark ? GOLDEN_FRONTIER.frontierGold : GOLDEN_FRONTIER.woodlandGreen,
    accentContrast: dark ? GOLDEN_FRONTIER.forestCharcoal : GOLDEN_FRONTIER.warmParchment,
    border: dark ? '#71805F' : '#936B40',
    focus: dark ? '#F5CE78' : '#315C3D',
    wood: GOLDEN_FRONTIER.ancientOak,
    sage: GOLDEN_FRONTIER.wildSage,
    gold: GOLDEN_FRONTIER.frontierGold,
    success: readable(success, semanticBackground),
    info: readable(info, semanticBackground),
    warning: readable(warning, semanticBackground),
    danger: readable(danger, semanticBackground),
    rarityCommon: dark ? '#D3D0C5' : '#62655B',
    rarityUncommon: dark ? '#B4D787' : '#3B6B36',
    rarityRare: dark ? '#97C6E2' : '#315D7B',
    rarityEpic: dark ? '#D2A3E6' : '#714981',
    rarityLegendary: GOLDEN_FRONTIER.frontierGold,
  };
}

export function contrastRatio(foreground: string, background: string): number {
  return chroma.contrast(foreground, background);
}

export function paletteRamp(start: string, end: string, steps: number): string[] {
  return chroma
    .scale([start, end])
    .mode('lch')
    .colors(Math.max(2, Math.trunc(steps)));
}
