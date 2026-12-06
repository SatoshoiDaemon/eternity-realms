import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import { getHeightScaledEffects, getRacialHeight, setRacialHeight } from './racial-height';

const content = loadOfficialContent();
const giant = content.races.get('giant')!;
const human = content.races.get('human')!;
const character = () =>
  createCharacter({ id: 'giant-height', name: 'Jotun', raceId: 'giant', classId: 'wanderer' });

describe('racial height profile', () => {
  it('uses the declared default, persists custom height, and enforces only the racial minimum', () => {
    const initial = character();
    expect(getRacialHeight(initial, giant)).toBe(5);

    const taller = setRacialHeight(initial, giant, 12.5);
    expect(getRacialHeight(taller, giant)).toBe(12.5);
    expect(taller.extensions.giantHeightMeters).toBe(12.5);
    expect(() => setRacialHeight(initial, giant, 4.9)).toThrow('minimum height');
    expect(() => setRacialHeight(initial, giant, Number.NaN)).toThrow('finite number');
  });

  it('falls back from corrupt saved heights and clamps legacy values to the minimum', () => {
    const initial = character();
    expect(
      getRacialHeight(
        { ...initial, extensions: { ...initial.extensions, giantHeightMeters: Number.NaN } },
        giant,
      ),
    ).toBe(5);
    expect(
      getRacialHeight(
        { ...initial, extensions: { ...initial.extensions, giantHeightMeters: 4 } },
        giant,
      ),
    ).toBe(5);
  });

  it('produces height-scaled Jotun attack and protection at combat start', () => {
    const atMinimum = getHeightScaledEffects(character(), giant);
    expect(atMinimum).toEqual([
      expect.objectContaining({ id: 'core:attack-increase', potency: 1, persistent: true }),
      expect.objectContaining({ id: 'core:protection', potency: 1, persistent: true }),
      expect.objectContaining({ id: 'race:giant-virtual-slowness', potency: 25, persistent: true }),
    ]);

    const taller = setRacialHeight(character(), giant, 8);
    expect(getHeightScaledEffects(taller, giant)).toEqual([
      expect.objectContaining({ id: 'core:attack-increase', potency: 4, persistent: true }),
      expect.objectContaining({ id: 'core:protection', potency: 2, persistent: true }),
      expect.objectContaining({ id: 'race:giant-virtual-slowness', potency: 40, persistent: true }),
    ]);

    const fractionalStep = getHeightScaledEffects(setRacialHeight(character(), giant, 6.9), giant);
    expect(fractionalStep).toEqual([
      expect.objectContaining({ id: 'core:attack-increase', potency: 2 }),
      expect.objectContaining({ id: 'core:protection', potency: 1 }),
      expect.objectContaining({ id: 'race:giant-virtual-slowness', potency: 30 }),
    ]);
  });

  it('does not apply height rules to races without a declarative height profile', () => {
    expect(getRacialHeight(character(), human)).toBeUndefined();
    expect(getHeightScaledEffects(character(), human)).toEqual([]);
    expect(() => setRacialHeight(character(), human, 6)).toThrow('does not define height scaling');
  });

  it('leaves a scaled status non-persistent when content omits persistence', () => {
    const scaling = giant.racialMechanics!.heightScaling!;
    const temporaryRace = {
      ...giant,
      racialMechanics: {
        ...giant.racialMechanics!,
        heightScaling: {
          ...scaling,
          effects: scaling.effects.map((effect) => {
            const nonPersistentEffect = { ...effect };
            delete nonPersistentEffect.persistent;
            return nonPersistentEffect;
          }),
        },
      },
    };

    expect(getHeightScaledEffects(character(), temporaryRace)[0]).not.toHaveProperty('persistent');
  });
});
