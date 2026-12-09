import type {
  EnergyDefinition,
  ItemDefinition,
  RaceDefinition,
  SkillDefinition,
  SystemDefinition,
} from '../content/schema';
import type { Character } from '../domain/types';
import { getFeralProfile, normalizeFeralAnimalGroup } from '../domain/feral-profile';
import { isEquipmentCompatibleWithRace } from '../content/equipment';
import { getInstalledImplantStatModifiers } from '../domain/implants';
import { getHeightScaledEffects, getRacialHeight } from '../domain/racial-height';
import { selectedCombatAffinities } from '../domain/mana-affinities';
import { getManaSpiritDamageBonus } from '../domain/mana-progression';
import { getCombatSkillAction } from '../domain/combat-skill-effects';
import { isEnergyResourceAvailable } from '../domain/energy-rules';
import { getUnaffiliatedEffects } from '../domain/unaffiliated';
import { getSkillAndTechniqueRequirementMultiplier } from '../domain/character-requirements';
import { getAuraBenefits, getAvailableEnergyTechniques } from '../domain/energy-progression';
import { getProdigyBenefits } from '../domain/prodigies';
import { getRacialNeedPenalties, getRacialNeedStatusEffects } from '../domain/racial-needs';
import { getRacialRestStatusEffects } from '../domain/racial-rest';
import { getRacialTalentBonuses, getRacialTalentCombatActions } from '../domain/racial-talents';
import { getRacialCombatActionPriority } from '../domain/racial-action-priority';
import { resolveAuthoredCombatAction } from '../domain/combat-action-authoring';
import { getPersistentCombatEffects } from '../domain/persistent-combat-effects';
import {
  getCharacterTrueName,
  getKnownTrueNames,
  normalizeTrueName,
} from '../domain/racial-true-names';
import { getPendingCombatStartEffects } from '../domain/racial-moral-consequences';
import { isCharacterDead } from '../domain/sacrificial-wishes';
import {
  getRacialSummonSize,
  getRacialAttributeMultipliers,
  getRacialPermanentEffects,
  getDisabledRacialInteractions,
  getEffectiveRacialMechanics,
} from '../domain/racial-progression';
import type { CombatAction, CombatActor, CombatDamage } from './types';

export interface PlayerCombatDefaults {
  accuracy: number;
  intervalMs: number;
}

function equippedItems(
  character: Character,
  items: Map<string, ItemDefinition>,
): Array<{ id: string; definition: ItemDefinition }> {
  const ids = Object.values(character.equipment).flatMap((value) =>
    Array.isArray(value) ? value : typeof value === 'string' ? [value] : [],
  );
  return [...new Set(ids)].map((id) => {
    const definition = items.get(id);
    if (!definition) {
      throw new Error(`Unknown equipped item: ${id}.`);
    }
    return { id, definition };
  });
}

function statDamageBonus(character: Character, damage: CombatDamage): number {
  if (damage.channel !== 'physical') {
    return 0;
  }
  const stat =
    damage.subtype === 'crushing'
      ? character.attributes.physical.strength
      : damage.properties.includes('ranged')
        ? character.attributes.physical.precision
        : character.attributes.physical.dexterity;
  return Math.floor((stat * 7) / 2);
}

function statDamageAttribute(damage: CombatDamage): string | undefined {
  if (damage.channel !== 'physical') return undefined;
  return damage.subtype === 'crushing'
    ? 'strength'
    : damage.properties.includes('ranged')
      ? 'precision'
      : 'dexterity';
}

