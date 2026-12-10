import type { ContentCatalog } from '../content/registry';
import type { DomainEvent, GameState } from './types';
import { getInstalledImplantStatModifiers } from './implants';
import { getSkillEffectBonus } from './skill-effects';
import { isEnergyResourceAvailable } from './energy-rules';
import { satisfyRacialNeed } from './racial-needs';
import { isCharacterDead } from './sacrificial-wishes';
import { getPersistentCombatEffects } from './persistent-combat-effects';

const WORLD_DAY_MS = 86_400_000;

function validateNow(now: number): void {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    throw new Error('Item use time must be a valid non-negative epoch timestamp.');
  }
}

function resourceMaximum(character: NonNullable<GameState['character']>, resource: string): number {
  if (!isEnergyResourceAvailable(character.energy.affinity, resource)) return 0;
  if (resource === 'mana') return (character.attributes.energetic.mana ?? 0) * 10;
  if (resource === 'aura') return character.attributes.energetic.chi ?? 0;
  const value = character.extensions.resourceMaxima;
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const maximum = (value as Record<string, unknown>)[resource];
    if (typeof maximum === 'number' && Number.isSafeInteger(maximum) && maximum >= 0) {
      return maximum;
    }
  }
  return 0;
}

export function consumeItem(
  state: GameState,
  content: ContentCatalog,
  itemId: string,
  useId: string,
  now: number,
): GameState {
  validateNow(now);
  if (!useId.trim()) throw new Error('Item use id cannot be empty.');
  const eventId = `${useId}:item.consumed`;
  if (
    state.processedEventIds.includes(eventId) ||
    state.events.some((event) => event.id === eventId)
  ) {
    return state;
  }
  if (!state.character) throw new Error('A character is required to use items.');
  if (isCharacterDead(state.character)) {
    throw new Error('A dead character cannot use items.');
  }
  const item = content.items.get(itemId);
  if (!item) throw new Error(`Unknown item: ${itemId}.`);
  if (!item.consumable) throw new Error(`Item cannot be consumed: ${itemId}.`);
  const quantity = state.character.inventory[itemId] ?? 0;
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error(`Item is not in inventory: ${itemId}.`);
  }

  let character = state.character;
  const secondaryEvents: DomainEvent[] = [];
  const implantMultiplier = getInstalledImplantStatModifiers(
    character,
    content.systems,
  ).consumableMultiplier;
  const alchemyBonus = getSkillEffectBonus(
    character,
    content.skills.get('alchemy-skill'),
    'consumable_effect_bonus_percent',
  );
  const positiveEffectMultiplier = implantMultiplier * (1 + alchemyBonus);
  if (item.consumable.effect === 'heal') {
    const maximum = character.attributes.physical.vigor * 5;
    const currentValue = character.extensions.combatHp;
    const current = typeof currentValue === 'number' ? currentValue : maximum;
    if (
      !Number.isSafeInteger(maximum) ||
      maximum <= 0 ||
      !Number.isSafeInteger(current) ||
      current < 0 ||
      current > maximum
    ) {
      throw new Error('Character HP state is invalid.');
    }
    if (current >= maximum) throw new Error('Character has no missing HP.');
    const restored = Math.min(
      Math.floor(
        item.consumable.amount *
          positiveEffectMultiplier *
          (content.races.get(character.raceId)?.racialMechanics?.outOfCombatHealingMultiplier ?? 1),
      ),
      maximum - current,
    );
    const total = current + restored;
    character = {
      ...character,
      extensions: { ...character.extensions, combatHp: total },
    };
    secondaryEvents.push({
      id: `${useId}:resource.restored:hp`,
      type: 'resource.restored',
      occurredAt: now,
      resource: 'hp',
      amount: restored,
    });
  } else if (item.consumable.effect === 'satisfy-racial-need') {
    const race = content.races.get(character.raceId);
    if (!race) throw new Error(`Unknown character race: ${character.raceId}.`);
    character = satisfyRacialNeed(character, race, item.consumable.needId, itemId, now);
    secondaryEvents.push({
      id: `${useId}:racial.need.satisfied`,
      type: 'racial.need.satisfied',
      occurredAt: now,
      needId: item.consumable.needId,
    });
  } else if (item.consumable.effect === 'remove-statuses') {
    const { statusIds } = item.consumable;
    const removableIds = new Set(
      getPersistentCombatEffects(character)
        .filter(({ id }) => statusIds.includes(id))
        .map(({ id }) => id),
    );
    if (!removableIds.size) throw new Error('No matching persistent status to remove.');
    const savedEffects = character.extensions.persistentCombatEffects;
    // A nonempty set came from getPersistentCombatEffects above, which only reads arrays.
    const persistentCombatEffects = (savedEffects as unknown[]).filter((effect) => {
      if (typeof effect !== 'object' || effect === null || !('id' in effect)) return true;
      return !(
        'persistent' in effect &&
        effect.persistent === true &&
        typeof effect.id === 'string' &&
        removableIds.has(effect.id)
      );
    });
    character = {
      ...character,
      extensions: { ...character.extensions, persistentCombatEffects },
    };
    secondaryEvents.push(
      ...[...removableIds].map((statusId) => ({
        id: `${useId}:status.removed:${statusId}`,
        type: 'status.removed' as const,
        occurredAt: now,
        statusId,
        sourceItemId: itemId,
      })),
    );
  } else if (item.consumable.effect === 'grant-status') {
    const consumable = item.consumable;
    const status = content.effects.get(consumable.statusId);
    if (!status) throw new Error(`Unknown status effect: ${consumable.statusId}.`);
    const family = status.payload.family;
    if (status.payload.system !== 'status-effect' || typeof family !== 'string' || !family.trim()) {
      throw new Error(`Consumable references a non-status effect: ${consumable.statusId}.`);
    }
    const dayEnd = (Math.floor(now / WORLD_DAY_MS) + 1) * WORLD_DAY_MS;
    const existing = getPersistentCombatEffects(character, now).find(
      (effect) => effect.id === consumable.statusId,
    );
    const existingPotency = existing?.potency ?? 1;
    const incomingPotency = consumable.potency ?? 1;
    const potency = Math.max(
      1,
      existingPotency === 0 ? 1 : existingPotency,
      incomingPotency === 0 ? 1 : incomingPotency,
    );
    const existingExpiry = existing?.expiresAtWorldTime;
    const expiresAtWorldTime =
      existingExpiry !== undefined && existingExpiry > dayEnd ? existingExpiry : dayEnd;
    const nextEffect = {
      ...(existing ?? {}),
      id: consumable.statusId,
      category: family,
      potency,
      counter: 1,
      persistent: true,
      expiresAtWorldTime,
      source: { kind: 'item' as const, id: itemId },
    };
    const savedEffects = character.extensions.persistentCombatEffects;
    const persistentCombatEffects = Array.isArray(savedEffects) ? [...savedEffects] : [];
    const existingIndex = persistentCombatEffects.findIndex(
      (effect) =>
        typeof effect === 'object' &&
        effect !== null &&
        'id' in effect &&
        effect.id === consumable.statusId &&
        'persistent' in effect &&
        effect.persistent === true,
    );
    if (existingIndex >= 0) persistentCombatEffects[existingIndex] = nextEffect;
    else persistentCombatEffects.push(nextEffect);
    character = {
      ...character,
      extensions: { ...character.extensions, persistentCombatEffects },
    };
    secondaryEvents.push({
      id: `${useId}:status.applied:${consumable.statusId}`,
      type: 'status.applied',
      occurredAt: now,
      statusId: consumable.statusId,
      sourceItemId: itemId,
    });
  } else {
    const maximum = resourceMaximum(character, item.consumable.resource);
    const current = character.energy.reserves[item.consumable.resource] ?? 0;
    if (!Number.isSafeInteger(maximum) || maximum <= 0) {
      throw new Error(`Character has no ${item.consumable.resource} capacity.`);
    }
    if (!Number.isSafeInteger(current) || current < 0 || current > maximum) {
      throw new Error(`Character ${item.consumable.resource} state is invalid.`);
    }
    if (current >= maximum)
      throw new Error(`Character has no missing ${item.consumable.resource}.`);
    const restored = Math.min(
      Math.floor(item.consumable.amount * positiveEffectMultiplier),
      maximum - current,
    );
    const total = current + restored;
    character = {
      ...character,
      energy: {
        ...character.energy,
        reserves: { ...character.energy.reserves, [item.consumable.resource]: total },
      },
    };
    secondaryEvents.push({
      id: `${useId}:resource.restored:${item.consumable.resource}`,
      type: 'resource.restored',
      occurredAt: now,
      resource: item.consumable.resource,
      amount: restored,
    });
  }

  character = {
    ...character,
    inventory: { ...character.inventory, [itemId]: quantity - 1 },
  };
  const events: DomainEvent[] = [
    { id: eventId, type: 'item.consumed', occurredAt: now, itemId, quantity: 1 },
    ...secondaryEvents,
  ];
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

