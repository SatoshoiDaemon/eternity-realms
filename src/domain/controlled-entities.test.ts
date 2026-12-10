import { describe, expect, it } from 'vitest';
import type { CombatActor } from '../combat/types';
import { loadControlledCombatants } from './controlled-entities';

function actor(overrides: Partial<CombatActor> = {}): CombatActor {
  return {
    id: 'thrall-1',
    name: 'Thrall',
    speciesId: 'vampire',
    tags: ['base:vampiric'],
    side: 'party',
    attributes: {
      vigor: 10,
      resistance: 10,
      speed: 10,
      dexterity: 10,
      precision: 10,
      strength: 10,
    },
    hp: { current: 100, maximum: 100 },
    tenacity: { current: 50, maximum: 50 },
    energy: {},
    equipment: [],
    actions: [],
    effects: [
      { id: 'core:vampire-subverted', category: 'racial', persistent: true },
      { id: 'core:bleeding', category: 'dot', persistent: false },
    ],
    policy: { id: 'base:default', rules: [] },
    actionPriority: [],
    mitigation: { physical: 0, magical: 0 },
    position: { x: 0, y: 0 },
    state: 'alive',
    nextEventAt: 123,
    actionsTaken: 7,
    actionUseCounts: { 'test:action:target': 4 },
    tagUseCounts: { 'test:tag': 3 },
    tagUseAtActionCounts: { 'test:tag': 2 },
    tagHitCounts: { 'test:tag': 2 },
    statusApplicationCounts: { 'core:bleeding': 5 },
    ...overrides,
  };
}

describe('persistent controlled combatants', () => {
  it('restores only unique living allies and clears encounter-only counters and statuses', () => {
    const saved = actor();
    const restored = loadControlledCombatants([
      saved,
      saved,
      actor({ id: 'dead', state: 'dead' }),
      actor({ id: 'enemy', side: 'enemy' }),
      null,
    ]);

    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      id: 'thrall-1',
      side: 'party',
      state: 'ready',
      nextEventAt: 0,
      actionsTaken: 0,
      actionUseCounts: {},
      tagUseCounts: {},
      tagUseAtActionCounts: {},
      tagHitCounts: {},
      statusApplicationCounts: {},
      effects: [{ id: 'core:vampire-subverted', persistent: true }],
    });
    expect(restored[0]).not.toBe(saved);
    expect(saved.state).toBe('alive');
    expect(saved.effects).toHaveLength(2);
  });

  it('returns an empty roster for legacy, malformed, or wholly unavailable saves', () => {
    expect(loadControlledCombatants(undefined)).toEqual([]);
    expect(loadControlledCombatants({ id: 'not-an-array' })).toEqual([]);
    expect(loadControlledCombatants([{}, { id: 'missing-fields' }])).toEqual([]);
    expect(loadControlledCombatants([actor({ state: 'dead' })])).toEqual([]);
    expect(loadControlledCombatants([actor({ side: 'enemy' })])).toEqual([]);
  });
});