function weaponAction(
  weapon: { id: string; definition: ItemDefinition } | undefined,
  character: Character,
  defaults: PlayerCombatDefaults,
  grantedProperties: string[] = [],
  basicAttackProperties: string[] = [],
): CombatAction {
  if (!weapon?.definition.combat?.damage) {
    const amount = Math.floor((character.attributes.physical.strength * 7) / 2);
    const properties = [...new Set(['unarmed', ...basicAttackProperties])];
    return {
      id: 'base:unarmed-strike',
      name: 'Ataque desarmado',
      kind: 'attack',
      target: 'enemy',
      properties,
      intervalMs: defaults.intervalMs,
      accuracy: defaults.accuracy,
      damage: {
        amount,
        channel: 'physical',
        subtype: 'crushing',
        properties,
        origin: { kind: 'ability', id: 'base:unarmed-strike' },
        attributeScaling: {
          attribute: 'strength',
          perPoint: 3.5,
          baseValue: character.attributes.physical.strength,
        },
      },
    };
  }
  const configuredDamage = weapon.definition.combat.damage;
  const properties = [
    ...new Set([
      ...(configuredDamage.properties ?? []),
      ...(weapon.definition.properties ?? []),
      ...(weapon.definition.materialProfile?.weaponProperties ?? []),
      ...grantedProperties,
      ...basicAttackProperties,
    ]),
  ];
  return {
    id: weapon.id,
    name: weapon.definition.name,
    kind:
      configuredDamage.channel === 'magical'
        ? 'magic'
        : properties.includes('ranged')
          ? 'ranged'
          : 'attack',
    target: 'enemy',
    intervalMs: defaults.intervalMs,
    accuracy: defaults.accuracy,
    cost: weapon.definition.combat.cost && { ...weapon.definition.combat.cost },
    properties,
    damage: {
      ...configuredDamage,
      amount:
        configuredDamage.amount + statDamageBonus(character, { ...configuredDamage, properties }),
      properties,
      origin: { ...configuredDamage.origin },
      ...(statDamageAttribute({ ...configuredDamage, properties })
        ? {
            attributeScaling: {
              attribute: statDamageAttribute({ ...configuredDamage, properties })!,
              perPoint: 3.5,
              baseValue:
                character.attributes.physical[
                  statDamageAttribute({
                    ...configuredDamage,
                    properties,
                  })! as keyof typeof character.attributes.physical
                ]!,
            },
          }
        : {}),
      modifiers: configuredDamage.modifiers?.map((modifier) => ({
        ...modifier,
        origin: { ...modifier.origin },
      })),
    },
  };
}

function readEvasion(character: Character): CombatActor['evasion'] {
  const value = character.extensions.combatEvasion;
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const evasion = value as { chance?: unknown; guaranteed?: unknown };
  if (typeof evasion.chance !== 'number' || typeof evasion.guaranteed !== 'number') {
    return undefined;
  }
  return { chance: evasion.chance, guaranteed: evasion.guaranteed };
}

