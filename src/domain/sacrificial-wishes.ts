import type { AppliedCombatEffect } from '../combat/types';
import type { ContentCatalog } from '../content/registry';
import type { EffectDefinition, RaceDefinition } from '../content/schema';
import type { Character } from './types';
import { getPersistentCombatEffects } from './persistent-combat-effects';

export type WishSacrifice =
  | { type: 'item'; itemId: string }
  | { type: 'ability'; abilityId: string }
  | { type: 'memory'; memory: string };

export interface SacrificialWishRecord {
  effectId: string;
  sacrificedAt: number;
  sacrifice: WishSacrifice;
}

export interface SacrificialWishStatus {
  wingsUsed: number;
  wingsRemaining: number;
  wishes: SacrificialWishRecord[];
  nextAttributeDecayAt?: number;
  decayCount: number;
  progressionLocked: boolean;
  dead: boolean;
}

export interface SacrificialWishItemOption {
  id: string;
  name: string;
  value: number;
  currency: string;
}

interface SavedWishState {
  wingsUsed: number;
  wishes: SacrificialWishRecord[];
  nextAttributeDecayAt?: number;
  decayCount: number;
  deadAt?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validEpoch(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validateNow(now: number): void {
  if (!validEpoch(now)) throw new Error('Wish time must be a valid non-negative epoch.');
}

function configFor(race: RaceDefinition) {
  return race.racialMechanics?.sacrificialWishes;
}

function parseSacrifice(value: unknown): WishSacrifice | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined;
  if (value.type === 'item' && typeof value.itemId === 'string') {
    return { type: 'item', itemId: value.itemId };
  }
  if (value.type === 'ability' && typeof value.abilityId === 'string') {
    return { type: 'ability', abilityId: value.abilityId };
  }
  if (value.type === 'memory' && typeof value.memory === 'string') {
    return { type: 'memory', memory: value.memory };
  }
  return undefined;
}

function parseWish(value: unknown): SacrificialWishRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.effectId !== 'string' ||
    typeof value.sacrificedAt !== 'number' ||
    !validEpoch(value.sacrificedAt)
  ) {
    return undefined;
  }
  const sacrifice = parseSacrifice(value.sacrifice);
  return sacrifice
    ? { effectId: value.effectId, sacrificedAt: value.sacrificedAt, sacrifice }
    : undefined;
}

function savedState(character: Character): SavedWishState {
  const saved = character.extensions.sacrificialWishes;
  if (!isRecord(saved)) return { wingsUsed: 0, wishes: [], decayCount: 0 };
  const wishes = Array.isArray(saved.wishes)
    ? saved.wishes.flatMap((entry) => {
        const parsed = parseWish(entry);
        return parsed ? [parsed] : [];
      })
    : [];
  const fallbackWings = wishes.length;
  return {
    wingsUsed: positiveSafeInteger(saved.wingsUsed) ? saved.wingsUsed : fallbackWings,
    wishes,
    ...(typeof saved.nextAttributeDecayAt === 'number' && validEpoch(saved.nextAttributeDecayAt)
      ? { nextAttributeDecayAt: saved.nextAttributeDecayAt }
      : {}),
    decayCount: positiveSafeInteger(saved.decayCount) ? saved.decayCount : 0,
    ...(typeof saved.deadAt === 'number' && validEpoch(saved.deadAt)
      ? { deadAt: saved.deadAt }
      : {}),
  };
}

function family(effect: EffectDefinition): string | undefined {
  return typeof effect.payload.family === 'string' ? effect.payload.family : undefined;
}

function isExecutableStatus(effect: EffectDefinition): boolean {
  return (
    effect.payload.system === 'status-effect' &&
    isRecord(effect.payload.mechanics) &&
    Array.isArray(effect.payload.mechanics.operations)
  );
}

