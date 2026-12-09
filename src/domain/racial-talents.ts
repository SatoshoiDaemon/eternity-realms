import type { ContentCatalog } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import type { CombatAction } from '../combat/types';
import type { Character, RacialTalent, RacialTalentEffect } from './types';

const PHYSICAL_ATTRIBUTES = new Set([
  'physical:vigor',
  'physical:resistance',
  'physical:speed',
  'physical:dexterity',
  'physical:precision',
  'physical:strength',
]);

export interface RacialTalentSlot {
  id: string;
  requiredLevel: number;
  unlocked: boolean;
  selected: boolean;
  requiresProdigy: boolean;
}

export interface RacialTalentInput {
  slotId: string;
  name: string;
  description: string;
  effect: RacialTalentEffect;
}

export interface RacialTalentBonuses {
  attributeBonuses: Record<string, number>;
  trainingMultipliers: Record<string, number>;
  skillExperienceMultipliers: Record<string, number>;
}

export function getRacialTalentSlots(
  character: Character,
  race: RaceDefinition,
): RacialTalentSlot[] {
  if (race.id !== character.raceId) return [];
  const mechanics = race.racialMechanics;
  const prodigySlot = mechanics?.prodigyTalentSlot;
  const selected = new Set((character.racialTalents ?? []).map(({ slotId }) => slotId));
  return [
    ...(mechanics?.talentSlots ?? []).map((slot) => ({ ...slot, requiresProdigy: false })),
    ...(prodigySlot ? [{ ...prodigySlot, requiresProdigy: true }] : []),
  ].map((slot) => ({
    ...slot,
    unlocked:
      (!slot.requiresProdigy || character.prodigy !== undefined) &&
      character.level >= slot.requiredLevel,
    selected: selected.has(slot.id),
  }));
}

function validateEffect(effect: RacialTalentEffect, content: ContentCatalog): RacialTalentEffect {
  if (!effect || typeof effect !== 'object' || typeof effect.type !== 'string') {
    throw new Error('Unsupported racial talent effect.');
  }
  if (effect.type === 'attribute_bonus') {
    if (!PHYSICAL_ATTRIBUTES.has(effect.attributeId)) {
      throw new Error(`Unknown physical talent attribute: ${effect.attributeId}.`);
    }
    if (!Number.isSafeInteger(effect.amount) || effect.amount <= 0) {
      throw new Error('Talent attribute bonuses must be a positive safe integer.');
    }
    return { ...effect };
  }
  if (effect.type === 'training_multiplier') {
    if (!PHYSICAL_ATTRIBUTES.has(effect.attributeId)) {
      throw new Error(`Unknown physical talent attribute: ${effect.attributeId}.`);
    }
    if (!Number.isFinite(effect.multiplier) || effect.multiplier <= 1) {
      throw new Error('Talent multipliers must be finite and greater than 1.');
    }
    return { ...effect };
  }
  if (effect.type === 'skill_experience_multiplier') {
    if (!content.skills.has(effect.skillId)) {
      throw new Error(`Unknown skill for racial talent: ${effect.skillId}.`);
    }
    if (!Number.isFinite(effect.multiplier) || effect.multiplier <= 1) {
      throw new Error('Talent multipliers must be finite and greater than 1.');
    }
    return { ...effect };
  }
  if (effect.type === 'combat_action') {
    const action = effect.action;
    if (!action || !['attack', 'magic', 'heal'].includes(action.kind)) {
      throw new Error('Unsupported racial talent action kind.');
    }
    if (!Number.isSafeInteger(action.amount) || action.amount <= 0) {
      throw new Error('Talent action amounts must be a positive safe integer.');
    }
    const validTargets =
      action.kind === 'heal' ? ['ally', 'lowest_ally_hp', 'self'] : ['enemy', 'lowest_enemy_hp'];
    if (!validTargets.includes(action.target)) {
      throw new Error(
        action.kind === 'heal'
          ? 'A healing talent action target must be an ally or self.'
          : 'A damaging talent action target must be an enemy.',
      );
    }
    if (action.status) {
      const status = content.effects.get(action.status.id);
      if (status?.payload.system !== 'status-effect') {
        throw new Error(`Unknown status effect for racial talent: ${action.status.id}.`);
      }
      if (status.payload.family !== action.status.category) {
        throw new Error('Status category does not match its registered family.');
      }
      if (
        !Number.isSafeInteger(action.status.potency) ||
        action.status.potency < 0 ||
        !Number.isSafeInteger(action.status.counter) ||
        action.status.counter < 0
      ) {
        throw new Error('Talent status potency and duration must be non-negative safe integers.');
      }
      return {
        type: 'combat_action',
        action: {
          kind: action.kind,
          target: action.target,
          amount: action.amount,
          status: { ...action.status },
        },
      };
    }
    return {
      type: 'combat_action',
      action: { kind: action.kind, target: action.target, amount: action.amount },
    };
  }
  throw new Error('Unsupported racial talent effect.');
}

