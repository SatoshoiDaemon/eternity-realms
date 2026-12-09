import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createSemanticPalette } from './palette';
import { createSpriteMarkup, encodeSvg } from './sprite-atlas';

describe('procedural heraldic sprite grammar', () => {
  it('renders all ten content families as crisp local SVG sprites', () => {
    const content = loadOfficialContent();
    const palette = createSemanticPalette('dark');
    const families = new Set<string>();
    for (const asset of content.visuals.values()) {
      const svg = createSpriteMarkup(asset, palette);
      expect(svg).toContain('<svg');
      expect(svg).toContain('viewBox="0 0 48 48"');
      families.add(asset.family);
    }
    expect(families.size).toBe(10);
    expect(encodeSvg('<svg></svg>')).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
  });

  it('uses semantic colors and a deterministic diamond for unknown mod motifs', () => {
    const palette = createSemanticPalette('light');
    const asset = {
      id: 'mod:unknown',
      name: 'Glyph',
      family: 'symbols' as const,
      motif: 'mod-owned-shape',
      paletteRole: 'not-a-palette-role',
      seedOffset: 2,
      silhouette: 'angular' as const,
    };
    const first = createSpriteMarkup(asset, palette);
    expect(first).toBe(createSpriteMarkup(asset, palette));
    expect(first).toContain(palette.gold.toLowerCase());
    expect(first).toContain('polygon');
  });
});