export function getSacrificialWishEffects(
  race: RaceDefinition,
  content: Pick<ContentCatalog, 'effects'>,
): EffectDefinition[] {
  const config = configFor(race);
  if (!config) return [];
  return [...content.effects.values()]
    .filter(
      (effect) =>
        config.effectFamilies.includes(family(effect) ?? '') && isExecutableStatus(effect),
    )
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
}

function equippedItemIds(character: Character): Set<string> {
  return new Set(
    Object.values(character.equipment).flatMap((value) =>
      Array.isArray(value) ? value : typeof value === 'string' ? [value] : [],
    ),
  );
}

export function getSacrificialWishItems(
  character: Character,
  race: RaceDefinition,
  content: Pick<ContentCatalog, 'items' | 'shops'>,
): SacrificialWishItemOption[] {
  const config = configFor(race);
  if (!config || character.raceId !== race.id) return [];
  const prices = new Map<string, number>();
  for (const shop of content.shops.values()) {
    for (const entry of shop.entries) {
      if (entry.currency !== config.itemValueCurrency) continue;
      prices.set(entry.itemId, Math.max(prices.get(entry.itemId) ?? 0, entry.price));
    }
  }
  const equipped = equippedItemIds(character);
  return Object.entries(character.inventory)
    .flatMap(([id, quantity]) => {
      const item = content.items.get(id);
      const value = prices.get(id) ?? 0;
      if (
        !item ||
        equipped.has(id) ||
        !Number.isSafeInteger(quantity) ||
        quantity <= 0 ||
        value < config.minimumItemValue
      ) {
        return [];
      }
      return [{ id, name: item.name, value, currency: config.itemValueCurrency }];
    })
    .sort((left, right) => right.value - left.value || left.name.localeCompare(right.name));
}

export function getSacrificialWishState(
  character: Character,
  race: RaceDefinition,
): SacrificialWishStatus {
  const config = configFor(race);
  const saved = savedState(character);
  const wingCount = config?.wingCount ?? 0;
  const dead = isCharacterDead(character) || saved.deadAt !== undefined;
  const progressionLocked = isCharacterProgressionLocked(character) || saved.wingsUsed >= wingCount;
  return {
    wingsUsed: saved.wingsUsed,
    wingsRemaining: Math.max(0, wingCount - saved.wingsUsed),
    wishes: saved.wishes,
    ...(saved.nextAttributeDecayAt === undefined
      ? {}
      : { nextAttributeDecayAt: saved.nextAttributeDecayAt }),
    decayCount: saved.decayCount,
    progressionLocked,
    dead,
  };
}

function isWishEffectEligible(
  effect: EffectDefinition | undefined,
  race: RaceDefinition,
): effect is EffectDefinition {
  const config = configFor(race);
  return Boolean(
    config &&
    effect &&
    config.effectFamilies.includes(family(effect) ?? '') &&
    isExecutableStatus(effect),
  );
}

function itemValue(
  itemId: string,
  race: RaceDefinition,
  content: Pick<ContentCatalog, 'shops'>,
): number {
  const currency = configFor(race)?.itemValueCurrency;
  if (!currency) return 0;
  return [...content.shops.values()].reduce(
    (maximum, shop) =>
      Math.max(
        maximum,
        ...shop.entries
          .filter((entry) => entry.itemId === itemId && entry.currency === currency)
          .map((entry) => entry.price),
      ),
    0,
  );
}

