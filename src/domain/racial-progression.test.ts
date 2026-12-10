import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import type { CombatActor } from '../combat/types';
import { createCharacter } from './model';
import {
  getRacialAttributeChoices,
  getRacialAttributeMultipliers,
  getDeactivatedRacialFeatureIds,
  getDisabledRacialInteractions,
  getEffectiveRacialMechanics,
  getRacialPermanentEffectMilestones,
  getRacialPermanentEffects,
  getRacialTransitionProgress,
  getRacialFeatureDeactivation,
  getAvailableRacialForms,
  getRacialPreferenceOptions,
  getRacialPreferenceStatusOptions,
  getRacialSummonSize,
  selectRacialAttribute,
  selectRacialAnchorRegion,
  selectRacialElement,
  selectRacialForm,
  selectRacialPreference,
  selectRacialPreferenceFromRegistry,
  applyRacialTransition,
  setRacialSummonSize,
} from './racial-progression';

const content = loadOfficialContent();
const character = (raceId: string, level = 1) => ({
  ...createCharacter({ id: 'racial-form', name: 'Form', raceId, classId: 'wanderer' }),
  level,
});

describe('racial transformations', () => {
  it('lists forms by configured race and level requirements', () => {
    const vampire = content.races.get('vampire')!;
    expect(getAvailableRacialForms(character('vampire'), vampire).map(({ id }) => id)).toEqual([
      'bat',
      'wolf',
      'mist',
    ]);
    expect(
      getAvailableRacialForms(character('vampire', 100), vampire).map(({ id }) => id),
    ).toContain('demonic');
    const legacyRace = { ...vampire, racialMechanics: undefined };
    expect(getAvailableRacialForms(character('vampire'), legacyRace)).toEqual([]);
  });

  it('makes the humanoid default and partial dragon form available and persists the choice', () => {
    const dragon = content.races.get('dragon')!;
    expect(getAvailableRacialForms(character('dragon'), dragon).map(({ id }) => id)).toEqual([
      'humanoid',
      'partial',
      'complete',
    ]);
    expect(selectRacialForm(character('dragon'), dragon, 'partial').racialForm).toBe('partial');
  });

  it('selects and clears a form while rejecting races, unknown forms, and locked forms', () => {
    const vampire = content.races.get('vampire')!;
    expect(selectRacialForm(character('vampire'), vampire, 'wolf').racialForm).toBe('wolf');
    expect(
      selectRacialForm({ ...character('vampire'), racialForm: 'wolf' }, vampire, undefined),
    ).not.toHaveProperty('racialForm');
    expect(() => selectRacialForm(character('vampire'), vampire, 'demonic')).toThrow('level 100');
    expect(() => selectRacialForm(character('vampire'), vampire, 'missing')).toThrow(
      'Unknown racial form',
    );
    expect(() => selectRacialForm(character('human'), vampire, 'wolf')).toThrow('own race');
  });

  it('prevents selecting forms that were suppressed by an unmet racial need', () => {
    const vampire = content.races.get('vampire')!;
    const hungry = {
      ...character('vampire'),
      extensions: {
        racialNeeds: {
          blood: { fedAt: 0, observedAt: 10 * 86_400_000, missedIntervals: 10 },
        },
      },
    };

    expect(() => selectRacialForm(hungry, vampire, 'bat')).toThrow(
      'suppressed by an unmet racial need',
    );
  });
});

