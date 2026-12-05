import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import {
  getRacialCombatActionPriority,
  moveRacialCombatActionPriority,
} from './racial-action-priority';

const race = loadOfficialContent().races.get('doll')!;
const character = () =>
  createCharacter({ id: 'doll-priority', name: 'Doll', raceId: 'doll', classId: 'wanderer' });

describe('racial combat action priority', () => {
  it('uses the declared action order until the player changes it', () => {
    expect(getRacialCombatActionPriority(character(), race)).toEqual(
      race.combatActions?.map(({ id }) => id),
    );
  });

  it('persists a reordered action list per race and completes it with defaults', () => {
    const original = character();
    const actions = race.combatActions!.map(({ id }) => id);
    const moved = moveRacialCombatActionPriority(original, race, actions[2]!, -1);

    expect(getRacialCombatActionPriority(moved, race)).toEqual([
      actions[0],
      actions[2],
      actions[1],
      ...actions.slice(3),
    ]);
    expect(moved.extensions.racialCombatActionPriority).toEqual({
      doll: [actions[0], actions[2], actions[1], ...actions.slice(3)],
    });
    expect(getRacialCombatActionPriority(original, race)).toEqual(actions);
  });

  it('deduplicates stale preferences, preserves other races, and keeps moves in range', () => {
    const actions = race.combatActions!.map(({ id }) => id);
    const prepared = {
      ...character(),
      extensions: {
        racialCombatActionPriority: {
          doll: [actions[1], 'race:removed-action', actions[1]],
          vampire: ['race:vampire-subversion-bite'],
        },
      },
    };
    const normalized = getRacialCombatActionPriority(prepared, race);
    expect(normalized).toEqual([actions[1], actions[0], ...actions.slice(2)]);
    expect(moveRacialCombatActionPriority(prepared, race, actions[1]!, -1)).toEqual(prepared);
    expect(moveRacialCombatActionPriority(prepared, race, 'race:missing', 1)).toEqual(prepared);
    expect(
      getRacialCombatActionPriority(prepared, { ...race, id: 'vampire', combatActions: [] }),
    ).toEqual([]);
  });

  it('recovers from malformed stored priorities while moving an action down', () => {
    const actions = race.combatActions!.map(({ id }) => id);
    const malformed = {
      ...character(),
      extensions: { racialCombatActionPriority: ['invalid-container'] },
    };

    expect(getRacialCombatActionPriority(malformed, race)).toEqual(actions);
    expect(
      moveRacialCombatActionPriority(malformed, race, actions[0]!, 1).extensions,
    ).toMatchObject({
      racialCombatActionPriority: { doll: [actions[1], actions[0], ...actions.slice(2)] },
    });
  });
});
