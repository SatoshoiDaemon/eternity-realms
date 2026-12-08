import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import { getHeightScaledEffects, getRacialHeight, setRacialHeight } from './racial-height';
import { selectRacialForm } from './racial-progression';

const content = loadOfficialContent();
const giant = content.races.get('giant')!;
const dwarf = content.races.get('dwarf')!;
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

  it('persists the Dwarf height profile and enforces its canonical maximum', () => {
    const dwarfCharacter = createCharacter({
      id: 'dwarf-height',
      name: 'Borin',
      raceId: 'dwarf',
      classId: 'wanderer',
    });
    expect(getRacialHeight(dwarfCharacter, dwarf)).toBe(1.3);

    const shorter = setRacialHeight(dwarfCharacter, dwarf, 1.2);
    expect(shorter.extensions.dwarfHeightMeters).toBe(1.2);
    expect(getRacialHeight(shorter, dwarf)).toBe(1.2);

    const maximum = setRacialHeight(dwarfCharacter, dwarf, 1.4);
    expect(getRacialHeight(maximum, dwarf)).toBe(1.4);
    expect(() => setRacialHeight(dwarfCharacter, dwarf, 1.41)).toThrow('maximum height');
    expect(() => setRacialHeight(dwarfCharacter, dwarf, 0)).toThrow('positive number');
  });

  it('configures Elemental true-form size only while the energy form is selected', () => {
    const elemental = content.races.get('elemental')!;
    const physical = createCharacter({
      id: 'elemental-height',
      name: 'Ari',
      raceId: 'elemental',
      classId: 'wanderer',
    });

    expect(getRacialHeight(physical, elemental)).toBeUndefined();
    const transformed = selectRacialForm(physical, elemental, 'true-form');
    expect(getRacialHeight(transformed, elemental)).toBe(1.7);
    const resized = setRacialHeight(transformed, elemental, 3.25);
    expect(resized.extensions.elementalTrueFormHeightMeters).toBe(3.25);
    expect(getRacialHeight(resized, elemental)).toBe(3.25);
    expect(getRacialHeight({ ...resized, racialForm: undefined }, elemental)).toBeUndefined();
    expect(() => setRacialHeight(physical, elemental, 2)).toThrow(
      'requires the racial form true-form',
    );
  });

  it('repairs invalid or over-maximum legacy Dwarf heights without breaking old saves', () => {
    const dwarfCharacter = createCharacter({
      id: 'dwarf-height-legacy',
      name: 'Borin',
      raceId: 'dwarf',
      classId: 'wanderer',
    });
    expect(
      getRacialHeight(
        { ...dwarfCharacter, extensions: { ...dwarfCharacter.extensions, dwarfHeightMeters: NaN } },
        dwarf,
      ),
    ).toBe(1.3);
    expect(
      getRacialHeight(
        { ...dwarfCharacter, extensions: { ...dwarfCharacter.extensions, dwarfHeightMeters: 2 } },
        dwarf,
      ),
    ).toBe(1.4);
    expect(() => setRacialHeight(dwarfCharacter, human, 1.2)).toThrow('does not define');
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
