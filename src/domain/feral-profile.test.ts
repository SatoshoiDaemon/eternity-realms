import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import { createFeralProfile, getFeralProfile, normalizeFeralAnimalGroup } from './feral-profile';
import type { FeralProfile } from './types';

const content = loadOfficialContent();
const race = content.races.get('feral')!;
const profile: FeralProfile = {
  animal: ' Gray Wolf ',
  bodyDescription: 'Powerful jaw and keen hearing',
  bodyAttribute: 'strength',
  bodyBonus: 4,
  abilityName: 'Rending bite',
  abilityDescription: 'A focused natural attack using the wolf’s strength.',
  attackAttribute: 'strength',
  socialMode: 'pack_need',
  intimateCompanionIds: ['player:friend', ' player:friend '],
};

describe('Feral player-authored Animal Side', () => {
  it('persists a normalized build and removes duplicate intimate companion IDs', () => {
    const character = createCharacter({
      id: 'feral-profile',
      name: 'Feral',
      raceId: 'feral',
      classId: 'wanderer',
    });

    const updated = createFeralProfile(character, race, profile);

    expect(updated.feralProfile).toEqual({
      ...profile,
      animal: 'Gray Wolf',
      bodyDescription: 'Powerful jaw and keen hearing',
      abilityName: 'Rending bite',
      abilityDescription: 'A focused natural attack using the wolf’s strength.',
      intimateCompanionIds: ['player:friend'],
    });
    expect(getFeralProfile(updated.feralProfile)).toEqual(updated.feralProfile);
  });

  it('rejects non-Feral characters even when a Feral race definition is passed', () => {
    const human = createCharacter({
      id: 'human-profile',
      name: 'Human',
      raceId: 'human',
      classId: 'wanderer',
    });

    expect(() => createFeralProfile(human, race, profile)).toThrow(
      'Animal Side configuration is available only to Feral characters.',
    );
    expect(() =>
      createFeralProfile({ ...human, raceId: 'feral' }, content.races.get('human')!, profile),
    ).toThrow('Animal Side configuration is available only to Feral characters.');
  });

  it('validates authored descriptions, attributes, modes, and companion identity', () => {
    const character = createCharacter({
      id: 'feral-validation',
      name: 'Feral',
      raceId: 'feral',
      classId: 'wanderer',
    });
    for (const invalid of [
      { ...profile, animal: ' ' },
      { ...profile, abilityDescription: '' },
    ]) {
      expect(() => createFeralProfile(character, race, invalid)).toThrow(
        'Feral animal traits and ability need a name and description.',
      );
    }
    expect(() =>
      createFeralProfile(character, race, { ...profile, bodyAttribute: 'willpower' as never }),
    ).toThrow('Unknown Feral body attribute: willpower.');
    expect(() =>
      createFeralProfile(character, race, { ...profile, bodyBonus: Number.NaN }),
    ).toThrow('Feral body attribute changes must be safe integers.');
    expect(() =>
      createFeralProfile(character, race, { ...profile, attackAttribute: 'vigor' as never }),
    ).toThrow('Unknown Feral attack attribute: vigor.');
    expect(() =>
      createFeralProfile(character, race, { ...profile, socialMode: 'solo' as never }),
    ).toThrow('Unknown Feral social mode: solo.');
    expect(() =>
      createFeralProfile(character, race, { ...profile, intimateCompanionIds: [character.id] }),
    ).toThrow('A Feral character cannot list itself as an intimate companion.');
  });

  it('ignores incomplete profiles from malformed or older save data', () => {
    expect(getFeralProfile(undefined)).toBeUndefined();
    expect(getFeralProfile(null)).toBeUndefined();
    expect(getFeralProfile({ ...profile, bodyBonus: 1.5 })).toBeUndefined();
    expect(getFeralProfile({ ...profile, socialMode: 'unknown' })).toBeUndefined();
    expect(getFeralProfile({ ...profile, intimateCompanionIds: [1] })).toBeUndefined();
  });

  it('normalizes animal-group names without collapsing distinct species', () => {
    expect(normalizeFeralAnimalGroup('  Gray   Wolf  ')).toBe('gray wolf');
    expect(normalizeFeralAnimalGroup('Gray wolf')).toBe(normalizeFeralAnimalGroup(profile.animal));
    expect(normalizeFeralAnimalGroup('Fox')).not.toBe(normalizeFeralAnimalGroup(profile.animal));
  });
});
