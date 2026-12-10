import type { EnergyDefinition, RaceDefinition, SystemDefinition } from '../content/schema';
import { getAvailableEnergyTechniques, type EnergyTechnique } from './energy-progression';
import type { Character } from './types';

const DAY_MS = 86_400_000;
const LEARNED_TECHNIQUES_EXTENSION = 'learnedEnergyTechniqueIds';
const LIBRARY_USES_EXTENSION = 'racialTechniqueLibraryUses';

type LibraryConfig = NonNullable<
  NonNullable<RaceDefinition['racialMechanics']>['techniqueLibrary']
>;

export type TechniqueLibraryInactiveReason =
  'character-race' | 'energy-path' | 'energy-definition' | 'racial-element' | 'unowned-element';

export interface RacialTechniqueLibraryStatus {
  config: LibraryConfig;
  active: boolean;
  reason?: TechniqueLibraryInactiveReason;
  selectedElement?: string;
  weekStart: string;
  usedThisWeek: number;
  weeklyLimit: number;
  remainingUses: number;
  learnedTechniqueIds: string[];
  learnableTechniques: EnergyTechnique[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is string => typeof entry === 'string'))];
}

function utcWeekStart(now: number): string {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    throw new Error('Technique library time must be a valid non-negative epoch timestamp.');
  }
  const date = new Date(now);
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(dayStart - daysSinceMonday * DAY_MS).toISOString().slice(0, 10);
}

function usedCount(character: Character, libraryId: string, weekStart: string): number {
  const saved = character.extensions[LIBRARY_USES_EXTENSION];
  if (!isRecord(saved)) return 0;
  const use = saved[libraryId];
  if (!isRecord(use) || use.weekStart !== weekStart) return 0;
  return Number.isSafeInteger(use.used) && Number(use.used) >= 0 ? Number(use.used) : 0;
}

function inactiveReason(
  character: Character,
  race: RaceDefinition,
  definition: EnergyDefinition | undefined,
  config: LibraryConfig,
): TechniqueLibraryInactiveReason | undefined {
  if (race.id !== character.raceId) return 'character-race';
  if (character.energy.affinity !== config.energyPath) return 'energy-path';
  if (!definition || definition.id !== `energy:${config.energyPath}`) return 'energy-definition';
  if (config.selectedElementPath === 'racialElement') {
    if (!character.racialElement) return 'racial-element';
    if (!(character.energy.affinities ?? []).includes(character.racialElement)) {
      return 'unowned-element';
    }
  }
  return undefined;
}

export function getRacialTechniqueLibraryStatus(
  character: Character,
  race: RaceDefinition,
  definition: EnergyDefinition | undefined,
  now: number,
  systems: Map<string, SystemDefinition> = new Map(),
  unaffiliatedDefinition?: EnergyDefinition,
): RacialTechniqueLibraryStatus | undefined {
  const config = race.racialMechanics?.techniqueLibrary;
  if (!config) return undefined;
  const weekStart = utcWeekStart(now);
  const usedThisWeek = usedCount(character, config.id, weekStart);
  const learnedTechniqueIds = stringIds(character.extensions[LEARNED_TECHNIQUES_EXTENSION]);
  const reason = inactiveReason(character, race, definition, config);
  const active = reason === undefined;
  const selectedElement =
    config.selectedElementPath === 'racialElement' ? character.racialElement : undefined;
  const learnableTechniques =
    active && definition
      ? getAvailableEnergyTechniques(character, definition, systems, unaffiliatedDefinition, {
          bypassMasteryRequirements: config.bypassMasteryRequirements,
        }).filter(
          (technique) =>
            !learnedTechniqueIds.includes(technique.id) &&
            (selectedElement === undefined ||
              technique.requiredAffinities.includes(selectedElement)),
        )
      : [];
  return {
    config,
    active,
    ...(reason ? { reason } : {}),
    ...(selectedElement ? { selectedElement } : {}),
    weekStart,
    usedThisWeek,
    weeklyLimit: config.weeklyLimit,
    remainingUses: Math.max(0, config.weeklyLimit - usedThisWeek),
    learnedTechniqueIds,
    learnableTechniques,
  };
}

export function learnRacialTechnique(
  character: Character,
  race: RaceDefinition,
  definition: EnergyDefinition | undefined,
  techniqueId: string,
  now: number,
  systems: Map<string, SystemDefinition> = new Map(),
  unaffiliatedDefinition?: EnergyDefinition,
): Character {
  const status = getRacialTechniqueLibraryStatus(
    character,
    race,
    definition,
    now,
    systems,
    unaffiliatedDefinition,
  );
  if (!status) throw new Error('This race has no declared technique library.');
  if (status.reason === 'character-race')
    throw new Error('The character race does not match this library.');
  if (status.reason === 'energy-path') throw new Error('The required energy path is not active.');
  if (status.reason === 'energy-definition')
    throw new Error('The required energy registry is unavailable.');
  if (status.reason === 'racial-element')
    throw new Error('Select a racial element before using the library.');
  if (status.reason === 'unowned-element')
    throw new Error('The selected racial element is not a known affinity.');
  if (status.remainingUses <= 0)
    throw new Error('The weekly limit for this technique library has been reached.');
  if (status.learnedTechniqueIds.includes(techniqueId)) {
    throw new Error(`Energy technique is already learned: ${techniqueId}.`);
  }
  if (!status.learnableTechniques.some(({ id }) => id === techniqueId)) {
    throw new Error(`Energy technique is not eligible for this library: ${techniqueId}.`);
  }

  const learnedEnergyTechniqueIds = [...status.learnedTechniqueIds, techniqueId];
  const savedUses = character.extensions[LIBRARY_USES_EXTENSION];
  const useMap = isRecord(savedUses) ? savedUses : {};
  return {
    ...character,
    extensions: {
      ...character.extensions,
      [LEARNED_TECHNIQUES_EXTENSION]: learnedEnergyTechniqueIds,
      [LIBRARY_USES_EXTENSION]: {
        ...useMap,
        [status.config.id]: {
          weekStart: status.weekStart,
          used: status.usedThisWeek + 1,
        },
      },
    },
  };
}
