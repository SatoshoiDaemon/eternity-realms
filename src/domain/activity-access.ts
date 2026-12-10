import type { ContentCatalog } from '../content/registry';
import type { ActivityDefinition, EnergyDefinition, RegionDefinition } from '../content/schema';
import type { Character } from './types';
import { getEnergyAttributeAccessError } from './energy-rules';
import { getUnaffiliatedEffects } from './unaffiliated';
import { getSkillAndTechniqueRequirementMultiplier } from './character-requirements';
import { getProdigyBenefits } from './prodigies';
import { isCharacterDead } from './sacrificial-wishes';
import { getRacialNeedPenalties } from './racial-needs';
import { getActiveRacialTeleportMasks } from './racial-teleport-masks';
import { getActiveRacialCombatShutdown } from './racial-combat-shutdown';
import { getRacialConsciousnessShutdown } from './racial-consciousness';
import { canSpeakRacialLanguage, canUnderstandRacialLanguage } from './racial-languages';
import { getEffectiveRacialMechanics } from './racial-progression';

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

export function getCharacterTraversalCapabilities(
  character: Character,
  content: Pick<ContentCatalog, 'races' | 'energies'>,
): string[] {
  const race = content.races.get(character.raceId);
  const capabilities = new Set(race?.traversalCapabilities ?? []);
  const selectedForm = race?.racialMechanics?.forms.find(
    (form) =>
      form.id === character.racialForm &&
      character.level >= form.requiredLevel &&
      !getRacialNeedPenalties(character, race).suppressedPowerIds.includes(
        `racial-form:${form.id}`,
      ),
  );
  for (const capability of selectedForm?.traversalCapabilities ?? []) {
    capabilities.add(capability);
  }
  const energy = content.energies.get(`energy:${character.energy.affinity}`);
  if (energy?.id === 'energy:unaffiliated') {
    const stageId = character.energy.unaffiliatedStage ?? 'incomplete';
    const stage = energy.progression.find((entry) => entry.stage === stageId);
    for (const capability of stage?.traversalCapabilities ?? []) capabilities.add(capability);
  }
  return [...capabilities];
}

export function getTraversalCapabilityLabel(capability: string): string {
  const labels: Record<string, string> = {
    flight: 'Voo',
    'air-jump': 'Salto aéreo',
    'wall-walking': 'Caminhada em paredes',
    'solid-traversal': 'Passagem por sólidos',
    'bandobosque-portal': 'Portal para Bandobosque',
    'underwater-breathing': 'Respiração subaquática',
  };
  return labels[capability] ?? capability;
}

export function getActivityAccessError(
  character: Character,
  activity: ActivityDefinition,
  content: Pick<
    ContentCatalog,
    'regions' | 'systems' | 'energies' | 'races' | 'expeditions' | 'languages' | 'activities'
  >,
  now = 0,
): string | undefined {
  if (isCharacterDead(character)) {
    return 'A dead character cannot start or continue activities.';
  }
  if (activity.requiredRaceId && character.raceId !== activity.requiredRaceId) {
    const raceName = content.races.get(activity.requiredRaceId)?.name ?? activity.requiredRaceId;
    return `Activity requires race ${raceName}.`;
  }
  const race = content.races.get(character.raceId);
  const consciousnessShutdown = race ? getRacialConsciousnessShutdown(character, race) : undefined;
  if (consciousnessShutdown && activity.id !== consciousnessShutdown.recoveryActivityId) {
    const recoveryActivity = content.activities.get(consciousnessShutdown.recoveryActivityId);
    return `A consciência está desligada; somente ${recoveryActivity?.name ?? consciousnessShutdown.recoveryActivityId} pode restaurar o Boneco.`;
  }
  const forbiddenTraining = race
    ? getEffectiveRacialMechanics(character, race)?.forbiddenTrainingAttributes
    : undefined;
  if (activity.trainingEffect && forbiddenTraining?.includes(activity.trainingEffect.attributeId)) {
    return `Race ${race!.name} cannot train ${activity.trainingEffect.attributeId}.`;
  }
  const racialShutdown = race ? getActiveRacialCombatShutdown(character, race, now) : undefined;
  if (racialShutdown) {
    return `${racialShutdown.label}: personagem inativo até ${new Date(racialShutdown.untilMs).toISOString()}.`;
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
    const hasTeleportMask = race
      ? getActiveRacialTeleportMasks(character, race, now).includes(region.id)
      : false;
    if (
      !getUnlockedRegionIds(character, content.regions, unaffiliatedDefinition).includes(
        region.id,
      ) &&
      !hasTeleportMask
    ) {
      return `Region ${region.name} is locked.`;
    }
  }
  const raceLanguageDefinition = content.races.get(character.raceId);
  for (const languageId of activity.languageRequirements?.understands ?? []) {
    if (canUnderstandRacialLanguage(character, raceLanguageDefinition, languageId)) {
      continue;
    }
    const languageName = content.languages.get(languageId)?.name ?? languageId;
    return `Activity requires understanding ${languageName}.`;
  }
  for (const languageId of activity.languageRequirements?.speaks ?? []) {
    if (canSpeakRacialLanguage(character, raceLanguageDefinition, languageId)) continue;
    const languageName = content.languages.get(languageId)?.name ?? languageId;
    return `Activity requires speaking ${languageName}.`;
  }
  const residentialAccess = activity.expeditionId
    ? content.expeditions.get(activity.expeditionId)?.residentialAccess
    : undefined;
  if (residentialAccess) {
    const raceTags = content.races.get(character.raceId)?.combatTags ?? [];
    const requiresInvitation = residentialAccess.restrictedRaceTags.some((tag) =>
      raceTags.includes(tag),
    );
    if (requiresInvitation && (character.inventory[residentialAccess.invitationItemId] ?? 0) <= 0) {
      return `Residence ${residentialAccess.residenceId} requires invitation item ${residentialAccess.invitationItemId}.`;
    }
  }
  const traversalRequirements = activity.traversalRequirements;
  if (traversalRequirements) {
    const capabilities = new Set(getCharacterTraversalCapabilities(character, content));
    const missingAll = (traversalRequirements.allOf ?? []).filter(
      (capability) => !capabilities.has(capability),
    );
    if (missingAll.length > 0) {
      return `Activity requires traversal capabilities: ${missingAll.map(getTraversalCapabilityLabel).join(', ')}.`;
    }
    const anyOf = traversalRequirements.anyOf ?? [];
    if (anyOf.length > 0 && !anyOf.some((capability) => capabilities.has(capability))) {
      return `Activity requires one traversal capability: ${anyOf.map(getTraversalCapabilityLabel).join(' or ')}.`;
    }
  }
  return undefined;
}
