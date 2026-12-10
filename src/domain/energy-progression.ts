import type { CombatState } from '../combat/types';
import type { EnergyDefinition, SystemDefinition } from '../content/schema';
import type { Character } from './types';
import { getSkillAndTechniqueRequirementMultiplier } from './character-requirements';

export type AuraEgoStyle = NonNullable<Character['energy']['auraEgoStyle']>;
export type EnergyTechnique = NonNullable<EnergyDefinition['techniques']>[number];
export interface EnergyTechniqueAvailabilityOptions {
  /** Used only by declared learning methods that bypass the usual mastery method. */
  bypassMasteryRequirements?: boolean;
}
export type AuraEgoEffect = NonNullable<Character['energy']['auraEgo']>['effects'][number];

export interface AuraEgoManifestationInput {
  name: string;
  description: string;
  style?: AuraEgoStyle;
  effects: AuraEgoEffect[];
}

export interface AuraBenefits {
  realmId?: string;
  physicalMultiplier: number;
  physicalDamageReduction: number;
  auraCollectionMultiplier: number;
  auraSense: boolean;
  controlledStrengtheningMultiplier: number;
  auraDensityMultiplier: number;
  materialization: boolean;
  superegoEligible: boolean;
  sixthSense: boolean;
  externalChiStoragePerMinute: number;
}

const EGO_STYLES: AuraEgoStyle[] = [
  'emitter',
  'defensive',
  'offensive',
  'controller',
  'utility',
  'pacifist',
];
const TECHNIQUE_ORDER: Record<EnergyTechnique['stage'], number> = {
  basic: 0,
  intermediate: 1,
  advanced: 2,
  awakened: 3,
  realm: 4,
  ego: 5,
};

