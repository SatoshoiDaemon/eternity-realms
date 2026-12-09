import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { generateScene, SCENE_GENERATOR_VERSION } from './scene-generator';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('seeded Golden Frontier diorama generator', () => {
  it('replays terrain, structures, tiles, particles and content references from a seed', () => {
    const recipe = {
      seed: 'old-kingdom-7',
      biome: 'frontier' as const,
      timeOfDay: 'daylight' as const,
    };
    const first = generateScene(recipe);
    const second = generateScene(recipe);
    expect(first.generatorVersion).toBe(SCENE_GENERATOR_VERSION);
    expect(first.width).toBe(384);
    expect(first.height).toBe(640);
    expect(first.shapes).toEqual(second.shapes);
    expect(first.trees).toEqual(second.trees);
    expect(first.buildings).toEqual(second.buildings);
    expect(first.tiles).toEqual(second.tiles);
    expect(first.particles).toEqual(second.particles);
    expect(first.assets.map((asset) => asset.id)).toEqual([
      ...loadOfficialContent().visuals.keys(),
    ]);
    expect(first.audioCues).toHaveLength(8);
  });

  it('covers the regional landscape vocabularies and their seasonal particles', () => {
    const biomes = ['frontier', 'elderglen', 'ruins', 'highlands', 'riverlands'] as const;
    const scenes = biomes.map((biome) =>
      generateScene({ seed: `biome-${biome}`, biome, timeOfDay: 'sunset' }),
    );
    expect(
      scenes
        .find((scene) => scene.biome === 'ruins')
        ?.shapes.some((shape) => shape.role === 'ruin'),
    ).toBe(true);
    expect(
      scenes
        .find((scene) => scene.biome === 'highlands')
        ?.particles.some((particle) => particle.kind === 'snow'),
    ).toBe(true);
    expect(
      scenes
        .find((scene) => scene.biome === 'ruins')
        ?.buildings.some((building) => building.style === 'ruin'),
    ).toBe(true);
    expect(
      scenes
        .find((scene) => scene.biome === 'riverlands')
        ?.tiles.some((tile) => tile.kind === 'sand'),
    ).toBe(true);
    expect(scenes.every((scene) => scene.shapes.some((shape) => shape.role === 'mountain'))).toBe(
      true,
    );
  });

  it('accepts mod-defined visuals and audio through the same deterministic generator', () => {
    const official = loadOfficialContent();
    const visual = [...official.visuals.values()][0]!;
    const cue = [...official.audioCues.values()][0]!;
    const customVisual = { ...visual, id: 'mod:star-forge', family: 'equipment' as const };
    const customCue = { ...cue, id: 'mod:forest-theme' };
    const scene = generateScene(
      { seed: 'modded', biome: 'elderglen', timeOfDay: 'night', width: 256, height: 384 },
      [customVisual],
      [customCue],
    );
    expect(scene.assets).toEqual([customVisual]);
    expect(scene.audioCues).toEqual([customCue]);
    expect(scene.width).toBe(256);
    expect(scene.height).toBe(384);
  });

  it('rejects blank seeds, unknown regions and invalid canvas dimensions', () => {
    expect(() => generateScene({ seed: '   ', biome: 'frontier', timeOfDay: 'daylight' })).toThrow(
      'A seed da paisagem não pode ficar vazia.',
    );
    expect(() =>
      generateScene({ seed: 'bad', biome: 'void' as never, timeOfDay: 'daylight' }),
    ).toThrow('Bioma desconhecido: void');
    expect(() =>
      generateScene({ seed: 'bad-time', biome: 'frontier', timeOfDay: 'twilight' as never }),
    ).toThrow('Horário desconhecido: twilight');
    expect(() =>
      generateScene({ seed: 'small', biome: 'frontier', timeOfDay: 'daylight', width: 127 }),
    ).toThrow(RangeError);
    expect(() =>
      generateScene({ seed: 'fraction', biome: 'frontier', timeOfDay: 'daylight', height: 128.5 }),
    ).toThrow(RangeError);
  });

  it('uses a clock fallback when performance is unavailable and clamps negative generation duration', () => {
    vi.stubGlobal('performance', undefined);
    expect(
      generateScene({ seed: 'date-clock', biome: 'frontier', timeOfDay: 'daylight' })
        .generationTimeMs,
    ).toBeGreaterThanOrEqual(0);
    vi.unstubAllGlobals();
    const official = loadOfficialContent();
    const clock = vi.spyOn(performance, 'now').mockReturnValueOnce(40).mockReturnValueOnce(20);
    expect(
      generateScene(
        { seed: 'backwards-clock', biome: 'frontier', timeOfDay: 'daylight' },
        [...official.visuals.values()],
        [...official.audioCues.values()],
      ).generationTimeMs,
    ).toBe(0);
    expect(clock).toHaveBeenCalledTimes(2);
  });
});
