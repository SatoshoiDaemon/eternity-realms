import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import type { Character } from './types';
import {
  getRacialNeedMissedIntervals,
  getRacialNeedPenalties,
  getRacialNeedStatusEffects,
  reconcileRacialNeeds,
  satisfyRacialNeed,
} from './racial-needs';

const content = loadOfficialContent();
const vampire = content.races.get('vampire')!;
const need = {
  id: 'blood',
  itemId: 'blood-vial',
  intervalMs: 86_400_000,
  graceIntervals: 3,
  powerIds: ['race:vampire:regeneration', 'racial-form:bat', 'racial-form:wolf'],
  attributeMultiplierAfterPowers: 0.9,
};
const race = {
  ...vampire,
  racialMechanics: { ...vampire.racialMechanics!, needs: [need] },
};
const character = (extensions: Record<string, unknown> = {}): Character => ({
  ...createCharacter({
    id: 'vampire-hero',
    name: 'Vampire',
    raceId: 'vampire',
    classId: 'wanderer',
  }),
  extensions,
});

describe('declarative racial needs', () => {
  it('declares the Oni human-meat need and its week-long deprivation status', () => {
    const oni = content.races.get('oni')!;

    expect(oni.racialMechanics?.needs).toContainEqual(
      expect.objectContaining({
        id: 'human-flesh',
        itemId: 'human-meat',
        intervalMs: 7 * 86_400_000,
        graceIntervals: 0,
        penaltyEffect: {
          id: 'core:painful-wounds',
          category: 'debuff',
          potency: 1,
          counter: 0,
          persistent: true,
        },
      }),
    );
  });

  it('activates the configured Oni status after one week and clears it when fed', () => {
    const oni = content.races.get('oni')!;
    const need = oni.racialMechanics!.needs.find(({ id }) => id === 'human-flesh')!;
    const hero = {
      ...createCharacter({ id: 'oni-hero', name: 'Oni', raceId: 'oni', classId: 'wanderer' }),
    };
    const start = reconcileRacialNeeds(hero, oni, 1_000);

    expect(getRacialNeedStatusEffects(start, oni)).toEqual([]);
    const starved = reconcileRacialNeeds(start, oni, 1_000 + need.intervalMs);
    expect(getRacialNeedStatusEffects(starved, oni)).toEqual([
      expect.objectContaining({
        id: 'core:painful-wounds',
        category: 'debuff',
        potency: 1,
        counter: 0,
        persistent: true,
        source: { kind: 'race', id: 'oni' },
      }),
    ]);

    const fed = satisfyRacialNeed(starved, oni, need.id, need.itemId, 1_000 + need.intervalMs);
    expect(getRacialNeedStatusEffects(fed, oni)).toEqual([]);
    expect(getRacialNeedStatusEffects(starved, content.races.get('vampire')!)).toEqual([]);
  });

  it('keeps Slimes free from food and sleep needs', () => {
    const slimeRace = content.races.get('slime')!;
    const slime = { ...character(), raceId: 'slime' };

    expect(slimeRace.racialMechanics?.needs).toEqual([]);
    expect(reconcileRacialNeeds(slime, slimeRace, 10_000)).toBe(slime);
    expect(getRacialNeedPenalties(slime, slimeRace)).toEqual({
      suppressedPowerIds: [],
      attributeMultiplier: 1,
    });
  });

  it('initializes needs for legacy saves without retroactive starvation and ignores races without needs', () => {
    const legacy = character();
    const initialized = reconcileRacialNeeds(legacy, race, 10_000);

    expect(initialized.extensions.racialNeeds).toEqual({
      blood: { fedAt: 10_000, observedAt: 10_000, missedIntervals: 0 },
    });
    const noNeedRace = {
      ...vampire,
      racialMechanics: { ...vampire.racialMechanics!, needs: [] },
    };
    expect(reconcileRacialNeeds(legacy, noNeedRace, 10_000)).toBe(legacy);
    expect(getRacialNeedPenalties(initialized, race)).toEqual({
      suppressedPowerIds: [],
      attributeMultiplier: 1,
    });
    const noMechanics = { ...race, racialMechanics: undefined };
    expect(reconcileRacialNeeds(legacy, noMechanics, 10_000)).toBe(legacy);
    expect(getRacialNeedPenalties(legacy, noMechanics)).toEqual({
      suppressedPowerIds: [],
      attributeMultiplier: 1,
    });
    expect(() => satisfyRacialNeed(legacy, noMechanics, 'blood', 'blood-vial', 10_000)).toThrow(
      'Unknown racial need',
    );
    expect(reconcileRacialNeeds(legacy, { ...race, id: 'human' }, 10_000)).toBe(legacy);
  });

  it('advances need intervals offline, preserves a monotonic clock, and loses deterministic powers before attributes', () => {
    const start = reconcileRacialNeeds(character(), race, 0);
    const dayFour = reconcileRacialNeeds(start, race, 4 * need.intervalMs);
    const penaltiesAtDayFour = getRacialNeedPenalties(dayFour, race);
    expect(penaltiesAtDayFour.suppressedPowerIds).toHaveLength(1);
    expect(penaltiesAtDayFour.attributeMultiplier).toBe(1);

    const daySix = reconcileRacialNeeds(dayFour, race, 6 * need.intervalMs);
    const penaltiesAtDaySix = getRacialNeedPenalties(daySix, race);
    expect(penaltiesAtDaySix.suppressedPowerIds).toHaveLength(3);
    expect(new Set(penaltiesAtDaySix.suppressedPowerIds).size).toBe(3);
    expect(penaltiesAtDaySix.attributeMultiplier).toBe(1);
    expect(
      getRacialNeedPenalties(reconcileRacialNeeds(start, race, 6 * need.intervalMs), race),
    ).toEqual(penaltiesAtDaySix);

    const daySeven = reconcileRacialNeeds(daySix, race, 7 * need.intervalMs);
    expect(getRacialNeedPenalties(daySeven, race).attributeMultiplier).toBe(0.9);

    const clockRollback = reconcileRacialNeeds(daySix, race, 2 * need.intervalMs);
    expect(clockRollback).toEqual(daySix);
  });

  it('fully suppresses powers and compounds the configured attribute loss without an artificial cap', () => {
    const initial = reconcileRacialNeeds(character(), race, 0);
    const longStarvation = reconcileRacialNeeds(initial, race, 16 * need.intervalMs);

    expect(getRacialNeedPenalties(longStarvation, race)).toMatchObject({
      suppressedPowerIds: expect.arrayContaining(need.powerIds),
      attributeMultiplier: 0.9 ** 10,
    });
    expect(getRacialNeedPenalties(longStarvation, race).suppressedPowerIds).toHaveLength(3);
  });

  it('normalizes malformed old extension values from saves created before racial needs', () => {
    const old = character({ racialNeeds: ['legacy-shape', { unrelated: true }] });
    const normalized = reconcileRacialNeeds(old, race, 20);

    expect(normalized.extensions.racialNeeds).toEqual({
      blood: { fedAt: 20, observedAt: 20, missedIntervals: 0 },
    });
    const invalidTimestamps = character({
      racialNeeds: { blood: { fedAt: -1, observedAt: Number.NaN, missedIntervals: -1 } },
    });
    expect(reconcileRacialNeeds(invalidTimestamps, race, 30).extensions.racialNeeds).toEqual({
      blood: { fedAt: 30, observedAt: 30, missedIntervals: 0 },
    });
    expect(getRacialNeedMissedIntervals(character({ racialNeeds: null }), 'blood')).toBe(0);
  });

  it('feeds the matching need, clears its consequences, and rejects unknown or unrelated food', () => {
    const starved = reconcileRacialNeeds(character(), race, 0);
    const old = reconcileRacialNeeds(starved, race, 6 * need.intervalMs);
    const fed = satisfyRacialNeed(old, race, 'blood', 'blood-vial', 6 * need.intervalMs);

    expect(getRacialNeedPenalties(fed, race)).toEqual({
      suppressedPowerIds: [],
      attributeMultiplier: 1,
    });
    expect(() => satisfyRacialNeed(old, race, 'blood', 'hearty-stew', 10)).toThrow(
      'does not satisfy racial need',
    );
    expect(() => satisfyRacialNeed(old, race, 'missing', 'blood-vial', 10)).toThrow(
      'Unknown racial need',
    );
    expect(() =>
      satisfyRacialNeed({ ...character(), raceId: 'human' }, race, 'blood', 'blood-vial', 10),
    ).toThrow('own race');
    const missingWatermark = character({
      racialNeeds: { blood: { fedAt: 5, missedIntervals: 4 } },
    });
    expect(
      satisfyRacialNeed(missingWatermark, race, 'blood', 'blood-vial', 10).extensions.racialNeeds,
    ).toEqual({ blood: { fedAt: 10, observedAt: 10, missedIntervals: 0 } });
  });

  it('validates timestamps and safely ignores malformed saved penalty counters', () => {
    const initialized = reconcileRacialNeeds(character(), race, 10);
    expect(() => reconcileRacialNeeds(initialized, race, -1)).toThrow('valid non-negative epoch');
    expect(() => satisfyRacialNeed(initialized, race, 'blood', 'blood-vial', 1.5)).toThrow(
      'valid non-negative epoch',
    );
    const malformed = character({
      racialNeeds: { blood: { fedAt: 0, observedAt: 0, missedIntervals: Number.NaN } },
    });
    expect(getRacialNeedPenalties(malformed, race)).toEqual({
      suppressedPowerIds: [],
      attributeMultiplier: 1,
    });
  });

  it('uses stable lexical ordering for a hash collision and supports needs without attribute penalties', () => {
    const collisionNeed = {
      ...need,
      powerIds: ['p9qzeAgdL3s', 'p6CSDFklCKd'],
      attributeMultiplierAfterPowers: undefined,
    };
    const collisionRace = {
      ...race,
      racialMechanics: { ...race.racialMechanics!, needs: [collisionNeed] },
    };
    const starving = character({
      racialNeeds: { blood: { fedAt: 0, observedAt: 5 * need.intervalMs, missedIntervals: 5 } },
    });

    expect(getRacialNeedPenalties(starving, collisionRace)).toMatchObject({
      suppressedPowerIds: expect.arrayContaining(collisionNeed.powerIds),
      attributeMultiplier: 1,
    });
  });
});
