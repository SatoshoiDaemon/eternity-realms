import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

export type RacialConsciousnessShutdownConfig = NonNullable<
  NonNullable<RaceDefinition['racialMechanics']>['consciousnessShutdown']
>;

export function getRacialConsciousnessShutdown(
  character: Character,
  race: RaceDefinition,
): RacialConsciousnessShutdownConfig | undefined {
  const configuration = race.racialMechanics?.consciousnessShutdown;
  if (!configuration || character.raceId !== race.id) return undefined;
  return configuration &&
    (character.extensions[configuration.extensionKey] === true ||
      character.extensions.combatHp === 0)
    ? configuration
    : undefined;
}

export function restoreRacialConsciousness(
  character: Character,
  race: RaceDefinition,
  maximumHp: number,
): Character {
  const configuration = race.racialMechanics?.consciousnessShutdown;
  if (!configuration) {
    throw new Error(`Race ${race.id} does not have a consciousness shutdown mechanic.`);
  }
  if (!getRacialConsciousnessShutdown(character, race)) {
    throw new Error(`Race ${race.id} does not have a shut-down consciousness to restore.`);
  }
  if (!Number.isSafeInteger(maximumHp) || maximumHp <= 0) {
    throw new Error('Restored character HP must be a positive safe integer.');
  }
  return {
    ...character,
    extensions: {
      ...character.extensions,
      [configuration.extensionKey]: false,
      combatHp: maximumHp,
    },
  };
}