function finiteInteger(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

export function getManaMasteryStage(
  mastery: number,
  definition: EnergyDefinition | undefined,
): 'basic' | 'intermediate' | 'advanced' | 'awakened' {
  const progression = definition?.progression.find(
    (entry) => typeof entry.stage === 'string' && entry.stage.includes('domínio elemental'),
  );
  const thresholds = progression?.masteryLevels;
  const level = (key: string, fallback: number) =>
    typeof thresholds === 'object' &&
    thresholds !== null &&
    typeof (thresholds as Record<string, unknown>)[key] === 'number'
      ? Number((thresholds as Record<string, number>)[key])
      : fallback;
  if (mastery >= level('awakened', 300)) return 'awakened';
  if (mastery >= level('advanced', 200)) return 'advanced';
  if (mastery >= level('intermediate', 100)) return 'intermediate';
  return 'basic';
}

export function getAuraRealm(
  character: Character,
  definition: EnergyDefinition | undefined,
): NonNullable<EnergyDefinition['realms']>[number] | undefined {
  if (character.energy.affinity !== 'aura' || !definition?.realms?.length) return undefined;
  const chi = finiteInteger(character.attributes.energetic.chi);
  return [...definition.realms]
    .filter((realm) => realm.minimumChi <= chi)
    .sort((left, right) => left.minimumChi - right.minimumChi)
    .at(-1);
}

function getCumulativeAuraBenefits(
  character: Character,
  definition: EnergyDefinition | undefined,
): Record<string, unknown> {
  if (character.energy.affinity !== 'aura' || !definition?.realms?.length) return {};
  const chi = finiteInteger(character.attributes.energetic.chi);
  return [...definition.realms]
    .filter((realm) => realm.minimumChi <= chi)
    .sort((left, right) => left.minimumChi - right.minimumChi)
    .reduce<Record<string, unknown>>((benefits, realm) => ({ ...benefits, ...realm.benefits }), {});
}

export function getAuraBenefits(
  character: Character,
  definition: EnergyDefinition | undefined,
): AuraBenefits {
  if (character.energy.affinity !== 'aura') {
    return {
      physicalMultiplier: 1,
      physicalDamageReduction: 0,
      auraCollectionMultiplier: 1,
      auraSense: false,
      controlledStrengtheningMultiplier: 1,
      auraDensityMultiplier: 1,
      materialization: false,
      superegoEligible: false,
      sixthSense: false,
      externalChiStoragePerMinute: 0,
    };
  }
  const chi = finiteInteger(character.attributes.energetic.chi);
  const realm = getAuraRealm(character, definition);
  const benefits = getCumulativeAuraBenefits(character, definition);
  const physicalBonusPer1000 = Number(benefits.physicalBonusPer1000 ?? 1);
  const physicalMultiplier =
    1 +
    (Math.floor(chi / 1_000) * (Number.isFinite(physicalBonusPer1000) ? physicalBonusPer1000 : 1)) /
      100;
  const numericBenefit = (key: string, fallback: number) => {
    const value = benefits[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  };
  return {
    realmId: realm?.id,
    physicalMultiplier,
    physicalDamageReduction: numericBenefit('physicalDamageReduction', 0),
    auraCollectionMultiplier: numericBenefit('auraCollectionMultiplier', 1),
    auraSense: benefits.auraSense === true,
    controlledStrengtheningMultiplier: numericBenefit('controlledStrengtheningMultiplier', 1),
    auraDensityMultiplier: numericBenefit('auraDensityMultiplier', 1),
    materialization: benefits.materialization === true,
    superegoEligible: benefits.superegoEligible === true,
    sixthSense: benefits.sixthSense === true,
    externalChiStoragePerMinute: finiteInteger(benefits.externalChiStoragePerMinute),
  };
}

const AURA_EXTERNAL_STORAGE_LAST_OBSERVED_AT = 'auraExternalStorageLastObservedAt';
const AURA_EXTERNAL_STORAGE_REMAINDER = 'auraExternalStorageRemainder';
const AURA_EXTERNAL_STORAGE_INTERVAL_MS = 60_000;

/**
 * Converts the realm's passive external Chi storage into Aura reserve while
 * preserving sub-minute progress in the save. A missing checkpoint starts at
 * the current clock so legacy saves do not receive retroactive resources.
 */
export function accrueAuraExternalStorage(
  character: Character,
  definition: EnergyDefinition | undefined,
  now: number,
): Character {
  if (character.energy.affinity !== 'aura') return character;
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new Error('External Aura storage time must be a non-negative safe integer.');
  }
  const rate = getAuraBenefits(character, definition).externalChiStoragePerMinute;
  if (rate <= 0) return character;

  const lastObservedAt = character.extensions[AURA_EXTERNAL_STORAGE_LAST_OBSERVED_AT];
  const previousRemainder = character.extensions[AURA_EXTERNAL_STORAGE_REMAINDER];
  const hasValidCheckpoint =
    Number.isSafeInteger(lastObservedAt) &&
    Number(lastObservedAt) >= 0 &&
    Number.isSafeInteger(previousRemainder) &&
    Number(previousRemainder) >= 0 &&
    Number(previousRemainder) < AURA_EXTERNAL_STORAGE_INTERVAL_MS;
  if (!hasValidCheckpoint) {
    return {
      ...character,
      extensions: {
        ...character.extensions,
        [AURA_EXTERNAL_STORAGE_LAST_OBSERVED_AT]: now,
        [AURA_EXTERNAL_STORAGE_REMAINDER]: 0,
      },
    };
  }
  if (now < Number(lastObservedAt)) return character;
  if (now === Number(lastObservedAt)) return character;

  const elapsedMs = now - Number(lastObservedAt);
  const accruedNumerator = elapsedMs * rate + Number(previousRemainder);
  if (!Number.isSafeInteger(accruedNumerator)) {
    throw new Error('External Aura storage calculation exceeds the safe integer range.');
  }
  const gainedAura = Math.floor(accruedNumerator / AURA_EXTERNAL_STORAGE_INTERVAL_MS);
  const reserve = character.energy.reserves.aura ?? character.attributes.energetic.chi ?? 0;
  const totalAura = reserve + gainedAura;
  if (!Number.isSafeInteger(reserve) || reserve < 0 || !Number.isSafeInteger(totalAura)) {
    throw new Error('Aura reserve exceeds the safe integer range.');
  }
  return {
    ...character,
    energy: {
      ...character.energy,
      reserves: {
        ...character.energy.reserves,
        ...(gainedAura > 0 || Object.hasOwn(character.energy.reserves, 'aura')
          ? { aura: totalAura }
          : {}),
      },
    },
    extensions: {
      ...character.extensions,
      [AURA_EXTERNAL_STORAGE_LAST_OBSERVED_AT]: now,
      [AURA_EXTERNAL_STORAGE_REMAINDER]: accruedNumerator % AURA_EXTERNAL_STORAGE_INTERVAL_MS,
    },
  };
}

export function getAvailableEnergyTechniques(
  character: Character,
  definition: EnergyDefinition,
  systems: Map<string, SystemDefinition> = new Map(),
  unaffiliatedDefinition?: EnergyDefinition,
  options: EnergyTechniqueAvailabilityOptions = {},
): EnergyTechnique[] {
  if (!definition.id.startsWith('energy:')) return [];
  const path = definition.id.slice('energy:'.length);
  if (character.energy.affinity !== path) return [];
  const selected = new Set(character.energy.affinities ?? []);
  const currentRealm = path === 'aura' ? getAuraRealm(character, definition) : undefined;
  const realmRank = (realmId: string | undefined) =>
    definition.realms?.findIndex((candidate) => candidate.id === realmId) ?? -1;
  const mastery = character.energy.mastery ?? {};
  const savedLearnedIds = character.extensions.learnedEnergyTechniqueIds;
  const learnedTechniqueIds = new Set(
    Array.isArray(savedLearnedIds)
      ? savedLearnedIds.filter((id): id is string => typeof id === 'string')
      : [],
  );
  const requirementMultiplier = getSkillAndTechniqueRequirementMultiplier(
    character,
    systems,
    unaffiliatedDefinition ?? (path === 'unaffiliated' ? definition : undefined),
  );
  const requiredAmount = (value: number) => Math.floor(value * requirementMultiplier);
  const available = (definition.techniques ?? []).filter((technique) => {
    if (!technique.requiredAffinities.every((affinity) => selected.has(affinity))) return false;
    if (
      technique.requiredAffinityCount !== undefined &&
      selected.size !== technique.requiredAffinityCount
    ) {
      return false;
    }
    if (
      technique.requiredMastery &&
      !options.bypassMasteryRequirements &&
      !learnedTechniqueIds.has(technique.id) &&
      !Object.entries(technique.requiredMastery).every(
        ([key, required]) => finiteInteger(mastery[key]) >= requiredAmount(required),
      )
    ) {
      return false;
    }
    if (
      technique.action.requiredLevel !== undefined &&
      character.level < requiredAmount(technique.action.requiredLevel)
    ) {
      return false;
    }
    if (
      technique.requiredRealm &&
      (realmRank(currentRealm?.id) < 0 ||
        realmRank(technique.requiredRealm) < 0 ||
        realmRank(currentRealm?.id) < realmRank(technique.requiredRealm))
    ) {
      return false;
    }
    if (
      technique.requiredEgoStyle &&
      technique.requiredEgoStyle !== character.energy.auraEgoStyle
    ) {
      return false;
    }
    if (technique.requiresSuperego && character.energy.auraSuperego !== true) return false;
    return true;
  });
  const controlledMultiplier = getAuraBenefits(
    character,
    definition,
  ).controlledStrengtheningMultiplier;
  return available
    .map((technique) => {
      const action = structuredClone(technique.action);
      if ((action.properties ?? []).includes('aura-ego') && character.energy.auraEgo) {
        const ego = character.energy.auraEgo;
        const authoredEffectIds = new Set(ego.effects.map(({ id }) => id));
        action.name = technique.requiresSuperego ? `Superego: ${ego.name}` : ego.name;
        action.description = technique.requiresSuperego
          ? `${ego.description ? `${ego.description} ` : ''}Manifestação ampliada pelo Superego.`
          : ego.description || undefined;
        action.effects = [
          ...(action.effects ?? []).filter((effect) => !authoredEffectIds.has(effect.id)),
          ...ego.effects.map(({ id, category, potency, counter }) => ({
            id,
            category,
            potency,
            counter,
          })),
        ];
      }
      if ((action.properties ?? []).includes('aura-controlled-strengthening')) {
        const storedAura = finiteInteger(
          character.energy.reserves.aura,
          finiteInteger(character.attributes.energetic.chi),
        );
        const focusedPotency = Math.max(1, Math.floor(storedAura / 1_000));
        action.effects = action.effects?.map((effect) => ({
          ...effect,
          potency: Math.floor(focusedPotency * controlledMultiplier),
        }));
      }
      return { ...technique, action };
    })
    .sort(
      (left, right) =>
        TECHNIQUE_ORDER[right.stage] - TECHNIQUE_ORDER[left.stage] ||
        left.id.localeCompare(right.id),
    );
}

export function selectAuraEgoStyle(character: Character, style: AuraEgoStyle): Character {
  if (character.energy.affinity !== 'aura') {
    throw new Error('Ego styles can only be selected by an Aura user.');
  }
  if (!EGO_STYLES.includes(style)) throw new Error(`Unknown Aura Ego style: ${style}.`);
  return {
    ...character,
    energy: { ...character.energy, auraEgoStyle: style },
  };
}

/** Saves a character-authored Ego identity and its declarative status effects. */
export function saveAuraEgoManifestation(
  character: Character,
  input: AuraEgoManifestationInput,
): Character {
  if (character.energy.affinity !== 'aura') {
    throw new Error('Aura Ego can only be created by an Aura user.');
  }
  const name = input.name.trim();
  const description = input.description.trim();
  if (!name) throw new Error('Aura Ego needs a name.');
  if (input.style !== undefined && !EGO_STYLES.includes(input.style)) {
    throw new Error(`Unknown Aura Ego style: ${input.style}.`);
  }
  for (const effect of input.effects) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(effect.id)) {
      throw new Error('Aura Ego status ids must be valid content ids.');
    }
    if (!effect.category.trim()) throw new Error('Aura Ego status category cannot be empty.');
    if (
      !Number.isSafeInteger(effect.potency) ||
      effect.potency < 0 ||
      !Number.isSafeInteger(effect.counter) ||
      effect.counter < 0
    ) {
      throw new Error('Aura Ego status potency and duration must be non-negative safe integers.');
    }
  }
  return {
    ...character,
    energy: {
      ...character.energy,
      auraEgoStyle: input.style ?? character.energy.auraEgoStyle ?? 'emitter',
      auraEgo: {
        name,
        description,
        effects: input.effects.map((effect) => ({ ...effect })),
      },
    },
  };
}