export function digestOrganicMaterial(
  state: GameState,
  content: ContentCatalog,
  itemId: string,
  useId: string,
  now: number,
): GameState {
  validateNow(now);
  if (!useId.trim()) throw new Error('Item use id cannot be empty.');
  const eventId = `${useId}:item.consumed`;
  if (
    state.processedEventIds.includes(eventId) ||
    state.events.some((event) => event.id === eventId)
  ) {
    return state;
  }
  if (!state.character) throw new Error('A character is required to digest organic material.');
  if (isCharacterDead(state.character)) {
    throw new Error('A dead character cannot digest organic material.');
  }
  const character = state.character;
  const race = content.races.get(character.raceId);
  const digestion = race?.racialMechanics?.organicDigestion;
  if (!digestion) throw new Error('This character cannot digest organic material.');
  const item = content.items.get(itemId);
  if (!item) throw new Error(`Unknown item: ${itemId}.`);
  if (!item.properties?.includes(digestion.itemProperty)) {
    throw new Error(`Item has no digestible organic material: ${itemId}.`);
  }
  const quantity = character.inventory[itemId] ?? 0;
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error(`Item is not in inventory: ${itemId}.`);
  }

  const maximum = character.attributes.physical.vigor * 5;
  const currentValue = character.extensions.combatHp;
  const current = typeof currentValue === 'number' ? currentValue : maximum;
  if (
    !Number.isSafeInteger(maximum) ||
    maximum <= 0 ||
    !Number.isSafeInteger(current) ||
    current < 0 ||
    current > maximum
  ) {
    throw new Error('Character HP state is invalid.');
  }
  if (current >= maximum) throw new Error('Character has no missing HP.');

  const restored = Math.min(digestion.hpPerItem, maximum - current);
  const events: DomainEvent[] = [
    { id: eventId, type: 'item.consumed', occurredAt: now, itemId, quantity: 1 },
    {
      id: `${useId}:resource.restored:hp`,
      type: 'resource.restored',
      occurredAt: now,
      resource: 'hp',
      amount: restored,
    },
  ];
  const processed = new Set(state.processedEventIds);
  const accepted = events.filter((event) => {
    if (processed.has(event.id)) return false;
    processed.add(event.id);
    return true;
  });
  return {
    ...state,
    character: {
      ...character,
      extensions: { ...character.extensions, combatHp: current + restored },
      inventory: { ...character.inventory, [itemId]: quantity - 1 },
    },
    events: [...state.events, ...accepted],
    processedEventIds: [...state.processedEventIds, ...accepted.map((event) => event.id)],
  };
}
