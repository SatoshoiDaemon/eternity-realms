import type { EffectDefinition, RaceDefinition } from '../content/schema';
import type { Character } from './types';
import { getRacialNeedPenalties } from './racial-needs';
import type { EnemyDefinition } from '../combat/expedition';
import type { CombatActor } from '../combat/types';

export type RacialForm = NonNullable<RaceDefinition['racialMechanics']>['forms'][number];
export type RacialCombatPreference = NonNullable<
  RaceDefinition['racialMechanics']
>['combatPreferences'][number];
export type RacialSummonSizeControl = NonNullable<
  RaceDefinition['racialMechanics']
>['summonSizeControls'][number];
export type RacialTransition = NonNullable<
  RaceDefinition['racialMechanics']
>['transitions'][number];

export interface RacialTransitionProgress {
  transitionId: string;
  name: string;
  description: string;
  requiredLevel: number;
  selected: boolean;
  unlocked: boolean;
  canApply: boolean;
  missingItems: Array<{ itemId: string; required: number; owned: number }>;
}

export interface RacialPreferenceOption {
  id: string;
  name: string;
}

export function getRacialPreferenceOptions(
  preference: RacialCombatPreference,
  effects: Iterable<EffectDefinition>,
  enemies: Iterable<EnemyDefinition> = [],
): RacialPreferenceOption[] {
  if (preference.options) return preference.options;
  if (preference.optionsSource === 'enemy-registry') {
    return [...enemies]
      .filter((enemy) => (preference.requiredTags ?? []).every((tag) => enemy.tags.includes(tag)))
      .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))
      .map(({ id, name }) => ({ id, name }));
  }
  return getRacialPreferenceStatusOptions(preference, effects);
}

export function getRacialPreferenceStatusOptions(
  preference: RacialCombatPreference,
  effects: Iterable<EffectDefinition>,
): RacialPreferenceOption[] {
  if (preference.options) return preference.options;
  return [...effects]
    .filter((effect) => {
      if (effect.payload.system !== 'status-effect') return false;
      if (preference.statusTag === undefined) return true;
      const mechanics = effect.payload.mechanics;
      return (
        typeof mechanics === 'object' &&
        mechanics !== null &&
        !Array.isArray(mechanics) &&
        'tags' in mechanics &&
        Array.isArray(mechanics.tags) &&
        mechanics.tags.includes(preference.statusTag)
      );
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))
    .map(({ id, name }) => ({ id, name }));
}
export type RacialAttributeMilestone = NonNullable<
  RaceDefinition['racialMechanics']
>['attributeMilestones'][number];
export type RacialPermanentEffectMilestone = NonNullable<
  RaceDefinition['racialMechanics']
>['permanentEffectMilestones'][number];

export interface RacialAttributeChoice {
  progressionId: string;
  index: number;
  requiredLevel: number;
  attributes: string[];
  multiplierPerChoice: number;
  selectedAttribute?: string;
  unlocked: boolean;
}

export interface RacialPermanentEffectChoice {
  progressionId: string;
  index: number;
  requiredLevel: number;
  effectId: string;
  potency: number;
  unlocked: boolean;
}

export function selectRacialPreference(
  character: Character,
  race: RaceDefinition,
  preferenceId: string,
  value: string | undefined,
  availableValues: readonly string[],
): Character {
  if (race.id !== character.raceId) {
    throw new Error('Racial preferences must belong to the character race.');
  }
  const preference = race.racialMechanics?.combatPreferences.find(({ id }) => id === preferenceId);
  if (!preference) throw new Error(`Unknown racial combat preference: ${preferenceId}.`);
  if (value !== undefined && !availableValues.includes(value)) {
    throw new Error(`Unavailable value for racial combat preference: ${value}.`);
  }
  const savedValue = character.racialPreferences?.[preference.id];
  if (preference.lockedAfterSet && savedValue !== undefined && value !== savedValue) {
    throw new Error(`Racial combat preference ${preference.id} is locked after selection.`);
  }
  const racialPreferences = { ...(character.racialPreferences ?? {}) };
  if (value === undefined) delete racialPreferences[preference.id];
  else racialPreferences[preference.id] = value;
  const updated = { ...character };
  if (Object.keys(racialPreferences).length) updated.racialPreferences = racialPreferences;
  else delete updated.racialPreferences;
  return updated;
}