export function unlockCelestialRestriction(
  character: Character,
  definition: EnergyDefinition,
): Character {
  if (character.energy.affinity !== 'unaffiliated') {
    throw new Error('A Restrição Celestial só pode ser alcançada por Sem Afinidade.');
  }
  if (character.energy.unaffiliatedStage === 'celestial-restriction') return character;
  const stage = definition.progression.find((entry) => entry.stage === 'celestial-restriction');
  const requiredLevel =
    typeof stage?.requiredLevel === 'number' && Number.isSafeInteger(stage.requiredLevel)
      ? stage.requiredLevel
      : 100;
  if (character.level < requiredLevel) {
    throw new Error(`A Restrição Celestial requires level ${requiredLevel}.`);
  }
  return {
    ...character,
    energy: { ...character.energy, unaffiliatedStage: 'celestial-restriction' },
  };
}

export function recordAuraCombat(character: Character, combat: CombatState): Character {
  if (character.energy.affinity !== 'aura') return character;
  const player = combat.actors.find((actor) => actor.id === `player:${character.id}`);
  if (!player) return character;
  const opponents = combat.actors.filter(
    (actor) => actor.side !== player.side && !actor.summonedBy,
  );
  const soloDuel = combat.actors.filter((actor) => !actor.summonedBy).length === 2;
  const egoActionIds = new Set(
    player.actions
      .filter((action) => action.properties?.includes('aura-ego'))
      .map((action) => action.id),
  );
  const usedEgo = combat.log.some(
    (entry) => entry.actorId === player.id && entry.actionId && egoActionIds.has(entry.actionId),
  );
  const victory = combat.winner === player.side;
  const feats = { ...(character.energy.auraFeats ?? {}) };
  if (victory && soloDuel && usedEgo) feats.egoDuels = finiteInteger(feats.egoDuels) + 1;
  if (victory && opponents.some((opponent) => opponent.tags.includes('energy:aura:illuminated'))) {
    feats.illuminatedVictory = true;
  }
  if (
    victory &&
    opponents.some(
      (opponent) =>
        opponent.tags.includes('energy:mana:stronger') ||
        (opponent.energyPath === 'mana' && (opponent.energyPower ?? 0) > (player.energyPower ?? 0)),
    )
  ) {
    feats.strongerManaVictory = true;
  }
  return { ...character, energy: { ...character.energy, auraFeats: feats } };
}

