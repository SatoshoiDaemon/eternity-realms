import { describe, expect, it } from 'vitest';
import { contrastRatio, createSemanticPalette, GOLDEN_FRONTIER, paletteRamp } from './palette';

describe('Golden Frontier semantic palettes', () => {
  it('keeps the six signature references exact in both color schemes', () => {
    expect(GOLDEN_FRONTIER).toEqual({
      forestCharcoal: '#242B26',
      woodlandGreen: '#3F5140',
      wildSage: '#73845D',
      ancientOak: '#936B40',
      frontierGold: '#D6AB55',
      warmParchment: '#F2DFB3',
    });
    expect(createSemanticPalette('dark')).toMatchObject({
      canvas: '#242B26',
      text: '#F2DFB3',
      accent: '#D6AB55',
      accentContrast: '#242B26',
    });
    expect(createSemanticPalette('light')).toMatchObject({
      canvas: '#F2DFB3',
      text: '#242B26',
      accent: '#3F5140',
      accentContrast: '#F2DFB3',
    });
  });

  it('keeps semantic text colors readable and gives stable rarity signals', () => {
    const dark = createSemanticPalette('dark');
    const light = createSemanticPalette('light');
    expect(contrastRatio(dark.text, dark.canvas)).toBeGreaterThan(7);
    expect(contrastRatio(light.text, light.canvas)).toBeGreaterThan(7);
    expect(dark.rarityLegendary).toBe(GOLDEN_FRONTIER.frontierGold);
    expect(light.rarityEpic).not.toBe(light.rarityRare);
    expect(dark.danger).not.toBe(dark.success);
  });

  it('creates perceptual ramps with at least two colors', () => {
    expect(paletteRamp('#242b26', '#f2dfb3', 5)).toHaveLength(5);
    expect(paletteRamp('#242b26', '#f2dfb3', 1)).toHaveLength(2);
  });
});
