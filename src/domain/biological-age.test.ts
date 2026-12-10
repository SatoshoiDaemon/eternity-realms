import { describe, expect, it } from 'vitest';
import type { RaceDefinition } from '../content/schema';
import { createCharacter } from './model';
import { getBiologicalAgeYears, initializeBiologicalAge } from './biological-age';
import type { Character } from './types';

const yearMs = 365 * 24 * 60 * 60 * 1_000;

function character(extensions: Record<string, unknown> = {}): Character {
  return {
    ...createCharacter({ id: 'age-hero', name: 'Hero', raceId: 'human', classId: 'wanderer' }),
    extensions,
  };
}

function race(rateMultiplier?: number): RaceDefinition {
  return {
    id: 'test:age-rate',
    racialMechanics:
      rateMultiplier === undefined ? {} : { biologicalAgeRateMultiplier: rateMultiplier },
  } as RaceDefinition;
}

describe('biological age', () => {
  it('starts new or legacy characters at eighteen and initializes their saved clock once', () => {
    const initial = character({ keeps: 'existing-extension' });
    expect(getBiologicalAgeYears(initial, undefined, 1_000)).toBe(18);

    const initialized = initializeBiologicalAge(initial, 1_000);
    expect(initialized.extensions).toEqual({
      keeps: 'existing-extension',
      biologicalAge: { startedAt: 1_000, startingAgeYears: 18 },
    });
    expect(initializeBiologicalAge(initialized, 2_000)).toBe(initialized);
  });

  it('ages by elapsed world time and does not move backward when the clock rolls back', () => {
    const hero = initializeBiologicalAge(character(), 5_000);

    expect(getBiologicalAgeYears(hero, race(), 5_000 + yearMs - 1)).toBe(18);
    expect(getBiologicalAgeYears(hero, race(), 5_000 + yearMs)).toBe(19);
    expect(getBiologicalAgeYears(hero, race(), 1_000)).toBe(18);
  });

  it('applies fractional racial aging rates and supports ageless characters', () => {
    const hero = initializeBiologicalAge(character(), 0);

    expect(getBiologicalAgeYears(hero, race(0.5), yearMs)).toBe(18);
    expect(getBiologicalAgeYears(hero, race(0.5), 2 * yearMs)).toBe(19);
    expect(getBiologicalAgeYears(hero, race(0), 100 * yearMs)).toBe(18);
    expect(getBiologicalAgeYears(hero, race(), yearMs)).toBe(19);
  });

  it.each([
    null,
    [],
    { startedAt: -1, startingAgeYears: 18 },
    { startedAt: 1.5, startingAgeYears: 18 },
    { startedAt: 10, startingAgeYears: '18' },
    { startedAt: 10, startingAgeYears: 18.5 },
    { startedAt: 10, startingAgeYears: -1 },
  ])(
    'uses the legacy default for malformed saved age %j and replaces it at reconciliation',
    (saved) => {
      const legacy = character({ biologicalAge: saved, retained: true });
      expect(getBiologicalAgeYears(legacy, race(), 20)).toBe(18);
      expect(initializeBiologicalAge(legacy, 20).extensions).toEqual({
        biologicalAge: { startedAt: 20, startingAgeYears: 18 },
        retained: true,
      });
    },
  );

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid current epochs %s',
    (now) => {
      expect(() => initializeBiologicalAge(character(), now)).toThrow(
        'Biological age time must be a valid non-negative epoch.',
      );
      expect(() => getBiologicalAgeYears(character(), undefined, now)).toThrow(
        'Biological age time must be a valid non-negative epoch.',
      );
    },
  );

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'rejects an invalid racial aging rate %s',
    (rate) => {
      const hero = initializeBiologicalAge(character(), 0);
      expect(() => getBiologicalAgeYears(hero, race(rate), yearMs)).toThrow(
        'Biological age rate must be finite and non-negative.',
      );
    },
  );

  it('rejects age values that exceed the safe integer range', () => {
    const hero = character({
      biologicalAge: { startedAt: 0, startingAgeYears: Number.MAX_SAFE_INTEGER },
    });

    expect(() => getBiologicalAgeYears(hero, race(), yearMs)).toThrow(
      'Biological age exceeds the safe integer range.',
    );
  });
});