describe('declarative racial transitions', () => {
  const doll = content.races.get('doll')!;
  const eligibleDoll = (items: Record<string, number> = {}) => ({
    ...character('doll', 101),
    inventory: items,
  });

  it('reports level, item, and completion requirements from race content', () => {
    expect(getRacialTransitionProgress(character('doll', 100), doll)).toMatchObject([
      { transitionId: 'heart-transplant', requiredLevel: 101, unlocked: false, canApply: false },
    ]);
    expect(getRacialTransitionProgress(eligibleDoll(), doll)).toMatchObject([
      {
        transitionId: 'heart-transplant',
        unlocked: true,
        canApply: false,
        missingItems: [{ itemId: 'human-heart', required: 1, owned: 0 }],
      },
    ]);
    expect(getRacialTransitionProgress(eligibleDoll({ 'human-heart': 1 }), doll)).toMatchObject([
      { unlocked: true, canApply: true, missingItems: [] },
    ]);
    expect(getRacialTransitionProgress(character('human', 101), doll)).toEqual([
      expect.objectContaining({ unlocked: false, canApply: false }),
    ]);
    expect(getRacialTransitionProgress(eligibleDoll({ 'human-heart': -1 }), doll)[0]).toMatchObject(
      { canApply: false, missingItems: [{ owned: 0 }] },
    );
  });

  it('applies the heart transplant once and consumes its declared item cost', () => {
    const before = eligibleDoll({ 'human-heart': 2, 'healing-potion': 3 });
    const after = applyRacialTransition(before, doll, 'heart-transplant');

    expect(after.inventory).toEqual({ 'human-heart': 1, 'healing-potion': 3 });
    expect(after.extensions.racialTransitions).toEqual({ doll: ['heart-transplant'] });
    expect(getRacialTransitionProgress(after, doll)).toMatchObject([
      { selected: true, canApply: false },
    ]);
    expect(() => applyRacialTransition(after, doll, 'heart-transplant')).toThrow(
      'already completed',
    );
  });

  it('enforces race, unlock, content, and inventory gates without mutating the save', () => {
    expect(() => applyRacialTransition(eligibleDoll(), doll, 'unknown')).toThrow(
      'Unknown racial transition',
    );
    expect(() => applyRacialTransition(character('human', 101), doll, 'heart-transplant')).toThrow(
      'own race',
    );
    expect(() => applyRacialTransition(character('doll', 100), doll, 'heart-transplant')).toThrow(
      'requires level 101',
    );
    const noHeart = eligibleDoll();
    expect(() => applyRacialTransition(noHeart, doll, 'heart-transplant')).toThrow('human-heart');
    expect(noHeart.inventory).toEqual({});
  });

  it('changes only the declared racial mechanics and keeps unrelated Doll powers active', () => {
    const before = eligibleDoll({ 'human-heart': 1 });
    const after = applyRacialTransition(before, doll, 'heart-transplant');
    const original = getEffectiveRacialMechanics(before, doll)!;
    const transplanted = getEffectiveRacialMechanics(after, doll)!;

    expect(original.blockRegeneration).toBe(true);
    expect(original.forbiddenTrainingAttributes).toContain('physical:strength');
    expect(original.statusImmunities).toEqual(['core:confusion', 'core:charm']);
    expect(transplanted.blockRegeneration).toBe(false);
    expect(transplanted.forbiddenTrainingAttributes).toEqual([]);
    expect(transplanted.statusImmunities).toEqual([]);
    expect(getDisabledRacialInteractions(after, doll)).toEqual(
      expect.arrayContaining([
        'race:doll:confusion-immunity',
        'race:doll:charm-immunity',
        'race:doll:external-buff-immunity',
      ]),
    );
    expect(getDisabledRacialInteractions(after, doll)).not.toEqual(
      expect.arrayContaining(['race:doll:puppeteer-strings', 'race:doll:magic-charge']),
    );
    expect(getDeactivatedRacialFeatureIds(after, doll)).toEqual(
      expect.arrayContaining(['artificial-being', 'heartless']),
    );
    expect(getRacialFeatureDeactivation(after, doll, 'heartless')?.id).toBe('heart-transplant');
    expect(getRacialFeatureDeactivation(before, doll, 'heartless')).toBeUndefined();
  });

  it('ignores malformed and unknown persisted transition IDs and races without transition content', () => {
    const malformed = {
      ...eligibleDoll(),
      extensions: { racialTransitions: { doll: ['missing-transition', 5, null] } },
    };
    expect(getRacialTransitionProgress(malformed, doll)).toMatchObject([
      { selected: false, canApply: false },
    ]);
    expect(getDeactivatedRacialFeatureIds(malformed, doll)).toEqual([]);
    expect(getDisabledRacialInteractions(malformed, doll)).toEqual([]);
    expect(getEffectiveRacialMechanics(malformed, doll)?.blockRegeneration).toBe(true);

    const nonArray = {
      ...eligibleDoll(),
      extensions: { racialTransitions: { doll: 'heart-transplant' } },
    };
    expect(getRacialTransitionProgress(nonArray, doll)).toMatchObject([
      { selected: false, canApply: false },
    ]);

    const noMechanics = { ...doll, racialMechanics: undefined };
    expect(getRacialTransitionProgress(eligibleDoll(), noMechanics)).toEqual([]);
    expect(
      getRacialTransitionProgress(
        {
          ...eligibleDoll(),
          extensions: { racialTransitions: { doll: [] } },
        },
        noMechanics,
      ),
    ).toEqual([]);
    expect(getDeactivatedRacialFeatureIds(eligibleDoll(), noMechanics)).toEqual([]);
    expect(getDisabledRacialInteractions(eligibleDoll(), noMechanics)).toEqual([]);
    expect(getEffectiveRacialMechanics(eligibleDoll(), noMechanics)).toBeUndefined();
  });

  it('repairs null and array transition extension values when a transformation is saved', () => {
    for (const malformed of [null, [], { otherRace: ['preserved-transition'] }]) {
      const before = {
        ...eligibleDoll({ 'human-heart': 1 }),
        extensions: { racialTransitions: malformed },
      };

      expect(
        applyRacialTransition(before, doll, 'heart-transplant').extensions.racialTransitions,
      ).toEqual({
        ...(typeof malformed === 'object' && malformed !== null && !Array.isArray(malformed)
          ? malformed
          : {}),
        doll: ['heart-transplant'],
      });
    }
  });
});

