import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type {
  ActivityDefinition,
  ExpeditionDefinition,
  RaceDefinition,
  RegionDefinition,
} from '../content/schema';
import { createTestState } from '../test/fixtures';
import { applyRacialTransition, selectRacialForm } from './racial-progression';
import {
  getActivityAccessError,
  getCharacterTraversalCapabilities,
  getTraversalCapabilityLabel,
  getUnlockedRegionIds,
} from './activity-access';
import { consumeRacialTeleportDestinationMask } from './racial-teleport-masks';
import { learnAdditionalRacialLanguage } from './racial-languages';

const content = loadOfficialContent();

describe('activity and region progression access', () => {
  it('makes the Doll rest activity available only to its declared race', () => {
    const activity = content.activities.get('activity:doll-rest')!;
    const doll = { ...createTestState().character!, raceId: 'doll' };
    const human = createTestState().character!;

    expect(activity.requiredRaceId).toBe('doll');
    expect(getActivityAccessError(doll, activity, content)).toBeUndefined();
    expect(getActivityAccessError(human, activity, content)).toBe('Activity requires race Boneco.');
    expect(
      getActivityAccessError(human, { ...activity, requiredRaceId: 'missing-race' }, content),
    ).toBe('Activity requires race missing-race.');
  });

  it('requires the Doll rest session to restore a shut-down consciousness', () => {
    const state = createTestState();
    const doll = {
      ...state.character!,
      raceId: 'doll',
      extensions: { ...state.character!.extensions, dollConsciousnessShutdown: true },
    };
    const rest = content.activities.get('activity:doll-rest')!;
    const mining = content.activities.get('mining')!;

    expect(getActivityAccessError(doll, rest, content)).toBeUndefined();
    expect(getActivityAccessError(doll, mining, content)).toContain('Repouso do Boneco');
  });

  it('falls back to the recovery activity ID when modded content omits its name', () => {
    const state = createTestState();
    const doll = {
      ...state.character!,
      raceId: 'doll',
      extensions: { ...state.character!.extensions, dollConsciousnessShutdown: true },
    };
    const moddedContent = { ...content, activities: new Map(content.activities) };
    moddedContent.activities.delete('activity:doll-rest');

    expect(
      getActivityAccessError(doll, content.activities.get('mining')!, moddedContent),
    ).toContain('activity:doll-rest');
  });

  it('unlocks physical training after the Doll heart transplant', () => {
    const race = content.races.get('doll')!;
    const training = content.activities.get('train-vigor')!;
    const doll = { ...createTestState().character!, raceId: 'doll', level: 101 };
    const transplanted = applyRacialTransition(
      { ...doll, inventory: { 'human-heart': 1 } },
      race,
      'heart-transplant',
    );

    expect(training.trainingEffect?.attributeId).toBe('physical:vigor');
    expect(getActivityAccessError(doll, training, content)).toBe(
      'Race Boneco cannot train physical:vigor.',
    );
    expect(getActivityAccessError(transplanted, training, content)).toBeUndefined();
  });

  it('blocks Warforged activities while the saved shutdown deadline is in the future', () => {
    const warforged = {
      ...createTestState().character!,
      raceId: 'warforged',
      extensions: { ...createTestState().character!.extensions, warforgedShutdownUntilMs: 12_000 },
    };
    const activity = content.activities.get('mining')!;

    expect(getActivityAccessError(warforged, activity, content, 11_999)).toMatch(/inativo até/);
    expect(getActivityAccessError(warforged, activity, content, 12_000)).toBeUndefined();
    expect(
      getActivityAccessError({ ...warforged, raceId: 'human' }, activity, content, 11_999),
    ).toBeUndefined();
  });

  it('unlocks regions in their declared level and prerequisite order', () => {
    const character = createTestState().character!;
    expect(getUnlockedRegionIds(character, content.regions)).toEqual(['apexia']);

    const advanced = { ...character, level: 4 };
    expect(getUnlockedRegionIds(advanced, content.regions)).toEqual([
      'apexia',
      'dross',
      'vaeloria',
    ]);
  });

  it('lets both Sem Afinidade stages cross mystical barriers while retaining regional level gates', () => {
    const base = createTestState().character!;
    const definition = content.energies.get('energy:unaffiliated')!;
    const barrier = {
      id: 'mystical-region',
      kind: 'region',
      name: 'Mystical barrier',
      description: '',
      terrain: [],
      climate: ['mystical-barrier'],
      localities: [],
      materials: [],
      enemies: [],
      expeditionIds: [],
      activityIds: [],
      unlockRequirements: { level: 18, regionIds: ['unavailable-region'] },
    } as RegionDefinition;
    const regions = new Map([[barrier.id, barrier]]);
    const makeUnaffiliated = (level: number, stage: 'incomplete' | 'celestial-restriction') => ({
      ...base,
      level,
      energy: { affinity: 'unaffiliated', unaffiliatedStage: stage, reserves: {} },
    });
    const incompleteBelowGate = makeUnaffiliated(17, 'incomplete');
    const incompleteAtGate = makeUnaffiliated(18, 'incomplete');
    const celestialAtGate = makeUnaffiliated(18, 'celestial-restriction');
    const ordinary = { ...base, level: 18, energy: { affinity: 'mana', reserves: {} } };
    const activity = {
      id: 'barrier-activity',
      name: 'Cross the barrier',
      description: '',
      regionId: barrier.id,
    } as ActivityDefinition;
    const barrierContent = { ...content, regions };

    expect(getUnlockedRegionIds(incompleteBelowGate, regions, definition)).not.toContain(
      barrier.id,
    );
    expect(getUnlockedRegionIds(incompleteAtGate, regions, definition)).toContain(barrier.id);
    expect(getUnlockedRegionIds(celestialAtGate, regions, definition)).toContain(barrier.id);
    expect(getUnlockedRegionIds(ordinary, regions, definition)).not.toContain(barrier.id);
    expect(getActivityAccessError(incompleteAtGate, activity, barrierContent)).toBeUndefined();
    expect(getActivityAccessError(ordinary, activity, barrierContent)).toBe(
      'Region Mystical barrier is locked.',
    );
  });

  it('allows a level-200 Kitsune to reach a marked region and applies its post-combat cooldown', () => {
    const base = createTestState().character!;
    const kitsune = {
      ...base,
      raceId: 'kitsune',
      level: 200,
      extensions: { ...base.extensions, racialTeleportMasks: ['far-shore'] },
    };
    const destination: RegionDefinition = {
      id: 'far-shore',
      kind: 'region',
      name: 'Costa Distante',
      description: '',
      terrain: [],
      climate: [],
      localities: [],
      materials: [],
      enemies: [],
      expeditionIds: [],
      activityIds: [],
      unlockRequirements: { level: 500 },
    };
    const activity = {
      ...content.activities.get('mining')!,
      regionId: destination.id,
    } satisfies ActivityDefinition;
    const destinationContent = {
      ...content,
      regions: new Map([...content.regions, [destination.id, destination]]),
    };

    expect(getActivityAccessError(kitsune, activity, destinationContent, 1_000)).toBeUndefined();
    expect(
      getActivityAccessError({ ...kitsune, raceId: 'human' }, activity, destinationContent, 1_000),
    ).toBe('Region Costa Distante is locked.');
    const exhaustedMask = consumeRacialTeleportDestinationMask(
      kitsune,
      content.races.get('kitsune')!,
      destination.id,
      1_000,
    );
    expect(getActivityAccessError(exhaustedMask, activity, destinationContent, 1_001)).toBe(
      'Region Costa Distante is locked.',
    );
    expect(
      getActivityAccessError(
        exhaustedMask,
        activity,
        destinationContent,
        1_000 + 2 * 24 * 60 * 60 * 1000,
      ),
    ).toBe('Region Costa Distante is locked.');
    expect(
      getActivityAccessError({ ...kitsune, level: 199 }, activity, destinationContent, 1_000),
    ).toBe('Region Costa Distante is locked.');
  });

  it('reports level, skill, and region requirements before a session is enqueued', () => {
    const character = createTestState().character!;
    const adamantite = content.activities.get('mine-adamantite')!;
    expect(getActivityAccessError(character, adamantite, content)).toBe(
      'Activity requires character level 10.',
    );
    expect(getActivityAccessError({ ...character, level: 10 }, adamantite, content)).toBe(
      'Activity requires mining-skill level 3.',
    );
    expect(
      getActivityAccessError(
        {
          ...character,
          level: 10,
          skills: { 'mining-skill': { level: 3, experience: 0, extensions: {} } },
        },
        adamantite,
        content,
      ),
    ).toBeUndefined();
  });

  it('gates activities on spoken and understood languages granted by racial capabilities', () => {
    const base = createTestState().character!;
    const activity = {
      id: 'read-celestial-inscription',
      name: 'Read celestial inscription',
      description: '',
      rewardId: 'test:reward',
      category: 'study',
      languageRequirements: { understands: ['language:celestial'] },
    } as unknown as ActivityDefinition;
    const angel = { ...base, raceId: 'angel' };
    const human = { ...base, raceId: 'human' };
    const speakingActivity = {
      ...activity,
      languageRequirements: { speaks: ['language:celestial'] },
    } as ActivityDefinition;

    expect(getActivityAccessError(angel, activity, content)).toBeUndefined();
    expect(getActivityAccessError(human, activity, content)).toBe(
      'Activity requires understanding Celestial.',
    );
    expect(getActivityAccessError(angel, speakingActivity, content)).toBeUndefined();
    expect(getActivityAccessError(human, speakingActivity, content)).toBe(
      'Activity requires speaking Celestial.',
    );
    const unknownLanguageActivity = {
      ...activity,
      languageRequirements: {
        understands: ['language:unknown'],
        speaks: ['language:unknown'],
      },
    } as ActivityDefinition;
    const noLanguages = { ...content, languages: new Map() };
    expect(getActivityAccessError(human, unknownLanguageActivity, noLanguages)).toBe(
      'Activity requires understanding language:unknown.',
    );
    expect(
      getActivityAccessError(
        human,
        { ...activity, languageRequirements: { speaks: ['language:unknown'] } },
        noLanguages,
      ),
    ).toBe('Activity requires speaking language:unknown.');

    const humanRace = content.races.get('human')!;
    const linguistRace: RaceDefinition = {
      ...humanRace,
      id: 'test-linguist',
      racialMechanics: {
        ...humanRace.racialMechanics!,
        languageCapabilities: {
          understandsAll: false,
          understands: ['language:mod-tongue'],
          speaks: ['language:mod-tongue'],
        },
      },
    };
    const modContent = {
      ...content,
      races: new Map(content.races).set(linguistRace.id, linguistRace),
      languages: new Map(content.languages).set('language:mod-tongue', {
        id: 'language:mod-tongue',
        kind: 'language' as const,
        name: 'Mod Tongue',
        description: '',
      }),
    };

    expect(
      getActivityAccessError(
        { ...base, raceId: 'test-linguist' },
        {
          ...activity,
          languageRequirements: { understands: ['language:mod-tongue'] },
        },
        modContent,
      ),
    ).toBeUndefined();
  });

  it('applies Triton language exclusions and its level-100 additional language choice', () => {
    const base = createTestState().character!;
    const triton = { ...base, raceId: 'triton', level: 100 };
    const withoutRegionGate = (id: string) => ({
      ...content.activities.get(id)!,
      regionId: undefined,
      requiredLevel: undefined,
    });
    const celestial = withoutRegionGate('read-celestial-inscriptions');
    const draconic = withoutRegionGate('read-draconic-inscriptions');
    const demonic = withoutRegionGate('recite-demonic-seals');

    expect(getActivityAccessError(triton, celestial, content)).toBeUndefined();
    expect(getActivityAccessError(triton, draconic, content)).toBe(
      'Activity requires understanding Draconiano.',
    );

    const learned = learnAdditionalRacialLanguage(
      { ...triton, level: 100 },
      content.races.get('triton')!,
      'language:draconian',
      content.languages.values(),
    )!;
    expect(getActivityAccessError(learned, draconic, content)).toBeUndefined();
    expect(getActivityAccessError(learned, demonic, content)).toBe(
      'Activity requires understanding Demoníaco.',
    );
  });

  it('enforces activity traversal requirements from race and energy progression', () => {
    const base = createTestState().character!;
    const celestial = {
      ...base,
      level: 100,
      energy: {
        affinity: 'unaffiliated',
        unaffiliatedStage: 'celestial-restriction' as const,
        reserves: {},
      },
    };
    const incomplete = {
      ...celestial,
      energy: { affinity: 'unaffiliated', unaffiliatedStage: 'incomplete' as const, reserves: {} },
    };
    const ordinary = {
      ...celestial,
      energy: { affinity: 'mana', reserves: {} },
    };
    const flying = { ...ordinary, raceId: 'ghost' };
    const kong = { ...ordinary, raceId: 'kong' };
    const yordle = { ...ordinary, raceId: 'yordle' };
    const wallRoute = content.activities.get('expedition:caelum:quest:2')!;
    const airJumpRoute = content.activities.get('expedition:caelum:dungeon:3')!;

    expect(getActivityAccessError(ordinary, wallRoute, content)).toBe(
      'Activity requires one traversal capability: Voo or Caminhada em paredes.',
    );
    expect(getActivityAccessError(incomplete, airJumpRoute, content)).toBe(
      'Activity requires one traversal capability: Voo or Salto aéreo.',
    );
    expect(getActivityAccessError(celestial, wallRoute, content)).toBeUndefined();
    expect(getActivityAccessError(celestial, airJumpRoute, content)).toBeUndefined();
    expect(getActivityAccessError(flying, wallRoute, content)).toBeUndefined();
    expect(getCharacterTraversalCapabilities(kong, content)).toContain('flight');
    expect(getActivityAccessError(kong, wallRoute, content)).toBeUndefined();
    expect(getActivityAccessError(flying, airJumpRoute, content)).toBeUndefined();
    expect(getCharacterTraversalCapabilities(yordle, content)).toContain('wall-walking');
    expect(getActivityAccessError(yordle, wallRoute, content)).toBeUndefined();
    expect(getCharacterTraversalCapabilities({ ...celestial, raceId: 'ghost' }, content)).toEqual([
      'flight',
      'solid-traversal',
      'air-jump',
      'wall-walking',
    ]);
    expect(getTraversalCapabilityLabel('wall-walking')).toBe('Caminhada em paredes');
    expect(getTraversalCapabilityLabel('mod:gliding')).toBe('mod:gliding');
  });

  it('lets Ghosts pass solid barriers into an exclusive expedition route', () => {
    const base = createTestState().character!;
    const passage = content.activities.get('expedition:caelum:quest:2:solid-passage')!;
    const ghost = { ...base, level: 17, raceId: 'ghost' };
    const human = { ...base, level: 17, raceId: 'human' };

    expect(getCharacterTraversalCapabilities(ghost, content)).toContain('solid-traversal');
    expect(getTraversalCapabilityLabel('solid-traversal')).toBe('Passagem por sólidos');
    expect(getActivityAccessError(ghost, passage, content)).toBeUndefined();
    expect(getActivityAccessError(human, passage, content)).toBe(
      'Activity requires traversal capabilities: Passagem por sólidos.',
    );
  });

  it('requires underwater breathing to enter the submerged Riptide dungeon', () => {
    const base = createTestState().character!;
    const dungeon = content.activities.get('expedition:riptide:dungeon:3')!;
    const human = { ...base, level: 100, raceId: 'human' };
    const triton = { ...base, level: 100, raceId: 'triton' };

    expect(getCharacterTraversalCapabilities(triton, content)).toContain('underwater-breathing');
    expect(getTraversalCapabilityLabel('underwater-breathing')).toBe('Respiração subaquática');
    expect(getActivityAccessError(human, dungeon, content)).toBe(
      'Activity requires traversal capabilities: Respiração subaquática.',
    );
    expect(getActivityAccessError(triton, dungeon, content)).toBeUndefined();
  });

  it('requires an invitation only for race tags declared by a residential expedition', () => {
    const base = createTestState().character!;
    const residence = {
      id: 'core:test-residence',
      kind: 'expedition',
      environment: { regionId: 'apexia' },
      residentialAccess: {
        residenceId: 'apexia:ferros-estate',
        restrictedRaceTags: ['base:vampiric'],
        invitationItemId: 'apexia-ferros-invitation',
      },
    } as ExpeditionDefinition & {
      residentialAccess: {
        residenceId: string;
        restrictedRaceTags: string[];
        invitationItemId: string;
      };
    };
    const activity = {
      ...content.activities.get('expedition:apexia:quest:1')!,
      id: 'test:residential-entry',
      expeditionId: residence.id,
    } as ActivityDefinition;
    const residentialContent = {
      ...content,
      expeditions: new Map(content.expeditions).set(residence.id, residence),
    };
    const vampire = { ...base, raceId: 'vampire' };
    const invitedVampire = {
      ...vampire,
      inventory: { ...vampire.inventory, 'apexia-ferros-invitation': 1 },
    };
    const uninvitedHuman = { ...base, raceId: 'human' };
    const unknownRace = { ...base, raceId: 'missing-race' };

    expect(getActivityAccessError(vampire, activity, residentialContent)).toBe(
      'Residence apexia:ferros-estate requires invitation item apexia-ferros-invitation.',
    );
    expect(getActivityAccessError(invitedVampire, activity, residentialContent)).toBeUndefined();
    expect(getActivityAccessError(uninvitedHuman, activity, residentialContent)).toBeUndefined();
    expect(getActivityAccessError(unknownRace, activity, residentialContent)).toBeUndefined();
  });

  it('grants Dragonborn flight from selected winged forms only', () => {
    const character = { ...createTestState().character!, raceId: 'dragonborn' };
    expect(getCharacterTraversalCapabilities(character, content)).not.toContain('flight');
    expect(
      getCharacterTraversalCapabilities({ ...character, racialForm: 'scales' }, content),
    ).not.toContain('flight');
    expect(
      getCharacterTraversalCapabilities({ ...character, racialForm: 'winged' }, content),
    ).toContain('flight');
    expect(
      getCharacterTraversalCapabilities({ ...character, racialForm: 'hybrid' }, content),
    ).toContain('flight');
  });

  it('unlocks the real Caelum flight route when an Elemental selects true form', () => {
    const base = { ...createTestState().character!, level: 17, raceId: 'elemental' };
    const elemental = content.races.get('elemental')!;
    const route = content.activities.get('expedition:caelum:quest:2')!;

    expect(getActivityAccessError(base, route, content)).toBe(
      'Activity requires one traversal capability: Voo or Caminhada em paredes.',
    );
    const transformed = selectRacialForm(base, elemental, 'true-form');
    expect(getCharacterTraversalCapabilities(transformed, content)).toContain('flight');
    expect(getActivityAccessError(transformed, route, content)).toBeUndefined();
  });

  it('lets a Demon shape dark matter into usable wings only while that form is selected', () => {
    const demon = { ...createTestState().character!, raceId: 'demon' };
    expect(getCharacterTraversalCapabilities(demon, content)).not.toContain('flight');
    expect(
      getCharacterTraversalCapabilities({ ...demon, racialForm: 'dark-matter-wings' }, content),
    ).toContain('flight');
  });

  it('supports combined all-of and any-of traversal requirements and reports missing all-of capabilities', () => {
    const base = createTestState().character!;
    const activity = {
      id: 'vertical-activity',
      name: 'Vertical activity',
      description: '',
      traversalRequirements: { allOf: ['wall-walking'], anyOf: ['flight', 'air-jump'] },
    } as ActivityDefinition;
    const allOfOnly = {
      ...activity,
      traversalRequirements: { allOf: ['wall-walking'] },
    };
    const celestial = {
      ...base,
      energy: {
        affinity: 'unaffiliated',
        unaffiliatedStage: 'celestial-restriction' as const,
        reserves: {},
      },
    };
    expect(getActivityAccessError(base, activity, content)).toBe(
      'Activity requires traversal capabilities: Caminhada em paredes.',
    );
    expect(getActivityAccessError(celestial, activity, content)).toBeUndefined();
    expect(getActivityAccessError(base, allOfOnly, content)).toBe(
      'Activity requires traversal capabilities: Caminhada em paredes.',
    );
    expect(getActivityAccessError(celestial, allOfOnly, content)).toBeUndefined();
    expect(
      getCharacterTraversalCapabilities(
        { ...base, raceId: 'missing-race', energy: { affinity: 'other', reserves: {} } },
        content,
      ),
    ).toEqual([]);
    expect(
      getCharacterTraversalCapabilities(
        {
          ...base,
          energy: {
            affinity: 'unaffiliated',
            unaffiliatedStage: 'unknown' as never,
            reserves: {},
          },
        },
        content,
      ),
    ).toEqual([]);
  });

  it('halves numeric skill prerequisites for both Sem Afinidade stages', () => {
    const base = createTestState().character!;
    const activity = {
      ...content.activities.get('mine-adamantite')!,
      requiredLevel: undefined,
      requiredSkillLevel: 10,
      skillId: 'mining-skill',
      regionId: undefined,
    };
    const skilled = {
      ...base,
      skills: { ...base.skills, 'mining-skill': { level: 5, experience: 0, extensions: {} } },
      energy: {
        affinity: 'unaffiliated' as const,
        unaffiliatedStage: 'incomplete' as const,
        reserves: {},
      },
    };
    const ordinary = {
      ...skilled,
      energy: { affinity: 'mana' as const, reserves: {} },
    };

    expect(getActivityAccessError(skilled, activity, content)).toBeUndefined();
    expect(getActivityAccessError(ordinary, activity, content)).toBe(
      'Activity requires mining-skill level 10.',
    );
  });

  it('blocks activities after a character has died', () => {
    const character = createTestState().character!;
    expect(
      getActivityAccessError(
        { ...character, extensions: { characterDead: true } },
        content.activities.get('foraging')!,
        content,
      ),
    ).toBe('A dead character cannot start or continue activities.');
  });

  it('rejects invalid region prerequisite cycles without looping', () => {
    const regions = new Map([
      ['one', { unlockRequirements: { regionIds: ['two'] } }],
      ['two', { unlockRequirements: { regionIds: ['one'] } }],
    ]);
    expect(getUnlockedRegionIds(createTestState().character!, regions as never)).toEqual([]);
  });

  it('reports malformed skill references and unknown or locked regions', () => {
    const character = createTestState().character!;
    const noSkill = {
      id: 'bad-skill-activity',
      name: 'Bad skill activity',
      description: '',
      requiredSkillLevel: 2,
    } as unknown as ActivityDefinition;
    expect(getActivityAccessError(character, noSkill, content)).toBe(
      'Activity has a skill requirement but no associated skill.',
    );
    expect(
      getActivityAccessError(
        character,
        { ...noSkill, requiredSkillLevel: undefined, regionId: 'missing-region' },
        content,
      ),
    ).toBe('Activity references unknown region missing-region.');
    expect(
      getActivityAccessError(
        character,
        { ...noSkill, requiredSkillLevel: undefined, regionId: 'vaeloria' },
        content,
      ),
    ).toBe('Region Vaeloria is locked.');
  });

  it('blocks Mana and Aura attribute training for Sem Afinidade characters', () => {
    const character = {
      ...createTestState().character!,
      energy: { affinity: 'unaffiliated', reserves: {} },
    };
    const meditation = {
      id: 'mana-cultivation',
      name: 'Mana cultivation',
      description: '',
      trainingEffect: { attributeId: 'energy:mana', amount: 2 },
    } as unknown as ActivityDefinition;
    expect(getActivityAccessError(character, meditation, content)).toBe(
      'Sem Afinidade characters cannot train energy attributes.',
    );
    expect(
      getActivityAccessError(
        character,
        { ...meditation, trainingEffect: { attributeId: 'physical:strength', amount: 2 } },
        content,
      ),
    ).toBeUndefined();
  });

  it('keeps queued energy training on the selected Mana or Aura path', () => {
    const aura = {
      ...createTestState().character!,
      energy: { affinity: 'aura', reserves: {} },
    };
    const mana = {
      ...createTestState().character!,
      energy: { affinity: 'mana', reserves: {} },
    };
    const chiTraining = {
      id: 'chi-cultivation',
      name: 'Chi cultivation',
      description: '',
      trainingEffect: { attributeId: 'energy:chi', amount: 1 },
    } as unknown as ActivityDefinition;
    const manaTraining = {
      ...chiTraining,
      trainingEffect: { attributeId: 'energy:mana', amount: 1 },
    } as unknown as ActivityDefinition;

    expect(getActivityAccessError(aura, manaTraining, content)).toBe(
      'Aura characters cannot train Mana or Spirit attributes.',
    );
    expect(getActivityAccessError(mana, chiTraining, content)).toBe(
      'Mana characters cannot train Chi through Aura cultivation.',
    );
    expect(getActivityAccessError(aura, chiTraining, content)).toBeUndefined();
  });

  it('gates the solo Bandobosque portal forage behind Yordle portal magic', () => {
    const yordle = { ...createTestState().character!, raceId: 'yordle' };
    const human = createTestState().character!;
    const activity = content.activities.get('yordle-bandobosque-forage')!;

    expect(getCharacterTraversalCapabilities(yordle, content)).toContain('bandobosque-portal');
    expect(getTraversalCapabilityLabel('bandobosque-portal')).toBe('Portal para Bandobosque');
    expect(getActivityAccessError(yordle, activity, content)).toBeUndefined();
    expect(getActivityAccessError(human, activity, content)).toBe(
      'Activity requires traversal capabilities: Portal para Bandobosque.',
    );
  });
});