/** Applies energy-declared combat rewards to opponents defeated in victorious combats. */
export function getEnergyCombatRewards(
  character: Character,
  combats: CombatState[],
  definition: EnergyDefinition | undefined,
): Array<{ attributeId: string; amount: number }> {
  if (
    !definition?.combatRewards?.length ||
    definition.id !== `energy:${character.energy.affinity ?? ''}`
  ) {
    return [];
  }
  const playerId = `player:${character.id}`;
  const rewards = new Map<string, number>();
  for (const combat of combats) {
    const player = combat.actors.find((actor) => actor.id === playerId);
    if (!player || combat.winner !== player.side) continue;
    for (const opponent of combat.actors) {
      if (opponent.side === player.side) continue;
      for (const rule of definition.combatRewards) {
        if (opponent.state !== rule.outcome) continue;
        const pathCondition = rule.opponentEnergyPath;
        const path = opponent.energyPath?.trim();
        const hasPath = Boolean(path);
        if (
          pathCondition &&
          ((pathCondition.comparison === 'equals' && path !== pathCondition.value) ||
            (pathCondition.comparison === 'not_equals' && path === pathCondition.value) ||
            (pathCondition.comparison === 'exists' && !hasPath) ||
            (pathCondition.comparison === 'not_exists' && hasPath))
        ) {
          continue;
        }
        const amount =
          rule.formula === 'fixed'
            ? rule.amount
            : Math.floor(
                Math.max(
                  0,
                  Number.isFinite(opponent.energyPower) ? (opponent.energyPower as number) : 0,
                ) * rule.fraction,
              );
        if (amount === 0) continue;
        const total = (rewards.get(rule.attributeId) ?? 0) + amount;
        if (!Number.isSafeInteger(total)) {
          throw new Error('Energy combat reward exceeds the safe integer range.');
        }
        rewards.set(rule.attributeId, total);
      }
    }
  }
  return [...rewards]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([attributeId, amount]) => ({ attributeId, amount }));
}

export function unlockAuraSuperego(character: Character): Character {
  if (character.energy.affinity !== 'aura') {
    throw new Error('Superego can only be awakened by an Aura user.');
  }
  const chi = finiteInteger(character.attributes.energetic.chi);
  if (chi < 50_000) throw new Error('Superego requires 50,000 Chi.');
  const feats = character.energy.auraFeats;
  if (
    !feats?.illuminatedVictory ||
    finiteInteger(feats.egoDuels) < 21 ||
    !feats.strongerManaVictory
  ) {
    throw new Error('Superego requires all three documented Aura feats.');
  }
  return { ...character, energy: { ...character.energy, auraSuperego: true } };
}
