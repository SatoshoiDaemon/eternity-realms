import type { EnergyDefinition, SystemDefinition } from '../content/schema';
import type { Character } from './types';
import { getProdigyBenefits } from './prodigies';
import { getUnaffiliatedEffects } from './unaffiliated';

export function getSkillAndTechniqueRequirementMultiplier(
  character: Character,
  systems: Map<string, SystemDefinition>,
  unaffiliatedDefinition?: EnergyDefinition,
): number {
  return (
    getProdigyBenefits(character, systems).requirementMultiplier *
    getUnaffiliatedEffects(character, unaffiliatedDefinition).requirementMultiplier
  );
}