export function createCharacterCombatActor(
  character: Character,
  items: Map<string, ItemDefinition>,
  defaults: PlayerCombatDefaults,
  additionalActions: CombatAction[] = [],
  race?: RaceDefinition,
  systems?: Map<string, SystemDefinition>,
  energyDefinitions: EnergyDefinition[] = [],
  skillDefinitions: SkillDefinition[] = [],
): CombatActor {
  if (isCharacterDead(character)) {
    throw new Error('A dead character cannot enter combat.');
  }
  if (
    !Number.isFinite(defaults.accuracy) ||
    defaults.accuracy < 0 ||
    defaults.accuracy > 1 ||
    !Number.isSafeInteger(defaults.intervalMs) ||
    defaults.intervalMs <= 0
  ) {
    throw new Error('Combat defaults have invalid accuracy or interval.');
  }
  const basePhysical = character.attributes.physical;
  const auraDefinition = energyDefinitions.find((definition) => definition.id === 'energy:aura');
  const auraBenefits = getAuraBenefits(character, auraDefinition);
  const prodigyBenefits = getProdigyBenefits(character, systems ?? new Map());
  const racialTalentBonuses = getRacialTalentBonuses(character);
  const racialTalentActions = getRacialTalentCombatActions(character, defaults);
  const racialMechanics = race ? getEffectiveRacialMechanics(character, race) : undefined;
  const racialHeight = race ? getRacialHeight(character, race) : undefined;
  const racialPreferences = Object.fromEntries(
    (racialMechanics?.combatPreferences ?? []).flatMap(({ id, defaultValue }) =>
      defaultValue === undefined ? [] : [[id, defaultValue]],
    ),
  );
  Object.assign(racialPreferences, character.racialPreferences ?? {});
  const feralProfile = race?.id === 'feral' ? getFeralProfile(character.feralProfile) : undefined;
  const racialNeedPenalties = race
    ? getRacialNeedPenalties(character, race)
    : { suppressedPowerIds: [], attributeMultiplier: 1 };
  const suppressedRacialPowers = new Set(racialNeedPenalties.suppressedPowerIds);
  const statusPotencyCaps: Record<string, number> = {};
  const statusDurationCaps: Record<string, number> = {};
  const milestoneCombatTags = (racialMechanics?.combatTagMilestones ?? [])
    .filter(({ requiredLevel }) => character.level >= requiredLevel)
    .flatMap(({ tags }) => tags);
  for (const milestone of racialMechanics?.statusCapMilestones ?? []) {
    if (character.level < milestone.requiredLevel) continue;
    if (milestone.maxPotency !== undefined) {
      statusPotencyCaps[milestone.statusId] = milestone.maxPotency;
    }
    if (milestone.maxDuration !== undefined) {
      statusDurationCaps[milestone.statusId] = milestone.maxDuration;
    }
  }
  const racialAttributeMultipliers = race ? getRacialAttributeMultipliers(character, race) : {};
  const selectedRacialFormId = character.racialForm ?? racialMechanics?.defaultFormId;
  const racialForm = racialMechanics?.forms.find(
    (form) =>
      form.id === selectedRacialFormId &&
      character.level >= form.requiredLevel &&
      !suppressedRacialPowers.has(`racial-form:${form.id}`),
  );
  const unaffiliated = getUnaffiliatedEffects(
    character,
    energyDefinitions.find((definition) => definition.id === 'energy:unaffiliated'),
  );
  const implantModifiers = systems
    ? getInstalledImplantStatModifiers(character, systems)
    : {
        flat: {},
        multipliers: {},
        consumableMultiplier: 1,
        regenerationPercentPerTurn: 0,
        soulAnchorAvailable: false,
      };
  const physical = { ...basePhysical };
  const racialFormBasePhysical = { ...basePhysical };
  for (const key of Object.keys(physical)) {
    const baseValue = physical[key] ?? 0;
    const untransformedValue =
      baseValue +
      unaffiliated.physicalAttributeBonus +
      (racialTalentBonuses.attributeBonuses[`physical:${key}`] ?? 0) +
      (implantModifiers.flat[key] ?? 0) +
      (racialMechanics?.attributeBonuses[key] ?? 0) +
      (feralProfile?.bodyAttribute === key ? feralProfile.bodyBonus : 0);
    const untransformedMultiplier =
      (implantModifiers.multipliers[key] ?? 1) *
      (['strength', 'resistance', 'speed'].includes(key) ? auraBenefits.physicalMultiplier : 1) *
      prodigyBenefits.physicalAttributeMultiplier *
      (racialMechanics?.attributeMultipliers[key] ?? 1) *
      (racialAttributeMultipliers[key] ?? 1) *
      racialNeedPenalties.attributeMultiplier;
    racialFormBasePhysical[key] = Math.floor(untransformedValue * untransformedMultiplier);
    physical[key] = Math.floor(
      (untransformedValue + (racialForm?.attributeBonuses[key] ?? 0)) *
        untransformedMultiplier *
        (racialForm?.attributeMultipliers[key] ?? 1),
    );
  }
  if (
    ![
      physical.vigor,
      physical.resistance,
      physical.speed,
      physical.dexterity,
      physical.precision,
      physical.strength,
    ].every(Number.isFinite)
  ) {
    throw new Error('Character has invalid physical attributes.');
  }
  if (physical.speed <= 0) {
    throw new Error('Character needs positive Speed for combat.');
  }
  const equipped = equippedItems(character, items).filter(({ definition }) => {
    return isEquipmentCompatibleWithRace(definition, race);
  });
  const primary =
    equipped.find(({ id }) => character.equipment.primary === id) ??
    equipped.find(({ id }) => character.equipment.secondary === id);
  const manaDefinition = energyDefinitions.find((definition) => definition.id === 'energy:mana');
  const manaAffinityElements = selectedCombatAffinities(
    character,
    energyDefinitions.flatMap((definition) => definition.affinities ?? []),
  );
  const innateCombatAffinities = racialMechanics?.innateCombatAffinities ?? [];
  const primaryAffinityElement =
    manaAffinityElements[0] ?? character.racialElement ?? innateCombatAffinities[0];
  const affinityElements = [
    ...(character.racialElement ? [character.racialElement] : []),
    ...innateCombatAffinities,
    ...manaAffinityElements,
  ].filter((element, index, elements) => elements.indexOf(element) === index);
  const energyActions = energyDefinitions.flatMap((definition) =>
    getAvailableEnergyTechniques(
      character,
      definition,
      systems ?? new Map(),
      energyDefinitions.find((entry) => entry.id === 'energy:unaffiliated'),
    ).map((technique) => technique.action),
  );
  const universalCombatActions = [...(systems?.values() ?? [])]
    .flatMap((system) => system.combatActions ?? [])
    .map((action) => resolveAuthoredCombatAction(character, action));
  const feralAnimalAction: CombatAction[] = feralProfile
    ? [
        {
          id: `race:feral-animal-side:${character.id}`,
          name: feralProfile.abilityName,
          kind: 'attack',
          target: 'enemy',
          intervalMs: defaults.intervalMs,
          accuracy: defaults.accuracy,
          properties: ['racial', 'animal-side', 'natural-weapon'],
          damage: {
            amount: Math.floor(physical[feralProfile.attackAttribute] * 3.5),
            channel: 'physical',
            subtype: feralProfile.attackAttribute === 'strength' ? 'crushing' : 'cutting',
            properties: ['racial', 'animal-side', 'natural-weapon'],
            origin: { kind: 'race', id: 'feral-animal-side' },
            attributeScaling: {
              attribute: feralProfile.attackAttribute,
              perPoint: 3.5,
              baseValue: physical[feralProfile.attackAttribute],
            },
          },
        },
      ]
    : [];
  const basicAttack = weaponAction(
    primary,
    { ...character, attributes: { ...character.attributes, physical } },
    defaults,
    racialMechanics?.weaponProperties ?? [],
    racialMechanics?.basicAttackProperties ?? [],
  );
  const racialActionEntries = (race?.combatActions ?? []).map((template) => {
    const authoredAction = resolveAuthoredCombatAction(character, template);
    const racialAction = {
      ...authoredAction,
      properties: [...new Set([...(authoredAction.properties ?? []), 'racial'])],
    };
    return {
      template,
      action: racialAction.origin
        ? racialAction
        : { ...racialAction, origin: { kind: 'race' as const, id: race!.id } },
    };
  });
  const availableRacialActionEntries = racialActionEntries.filter(
    ({ template }) =>
      !suppressedRacialPowers.has(template.id) &&
      !suppressedRacialPowers.has(template.powerId ?? ''),
  );
  const runtimeActionIdByTemplateId = new Map(
    racialActionEntries.map(({ template, action }) => [template.id, action.id]),
  );
  const racialActionIds = new Set(availableRacialActionEntries.map(({ action }) => action.id));
  const racialPriority = race
    ? getRacialCombatActionPriority(character, {
        id: race.id,
        combatActions: availableRacialActionEntries.map(({ template }) => template),
      }).map((id) => runtimeActionIdByTemplateId.get(id)!)
    : [];
  const actions = [
    ...(racialMechanics?.autonomousActions === false
      ? []
      : [
          ...energyActions,
          ...racialTalentActions,
          basicAttack,
          ...additionalActions,
          ...feralAnimalAction,
          ...availableRacialActionEntries.map(({ action }) => action),
          ...universalCombatActions,
        ]),
  ].map((action) => {
    const withBasicAttack = action.inheritBasicAttack
      ? {
          ...action,
          accuracy: basicAttack.accuracy,
          intervalMs: basicAttack.intervalMs,
          properties: [...new Set([...basicAttack.properties!, ...(action.properties ?? [])])],
          damage: {
            ...basicAttack.damage!,
            properties: [
              ...new Set([...basicAttack.damage!.properties!, ...(action.properties ?? [])]),
            ],
          },
        }
      : action;
    const requiredLevel =
      withBasicAttack.requiredLevel === undefined
        ? undefined
        : Math.floor(
            withBasicAttack.requiredLevel *
              getSkillAndTechniqueRequirementMultiplier(
                character,
                systems ?? new Map(),
                energyDefinitions.find((entry) => entry.id === 'energy:unaffiliated'),
              ),
          );
    const withRequirements =
      requiredLevel === undefined ? withBasicAttack : { ...withBasicAttack, requiredLevel };
    const withRacialElement =
      withRequirements.properties?.includes('racial-element') && character.racialElement
        ? {
            ...withRequirements,
            ...(withRequirements.damage
              ? {
                  damage: {
                    ...withRequirements.damage,
                    element: character.racialElement,
                  },
                }
              : {}),
            ...(withRequirements.summon
              ? {
                  summon: {
                    ...withRequirements.summon,
                    damage: {
                      ...withRequirements.summon.damage,
                      element: character.racialElement,
                    },
                  },
                }
              : {}),
          }
        : withRequirements;
    const summonSizeControl = race?.racialMechanics?.summonSizeControls.find(
      ({ actionId }) => actionId === withRacialElement.id,
    );
    const withRacialSummonSize =
      withRacialElement.summon && race && summonSizeControl
        ? {
            ...withRacialElement,
            summon: {
              ...withRacialElement.summon,
              heightMeters: getRacialSummonSize(character, race, summonSizeControl.id),
            },
          }
        : withRacialElement;
    const withPrimaryAffinity = withRacialSummonSize.damage?.includePrimaryAffinity
      ? {
          ...withRacialSummonSize,
          damage: {
            ...withRacialSummonSize.damage,
            elements: [
              ...new Set([
                ...(withRacialSummonSize.damage.elements ?? []),
                ...(withRacialSummonSize.damage.element
                  ? [withRacialSummonSize.damage.element]
                  : []),
                ...(primaryAffinityElement ? [primaryAffinityElement] : []),
              ]),
            ],
          },
        }
      : withRacialSummonSize;
    const damageBonus = getManaSpiritDamageBonus(
      character,
      withPrimaryAffinity.damage?.channel,
      manaDefinition,
    );
    const withEnergyBonus =
      damageBonus > 0 && withPrimaryAffinity.damage
        ? {
            ...withPrimaryAffinity,
            damage: {
              ...withPrimaryAffinity.damage,
              amount: withPrimaryAffinity.damage.amount + damageBonus,
            },
          }
        : { ...withPrimaryAffinity };
    const hasAuraDamageProperty =
      withEnergyBonus.damage?.properties?.includes('aura') === true ||
      withEnergyBonus.properties?.includes('aura') === true;
    const withAuraDensity =
      auraBenefits.auraDensityMultiplier !== 1 && hasAuraDamageProperty && withEnergyBonus.damage
        ? {
            ...withEnergyBonus,
            damage: {
              ...withEnergyBonus.damage,
              amount: Math.floor(
                withEnergyBonus.damage.amount * auraBenefits.auraDensityMultiplier,
              ),
            },
          }
        : withEnergyBonus;
    const withSkills = getCombatSkillAction(character, withAuraDensity, skillDefinitions);
    if (
      character.prodigy?.archetype === 'emitter' &&
      withSkills.cost &&
      withSkills.properties?.includes('energy')
    ) {
      return {
        ...withSkills,
        cost: {
          ...withSkills.cost,
          amount: Math.floor(withSkills.cost.amount * prodigyBenefits.energyCostMultiplier),
        },
      };
    }
    return withSkills;
  });
  const remainingMitigation = { physical: 1, magical: 1 };
  for (const { definition } of equipped) {
    for (const channel of ['physical', 'magical'] as const) {
      const value = definition.combat?.mitigation?.[channel] ?? 0;
      if (!Number.isFinite(value) || value < 0 || value >= 1) {
        throw new Error(`Item ${definition.id} has invalid ${channel} mitigation.`);
      }
      remainingMitigation[channel] *= 1 - value;
    }
  }
  const equippedRecords = equipped.map(({ id, definition }) => ({
    id,
    properties: [
      ...new Set([
        ...(definition.properties ?? []),
        ...(definition.equipmentProperties ?? []),
        ...(definition.slot === 'primary' || definition.slot === 'secondary'
          ? (definition.materialProfile?.weaponProperties ?? [])
          : (definition.materialProfile?.armorProperties ?? [])),
      ]),
    ],
  }));
  const equipmentSpeed = equipped.reduce(
    (total, { definition }) => total + (definition.combat?.speed ?? 0),
    0,
  );
  const speed = physical.speed + equipmentSpeed;
  if (speed <= 0) {
    throw new Error('Character needs positive Speed for combat.');
  }
  const maxHp = Math.floor(physical.vigor * 5 * (racialForm?.hpMultiplier ?? 1));
  const maxTenacity = Math.floor(physical.resistance * 10 * (racialForm?.tenacityMultiplier ?? 1));
  if (![maxHp, maxTenacity, speed].every(Number.isSafeInteger) || maxHp <= 0 || maxTenacity < 0) {
    throw new Error('Character attributes produce invalid combat bars or Speed.');
  }
  const savedHp = character.extensions.combatHp;
  const currentHp = typeof savedHp === 'number' ? savedHp : maxHp;
  const reducedFormHp = (racialForm?.hpMultiplier ?? 1) < 1;
  if (!Number.isSafeInteger(currentHp) || currentHp < 0 || (currentHp > maxHp && !reducedFormHp)) {
    throw new Error('Character has invalid saved HP.');
  }
  const regenerationPerAction = Math.floor(maxHp * implantModifiers.regenerationPercentPerTurn);
  if (!Number.isSafeInteger(regenerationPerAction) || regenerationPerAction < 0) {
    throw new Error('Character implants produce invalid regeneration.');
  }
  const energyAttributes = Object.fromEntries(
    Object.entries(character.attributes.energetic).map(([key, value]) => [key, value]),
  );
  const racialFormResetState = racialForm
    ? {
        baseAttributes: {
          ...racialFormBasePhysical,
          ...energyAttributes,
          speed: racialFormBasePhysical.speed + equipmentSpeed,
        },
        appliedAttributes: { ...physical, ...energyAttributes, speed },
        baseHpMaximum: Math.floor(racialFormBasePhysical.vigor * 5),
        baseTenacityMaximum: Math.floor(racialFormBasePhysical.resistance * 10),
        appliedHpMaximum: maxHp,
        appliedTenacityMaximum: maxTenacity,
      }
    : undefined;
  const energy = { ...character.energy.reserves };
  if (character.energy.affinity === 'unaffiliated') {
    energy.mana = 0;
    energy.aura = 0;
  } else if (character.energy.affinity === 'mana') {
    if (!Object.hasOwn(energy, 'mana'))
      energy.mana = (character.attributes.energetic.mana ?? 0) * 10;
    energy.aura = 0;
  } else if (character.energy.affinity === 'aura') {
    energy.mana = 0;
    if (!Object.hasOwn(energy, 'aura')) energy.aura = character.attributes.energetic.chi ?? 0;
  } else {
    if (!Object.hasOwn(energy, 'mana'))
      energy.mana = (character.attributes.energetic.mana ?? 0) * 10;
    if (!Object.hasOwn(energy, 'aura')) energy.aura = character.attributes.energetic.chi ?? 0;
  }
  for (const { definition } of equipped) {
    for (const [resource, amount] of Object.entries(definition.combat?.energyBonus ?? {})) {
      if (!isEnergyResourceAvailable(character.energy.affinity, resource)) continue;
      energy[resource] = (energy[resource] ?? 0) + amount;
    }
  }
  let nextRacialPriorityIndex = 0;
  const universalCombatActionIds = new Set(universalCombatActions.map(({ id }) => id));
  const priorityActions = [
    ...actions.filter(({ id }) => universalCombatActionIds.has(id)),
    ...actions.filter(({ id }) => !universalCombatActionIds.has(id)),
  ];
  const actionPriority = priorityActions.map((action) =>
    racialActionIds.has(action.id)
      ? (racialPriority[nextRacialPriorityIndex++] ?? action.id)
      : action.id,
  );
  return {
    id: `player:${character.id}`,
    ...(race?.combatOrder ? { combatOrder: race.combatOrder } : {}),
    level: character.level,
    name: character.name,
    genderIdentity: character.genderIdentity ?? 'unspecified',
    speciesId: character.raceId,
    ...(race && getCharacterTrueName(character, race)
      ? { trueName: normalizeTrueName(getCharacterTrueName(character, race)!) }
      : {}),
    knownTrueNames: getKnownTrueNames(character).map(normalizeTrueName),
    ...(racialHeight !== undefined
      ? { heightMeters: racialHeight }
      : racialMechanics?.defaultHeightMeters !== undefined
        ? { heightMeters: racialMechanics.defaultHeightMeters }
        : {}),
    ...(racialForm ? { racialForm: racialForm.id } : {}),
    ...(racialFormResetState ? { racialFormResetState } : {}),
    ...(Object.keys(racialPreferences).length > 0 ? { racialPreferences } : {}),
    ...(character.racialAnchorRegionId
      ? { racialAnchorRegionId: character.racialAnchorRegionId }
      : {}),
    tags: [
      ...new Set([
        ...(race?.combatTags ?? []),
        ...(race?.combatTag ? [race.combatTag.id] : []),
        ...milestoneCombatTags,
        ...unaffiliated.combatTags,
        ...(auraBenefits.auraSense ? ['energy:aura-sense'] : []),
        ...(auraBenefits.sixthSense ? ['energy:aura-sixth-sense'] : []),
        ...(unaffiliated.canSenseEnergy || unaffiliated.canSenseSupernatural
          ? ['energy:unaffiliated-sixth-sense']
          : []),
        ...(unaffiliated.canSeeEnergy ? ['energy:unaffiliated-energy-sight'] : []),
        ...(unaffiliated.canAbsorbVitality ? ['energy:unaffiliated-vitality-drain'] : []),
      ]),
    ],
    disabledInteractionIds: [
      ...new Set([
        ...racialNeedPenalties.suppressedPowerIds,
        ...(race ? getDisabledRacialInteractions(character, race) : []),
      ]),
    ],
    ...(feralProfile
      ? {
          feralAnimalGroup: normalizeFeralAnimalGroup(feralProfile.animal),
          feralSocialMode: feralProfile.socialMode,
          feralIntimateCompanionIds: [...feralProfile.intimateCompanionIds],
          feralBodyAttribute: feralProfile.bodyAttribute,
          feralBodyBonus: feralProfile.bodyBonus,
        }
      : {}),
    side: 'party',
    attributes: {
      ...physical,
      ...energyAttributes,
      speed,
    },
    hp: { current: Math.min(currentHp, maxHp), maximum: maxHp },
    tenacity: { current: maxTenacity, maximum: maxTenacity },
    energy,
    energyCapacity: {
      ...(character.energy.affinity === 'mana'
        ? { mana: (character.attributes.energetic.mana ?? 0) * 10 }
        : {}),
      ...(character.energy.affinity === 'aura'
        ? { aura: character.attributes.energetic.chi ?? 0 }
        : {}),
    },
    mastery: { ...(character.energy.mastery ?? {}) },
    energyPath: character.energy.affinity,
    ...(unaffiliated.energyActionRestrictions
      ? { energyActionRestrictions: unaffiliated.energyActionRestrictions }
      : {}),
    perceptionSpeedMultiplier: prodigyBenefits.perceptionSpeedMultiplier,
    energyPower:
      character.energy.affinity === 'aura'
        ? (character.attributes.energetic.chi ?? 0)
        : character.energy.affinity === 'mana'
          ? (character.attributes.energetic.mana ?? 0) +
            (character.attributes.energetic.spirit ?? 0) +
            Object.values(character.energy.mastery ?? {}).reduce((total, value) => total + value, 0)
          : 0,
    ...(character.energy.affinity === 'aura' &&
    character.energy.auraDensityConcealed === true &&
    auraBenefits.sixthSense
      ? {
          perceivedEnergyPower: Math.floor(
            (character.attributes.energetic.chi ?? 0) /
              Math.max(1, auraBenefits.auraDensityMultiplier),
          ),
        }
      : {}),
    equipment: equippedRecords,
    actions,
    effects: [
      ...getPersistentCombatEffects(character),
      ...[
        ...(race?.combatStartEffects ?? []),
        ...(race ? getHeightScaledEffects(character, race) : []),
        ...(race ? getRacialNeedStatusEffects(character, race) : []),
        ...(race ? getRacialRestStatusEffects(character, race) : []),
        ...(race
          ? getRacialPermanentEffects(character, race).filter(
              (effect) => !suppressedRacialPowers.has(effect.id),
            )
          : []),
        ...(racialForm?.effects ?? []),
      ].map((effect) => ({
        ...effect,
        source: effect.source ?? { kind: 'race', id: race?.id ?? character.raceId },
      })),
    ],
    combatStartEffects: getPendingCombatStartEffects(character),
    policy: {
      id: race?.combatPolicy?.id ?? 'base:player-priorities',
      rules: (race?.combatPolicy?.rules ?? []).map((rule) => ({
        ...rule,
        actionId: runtimeActionIdByTemplateId.get(rule.actionId) ?? rule.actionId,
        conditions: rule.conditions?.map((condition) => ({ ...condition })),
      })),
    },
    actionPriority,
    mitigation: {
      physical:
        1 -
        remainingMitigation.physical *
          (1 - (racialMechanics?.mitigation.physical ?? 0)) *
          (1 - (racialForm?.mitigation?.physical ?? 0)) *
          (1 - auraBenefits.physicalDamageReduction),
      magical:
        1 -
        remainingMitigation.magical *
          (1 - (racialMechanics?.mitigation.magical ?? 0)) *
          (1 - (racialForm?.mitigation?.magical ?? 0)),
    },
    damageReduction: Number(
      (
        1 -
        (1 - unaffiliated.damageReduction) *
          (1 - (racialMechanics?.damageReduction ?? 0)) *
          (1 - (racialForm?.damageReduction ?? 0))
      ).toFixed(12),
    ),
    directEnergyEffectMultiplier: unaffiliated.directEnergyEffectMultiplier,
    evasion: readEvasion(character),
    guarantees: { hits: 0, semiHits: 0, evasions: racialForm?.guaranteedEvasions ?? 0 },
    statusImmunities: [
      ...new Set([...(racialMechanics?.statusImmunities ?? []), ...unaffiliated.statusImmunities]),
    ],
    statusPersistenceIds: [...(racialMechanics?.statusPersistenceIds ?? [])],
    statusImmunityCategories: [...(racialMechanics?.statusImmunityCategories ?? [])],
    statusImmunityExemptions: [...(racialMechanics?.statusImmunityExemptions ?? [])],
    statusPotencyMultipliers: { ...(racialMechanics?.statusPotencyMultipliers ?? {}) },
    statusPotencyCaps,
    statusDurationCaps,
    statusDurationMultipliers: { ...(racialMechanics?.statusDurationMultipliers ?? {}) },
    statusCategoryPotencyMultipliers: {
      ...(racialMechanics?.statusCategoryPotencyMultipliers ?? {}),
    },
    statusCategoryDurationMultipliers: {
      ...(racialMechanics?.statusCategoryDurationMultipliers ?? {}),
    },
    repeatStatusCategories: [...(racialMechanics?.repeatStatusCategories ?? [])],
    repeatStatusPotencyMultiplier: racialMechanics?.repeatStatusPotencyMultiplier,
    repeatStatusDurationMultiplier: racialMechanics?.repeatStatusDurationMultiplier,
    statusApplicationCounts: {},
    resourceCostMultiplier: racialMechanics?.resourceCostMultiplier ?? 1,
    elementalCostMultipliers: { ...(racialMechanics?.elementalCostMultipliers ?? {}) },
    blockRegeneration: racialMechanics?.blockRegeneration ?? false,
    position: { x: 0, y: 0 },
    racialElement: character.racialElement,
    ...(affinityElements.length ? { affinityElement: affinityElements[0], affinityElements } : {}),
    regenerationPerAction:
      regenerationPerAction +
      (racialMechanics?.regenerationPerAction ?? 0) +
      (racialForm?.regenerationPerAction ?? 0),
    soulAnchorAvailable: implantModifiers.soulAnchorAvailable,
    revivalCharges: racialMechanics?.revivalCharges ?? 0,
    revivalThresholdRatio: racialMechanics?.revivalThresholdRatio ?? 0,
    revivalExhaustionEffects: racialMechanics?.revivalExhaustionEffects?.map((effect) => ({
      ...effect,
    })),
    state: 'ready',
    nextEventAt: 0,
  };
}