describe('registry-backed racial combat preferences', () => {
  it('lists matching enemy registry entries and binds the selected NPC as a controlled carrier', () => {
    const weapon = content.races.get('intelligent-weapon')!;
    const preference = weapon.racialMechanics!.combatPreferences[0]!;
    const options = getRacialPreferenceOptions(
      preference,
      content.effects.values(),
      content.enemies.values(),
    );

    expect(options.map(({ id }) => id)).toEqual([
      'core:rift-arcanist',
      'core:p4-vaeloria-3',
      'core:p4-mourland-4',
      'core:p4-vrakkas-4',
      'core:p4-boss-riptide',
      'core:p4-dross-4',
      'core:p4-xochitlan-3',
      'core:p4-boss-vrakkas',
      'core:p4-vrakkas-1',
      'core:p4-vrakkas-3',
      'core:p4-mourland-2',
      'core:p4-caelum-4',
      'core:p4-vaeloria-2',
    ]);
    expect(
      getRacialPreferenceOptions(
        { ...preference, requiredTags: undefined },
        [],
        content.enemies.values(),
      ),
    ).toHaveLength(content.enemies.size);
    expect(
      getRacialPreferenceOptions(
        content.races
          .get('demon')!
          .racialMechanics!.combatPreferences.find(({ id }) => id === 'favoriteEmotionStatusId')!,
        content.effects.values(),
      ),
    ).toEqual(
      getRacialPreferenceStatusOptions(
        content.races
          .get('demon')!
          .racialMechanics!.combatPreferences.find(({ id }) => id === 'favoriteEmotionStatusId')!,
        content.effects.values(),
      ),
    );
    const selected = selectRacialPreferenceFromRegistry(
      character('intelligent-weapon'),
      weapon,
      preference.id,
      options.find(({ id }) => id === 'core:p4-vaeloria-2')!.id,
      content.enemies.values(),
    );
    expect(selected.racialPreferences).toEqual({ carrier: 'core:p4-vaeloria-2' });
    expect(selected.extensions.controlledEntities).toContainEqual(
      expect.objectContaining({
        id: 'racial-carrier:racial-form:carrier:core:p4-vaeloria-2',
        name: 'Soldado da Vanguarda',
        speciesId: 'core:p4-vaeloria-2',
        side: 'party',
        state: 'ready',
        racialCarrierPreferenceId: 'carrier',
        tags: expect.arrayContaining(['race:intelligent-weapon-deep-learning']),
      }),
    );
  });

  it('replaces or clears only the carrier belonging to that preference', () => {
    const weapon = content.races.get('intelligent-weapon')!;
    const preference = weapon.racialMechanics!.combatPreferences[0]!;
    const base = character('intelligent-weapon');
    const first = selectRacialPreferenceFromRegistry(
      {
        ...base,
        extensions: { ...base.extensions, controlledEntities: [{ id: 'unrelated-entity' }] },
      },
      weapon,
      preference.id,
      'core:p4-vaeloria-2',
      content.enemies.values(),
    );
    const second = selectRacialPreferenceFromRegistry(
      first,
      weapon,
      preference.id,
      'core:p4-vrakkas-1',
      content.enemies.values(),
    );

    expect(second.racialPreferences).toEqual({ carrier: 'core:p4-vrakkas-1' });
    expect(second.extensions.controlledEntities).toHaveLength(2);
    expect(second.extensions.controlledEntities).toContainEqual({ id: 'unrelated-entity' });
    expect(second.extensions.controlledEntities).toContainEqual(
      expect.objectContaining({ speciesId: 'core:p4-vrakkas-1' }),
    );
    const cleared = selectRacialPreferenceFromRegistry(
      second,
      weapon,
      preference.id,
      undefined,
      content.enemies.values(),
    );
    expect(cleared).not.toHaveProperty('racialPreferences');
    expect(cleared.extensions.controlledEntities).toEqual([{ id: 'unrelated-entity' }]);
    const malformedRoster = {
      ...base,
      extensions: { ...base.extensions, controlledEntities: { id: 'not-an-array' } },
    };
    expect(
      selectRacialPreferenceFromRegistry(
        malformedRoster,
        weapon,
        preference.id,
        'core:p4-vaeloria-2',
        content.enemies.values(),
      ).extensions.controlledEntities,
    ).toHaveLength(1);
  });

  it('keeps registry carriers unchanged when a preference does not add race-specific tags', () => {
    const weapon = content.races.get('intelligent-weapon')!;
    const preference = weapon.racialMechanics!.combatPreferences[0]!;
    const compatibleRace = {
      ...weapon,
      racialMechanics: {
        ...weapon.racialMechanics!,
        combatPreferences: [{ ...preference, actorTags: undefined }],
      },
    };
    const selected = selectRacialPreferenceFromRegistry(
      character('intelligent-weapon'),
      compatibleRace,
      preference.id,
      'core:p4-vaeloria-2',
      content.enemies.values(),
    );
    const controlledEntities = selected.extensions.controlledEntities as CombatActor[];
    const carrier = controlledEntities[0]!;

    expect(carrier.tags).toEqual(content.enemies.get('core:p4-vaeloria-2')!.tags);
  });

  it('rejects carriers outside the preference tags and another race', () => {
    const weapon = content.races.get('intelligent-weapon')!;
    expect(() =>
      selectRacialPreferenceFromRegistry(
        character('intelligent-weapon'),
        weapon,
        'carrier',
        'core:quarry-stalker',
        content.enemies.values(),
      ),
    ).toThrow('Unavailable value');
    expect(() =>
      selectRacialPreferenceFromRegistry(
        character('human'),
        weapon,
        'carrier',
        'core:p4-vaeloria-2',
        content.enemies.values(),
      ),
    ).toThrow('must belong to the character race');
    expect(() =>
      selectRacialPreferenceFromRegistry(
        character('demon'),
        content.races.get('demon')!,
        'demonObedience',
        'defy',
        content.enemies.values(),
      ),
    ).toThrow('does not use the enemy registry');
    expect(() =>
      selectRacialPreferenceFromRegistry(
        character('intelligent-weapon'),
        weapon,
        'missing-preference',
        undefined,
        content.enemies.values(),
      ),
    ).toThrow('Unknown racial combat preference');
  });
});

