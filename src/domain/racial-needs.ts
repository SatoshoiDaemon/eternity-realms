import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

type RacialNeed = NonNullable<RaceDefinition['racialMechanics']>['needs'][number];
export type RacialNeedStatusEffect = NonNullable<RacialNeed['penaltyEffect']> & {
  source: NonNullable<NonNullable<RacialNeed['penaltyEffect']>['source']>;
};

interface SavedNeedState {
  fedAt: number;
  observedAt: number;
  missedIntervals: number;
}

export interface RacialNeedPenalties {
  suppressedPowerIds: string[];
  attributeMultiplier: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validEpoch(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validateNow(now: number): void {
  if (!validEpoch(now)) throw new Error('Racial need time must be a valid non-negative epoch.');
}

function savedNeeds(character: Character): Record<string, unknown> {
  const value = character.extensions.racialNeeds;
  return isRecord(value) ? value : {};
}

function readNeedState(value: unknown): Partial<SavedNeedState> {
  if (!isRecord(value)) return {};
  return {
    ...(typeof value.fedAt === 'number' && validEpoch(value.fedAt) ? { fedAt: value.fedAt } : {}),
    ...(typeof value.observedAt === 'number' && validEpoch(value.observedAt)
      ? { observedAt: value.observedAt }
      : {}),
    ...(typeof value.missedIntervals === 'number' &&
    Number.isSafeInteger(value.missedIntervals) &&
    value.missedIntervals >= 0
      ? { missedIntervals: value.missedIntervals }
      : {}),
  };
}

function stateForNeed(
  saved: unknown,
  need: NonNullable<RaceDefinition['racialMechanics']>['needs'][number],
  now: number,
): SavedNeedState {
  const previous = readNeedState(saved);
  const observedAt = Math.max(now, previous.observedAt ?? now);
  const fedAt = previous.fedAt ?? observedAt;
  return {
    fedAt,
    observedAt,
    missedIntervals: Math.floor(Math.max(0, observedAt - fedAt) / need.intervalMs),
  };
}

export function reconcileRacialNeeds(
  character: Character,
  race: RaceDefinition,
  now: number,
): Character {
  validateNow(now);
  const needs = race.racialMechanics?.needs ?? [];
  if (race.id !== character.raceId || needs.length === 0) return character;

  const previousNeeds = savedNeeds(character);
  const nextNeeds = { ...previousNeeds };
  let changed = !isRecord(character.extensions.racialNeeds);
  for (const need of needs) {
    const nextState = stateForNeed(previousNeeds[need.id], need, now);
    if (JSON.stringify(previousNeeds[need.id]) !== JSON.stringify(nextState)) changed = true;
    nextNeeds[need.id] = nextState;
  }
  if (!changed) return character;
  return {
    ...character,
    extensions: { ...character.extensions, racialNeeds: nextNeeds },
  };
}

export function satisfyRacialNeed(
  character: Character,
  race: RaceDefinition,
  needId: string,
  itemId: string,
  now: number,
): Character {
  validateNow(now);
  if (character.raceId !== race.id) {
    throw new Error('A character can only satisfy the need of their own race.');
  }
  const need = race.racialMechanics?.needs.find((candidate) => candidate.id === needId);
  if (!need) throw new Error(`Unknown racial need: ${needId}.`);
  if (need.itemId !== itemId) {
    throw new Error(`Item ${itemId} does not satisfy racial need ${needId}.`);
  }
  const previousNeeds = savedNeeds(character);
  const previous = readNeedState(previousNeeds[need.id]);
  const observedAt = Math.max(now, previous.observedAt ?? now);
  const nextNeeds = {
    ...previousNeeds,
    [need.id]: { fedAt: observedAt, observedAt, missedIntervals: 0 },
  };
  return {
    ...character,
    extensions: { ...character.extensions, racialNeeds: nextNeeds },
  };
}

function stableHash(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

function orderedPowers(characterId: string, needId: string, powerIds: string[]): string[] {
  return [...new Set(powerIds)].sort((left, right) => {
    const leftHash = stableHash(`${characterId}:${needId}:${left}`);
    const rightHash = stableHash(`${characterId}:${needId}:${right}`);
    return leftHash - rightHash || left.localeCompare(right);
  });
}

export function getRacialNeedMissedIntervals(character: Character, needId: string): number {
  return readNeedState(savedNeeds(character)[needId]).missedIntervals ?? 0;
}

export function getRacialNeedStatusEffects(
  character: Character,
  race: RaceDefinition,
): RacialNeedStatusEffect[] {
  if (character.raceId !== race.id) return [];
  const saved = savedNeeds(character);
  return (race.racialMechanics?.needs ?? []).flatMap((need) => {
    const missedIntervals = readNeedState(saved[need.id]).missedIntervals ?? 0;
    if (missedIntervals <= need.graceIntervals || !need.penaltyEffect) return [];
    return [
      {
        ...need.penaltyEffect,
        source: need.penaltyEffect.source ?? { kind: 'race', id: race.id },
      },
    ];
  });
}

export function getRacialNeedPenalties(
  character: Character,
  race: RaceDefinition,
): RacialNeedPenalties {
  if (character.raceId !== race.id) return { suppressedPowerIds: [], attributeMultiplier: 1 };
  const saved = savedNeeds(character);
  const suppressedPowerIds: string[] = [];
  let attributeMultiplier = 1;
  for (const need of race.racialMechanics?.needs ?? []) {
    const missedIntervals = readNeedState(saved[need.id]).missedIntervals ?? 0;
    const starvationIntervals = Math.max(0, missedIntervals - need.graceIntervals);
    const powers = orderedPowers(character.id, need.id, need.powerIds);
    const suppressedCount = Math.min(powers.length, starvationIntervals);
    suppressedPowerIds.push(...powers.slice(0, suppressedCount));
    const attributeLossIntervals = Math.max(0, starvationIntervals - powers.length);
    if (need.attributeMultiplierAfterPowers !== undefined) {
      attributeMultiplier *= Math.pow(need.attributeMultiplierAfterPowers, attributeLossIntervals);
    }
  }
  return { suppressedPowerIds, attributeMultiplier };
}
