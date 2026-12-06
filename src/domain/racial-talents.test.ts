import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import { createRacialTalent, getRacialTalentBonuses, getRacialTalentSlots } from './racial-talents';
import type { Character } from './types';

const content = loadOfficialContent();
const human = content.races.get('human')!;
const character = (level = 1) => ({
  ...createCharacter({ id: 'talented', name: 'Talented', raceId: 'human', classId: 'wanderer' }),
  level,
});

describe('declarative racial talents', () => {
  it('lists configured level milestones and the additional slot for a Prodigy', () => {
    const slots = getRacialTalentSlots(character(), human);
    expect(
      slots.map(({ id, requiredLevel, unlocked, requiresProdigy }) => ({
        id,
        requiredLevel,
        unlocked,
        requiresProdigy,
      })),
    ).toEqual([
      { id: 'human:talent:level-1', requiredLevel: 1, unlocked: true, requiresProdigy: false },
      { id: 'human:talent:level-200', requiredLevel: 200, unlocked: false, requiresProdigy: false },
      { id: 'human:talent:level-500', requiredLevel: 500, unlocked: false, requiresProdigy: false },
      { id: 'human:talent:level-700', requiredLevel: 700, unlocked: false, requiresProdigy: false },
      { id: 'human:talent:prodigy', requiredLevel: 1, unlocked: false, requiresProdigy: true },
    ]);
    const prodigy = {
      ...character(20),
      prodigy: { archetype: 'intellectual' as const, unlockedAtLevel: 20 },
    };
    expect(getRacialTalentSlots(prodigy, human).at(-1)).toMatchObject({
      id: 'human:talent:prodigy',
      unlocked: true,
      requiresProdigy: true,
    });
    expect(getRacialTalentSlots(character(), content.races.get('dwarf')!)).toEqual([]);
  });

  it('omits the optional Prodigy slot when the selected race does not define it', () => {
    const dwarf = { ...character(), raceId: 'dwarf' };
    expect(getRacialTalentSlots(dwarf, content.races.get('dwarf')!)).toEqual([]);

    const humanWithoutExtraSlot = {
      ...human,
      racialMechanics: { ...human.racialMechanics!, prodigyTalentSlot: undefined },
    };
    expect(getRacialTalentSlots(character(700), humanWithoutExtraSlot)).toHaveLength(4);
    expect(getRacialTalentSlots(character(), { ...human, racialMechanics: undefined })).toEqual([]);
  });

  it('creates a unique physical talent that changes the combat attribute bonus', () => {
    const created = createRacialTalent(character(), human, content, {
      slotId: 'human:talent:level-1',
      name: 'Hiperforça de Aria',
      description: 'Força extraordinária após treino intenso.',
      effect: { type: 'attribute_bonus', attributeId: 'physical:strength', amount: 20 },
    });

    expect(created.racialTalents).toEqual([
      {
        id: 'talented:human:talent:level-1',
        slotId: 'human:talent:level-1',
        name: 'Hiperforça de Aria',
        description: 'Força extraordinária após treino intenso.',
        effect: { type: 'attribute_bonus', attributeId: 'physical:strength', amount: 20 },
      },
    ]);
    expect(getRacialTalentBonuses(created).attributeBonuses).toEqual({
      'physical:strength': 20,
    });
    expect(getRacialTalentSlots(created, human)[0]?.selected).toBe(true);
  });

  it('multiplies training and skill experience for authored talents', () => {
    const level500 = character(500);
    const withTraining = createRacialTalent(level500, human, content, {
      slotId: 'human:talent:level-1',
      name: 'Aceleração Cognitiva',
      description: 'Aprende padrões de treino mais depressa.',
      effect: { type: 'training_multiplier', attributeId: 'physical:speed', multiplier: 1.5 },
    });
    const completed = createRacialTalent(withTraining, human, content, {
      slotId: 'human:talent:level-200',
      name: 'Dedução Precisa',
      description: 'Aprende técnicas de precisão ao estudá-las.',
      effect: { type: 'skill_experience_multiplier', skillId: 'archery-skill', multiplier: 2 },
    });

    expect(getRacialTalentBonuses(completed)).toMatchObject({
      trainingMultipliers: { 'physical:speed': 1.5 },
      skillExperienceMultipliers: { 'archery-skill': 2 },
    });
  });

  it('rejects unavailable, duplicated, invalid, and cross-race talent choices', () => {
    const level1 = character();
    const input = {
      slotId: 'human:talent:level-200',
      name: 'Bloqueado',
      description: 'Ainda não foi alcançado.',
      effect: { type: 'attribute_bonus' as const, attributeId: 'physical:strength', amount: 1 },
    };
    expect(() => createRacialTalent(level1, human, content, input)).toThrow('level 200');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:prodigy',
      }),
    ).toThrow('requires a Prodigy');
    expect(() => createRacialTalent(level1, content.races.get('dwarf')!, content, input)).toThrow(
      'own race',
    );
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'unknown-slot',
      }),
    ).toThrow('Unknown racial talent slot');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        name: ' ',
        slotId: 'human:talent:level-1',
      }),
    ).toThrow('name and description');
    const claimed = createRacialTalent(level1, human, content, {
      ...input,
      slotId: 'human:talent:level-1',
    });
    expect(() =>
      createRacialTalent(claimed, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        name: 'Outro',
      }),
    ).toThrow('already claimed');
    expect(() =>
      createRacialTalent({ ...claimed, level: 200 }, human, content, {
        ...input,
        slotId: 'human:talent:level-200',
        name: 'bloqueado',
      }),
    ).toThrow('already has a talent named');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: { type: 'attribute_bonus', attributeId: 'physical:strength', amount: 0 },
      }),
    ).toThrow('positive safe integer');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: { type: 'attribute_bonus', attributeId: 'energy:mana', amount: 1 } as never,
      }),
    ).toThrow('Unknown physical talent attribute');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: null as never,
      }),
    ).toThrow('Unsupported racial talent effect');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: { type: 'training_multiplier', attributeId: 'physical:strength', multiplier: 1 },
      }),
    ).toThrow('greater than 1');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'training_multiplier',
          attributeId: 'mental:focus',
          multiplier: 2,
        } as never,
      }),
    ).toThrow('Unknown physical talent attribute');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: { type: 'skill_experience_multiplier', skillId: 'missing-skill', multiplier: 2 },
      }),
    ).toThrow('Unknown skill');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'skill_experience_multiplier',
          skillId: 'mining-skill',
          multiplier: 1,
        } as never,
      }),
    ).toThrow('greater than 1');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: { type: 'unsupported' } as never,
      }),
    ).toThrow('Unsupported racial talent effect');
  });

  it('ignores an unsupported legacy effect while aggregating known bonuses', () => {
    const legacyCharacter = {
      ...character(),
      racialTalents: [
        {
          id: 'legacy-talent',
          slotId: 'legacy-slot',
          name: 'Legacy',
          description: 'Unknown historic effect.',
          effect: { type: 'legacy_effect' },
        },
      ],
    } as unknown as Character;
    expect(getRacialTalentBonuses(legacyCharacter)).toEqual({
      attributeBonuses: {},
      trainingMultipliers: {},
      skillExperienceMultipliers: {},
    });
  });
});