describe('racial summon customization', () => {
  const kitsune = content.races.get('kitsune')!;
  const control = kitsune.racialMechanics!.summonSizeControls[0]!;

  it('uses the configured default and saves an unrestricted positive height', () => {
    const start = character('kitsune', 800);
    expect(getRacialSummonSize(start, kitsune, control.id)).toBe(1);
    const resized = setRacialSummonSize(start, kitsune, control.id, 4.5);

    expect(resized.extensions.racialSummonSizes).toEqual({ [control.id]: 4.5 });
    expect(getRacialSummonSize(resized, kitsune, control.id)).toBe(4.5);
  });

  it('falls back safely for another race and malformed saved sizes', () => {
    expect(getRacialSummonSize(character('human'), kitsune, control.id)).toBe(1);
    for (const savedSizes of [null, ['broken'], 3]) {
      const malformedContainer = {
        ...character('kitsune'),
        extensions: { racialSummonSizes: savedSizes },
      };
      expect(getRacialSummonSize(malformedContainer, kitsune, control.id)).toBe(1);
    }
    for (const saved of [0, Number.NaN, 'large']) {
      const malformed = {
        ...character('kitsune'),
        extensions: { racialSummonSizes: { [control.id]: saved } },
      };
      expect(getRacialSummonSize(malformed, kitsune, control.id)).toBe(1);
    }
    expect(() => getRacialSummonSize(character('kitsune'), kitsune, 'unknown')).toThrow(
      'Unknown racial summon size control',
    );
  });

  it('rejects another race, undeclared controls, non-summon actions, and invalid sizes', () => {
    const start = character('kitsune', 800);
    expect(() => setRacialSummonSize(character('human'), kitsune, control.id, 1)).toThrow(
      'own race',
    );
    expect(() => setRacialSummonSize(start, kitsune, 'unknown', 1)).toThrow(
      'Unknown racial summon size control',
    );
    for (const height of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => setRacialSummonSize(start, kitsune, control.id, height)).toThrow(
        'finite positive number',
      );
    }
    const invalidActionRace = {
      ...kitsune,
      racialMechanics: {
        ...kitsune.racialMechanics!,
        summonSizeControls: [{ ...control, actionId: 'race:kitsune:missing' }],
      },
    };
    expect(() => setRacialSummonSize(start, invalidActionRace, control.id, 1)).toThrow(
      'requires a summon action',
    );
    const attackActionRace = {
      ...kitsune,
      racialMechanics: {
        ...kitsune.racialMechanics!,
        summonSizeControls: [{ ...control, actionId: 'race:kitsune-kage-teleport' }],
      },
    };
    expect(() => setRacialSummonSize(start, attackActionRace, control.id, 1)).toThrow(
      'requires a summon action',
    );
    const summonWithoutSpecRace = {
      ...kitsune,
      combatActions: kitsune.combatActions!.map((action) =>
        action.id === control.actionId ? { ...action, summon: undefined } : action,
      ),
    };
    expect(() => setRacialSummonSize(start, summonWithoutSpecRace, control.id, 1)).toThrow(
      'requires a summon action',
    );
  });
});

