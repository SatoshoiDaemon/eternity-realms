import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import { createTestState } from '../test/fixtures';
import {
  canSpeakRacialLanguage,
  canUnderstandRacialLanguage,
  getLearnableAdditionalRacialLanguages,
  hasRacialLanguageCapabilities,
  learnAdditionalRacialLanguage,
} from './racial-languages';

const content = loadOfficialContent();
const baseRace = content.races.get('triton')!;
const triton: RaceDefinition = {
  ...baseRace,
  racialMechanics: {
    ...baseRace.racialMechanics!,
    languageCapabilities: {
      understandsAll: true,
      understands: [],
      understandsExcept: ['language:draconian', 'language:demonic'],
      speaksAll: true,
      speaks: [],
      speaksExcept: ['language:draconian', 'language:demonic'],
      additionalLanguage: { requiredLevel: 100, extensionKey: 'tritonAdditionalLanguage' },
    },
  },
};
const languages = [
  ...content.languages.values(),
  {
    id: 'language:mod-tongue',
    kind: 'language' as const,
    name: 'Língua de mod',
    description: '',
  },
];

describe('racial language capabilities', () => {
  it('supports broad comprehension and speech with explicit exceptions', () => {
    const character = { ...createTestState().character!, raceId: triton.id };

    expect(canUnderstandRacialLanguage(character, triton, 'language:celestial')).toBe(true);
    expect(canSpeakRacialLanguage(character, triton, 'language:celestial')).toBe(true);
    expect(canUnderstandRacialLanguage(character, triton, 'language:mod-tongue')).toBe(true);
    expect(canSpeakRacialLanguage(character, triton, 'language:mod-tongue')).toBe(true);
    expect(canUnderstandRacialLanguage(character, triton, 'language:draconian')).toBe(false);
    expect(canSpeakRacialLanguage(character, triton, 'language:demonic')).toBe(false);
  });

  it('offers one additional unknown language only after its configured level', () => {
    const character = { ...createTestState().character!, raceId: triton.id, level: 99 };

    expect(getLearnableAdditionalRacialLanguages(character, triton, languages)).toEqual([]);
    expect(
      getLearnableAdditionalRacialLanguages({ ...character, level: 100 }, triton, languages).map(
        ({ id }) => id,
      ),
    ).toEqual(['language:draconian', 'language:demonic']);
  });

  it('permanently learns exactly one selected language and grants speech and comprehension', () => {
    const character = { ...createTestState().character!, raceId: triton.id, level: 100 };
    const learned = learnAdditionalRacialLanguage(
      character,
      triton,
      'language:draconian',
      languages,
    );

    expect(learned?.extensions.tritonAdditionalLanguage).toBe('language:draconian');
    expect(canUnderstandRacialLanguage(learned!, triton, 'language:draconian')).toBe(true);
    expect(canSpeakRacialLanguage(learned!, triton, 'language:draconian')).toBe(true);
    expect(canUnderstandRacialLanguage(learned!, triton, 'language:demonic')).toBe(false);
    expect(getLearnableAdditionalRacialLanguages(learned!, triton, languages)).toEqual([]);
    expect(
      learnAdditionalRacialLanguage(learned!, triton, 'language:demonic', languages),
    ).toBeUndefined();
  });

  it('rejects unavailable selections and handles races without language learning', () => {
    const character = { ...createTestState().character!, raceId: triton.id, level: 99 };
    const unconfiguredRace = content.races.get('human')!;
    expect(
      learnAdditionalRacialLanguage(character, triton, 'language:draconian', languages),
    ).toBeUndefined();
    expect(
      learnAdditionalRacialLanguage(
        { ...character, level: 100 },
        triton,
        'language:unknown',
        languages,
      ),
    ).toBeUndefined();
    expect(getLearnableAdditionalRacialLanguages(character, unconfiguredRace, languages)).toEqual(
      [],
    );
    expect(canUnderstandRacialLanguage(character, unconfiguredRace, 'language:celestial')).toBe(
      false,
    );
    expect(canSpeakRacialLanguage(character, unconfiguredRace, 'language:celestial')).toBe(false);
    expect(hasRacialLanguageCapabilities(undefined)).toBe(false);
    expect(hasRacialLanguageCapabilities(triton.racialMechanics?.languageCapabilities)).toBe(true);
  });
});
