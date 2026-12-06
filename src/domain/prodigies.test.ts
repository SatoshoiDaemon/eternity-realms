import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import { claimProdigy, getProdigyBenefits } from './prodigies';

const content = loadOfficialContent();
const prodigySystem = content.systems;
const character = (level = 1) => ({
  ...createCharacter({ id: 'prodigy', name: 'Prodigy', raceId: 'human', classId: 'wanderer' }),
  level,
  extensions: { attributePoints: 8 },
});

describe('declarative Prodigy archetypes', () => {
  it('claims an archetype at its configured level and grants its shared benefits', () => {
    expect(() => claimProdigy(character(), 'intellectual', prodigySystem)).toThrow('level 20');
    const claimed = claimProdigy(character(20), 'intellectual', prodigySystem);
    expect(claimed.prodigy).toEqual({ archetype: 'intellectual', unlockedAtLevel: 20 });
    expect(claimed.extensions.attributePoints).toBe(108);
    expect(getProdigyBenefits(claimed, prodigySystem)).toMatchObject({
      trainingSpeedMultiplier: 2,
      trainingGainMultiplier: 1.2,
      requirementMultiplier: 0.5,
      perceptionSpeedMultiplier: 2,
      skillExperienceMultiplier: 1.5,
    });
  });

  it('applies distinct configured benefits and prevents reselecting an archetype', () => {
    const emitter = claimProdigy(character(20), 'emitter', prodigySystem);
    const physical = claimProdigy(character(20), 'physical', prodigySystem);
    expect(getProdigyBenefits(emitter, prodigySystem).energyCostMultiplier).toBe(0.5);
    expect(getProdigyBenefits(physical, prodigySystem).physicalAttributeMultiplier).toBe(1.2);
    expect(() => claimProdigy(emitter, 'physical', prodigySystem)).toThrow('already been chosen');
    expect(() => claimProdigy(character(20), 'unknown' as never, prodigySystem)).toThrow(
      'Unknown Prodigy archetype',
    );
  });

  it('returns neutral benefits for absent registry data and rejects malformed point totals', () => {
    const noSystems = new Map<string, never>();
    const claimed = {
      ...character(20),
      prodigy: { archetype: 'physical' as const, unlockedAtLevel: 20 },
    };
    expect(getProdigyBenefits(claimed, noSystems)).toMatchObject({
      trainingSpeedMultiplier: 1,
      physicalAttributeMultiplier: 1,
    });
    expect(() => claimProdigy(character(20), 'physical', noSystems)).toThrow('Unknown Prodigy');

    const malformedSystems = new Map([
      [
        'system:prodigies',
        {
          id: 'system:prodigies',
          entries: [
            {
              id: 'archetypes',
              archetypes: [{ id: 'physical', benefits: null }],
              commonBenefits: null,
            },
          ],
        },
      ],
    ]) as never;
    expect(getProdigyBenefits(claimed, malformedSystems)).toMatchObject({
      trainingSpeedMultiplier: 1,
      physicalAttributeMultiplier: 1,
    });
    const zeroTrainingSpeedSystems = new Map([
      [
        'system:prodigies',
        {
          id: 'system:prodigies',
          entries: [
            {
              id: 'archetypes',
              archetypes: [{ id: 'physical', benefits: {} }],
              commonBenefits: { trainingSpeedMultiplier: 0 },
            },
          ],
        },
      ],
    ]) as never;
    expect(getProdigyBenefits(claimed, zeroTrainingSpeedSystems).trainingSpeedMultiplier).toBe(1);

    const invalidPoints = { ...character(20), extensions: { attributePoints: -1 } };
    expect(() => claimProdigy(invalidPoints, 'physical', prodigySystem)).toThrow(
      'non-negative safe integer',
    );
    const overflowingPoints = {
      ...character(20),
      extensions: { attributePoints: Number.MAX_SAFE_INTEGER },
    };
    expect(() => claimProdigy(overflowingPoints, 'physical', prodigySystem)).toThrow(
      'safe integer range',
    );
  });
});
