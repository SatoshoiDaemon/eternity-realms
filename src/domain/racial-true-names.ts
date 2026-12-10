import type { RaceDefinition } from '../content/schema';
import type { Character } from './types';

export const KNOWN_TRUE_NAMES_EXTENSION_KEY = 'knownTrueNames';

export function normalizeTrueName(value: string): string {
  return value.trim().normalize('NFKC').toLocaleLowerCase('pt-BR');
}

export function getKnownTrueNames(character: Pick<Character, 'extensions'>): string[] {
  const saved = character.extensions[KNOWN_TRUE_NAMES_EXTENSION_KEY];
  if (!Array.isArray(saved)) return [];
  const seen = new Set<string>();
  return saved.flatMap((value) => {
    if (typeof value !== 'string') return [];
    const name = value.trim();
    const key = normalizeTrueName(name);
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [name];
  });
}

export function setKnownTrueNames(character: Character, names: string[]): Character {
  const normalized = getKnownTrueNames({
    extensions: { ...character.extensions, [KNOWN_TRUE_NAMES_EXTENSION_KEY]: names },
  });
  const extensions = { ...character.extensions };
  if (normalized.length === 0) {
    delete extensions[KNOWN_TRUE_NAMES_EXTENSION_KEY];
  } else {
    extensions[KNOWN_TRUE_NAMES_EXTENSION_KEY] = normalized;
  }
  return { ...character, extensions };
}

export function getCharacterTrueName(
  character: Pick<Character, 'raceId' | 'extensions'>,
  race: RaceDefinition,
): string | undefined {
  const identity = race.racialMechanics?.trueNameIdentity;
  if (!identity || character.raceId !== race.id) return undefined;
  const value = character.extensions[identity.extensionKey];
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  return name || undefined;
}

export function setCharacterTrueName(
  character: Character,
  race: RaceDefinition,
  value: string,
): Character {
  const identity = race.racialMechanics?.trueNameIdentity;
  if (!identity) throw new Error('Race does not declare a true-name identity.');
  if (character.raceId !== race.id) {
    throw new Error('True-name identity only applies to its declared race.');
  }
  const extensions: Record<string, unknown> = { ...character.extensions };
  const name = value.trim();
  if (name) extensions[identity.extensionKey] = name;
  else delete extensions[identity.extensionKey];
  return { ...character, extensions };
}
