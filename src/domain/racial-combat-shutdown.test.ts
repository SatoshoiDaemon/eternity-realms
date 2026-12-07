import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import { getActiveRacialCombatShutdown } from './racial-combat-shutdown';

const content = loadOfficialContent();
const warforged = content.races.get('warforged')!;
const character = createCharacter({
  id: 'shutdown-state',
  name: 'Aegis',
  raceId: 'warforged',
  classId: 'wanderer',
});

describe('racial combat shutdown state', () => {
  it('returns the declared cause and remaining absolute time only before expiry', () => {
    const active = {
      ...character,
      extensions: { ...character.extensions, warforgedShutdownUntilMs: 12_000 },
    };

    expect(getActiveRacialCombatShutdown(active, warforged, 2_000)).toMatchObject({
      label: 'Kernel Panic / Thermal Throttling',
      untilMs: 12_000,
      remainingMs: 10_000,
    });
    expect(getActiveRacialCombatShutdown(active, warforged, 12_000)).toBeUndefined();
  });

  it('ignores absent configurations, invalid clocks and malformed saved deadlines', () => {
    const noDeadline = character;
    const malformed = {
      ...character,
      extensions: { ...character.extensions, warforgedShutdownUntilMs: '12000' },
    };
    const unsafe = {
      ...character,
      extensions: {
        ...character.extensions,
        warforgedShutdownUntilMs: Number.MAX_SAFE_INTEGER + 1,
      },
    };

    expect(getActiveRacialCombatShutdown(noDeadline, warforged, 0)).toBeUndefined();
    expect(
      getActiveRacialCombatShutdown(character, content.races.get('human')!, 0),
    ).toBeUndefined();
    expect(getActiveRacialCombatShutdown(character, warforged, Number.NaN)).toBeUndefined();
    expect(getActiveRacialCombatShutdown(character, warforged, -1)).toBeUndefined();
    expect(getActiveRacialCombatShutdown(malformed, warforged, 0)).toBeUndefined();
    expect(getActiveRacialCombatShutdown(unsafe, warforged, 0)).toBeUndefined();
  });
});
