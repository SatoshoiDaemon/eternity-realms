import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type { EnergyDefinition, RaceDefinition } from '../content/schema';
import { createCharacter } from './model';
import { getRacialTechniqueLibraryStatus, learnRacialTechnique } from './racial-technique-library';
import { getAvailableEnergyTechniques } from './energy-progression';

const content = loadOfficialContent();
const mana = content.energies.get('energy:mana')!;
const dragon = content.races.get('dragon')!;
const weekStart = Date.UTC(2026, 11, 7, 12);

function manaDragon(overrides: Partial<ReturnType<typeof createCharacter>> = {}) {
  const base = createCharacter({
    id: 'dragon-library',
    name: 'Library Dragon',
    raceId: 'dragon',
    classId: 'wanderer',
  });
  return {
    ...base,
    ...overrides,
    racialElement: Object.hasOwn(overrides, 'racialElement') ? overrides.racialElement : 'fire',
    energy: {
      ...base.energy,
      affinity: 'mana',
      affinities: ['fire'],
      reserves: { mana: 1_000 },
      ...(overrides.energy ?? {}),
    },
  };
}

describe('declarative racial technique library', () => {
  it('offers unmastered spells of the selected racial element while retaining other requirements', () => {
    const status = getRacialTechniqueLibraryStatus(manaDragon(), dragon, mana, weekStart);

    expect(status).toMatchObject({
      active: true,
      selectedElement: 'fire',
      usedThisWeek: 0,
      weeklyLimit: 1,
      remainingUses: 1,
    });
    expect(status?.learnableTechniques.map(({ id }) => id)).toContain('mana:fire-advanced-magma');
    expect(status?.learnableTechniques.map(({ id }) => id)).not.toContain(
      'mana:water-advanced-vapor',
    );
  });

  it('permanently learns one eligible spell per UTC week and activates it in combat progression', () => {
    const character = manaDragon();
    const learned = learnRacialTechnique(
      character,
      dragon,
      mana,
      'mana:fire-advanced-magma',
      weekStart,
    );

    expect(learned.extensions.learnedEnergyTechniqueIds).toEqual(['mana:fire-advanced-magma']);
    expect(learned.extensions.racialTechniqueLibraryUses).toEqual({
      'race:dragon:draconic-library': { weekStart: '2026-12-07', used: 1 },
    });
    expect(getAvailableEnergyTechniques(learned, mana).map(({ id }) => id)).toContain(
      'mana:fire-advanced-magma',
    );
    expect(() =>
      learnRacialTechnique(learned, dragon, mana, 'mana:fire-intermediate-combustao', weekStart),
    ).toThrow('weekly limit');
  });

  it('resets the weekly allowance on Monday without forgetting learned spells', () => {
    const first = learnRacialTechnique(
      manaDragon(),
      dragon,
      mana,
      'mana:fire-advanced-magma',
      weekStart,
    );
    const nextMonday = Date.UTC(2026, 11, 14);
    const status = getRacialTechniqueLibraryStatus(first, dragon, mana, nextMonday);

    expect(status?.usedThisWeek).toBe(0);
    expect(status?.remainingUses).toBe(1);
    expect(status?.learnableTechniques.map(({ id }) => id)).toContain(
      'mana:fire-intermediate-combustao',
    );
    const second = learnRacialTechnique(
      first,
      dragon,
      mana,
      'mana:fire-intermediate-combustao',
      nextMonday,
    );
    expect(second.extensions.learnedEnergyTechniqueIds).toEqual([
      'mana:fire-advanced-magma',
      'mana:fire-intermediate-combustao',
    ]);
  });

  it('keeps the configured learning path, owned affinity, and non-mastery requirements', () => {
    const wrongPath = manaDragon({ energy: { ...manaDragon().energy, affinity: 'aura' } });
    expect(getRacialTechniqueLibraryStatus(wrongPath, dragon, mana, weekStart)).toMatchObject({
      active: false,
      reason: 'energy-path',
    });
    expect(() =>
      learnRacialTechnique(wrongPath, dragon, mana, 'mana:fire-advanced-magma', weekStart),
    ).toThrow('energy path');

    const noElement = manaDragon({ racialElement: undefined });
    expect(getRacialTechniqueLibraryStatus(noElement, dragon, mana, weekStart)).toMatchObject({
      active: false,
      reason: 'racial-element',
    });
    expect(() =>
      learnRacialTechnique(noElement, dragon, mana, 'mana:fire-advanced-magma', weekStart),
    ).toThrow('racial element');

    const unownedElement = manaDragon({ energy: { ...manaDragon().energy, affinities: [] } });
    expect(getRacialTechniqueLibraryStatus(unownedElement, dragon, mana, weekStart)).toMatchObject({
      active: false,
      reason: 'unowned-element',
    });
    const legacyUnownedElement = manaDragon({
      energy: { ...manaDragon().energy, affinities: undefined },
    });
    expect(
      getRacialTechniqueLibraryStatus(legacyUnownedElement, dragon, mana, weekStart),
    ).toMatchObject({ active: false, reason: 'unowned-element' });
    expect(() =>
      learnRacialTechnique(unownedElement, dragon, mana, 'mana:fire-advanced-magma', weekStart),
    ).toThrow('not a known affinity');
    expect(() =>
      learnRacialTechnique(manaDragon(), dragon, undefined, 'mana:fire-advanced-magma', weekStart),
    ).toThrow('energy registry');
  });

  it('rejects unknown, duplicate, inactive, and requirement-gated spells', () => {
    const character = manaDragon();
    expect(() => learnRacialTechnique(character, dragon, mana, 'mana:unknown', weekStart)).toThrow(
      'not eligible',
    );
    const learned = learnRacialTechnique(
      character,
      dragon,
      mana,
      'mana:fire-advanced-magma',
      weekStart,
    );
    expect(() =>
      learnRacialTechnique(
        learned,
        dragon,
        mana,
        'mana:fire-advanced-magma',
        Date.UTC(2026, 11, 14),
      ),
    ).toThrow('already learned');

    const levelGated = mana.techniques!.find(({ id }) => id === 'mana:fire-advanced-magma')!;
    const customMana: EnergyDefinition = {
      ...mana,
      techniques: [{ ...levelGated, action: { ...levelGated.action, requiredLevel: 99 } }],
    };
    expect(
      getRacialTechniqueLibraryStatus(character, dragon, customMana, weekStart)
        ?.learnableTechniques,
    ).toEqual([]);
    expect(() =>
      learnRacialTechnique(character, dragon, customMana, levelGated.id, weekStart),
    ).toThrow('not eligible');
  });

  it('uses the same declaration for mod races and handles missing or malformed legacy state', () => {
    const modRace: RaceDefinition = {
      ...dragon,
      id: 'mod:library-race',
      racialMechanics: {
        ...dragon.racialMechanics!,
        techniqueLibrary: {
          id: 'mod:library',
          name: 'Mod Library',
          description: 'Learns a known-element spell each week.',
          energyPath: 'mana',
          weeklyLimit: 2,
          bypassMasteryRequirements: false,
        },
      },
    };
    const modCharacter = {
      ...manaDragon(),
      raceId: modRace.id,
      extensions: {
        ...manaDragon().extensions,
        learnedEnergyTechniqueIds: 'malformed',
        racialTechniqueLibraryUses: {
          'mod:library': { weekStart: '2026-12-07', used: -8 },
        },
      },
    };
    expect(getRacialTechniqueLibraryStatus(modCharacter, modRace, mana, weekStart)).toMatchObject({
      active: true,
      usedThisWeek: 0,
      learnableTechniques: expect.arrayContaining([
        expect.objectContaining({ id: 'mana:fire-basic' }),
      ]),
    });
    expect(() =>
      learnRacialTechnique(modCharacter, dragon, mana, 'mana:fire-basic', weekStart),
    ).toThrow('character race');

    const malformedCounter = {
      ...modCharacter,
      extensions: {
        ...modCharacter.extensions,
        racialTechniqueLibraryUses: {
          'mod:library': { weekStart: '2026-12-07', used: 'one' },
        },
      },
    };
    expect(
      getRacialTechniqueLibraryStatus(malformedCounter, modRace, mana, weekStart)?.usedThisWeek,
    ).toBe(0);

    const noLibrary: RaceDefinition = {
      ...dragon,
      racialMechanics: { ...dragon.racialMechanics!, techniqueLibrary: undefined },
    };
    expect(getRacialTechniqueLibraryStatus(manaDragon(), noLibrary, mana, weekStart)).toBe(
      undefined,
    );
    expect(() =>
      learnRacialTechnique(manaDragon(), noLibrary, mana, 'mana:fire-basic', weekStart),
    ).toThrow('no declared technique library');
  });

  it('returns no learning options without a matching energy registry and validates timestamps', () => {
    const character = manaDragon();
    const noRegistry = { ...mana, techniques: undefined };
    expect(
      getRacialTechniqueLibraryStatus(character, dragon, noRegistry, weekStart)
        ?.learnableTechniques,
    ).toEqual([]);
    expect(() => getRacialTechniqueLibraryStatus(character, dragon, mana, Number.NaN)).toThrow(
      'valid non-negative epoch timestamp',
    );
    expect(() => getRacialTechniqueLibraryStatus(character, dragon, mana, -1)).toThrow(
      'valid non-negative epoch timestamp',
    );
    expect(() =>
      getRacialTechniqueLibraryStatus(character, dragon, mana, Number.MAX_SAFE_INTEGER),
    ).toThrow('valid non-negative epoch timestamp');
  });
});
