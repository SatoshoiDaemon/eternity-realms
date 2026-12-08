import type { RaceDefinition } from '../content/schema';
import type { AppliedCombatEffect } from '../combat/types';
import type { Character } from './types';

export function getRacialHeight(character: Character, race: RaceDefinition): number | undefined {
  const scaling = race.racialMechanics?.heightScaling;
  const profile = race.racialMechanics?.heightProfile;
  if (!scaling && !profile) return undefined;
  if (profile?.formId !== undefined && character.racialForm !== profile.formId) return undefined;
  const extensionKey = profile?.extensionKey ?? scaling!.extensionKey;
  const defaultMeters = profile?.defaultMeters ?? scaling!.defaultMeters;
  const savedHeight = character.extensions[extensionKey];
  if (typeof savedHeight !== 'number' || !Number.isFinite(savedHeight) || savedHeight <= 0) {
    return defaultMeters;
  }
  const minimumMeters = profile?.minimumMeters ?? scaling?.minimumMeters ?? 0;
  const maximumMeters = profile?.maximumMeters ?? Number.POSITIVE_INFINITY;
  return Math.min(maximumMeters, Math.max(minimumMeters, savedHeight));
}

export function setRacialHeight(
  character: Character,
  race: RaceDefinition,
  heightMeters: number,
): Character {
  const scaling = race.racialMechanics?.heightScaling;
  const profile = race.racialMechanics?.heightProfile;
  if (!scaling && !profile) {
    throw new Error(`Race ${race.id} does not define height scaling or a height profile.`);
  }
  if (profile?.formId !== undefined && character.racialForm !== profile.formId) {
    throw new Error(`Racial height profile requires the racial form ${profile.formId}.`);
  }
  if (!Number.isFinite(heightMeters)) throw new Error('Racial height must be a finite number.');
  if (heightMeters <= 0) throw new Error('Racial height must be a positive number.');
  const minimumMeters = profile?.minimumMeters ?? scaling?.minimumMeters;
  const maximumMeters = profile?.maximumMeters;
  if (minimumMeters !== undefined && heightMeters < minimumMeters) {
    throw new Error(`Racial height cannot be below the minimum height of ${minimumMeters}m.`);
  }
  if (maximumMeters !== undefined && heightMeters > maximumMeters) {
    throw new Error(`Racial height cannot exceed the maximum height of ${maximumMeters}m.`);
  }
  const extensionKey = profile?.extensionKey ?? scaling!.extensionKey;
  return {
    ...character,
    extensions: { ...character.extensions, [extensionKey]: heightMeters },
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
