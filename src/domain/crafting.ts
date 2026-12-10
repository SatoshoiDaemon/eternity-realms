import type { ContentCatalog } from '../content/registry';
import { forgeItem } from './forge';
import { awardSkillExperience } from './progression';
import { getProdigyBenefits } from './prodigies';
import { getRacialTalentBonuses } from './racial-talents';
import { getSkillAndTechniqueRequirementMultiplier } from './character-requirements';
import type { DomainEvent, GameState } from './types';

export function craftRecipe(
  state: GameState,
  content: ContentCatalog,
  recipeId: string,
  craftId: string,
  now: number,
): GameState {
  if (!craftId.trim()) throw new Error('Craft id cannot be empty.');
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    throw new Error('Craft time must be a valid non-negative epoch timestamp.');
  }
  const eventId = `${craftId}:item.crafted`;
  if (
    state.processedEventIds.includes(eventId) ||
    state.events.some((event) => event.id === eventId)
  ) {
    return state;
  }
  if (!state.character) throw new Error('A character is required to craft items.');
  const recipe = content.recipes.get(recipeId);
  if (!recipe) throw new Error(`Unknown forge recipe: ${recipeId}`);
  for (const [itemId, quantity] of Object.entries(recipe.inputs)) {
    if ((state.character.inventory[itemId] ?? 0) < quantity) {
      throw new Error(`Insufficient material: ${itemId}.`);
    }
  }
  if (recipe.requiredLevel && state.character.level < recipe.requiredLevel) {
    throw new Error(`Recipe requires character level ${recipe.requiredLevel}.`);
  }
  const skillId = recipe.skillId;
  const currentSkillLevel = skillId ? (state.character.skills[skillId]?.level ?? 1) : 1;
  const requiredSkillLevel = recipe.requiredSkillLevel
    ? Math.floor(
        recipe.requiredSkillLevel *
          getSkillAndTechniqueRequirementMultiplier(
            state.character,
            content.systems,
            content.energies.get('energy:unaffiliated'),
          ),
      )
    : undefined;
  if (skillId && requiredSkillLevel && currentSkillLevel < requiredSkillLevel) {
    throw new Error(`Recipe requires ${skillId} level ${requiredSkillLevel}.`);
  }

  const activityBonus = skillId
    ? content.races
        .get(state.character.raceId)
        ?.activityBonuses?.find((bonus) => bonus.skillId === skillId)
    : undefined;
  const resultQuantity = Math.floor(recipe.resultQuantity * (activityBonus?.yieldMultiplier ?? 1));
  if (!Number.isSafeInteger(resultQuantity) || resultQuantity <= 0) {
    throw new Error(`Craft output is invalid for ${recipe.resultItemId}.`);
  }
  let character = forgeItem(state.character, content, recipeId, resultQuantity);
  const events: DomainEvent[] = [
    {
      id: eventId,
      type: 'item.crafted',
      occurredAt: now,
      itemId: recipe.resultItemId,
      quantity: resultQuantity,
    },
    {
      id: `${craftId}:item.acquired:${recipe.resultItemId}`,
      type: 'item.acquired',
      occurredAt: now,
      itemId: recipe.resultItemId,
      quantity: resultQuantity,
    },
  ];
  if (skillId) {
    const skill = content.skills.get(skillId);
    const skillExperienceMultiplier =
      (activityBonus?.skillExperienceMultiplier ?? 1) *
      (getRacialTalentBonuses(character).skillExperienceMultipliers[skillId] ?? 1) *
      getProdigyBenefits(character, content.systems).skillExperienceMultiplier;
    const skillUpdate = awardSkillExperience(
      character,
      skillId,
      Math.floor((recipe.experience ?? 20) * skillExperienceMultiplier),
      skill?.experiencePerLevel ?? 100,
      craftId,
    );
    character = skillUpdate.character;
    events.push(...skillUpdate.events);
  }
  const processed = new Set(state.processedEventIds);
  const accepted = events.filter((event) => {
    if (processed.has(event.id)) return false;
    processed.add(event.id);
    return true;
  });
  return {
    ...state,
    character,
    events: [...state.events, ...accepted],
    processedEventIds: [...state.processedEventIds, ...accepted.map((event) => event.id)],
  };
}