export function selectRacialPreferenceFromRegistry(
  character: Character,
  race: RaceDefinition,
  preferenceId: string,
  value: string | undefined,
  enemies: Iterable<EnemyDefinition>,
): Character {
  const preference = race.racialMechanics?.combatPreferences.find(({ id }) => id === preferenceId);
  if (!preference) throw new Error(`Unknown racial combat preference: ${preferenceId}.`);
  if (preference.optionsSource !== 'enemy-registry') {
    throw new Error(`Racial preference ${preferenceId} does not use the enemy registry.`);
  }
  const enemyEntries = [...enemies];
  const values = getRacialPreferenceOptions(preference, [], enemyEntries).map(({ id }) => id);
  const selected = selectRacialPreference(character, race, preferenceId, value, values);
  const savedControlled = character.extensions.controlledEntities;
  const retained = (Array.isArray(savedControlled) ? savedControlled : []).filter((entry) => {
    if (typeof entry !== 'object' || entry === null || !('racialCarrierPreferenceId' in entry)) {
      return true;
    }
    return entry.racialCarrierPreferenceId !== preference.id;
  });
  if (value === undefined) {
    return {
      ...selected,
      extensions: { ...character.extensions, controlledEntities: retained },
    };
  }
  const definition = enemyEntries.find((enemy) => enemy.id === value)!;
  const carrier: CombatActor = {
    ...definition,
    tags: [...new Set([...definition.tags, ...(preference.actorTags ?? [])])],
    id: `racial-carrier:${character.id}:${preference.id}:${definition.id}`,
    speciesId: definition.id,
    side: 'party',
    state: 'ready',
    nextEventAt: 0,
    position: { x: 0, y: 0 },
    racialCarrierPreferenceId: preference.id,
  };
  return {
    ...selected,
    extensions: {
      ...character.extensions,
      controlledEntities: [...retained, carrier],
    },
  };
}

function savedRacialTransitionIds(character: Character, race: RaceDefinition): Set<string> {
  if (character.raceId !== race.id) return new Set();
  const saved = character.extensions.racialTransitions;
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return new Set();
  const raceTransitions = (saved as Record<string, unknown>)[race.id];
  if (!Array.isArray(raceTransitions)) return new Set();
  const configured = new Set((race.racialMechanics?.transitions ?? []).map(({ id }) => id));
  return new Set(
    raceTransitions.filter(
      (value): value is string => typeof value === 'string' && configured.has(value),
    ),
  );
}

function selectedRacialTransitions(character: Character, race: RaceDefinition): RacialTransition[] {
  const selected = savedRacialTransitionIds(character, race);
  return (race.racialMechanics?.transitions ?? []).filter(({ id }) => selected.has(id));
}

export function getRacialTransitionProgress(
  character: Character,
  race: RaceDefinition,
): RacialTransitionProgress[] {
  const ownsRace = character.raceId === race.id;
  const selected = savedRacialTransitionIds(character, race);
  return (race.racialMechanics?.transitions ?? []).map((transition) => {
    const missingItems = transition.requiredItems.flatMap(({ itemId, quantity }) => {
      const inventoryValue = character.inventory[itemId];
      const owned =
        typeof inventoryValue === 'number' && Number.isSafeInteger(inventoryValue)
          ? Math.max(0, inventoryValue)
          : 0;
      return owned >= quantity ? [] : [{ itemId, required: quantity, owned }];
    });
    const unlocked = ownsRace && character.level >= transition.requiredLevel;
    const isSelected = ownsRace && selected.has(transition.id);
    return {
      transitionId: transition.id,
      name: transition.name,
      description: transition.description,
      requiredLevel: transition.requiredLevel,
      selected: isSelected,
      unlocked,
      canApply: unlocked && !isSelected && missingItems.length === 0,
      missingItems,
    };
  });
}