function consumeSacrifice(
  character: Character,
  sacrifice: WishSacrifice,
  race: RaceDefinition,
  content: Pick<ContentCatalog, 'items' | 'shops'>,
  previous: SavedWishState,
): Character {
  if (sacrifice.type === 'item') {
    const item = content.items.get(sacrifice.itemId);
    const quantity = character.inventory[sacrifice.itemId] ?? 0;
    if (!item || !Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error(`Sacrificial item is not in inventory: ${sacrifice.itemId}.`);
    }
    if (equippedItemIds(character).has(sacrifice.itemId)) {
      throw new Error('Equipped items cannot be sacrificed.');
    }
    const config = configFor(race)!;
    if (itemValue(sacrifice.itemId, race, content) < config.minimumItemValue) {
      throw new Error('Sacrificial item does not meet the configured value requirement.');
    }
    const inventory = { ...character.inventory };
    if (quantity === 1) delete inventory[sacrifice.itemId];
    else inventory[sacrifice.itemId] = quantity - 1;
    return { ...character, inventory };
  }

  if (sacrifice.type === 'ability') {
    if (!character.abilities.includes(sacrifice.abilityId)) {
      throw new Error(`Sacrificial ability is not known: ${sacrifice.abilityId}.`);
    }
    const nodeLibrary = character.nodeLibrary
      ? {
          ...character.nodeLibrary,
          constructions: character.nodeLibrary.constructions.filter(
            (construction) => construction.id !== sacrifice.abilityId,
          ),
          actionPriority: character.nodeLibrary.actionPriority?.filter(
            (constructionId) => constructionId !== sacrifice.abilityId,
          ),
        }
      : undefined;
    return {
      ...character,
      abilities: character.abilities.filter((id) => id !== sacrifice.abilityId),
      ...(nodeLibrary ? { nodeLibrary } : {}),
    };
  }

  const memory = sacrifice.memory.trim();
  if (!memory) throw new Error('A sacrificed memory must be named.');
  if (
    previous.wishes.some(
      ({ sacrifice: previousSacrifice }) =>
        previousSacrifice.type === 'memory' &&
        previousSacrifice.memory.trim().toLocaleLowerCase() === memory.toLocaleLowerCase(),
    )
  ) {
    throw new Error('This memory has already been sacrificed.');
  }
  return character;
}

export function grantSacrificialWish(
  character: Character,
  race: RaceDefinition,
  content: Pick<ContentCatalog, 'effects' | 'items' | 'shops'>,
  input: { effectId: string; sacrifice: WishSacrifice },
  now: number,
): Character {
  validateNow(now);
  const config = configFor(race);
  if (!config) throw new Error(`Race ${race.id} has no sacrificial wish mechanic.`);
  if (character.raceId !== race.id)
    throw new Error('A character can only make their own race wish.');
  if (isCharacterDead(character)) throw new Error('A dead character cannot make a wish.');

  const previous = savedState(character);
  if (previous.wingsUsed >= config.wingCount) {
    throw new Error('All sacrificial wishes have already been made.');
  }
  if (previous.wishes.some(({ effectId }) => effectId === input.effectId)) {
    throw new Error('This effect has already been granted by a wish.');
  }
  const effect = content.effects.get(input.effectId);
  if (!isWishEffectEligible(effect, race)) {
    throw new Error(`Effect ${input.effectId} is not an eligible wish effect.`);
  }
  if (getPersistentCombatEffects(character).some(({ id }) => id === effect.id)) {
    throw new Error('This wish effect is already active permanently.');
  }

  let next = consumeSacrifice(character, input.sacrifice, race, content, previous);
  const nextWingsUsed = previous.wingsUsed + 1;
  const finalWish = nextWingsUsed >= config.wingCount;
  const wishes = [
    ...previous.wishes,
    { effectId: effect.id, sacrificedAt: now, sacrifice: structuredClone(input.sacrifice) },
  ];
  const persistentEffect: AppliedCombatEffect = {
    id: effect.id,
    category: family(effect) ?? 'buff',
    potency: 1,
    counter: 0,
    persistent: true,
    source: { kind: 'race', id: race.id },
  };
  const persistentCombatEffects = getPersistentCombatEffects(next).filter(
    (activeEffect) => activeEffect.id !== effect.id,
  );
  persistentCombatEffects.push(persistentEffect);
  const nextDecayAt = finalWish ? now + config.attributeDecayIntervalMs : undefined;
  if (finalWish && !Number.isSafeInteger(nextDecayAt)) {
    throw new Error('Next attribute decay time exceeds the safe integer range.');
  }
  const nextState: SavedWishState = {
    wingsUsed: nextWingsUsed,
    wishes,
    decayCount: previous.decayCount,
    ...(previous.nextAttributeDecayAt === undefined && nextDecayAt === undefined
      ? {}
      : { nextAttributeDecayAt: nextDecayAt ?? previous.nextAttributeDecayAt }),
  };
  next = {
    ...next,
    extensions: {
      ...next.extensions,
      sacrificialWishes: nextState,
      persistentCombatEffects,
      ...(finalWish ? { progressionLocked: true } : {}),
    },
  };
  return next;
}

