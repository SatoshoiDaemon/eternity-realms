import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import {
  getCharacterTrueName,
  getKnownTrueNames,
  normalizeTrueName,
  setCharacterTrueName,
  setKnownTrueNames,
} from './racial-true-names';

const content = loadOfficialContent();
const kitsune = content.races.get('kitsune')!;
const character = (raceId = 'kitsune') =>
  createCharacter({ id: 'true-name-test', name: 'Tsukiko', raceId, classId: 'wanderer' });

describe('racial true names', () => {
  it('stores and reads the identity only for a race that declares the trait', () => {
    const saved = setCharacterTrueName(character(), kitsune, '  Tsukiko  ');

    expect(getCharacterTrueName(saved, kitsune)).toBe('Tsukiko');
    expect(
      getCharacterTrueName({ ...saved, extensions: { kitsuneTrueName: '   ' } }, kitsune),
    ).toBeUndefined();
    expect(getCharacterTrueName({ ...saved, raceId: 'human' }, kitsune)).toBeUndefined();
    expect(setCharacterTrueName(saved, kitsune, '   ').extensions).not.toHaveProperty(
      kitsune.racialMechanics!.trueNameIdentity!.extensionKey,
    );
    expect(() => setCharacterTrueName(character('human'), kitsune, 'Tsukiko')).toThrow(
      'only applies to its declared race',
    );
    const raceWithoutIdentity = structuredClone(kitsune);
    delete raceWithoutIdentity.racialMechanics?.trueNameIdentity;
    expect(() => setCharacterTrueName(saved, raceWithoutIdentity, 'Tsukiko')).toThrow(
      'does not declare a true-name identity',
    );
  });

  it('normalizes recorded knowledge while retaining a readable display spelling', () => {
    const saved = setKnownTrueNames(character(), [' Sora ', 'sora', '', ' Tsukiko', 7 as never]);

    expect(getKnownTrueNames(saved)).toEqual(['Sora', 'Tsukiko']);
    expect(normalizeTrueName('  TSÚKIKO  ')).toBe('tsúkiko');
    expect(getKnownTrueNames({ ...saved, extensions: { knownTrueNames: 'Sora' } })).toEqual([]);
    expect(setKnownTrueNames(saved, []).extensions).not.toHaveProperty('knownTrueNames');
  });
});
