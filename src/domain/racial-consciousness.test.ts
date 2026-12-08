import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createTestState } from '../test/fixtures';
import { getRacialConsciousnessShutdown, restoreRacialConsciousness } from './racial-consciousness';

const race = loadOfficialContent().races.get('doll')!;

describe('racial consciousness shutdown', () => {
  it('reads only the configured true shutdown flag', () => {
    const character = { ...createTestState().character!, raceId: 'doll' };
    const shutDown = {
      ...character,
      extensions: { ...character.extensions, dollConsciousnessShutdown: true },
    };

    expect(getRacialConsciousnessShutdown(shutDown, race)).toEqual({
      extensionKey: 'dollConsciousnessShutdown',
      recoveryActivityId: 'activity:doll-rest',
      recoveryDurationMs: 10_800_000,
    });
    expect(getRacialConsciousnessShutdown(character, race)).toBeUndefined();
    expect(
      getRacialConsciousnessShutdown(
        { ...character, extensions: { ...character.extensions, combatHp: 0 } },
        race,
      ),
    ).toMatchObject({ recoveryActivityId: 'activity:doll-rest' });
    expect(
      getRacialConsciousnessShutdown(
        { ...shutDown, extensions: { ...shutDown.extensions, dollConsciousnessShutdown: false } },
        race,
      ),
    ).toBeUndefined();
    expect(
      getRacialConsciousnessShutdown(character, loadOfficialContent().races.get('human')!),
    ).toBe(undefined);
    expect(getRacialConsciousnessShutdown({ ...shutDown, raceId: 'human' }, race)).toBeUndefined();
  });

  it('restores HP and clears the persisted shutdown flag', () => {
    const character = createTestState().character!;
    const shutDown = {
      ...character,
      raceId: 'doll',
      extensions: { ...character.extensions, dollConsciousnessShutdown: true, combatHp: 0 },
    };

    expect(restoreRacialConsciousness(shutDown, race, 500)).toMatchObject({
      extensions: { dollConsciousnessShutdown: false, combatHp: 500 },
    });
  });

  it('rejects restoration without a configured shutdown or active shutdown flag', () => {
    const character = createTestState().character!;
    expect(() => restoreRacialConsciousness(character, race, 500)).toThrow(
      'does not have a shut-down consciousness',
    );
    expect(() =>
      restoreRacialConsciousness(
        { ...character, raceId: 'human' },
        loadOfficialContent().races.get('human')!,
        500,
      ),
    ).toThrow('does not have a consciousness shutdown mechanic');
    expect(() =>
      restoreRacialConsciousness(
        {
          ...character,
          raceId: 'doll',
          extensions: { ...character.extensions, dollConsciousnessShutdown: true },
        },
        race,
        0,
      ),
    ).toThrow('positive safe integer');
  });
});