export function applyRacialTransition(
  character: Character,
  race: RaceDefinition,
  transitionId: string,
): Character {
  if (character.raceId !== race.id) {
    throw new Error('A character can only apply transitions registered for their own race.');
  }
  const transition = race.racialMechanics?.transitions.find(({ id }) => id === transitionId);
  if (!transition) throw new Error(`Unknown racial transition: ${transitionId}.`);
  if (savedRacialTransitionIds(character, race).has(transition.id)) {
    throw new Error(`Racial transition ${transition.id} was already completed.`);
  }
  if (character.level < transition.requiredLevel) {
    throw new Error(
      `Racial transition ${transition.id} requires level ${transition.requiredLevel}.`,
    );
  }
  const missingItems = getRacialTransitionProgress(character, race).find(
    ({ transitionId: candidateId }) => candidateId === transition.id,
  )!.missingItems;
  if (missingItems.length > 0) {
    const { itemId, required, owned } = missingItems[0]!;
    throw new Error(
      `Racial transition ${transition.id} requires ${itemId} x ${required}; owned ${owned}.`,
    );
  }
  const inventory = { ...character.inventory };
  for (const { itemId, quantity } of transition.requiredItems) {
    const remaining = inventory[itemId]! - quantity;
    if (remaining === 0) delete inventory[itemId];
    else inventory[itemId] = remaining;
  }
  const saved = character.extensions.racialTransitions;
  const savedByRace =
    typeof saved === 'object' && saved !== null && !Array.isArray(saved)
      ? (saved as Record<string, unknown>)
      : {};
  const selected = savedRacialTransitionIds(character, race);
  selected.add(transition.id);
  return {
    ...character,
    inventory,
    extensions: {
      ...character.extensions,
      racialTransitions: { ...savedByRace, [race.id]: [...selected] },
    },
  };
}

export function getEffectiveRacialMechanics(
  character: Character,
  race: RaceDefinition,
): RaceDefinition['racialMechanics'] {
  const mechanics = race.racialMechanics;
  if (!mechanics || character.raceId !== race.id) return mechanics;
  return selectedRacialTransitions(character, race).reduce(
    (effective, transition) => ({ ...effective, ...transition.mechanicOverrides }),
    mechanics,
  );
}

export function getDisabledRacialInteractions(
  character: Character,
  race: RaceDefinition,
): string[] {
  return [
    ...new Set(
      selectedRacialTransitions(character, race).flatMap(
        ({ disabledInteractionIds }) => disabledInteractionIds,
      ),
    ),
  ];
}

export function getDeactivatedRacialFeatureIds(
  character: Character,
  race: RaceDefinition,
): string[] {
  return [
    ...new Set(
      selectedRacialTransitions(character, race).flatMap(
        ({ deactivatedFeatureIds }) => deactivatedFeatureIds,
      ),
    ),
  ];
}

export function getRacialFeatureDeactivation(
  character: Character,
  race: RaceDefinition,
  featureId: string,
): RacialTransition | undefined {
  return selectedRacialTransitions(character, race).find(({ deactivatedFeatureIds }) =>
    deactivatedFeatureIds.includes(featureId),
  );
}

function savedRacialSummonSizes(character: Character): Record<string, unknown> {
  const saved = character.extensions.racialSummonSizes;
  return typeof saved === 'object' && saved !== null && !Array.isArray(saved)
    ? (saved as Record<string, unknown>)
    : {};
}

export function getRacialSummonSize(
  character: Character,
  race: RaceDefinition,
  controlId: string,
): number {
  const control = race.racialMechanics?.summonSizeControls.find(({ id }) => id === controlId);
  if (!control) throw new Error(`Unknown racial summon size control: ${controlId}.`);
  if (race.id !== character.raceId) return control.defaultHeightMeters;
  const saved = savedRacialSummonSizes(character)[control.id];
  return typeof saved === 'number' && Number.isFinite(saved) && saved > 0
    ? saved
    : control.defaultHeightMeters;
}

