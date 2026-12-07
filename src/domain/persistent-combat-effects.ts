import type { Character } from './types';
import type { AppliedCombatEffect } from '../combat/types';

export function getPersistentCombatEffects(
  character: Pick<Character, 'extensions'>,
  now?: number,
): AppliedCombatEffect[] {
  const saved = character.extensions.persistentCombatEffects;
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((effect): effect is AppliedCombatEffect => {
      if (typeof effect !== 'object' || effect === null) return false;
      if (!('id' in effect) || typeof effect.id !== 'string') return false;
      if (!('category' in effect) || typeof effect.category !== 'string') return false;
      if (!('persistent' in effect) || effect.persistent !== true) return false;
      return !(
        now !== undefined &&
        'expiresAtWorldTime' in effect &&
        typeof effect.expiresAtWorldTime === 'number' &&
        effect.expiresAtWorldTime <= now
      );
    })
    .map((effect) => ({
      ...effect,
      source: effect.source && { ...effect.source },
      sourcePotencies: effect.sourcePotencies && { ...effect.sourcePotencies },
      mechanics: effect.mechanics && structuredClone(effect.mechanics),
    }));
}
