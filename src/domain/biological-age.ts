import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

const BIOLOGICAL_AGE_EXTENSION = 'biologicalAge';
const DEFAULT_STARTING_AGE_YEARS = 18;
const BIOLOGICAL_YEAR_MS = 365 * 24 * 60 * 60 * 1_000;

interface SavedBiologicalAge {
  startedAt: number;
  startingAgeYears: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidEpoch(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readBiologicalAge(value: unknown): SavedBiologicalAge | undefined {
  if (!isRecord(value)) return undefined;
  if (!isValidEpoch(value.startedAt)) return undefined;
  if (
    typeof value.startingAgeYears !== 'number' ||
    !Number.isSafeInteger(value.startingAgeYears) ||
    value.startingAgeYears < 0
  ) {
    return undefined;
  }
  return {
    startedAt: value.startedAt,
    startingAgeYears: value.startingAgeYears,
  };
}

function validateNow(now: number): void {
  if (!isValidEpoch(now)) {
    throw new Error('Biological age time must be a valid non-negative epoch.');
  }
}

export function initializeBiologicalAge(character: Character, now: number): Character {
  validateNow(now);
  if (readBiologicalAge(character.extensions[BIOLOGICAL_AGE_EXTENSION])) return character;
  return {
    ...character,
    extensions: {
      ...character.extensions,
      [BIOLOGICAL_AGE_EXTENSION]: {
        startedAt: now,
        startingAgeYears: DEFAULT_STARTING_AGE_YEARS,
      },
    },
  };
}

export function getBiologicalAgeYears(
  character: Character,
  race: RaceDefinition | undefined,
  now: number,
): number {
  validateNow(now);
  const saved = readBiologicalAge(character.extensions[BIOLOGICAL_AGE_EXTENSION]);
  if (!saved) return DEFAULT_STARTING_AGE_YEARS;

  const rateMultiplier = race?.racialMechanics?.biologicalAgeRateMultiplier ?? 1;
  if (!Number.isFinite(rateMultiplier) || rateMultiplier < 0) {
    throw new Error('Biological age rate must be finite and non-negative.');
  }
  const elapsedYears = (Math.max(0, now - saved.startedAt) / BIOLOGICAL_YEAR_MS) * rateMultiplier;
  const ageYears = saved.startingAgeYears + Math.floor(elapsedYears);
  if (!Number.isSafeInteger(ageYears)) {
    throw new Error('Biological age exceeds the safe integer range.');
  }
  return ageYears;
}
