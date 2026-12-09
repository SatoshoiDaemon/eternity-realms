import { polygon } from '@thi.ng/geom';
import { FillRule, unionD, type PathsD } from 'clipper2-ts';
import type { AudioCueDefinition, VisualAssetDefinition } from '../content/visual-schema';
import { loadOfficialContent } from '../content/registry';
import { createSeededRandom } from './random';
import type {
  BiomeId,
  GeneratedScene,
  SceneParticle,
  SceneRecipe,
  TerrainBuilding,
  TerrainShape,
  TerrainTile,
  TerrainTree,
} from './types';

export const SCENE_GENERATOR_VERSION = 'golden-frontier.1.0.0';
export const DEFAULT_SCENE_SIZE = { width: 384, height: 640 } as const;

const biomeDepth: Record<BiomeId, number> = {
  frontier: 0.72,
  elderglen: 0.9,
  ruins: 0.56,
  highlands: 0.42,
  riverlands: 0.65,
};

function shapeFromProfile(
  role: TerrainShape['role'],
  profile: Array<[number, number]>,
  width: number,
  height: number,
  depth: number,
): TerrainShape {
  const shape = polygon([...profile, [width, height], [0, height]]);
  return {
    role,
    points: shape.points.map(([x, y]) => ({ x: x!, y: y! })),
    depth,
  };
}

function createHills(seed: string, width: number, height: number, count: number): TerrainShape[] {
  const random = createSeededRandom(`${seed}:hills`);
  const profiles: PathsD = [];
  for (let layer = 0; layer < count; layer += 1) {
    const baseY = height * (0.34 + layer * 0.105);
    const points: Array<[number, number]> = [[0, baseY]];
    const segments = 14 + layer * 3;
    for (let step = 1; step <= segments; step += 1) {
      const x = (width * step) / segments;
      const wave = Math.sin(step * 0.58 + layer * 1.7) * height * 0.035;
      points.push([x, baseY + wave + random.range(-height * 0.035, height * 0.035)]);
    }
    const shape = shapeFromProfile('hill', points, width, height, layer / count);
    profiles.push(shape.points.map(({ x, y }) => ({ x, y })));
  }
  const merged = unionD(profiles, FillRule.NonZero);
  return merged.map((path, index) => ({
    role: 'hill',
    points: path.map(({ x, y }) => ({ x, y })),
    depth: index / Math.max(1, merged.length),
  }));
}

function createMountains(seed: string, width: number, height: number): TerrainShape[] {
  const random = createSeededRandom(`${seed}:mountains`);
  const shapes: TerrainShape[] = [];
  const count = 5 + random.int(0, 4);
  for (let index = 0; index < count; index += 1) {
    const center = (width * (index + 0.5)) / count + random.range(-18, 18);
    const base = height * random.range(0.31, 0.42);
    const peak = base - random.range(height * 0.1, height * 0.23);
    const half = random.range(28, 72);
    const shape = polygon([
      [center - half, base],
      [center - half * 0.28, peak + random.range(2, 18)],
      [center, peak],
      [center + half * 0.19, peak + random.range(4, 22)],
      [center + half, base],
    ]);
    shapes.push({
      role: 'mountain',
      points: shape.points.map(([x, y]) => ({ x: x!, y: y! })),
      depth: index / count,
    });
  }
  return shapes;
}

function createTrees(seed: string, width: number, height: number, density: number): TerrainTree[] {
  const random = createSeededRandom(`${seed}:trees`);
  const result: TerrainTree[] = [];
  const count = Math.round(34 * density);
  for (let index = 0; index < count; index += 1) {
    const depth = random.range(0.34, 1);
    const y = height * (0.46 + depth * 0.38) + random.range(-12, 12);
    result.push({
      x: random.range(-12, width + 12),
      y,
      size: random.range(13, 39) * (0.52 + depth * 0.48),
      species: random.pick(['pine', 'broadleaf', 'deadwood'] as const),
      depth,
    });
  }
  return result.sort((left, right) => left.depth - right.depth);
}

function createBuildings(
  seed: string,
  width: number,
  height: number,
  biome: BiomeId,
): TerrainBuilding[] {
  const random = createSeededRandom(`${seed}:buildings`);
  const styles: TerrainBuilding['style'][] =
    biome === 'ruins' ? ['ruin', 'watchtower', 'camp'] : ['keep', 'watchtower', 'forge', 'camp'];
  const count = biome === 'highlands' ? 2 : 3 + random.int(0, 2);
  return Array.from({ length: count }, (_, index) => ({
    x: width * (0.14 + (0.72 * index) / Math.max(1, count - 1)) + random.range(-12, 12),
    y: height * random.range(0.55, 0.72),
    width: random.range(22, 58),
    height: random.range(34, 78),
    style: random.pick(styles),
  }));
}