export function setRacialSummonSize(
  character: Character,
  race: RaceDefinition,
  controlId: string,
  heightMeters: number,
): Character {
  if (race.id !== character.raceId) {
    throw new Error('A character can only resize summons declared by their own race.');
  }
  const control = race.racialMechanics?.summonSizeControls.find(({ id }) => id === controlId);
  if (!control) throw new Error(`Unknown racial summon size control: ${controlId}.`);
  const action = race.combatActions?.find(({ id }) => id === control.actionId);
  if (action?.kind !== 'summon' || !action.summon) {
    throw new Error(`Racial summon size control ${controlId} requires a summon action.`);
  }
  if (!Number.isFinite(heightMeters) || heightMeters <= 0) {
    throw new Error('Racial summon height must be a finite positive number.');
  }
  return {
    ...character,
    extensions: {
      ...character.extensions,
      racialSummonSizes: {
        ...savedRacialSummonSizes(character),
        [control.id]: heightMeters,
      },
    },
  };
}

export function getRacialPermanentEffectMilestones(
  character: Character,
  race: RaceDefinition,
): RacialPermanentEffectChoice[] {
  return (race.racialMechanics?.permanentEffectMilestones ?? []).flatMap((milestone) => {
    const maxCount = Math.floor((milestone.maxLevel ?? character.level) / milestone.everyLevels);
    return Array.from({ length: maxCount }, (_, index) => {
      const requiredLevel = (index + 1) * milestone.everyLevels;
      return {
        progressionId: milestone.id,
        index,
        requiredLevel,
        effectId: milestone.effect.id,
        potency: milestone.effect.potency ?? 1,
        unlocked: character.level >= requiredLevel,
      };
    });
  });
}

export function getRacialPermanentEffects(character: Character, race: RaceDefinition) {
  const effects = new Map<string, RacialPermanentEffectMilestone['effect']>();
  for (const milestone of race.racialMechanics?.permanentEffectMilestones ?? []) {
    const count = Math.floor(
      Math.min(character.level, milestone.maxLevel ?? character.level) / milestone.everyLevels,
    );
    if (count <= 0) continue;
    const previous = effects.get(milestone.effect.id);
    effects.set(milestone.effect.id, {
      ...(previous ?? milestone.effect),
      potency: (previous?.potency ?? 0) + (milestone.effect.potency ?? 1) * count,
      counter: 0,
      persistent: true,
    });
  }
  return [...effects.values()];
}

export function getRacialAttributeChoices(
  character: Character,
  race: RaceDefinition,
): RacialAttributeChoice[] {
  return (race.racialMechanics?.attributeMilestones ?? []).flatMap((milestone) => {
    const count = milestone.maxLevel
      ? Math.floor(milestone.maxLevel / milestone.everyLevels)
      : Math.floor(character.level / milestone.everyLevels);
    return Array.from({ length: count }, (_, index) => {
      const requiredLevel = (index + 1) * milestone.everyLevels;
      return {
        progressionId: milestone.id,
        index,
        requiredLevel,
        attributes: [...milestone.attributes],
        multiplierPerChoice: milestone.multiplierPerChoice,
        selectedAttribute: character.racialAttributeChoices?.[milestone.id]?.[index],
        unlocked: character.level >= requiredLevel,
      };
    });
  });
}

export function selectRacialAttribute(
  character: Character,
  race: RaceDefinition,
  progressionId: string,
  milestoneIndex: number,
  attributeId: string,
): Character {
  if (race.id !== character.raceId) {
    throw new Error('A character can only select attribute milestones for their own race.');
  }
  const progression = race.racialMechanics?.attributeMilestones.find(
    (candidate) => candidate.id === progressionId,
  );
  if (!progression) throw new Error(`Unknown racial attribute progression: ${progressionId}.`);
  if (!Number.isSafeInteger(milestoneIndex) || milestoneIndex < 0) {
    throw new Error('Racial attribute milestone index must be a nonnegative safe integer.');
  }
  const requiredLevel = (milestoneIndex + 1) * progression.everyLevels;
  if (
    character.level < requiredLevel ||
    (progression.maxLevel !== undefined && requiredLevel > progression.maxLevel)
  ) {
    throw new Error(`Racial attribute milestone requires level ${requiredLevel}.`);
  }
  if (!progression.attributes.includes(attributeId)) {
    throw new Error(`Unknown racial attribute choice: ${attributeId}.`);
  }
  const choices = [...(character.racialAttributeChoices?.[progressionId] ?? [])];
  choices[milestoneIndex] = attributeId;
  return {
    ...character,
    racialAttributeChoices: {
      ...(character.racialAttributeChoices ?? {}),
      [progressionId]: choices,
    },
  };
}

