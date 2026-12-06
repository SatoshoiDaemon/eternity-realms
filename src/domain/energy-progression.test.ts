import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type { CombatState } from '../combat/types';
import { createCharacter } from './model';
import { selectManaAffinities } from './mana-affinities';
import { claimProdigy } from './prodigies';
import {
  getAuraBenefits,
  getEnergyCombatRewards,
  getAuraRealm,
  accrueAuraExternalStorage,
  getAvailableEnergyTechniques,
  getManaMasteryStage,
  recordAuraCombat,
  saveAuraEgoManifestation,
  selectAuraEgoStyle,
  unlockAuraSuperego,
  unlockCelestialRestriction,
} from './energy-progression';

const content = loadOfficialContent();
const mana = content.energies.get('energy:mana')!;
const aura = content.energies.get('energy:aura')!;
const unaffiliated = content.energies.get('energy:unaffiliated')!;
const character = (affinity: string) => ({
  ...createCharacter({ id: 'energy-hero', name: 'Hero', raceId: 'human', classId: 'wanderer' }),
  energy: { affinity, reserves: {} },
});

describe('playable energy progression', () => {
  it('validates energy paths, Ego styles, thresholds, and idempotent awakenings', () => {
    expect(getManaMasteryStage(100, mana)).toBe('intermediate');
    expect(getManaMasteryStage(200, mana)).toBe('advanced');
    expect(getAvailableEnergyTechniques(character('aura'), mana)).toEqual([]);
    expect(getAvailableEnergyTechniques(character('mana'), { ...mana, id: 'mod:mana' })).toEqual(
      [],
    );
    expect(() => selectAuraEgoStyle(character('mana'), 'defensive')).toThrow('Aura user');
    expect(() => selectAuraEgoStyle(character('aura'), 'unknown' as never)).toThrow(
      'Unknown Aura Ego style',
    );

    const alreadyAwakened = {
      ...character('unaffiliated'),
      energy: {
        ...character('unaffiliated').energy,
        unaffiliatedStage: 'celestial-restriction' as const,
      },
    };
    expect(unlockCelestialRestriction(alreadyAwakened, unaffiliated)).toBe(alreadyAwakened);
    expect(() => unlockAuraSuperego(character('mana'))).toThrow('Aura user');
    expect(() =>
      unlockAuraSuperego({
        ...character('aura'),
        attributes: { ...character('aura').attributes, energetic: { chi: 50_000 } },
      }),
    ).toThrow('three documented Aura feats');

    expect(recordAuraCombat(character('mana'), {} as CombatState)).toBeDefined();
    expect(
      recordAuraCombat(character('aura'), { actors: [], log: [] } as unknown as CombatState),
    ).toEqual(character('aura'));

    expect(getManaMasteryStage(300, { ...mana, progression: [] })).toBe('awakened');
    const controlledTechnique = aura.techniques!.find((entry) =>
      entry.action.properties?.includes('aura-controlled-strengthening'),
    )!;
    expect(
      getAvailableEnergyTechniques(
        {
          ...character('aura'),
          attributes: { ...character('aura').attributes, energetic: { chi: 50_000 } },
        },
        { ...aura, realms: undefined, techniques: [controlledTechnique] },
      ),
    ).toEqual([]);

    const basicFire = mana.techniques!.find((entry) => entry.id === 'mana:fire-basic')!;
    const freeFire = {
      ...basicFire,
      id: 'mod:free-fire',
      action: {
        ...basicFire.action,
        id: 'mod:free-fire-action',
        cost: undefined,
        properties: undefined,
      },
    };
    expect(
      getAvailableEnergyTechniques(
        { ...character('mana'), energy: { ...character('mana').energy, affinities: ['fire'] } },
        { ...mana, techniques: [freeFire] },
      ),
    ).toContainEqual(expect.objectContaining({ id: 'mod:free-fire' }));

    const sageRealm = aura.realms!.find((entry) => entry.id === 'aura:sage')!;
    const malformedAura = {
      ...aura,
      realms: [
        {
          ...sageRealm,
          minimumChi: 0,
          benefits: { ...sageRealm.benefits, physicalBonusPer1000: Number.NaN },
        },
      ],
    };
    expect(
      getAuraBenefits(
        {
          ...character('aura'),
          attributes: { ...character('aura').attributes, energetic: { chi: 1_000 } },
        },
        malformedAura,
      ).physicalMultiplier,
    ).toBe(1.01);
  });

  it('calculates canonical Aura absorption for victories, eliminations, and surviving banished Aura users', () => {
    const battle = (
      winner: string,
      enemies: Array<Record<string, unknown>>,
      includePlayer = true,
    ) =>
      ({
        winner,
        actors: [
          ...(includePlayer ? [{ id: 'player:energy-hero', side: 'party' }] : []),
          ...enemies.map((enemy) => ({ id: 'enemy', side: 'enemy', ...enemy })),
        ],
      }) as unknown as CombatState;
    const won = battle('party', [
      { energyPath: 'mana', state: 'dead' },
      { energyPath: 'aura', energyPower: 1_000, state: 'dead' },
      { energyPath: 'aura', energyPower: 3_000, state: 'banished' },
      { energyPath: 'aura', energyPower: 50_000, state: 'alive' },
      { energyPath: 'mana', state: 'banished' },
      { energyPath: 'aura', state: 'dead' },
    ]);
    const wonWithDefeatedAlly = {
      ...won,
      actors: [
        ...won.actors,
        { id: 'controlled:ally', side: 'party', energyPath: 'aura', energyPower: 100_000 },
      ],
    } as unknown as CombatState;
    const lost = battle('enemy', [{ energyPath: 'aura', energyPower: 100_000, state: 'dead' }]);
    const missingPlayer = battle(
      'party',
      [{ energyPath: 'aura', energyPower: 1_000, state: 'dead' }],
      false,
    );
    const excessive = battle(
      'party',
      Array.from({ length: 6 }, () => ({
        energyPath: 'aura',
        energyPower: Number.MAX_SAFE_INTEGER,
        state: 'dead',
      })),
    );

    expect(getEnergyCombatRewards(character('aura'), [won, lost, missingPlayer], aura)).toEqual([
      { attributeId: 'energy:chi', amount: 600 },
    ]);
    expect(getEnergyCombatRewards(character('aura'), [wonWithDefeatedAlly], aura)).toEqual([
      { attributeId: 'energy:chi', amount: 600 },
    ]);
    expect(getEnergyCombatRewards(character('mana'), [won], aura)).toEqual([]);
    expect(
      getEnergyCombatRewards(character('aura'), [won], { ...aura, combatRewards: [] }),
    ).toEqual([]);
    const legacyCharacter = {
      ...character('aura'),
      energy: { reserves: {} },
    } as unknown as ReturnType<typeof createCharacter>;
    expect(getEnergyCombatRewards(legacyCharacter, [won], aura)).toEqual([]);
    const pathConditionRewards = {
      ...aura,
      combatRewards: [
        {
          formula: 'fixed' as const,
          outcome: 'dead' as const,
          opponentEnergyPath: { comparison: 'exists' as const },
          attributeId: 'energy:chi',
          amount: 3,
        },
        {
          formula: 'fixed' as const,
          outcome: 'dead' as const,
          opponentEnergyPath: { comparison: 'not_exists' as const },
          attributeId: 'energy:mana',
          amount: 4,
        },
        {
          formula: 'fixed' as const,
          outcome: 'dead' as const,
          opponentEnergyPath: { comparison: 'not_equals' as const, value: 'aura' },
          attributeId: 'energy:spirit',
          amount: 5,
        },
        {
          formula: 'fixed' as const,
          outcome: 'dead' as const,
          attributeId: 'energy:chi',
          amount: 2,
        },
      ],
    };
    expect(
      getEnergyCombatRewards(
        character('aura'),
        [won, battle('party', [{ state: 'dead' }])],
        pathConditionRewards,
      ),
    ).toEqual([
      { attributeId: 'energy:chi', amount: 17 },
      { attributeId: 'energy:mana', amount: 4 },
      { attributeId: 'energy:spirit', amount: 10 },
    ]);
    expect(() => getEnergyCombatRewards(character('aura'), [excessive], aura)).toThrow(
      'Energy combat reward exceeds the safe integer range.',
    );
  });

  it('unlocks basic, combined, and awakened Mana techniques from practiced affinity mastery', () => {
    const selected = selectManaAffinities(
      character('mana'),
      ['fire', 'air'],
      mana.affinities ?? [],
    );
    const basics = getAvailableEnergyTechniques(selected, mana);
    expect(basics.map((entry) => entry.id)).toEqual(['mana:air-basic', 'mana:fire-basic']);
    expect(basics[0]?.action.cost).toEqual({ resource: 'mana', amount: 100 });
    expect(getManaMasteryStage(99, mana)).toBe('basic');

    const intermediate = {
      ...selected,
      energy: {
        ...selected.energy,
        mastery: { 'mana:fire': 100, 'mana:air': 100 },
      },
    };
    const combinations = getAvailableEnergyTechniques(intermediate, mana);
    expect(combinations.map((entry) => entry.id)).toContain('mana:fire-air-combustion');
    expect(
      combinations.find((entry) => entry.id === 'mana:fire-air-combustion')?.action.cost,
    ).toEqual({ resource: 'mana', amount: 500 });

    const awakened = {
      ...character('mana'),
      energy: {
        affinity: 'mana',
        affinities: ['fire'],
        mastery: { 'mana:fire': 300 },
        reserves: {},
      },
    };
    const plasma = getAvailableEnergyTechniques(awakened, mana).find(
      (entry) => entry.id === 'mana:fire-awakened',
    );
    expect(plasma?.action.cost).toEqual({ resource: 'mana', amount: 1_500 });
    expect(plasma?.stage).toBe('awakened');
    expect(getManaMasteryStage(300, mana)).toBe('awakened');
  });

  it('halves numeric mastery requirements for Prodigy energy techniques', () => {
    const selected = selectManaAffinities(
      character('mana'),
      ['fire', 'air'],
      mana.affinities ?? [],
    );
    const practiced = {
      ...selected,
      level: 20,
      energy: { ...selected.energy, mastery: { 'mana:fire': 50, 'mana:air': 50 } },
    };
    const normalTechniqueIds = getAvailableEnergyTechniques(practiced, mana).map(({ id }) => id);
    const prodigy = claimProdigy(practiced, 'emitter', content.systems);
    const prodigyTechniqueIds = getAvailableEnergyTechniques(prodigy, mana, content.systems).map(
      ({ id }) => id,
    );

    expect(normalTechniqueIds).not.toContain('mana:fire-air-combustion');
    expect(prodigyTechniqueIds).toContain('mana:fire-air-combustion');
  });

  it('halves explicit action level requirements for Prodigy techniques', () => {
    const selected = {
      ...selectManaAffinities(character('mana'), ['fire'], mana.affinities ?? []),
      level: 20,
    };
    const fireTechnique = mana.techniques!.find(({ id }) => id === 'mana:fire-basic')!;
    const levelGatedDefinition = {
      ...mana,
      techniques: [{ ...fireTechnique, action: { ...fireTechnique.action, requiredLevel: 40 } }],
    };
    const prodigy = claimProdigy(selected, 'intellectual', content.systems);

    expect(getAvailableEnergyTechniques(selected, levelGatedDefinition, content.systems)).toEqual(
      [],
    );
    expect(
      getAvailableEnergyTechniques(prodigy, levelGatedDefinition, content.systems).map(
        ({ id }) => id,
      ),
    ).toEqual(['mana:fire-basic']);
  });

  it('halves numeric action level requirements for Sem Afinidade techniques', () => {
    const basicTechnique = mana.techniques!.find(({ id }) => id === 'mana:fire-basic')!;
    const unaffiliatedTechnique = {
      ...basicTechnique,
      id: 'unaffiliated:weapon-technique',
      requiredAffinities: [],
      requiredMastery: undefined,
      action: { ...basicTechnique.action, requiredLevel: 40, cost: undefined },
    };
    const definition = { ...unaffiliated, techniques: [unaffiliatedTechnique] };
    const hero = {
      ...character('unaffiliated'),
      level: 20,
      energy: {
        affinity: 'unaffiliated',
        unaffiliatedStage: 'incomplete' as const,
        reserves: {},
      },
    };

    expect(
      getAvailableEnergyTechniques(hero, definition, content.systems, unaffiliated).map(
        ({ id }) => id,
      ),
    ).toEqual(['unaffiliated:weapon-technique']);
    expect(
      getAvailableEnergyTechniques(hero, definition, content.systems).map(({ id }) => id),
    ).toEqual(['unaffiliated:weapon-technique']);
  });

  it('keeps both documented interpretations of conflicting Mana combinations as separate unlocks', () => {
    const selected = selectManaAffinities(
      character('mana'),
      ['earth', 'water', 'light', 'fire'],
      mana.affinities ?? [],
    );
    const practiced = {
      ...selected,
      energy: {
        ...selected.energy,
        mastery: {
          'mana:earth': 100,
          'mana:water': 100,
          'mana:light': 100,
          'mana:fire': 100,
        },
      },
    };
    const unlocked = getAvailableEnergyTechniques(practiced, mana).map(({ id }) => id);

    expect(unlocked).toContain('mana:earth-water-plants');
    expect(unlocked).toContain('mana:water-earth-ice');
    expect(unlocked).toContain('mana:light-fire-ray-raio-de-luz');
    expect(unlocked).toContain('mana:light-fire-ray-relampago');
  });

  it('calculates Aura realms and passive physical strengthening from cultivated Chi', () => {
    const atDevoto = {
      ...character('aura'),
      attributes: {
        ...character('aura').attributes,
        energetic: { chi: 15_999 },
      },
    };
    expect(getAuraRealm(atDevoto, aura)?.id).toBe('aura:devoto');
    expect(getAuraBenefits(atDevoto, aura)).toMatchObject({
      realmId: 'aura:devoto',
      physicalMultiplier: 1.15,
      physicalDamageReduction: 0,
      auraCollectionMultiplier: 2,
      auraSense: true,
      externalChiStoragePerMinute: 0,
    });
    expect(
      getAuraBenefits(
        {
          ...atDevoto,
          attributes: { ...atDevoto.attributes, energetic: { chi: 30_000 } },
        },
        aura,
      ),
    ).toMatchObject({
      realmId: 'aura:sage',
      physicalDamageReduction: 0.2,
      auraDensityMultiplier: 10,
      auraCollectionMultiplier: 2,
      auraSense: true,
      materialization: true,
    });
    expect(
      getAuraBenefits(
        {
          ...atDevoto,
          attributes: { ...atDevoto.attributes, energetic: { chi: 50_000 } },
        },
        aura,
      ),
    ).toMatchObject({
      auraCollectionMultiplier: 2,
      auraSense: true,
      controlledStrengtheningMultiplier: 2,
      superegoEligible: true,
    });
    expect(
      getAuraBenefits(
        {
          ...atDevoto,
          attributes: { ...atDevoto.attributes, energetic: { chi: 100_000 } },
        },
        aura,
      ),
    ).toMatchObject({
      auraCollectionMultiplier: 2,
      auraSense: true,
      sixthSense: true,
      externalChiStoragePerMinute: 10,
    });
  });

  it('accrues persistent external Aura storage by elapsed time without replaying gains', () => {
    const cultivated = {
      ...character('aura'),
      attributes: { ...character('aura').attributes, energetic: { chi: 100_000 } },
      energy: {
        ...character('aura').energy,
        reserves: { aura: 3_500 },
      },
      extensions: {
        auraExternalStorageLastObservedAt: 20_000,
        auraExternalStorageRemainder: 0,
      },
    };

    const afterOneMinute = accrueAuraExternalStorage(cultivated, aura, 80_000);
    expect(afterOneMinute.energy.reserves.aura).toBe(3_510);
    expect(afterOneMinute.extensions).toMatchObject({
      auraExternalStorageLastObservedAt: 80_000,
      auraExternalStorageRemainder: 0,
    });
    expect(accrueAuraExternalStorage(afterOneMinute, aura, 80_000)).toEqual(afterOneMinute);

    const partialMinute = accrueAuraExternalStorage(cultivated, aura, 25_000);
    expect(partialMinute.energy.reserves.aura).toBe(3_500);
    expect(partialMinute.extensions.auraExternalStorageRemainder).toBe(50_000);
    const completedMinute = accrueAuraExternalStorage(partialMinute, aura, 26_000);
    expect(completedMinute.energy.reserves.aura).toBe(3_501);
    expect(completedMinute.extensions.auraExternalStorageRemainder).toBe(0);
  });

  it('starts external Aura storage at the unlocked realm and ignores invalid or backward clocks', () => {
    const atEqualToHeavens = {
      ...character('aura'),
      attributes: { ...character('aura').attributes, energetic: { chi: 100_000 } },
      energy: { ...character('aura').energy, reserves: {} },
    };
    const initialized = accrueAuraExternalStorage(atEqualToHeavens, aura, 10_000);
    expect(initialized.extensions).toMatchObject({
      auraExternalStorageLastObservedAt: 10_000,
      auraExternalStorageRemainder: 0,
    });
    expect(initialized.energy.reserves.aura).toBeUndefined();
    const partialReserve = accrueAuraExternalStorage(initialized, aura, 15_000);
    expect(partialReserve.energy.reserves.aura).toBeUndefined();
    expect(partialReserve.extensions.auraExternalStorageRemainder).toBe(50_000);

    const chiBackedReserve = {
      ...atEqualToHeavens,
      extensions: {
        auraExternalStorageLastObservedAt: 0,
        auraExternalStorageRemainder: 0,
      },
    };
    expect(accrueAuraExternalStorage(chiBackedReserve, aura, 60_000).energy.reserves.aura).toBe(
      100_010,
    );

    const noChiDefinition = {
      ...aura,
      realms: [
        {
          ...aura.realms![0]!,
          minimumChi: 0,
          benefits: { externalChiStoragePerMinute: 10 },
        },
      ],
    };
    const noStoredPool = {
      ...character('aura'),
      attributes: { ...character('aura').attributes, energetic: {} },
      energy: { ...character('aura').energy, reserves: {} },
      extensions: {
        auraExternalStorageLastObservedAt: 0,
        auraExternalStorageRemainder: 0,
      },
    };
    expect(
      accrueAuraExternalStorage(noStoredPool, noChiDefinition, 60_000).energy.reserves.aura,
    ).toBe(10);

    const belowRealm = {
      ...atEqualToHeavens,
      attributes: { ...atEqualToHeavens.attributes, energetic: { chi: 99_999 } },
    };
    expect(accrueAuraExternalStorage(belowRealm, aura, 10_000)).toBe(belowRealm);
    const invalidCheckpoint = {
      ...atEqualToHeavens,
      extensions: {
        auraExternalStorageLastObservedAt: 'legacy',
        auraExternalStorageRemainder: 'invalid',
      },
    };
    expect(accrueAuraExternalStorage(invalidCheckpoint, aura, 30_000).extensions).toMatchObject({
      auraExternalStorageLastObservedAt: 30_000,
      auraExternalStorageRemainder: 0,
    });

    const futureCheckpoint = {
      ...atEqualToHeavens,
      extensions: {
        auraExternalStorageLastObservedAt: 40_000,
        auraExternalStorageRemainder: 0,
      },
    };
    expect(accrueAuraExternalStorage(futureCheckpoint, aura, 30_000)).toBe(futureCheckpoint);
    const manaCharacter = character('mana');
    expect(accrueAuraExternalStorage(manaCharacter, aura, 30_000)).toBe(manaCharacter);
    expect(() => accrueAuraExternalStorage(atEqualToHeavens, aura, Number.NaN)).toThrow(
      'time must be a non-negative safe integer',
    );
  });

  it('rejects unsafe external Aura reserve arithmetic', () => {
    const overflowing = {
      ...character('aura'),
      attributes: { ...character('aura').attributes, energetic: { chi: 100_000 } },
      energy: {
        ...character('aura').energy,
        reserves: { aura: Number.MAX_SAFE_INTEGER },
      },
      extensions: {
        auraExternalStorageLastObservedAt: 0,
        auraExternalStorageRemainder: 0,
      },
    };
    expect(() => accrueAuraExternalStorage(overflowing, aura, 60_000)).toThrow(
      'Aura reserve exceeds the safe integer range',
    );
    const overflowedInterval = {
      ...overflowing,
      energy: { ...overflowing.energy, reserves: { aura: 0 } },
    };
    expect(() =>
      accrueAuraExternalStorage(overflowedInterval, aura, Number.MAX_SAFE_INTEGER),
    ).toThrow('calculation exceeds the safe integer range');
  });

  it('selects one Ego style, grants its matching automatic technique, and doubles controlled Aura at Iluminado', () => {
    const hero = selectAuraEgoStyle(character('aura'), 'pacifist');
    expect(hero.energy.auraEgoStyle).toBe('pacifist');
    expect(getAvailableEnergyTechniques(hero, aura).map((entry) => entry.id)).toContain(
      'aura:ego-pacifist',
    );
    const enlightened = {
      ...hero,
      attributes: { ...hero.attributes, energetic: { chi: 50_000 } },
    };
    expect(
      getAvailableEnergyTechniques(enlightened, aura).find(
        (entry) => entry.id === 'aura:controlled-strengthening',
      )?.action.effects?.[0]?.potency,
    ).toBe(100);
  });

  it('returns no available techniques for an energy definition without a technique registry', () => {
    expect(
      getAvailableEnergyTechniques(character('aura'), { ...aura, techniques: undefined }),
    ).toEqual([]);
  });

  it('saves a player-authored Ego and compiles its chosen status effects into Ego and Superego', () => {
    const player = saveAuraEgoManifestation(character('aura'), {
      style: 'controller',
      name: 'Laço da Aurora',
      description: 'Prende a intenção hostil em fios luminosos.',
      effects: [{ id: 'core:poison', category: 'dot', potency: 4, counter: 6 }],
    });

    expect(player.energy.auraEgo).toEqual({
      name: 'Laço da Aurora',
      description: 'Prende a intenção hostil em fios luminosos.',
      effects: [{ id: 'core:poison', category: 'dot', potency: 4, counter: 6 }],
    });
    expect(player.energy.auraEgoStyle).toBe('controller');
    expect(
      getAvailableEnergyTechniques(player, aura).find(({ id }) => id === 'aura:ego-controller')
        ?.action,
    ).toMatchObject({
      name: 'Laço da Aurora',
      description: 'Prende a intenção hostil em fios luminosos.',
      effects: expect.arrayContaining([
        { id: 'core:poison', category: 'dot', potency: 4, counter: 6 },
      ]),
    });

    const superego = {
      ...player,
      energy: { ...player.energy, auraSuperego: true },
    };
    expect(
      getAvailableEnergyTechniques(superego, aura).find(
        ({ id }) => id === 'aura:superego-controller',
      )?.action,
    ).toMatchObject({
      name: 'Superego: Laço da Aurora',
      description:
        'Prende a intenção hostil em fios luminosos. Manifestação ampliada pelo Superego.',
      effects: expect.arrayContaining([
        { id: 'core:poison', category: 'dot', potency: 4, counter: 6 },
      ]),
    });
  });

  it('validates authored Aura Ego identity and effect values', () => {
    expect(() =>
      saveAuraEgoManifestation(character('mana'), {
        name: 'Vontade',
        description: '',
        effects: [],
      }),
    ).toThrow('Aura user');
    expect(() =>
      saveAuraEgoManifestation(character('aura'), {
        name: '  ',
        description: '',
        effects: [],
      }),
    ).toThrow('name');
    expect(() =>
      saveAuraEgoManifestation(character('aura'), {
        style: 'unknown' as never,
        name: 'Vontade',
        description: '',
        effects: [],
      }),
    ).toThrow('Unknown Aura Ego style');
    expect(() =>
      saveAuraEgoManifestation(character('aura'), {
        name: 'Vontade',
        description: '',
        effects: [{ id: 'invalid status id', category: 'dot', potency: 1, counter: 1 }],
      }),
    ).toThrow('valid content ids');
    expect(() =>
      saveAuraEgoManifestation(character('aura'), {
        name: 'Vontade',
        description: '',
        effects: [{ id: 'core:poison', category: '  ', potency: 1, counter: 1 }],
      }),
    ).toThrow('category cannot be empty');
    expect(() =>
      saveAuraEgoManifestation(character('aura'), {
        name: 'Vontade',
        description: '',
        effects: [{ id: 'core:poison', category: 'dot', potency: -1, counter: 1 }],
      }),
    ).toThrow('non-negative safe integers');
    expect(() =>
      saveAuraEgoManifestation(character('aura'), {
        name: 'Vontade',
        description: '',
        effects: [
          { id: 'core:poison', category: 'dot', potency: 1, counter: Number.MAX_SAFE_INTEGER + 1 },
        ],
      }),
    ).toThrow('non-negative safe integers');
    expect(
      saveAuraEgoManifestation(character('aura'), {
        name: 'Vontade',
        description: '',
        effects: [
          { id: 'core:poison', category: 'dot', potency: 1, counter: 1 },
          { id: 'core:poison', category: 'dot', potency: 2, counter: 2 },
        ],
      }).energy.auraEgo?.effects,
    ).toHaveLength(2);
  });

  it('uses the default Ego style and keeps empty descriptions out of base and Superego actions', () => {
    const player = saveAuraEgoManifestation(character('aura'), {
      name: 'Vontade Silenciosa',
      description: '  ',
      effects: [{ id: 'core:rooted', category: 'control', potency: 0, counter: 0 }],
    });
    expect(player.energy.auraEgoStyle).toBe('emitter');
    expect(player.energy.auraEgo?.description).toBe('');
    const ego = {
      ...player,
      energy: { ...player.energy, auraEgoStyle: 'controller' as const },
    };
    const baseAction = getAvailableEnergyTechniques(ego, aura).find(
      ({ id }) => id === 'aura:ego-controller',
    )?.action;
    expect(baseAction?.description).toBeUndefined();
    expect(baseAction?.effects?.filter(({ id }) => id === 'core:rooted')).toEqual([
      { id: 'core:rooted', category: 'control', potency: 0, counter: 0 },
    ]);
    const superego = {
      ...ego,
      energy: { ...ego.energy, auraEgoStyle: 'offensive' as const, auraSuperego: true },
    };
    expect(
      getAvailableEnergyTechniques(superego, aura).find(
        ({ id }) => id === 'aura:superego-offensive',
      )?.action,
    ).toMatchObject({
      name: 'Superego: Vontade Silenciosa',
      description: 'Manifestação ampliada pelo Superego.',
      effects: [{ id: 'core:rooted', category: 'control', potency: 0, counter: 0 }],
    });
  });

  it('unlocks Celestial Restriction through a reachable level requirement', () => {
    expect(() => unlockCelestialRestriction(character('unaffiliated'), unaffiliated)).toThrow(
      'level 100',
    );
    const evolved = unlockCelestialRestriction(
      { ...character('unaffiliated'), level: 100 },
      unaffiliated,
    );
    expect(evolved.energy.unaffiliatedStage).toBe('celestial-restriction');
    const defaultThreshold = {
      ...unaffiliated,
      progression: unaffiliated.progression.map((stage) =>
        stage.stage === 'celestial-restriction' ? { ...stage, requiredLevel: undefined } : stage,
      ),
    };
    expect(
      unlockCelestialRestriction({ ...character('unaffiliated'), level: 100 }, defaultThreshold)
        .energy.unaffiliatedStage,
    ).toBe('celestial-restriction');
    expect(() => unlockCelestialRestriction(character('mana'), unaffiliated)).toThrow(
      'Sem Afinidade',
    );
  });

  it('records Aura feats from actual solo combat logs and requires all three for Superego', () => {
    const hero = selectAuraEgoStyle(
      {
        ...character('aura'),
        energy: { ...character('aura').energy, auraFeats: { egoDuels: 20 } },
      },
      'offensive',
    );
    const player = {
      id: 'player:energy-hero',
      side: 'party',
      tags: [],
      actions: [{ id: 'aura:ego-offensive', properties: ['aura-ego'] }],
      energyPath: 'aura',
      energyPower: 10,
    };
    const opponent = {
      id: 'trial:illuminated-mana-user',
      side: 'enemy',
      tags: ['energy:aura:illuminated', 'energy:mana:stronger'],
      actions: [],
      energyPath: 'mana',
      energyPower: 20,
    };
    const combat = {
      actors: [player, opponent],
      winner: 'party',
      log: [{ actorId: player.id, actionId: 'aura:ego-offensive' }],
    } as unknown as CombatState;
    const recorded = recordAuraCombat(hero, combat);
    expect(recorded.energy.auraFeats).toEqual({
      illuminatedVictory: true,
      egoDuels: 21,
      strongerManaVictory: true,
    });
    expect(() => unlockAuraSuperego(recorded)).toThrow('50,000 Chi');
    const matured = {
      ...recorded,
      attributes: { ...recorded.attributes, energetic: { chi: 50_000 } },
    };
    expect(unlockAuraSuperego(matured).energy.auraSuperego).toBe(true);
  });

  it('records Mana power without special tags and ignores summoned opponents for combat feats', () => {
    const hero = {
      ...character('aura'),
      energy: { ...character('aura').energy, auraFeats: { egoDuels: 2 } },
    };
    const player = {
      id: 'player:energy-hero',
      side: 'party',
      tags: [],
      actions: [],
      energyPath: 'aura',
      energyPower: 10,
    };
    const strongerManaUser = {
      id: 'trial:mana-user',
      side: 'enemy',
      tags: [],
      actions: [],
      energyPath: 'mana',
      energyPower: 11,
    };
    const summonedIlluminated = {
      id: 'summon:illuminated',
      side: 'enemy',
      tags: ['energy:aura:illuminated'],
      summonedBy: strongerManaUser.id,
      actions: [],
    };
    const victorious = {
      actors: [player, strongerManaUser, summonedIlluminated],
      winner: 'party',
      log: [],
    } as unknown as CombatState;
    expect(recordAuraCombat(hero, victorious).energy.auraFeats).toEqual({
      egoDuels: 2,
      strongerManaVictory: true,
    });
    const weakerManaVictory = {
      ...victorious,
      actors: [player, { ...strongerManaUser, energyPower: 5 }],
    } as unknown as CombatState;
    expect(recordAuraCombat(hero, weakerManaVictory).energy.auraFeats).toEqual({ egoDuels: 2 });
    const nonManaVictory = {
      ...victorious,
      actors: [player, { ...strongerManaUser, energyPath: 'aura' }],
    } as unknown as CombatState;
    expect(recordAuraCombat(hero, nonManaVictory).energy.auraFeats).toEqual({ egoDuels: 2 });
    const legacyManaVictory = {
      ...victorious,
      actors: [player, { ...strongerManaUser, energyPower: undefined }],
    } as unknown as CombatState;
    expect(recordAuraCombat(hero, legacyManaVictory).energy.auraFeats).toEqual({ egoDuels: 2 });
    const zeroPowerAuraVictory = {
      ...victorious,
      actors: [
        { ...player, energyPower: undefined },
        { ...strongerManaUser, energyPower: 1 },
      ],
    } as unknown as CombatState;
    expect(recordAuraCombat(hero, zeroPowerAuraVictory).energy.auraFeats).toEqual({
      egoDuels: 2,
      strongerManaVictory: true,
    });

    const legacyAura = {
      ...character('aura'),
      energy: { affinity: 'aura', reserves: {}, auraEgoStyle: 'offensive' as const },
    };
    expect(
      recordAuraCombat(legacyAura, {
        actors: [player, strongerManaUser],
        winner: 'enemy',
        log: [],
      } as unknown as CombatState).energy.auraFeats,
    ).toEqual({});
    expect(recordAuraCombat(hero, { ...victorious, winner: 'enemy' }).energy.auraFeats).toEqual({
      egoDuels: 2,
    });
  });
});
