import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

type RacialRestNeed = NonNullable<RaceDefinition['racialMechanics']>['restNeed'];
type ConfiguredRestNeed = NonNullable<RacialRestNeed>;
export type RacialRestStatusEffect = ConfiguredRestNeed['penaltyEffects'][number] & {
  potency: number;
  counter: number;
  source: NonNullable<ConfiguredRestNeed['penaltyEffects'][number]['source']>;
};

export interface RacialRestState {
  restedAt: number;
  observedAt: number;
  combatsSinceRest: number;
}

export interface RacialRestCombatConfiguration {
  afterWorldTimeMs: number;
  previousCombats: number;
  penaltyEffects: ConfiguredRestNeed['penaltyEffects'];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validEpoch(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validateNow(now: number): void {
  if (!validEpoch(now)) throw new Error('Racial rest time must be a valid non-negative epoch.');
}

function validateCombatCount(count: number): void {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error('Racial rest combat count must be a non-negative safe integer.');
  }
}

function needForRace(race: RaceDefinition): ConfiguredRestNeed | undefined {
  return race.racialMechanics?.restNeed;
}

function storedNeeds(character: Character): Record<string, unknown> {
  const value = character.extensions.racialRestNeeds;
  return isRecord(value) ? value : {};
}

function readState(value: unknown): Partial<RacialRestState> {
  if (!isRecord(value)) return {};
  return {
    ...(validEpoch(value.restedAt) ? { restedAt: value.restedAt } : {}),
    ...(validEpoch(value.observedAt) ? { observedAt: value.observedAt } : {}),
    ...(typeof value.combatsSinceRest === 'number' &&
    Number.isSafeInteger(value.combatsSinceRest) &&
    value.combatsSinceRest >= 0
      ? { combatsSinceRest: value.combatsSinceRest }
      : {}),
  };
}

function restDeadline(restedAt: number, need: ConfiguredRestNeed): number {
  const deadline = restedAt + need.graceDurationMs;
  if (!Number.isSafeInteger(deadline)) {
    throw new Error('Racial rest grace deadline exceeds the safe integer range.');
  }
  return deadline;
}

export function getRacialRestState(
  character: Character,
  race: RaceDefinition,
): RacialRestState | undefined {
  const need = needForRace(race);
  if (character.raceId !== race.id || !need) return undefined;
  const saved = readState(storedNeeds(character)[need.id]);
  if (
    saved.restedAt === undefined ||
    saved.observedAt === undefined ||
    saved.combatsSinceRest === undefined
  ) {
    return undefined;
  }
  return {
    restedAt: saved.restedAt,
    observedAt: saved.observedAt,
    combatsSinceRest: saved.combatsSinceRest,
  };
}

export function reconcileRacialRest(
  character: Character,
  race: RaceDefinition,
  now: number,
): Character {
  validateNow(now);
  const need = needForRace(race);
  if (character.raceId !== race.id || !need) return character;

  const saved = storedNeeds(character);
  const previous = readState(saved[need.id]);
  const restedAt = previous.restedAt ?? now;
  const observedAt = Math.max(now, previous.observedAt ?? now, restedAt);
  const nextState: RacialRestState = {
    restedAt,
    observedAt,
    combatsSinceRest: previous.combatsSinceRest ?? 0,
  };
  if (
    isRecord(character.extensions.racialRestNeeds) &&
    JSON.stringify(saved[need.id]) === JSON.stringify(nextState)
  ) {
    return character;
  }
  return {
    ...character,
    extensions: {
      ...character.extensions,
      racialRestNeeds: { ...saved, [need.id]: nextState },
    },
  };
}

export function getRacialRestStatusEffects(
  character: Character,
  race: RaceDefinition,
): RacialRestStatusEffect[] {
  const need = needForRace(race);
  const state = getRacialRestState(character, race);
  if (!need || !state) return [];
  if (state.observedAt <= restDeadline(state.restedAt, need)) return [];
  const nextCombatCount = state.combatsSinceRest + 1;
  return need.penaltyEffects.map((effect) => ({
    ...effect,
    potency: (effect.potency || 1) * nextCombatCount,
    counter: effect.counter || 1,
    source: effect.source ?? { kind: 'race', id: race.id },
  }));
}

export function getRacialRestCombatConfiguration(
  character: Character,
  race: RaceDefinition,
): RacialRestCombatConfiguration | undefined {
  const need = needForRace(race);
  const state = getRacialRestState(character, race);
  if (!need || !state) return undefined;
  return {
    afterWorldTimeMs: restDeadline(state.restedAt, need),
    previousCombats: state.combatsSinceRest,
    penaltyEffects: need.penaltyEffects.map((effect) => ({ ...effect })),
  };
}

export function recordRacialRestCombats(
  character: Character,
  race: RaceDefinition,
  combatCount: number,
): Character {
  validateCombatCount(combatCount);
  if (combatCount === 0) return character;
  const need = needForRace(race);
  const state = getRacialRestState(character, race);
  if (!need || !state) return character;
  const combatsSinceRest = state.combatsSinceRest + combatCount;
  if (!Number.isSafeInteger(combatsSinceRest)) {
    throw new Error('Racial rest combat count exceeds the safe integer range.');
  }
  const saved = storedNeeds(character);
  return {
    ...character,
    extensions: {
      ...character.extensions,
      racialRestNeeds: {
        ...saved,
        [need.id]: { ...state, combatsSinceRest },
      },
    },
  };
}

export function satisfyRacialRest(
  character: Character,
  race: RaceDefinition,
  activityId: string,
  durationMs: number,
  now: number,
): { character: Character; satisfied: boolean } {
  validateNow(now);
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) {
    throw new Error('Racial rest duration must be a non-negative safe integer.');
  }
  const need = needForRace(race);
  if (
    character.raceId !== race.id ||
    !need ||
    activityId !== need.activityId ||
    durationMs < need.recoveryDurationMs
  ) {
    return { character, satisfied: false };
  }

  const previous = getRacialRestState(character, race);
  const observedAt = Math.max(now, previous?.observedAt ?? now, previous?.restedAt ?? now);
  const saved = storedNeeds(character);
  return {
    character: {
      ...character,
      extensions: {
        ...character.extensions,
        racialRestNeeds: {
          ...saved,
          [need.id]: { restedAt: observedAt, observedAt, combatsSinceRest: 0 },
        },
      },
    },
    satisfied: true,
  };
}