export function isCharacterProgressionLocked(character: Character): boolean {
  return character.extensions.progressionLocked === true;
}

export function isCharacterDead(character: Character): boolean {
  return character.extensions.characterDead === true || savedState(character).deadAt !== undefined;
}

export function reconcileSacrificialWishes(
  character: Character,
  race: RaceDefinition,
  now: number,
): Character {
  const config = configFor(race);
  if (!config || character.raceId !== race.id) return character;
  validateNow(now);
  const previous = savedState(character);
  if (
    previous.wingsUsed < config.wingCount ||
    previous.deadAt !== undefined ||
    isCharacterDead(character)
  ) {
    return character;
  }
  if (previous.nextAttributeDecayAt === undefined) {
    const nextAttributeDecayAt = now + config.attributeDecayIntervalMs;
    if (!Number.isSafeInteger(nextAttributeDecayAt)) {
      throw new Error('Next attribute decay time exceeds the safe integer range.');
    }
    return {
      ...character,
      extensions: {
        ...character.extensions,
        progressionLocked: true,
        sacrificialWishes: { ...previous, nextAttributeDecayAt },
      },
    };
  }
  if (now < previous.nextAttributeDecayAt) return character;

  const intervalsDue =
    Math.floor((now - previous.nextAttributeDecayAt) / config.attributeDecayIntervalMs) + 1;
  let decayCount = previous.decayCount;
  let appliedIntervals = 0;
  let physical = { ...character.attributes.physical };
  let dead = false;
  while (appliedIntervals < intervalsDue && !dead) {
    physical = Object.fromEntries(
      Object.entries(physical).map(([key, value]) => {
        if (!Number.isSafeInteger(value) || value < 0) {
          throw new Error(`Attribute value is invalid for sacrificial decay: ${key}.`);
        }
        return [key, Math.floor(value * (1 - config.attributeDecayFraction))];
      }),
    ) as Character['attributes']['physical'];
    appliedIntervals += 1;
    decayCount += 1;
    if (!Number.isSafeInteger(decayCount)) {
      throw new Error('Sacrificial attribute decay count exceeds the safe integer range.');
    }
    dead = Object.values(physical).some((value) => value <= 0);
  }
  const nextAttributeDecayAt =
    previous.nextAttributeDecayAt + intervalsDue * config.attributeDecayIntervalMs;
  if (!Number.isSafeInteger(nextAttributeDecayAt)) {
    throw new Error('Next attribute decay time exceeds the safe integer range.');
  }
  const nextState: SavedWishState = {
    ...previous,
    decayCount,
    nextAttributeDecayAt,
    ...(dead ? { deadAt: now } : {}),
  };
  const previousHp = character.extensions.combatHp;
  return {
    ...character,
    attributes: { ...character.attributes, physical },
    extensions: {
      ...character.extensions,
      sacrificialWishes: nextState,
      progressionLocked: true,
      ...(typeof previousHp === 'number'
        ? { combatHp: Math.min(previousHp, physical.vigor * 5) }
        : {}),
      ...(dead ? { characterDead: true, combatHp: 0 } : {}),
    },
  };
}
