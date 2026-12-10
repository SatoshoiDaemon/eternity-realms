import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from './model';
import {
  createRacialTalent,
  getRacialTalentBonuses,
  getRacialTalentCombatActions,
  getRacialTalentSlots,
} from './racial-talents';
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

  it('authors an automatic talent action with a selected target and a real status effect', () => {
    const created = createRacialTalent(character(), human, content, {
      slotId: 'human:talent:level-1',
      name: 'Golpe de Impacto',
      description: 'Um golpe automático que pode atordoar o inimigo mais frágil.',
      effect: {
        type: 'combat_action',
        action: {
          kind: 'attack',
          target: 'lowest_enemy_hp',
          amount: 45,
          status: { id: 'core:stun', category: 'control', potency: 1, counter: 2 },
        },
      },
    });

    expect(created.racialTalents?.[0]?.effect).toEqual({
      type: 'combat_action',
      action: {
        kind: 'attack',
        target: 'lowest_enemy_hp',
        amount: 45,
        status: { id: 'core:stun', category: 'control', potency: 1, counter: 2 },
      },
    });
    expect(getRacialTalentBonuses(created)).toEqual({
      attributeBonuses: {},
      trainingMultipliers: {},
      skillExperienceMultipliers: {},
    });
  });

  it('projects authored attacks, magic, and healing into combat actions', () => {
    expect(getRacialTalentCombatActions(character(), { accuracy: 0.8, intervalMs: 900 })).toEqual(
      [],
    );
    let created = createRacialTalent(character(700), human, content, {
      slotId: 'human:talent:level-1',
      name: 'Memória Marcial',
      description: 'Um talento passivo junto das ações ativas.',
      effect: { type: 'attribute_bonus', attributeId: 'physical:strength', amount: 1 },
    });
    created = createRacialTalent(created, human, content, {
      slotId: 'human:talent:level-200',
      name: 'Ataque Preciso',
      description: 'Ataca o alvo atual.',
      effect: {
        type: 'combat_action',
        action: { kind: 'attack', target: 'enemy', amount: 20 },
      },
    });
    created = createRacialTalent(created, human, content, {
      slotId: 'human:talent:level-500',
      name: 'Lança Ígnea',
      description: 'Atinge o inimigo com fogo.',
      effect: {
        type: 'combat_action',
        action: {
          kind: 'magic',
          target: 'lowest_enemy_hp',
          amount: 30,
          status: { id: 'core:burn', category: 'dot', potency: 2, counter: 3 },
        },
      },
    });
    created = createRacialTalent(created, human, content, {
      slotId: 'human:talent:level-700',
      name: 'Socorro Rápido',
      description: 'Recupera o aliado com menos HP.',
      effect: {
        type: 'combat_action',
        action: { kind: 'heal', target: 'lowest_ally_hp', amount: 40 },
      },
    });

    expect(getRacialTalentCombatActions(created, { accuracy: 0.8, intervalMs: 900 })).toMatchObject(
      [
        {
          id: 'racial-talent:talented:human:talent:level-200',
          kind: 'attack',
          target: 'enemy',
          damage: { amount: 20, channel: 'physical' },
          intervalMs: 900,
          accuracy: 0.8,
        },
        {
          id: 'racial-talent:talented:human:talent:level-500',
          kind: 'magic',
          target: 'lowest_enemy_hp',
          damage: { amount: 30, channel: 'magical' },
          effects: [expect.objectContaining({ id: 'core:burn', category: 'dot', potency: 2 })],
        },
        {
          id: 'racial-talent:talented:human:talent:level-700',
          kind: 'heal',
          target: 'lowest_ally_hp',
          healing: 40,
        },
      ],
    );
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
        effect: {
          type: 'combat_action',
          action: { kind: 'unsupported', target: 'enemy', amount: 1 },
        } as never,
      }),
    ).toThrow('Unsupported racial talent action kind');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: { type: 'combat_action', action: null } as never,
      }),
    ).toThrow('Unsupported racial talent action kind');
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
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'combat_action',
          action: { kind: 'attack', target: 'self', amount: 1 },
        } as never,
      }),
    ).toThrow('target must be an enemy');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'combat_action',
          action: { kind: 'heal', target: 'enemy', amount: 1 },
        } as never,
      }),
    ).toThrow('target must be an ally');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'combat_action',
          action: { kind: 'magic', target: 'enemy', amount: 0 },
        } as never,
      }),
    ).toThrow('positive safe integer');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'combat_action',
          action: {
            kind: 'magic',
            target: 'enemy',
            amount: 2,
            status: { id: 'core:stun', category: 'debuff', potency: 1, counter: 1 },
          },
        } as never,
      }),
    ).toThrow('Status category does not match');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'combat_action',
          action: {
            kind: 'attack',
            target: 'enemy',
            amount: 2,
            status: { id: 'missing:status', category: 'control', potency: 1, counter: 1 },
          },
        } as never,
      }),
    ).toThrow('Unknown status effect');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'combat_action',
          action: {
            kind: 'attack',
            target: 'enemy',
            amount: 2,
            status: { id: 'focused-work', category: 'buff', potency: 1, counter: 1 },
          },
        } as never,
      }),
    ).toThrow('Unknown status effect');
    expect(() =>
      createRacialTalent(level1, human, content, {
        ...input,
        slotId: 'human:talent:level-1',
        effect: {
          type: 'combat_action',
          action: {
            kind: 'attack',
            target: 'enemy',
            amount: 2,
            status: { id: 'core:stun', category: 'control', potency: -1, counter: 1 },
          },
        } as never,
      }),
    ).toThrow('non-negative safe integers');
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
