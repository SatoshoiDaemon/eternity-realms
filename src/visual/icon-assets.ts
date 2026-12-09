import type { VisualAssetDefinition } from '../content/visual-schema';

export function resolveVisualIcon(
  visuals: ReadonlyMap<string, VisualAssetDefinition>,
  id: string,
): VisualAssetDefinition | undefined {
  return visuals.get(id) ?? visuals.get('visual:crest');
}