describe('racial elemental identity', () => {
  it('selects one documented element for elemental races and clears it', () => {
    const elemental = content.races.get('elemental')!;
    const selected = selectRacialElement(character('elemental'), elemental, 'fire');
    expect(selected.racialElement).toBe('fire');
    expect(selectRacialElement(selected, elemental, undefined)).not.toHaveProperty('racialElement');
    expect(() => selectRacialElement(character('human'), elemental, 'fire')).toThrow('own race');
    expect(() => selectRacialElement(character('elemental'), elemental, 'void')).toThrow(
      'Unknown racial element',
    );
  });

  it('locks a racial element choice until its configured progression milestone', () => {
    const gatedRace = content.races.get('kitsune')!;

    expect(gatedRace.racialMechanics?.elementChoices).toHaveLength(7);
    expect(() => selectRacialElement(character('kitsune', 799), gatedRace, 'fire')).toThrow(
      'requires level 800',
    );
    expect(selectRacialElement(character('kitsune', 800), gatedRace, 'fire').racialElement).toBe(
      'fire',
    );
  });

  it('lets Mana Dragons use owned affinities and fixes a non-Mana Dragon to its initial element', () => {
    const dragon = content.races.get('dragon')!;
    const manaDragon = {
      ...character('dragon'),
      energy: { affinity: 'mana', affinities: ['fire', 'water'], reserves: {} },
    };
    expect(selectRacialElement(manaDragon, dragon, 'water').racialElement).toBe('water');
    expect(() => selectRacialElement(manaDragon, dragon, 'earth')).toThrow(
      'selected for their current energy path',
    );
    expect(
      selectRacialElement({ ...manaDragon, racialElement: 'fire' }, dragon, 'water').racialElement,
    ).toBe('water');

    const nonManaDragon = selectRacialElement(character('dragon'), dragon, 'fire');
    expect(() => selectRacialElement(nonManaDragon, dragon, 'water')).toThrow(
      'initial element for this energy path cannot be changed',
    );
    expect(() => selectRacialElement(nonManaDragon, dragon, undefined)).toThrow(
      'initial element for this energy path cannot be changed',
    );
  });

  it('applies element affinity and lock rules to mod races from racial mechanics', () => {
    const dragon = content.races.get('dragon')!;
    const modRace = { ...dragon, id: 'mod:affinity-locked-race' };
    const manaCharacter = {
      ...character(modRace.id),
      energy: { affinity: 'mana', affinities: ['fire', 'water'], reserves: {} },
    };

    expect(selectRacialElement(manaCharacter, modRace, 'water').racialElement).toBe('water');
    expect(() => selectRacialElement(manaCharacter, modRace, 'earth')).toThrow(
      'selected for their current energy path',
    );
    const unaffiliated = selectRacialElement(character(modRace.id), modRace, 'fire');
    expect(() => selectRacialElement(unaffiliated, modRace, 'water')).toThrow(
      'initial element for this energy path cannot be changed',
    );
  });

  it('honors a reduced effective unlock level when a Prodigy modifies requirements', () => {
    const kitsune = content.races.get('kitsune')!;
    const prodigy = {
      ...character('kitsune', 400),
      prodigy: { archetype: 'intellectual' as const, unlockedAtLevel: 20 },
    };

    expect(selectRacialElement(prodigy, kitsune, 'water', 400).racialElement).toBe('water');
    expect(() => selectRacialElement({ ...prodigy, level: 399 }, kitsune, 'water', 400)).toThrow(
      'requires level 400',
    );
  });
});

