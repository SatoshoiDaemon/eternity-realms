import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createSemanticPalette } from './palette';
import { drawParticleOverlay, drawSceneToCanvas } from './draw-scene';
import { generateScene } from './scene-generator';

function makeContext() {
  const calls: string[] = [];
  const gradient = { addColorStop: vi.fn() };
  const context = {
    beginPath: () => calls.push('begin'),
    moveTo: () => calls.push('move'),
    lineTo: () => calls.push('line'),
    closePath: () => calls.push('close'),
    fill: () => calls.push('fill'),
    fillRect: () => calls.push('rect'),
    arc: () => calls.push('arc'),
    createLinearGradient: () => gradient,
    clearRect: () => calls.push('clear'),
    drawImage: () => calls.push('image'),
    imageSmoothingEnabled: true,
    fillStyle: '',
  } as unknown as CanvasRenderingContext2D;
  return { context, calls, gradient };
}

afterEach(() => vi.restoreAllMocks());

describe('geometric canvas scene renderer', () => {
  it('paints layered sky, mountain facets, forests, settlements and varied terrain tiles', () => {
    const scene = generateScene({
      seed: 'render-complete',
      biome: 'frontier',
      timeOfDay: 'daylight',
    });
    scene.shapes = [
      { role: 'mountain', points: [], depth: 0 },
      {
        role: 'mountain',
        points: [
          { x: 50, y: 110 },
          { x: 80, y: 55 },
          { x: 100, y: 120 },
        ],
        depth: 1,
      },
      { role: 'hill', points: [], depth: 0 },
      {
        role: 'hill',
        points: [
          { x: 0, y: 340 },
          { x: 90, y: 320 },
          { x: 384, y: 355 },
        ],
        depth: 0.4,
      },
    ];
    scene.trees = [
      { x: 30, y: 450, size: 24, species: 'pine', depth: 0.9 },
      { x: 90, y: 460, size: 27, species: 'broadleaf', depth: 0.4 },
      { x: 140, y: 470, size: 31, species: 'deadwood', depth: 0.8 },
    ];
    scene.buildings = [
      { x: 60, y: 470, width: 35, height: 56, style: 'keep' },
      { x: 130, y: 470, width: 34, height: 48, style: 'watchtower' },
      { x: 200, y: 470, width: 45, height: 42, style: 'forge' },
      { x: 270, y: 470, width: 42, height: 35, style: 'ruin' },
    ];
    scene.tiles = [
      { x: 1, y: 30, kind: 'water', detail: 0 },
      { x: 2, y: 30, kind: 'water', detail: 1 },
      { x: 3, y: 30, kind: 'path', detail: 0 },
      { x: 4, y: 30, kind: 'sand', detail: 2 },
      { x: 5, y: 30, kind: 'stone', detail: 3 },
      { x: 6, y: 30, kind: 'moss', detail: 4 },
      { x: 7, y: 30, kind: 'grass', detail: 1 },
    ];
    const { context, calls, gradient } = makeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    const canvas = document.createElement('canvas');
    drawSceneToCanvas(canvas, scene, createSemanticPalette('dark'));
    expect(canvas.width).toBe(384);
    expect(canvas.height).toBe(640);
    expect(gradient.addColorStop).toHaveBeenCalled();
    expect(calls.filter((call) => call === 'rect').length).toBeGreaterThan(50);
    expect(calls).toContain('close');
  });

  it('varies lighting and region details for sunset, night, rivers and ruins', () => {
    const palette = createSemanticPalette('light');
    const daylight = generateScene({ seed: 'sky-day', biome: 'elderglen', timeOfDay: 'daylight' });
    const { context, calls } = makeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    const canvas = document.createElement('canvas');
    drawSceneToCanvas(canvas, daylight, palette);
    drawSceneToCanvas(canvas, { ...daylight, timeOfDay: 'sunset' }, palette);
    drawSceneToCanvas(canvas, { ...daylight, biome: 'riverlands' }, palette);
    drawSceneToCanvas(canvas, { ...daylight, biome: 'ruins', timeOfDay: 'night' }, palette);
    expect(calls.filter((call) => call === 'arc').length).toBeGreaterThanOrEqual(4);
    expect(calls.filter((call) => call === 'rect').length).toBeGreaterThan(100);
  });

  it('reports unavailable Canvas 2D cleanly and animates seeded particle kinds', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null as never);
    expect(() =>
      drawSceneToCanvas(
        document.createElement('canvas'),
        generateScene({ seed: 'no-context', biome: 'ruins', timeOfDay: 'night' }),
        createSemanticPalette('dark'),
      ),
    ).toThrow('Canvas 2D indisponível');

    const scene = generateScene({
      seed: 'particle-variants',
      biome: 'highlands',
      timeOfDay: 'night',
    });
    scene.particles = ['leaf', 'pollen', 'ember', 'water-glint', 'snow'].map((kind, index) => ({
      x: 4 + index,
      y: 12 + index,
      size: 2,
      speed: 0.4,
      phase: index,
      kind: kind as (typeof scene.particles)[number]['kind'],
    }));
    const { context, calls } = makeContext();
    drawParticleOverlay(context, scene, 1200, 1.5);
    drawParticleOverlay(context, scene, 1700, -1);
    drawParticleOverlay(context, scene, 1700, 0.8, 'reduced');
    expect(calls.filter((call) => call === 'rect')).toHaveLength(
      10 + Math.ceil(scene.particles.length / 3),
    );
    expect(loadOfficialContent().visuals.size).toBeGreaterThan(0);
  });
});
