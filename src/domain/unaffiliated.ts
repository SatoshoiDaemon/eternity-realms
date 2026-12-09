import type { EnergyDefinition } from '../content/schema';
import type { Character, EnergyActionRestrictions } from './types';

export interface UnaffiliatedEffects {
  damageReduction: number;
  physicalAttributeBonus: number;
  trainingGainMultiplier: number;
  requirementMultiplier: number;
  directEnergyEffectMultiplier: number;
  forbiddenAttributes: string[];
  statusImmunities: string[];
  combatTags: string[];
  energyActionRestrictions?: EnergyActionRestrictions;
  traversalCapabilities: string[];
  regionAccessBypassTags: string[];
  canAbsorbVitality: boolean;
  canSenseEnergy: boolean;
  canSenseSupernatural: boolean;
  canSeeEnergy: boolean;
}

const NO_UNAFFILIATED_EFFECTS: UnaffiliatedEffects = {
  damageReduction: 0,
  physicalAttributeBonus: 0,
  trainingGainMultiplier: 1,
  requirementMultiplier: 1,
  directEnergyEffectMultiplier: 1,
  forbiddenAttributes: [],
  statusImmunities: [],
  combatTags: [],
  energyActionRestrictions: undefined,
  traversalCapabilities: [],
  regionAccessBypassTags: [],
  canAbsorbVitality: false,
  canSenseEnergy: false,
  canSenseSupernatural: false,
  canSeeEnergy: false,
};

function finiteNumber(record: Record<string, unknown>, key: string, fallback: number): number {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function getUnaffiliatedEffects(
  character: Character,
  definition: EnergyDefinition | undefined,
): UnaffiliatedEffects {
  if (character.energy.affinity !== 'unaffiliated' || !definition) {
    return { ...NO_UNAFFILIATED_EFFECTS, forbiddenAttributes: [] };
  }
  const stageId = character.energy.unaffiliatedStage ?? 'incomplete';
  const stage = definition.progression.find((entry) => entry.stage === stageId);
  if (!stage) return { ...NO_UNAFFILIATED_EFFECTS, forbiddenAttributes: [] };
  const forbiddenAttributes = Array.isArray(stage.forbiddenAttributes)
    ? stage.forbiddenAttributes.filter(
        (attribute): attribute is string => typeof attribute === 'string',
      )
    : [];
  const statusImmunities = Array.isArray(stage.statusImmunities)
    ? stage.statusImmunities.filter((statusId): statusId is string => typeof statusId === 'string')
    : [];
  const combatTags = Array.isArray(stage.combatTags)
    ? stage.combatTags.filter((tag): tag is string => typeof tag === 'string')
    : [];
  const traversalCapabilities = Array.isArray(stage.traversalCapabilities)
    ? stage.traversalCapabilities.filter(
        (capability): capability is string => typeof capability === 'string',
      )
    : [];
  const regionAccessBypassTags = Array.isArray(stage.regionAccessBypassTags)
    ? stage.regionAccessBypassTags.filter((tag): tag is string => typeof tag === 'string')
    : [];
  const energySense =
    typeof stage.energySense === 'object' && stage.energySense !== null
      ? (stage.energySense as Record<string, unknown>)
      : {};
  const energyActionRestrictions = stage.combatActionRules
    ? {
        ...stage.combatActionRules,
        ...(stage.combatActionRules.forbiddenProperties
          ? { forbiddenProperties: [...stage.combatActionRules.forbiddenProperties] }
          : {}),
        ...(stage.combatActionRules.forbiddenResources
          ? { forbiddenResources: [...stage.combatActionRules.forbiddenResources] }
          : {}),
        ...(stage.combatActionRules.exemptProperties
          ? { exemptProperties: [...stage.combatActionRules.exemptProperties] }
          : {}),
      }
    : undefined;
  return {
    damageReduction: finiteNumber(stage, 'damageReduction', 0),
    physicalAttributeBonus: finiteNumber(stage, 'physicalAttributeBonus', 0),
    trainingGainMultiplier: finiteNumber(stage, 'trainingGainMultiplier', 1),
    requirementMultiplier: finiteNumber(stage, 'requirementMultiplier', 1),
    directEnergyEffectMultiplier: finiteNumber(stage, 'directEnergyEffectMultiplier', 1),
    forbiddenAttributes,
    statusImmunities,
    combatTags,
    energyActionRestrictions,
    traversalCapabilities,
    regionAccessBypassTags,
    canAbsorbVitality: stage.vitalityDrain === true,
    canSenseEnergy: energySense.detectsEnergyUsers === true,
    canSenseSupernatural: energySense.perceivesEthereal === true,
    canSeeEnergy: energySense.visuallyReveals === true,
  };
}