describe('racial anchor region', () => {
  it('selects and clears an available region for location-bound racial effects', () => {
    const regions = new Set(content.regions.keys());
    const selected = selectRacialAnchorRegion(character('ghost'), 'vaeloria', regions);

    expect(selected.racialAnchorRegionId).toBe('vaeloria');
    expect(selectRacialAnchorRegion(selected, undefined, regions)).not.toHaveProperty(
      'racialAnchorRegionId',
    );
    expect(() => selectRacialAnchorRegion(character('ghost'), 'missing', regions)).toThrow(
      'Unknown racial anchor region',
    );
  });
});

describe('racial combat preferences', () => {
  it('offers registered status effects that match the declared preference tag', () => {
    const demon = content.races.get('demon')!;
    const preference = demon.racialMechanics!.combatPreferences[0]!;

    expect(
      getRacialPreferenceStatusOptions(preference, content.effects.values()).map(({ id }) => id),
    ).toContain('core:terror');
    expect(
      getRacialPreferenceStatusOptions(preference, content.effects.values()).map(({ id }) => id),
    ).not.toContain('core:burn');
    expect(
      getRacialPreferenceStatusOptions(
        { ...preference, statusTag: undefined },
        content.effects.values(),
      ).length,
    ).toBeGreaterThan(0);
  });

  it('offers declared behavioral options without filtering the status registry', () => {
    const demon = content.races.get('demon')!;
    const preference = demon.racialMechanics!.combatPreferences.find(
      ({ id }) => id === 'demonObedience',
    )!;

    expect(preference.defaultValue).toBe('obey');
    expect(getRacialPreferenceStatusOptions(preference, content.effects.values())).toEqual([
      { id: 'obey', name: 'Obedecer' },
      { id: 'defy', name: 'Desobedecer' },
    ]);
  });

  it('stores, replaces, and clears a declared combat preference', () => {
    const demon = content.races.get('demon')!;
    const base = character('demon');
    const selected = selectRacialPreference(base, demon, 'favoriteEmotionStatusId', 'core:terror', [
      'core:terror',
      'core:charm',
    ]);

    expect(selected.racialPreferences).toEqual({ favoriteEmotionStatusId: 'core:terror' });
    expect(
      selectRacialPreference(selected, demon, 'favoriteEmotionStatusId', 'core:charm', [
        'core:terror',
        'core:charm',
      ]).racialPreferences,
    ).toEqual({ favoriteEmotionStatusId: 'core:charm' });
    expect(
      selectRacialPreference(selected, demon, 'favoriteEmotionStatusId', undefined, []),
    ).not.toHaveProperty('racialPreferences');
    expect(
      selectRacialPreference(
        { ...selected, racialPreferences: { favoriteEmotionStatusId: 'core:terror', other: 'x' } },
        demon,
        'favoriteEmotionStatusId',
        undefined,
        [],
      ).racialPreferences,
    ).toEqual({ other: 'x' });
  });

  it('persists a Demon obedience choice through the generic racial preference operation', () => {
    const demon = content.races.get('demon')!;
    const selected = selectRacialPreference(character('demon'), demon, 'demonObedience', 'defy', [
      'obey',
      'defy',
    ]);

    expect(selected.racialPreferences).toEqual({ demonObedience: 'defy' });
  });

  it('locks a Warforged material after its initial project choice', () => {
    const warforged = content.races.get('warforged')!;
    const options = ['silver', 'iron', 'bronze', 'gold'];
    const selected = selectRacialPreference(
      character('warforged'),
      warforged,
      'material',
      'silver',
      options,
    );

    expect(selected.racialPreferences).toEqual({ material: 'silver' });
    expect(selectRacialPreference(selected, warforged, 'material', 'silver', options)).toEqual(
      selected,
    );
    expect(() => selectRacialPreference(selected, warforged, 'material', 'gold', options)).toThrow(
      'is locked after selection',
    );
    expect(() =>
      selectRacialPreference(selected, warforged, 'material', undefined, options),
    ).toThrow('is locked after selection');
  });

  it('rejects preferences for another race, undeclared keys, and invalid choices', () => {
    const demon = content.races.get('demon')!;
    expect(() =>
      selectRacialPreference(character('human'), demon, 'favoriteEmotionStatusId', 'core:terror', [
        'core:terror',
      ]),
    ).toThrow('must belong to the character race');
    expect(() =>
      selectRacialPreference(character('demon'), demon, 'unknown-preference', 'core:terror', [
        'core:terror',
      ]),
    ).toThrow('Unknown racial combat preference');
    expect(() =>
      selectRacialPreference(character('demon'), demon, 'favoriteEmotionStatusId', 'core:burn', [
        'core:terror',
      ]),
    ).toThrow('Unavailable value');
  });
});

