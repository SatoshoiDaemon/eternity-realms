import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import {
  consumeRacialTeleportDestinationMask,
  getActiveRacialTeleportMasks,
  getRacialTeleportMaskCooldownUntil,
  markRacialTeleportDestination,
} from './racial-teleport-masks';

const content = loadOfficialContent();
const kitsune = content.races.get('kitsune')!;
const teleportMaskId = kitsune.racialMechanics!.globalTeleport!.maskItemId;
const character = (raceId = 'kitsune', level = 1) => ({
  ...createCharacter({ id: 'teleport-mask-test', name: 'Mask', raceId, classId: 'wanderer' }),
  level,
});
const atLevel = (level: number) => character('kitsune', level);
const stocked = (level = 200, quantity = 1) => ({
  ...atLevel(level),
  inventory: { ...atLevel(level).inventory, [teleportMaskId]: quantity },
});
const regionIds = new Set(content.regions.keys());

describe('racial teleport masks', () => {
  it('lists only unique active destinations for an eligible Kitsune', () => {
    const saved = {
      ...atLevel(200),
      extensions: {
        ...atLevel(200).extensions,
        racialTeleportMasks: ['vaeloria', 'vaeloria', 5, '', 'dross'],
        racialTeleportMaskCooldowns: { dross: 500 },
      },
    };

    expect(getActiveRacialTeleportMasks(saved, kitsune, 499)).toEqual(['vaeloria']);
    expect(getActiveRacialTeleportMasks(saved, kitsune, 500)).toEqual(['vaeloria', 'dross']);
    expect(
      getActiveRacialTeleportMasks(saved, { ...kitsune, racialMechanics: undefined }, 500),
    ).toEqual([]);
    expect(getActiveRacialTeleportMasks({ ...saved, raceId: 'human' }, kitsune, 500)).toEqual([]);
    expect(getActiveRacialTeleportMasks({ ...saved, level: 199 }, kitsune, 500)).toEqual([]);
    expect(
      getActiveRacialTeleportMasks(
        { ...saved, extensions: { ...saved.extensions, racialTeleportMasks: 'vaeloria' } },
        kitsune,
        500,
      ),
    ).toEqual([]);
    expect(() => getActiveRacialTeleportMasks(saved, kitsune, -1)).toThrow('non-negative');
    expect(() => getActiveRacialTeleportMasks(saved, kitsune, 1.5)).toThrow('non-negative');
  });

  it('marks a region, consumes one mask item, and rejects invalid destination setup', () => {
    const result = markRacialTeleportDestination(
      stocked(200, 2),
      kitsune,
      'vaeloria',
      regionIds,
      100,
    );

    expect(result.inventory[teleportMaskId]).toBe(1);
    expect(result.extensions.racialTeleportMasks).toEqual(['vaeloria']);
    expect(
      markRacialTeleportDestination(stocked(), kitsune, 'dross', regionIds, 100).inventory,
    ).not.toHaveProperty(teleportMaskId);
    expect(() =>
      markRacialTeleportDestination(stocked(199), kitsune, 'vaeloria', regionIds, 100),
    ).toThrow('requires level 200');
    expect(() =>
      markRacialTeleportDestination(character('human'), kitsune, 'vaeloria', regionIds, 100),
    ).toThrow('own race');
    expect(() =>
      markRacialTeleportDestination(
        stocked(),
        { ...kitsune, racialMechanics: undefined },
        'vaeloria',
        regionIds,
        100,
      ),
    ).toThrow('no global teleport mechanic');
    expect(() =>
      markRacialTeleportDestination(stocked(), kitsune, 'unknown', regionIds, 100),
    ).toThrow('Unknown teleport destination');
    expect(() =>
      markRacialTeleportDestination(
        {
          ...stocked(),
          extensions: { ...stocked().extensions, racialTeleportMasks: ['vaeloria'] },
        },
        kitsune,
        'vaeloria',
        regionIds,
        100,
      ),
    ).toThrow('already has an active mask');
    expect(() =>
      markRacialTeleportDestination(
        {
          ...stocked(),
          extensions: {
            ...stocked().extensions,
            racialTeleportMaskCooldowns: { vaeloria: 200 },
          },
        },
        kitsune,
        'vaeloria',
        regionIds,
        100,
      ),
    ).toThrow('unavailable until 200');
    expect(() =>
      markRacialTeleportDestination(character('kitsune', 200), kitsune, 'vaeloria', regionIds, 100),
    ).toThrow('mask item is required');
    expect(() =>
      markRacialTeleportDestination(
        { ...stocked(), inventory: { [teleportMaskId]: 1.5 } },
        kitsune,
        'vaeloria',
        regionIds,
        100,
      ),
    ).toThrow('mask item is required');
    expect(() =>
      markRacialTeleportDestination(stocked(), kitsune, 'vaeloria', regionIds, -1),
    ).toThrow('non-negative');
  });

  it('breaks the used destination mask and persists its two-day cooldown', () => {
    const masked = {
      ...atLevel(200),
      extensions: {
        ...atLevel(200).extensions,
        racialTeleportMasks: ['vaeloria', 'dross'],
      },
    };
    const used = consumeRacialTeleportDestinationMask(masked, kitsune, 'vaeloria', 1_000);

    expect(used.extensions.racialTeleportMasks).toEqual(['dross']);
    expect(used.extensions.racialTeleportMaskCooldowns).toEqual({ vaeloria: 172_801_000 });
    expect(getRacialTeleportMaskCooldownUntil(used, kitsune, 'vaeloria')).toBe(172_801_000);
    expect(getRacialTeleportMaskCooldownUntil(used, kitsune, 'dross')).toBeUndefined();
    expect(
      getRacialTeleportMaskCooldownUntil(
        used,
        { ...kitsune, racialMechanics: undefined },
        'vaeloria',
      ),
    ).toBeUndefined();
    expect(getActiveRacialTeleportMasks(used, kitsune, 172_800_999)).toEqual(['dross']);
    expect(getActiveRacialTeleportMasks(used, kitsune, 172_801_000)).toEqual(['dross']);
    expect(() => consumeRacialTeleportDestinationMask(masked, kitsune, 'unknown', 1_000)).toThrow(
      'No active teleport mask',
    );
    expect(() =>
      consumeRacialTeleportDestinationMask(character('human'), kitsune, 'vaeloria', 1_000),
    ).toThrow('own race');
    expect(() =>
      consumeRacialTeleportDestinationMask(
        masked,
        { ...kitsune, racialMechanics: undefined },
        'vaeloria',
        1_000,
      ),
    ).toThrow('no global teleport mechanic');
    expect(() =>
      consumeRacialTeleportDestinationMask(masked, kitsune, 'vaeloria', Number.MAX_SAFE_INTEGER),
    ).toThrow('exceeds the safe integer range');
    expect(() => consumeRacialTeleportDestinationMask(masked, kitsune, 'vaeloria', 1.5)).toThrow(
      'non-negative',
    );
  });
});
