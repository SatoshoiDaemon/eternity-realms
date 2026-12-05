import type { ContentCatalog } from '../content/registry';
import type { ActivityDefinition, EnergyDefinition, RegionDefinition } from '../content/schema';
import type { Character } from './types';
import { getEnergyAttributeAccessError } from './energy-rules';
import { getUnaffiliatedEffects } from './unaffiliated';
import { getSkillAndTechniqueRequirementMultiplier } from './character-requirements';
import { getProdigyBenefits } from './prodigies';
import { isCharacterDead } from './sacrificial-wishes';

export function getUnlockedRegionIds(
  character: Character,
  regions: Map<string, RegionDefinition>,
  unaffiliatedDefinition?: EnergyDefinition,
): string[] {
  const barrierAccessTags = new Set(
    getUnaffiliatedEffects(character, unaffiliatedDefinition).regionAccessBypassTags,
  );
  const unlocked = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, region] of regions) {
      if (unlocked.has(id)) continue;
      const requirements = region.unlockRequirements;
      if ((requirements?.level ?? 1) > character.level) continue;
      const bypassesRegionBarrier = [...(region.terrain ?? []), ...(region.climate ?? [])].some(
        (tag) => barrierAccessTags.has(tag),
      );
      if (
        !bypassesRegionBarrier &&
        (requirements?.regionIds ?? []).some((requiredId) => !unlocked.has(requiredId))
      ) {
        continue;
      }
      unlocked.add(id);
      changed = true;
    }
  }
  return [...unlocked];
}

export function getActivityAccessError(
  character: Character,
  activity: ActivityDefinition,
  content: Pick<ContentCatalog, 'regions' | 'systems' | 'energies'>,
): string | undefined {
  if (isCharacterDead(character)) {
    return 'A dead character cannot start or continue activities.';
  }
  const trainingAttributeError = activity.trainingEffect
    ? getEnergyAttributeAccessError(character, activity.trainingEffect.attributeId, 'train')
    : undefined;
  if (trainingAttributeError) return trainingAttributeError;
  const unaffiliatedDefinition = content.energies.get('energy:unaffiliated');
  const requirementMultiplier = getProdigyBenefits(
    character,
    content.systems,
  ).requirementMultiplier;
  const skillRequirementMultiplier = getSkillAndTechniqueRequirementMultiplier(
    character,
    content.systems,
    unaffiliatedDefinition,
  );
  const requiredLevel = activity.requiredLevel
    ? Math.max(1, Math.floor(activity.requiredLevel * requirementMultiplier))
    : undefined;
  if (requiredLevel && character.level < requiredLevel) {
    return `Activity requires character level ${requiredLevel}.`;
  }
  if (activity.requiredSkillLevel) {
    const skillId = activity.skillId;
    if (!skillId) return 'Activity has a skill requirement but no associated skill.';
    const level = character.skills[skillId]?.level ?? 1;
    const requiredSkillLevel = Math.floor(activity.requiredSkillLevel * skillRequirementMultiplier);
    if (level < requiredSkillLevel) {
      return `Activity requires ${skillId} level ${requiredSkillLevel}.`;
    }
  }
  if (activity.regionId) {
    const region = content.regions.get(activity.regionId);
    if (!region) return `Activity references unknown region ${activity.regionId}.`;
    if (
      !getUnlockedRegionIds(character, content.regions, unaffiliatedDefinition).includes(region.id)
    ) {
      return `Region ${region.name} is locked.`;
    }
  }
  return undefined;
}
