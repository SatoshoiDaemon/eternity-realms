import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type { EnergyDefinition } from '../content/schema';
import { createCharacter } from './model';
import { getUnaffiliatedEffects } from './unaffiliated';

const content = loadOfficialContent();
const character = (affinity = 'unaffiliated') => ({
  ...createCharacter({
    id: 'unaffiliated-hero',
    name: 'Hero',
    raceId: 'human',
    classId: 'wanderer',
  }),
  energy: { affinity, reserves: {} },
});

describe('Sem Afinidade progression effects', () => {
  it('loads the Incomplete mechanics from the declarative energy registry', () => {
    expect(
      getUnaffiliatedEffects(character(), content.energies.get('energy:unaffiliated')),
    ).toEqual({
      damageReduction: 0.2,
      physicalAttributeBonus: 40,
      trainingGainMultiplier: 2,
      requirementMultiplier: 0.5,
      directEnergyEffectMultiplier: 1,
      forbiddenAttributes: ['energy:chi', 'energy:mana', 'energy:spirit'],
      statusImmunities: [],
      combatTags: ['base:invisible', 'energy:unaffiliated-invisible'],
      energyActionRestrictions: {
        forbiddenProperties: ['mana', 'aura', 'chi', 'spirit'],
        forbiddenResources: ['mana', 'aura', 'chi', 'spirit'],
        exemptProperties: ['physical-weapon', 'mechanical-weapon', 'passive-weapon'],
      },
      traversalCapabilities: [],
      regionAccessBypassTags: ['mystical-barrier'],
      canAbsorbVitality: false,
      canSenseEnergy: true,
      canSenseSupernatural: true,
      canSeeEnergy: false,
    });
  });

  it('preserves the documented Restrição Celestial values for an explicitly staged save', () => {
    expect(
      getUnaffiliatedEffects(
        {
          ...character(),
          energy: {
            affinity: 'unaffiliated',
            unaffiliatedStage: 'celestial-restriction',
            reserves: {},
          },
        },
        content.energies.get('energy:unaffiliated'),
      ),
    ).toMatchObject({
      damageReduction: 0.4,
      physicalAttributeBonus: 150,
      trainingGainMultiplier: 2,
      requirementMultiplier: 0.5,
      directEnergyEffectMultiplier: 0.2,
      statusImmunities: [
        'core:confusion',
        'core:illusion-dot',
        'core:illusion-cc',
        'core:mental-control',
        'core:terror',
        'core:charm',
      ],
      combatTags: [
        'base:invisible',
        'energy:unaffiliated-invisible',
        'energy:unaffiliated-chosen-by-death',
        'energy:unaffiliated-premonition',
      ],
      traversalCapabilities: ['air-jump', 'wall-walking'],
      regionAccessBypassTags: ['mystical-barrier'],
      canAbsorbVitality: true,
      canSenseEnergy: true,
      canSenseSupernatural: true,
      canSeeEnergy: true,
      energyActionRestrictions: {
        forbiddenProperties: ['mana', 'aura', 'chi', 'spirit'],
        forbiddenResources: ['mana', 'aura', 'chi', 'spirit'],
        exemptProperties: ['physical-weapon', 'mechanical-weapon', 'passive-weapon'],
      },
    });
  });

  it('uses neutral defaults for other energy paths, absent records, and unknown stages', () => {
    expect(
      getUnaffiliatedEffects(character('mana'), content.energies.get('energy:unaffiliated')),
    ).toMatchObject({ damageReduction: 0, physicalAttributeBonus: 0, trainingGainMultiplier: 1 });
    expect(getUnaffiliatedEffects(character(), undefined)).toMatchObject({
      damageReduction: 0,
      physicalAttributeBonus: 0,
      trainingGainMultiplier: 1,
    });
    expect(
      getUnaffiliatedEffects(
        {
          ...character(),
          energy: { affinity: 'unaffiliated', unaffiliatedStage: 'missing' as never, reserves: {} },
        },
        content.energies.get('energy:unaffiliated'),
      ),
    ).toMatchObject({ damageReduction: 0, physicalAttributeBonus: 0 });
  });

  it('ignores malformed optional stage effects and defaults missing modifiers safely', () => {
    const definition = content.energies.get('energy:unaffiliated')!;
    const malformed = {
      ...definition,
      progression: [
        {
          stage: 'incomplete',
          damageReduction: Number.NaN,
          physicalAttributeBonus: 'invalid',
          trainingGainMultiplier: Number.POSITIVE_INFINITY,
          requirementMultiplier: Number.NaN,
          directEnergyEffectMultiplier: 0.5,
          forbiddenAttributes: [5],
          statusImmunities: [null, 42, 'core:terror'],
          combatTags: [null, 4, 'base:invisible'],
          traversalCapabilities: [null, 7, 'wall-walking'],
          regionAccessBypassTags: ['mystical-barrier', false],
        },
      ],
    } as unknown as EnergyDefinition;
    expect(getUnaffiliatedEffects(character(), malformed)).toEqual({
      damageReduction: 0,
      physicalAttributeBonus: 0,
      trainingGainMultiplier: 1,
      requirementMultiplier: 1,
      directEnergyEffectMultiplier: 0.5,
      forbiddenAttributes: [],
      statusImmunities: ['core:terror'],
      combatTags: ['base:invisible'],
      traversalCapabilities: ['wall-walking'],
      regionAccessBypassTags: ['mystical-barrier'],
      canAbsorbVitality: false,
      canSenseEnergy: false,
      canSenseSupernatural: false,
      canSeeEnergy: false,
    });
    expect(
      getUnaffiliatedEffects(character(), {
        ...definition,
        progression: [{ stage: 'incomplete' }],
      }),
    ).toEqual({
      damageReduction: 0,
      physicalAttributeBonus: 0,
      trainingGainMultiplier: 1,
      requirementMultiplier: 1,
      directEnergyEffectMultiplier: 1,
      forbiddenAttributes: [],
      statusImmunities: [],
      combatTags: [],
      traversalCapabilities: [],
      regionAccessBypassTags: [],
      canAbsorbVitality: false,
      canSenseEnergy: false,
      canSenseSupernatural: false,
      canSeeEnergy: false,
    });
  });

  it('preserves optional action-restriction fields when a stage omits them', () => {
    const definition = content.energies.get('energy:unaffiliated')!;
    const effects = getUnaffiliatedEffects(character(), {
      ...definition,
      progression: [{ stage: 'incomplete', combatActionRules: {} }],
    });

    expect(effects.energyActionRestrictions).toEqual({});
    expect(effects.energyActionRestrictions).not.toHaveProperty('forbiddenProperties');
    expect(effects.energyActionRestrictions).not.toHaveProperty('forbiddenResources');
    expect(effects.energyActionRestrictions).not.toHaveProperty('exemptProperties');
  });
});
