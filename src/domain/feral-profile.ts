import type { RaceDefinition } from '../content/schema';
import type { Character, FeralProfile, PhysicalAttributeId } from './types';

export type FeralProfileInput = FeralProfile;

const PHYSICAL_ATTRIBUTES = new Set<PhysicalAttributeId>([
  'vigor',
  'resistance',
  'speed',
  'dexterity',
  'precision',
  'strength',
]);
const ATTACK_ATTRIBUTES = new Set<FeralProfile['attackAttribute']>([
  'strength',
  'dexterity',
  'precision',
]);

export function getFeralProfile(value: unknown): FeralProfile | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const profile = value as Partial<FeralProfile>;
  if (
    typeof profile.animal !== 'string' ||
    typeof profile.bodyDescription !== 'string' ||
    typeof profile.abilityName !== 'string' ||
    typeof profile.abilityDescription !== 'string' ||
    !PHYSICAL_ATTRIBUTES.has(profile.bodyAttribute as PhysicalAttributeId) ||
    !Number.isSafeInteger(profile.bodyBonus) ||
    !ATTACK_ATTRIBUTES.has(profile.attackAttribute as FeralProfile['attackAttribute']) ||
    (profile.socialMode !== 'pack_need' && profile.socialMode !== 'solitary_habit') ||
    !Array.isArray(profile.intimateCompanionIds) ||
    !profile.intimateCompanionIds.every((id) => typeof id === 'string')
  ) {
    return undefined;
  }
  return profile as FeralProfile;
}

export function normalizeFeralAnimalGroup(animal: string): string {
  return animal.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function createFeralProfile(
  character: Character,
  race: RaceDefinition,
  input: FeralProfileInput,
): Character {
  if (character.raceId !== 'feral' || race.id !== 'feral') {
    throw new Error('Animal Side configuration is available only to Feral characters.');
  }
  const normalized = {
    ...input,
    animal: input.animal.trim(),
    bodyDescription: input.bodyDescription.trim(),
    abilityName: input.abilityName.trim(),
    abilityDescription: input.abilityDescription.trim(),
    intimateCompanionIds: [...new Set(input.intimateCompanionIds.map((id) => id.trim()))].filter(
      Boolean,
    ),
  };
  if (
    !normalized.animal ||
    !normalized.bodyDescription ||
    !normalized.abilityName ||
    !normalized.abilityDescription
  ) {
    throw new Error('Feral animal traits and ability need a name and description.');
  }
  if (!PHYSICAL_ATTRIBUTES.has(normalized.bodyAttribute)) {
    throw new Error(`Unknown Feral body attribute: ${normalized.bodyAttribute}.`);
  }
  if (!Number.isSafeInteger(normalized.bodyBonus)) {
    throw new Error('Feral body attribute changes must be safe integers.');
  }
  if (!ATTACK_ATTRIBUTES.has(normalized.attackAttribute)) {
    throw new Error(`Unknown Feral attack attribute: ${normalized.attackAttribute}.`);
  }
  if (!['pack_need', 'solitary_habit'].includes(normalized.socialMode)) {
    throw new Error(`Unknown Feral social mode: ${normalized.socialMode}.`);
  }
  if (normalized.intimateCompanionIds.includes(character.id)) {
    throw new Error('A Feral character cannot list itself as an intimate companion.');
  }
  return { ...character, feralProfile: normalized };
}
