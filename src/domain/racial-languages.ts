import type { LanguageDefinition, RaceDefinition } from '../content/schema';
import type { Character } from './types';

type LanguageCapabilities = NonNullable<
  NonNullable<RaceDefinition['racialMechanics']>['languageCapabilities']
>;

export function getLearnedAdditionalRacialLanguage(
  character: Character,
  race: RaceDefinition | undefined,
): string | undefined {
  const extensionKey =
    race?.racialMechanics?.languageCapabilities?.additionalLanguage?.extensionKey;
  if (!extensionKey) return undefined;
  const selection = character.extensions[extensionKey];
  return typeof selection === 'string' && selection.length > 0 ? selection : undefined;
}

function canUseRacialLanguage(
  character: Character,
  race: RaceDefinition | undefined,
  languageId: string,
  mode: 'understand' | 'speak',
): boolean {
  const capabilities = race?.racialMechanics?.languageCapabilities;
  if (!capabilities) return false;
  if (getLearnedAdditionalRacialLanguage(character, race) === languageId) return true;

  const explicit = mode === 'understand' ? capabilities.understands : capabilities.speaks;
  if (explicit.includes(languageId)) return true;

  const hasAll = mode === 'understand' ? capabilities.understandsAll : capabilities.speaksAll;
  const exceptions =
    mode === 'understand'
      ? (capabilities.understandsExcept ?? [])
      : (capabilities.speaksExcept ?? []);
  return hasAll === true && !exceptions.includes(languageId);
}

export function canUnderstandRacialLanguage(
  character: Character,
  race: RaceDefinition | undefined,
  languageId: string,
): boolean {
  return canUseRacialLanguage(character, race, languageId, 'understand');
}

export function canSpeakRacialLanguage(
  character: Character,
  race: RaceDefinition | undefined,
  languageId: string,
): boolean {
  return canUseRacialLanguage(character, race, languageId, 'speak');
}

export function getLearnableAdditionalRacialLanguages(
  character: Character,
  race: RaceDefinition | undefined,
  languages: Iterable<LanguageDefinition>,
): LanguageDefinition[] {
  const learning = race?.racialMechanics?.languageCapabilities?.additionalLanguage;
  if (!learning || character.level < learning.requiredLevel) return [];
  if (getLearnedAdditionalRacialLanguage(character, race)) return [];

  return [...languages].filter(
    ({ id }) =>
      !canUnderstandRacialLanguage(character, race, id) ||
      !canSpeakRacialLanguage(character, race, id),
  );
}

export function learnAdditionalRacialLanguage(
  character: Character,
  race: RaceDefinition | undefined,
  languageId: string,
  languages: Iterable<LanguageDefinition>,
): Character | undefined {
  const learning = race?.racialMechanics?.languageCapabilities?.additionalLanguage;
  if (!learning || character.level < learning.requiredLevel) return undefined;
  if (
    !getLearnableAdditionalRacialLanguages(character, race, languages).some(
      ({ id }) => id === languageId,
    )
  ) {
    return undefined;
  }

  return {
    ...character,
    extensions: { ...character.extensions, [learning.extensionKey]: languageId },
  };
}

export function hasRacialLanguageCapabilities(
  capabilities: LanguageCapabilities | undefined,
): capabilities is LanguageCapabilities {
  return capabilities !== undefined;
}
