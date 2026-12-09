import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

function teleportConfig(race: RaceDefinition) {
  return race.racialMechanics?.globalTeleport;
}

function savedMasks(character: Character): string[] {
  const masks = character.extensions.racialTeleportMasks;
  return Array.isArray(masks)
    ? [
        ...new Set(
          masks.filter(
            (regionId): regionId is string => typeof regionId === 'string' && !!regionId.trim(),
          ),
        ),
      ]
    : [];
}

function savedCooldowns(character: Character): Record<string, unknown> {
  const cooldowns = character.extensions.racialTeleportMaskCooldowns;
  return typeof cooldowns === 'object' && cooldowns !== null && !Array.isArray(cooldowns)
    ? (cooldowns as Record<string, unknown>)
    : {};
}

function validateNow(now: number): void {
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new Error('Racial teleport time must be a non-negative safe integer.');
  }
}

function assertRace(character: Character, race: RaceDefinition) {
  if (race.id !== character.raceId) {
    throw new Error('A character can only use teleport masks declared by their own race.');
  }
  const config = teleportConfig(race);
  if (!config) throw new Error(`Race ${race.id} has no global teleport mechanic.`);
  return config;
}

export function getRacialTeleportMaskCooldownUntil(
  character: Character,
  race: RaceDefinition,
  regionId: string,
): number | undefined {
  if (race.id !== character.raceId || !teleportConfig(race)) return undefined;
  const cooldownUntil = savedCooldowns(character)[regionId];
  return typeof cooldownUntil === 'number' &&
    Number.isSafeInteger(cooldownUntil) &&
    cooldownUntil > 0
    ? cooldownUntil
    : undefined;
}

export function getActiveRacialTeleportMasks(
  character: Character,
  race: RaceDefinition,
  now: number,
): string[] {
  validateNow(now);
  const config = teleportConfig(race);
  if (race.id !== character.raceId || !config || character.level < config.requiredLevel) return [];
  return savedMasks(character).filter((regionId) => {
    const cooldownUntil = getRacialTeleportMaskCooldownUntil(character, race, regionId);
    return cooldownUntil === undefined || cooldownUntil <= now;
  });
}

export function markRacialTeleportDestination(
  character: Character,
  race: RaceDefinition,
  regionId: string,
  regionIds: ReadonlySet<string>,
  now: number,
): Character {
  validateNow(now);
  const config = assertRace(character, race);
  if (character.level < config.requiredLevel) {
    throw new Error(`Global teleport requires level ${config.requiredLevel}.`);
  }
  if (!regionIds.has(regionId)) throw new Error(`Unknown teleport destination: ${regionId}.`);
  const cooldownUntil = getRacialTeleportMaskCooldownUntil(character, race, regionId);
  if (cooldownUntil !== undefined && cooldownUntil > now) {
    throw new Error(`Teleport destination ${regionId} is unavailable until ${cooldownUntil}.`);
  }
  if (getActiveRacialTeleportMasks(character, race, now).includes(regionId)) {
    throw new Error(`Teleport destination ${regionId} already has an active mask.`);
  }
  const quantity = character.inventory[config.maskItemId] ?? 0;
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error(`A teleport mask item is required: ${config.maskItemId}.`);
  }
  const inventory = { ...character.inventory };
  if (quantity === 1) delete inventory[config.maskItemId];
  else inventory[config.maskItemId] = quantity - 1;
  return {
    ...character,
    inventory,
    extensions: {
      ...character.extensions,
      racialTeleportMasks: [...getActiveRacialTeleportMasks(character, race, now), regionId],
    },
  };
}

export function consumeRacialTeleportDestinationMask(
  character: Character,
  race: RaceDefinition,
  regionId: string,
  now: number,
): Character {
  validateNow(now);
  const config = assertRace(character, race);
  const masks = getActiveRacialTeleportMasks(character, race, now);
  if (!masks.includes(regionId)) {
    throw new Error(`No active teleport mask is set for destination ${regionId}.`);
  }
  const cooldownUntil = now + config.cooldownMs;
  if (!Number.isSafeInteger(cooldownUntil)) {
    throw new Error('Racial teleport cooldown exceeds the safe integer range.');
  }
  return {
    ...character,
    extensions: {
      ...character.extensions,
      racialTeleportMasks: masks.filter((savedRegionId) => savedRegionId !== regionId),
      racialTeleportMaskCooldowns: {
        ...savedCooldowns(character),
        [regionId]: cooldownUntil,
      },
    },
  };
}
