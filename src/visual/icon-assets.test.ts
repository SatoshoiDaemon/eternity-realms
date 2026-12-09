import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { resolveVisualIcon } from './icon-assets';

describe('procedural icon asset resolution', () => {
  it('uses the requested symbol and falls back to the heraldic crest', () => {
    const visuals = loadOfficialContent().visuals;
    expect(resolveVisualIcon(visuals, 'visual:verdant-mana')).toBe(
      visuals.get('visual:verdant-mana'),
    );
    expect(resolveVisualIcon(visuals, 'visual:missing')).toBe(visuals.get('visual:crest'));
    expect(resolveVisualIcon(new Map(), 'visual:missing')).toBeUndefined();
  });
});