describe('Kitsune Kurama level milestones', () => {
  it('grants the fourth tail permanent Blessing at level 300', () => {
    const kitsune = content.races.get('kitsune')!;

    expect(getRacialPermanentEffectMilestones(character('kitsune', 299), kitsune)).toContainEqual(
      expect.objectContaining({
        progressionId: 'kitsune:kurama-fourth-tail-blessing',
        requiredLevel: 300,
        unlocked: false,
      }),
    );
    expect(getRacialPermanentEffects(character('kitsune', 300), kitsune)).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 2, persistent: true }),
    );
  });
});

describe('data-driven racial attribute milestones', () => {
  const warforged = content.races.get('warforged')!;

  it('shows unlocked and future level milestones with their selectable attributes', () => {
    const milestones = getRacialAttributeChoices(character('warforged', 400), warforged);

    expect(milestones).toHaveLength(5);
    expect(milestones.map(({ requiredLevel, unlocked }) => [requiredLevel, unlocked])).toEqual([
      [200, true],
      [400, true],
      [600, false],
      [800, false],
      [1_000, false],
    ]);
    expect(milestones[0]?.attributes).toEqual([
      'vigor',
      'resistance',
      'speed',
      'dexterity',
      'precision',
      'strength',
    ]);
  });

  it('stores each choice and combines repeated bonuses additively without attribute caps', () => {
    const start = character('warforged', 600);
    const one = selectRacialAttribute(start, warforged, 'warforged:physical-evolution', 0, 'vigor');
    const two = selectRacialAttribute(one, warforged, 'warforged:physical-evolution', 1, 'vigor');
    const three = selectRacialAttribute(
      two,
      warforged,
      'warforged:physical-evolution',
      2,
      'strength',
    );

    expect(three.racialAttributeChoices?.['warforged:physical-evolution']).toEqual([
      'vigor',
      'vigor',
      'strength',
    ]);
    expect(getRacialAttributeMultipliers(three, warforged)).toEqual({
      vigor: 1.5,
      strength: 1.25,
    });
  });

  it('rejects unearned, invalid, and other-race selections', () => {
    expect(() =>
      selectRacialAttribute(
        character('warforged', 199),
        warforged,
        'warforged:physical-evolution',
        0,
        'vigor',
      ),
    ).toThrow('requires level 200');
    expect(() =>
      selectRacialAttribute(
        character('human', 200),
        warforged,
        'warforged:physical-evolution',
        0,
        'vigor',
      ),
    ).toThrow('own race');
    expect(() =>
      selectRacialAttribute(character('warforged', 200), warforged, 'missing', 0, 'vigor'),
    ).toThrow('Unknown racial attribute progression');
    expect(() =>
      selectRacialAttribute(
        character('warforged', 200),
        warforged,
        'warforged:physical-evolution',
        -1,
        'vigor',
      ),
    ).toThrow('milestone index');
    expect(() =>
      selectRacialAttribute(
        character('warforged', 200),
        warforged,
        'warforged:physical-evolution',
        0,
        'chi',
      ),
    ).toThrow('Unknown racial attribute choice');
    expect(() =>
      selectRacialAttribute(
        character('warforged', 1_001),
        warforged,
        'warforged:physical-evolution',
        5,
        'vigor',
      ),
    ).toThrow('requires level 1200');
  });
});

