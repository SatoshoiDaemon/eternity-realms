import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

export type RacialCombatShutdownConfig = NonNullable<
  NonNullable<RaceDefinition['racialMechanics']>['combatShutdown']
>;

export interface ActiveRacialCombatShutdown extends RacialCombatShutdownConfig {
  untilMs: number;
  remainingMs: number;
}

export function getActiveRacialCombatShutdown(
  character: Character,
  race: RaceDefinition,
  nowMs: number,
): ActiveRacialCombatShutdown | undefined {
  const config = race.racialMechanics?.combatShutdown;
  if (!config || !Number.isSafeInteger(nowMs) || nowMs < 0) return undefined;
  const value = character.extensions[config.extensionKey];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= nowMs) {
    return undefined;
  }
  return { ...config, untilMs: value, remainingMs: value - nowMs };
}
