import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import type { Character } from './types';
import {
  getRacialRestCombatConfiguration,
  getRacialRestStatusEffects,
  getRacialRestState,
  recordRacialRestCombats,
  reconcileRacialRest,
  satisfyRacialRest,
} from './racial-rest';

const content = loadOfficialContent();
const doll = content.races.get('doll')!;
const need = doll.racialMechanics!.restNeed!;
const character = (extensions: Record<string, unknown> = {}): Character => ({
  ...createCharacter({ id: 'doll-hero', name: 'Boneco', raceId: 'doll', classId: 'wanderer' }),
  extensions,
});

describe('declarative racial rest', () => {
  it('declares the Doll recovery activity, four-day grace, and accumulating fight penalties', () => {
    expect(need).toMatchObject({
      id: 'doll-rest',
      activityId: 'activity:doll-rest',
      graceDurationMs: 4 * 86_400_000,
      recoveryDurationMs: 3 * 3_600_000,
      penaltyEffects: [
        { id: 'core:fragile', category: 'debuff', potency: 1, counter: 1 },
        { id: 'core:attack-reduction', category: 'debuff', potency: 5, counter: 1 },
      ],
    });
  });

  it('initializes without retroactive exhaustion and applies penalties only after four days', () => {
    const fresh = reconcileRacialRest(character(), doll, 1_000);

    expect(getRacialRestState(fresh, doll)).toEqual({
      restedAt: 1_000,
      observedAt: 1_000,
      combatsSinceRest: 0,
    });
    expect(getRacialRestStatusEffects(fresh, doll)).toEqual([]);
    const exactlyFourDays = reconcileRacialRest(fresh, doll, 1_000 + need.graceDurationMs);
    expect(getRacialRestStatusEffects(exactlyFourDays, doll)).toEqual([]);

    const overdue = reconcileRacialRest(fresh, doll, 1_001 + need.graceDurationMs);
    expect(getRacialRestStatusEffects(overdue, doll)).toEqual([
      expect.objectContaining({ id: 'core:fragile', potency: 1, counter: 1 }),
      expect.objectContaining({ id: 'core:attack-reduction', potency: 5, counter: 1 }),
    ]);
  });

  it('increments one cumulative penalty stack per post-grace combat and exposes simulation data', () => {
    const atRestStart = reconcileRacialRest(character(), doll, 0);
    const overdue = reconcileRacialRest(atRestStart, doll, 5 * 86_400_000);
    const firstConfiguration = getRacialRestCombatConfiguration(overdue, doll)!;

    expect(firstConfiguration).toMatchObject({
      afterWorldTimeMs: 4 * 86_400_000,
      previousCombats: 0,
    });
    const afterFirstFight = recordRacialRestCombats(overdue, doll, 1);
    expect(getRacialRestState(afterFirstFight, doll)?.combatsSinceRest).toBe(1);
    expect(getRacialRestStatusEffects(afterFirstFight, doll)).toEqual([
      expect.objectContaining({ id: 'core:fragile', potency: 2 }),
      expect.objectContaining({ id: 'core:attack-reduction', potency: 10 }),
    ]);
    expect(getRacialRestCombatConfiguration(afterFirstFight, doll)?.previousCombats).toBe(1);
    expect(recordRacialRestCombats(overdue, doll, 0)).toBe(overdue);
  });

  it('defaults zero status values and rejects rest-state arithmetic overflow', () => {
    const zeroValueRace = {
      ...doll,
      racialMechanics: {
        ...doll.racialMechanics!,
        restNeed: {
          ...need,
          penaltyEffects: need.penaltyEffects.map((effect) => {
            const zeroValueEffect = { ...effect, potency: 0, counter: 0 };
            delete zeroValueEffect.source;
            return zeroValueEffect;
          }),
        },
      },
    };
    const overdue = character({
      racialRestNeeds: {
        [need.id]: { restedAt: 0, observedAt: need.graceDurationMs + 1, combatsSinceRest: 0 },
      },
    });
    expect(getRacialRestStatusEffects(overdue, zeroValueRace)).toEqual([
      expect.objectContaining({ potency: 1, counter: 1, source: { kind: 'race', id: doll.id } }),
      expect.objectContaining({ potency: 1, counter: 1, source: { kind: 'race', id: doll.id } }),
    ]);

    const unsafeDeadline = character({
      racialRestNeeds: {
        [need.id]: {
          restedAt: Number.MAX_SAFE_INTEGER,
          observedAt: Number.MAX_SAFE_INTEGER,
          combatsSinceRest: 0,
        },
      },
    });
    expect(() => getRacialRestCombatConfiguration(unsafeDeadline, doll)).toThrow(
      'grace deadline exceeds the safe integer range',
    );

    const unsafeCombatCount = character({
      racialRestNeeds: {
        [need.id]: {
          restedAt: 0,
          observedAt: 0,
          combatsSinceRest: Number.MAX_SAFE_INTEGER,
        },
      },
    });
    expect(() => recordRacialRestCombats(unsafeCombatCount, doll, 1)).toThrow(
      'combat count exceeds the safe integer range',
    );
  });

  it('resets fatigue only after completing the declared multi-hour rest activity', () => {
    const atRestStart = reconcileRacialRest(character(), doll, 0);
    const overdue = reconcileRacialRest(atRestStart, doll, 5 * 86_400_000);
    const withTwoFights = recordRacialRestCombats(overdue, doll, 2);
    const completedAt = 5 * 86_400_000 + need.recoveryDurationMs;

    expect(
      satisfyRacialRest(
        withTwoFights,
        doll,
        need.activityId,
        need.recoveryDurationMs - 1,
        completedAt,
      ),
    ).toMatchObject({ satisfied: false, character: withTwoFights });
    expect(
      satisfyRacialRest(
        withTwoFights,
        doll,
        'activity:training',
        need.recoveryDurationMs,
        completedAt,
      ),
    ).toMatchObject({ satisfied: false, character: withTwoFights });
    const rested = satisfyRacialRest(
      withTwoFights,
      doll,
      need.activityId,
      need.recoveryDurationMs,
      completedAt,
    );

    expect(rested.satisfied).toBe(true);
    expect(getRacialRestState(rested.character, doll)).toEqual({
      restedAt: completedAt,
      observedAt: completedAt,
      combatsSinceRest: 0,
    });
    expect(getRacialRestStatusEffects(rested.character, doll)).toEqual([]);
  });

  it('ignores other races, repairs malformed legacy state, and preserves a monotonic clock', () => {
    const human = { ...character(), raceId: 'human' };
    expect(reconcileRacialRest(human, doll, 10)).toBe(human);
    expect(getRacialRestState(human, doll)).toBeUndefined();
    expect(getRacialRestStatusEffects(human, doll)).toEqual([]);
    expect(getRacialRestCombatConfiguration(human, doll)).toBeUndefined();
    expect(
      satisfyRacialRest(human, doll, need.activityId, need.recoveryDurationMs, 10),
    ).toMatchObject({ satisfied: false, character: human });
    const humanRace = content.races.get('human')!;
    expect(getRacialRestStatusEffects(human, humanRace)).toEqual([]);
    expect(getRacialRestCombatConfiguration(human, humanRace)).toBeUndefined();
    expect(recordRacialRestCombats(human, humanRace, 1)).toBe(human);
    expect(
      satisfyRacialRest(human, humanRace, need.activityId, need.recoveryDurationMs, 10),
    ).toMatchObject({ satisfied: false, character: human });
    const uninitializedDoll = character();
    expect(recordRacialRestCombats(uninitializedDoll, doll, 1)).toBe(uninitializedDoll);

    const malformed = character({
      racialRestNeeds: {
        'doll-rest': { restedAt: -1, observedAt: Number.NaN, combatsSinceRest: -5 },
      },
    });
    const normalized = reconcileRacialRest(malformed, doll, 20);
    expect(getRacialRestState(normalized, doll)).toEqual({
      restedAt: 20,
      observedAt: 20,
      combatsSinceRest: 0,
    });
    const later = reconcileRacialRest(normalized, doll, 30);
    expect(reconcileRacialRest(later, doll, 25)).toEqual(later);
    expect(
      satisfyRacialRest(character(), doll, need.activityId, need.recoveryDurationMs, 45),
    ).toMatchObject({
      satisfied: true,
      character: {
        extensions: {
          racialRestNeeds: { [need.id]: { restedAt: 45, observedAt: 45, combatsSinceRest: 0 } },
        },
      },
    });
  });

  it('validates rest timestamps and combat counts', () => {
    expect(() => reconcileRacialRest(character(), doll, -1)).toThrow('valid non-negative epoch');
    expect(() =>
      satisfyRacialRest(character(), doll, need.activityId, need.recoveryDurationMs, 1.5),
    ).toThrow('valid non-negative epoch');
    expect(() => recordRacialRestCombats(character(), doll, -1)).toThrow(
      'combat count must be a non-negative safe integer',
    );
    expect(() => satisfyRacialRest(character(), doll, need.activityId, -1, 1)).toThrow(
      'rest duration must be a non-negative safe integer',
    );
  });
});