describe('automatic permanent racial effects by level', () => {
  const warforged = content.races.get('warforged')!;

  it('lists unlocked and future level thresholds and caps at the configured milestone', () => {
    expect(getRacialPermanentEffectMilestones(character('warforged', 250), warforged)).toEqual([
      expect.objectContaining({ requiredLevel: 100, effectId: 'core:protection', unlocked: true }),
      expect.objectContaining({ requiredLevel: 200, effectId: 'core:protection', unlocked: true }),
      expect.objectContaining({ requiredLevel: 300, effectId: 'core:protection', unlocked: false }),
      expect.objectContaining({ requiredLevel: 400, unlocked: false }),
      expect.objectContaining({ requiredLevel: 500, unlocked: false }),
    ]);
    expect(getRacialPermanentEffectMilestones(character('warforged', 600), warforged)).toHaveLength(
      5,
    );
  });

  it('handles races without milestones and combines repeatable effects without a level cap', () => {
    const noMechanics = { ...warforged, racialMechanics: undefined };
    expect(getRacialPermanentEffectMilestones(character('warforged', 500), noMechanics)).toEqual(
      [],
    );
    expect(getRacialPermanentEffects(character('warforged', 500), noMechanics)).toEqual([]);

    const unbounded = {
      ...warforged,
      racialMechanics: {
        ...warforged.racialMechanics!,
        attributeMilestones: [
          {
            id: 'race:test-unbounded',
            everyLevels: 100,
            multiplierPerChoice: 0.1,
            attributes: ['vigor'],
          },
        ],
        permanentEffectMilestones: [
          {
            id: 'race:test-protection',
            everyLevels: 100,
            maxLevel: 200,
            effect: {
              id: 'core:protection',
              category: 'buff',
              potency: 1,
              counter: 0,
            },
          },
          {
            id: 'race:test-protection-repeat',
            everyLevels: 200,
            effect: {
              id: 'core:protection',
              category: 'buff',
              potency: 2,
              counter: 0,
            },
          },
          {
            id: 'race:test-default-potency',
            everyLevels: 250,
            effect: {
              id: 'core:blessing',
              category: 'buff',
              counter: 0,
            },
          },
        ],
      },
    } as unknown as RaceDefinition;

    expect(getRacialAttributeChoices(character('warforged', 250), unbounded)).toMatchObject([
      { requiredLevel: 100, unlocked: true, selectedAttribute: undefined },
      { requiredLevel: 200, unlocked: true, selectedAttribute: undefined },
    ]);
    expect(getRacialPermanentEffectMilestones(character('warforged', 250), unbounded)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ effectId: 'core:blessing', potency: 1, unlocked: true }),
      ]),
    );
    expect(getRacialPermanentEffects(character('warforged', 50), unbounded)).toEqual([]);
    expect(getRacialPermanentEffects(character('warforged', 250), unbounded)).toEqual([
      expect.objectContaining({
        id: 'core:protection',
        potency: 4,
        counter: 0,
        persistent: true,
      }),
      expect.objectContaining({
        id: 'core:blessing',
        potency: 1,
        counter: 0,
        persistent: true,
      }),
    ]);
  });
});
