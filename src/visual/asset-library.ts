import type { VisualAssetDefinition } from '../content/visual-schema';

const FAMILY_ICONS: Record<string, string> = {
  equipment: 'sword',
  resources: 'crystal',
  characters: 'ranger',
  creatures: 'stag',
  energies: 'ember',
  effects: 'rune-ring',
  buildings: 'keep',
  terrain: 'pine',
  symbols: 'crest',
  ornamentation: 'oak-rosette',
};

export function resolveFamilyAsset(
  family: string,
  visuals: VisualAssetDefinition[],
): VisualAssetDefinition {
  return (
    visuals.find((asset) => asset.family === family) ?? {
      id: `family:${family}`,
      name: family,
      family,
      motif: FAMILY_ICONS[family] ?? 'crest',
      paletteRole: 'gold',
      seedOffset: 0,
      silhouette: 'angular',
    }
  );
}
