import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

type RacialActionContent = Pick<RaceDefinition, 'id' | 'combatActions'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getRacialCombatActionPriority(
  character: Character,
  race: RacialActionContent,
): string[] {
  const actions = race.combatActions ?? [];
  const allowed = new Set(actions.map(({ id }) => id));
  const preferences = character.extensions.racialCombatActionPriority;
  const saved = isRecord(preferences) ? preferences[race.id] : undefined;
  const seen = new Set<string>();
  const priority: string[] = [];
  if (Array.isArray(saved)) {
    for (const id of saved) {
      if (typeof id !== 'string' || !allowed.has(id) || seen.has(id)) continue;
      seen.add(id);
      priority.push(id);
    }
  }
  for (const { id } of actions) {
    if (seen.has(id)) continue;
    seen.add(id);
    priority.push(id);
  }
  return priority;
}

export function moveRacialCombatActionPriority(
  character: Character,
  race: RacialActionContent,
  actionId: string,
  direction: -1 | 1,
): Character {
  const priority = getRacialCombatActionPriority(character, race);
  const currentIndex = priority.indexOf(actionId);
  const nextIndex = currentIndex + direction;
  if (currentIndex < 0 || nextIndex < 0 || nextIndex >= priority.length) return character;

  const reordered = [...priority];
  [reordered[currentIndex], reordered[nextIndex]] = [
    reordered[nextIndex]!,
    reordered[currentIndex]!,
  ];
  const value = character.extensions.racialCombatActionPriority;
  const preferences = isRecord(value) ? value : {};
  return {
    ...character,
    extensions: {
      ...character.extensions,
      racialCombatActionPriority: { ...preferences, [race.id]: reordered },
    },
  };
}
