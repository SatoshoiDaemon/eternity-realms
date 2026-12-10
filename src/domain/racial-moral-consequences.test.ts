import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createTestState } from '../test/fixtures';
import {
  clearPendingCombatStartEffects,
  getPendingCombatStartEffects,
  queueRacialMoralConsequences,
} from './racial-moral-consequences';

const content = loadOfficialContent();

describe('racial moral consequences', () => {
  it('queues declared consequences for evil activities with the racial source', () => {
    const character = { ...createTestState().character!, raceId: 'angel' };
    const activity = content.activities.get('lift-purse')!;

    const queued = queueRacialMoralConsequences(character, activity, content.races);

    expect(activity.moralAlignment).toBe('evil');
    expect(getPendingCombatStartEffects(queued)).toEqual([
      {
        id: 'core:confusion',
        category: 'control',
        potency: 15,
        counter: 4,
        source: { kind: 'race', id: 'angel' },
      },
      {
        id: 'core:terror',
        category: 'control',
        potency: 15,
        counter: 1,
        source: { kind: 'race', id: 'angel' },
      },
    ]);
  });

  it('preserves the highest Potency and longest duration at equal Potency', () => {
    const character = {
      ...createTestState().character!,
      raceId: 'angel',
      extensions: {
        ...createTestState().character!.extensions,
        pendingCombatStartEffects: [
          {
            id: 'core:confusion',
            category: 'control',
            potency: 16,
            counter: 2,
            source: { kind: 'race', id: 'angel' },
          },
          { id: 'core:charge', category: 'buff' },
        ],
      },
    };
    const queued = queueRacialMoralConsequences(
      character,
      content.activities.get('lift-purse')!,
      content.races,
    );

    expect(getPendingCombatStartEffects(queued)).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 16, counter: 2 }),
    );
    expect(getPendingCombatStartEffects(queued)).toHaveLength(3);

    const equalPotency = queueRacialMoralConsequences(
      {
        ...character,
        extensions: {
          ...character.extensions,
          pendingCombatStartEffects: [
            {
              id: 'core:confusion',
              category: 'control',
              potency: 15,
              counter: 2,
              source: { kind: 'race', id: 'angel' },
            },
          ],
        },
      },
      content.activities.get('lift-purse')!,
      content.races,
    );
    expect(getPendingCombatStartEffects(equalPotency)).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 15, counter: 4 }),
    );

    const greaterPotency = queueRacialMoralConsequences(
      {
        ...character,
        extensions: {
          ...character.extensions,
          pendingCombatStartEffects: [
            {
              id: 'core:confusion',
              category: 'control',
              potency: 14,
              counter: 99,
              source: { kind: 'race', id: 'angel' },
            },
          ],
        },
      },
      content.activities.get('lift-purse')!,
      content.races,
    );
    expect(getPendingCombatStartEffects(greaterPotency)).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 15, counter: 4 }),
    );

    const equalDuration = queueRacialMoralConsequences(
      {
        ...character,
        extensions: {
          ...character.extensions,
          pendingCombatStartEffects: [
            {
              id: 'core:confusion',
              category: 'control',
              potency: 15,
              counter: 4,
              source: { kind: 'race', id: 'angel' },
            },
          ],
        },
      },
      content.activities.get('lift-purse')!,
      content.races,
    );
    expect(getPendingCombatStartEffects(equalDuration)).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 15, counter: 4 }),
    );
  });

  it('uses default Potency and Duração when both saved and declared values are omitted', () => {
    const character = {
      ...createTestState().character!,
      raceId: 'angel',
      extensions: {
        ...createTestState().character!.extensions,
        pendingCombatStartEffects: [
          {
            id: 'core:confusion',
            category: 'control',
            source: { kind: 'race', id: 'angel' },
          },
        ],
      },
    };
    const angel = content.races.get('angel')!;
    const race = {
      ...angel,
      racialMechanics: {
        ...angel.racialMechanics,
        moralConsequences: { evil: [{ id: 'core:confusion', category: 'control' }] },
      },
    } as unknown as typeof angel;

    const queued = queueRacialMoralConsequences(
      character,
      content.activities.get('lift-purse')!,
      new Map([[race.id, race]]),
    );

    expect(getPendingCombatStartEffects(queued)).toHaveLength(1);
    expect(getPendingCombatStartEffects(queued)[0]).toMatchObject({
      id: 'core:confusion',
      source: { kind: 'race', id: 'angel' },
    });
    expect(getPendingCombatStartEffects(queued)[0]).not.toHaveProperty('potency');
    expect(getPendingCombatStartEffects(queued)[0]).not.toHaveProperty('counter');
  });

  it('does not change unrelated races or activities without a matching racial rule', () => {
    const human = createTestState().character!;
    const study = content.activities.get('read-celestial-inscriptions')!;
    const angel = { ...human, raceId: 'angel' };
    const unknownRace = { ...human, raceId: 'unknown-race' };

    expect(
      queueRacialMoralConsequences(human, content.activities.get('lift-purse')!, content.races),
    ).toBe(human);
    expect(queueRacialMoralConsequences(angel, study, content.races)).toBe(angel);
    expect(
      queueRacialMoralConsequences(
        unknownRace,
        content.activities.get('lift-purse')!,
        content.races,
      ),
    ).toBe(unknownRace);
  });

  it('filters malformed saved effects and clears queued effects while preserving other extensions', () => {
    const state = createTestState();
    state.character!.extensions.keptThroughClear = true;
    state.character!.extensions.pendingCombatStartEffects = [
      null,
      [],
      'invalid',
      { id: 'invalid-category' },
      { id: 'invalid-potency', category: 'control', potency: Number.NaN },
      { id: 'invalid-duration', category: 'control', counter: -1 },
      { id: 'invalid-source', category: 'control', source: { kind: 'missing', id: 'x' } },
      { id: '   ', category: 'control' },
      {
        id: 'valid',
        category: 'buff',
        potency: 1,
        counter: 1,
        mechanics: { operations: [] },
        sourcePotencies: { 'source:enemy': 3 },
      },
    ];

    expect(getPendingCombatStartEffects(state.character!)).toEqual([
      {
        id: 'valid',
        category: 'buff',
        potency: 1,
        counter: 1,
        mechanics: { operations: [] },
        sourcePotencies: { 'source:enemy': 3 },
      },
    ]);
    const cleared = clearPendingCombatStartEffects(state.character!);
    expect(cleared.extensions).not.toHaveProperty('pendingCombatStartEffects');
    expect(cleared.extensions.keptThroughClear).toBe(true);
    const withoutPending = createTestState().character!;
    expect(getPendingCombatStartEffects(withoutPending)).toEqual([]);
    expect(clearPendingCombatStartEffects(withoutPending)).toBe(withoutPending);
  });
});