export function getRacialAttributeMultipliers(
  character: Character,
  race: RaceDefinition,
): Record<string, number> {
  const bonuses: Record<string, number> = {};
  for (const choice of getRacialAttributeChoices(character, race)) {
    if (!choice.unlocked || !choice.selectedAttribute) continue;
    bonuses[choice.selectedAttribute] =
      (bonuses[choice.selectedAttribute] ?? 1) + choice.multiplierPerChoice;
  }
  return bonuses;
}

export function getAvailableRacialForms(character: Character, race: RaceDefinition): RacialForm[] {
  return (race.racialMechanics?.forms ?? []).filter(
    (form) => character.level >= form.requiredLevel,
  );
}

export function selectRacialForm(
  character: Character,
  race: RaceDefinition,
  formId: string | undefined,
): Character {
  if (race.id !== character.raceId) {
    throw new Error('A character can only use forms registered for their own race.');
  }
  if (formId === undefined) {
    const updated = { ...character };
    delete updated.racialForm;
    return updated;
  }
  const form = race.racialMechanics?.forms.find((candidate) => candidate.id === formId);
  if (!form) throw new Error(`Unknown racial form: ${formId}.`);
  if (character.level < form.requiredLevel) {
    throw new Error(`Racial form ${form.name} requires level ${form.requiredLevel}.`);
  }
  if (
    getRacialNeedPenalties(character, race).suppressedPowerIds.includes(`racial-form:${form.id}`)
  ) {
    throw new Error(`Racial form ${form.name} is suppressed by an unmet racial need.`);
  }
  return { ...character, racialForm: formId };
}

export function selectRacialElement(
  character: Character,
  race: RaceDefinition,
  elementId: string | undefined,
  effectiveRequiredLevel = race.racialMechanics?.elementChoiceRequiredLevel,
): Character {
  if (race.id !== character.raceId) {
    throw new Error('A character can only select elements registered for their own race.');
  }
  if (
    elementId !== undefined &&
    effectiveRequiredLevel !== undefined &&
    character.level < effectiveRequiredLevel
  ) {
    throw new Error(`Racial element choice requires level ${effectiveRequiredLevel}.`);
  }
  const requiredEnergyPath = race.racialMechanics?.elementChoiceRequiresEnergyPath;
  const selectingRequiredEnergyPath =
    requiredEnergyPath !== undefined && character.energy.affinity === requiredEnergyPath;
  const locksAfterSet = race.racialMechanics?.elementChoiceLocksAfterSet === true;
  if (elementId === undefined) {
    if (locksAfterSet && !selectingRequiredEnergyPath && character.racialElement !== undefined) {
      throw new Error('The initial element for this energy path cannot be changed.');
    }
    const updated = { ...character };
    delete updated.racialElement;
    return updated;
  }
  const choice = race.racialMechanics?.elementChoices.find(
    (candidate) => candidate.id === elementId,
  );
  if (!choice) throw new Error(`Unknown racial element: ${elementId}.`);
  if (selectingRequiredEnergyPath && !character.energy.affinities?.includes(elementId)) {
    throw new Error('A character can only use an affinity selected for their current energy path.');
  }
  if (
    locksAfterSet &&
    !selectingRequiredEnergyPath &&
    character.racialElement !== undefined &&
    character.racialElement !== elementId
  ) {
    throw new Error('The initial element for this energy path cannot be changed.');
  }
  return { ...character, racialElement: elementId };
}

export function selectRacialAnchorRegion(
  character: Character,
  regionId: string | undefined,
  availableRegionIds: ReadonlySet<string>,
): Character {
  if (regionId === undefined) {
    const updated = { ...character };
    delete updated.racialAnchorRegionId;
    return updated;
  }
  if (!availableRegionIds.has(regionId)) {
    throw new Error(`Unknown racial anchor region: ${regionId}.`);
  }
  return { ...character, racialAnchorRegionId: regionId };
}