export function getRacialTalentCombatActions(
  character: Character,
  defaults: { intervalMs: number; accuracy: number },
): CombatAction[] {
  return (character.racialTalents ?? []).flatMap((talent) => {
    if (talent.effect.type !== 'combat_action') return [];
    const { action } = talent.effect;
    const actionId = `racial-talent:${talent.id}`;
    const properties = ['racial', 'human-talent'];
    return [
      {
        id: actionId,
        name: talent.name,
        description: talent.description,
        kind: action.kind,
        target: action.target,
        intervalMs: defaults.intervalMs,
        accuracy: defaults.accuracy,
        properties,
        origin: { kind: 'race', id: 'human-talent' },
        ...(action.kind === 'heal'
          ? { healing: action.amount }
          : {
              damage: {
                amount: action.amount,
                channel: action.kind === 'magic' ? 'magical' : 'physical',
                properties,
                origin: { kind: 'race', id: 'human-talent' },
              },
            }),
        ...(action.status
          ? {
              effects: [
                {
                  id: action.status.id,
                  category: action.status.category,
                  potency: action.status.potency,
                  counter: action.status.counter,
                  source: { kind: 'race', id: 'human-talent' },
                },
              ],
            }
          : {}),
      },
    ];
  });
}

export function createRacialTalent(
  character: Character,
  race: RaceDefinition,
  content: ContentCatalog,
  input: RacialTalentInput,
): Character {
  if (race.id !== character.raceId) {
    throw new Error('A character can only create talents for their own race.');
  }
  const name = input.name.trim();
  const description = input.description.trim();
  if (!name || !description) {
    throw new Error('Racial talent name and description cannot be empty.');
  }
  const mechanics = race.racialMechanics;
  const prodigySlot = mechanics?.prodigyTalentSlot;
  const isProdigySlot = prodigySlot?.id === input.slotId;
  const slot = isProdigySlot
    ? prodigySlot
    : mechanics?.talentSlots.find((candidate) => candidate.id === input.slotId);
  if (!slot) throw new Error(`Unknown racial talent slot: ${input.slotId}.`);
  if (isProdigySlot && !character.prodigy) {
    throw new Error('The additional racial talent slot requires a Prodigy.');
  }
  if (character.level < slot.requiredLevel) {
    throw new Error(`Racial talent slot ${slot.id} requires level ${slot.requiredLevel}.`);
  }
  const current = character.racialTalents ?? [];
  if (current.some((talent) => talent.slotId === slot.id)) {
    throw new Error(`Racial talent slot ${slot.id} is already claimed.`);
  }
  const normalizedName = name.toLocaleLowerCase();
  if (current.some((talent) => talent.name.trim().toLocaleLowerCase() === normalizedName)) {
    throw new Error(`Character already has a talent named ${name}.`);
  }
  const talent: RacialTalent = {
    id: `${character.id}:${slot.id}`,
    slotId: slot.id,
    name,
    description,
    effect: validateEffect(input.effect, content),
  };
  return { ...character, racialTalents: [...current, talent] };
}

export function getRacialTalentBonuses(character: Character): RacialTalentBonuses {
  const bonuses: RacialTalentBonuses = {
    attributeBonuses: {},
    trainingMultipliers: {},
    skillExperienceMultipliers: {},
  };
  for (const talent of character.racialTalents ?? []) {
    const { effect } = talent;
    if (effect.type === 'attribute_bonus') {
      bonuses.attributeBonuses[effect.attributeId] =
        (bonuses.attributeBonuses[effect.attributeId] ?? 0) + effect.amount;
    } else if (effect.type === 'training_multiplier') {
      bonuses.trainingMultipliers[effect.attributeId] =
        (bonuses.trainingMultipliers[effect.attributeId] ?? 1) * effect.multiplier;
    } else if (effect.type === 'skill_experience_multiplier') {
      bonuses.skillExperienceMultipliers[effect.skillId] =
        (bonuses.skillExperienceMultipliers[effect.skillId] ?? 1) * effect.multiplier;
    }
  }
  return bonuses;
}
