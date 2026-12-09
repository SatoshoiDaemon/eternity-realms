import type { SystemDefinition } from '../content/schema';
import type { Character } from './types';

export type ProdigyArchetype = NonNullable<Character['prodigy']>['archetype'];

export interface ProdigyBenefits {
  trainingSpeedMultiplier: number;
  trainingGainMultiplier: number;
  requirementMultiplier: number;
  perceptionSpeedMultiplier: number;
  skillExperienceMultiplier: number;
  energyCostMultiplier: number;
  physicalAttributeMultiplier: number;
}

const EMPTY_BENEFITS: ProdigyBenefits = {
  trainingSpeedMultiplier: 1,
  trainingGainMultiplier: 1,
  requirementMultiplier: 1,
  perceptionSpeedMultiplier: 1,
  skillExperienceMultiplier: 1,
  energyCostMultiplier: 1,
  physicalAttributeMultiplier: 1,
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function configuredNumber(source: Record<string, unknown>, key: string, fallback: number): number {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function configuredPositiveNumber(
  source: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function selectionEntry(
  systems: Map<string, SystemDefinition>,
): Record<string, unknown> | undefined {
  const system = systems.get('system:prodigies');
  return system?.entries.find((entry) => entry.id === 'archetypes');
}

function archetypeEntry(
  systems: Map<string, SystemDefinition>,
  archetype: ProdigyArchetype,
): Record<string, unknown> | undefined {
  const selection = selectionEntry(systems);
  const archetypes = selection?.archetypes;
  if (!Array.isArray(archetypes)) return undefined;
  return archetypes.find((entry) => record(entry).id === archetype) as
    Record<string, unknown> | undefined;
}

export function getProdigyBenefits(
  character: Character,
  systems: Map<string, SystemDefinition>,
): ProdigyBenefits {
  if (!character.prodigy) return { ...EMPTY_BENEFITS };
  const selection = selectionEntry(systems);
  const archetype = archetypeEntry(systems, character.prodigy.archetype);
  if (!selection || !archetype) return { ...EMPTY_BENEFITS };
  const common = record(selection.commonBenefits);
  const specialized = record(archetype.benefits);
  return {
    trainingSpeedMultiplier: configuredPositiveNumber(common, 'trainingSpeedMultiplier', 1),
    trainingGainMultiplier: configuredNumber(common, 'trainingGainMultiplier', 1),
    requirementMultiplier: configuredNumber(common, 'requirementMultiplier', 1),
    perceptionSpeedMultiplier: configuredNumber(common, 'perceptionSpeedMultiplier', 1),
    skillExperienceMultiplier: configuredNumber(specialized, 'skillExperienceMultiplier', 1),
    energyCostMultiplier: configuredNumber(specialized, 'energyCostMultiplier', 1),
    physicalAttributeMultiplier: configuredNumber(specialized, 'physicalAttributeMultiplier', 1),
  };
}

export function claimProdigy(
  character: Character,
  archetype: ProdigyArchetype,
  systems: Map<string, SystemDefinition>,
): Character {
  if (character.prodigy) throw new Error('A Prodigy archetype has already been chosen.');
  const selection = selectionEntry(systems);
  const definition = archetypeEntry(systems, archetype);
  if (!selection || !definition) throw new Error(`Unknown Prodigy archetype: ${archetype}.`);
  const requiredLevel = configuredNumber(selection, 'requiredLevel', 20);
  if (character.level < requiredLevel) {
    throw new Error(`Prodigy archetypes require character level ${requiredLevel}.`);
  }
  const bonus = configuredNumber(selection, 'attributePointsOnClaim', 100);
  const currentPointValue = character.extensions.attributePoints;
  const currentPoints = currentPointValue === undefined ? 0 : currentPointValue;
  if (
    typeof currentPoints !== 'number' ||
    !Number.isSafeInteger(currentPoints) ||
    currentPoints < 0
  ) {
    throw new Error('Unspent attribute points must be a non-negative safe integer.');
  }
  if (!Number.isSafeInteger(currentPoints + bonus)) {
    throw new Error('Prodigy attribute points exceed the safe integer range.');
  }
  return {
    ...character,
    prodigy: { archetype, unlockedAtLevel: character.level },
    extensions: { ...character.extensions, attributePoints: currentPoints + bonus },
  };
}
