import type { AudioCueDefinition, VisualAssetDefinition } from '../content/visual-schema';

export const ART_FAMILIES = [
  'equipment',
  'resources',
  'characters',
  'creatures',
  'energies',
  'effects',
  'buildings',
  'terrain',
  'symbols',
  'ornamentation',
] as const;

export type ArtFamily = (typeof ART_FAMILIES)[number] | (string & {});
export type BiomeId = 'frontier' | 'elderglen' | 'ruins' | 'highlands' | 'riverlands';
export type TimeOfDay = 'daylight' | 'sunset' | 'night';

export interface SceneRecipe {
  seed: string;
  biome: BiomeId;
  timeOfDay: TimeOfDay;
  width?: number;
  height?: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface TerrainShape {
  role: 'mountain' | 'hill' | 'forest' | 'riverbank' | 'cliff' | 'ruin';
  points: Point[];
  depth: number;
}

export interface TerrainTree {
  x: number;
  y: number;
  size: number;
  species: 'pine' | 'broadleaf' | 'deadwood';
  depth: number;
}

export interface TerrainBuilding {
  x: number;
  y: number;
  width: number;
  height: number;
  style: 'keep' | 'watchtower' | 'forge' | 'camp' | 'ruin';
}

export interface TerrainTile {
  x: number;
  y: number;
  kind: 'grass' | 'stone' | 'water' | 'path' | 'moss' | 'sand';
  detail: number;
}

export interface SceneParticle {
  x: number;
  y: number;
  size: number;
  speed: number;
  phase: number;
  kind: 'leaf' | 'pollen' | 'ember' | 'water-glint' | 'snow';
}

export interface GeneratedScene extends SceneRecipe {
  generatorVersion: string;
  width: number;
  height: number;
  generationTimeMs: number;
  shapes: TerrainShape[];
  trees: TerrainTree[];
  buildings: TerrainBuilding[];
  tiles: TerrainTile[];
  particles: SceneParticle[];
  assets: VisualAssetDefinition[];
  audioCues: AudioCueDefinition[];
}

export interface RenderMetrics {
  backend: 'pixi-webgl' | 'canvas-2d';
  fps: number;
  frameTimeMs: number;
  particleCount: number;
  generationTimeMs: number;
}
