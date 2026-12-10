import type { AppliedCombatEffect } from '../combat/types';
import type { ActivityDefinition, RaceDefinition } from '../content/schema';
import type { Character } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPendingCombatEffect(value: unknown): value is AppliedCombatEffect {
  const sourceKinds = ['weapon', 'ability', 'item', 'class', 'race', 'effect', 'node', 'mod'];
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.trim().length > 0 &&
    typeof value.category === 'string' &&
    value.category.trim().length > 0 &&
    (value.potency === undefined ||
      (typeof value.potency === 'number' &&
        Number.isFinite(value.potency) &&
        value.potency >= 0)) &&
    (value.counter === undefined ||
      (typeof value.counter === 'number' &&
        Number.isFinite(value.counter) &&
        value.counter >= 0)) &&
    (value.source === undefined ||
      (isRecord(value.source) &&
        typeof value.source.kind === 'string' &&
        sourceKinds.includes(value.source.kind) &&
        typeof value.source.id === 'string' &&
        value.source.id.trim().length > 0))
  );
}

function cloneEffect(effect: AppliedCombatEffect): AppliedCombatEffect {
  return {
    ...effect,
    source: effect.source && { ...effect.source },
    mechanics: effect.mechanics && structuredClone(effect.mechanics),
    sourcePotencies: effect.sourcePotencies && { ...effect.sourcePotencies },
  };
}

function sourceKey(effect: AppliedCombatEffect): string {
  return `${effect.source?.kind ?? ''}:${effect.source?.id ?? ''}:${effect.id}`;
}

function mergePendingEffects(effects: AppliedCombatEffect[]): AppliedCombatEffect[] {
  const merged = new Map<string, AppliedCombatEffect>();
  for (const effect of effects) {
    const key = sourceKey(effect);
    const current = merged.get(key);
    if (
      !current ||
      (effect.potency ?? 1) > (current.potency ?? 1) ||
      ((effect.potency ?? 1) === (current.potency ?? 1) &&
        (effect.counter ?? 1) > (current.counter ?? 1))
    ) {
      merged.set(key, cloneEffect(effect));
    }
  }
  return [...merged.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, effect]) => effect);
}

export function getPendingCombatStartEffects(
  character: Pick<Character, 'extensions'>,
): AppliedCombatEffect[] {
  const saved = character.extensions.pendingCombatStartEffects;
  if (!Array.isArray(saved)) return [];
  return saved.filter(isPendingCombatEffect).map(cloneEffect);
}

export function queueRacialMoralConsequences(
  character: Character,
  activity: ActivityDefinition,
  races: Map<string, RaceDefinition>,
): Character {
  if (!activity.moralAlignment) return character;
  const race = races.get(character.raceId);
  if (!race) return character;
  const consequences = race.racialMechanics?.moralConsequences?.[activity.moralAlignment];
  if (!consequences?.length) return character;
  const queued = consequences.map((effect) => ({
    ...cloneEffect(effect),
    source: effect.source ?? { kind: 'race', id: race.id },
  }));
  return {
    ...character,
    extensions: {
      ...character.extensions,
      pendingCombatStartEffects: mergePendingEffects([
        ...getPendingCombatStartEffects(character),
        ...queued,
      ]),
    },
  };
}

export function clearPendingCombatStartEffects(character: Character): Character {
  if (!Array.isArray(character.extensions.pendingCombatStartEffects)) return character;
  const extensions = { ...character.extensions };
  delete extensions.pendingCombatStartEffects;
  return { ...character, extensions };
}
