import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildVisualArtifacts, optimizeProceduralCrest } from './build-art-assets.mjs';

describe('procedural visual artifact pipeline', () => {
  it('optimizes a generated geometric crest without remote art', () => {
    const optimized = optimizeProceduralCrest();
    expect(optimized).toContain('<svg');
    expect(optimized).toContain('#d6ab55');
    expect(optimized.length).toBeLessThan(650);
  });

  it('writes the optimized crest into a generated asset directory', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'eternity-visuals-'));
    try {
      const output = await buildVisualArtifacts(directory);
      expect(path.basename(output)).toBe('crest.svg');
      expect(await readFile(output, 'utf8')).toBe(optimizeProceduralCrest());
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
