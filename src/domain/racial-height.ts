import type { RaceDefinition } from '../content/schema';
import type { AppliedCombatEffect } from '../combat/types';
import type { Character } from './types';

export function getRacialHeight(character: Character, race: RaceDefinition): number | undefined {
  const scaling = race.racialMechanics?.heightScaling;
  if (!scaling) return undefined;
  const savedHeight = character.extensions[scaling.extensionKey];
  if (typeof savedHeight !== 'number' || !Number.isFinite(savedHeight)) {
    return scaling.defaultMeters;
  }
  return Math.max(scaling.minimumMeters, savedHeight);
}

export function setRacialHeight(
  character: Character,
  race: RaceDefinition,
  heightMeters: number,
): Character {
  const scaling = race.racialMechanics?.heightScaling;
  if (!scaling) throw new Error(`Race ${race.id} does not define height scaling.`);
  if (!Number.isFinite(heightMeters)) throw new Error('Racial height must be a finite number.');
  if (heightMeters < scaling.minimumMeters) {
    throw new Error(
      `Racial height cannot be below the minimum height of ${scaling.minimumMeters}m.`,
    );
  }
  return {
    ...character,
    extensions: { ...character.extensions, [scaling.extensionKey]: heightMeters },
  };
}

export function getHeightScaledEffects(
  character: Character,
  race: RaceDefinition,
): AppliedCombatEffect[] {
  const scaling = race.racialMechanics?.heightScaling;
  const heightMeters = getRacialHeight(character, race);
  if (!scaling || heightMeters === undefined) return [];
  return scaling.effects.map((effect) => ({
    id: effect.statusId,
    category: effect.category,
    potency:
      effect.basePotency +
      Math.floor((heightMeters - scaling.minimumMeters) / effect.metersPerStep) *
        effect.potencyPerStep,
    counter: effect.counter,
    ...(effect.persistent ? { persistent: true } : {}),
  }));
}