function createTiles(seed: string, width: number, height: number, biome: BiomeId): TerrainTile[] {
  const random = createSeededRandom(`${seed}:tiles`);
  const columns = Math.ceil(width / 16);
  const rows = Math.ceil(height / 16);
  const tiles: TerrainTile[] = [];
  for (let y = Math.floor(rows * 0.35); y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const nearRiver = Math.abs(x - columns * (0.48 + Math.sin(y * 0.37) * 0.14)) < 1.2;
      const nearPath = Math.abs(y - rows * 0.78 - Math.sin(x * 0.23) * 1.4) < 0.8;
      const kind: TerrainTile['kind'] = nearRiver
        ? 'water'
        : nearPath
          ? 'path'
          : biome === 'ruins' && random.chance(0.17)
            ? 'stone'
            : biome === 'riverlands' && random.chance(0.13)
              ? 'sand'
              : random.chance(0.2)
                ? 'moss'
                : 'grass';
      tiles.push({ x, y, kind, detail: random.int(0, 6) });
    }
  }
  return tiles;
}

function createParticles(
  seed: string,
  width: number,
  height: number,
  biome: BiomeId,
): SceneParticle[] {
  const random = createSeededRandom(`${seed}:particles`);
  const kind: SceneParticle['kind'] =
    biome === 'highlands' ? 'snow' : biome === 'ruins' ? 'ember' : 'leaf';
  return Array.from({ length: 38 }, () => ({
    x: random.range(0, width),
    y: random.range(0, height),
    size: random.range(1, 3.5),
    speed: random.range(0.15, 0.9),
    phase: random.range(0, Math.PI * 2),
    kind: random.chance(0.3) ? 'water-glint' : kind,
  }));
}

export function generateScene(
  recipe: SceneRecipe,
  visualAssets?: VisualAssetDefinition[],
  audioCues?: AudioCueDefinition[],
): GeneratedScene {
  if (!recipe.seed.trim()) throw new Error('A seed da paisagem não pode ficar vazia.');
  if (!Object.hasOwn(biomeDepth, recipe.biome))
    throw new Error(`Bioma desconhecido: ${recipe.biome}`);
  if (!['daylight', 'sunset', 'night'].includes(recipe.timeOfDay)) {
    throw new Error(`Horário desconhecido: ${recipe.timeOfDay}`);
  }
  const startedAt = globalThis.performance?.now?.() ?? Date.now();
  const content = visualAssets && audioCues ? undefined : loadOfficialContent();
  const resolvedVisuals = visualAssets ?? [...content!.visuals.values()];
  const resolvedAudio = audioCues ?? [...content!.audioCues.values()];
  const width = recipe.width ?? DEFAULT_SCENE_SIZE.width;
  const height = recipe.height ?? DEFAULT_SCENE_SIZE.height;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 128 ||
    height < 128
  ) {
    throw new RangeError('A paisagem precisa ter dimensões inteiras de pelo menos 128 px.');
  }
  const depth = biomeDepth[recipe.biome];
  const shapes = [
    ...createMountains(recipe.seed, width, height),
    ...createHills(recipe.seed, width, height, 3),
  ];
  if (recipe.biome === 'ruins') {
    shapes.push({
      role: 'ruin',
      points: polygon([
        [width * 0.08, height * 0.72],
        [width * 0.12, height * 0.57],
        [width * 0.21, height * 0.61],
        [width * 0.25, height * 0.75],
      ]).points.map(([x, y]) => ({ x: x!, y: y! })),
      depth: 0.8,
    });
  }
  const assets = resolvedVisuals;
  return {
    ...recipe,
    width,
    height,
    generatorVersion: SCENE_GENERATOR_VERSION,
    generationTimeMs: Math.max(0, (globalThis.performance?.now?.() ?? Date.now()) - startedAt),
    shapes,
    trees: createTrees(recipe.seed, width, height, depth),
    buildings: createBuildings(recipe.seed, width, height, recipe.biome),
    tiles: createTiles(recipe.seed, width, height, recipe.biome),
    particles: createParticles(recipe.seed, width, height, recipe.biome),
    assets,
    audioCues: resolvedAudio,
  };
}
