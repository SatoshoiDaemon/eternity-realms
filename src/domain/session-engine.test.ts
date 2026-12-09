import { describe, expect, it } from 'vitest';
import type { Character, GameState } from './types';
import {
  cancelActiveSession,
  editQueuedSession,
  enqueueSession,
  getSessionProgress,
  reconcileSessions,
  reorderQueuedSession,
} from './session-engine';
import { createTestState, newTestSession, testCatalog } from '../test/fixtures';
import { loadContentPacks, loadOfficialContent } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import { testPack } from '../test/fixtures';
import { equipConstruction, saveConstruction, unlockNodes } from '../nodes/library';
import type { NodeGraph } from '../nodes/graph';
import { selectEnergyPath } from './mana-affinities';
import {
  applyRacialTransition,
  getEffectiveRacialMechanics,
  selectRacialPreferenceFromRegistry,
} from './racial-progression';
import { buyFromShop } from './economy';
import { getRacialNeedPenalties, getRacialNeedStatusEffects } from './racial-needs';
import { createRacialTalent } from './racial-talents';
import { getSacrificialWishEffects, grantSacrificialWish } from './sacrificial-wishes';
import { createCharacterCombatActor } from '../combat/player-actor';
import type { EnemyTagDefinition } from '../combat/tag-registry';
import type { CombatAction, CombatActor } from '../combat/types';
import { createSaveFile, parseSaveFile } from '../persistence/save-format';
import { consumeItem } from './item-use';
import { getBiologicalAgeYears, initializeBiologicalAge } from './biological-age';
import { learnAdditionalRacialLanguage } from './racial-languages';
import { getRacialRestState } from './racial-rest';

describe('universal timed session engine', () => {
  it('rechecks racial training restrictions offline and tolerates removed legacy races', () => {
    const official = loadOfficialContent();
    const baseActivity = official.activities.get('train-physical')!;
    const activity = {
      ...baseActivity,
      cycleDurationMs: 1,
      trainingEffect: { attributeId: 'physical:strength' as const, amount: 5 },
    };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activity.id, activity),
    };
    const human = createTestState();
    const queuedAsHuman = enqueueSession(
      human,
      { id: 'queued-before-racial-change', activityId: activity.id, durationMs: 1 },
      content,
      0,
    );
    const doll = {
      ...queuedAsHuman,
      character: { ...queuedAsHuman.character!, raceId: 'doll' },
    };
    const originalStrength = doll.character!.attributes.physical.strength;
    const blocked = reconcileSessions(doll, 1, content);
    expect(blocked.sessions[0]?.status).toBe('cancelled');
    expect(blocked.character!.attributes.physical.strength).toBe(originalStrength);

    const legacy = createTestState();
    legacy.character = { ...legacy.character!, raceId: 'removed-mod-race' };
    const queuedLegacy = enqueueSession(
      legacy,
      { id: 'removed-race-training', activityId: activity.id, durationMs: 1 },
      content,
      0,
    );
    const legacyStrength = queuedLegacy.character!.attributes.physical.strength;
    const reconciledLegacy = reconcileSessions(queuedLegacy, 1, content);
    expect(reconciledLegacy.character!.attributes.physical.strength).toBe(legacyStrength + 5);
  });

  it('charges Elemental Mana spells twice during an urban offline expedition', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('expedition:apexia:quest:1')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const enemyId = baseExpedition.encounters[0]!.enemyId;
    const baseEnemy = official.enemies.get(enemyId)!;
    const enemy = {
      ...baseEnemy,
      hp: { current: 10, maximum: 10 },
      actions: [],
    };
    const expedition = {
      ...baseExpedition,
      id: 'test:elemental-urban-cost',
      spawnIntervalMs: 1,
      environment: { type: 'urban' },
      encounters: [{ id: 'urban-spell-cost', enemyId, weight: 1 }],
    };
    const shortActivity = {
      ...activity,
      cycleDurationMs: 1,
      expeditionId: expedition.id,
    };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'urban-elemental',
      raceId: 'elemental',
      racialElement: 'fire',
      attributes: {
        ...initial.character!.attributes,
        energetic: { mana: 21 },
      },
      energy: {
        affinity: 'mana',
        affinities: ['fire'],
        reserves: { mana: 201 },
      },
      extensions: {
        ...initial.character!.extensions,
        learnedEnergyTechniqueIds: ['mana:fire-basic'],
      },
    };
    const started = enqueueSession(
      initial,
      { id: 'elemental-urban-offline', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.environment.type).toBe('urban');
    expect(combat?.log).toContainEqual(
      expect.objectContaining({
        actorId: 'player:urban-elemental',
        actionId: 'mana:fire-basic',
        resourceChanges: [expect.objectContaining({ resource: 'mana', before: 201, after: 1 })],
      }),
    );
  }, 30_000);

  it('blocks direct Mana actions but keeps passive weapons usable in offline combat', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('expedition:apexia:quest:1')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const enemyId = baseExpedition.encounters[0]!.enemyId;
    const baseEnemy = official.enemies.get(enemyId)!;
    const enemy = { ...baseEnemy, hp: { current: 100, maximum: 100 }, actions: [] };
    const expedition = {
      ...baseExpedition,
      id: 'test:unaffiliated-energy-restriction',
      spawnIntervalMs: 1,
      encounters: [{ id: 'mana-restriction', enemyId, weight: 1 }],
    };
    const shortActivity = {
      ...activity,
      cycleDurationMs: 1,
      expeditionId: expedition.id,
    };
    const directMana: CombatAction = {
      id: 'test:unaffiliated-mana-spell',
      name: 'Free Mana spell',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 100,
      accuracy: 1,
      properties: ['energy', 'mana'],
      damage: {
        amount: 100,
        channel: 'magical',
        element: 'fire',
        properties: ['energy', 'mana'],
        origin: { kind: 'ability', id: 'test:unaffiliated-mana-spell' },
      },
    };
    const passiveWeapon: CombatAction = {
      id: 'test:unaffiliated-passive-weapon',
      name: 'Passive Mana weapon',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 100,
      accuracy: 1,
      properties: ['energy', 'mana', 'passive-weapon'],
      damage: {
        amount: 100,
        channel: 'magical',
        element: 'fire',
        properties: ['energy', 'mana', 'passive-weapon'],
        origin: { kind: 'weapon', id: 'test:unaffiliated-passive-weapon' },
      },
    };
    const human = {
      ...official.races.get('human')!,
      combatActions: [directMana, passiveWeapon],
      combatPolicy: {
        id: 'test:unaffiliated-energy-actions',
        rules: [
          { actionId: directMana.id, priority: 100, conditions: [] },
          { actionId: passiveWeapon.id, priority: 50, conditions: [] },
        ],
      },
    } as unknown as RaceDefinition;
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
      races: new Map(official.races).set(human.id, human),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'unaffiliated-offline',
      raceId: 'human',
      energy: { affinity: 'unaffiliated', unaffiliatedStage: 'incomplete', reserves: {} },
    };
    const started = enqueueSession(
      initial,
      { id: 'unaffiliated-offline-combat', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.log).not.toContainEqual(expect.objectContaining({ actionId: directMana.id }));
    expect(combat?.log).toContainEqual(expect.objectContaining({ actionId: passiveWeapon.id }));
  }, 30_000);

  it('applies Tuba-tubarão during the official freshwater route in offline sessions', () => {
    const official = loadOfficialContent();
    const baseExpedition = official.expeditions.get('core:p4-dross-quest-1')!;
    const activity = [...official.activities.values()].find(
      ({ expeditionId }) => expeditionId === baseExpedition.id,
    )!;
    const enemyId = baseExpedition.encounters[0]!.enemyId;
    const baseEnemy = official.enemies.get(enemyId)!;
    const enemy = { ...baseEnemy, hp: { current: 10, maximum: 10 }, actions: [] };
    const expedition = {
      ...baseExpedition,
      id: 'test:triton-freshwater-offline',
      spawnIntervalMs: 1,
      encounters: [{ id: 'river-swimming', enemyId, weight: 1 }],
    };
    const shortActivity = { ...activity, cycleDurationMs: 1, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'triton-offline',
      raceId: 'triton',
      level: 100,
    };
    const started = enqueueSession(
      initial,
      { id: 'triton-freshwater-offline', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.environment.condition).toBe('freshwater');
    expect(
      combat?.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === `player:${initial.character!.id}` && effectsApplied.includes('core:haste'),
      ),
    ).toBe(true);
  }, 30_000);

  it('preserves Fairy elemental environments through offline expedition combat', () => {
    const official = loadOfficialContent();
    const baseExpedition = official.expeditions.get('core:p4-caelum-raid-4')!;
    const activity = [...official.activities.values()].find(
      ({ expeditionId }) => expeditionId === baseExpedition.id,
    )!;
    const enemyId = baseExpedition.encounters[0]!.enemyId;
    const baseEnemy = official.enemies.get(enemyId)!;
    const enemy = { ...baseEnemy, hp: { current: 10, maximum: 10 }, actions: [] };
    const expedition = {
      ...baseExpedition,
      id: 'test:fairy-air-environment-offline',
      spawnIntervalMs: 1,
      encounters: [{ id: 'air-aligned-summit', enemyId, weight: 1 }],
    };
    const shortActivity = { ...activity, cycleDurationMs: 1, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'air-aligned-fairy',
      level: 100,
      raceId: 'fairy',
      racialElement: 'air',
    };

    const started = enqueueSession(
      initial,
      { id: 'fairy-air-environment-offline', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];
    const reopened = parseSaveFile(
      createSaveFile(completed, {
        applicationVersion: '0.1.0',
        databaseVersion: 2,
        exportedAt: 1,
        modDependencies: [],
      }),
    ).gameState;

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.environment.elements).toEqual(['air']);
    expect(reopened.combatRecords?.[0]?.combats[0]?.environment.elements).toEqual(['air']);
    expect(
      combat?.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === 'player:air-aligned-fairy' &&
          effectsApplied.some((effectId) => effectId.endsWith('core:attack-increase')),
      ),
    ).toBe(true);
  }, 30_000);

  it('applies Triton land-sense impairment during offline expedition combat', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('expedition:apexia:quest:1')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const enemyId = baseExpedition.encounters[0]!.enemyId;
    const baseEnemy = official.enemies.get(enemyId)!;
    const enemy = { ...baseEnemy, hp: { current: 10, maximum: 10 }, actions: [] };
    const expedition = {
      ...baseExpedition,
      id: 'test:triton-land-senses-offline',
      spawnIntervalMs: 1,
      environment: { type: 'urban' },
      encounters: [{ id: 'land-senses', enemyId, weight: 1 }],
    };
    const shortActivity = { ...activity, cycleDurationMs: 1, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'triton-land-offline',
      raceId: 'triton',
      level: 100,
    };
    const started = enqueueSession(
      initial,
      { id: 'triton-land-senses-offline', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.environment.type).toBe('urban');
    expect(
      combat?.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === `player:${initial.character!.id}` &&
          effectsApplied.includes('race:triton-imprecise-senses'),
      ),
    ).toBe(true);
  }, 30_000);

  it('awakens Mix Elemental automatically during offline expedition combat', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('expedition:apexia:quest:1')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const baseEnemy = official.enemies.get(baseExpedition.encounters[0]!.enemyId)!;
    const burnStrike: CombatAction = {
      id: 'test:elemental-origin-burn',
      name: 'Chama de origem',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'magical',
        element: 'fire',
        properties: [],
        origin: { kind: 'ability', id: 'test:elemental-origin-burn' },
      },
      effects: [{ id: 'core:burn', category: 'dot', potency: 6, counter: 3 }],
    };
    const enemy = {
      ...baseEnemy,
      hp: { current: 40, maximum: 40 },
      actions: [burnStrike] as unknown as typeof baseEnemy.actions,
    };
    const expedition = {
      ...baseExpedition,
      id: 'test:elemental-mix-offline',
      spawnIntervalMs: 1,
      environment: { type: 'plains' },
      encounters: [{ id: 'elemental-origin-burn', enemyId: enemy.id, weight: 1 }],
    };
    const shortActivity = {
      ...activity,
      cycleDurationMs: 1,
      expeditionId: expedition.id,
    };
    const elementalRace = {
      ...official.races.get('elemental')!,
      combatStartEffects: [
        ...(official.races.get('elemental')!.combatStartEffects ?? []),
        { id: 'core:charge', category: 'buff', potency: 24, counter: 99 },
      ],
    };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
      races: new Map(official.races).set(elementalRace.id, elementalRace),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'offline-elemental-mix',
      raceId: 'elemental',
      racialElement: 'fire',
    };
    const started = enqueueSession(
      initial,
      { id: 'elemental-mix-offline-session', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.log).toContainEqual(
      expect.objectContaining({
        actorId: 'player:offline-elemental-mix',
        actionId: 'race:elemental-mix-fire',
      }),
    );
    expect(combat?.log).toContainEqual(
      expect.objectContaining({
        actorId: 'player:offline-elemental-mix',
        effectsApplied: expect.arrayContaining(['player:offline-elemental-mix:race:elemental-mix']),
      }),
    );
  }, 30_000);

  it('keeps Elementals safe from unprovoked monsters in offline expedition combat', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('expedition:apexia:quest:1')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const monster = official.enemies.get('core:iron-sentinel')!;
    const expedition = {
      ...baseExpedition,
      id: 'test:elemental-monster-offline',
      spawnIntervalMs: 1,
      encounters: [{ id: 'elemental-monster', enemyId: monster.id, weight: 1 }],
    };
    const shortActivity = {
      ...activity,
      cycleDurationMs: 1,
      expeditionId: expedition.id,
    };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'offline-elemental-monster',
      raceId: 'elemental',
      racialElement: 'fire',
    };
    const started = enqueueSession(
      initial,
      { id: 'elemental-monster-offline-session', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];
    const monsterActorId = combat?.log.find(
      ({ targetId, blocked }) =>
        targetId === 'player:offline-elemental-monster' && blocked === true,
    )?.actorId;

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(monsterActorId).toContain('enemy:1');
    expect(combat?.log).toContainEqual(
      expect.objectContaining({
        actorId: monsterActorId,
        targetId: 'player:offline-elemental-monster',
        blocked: true,
        damageFinal: 0,
      }),
    );
    expect(combat?.log).toContainEqual(
      expect.objectContaining({
        actorId: monsterActorId,
        targetId: 'player:offline-elemental-monster',
        blocked: false,
        hit: true,
      }),
    );
  }, 30_000);

  it('persists a Warforged shutdown from offline combat and cancels queued work inside the lockout', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('expedition:apexia:quest:1')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const enemyId = baseExpedition.encounters[0]!.enemyId;
    const baseEnemy = official.enemies.get(enemyId)!;
    const overload: CombatAction = {
      id: 'test:warforged-offline-overload',
      name: 'Catastrophic overload',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1,
      accuracy: 1,
      properties: ['inevitable'],
      damage: {
        amount: 1_000_000,
        channel: 'physical',
        subtype: 'crushing',
        properties: ['inevitable'],
        origin: { kind: 'ability', id: 'test:warforged-offline-overload' },
      },
    };
    const enemy = {
      ...baseEnemy,
      attributes: { ...baseEnemy.attributes, speed: 100_000, precision: 100_000 },
      actions: [overload],
    } as typeof baseEnemy;
    const expedition = {
      ...baseExpedition,
      spawnIntervalMs: 1,
      encounters: [{ id: 'overload', enemyId, weight: 1 }],
    };
    const shortActivity = { ...activity, cycleDurationMs: 1_000 };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character = { ...initial.character!, id: 'z-warforged', raceId: 'warforged' };
    const startedAt = 1_000;
    const started = enqueueSession(
      initial,
      { id: 'warforged-overload-activity', activityId: activity.id, durationMs: 1_000 },
      content,
      startedAt,
    );
    const withQueuedActivity = enqueueSession(
      started,
      { id: 'warforged-queued-activity', activityId: 'mining', durationMs: 1_000 },
      content,
      startedAt + 1,
    );
    const completed = reconcileSessions(withQueuedActivity, startedAt + 1_000, content);
    const untilMs = completed.character?.extensions.warforgedShutdownUntilMs;

    expect(completed.sessions).toMatchObject([
      { id: 'warforged-overload-activity', status: 'completed' },
      { id: 'warforged-queued-activity', status: 'cancelled', startedAt: startedAt + 1_000 },
    ]);
    expect(typeof untilMs).toBe('number');
    expect(completed.combatRecords?.[0]?.combats).toHaveLength(1);
    expect(() =>
      enqueueSession(
        completed,
        { id: 'blocked-during-shutdown', activityId: 'mining', durationMs: 1_000 },
        content,
        (untilMs as number) - 1,
      ),
    ).toThrow('personagem inativo até');
    expect(
      enqueueSession(
        completed,
        { id: 'after-shutdown', activityId: 'mining', durationMs: 1_000 },
        content,
        untilMs as number,
      ).sessions.at(-1)?.status,
    ).toBe('active');
  });

  it('uses a Kitsune destination mask in offline combat and starts its two-day cooldown', () => {
    const content = loadOfficialContent();
    const sourceActivity = content.activities.get('expedition:vaeloria:quest:1')!;
    const sourceExpedition = content.expeditions.get(sourceActivity.expeditionId!)!;
    const region = {
      ...content.regions.get('vaeloria')!,
      id: 'masked-destination',
      name: 'Destino Marcado',
      unlockRequirements: { level: 500 },
    };
    const expedition = {
      ...sourceExpedition,
      id: 'kitsune:masked-destination-expedition',
      spawnIntervalMs: 1_000,
      environment: { ...sourceExpedition.environment, regionId: region.id },
    };
    const activity = {
      ...sourceActivity,
      id: 'kitsune:masked-destination-activity',
      regionId: region.id,
      expeditionId: expedition.id,
      cycleDurationMs: 1_000,
    };
    const travelContent = {
      ...content,
      regions: new Map([...content.regions, [region.id, region]]),
      expeditions: new Map([...content.expeditions, [expedition.id, expedition]]),
      activities: new Map([...content.activities, [activity.id, activity]]),
    };
    const state = createTestState();
    state.character = {
      ...state.character!,
      raceId: 'kitsune',
      level: 200,
      extensions: {
        ...state.character!.extensions,
        racialTeleportMasks: [region.id],
      },
    };
    const startsAt = 1_000;
    const started = enqueueSession(
      state,
      { id: 'kitsune-mask-offline-use', activityId: activity.id, durationMs: 1_000 },
      travelContent,
      startsAt,
    );
    const completed = reconcileSessions(started, startsAt + 1_000, travelContent);

    expect(completed.sessions[0]).toMatchObject({ status: 'completed' });
    expect(completed.combatRecords?.[0]?.combats.length).toBeGreaterThan(0);
    expect(completed.character?.extensions.racialTeleportMasks).toEqual([]);
    expect(completed.character?.extensions.racialTeleportMaskCooldowns).toEqual({
      [region.id]: startsAt + 172_800_000,
    });
  });

  it('lets Yordles enter the solo Bandobosque portal activity and collect purple food offline', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.raceId = 'yordle';
    const started = enqueueSession(
      initial,
      {
        id: 'yordle-bandobosque-food',
        activityId: 'yordle-bandobosque-forage',
        durationMs: 60_000,
      },
      content,
      0,
    );

    const completed = reconcileSessions(started, 60_000, content);

    expect(completed.sessions[0]).toMatchObject({ status: 'completed' });
    expect(completed.character?.inventory['yordle-purple-food']).toBe(1);
    expect(completed.events.some(({ type }) => type === 'activity.completed')).toBe(true);
  });

  it('reconciles a day-end food status across a long offline expedition', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    const startsAt = Date.UTC(2026, 11, 7, 23, 59, 50);
    const expiresAt = Date.UTC(2026, 11, 8);
    initial.character!.extensions.persistentCombatEffects = [
      {
        id: 'core:blessing',
        category: 'buff',
        potency: 1,
        counter: 1,
        persistent: true,
        expiresAtWorldTime: expiresAt,
      },
      { id: 'core:poison', category: 'dot', potency: 1, counter: 1, persistent: true },
    ];
    const started = enqueueSession(
      initial,
      {
        id: 'overnight-status-expedition',
        activityId: 'expedition:apexia:quest:1',
        durationMs: 20_000,
      },
      content,
      startsAt,
    );

    const completed = reconcileSessions(started, startsAt + 20_000, content);

    expect(completed.character?.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({ id: 'core:poison', persistent: true }),
    );
    expect(completed.character?.extensions.persistentCombatEffects).not.toContainEqual(
      expect.objectContaining({ id: 'core:blessing' }),
    );
  });

  it('keeps a Ghost solid-passage expedition valid through offline session reconciliation', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.raceId = 'ghost';
    initial.character!.level = 17;
    const started = enqueueSession(
      initial,
      {
        id: 'ghost-solid-passage',
        activityId: 'expedition:caelum:quest:2:solid-passage',
        durationMs: 1_800_000,
      },
      content,
      0,
    );

    const reconciled = reconcileSessions(started, 1_000, content);

    expect(reconciled.sessions[0]).toMatchObject({
      status: 'active',
      activityId: 'expedition:caelum:quest:2:solid-passage',
    });
    expect(reconciled.events.some(({ type }) => type === 'activity.completed')).toBe(false);
  });

  it('completes Celestial inscription study for an Angel through offline reconciliation', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.raceId = 'angel';
    initial.character!.level = 100;
    const started = enqueueSession(
      initial,
      {
        id: 'celestial-inscription-study',
        activityId: 'read-celestial-inscriptions',
        durationMs: 300_000,
      },
      content,
      0,
    );

    const completed = reconcileSessions(started, 300_000, content);

    expect(completed.sessions[0]).toMatchObject({
      status: 'completed',
      activityId: 'read-celestial-inscriptions',
    });
    expect(completed.events.map((event) => event.type)).toContain('activity.completed');
    expect((completed.character?.extensions.wallet as Record<string, number>).fragments).toBe(4);
  });

  it('uses the Triton language choice to unlock Draconic study in offline sessions', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.raceId = 'triton';
    initial.character!.level = 100;
    const activity = content.activities.get('read-draconic-inscriptions')!;

    expect(() =>
      enqueueSession(
        initial,
        { id: 'blocked-draconic-study', activityId: activity.id, durationMs: 300_000 },
        content,
        0,
      ),
    ).toThrow('Activity requires understanding Draconiano.');

    initial.character = learnAdditionalRacialLanguage(
      initial.character!,
      content.races.get('triton'),
      'language:draconian',
      content.languages.values(),
    )!;
    const started = enqueueSession(
      initial,
      { id: 'triton-draconic-study', activityId: activity.id, durationMs: 300_000 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 300_000, content);

    expect(completed.sessions[0]).toMatchObject({
      status: 'completed',
      activityId: activity.id,
    });
    expect(completed.events.map((event) => event.type)).toContain('activity.completed');
    expect(completed.character?.extensions.tritonAdditionalLanguage).toBe('language:draconian');
  });

  it('queues Angel guilt effects after an evil activity and persists them through offline time', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.raceId = 'angel';
    initial.character!.level = 100;
    const activity = content.activities.get('lift-purse')!;

    expect((activity as unknown as { moralAlignment?: string }).moralAlignment).toBe('evil');

    const started = enqueueSession(
      initial,
      { id: 'angel-pickpocket', activityId: activity.id, durationMs: 300_000 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 300_000, content);

    expect(completed.character?.extensions.pendingCombatStartEffects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'core:confusion',
          category: 'control',
          potency: 15,
          counter: 4,
          source: { kind: 'race', id: 'angel' },
        }),
        expect.objectContaining({
          id: 'core:terror',
          category: 'control',
          potency: 15,
          counter: 1,
          source: { kind: 'race', id: 'angel' },
        }),
      ]),
    );

    const nextFight = enqueueSession(
      completed,
      {
        id: 'angel-next-combat',
        activityId: 'expedition:apexia:quest:1',
        durationMs: 60_000,
      },
      content,
      300_000,
    );
    const afterFight = reconcileSessions(nextFight, 360_000, content);
    const combat = afterFight.combatRecords?.find(({ id }) => id === 'angel-next-combat')
      ?.combats[0];

    expect(combat?.log).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ effectsApplied: expect.arrayContaining(['core:confusion']) }),
        expect.objectContaining({ effectsApplied: expect.arrayContaining(['core:terror']) }),
      ]),
    );
    expect(afterFight.character?.extensions.pendingCombatStartEffects).toBeUndefined();
  });

  it('reveals an Angel hidden by invisibility or camouflage in offline expedition combat', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('expedition:apexia:quest:1')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const enemyId = baseExpedition.encounters[0]!.enemyId;
    const baseEnemy = official.enemies.get(enemyId)!;
    const attack: CombatAction = {
      id: 'test:angel-halo-disclosure-attack',
      name: 'Attack the halo',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 100,
      accuracy: 1,
      damage: {
        amount: 1_000_000,
        channel: 'physical',
        properties: [],
        origin: { kind: 'ability', id: 'test:angel-halo-disclosure-attack' },
      },
    };
    const enemy = {
      ...baseEnemy,
      hp: { current: 100, maximum: 100 },
      attributes: { ...baseEnemy.attributes, speed: 1_000 },
      actions: [attack] as unknown as typeof baseEnemy.actions,
      actionPriority: [attack.id],
    };
    const expedition = {
      ...baseExpedition,
      id: 'test:angel-halo-disclosure',
      spawnIntervalMs: 1,
      encounters: [{ id: 'hidden-angel', enemyId, weight: 1 }],
    };
    const shortActivity = { ...activity, cycleDurationMs: 1, expeditionId: expedition.id };
    const angelRace = {
      ...official.races.get('angel')!,
      combatTags: [
        ...official.races.get('angel')!.combatTags!,
        'base:invisible',
        'base:camouflaged',
      ],
    };
    const content = {
      ...official,
      activities: new Map(official.activities).set(shortActivity.id, shortActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
      races: new Map(official.races).set(angelRace.id, angelRace),
    };
    const initial = createTestState();
    initial.character = { ...initial.character!, id: 'offline-hidden-angel', raceId: 'angel' };
    const started = enqueueSession(
      initial,
      { id: 'angel-halo-disclosure-offline', activityId: shortActivity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.log).toContainEqual(
      expect.objectContaining({
        actionId: attack.id,
        blocked: false,
        targetId: 'player:offline-hidden-angel',
      }),
    );
    expect(combat?.actors).toContainEqual(
      expect.objectContaining({ id: 'player:offline-hidden-angel', revealed: true }),
    );
  }, 30_000);

  it('keeps pending combat-start effects until an expedition produces a real encounter', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.level = 100;
    initial.character!.extensions.pendingCombatStartEffects = [
      {
        id: 'core:confusion',
        category: 'control',
        potency: 15,
        counter: 4,
        source: { kind: 'race', id: 'angel' },
      },
    ];
    const activity = content.activities.get('expedition:apexia:quest:1')!;
    const expedition = content.expeditions.get(activity.expeditionId!)!;
    initial.enemyBanishments = Object.fromEntries(
      expedition.encounters.map(({ enemyId }) => [enemyId, 10_000]),
    );

    const started = enqueueSession(
      initial,
      { id: 'no-encounter-yet', activityId: activity.id, durationMs: 1_000 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1_000, content);

    expect(completed.combatRecords?.find(({ id }) => id === 'no-encounter-yet')?.combats).toEqual(
      [],
    );
    expect(completed.character?.extensions.pendingCombatStartEffects).toEqual(
      initial.character!.extensions.pendingCombatStartEffects,
    );
  });

  it('blocks uninvited vampires from the Apexia residence and accepts the purchasable invitation', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:residence:1';
    const initial = createTestState();
    initial.character!.raceId = 'vampire';
    initial.character!.extensions.wallet = { fragments: 50 };

    expect(() =>
      enqueueSession(
        initial,
        { id: 'uninvited-vampire', activityId, durationMs: 1_000 },
        content,
        1_000,
      ),
    ).toThrow('Residence apexia:ferros-estate requires invitation item apexia-ferros-invitation.');

    const invitedCharacter = buyFromShop(
      initial.character!,
      content,
      'shop:fragments',
      'apexia-ferros-invitation',
      1,
      1_000,
    );
    const invited = enqueueSession(
      { ...initial, character: invitedCharacter },
      { id: 'invited-vampire', activityId, durationMs: 1_000 },
      content,
      1_000,
    );
    const human = enqueueSession(
      { ...initial, character: { ...initial.character!, raceId: 'human' } },
      { id: 'human-guest', activityId, durationMs: 1_000 },
      content,
      1_000,
    );

    expect(invited.queue).toEqual(['invited-vampire']);
    expect(human.queue).toEqual(['human-guest']);
  });

  it('enforces vertical traversal when offline sessions enqueue Caelum expeditions', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.level = 100;
    initial.character!.energy = {
      affinity: 'unaffiliated',
      unaffiliatedStage: 'incomplete',
      reserves: {},
    };

    expect(() =>
      enqueueSession(
        initial,
        { id: 'locked-cliff-route', activityId: 'expedition:caelum:quest:2', durationMs: 1_000 },
        content,
        1_000,
      ),
    ).toThrow('Activity requires one traversal capability: Voo or Caminhada em paredes.');

    const celestial = {
      ...initial,
      character: {
        ...initial.character!,
        energy: {
          affinity: 'unaffiliated',
          unaffiliatedStage: 'celestial-restriction' as const,
          reserves: {},
        },
      },
    };
    const wallRoute = enqueueSession(
      celestial,
      { id: 'celestial-wall-route', activityId: 'expedition:caelum:quest:2', durationMs: 1_000 },
      content,
      1_000,
    );
    const airRoute = enqueueSession(
      wallRoute,
      { id: 'celestial-air-route', activityId: 'expedition:caelum:dungeon:3', durationMs: 1_000 },
      content,
      1_001,
    );

    expect(airRoute.queue).toEqual(['celestial-wall-route', 'celestial-air-route']);
  });

  it('enforces underwater breathing when offline sessions enqueue the Riptide dungeon', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.level = 100;
    initial.character!.raceId = 'human';

    expect(() =>
      enqueueSession(
        initial,
        {
          id: 'human-riptide-dungeon',
          activityId: 'expedition:riptide:dungeon:3',
          durationMs: 1_000,
        },
        content,
        1_000,
      ),
    ).toThrow('Activity requires traversal capabilities: Respiração subaquática.');

    const triton = {
      ...initial,
      character: { ...initial.character!, raceId: 'triton' },
    };
    expect(
      enqueueSession(
        triton,
        {
          id: 'triton-riptide-dungeon',
          activityId: 'expedition:riptide:dungeon:3',
          durationMs: 1_000,
        },
        content,
        1_000,
      ).queue,
    ).toEqual(['triton-riptide-dungeon']);
  });

  it('saves persistent racial combat penalties produced by offline defeat', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const sourceExpedition = content.expeditions.get(activity.expeditionId!)!;
    const sourceEnemy = [...content.enemies.values()].find((entry) =>
      entry.tags.includes('base:demonic'),
    )!;
    const attack = {
      id: 'test:profane-session-strike',
      name: 'Profane strike',
      kind: 'attack' as const,
      target: 'enemy' as const,
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1_000,
        channel: 'physical' as const,
        subtype: 'crushing' as const,
        properties: [],
        origin: { kind: 'ability' as const, id: 'test:profane-session-strike' },
      },
    };
    const profaneEnemy = {
      ...sourceEnemy,
      id: 'test:profane-session-enemy',
      name: 'Profane Session Enemy',
      tags: ['base:demonic'],
      attributes: { ...sourceEnemy.attributes, vigor: 100, resistance: 0, speed: 1_000 },
      hp: { current: 1_000, maximum: 1_000 },
      tenacity: { current: 0, maximum: 0 },
      actions: [attack],
      actionPriority: [attack.id],
      lootTableId: undefined,
    };
    const profaneExpedition = {
      ...sourceExpedition,
      id: 'test:profane-session-expedition',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'profane-enemy', enemyId: profaneEnemy.id, weight: 1 }],
    };
    const removalTagId = 'test:elf-profane-removal-reaction';
    const removalRewardId = 'test:elf-profane-removal-reward';
    const removalTag: EnemyTagDefinition = {
      id: removalTagId,
      category: 'behavior',
      name: 'Profane penalty removal reaction',
      description: 'Grants a persistent status when a defeated source removes its penalty.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['status.removed'],
      modifiers: [
        {
          id: `${removalTagId}:reward`,
          event: 'status.removed',
          conditions: [
            { path: 'status.id', op: 'eq', value: 'race:elf-profane-defeat-penalty' },
            { path: 'cause', op: 'eq', value: 'source_dead' },
            { path: 'removalOperation', op: 'eq', value: 'defeated_source_stack' },
          ],
          interactionId: `${removalTagId}:reward`,
          potency: 1,
          priority: 1,
          effect: {
            type: 'status_stack',
            value: {
              status: {
                id: removalRewardId,
                category: 'buff',
                potency: 1,
                counter: 0,
                persistent: true,
              },
              potencyPerTrigger: 1,
              sourcePath: 'actor.id',
            },
          },
        },
        {
          id: `${removalTagId}:temporary-status-reward`,
          event: 'status.removed',
          conditions: [
            { path: 'status.id', op: 'eq', value: 'test:elf-temporary-combat-status' },
            { path: 'removalOperation', op: 'eq', value: 'combat_end' },
          ],
          interactionId: `${removalTagId}:temporary-status-reward`,
          potency: 1,
          priority: 1,
          effect: {
            type: 'status_stack',
            value: {
              status: {
                id: 'test:elf-temporary-combat-reward',
                category: 'buff',
                potency: 1,
                counter: 0,
                persistent: true,
              },
              potencyPerTrigger: 1,
              sourcePath: 'actor.id',
            },
          },
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    };
    const elfRace = content.races.get('elf')!;
    const reactiveElfRace = {
      ...elfRace,
      combatTags: [...(elfRace.combatTags ?? []), removalTagId],
      combatStartEffects: [
        ...(elfRace.combatStartEffects ?? []),
        {
          id: 'test:elf-temporary-combat-status',
          category: 'buff',
          potency: 1,
          counter: 2,
          persistent: false,
        },
      ],
    };
    const sessionContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: profaneExpedition.id,
      }),
      expeditions: new Map(content.expeditions).set(profaneExpedition.id, profaneExpedition),
      enemies: new Map(content.enemies).set(profaneEnemy.id, profaneEnemy),
      enemyTags: new Map(content.enemyTags).set(removalTagId, removalTag),
      races: new Map(content.races).set('elf', reactiveElfRace),
    };
    const initial = createTestState();
    initial.character!.raceId = 'elf';
    initial.character!.attributes.physical = {
      vigor: 1,
      resistance: 0,
      speed: 1,
      dexterity: 1,
      precision: 1,
      strength: 1,
    };
    const started = enqueueSession(
      initial,
      { id: 'elf-profane-session', activityId, durationMs: 1 },
      sessionContent,
      1_000,
    );
    const completed = reconcileSessions(started, 1_001, sessionContent);

    expect(completed.character!.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({
        id: 'race:elf-profane-defeat-penalty',
        potency: 2,
        persistent: true,
        sourcePotencies: { [profaneEnemy.id]: 2 },
      }),
    );
    expect(completed.character!.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({ id: 'test:elf-temporary-combat-reward', persistent: true }),
    );
    const nextCombatActor = createCharacterCombatActor(
      completed.character!,
      sessionContent.items,
      sessionContent.rules.combat,
      [],
      sessionContent.races.get('elf'),
      sessionContent.systems,
      [...sessionContent.energies.values()],
      [...sessionContent.skills.values()],
    );
    expect(nextCombatActor.effects).toContainEqual(
      expect.objectContaining({
        id: 'race:elf-profane-defeat-penalty',
        potency: 2,
        sourcePotencies: { [profaneEnemy.id]: 2 },
      }),
    );

    const weakenedProfaneEnemy = {
      ...profaneEnemy,
      attributes: { ...profaneEnemy.attributes, speed: 1 },
      hp: { current: 1, maximum: 1 },
      actions: [],
      actionPriority: [],
    };
    const revengeContent = {
      ...sessionContent,
      enemies: new Map(sessionContent.enemies).set(profaneEnemy.id, weakenedProfaneEnemy),
    };
    completed.character!.attributes.physical.strength = 1_000;
    const revengeStarted = enqueueSession(
      completed,
      { id: 'elf-profane-revenge-session', activityId, durationMs: 1 },
      revengeContent,
      1_002,
    );
    const revenged = reconcileSessions(revengeStarted, 1_003, revengeContent);

    expect(revenged.character!.extensions.persistentCombatEffects).not.toContainEqual(
      expect.objectContaining({ id: 'race:elf-profane-defeat-penalty' }),
    );
    expect(revenged.character!.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({ id: removalRewardId, persistent: true }),
    );
  });

  it('persists Mutant Blood Curse through an offline expedition and treats it afterward', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const sourceExpedition = content.expeditions.get(activity.expeditionId!)!;
    const sourceEnemy = content.enemies.values().next().value!;
    const attack = {
      id: 'test:mutant-poison-session-attack',
      name: 'Toxic strike',
      kind: 'attack' as const,
      target: 'enemy' as const,
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical' as const,
        properties: [],
        origin: { kind: 'ability' as const, id: 'test:mutant-poison-session-attack' },
      },
      effects: [{ id: 'core:poison', category: 'dot', potency: 2, counter: 4 }],
    };
    const enemy = {
      ...sourceEnemy,
      id: 'test:mutant-poison-session-enemy',
      name: 'Mutant poison test enemy',
      tags: ['base:human'],
      attributes: { ...sourceEnemy.attributes, vigor: 1_000_000, resistance: 0, speed: 10 },
      hp: { current: 1_000_000, maximum: 1_000_000 },
      tenacity: { current: 0, maximum: 0 },
      actions: [attack],
      actionPriority: [attack.id],
      lootTableId: undefined,
    };
    const expedition = {
      ...sourceExpedition,
      id: 'test:mutant-poison-session-expedition',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'mutant-poison-enemy', enemyId: enemy.id, weight: 1 }],
    };
    const sessionContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: expedition.id,
      }),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character!.raceId = 'mutant';
    initial.character!.inventory['mutant-postcombat-treatment'] = 1;
    initial.character!.attributes.physical = {
      vigor: 100,
      resistance: 0,
      speed: 1,
      dexterity: 1,
      precision: 1,
      strength: 1,
    };
    const started = enqueueSession(
      initial,
      { id: 'mutant-poison-offline', activityId, durationMs: 2_000 },
      sessionContent,
      0,
    );
    const completed = reconcileSessions(started, 2_000, sessionContent);
    const persistent = completed.character!.extensions.persistentCombatEffects as Array<{
      id: string;
      persistent?: boolean;
      potency?: number;
    }>;

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(persistent).toContainEqual(
      expect.objectContaining({ id: 'core:poison', persistent: true, potency: 2 }),
    );
    const treated = consumeItem(
      completed,
      content,
      'mutant-postcombat-treatment',
      'mutant:offline-treatment',
      2_001,
    );
    expect(treated.character?.extensions.persistentCombatEffects).toEqual([]);
    expect(treated.events.map(({ type }) => type)).toContain('status.removed');
  });

  it('earns and persists Nephalem conviction through an offline expedition victory', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const sourceExpedition = content.expeditions.get(activity.expeditionId!)!;
    const sourceEnemy = content.enemies.values().next().value!;
    const enemy = {
      ...sourceEnemy,
      id: 'test:nephalem-conviction-enemy',
      name: 'Conviction Test Enemy',
      tags: ['base:human'],
      attributes: { ...sourceEnemy.attributes, speed: 1 },
      hp: { current: 1, maximum: 1 },
      tenacity: { current: 0, maximum: 0 },
      actions: [],
      actionPriority: [],
      lootTableId: undefined,
    };
    const expedition = {
      ...sourceExpedition,
      id: 'test:nephalem-conviction-expedition',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'conviction-enemy', enemyId: enemy.id, weight: 1 }],
    };
    const sessionContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: expedition.id,
      }),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character!.raceId = 'nephalem';
    initial.character!.attributes.physical = {
      vigor: 100,
      resistance: 10,
      speed: 100,
      dexterity: 100,
      precision: 100,
      strength: 100,
    };
    const started = enqueueSession(
      initial,
      { id: 'nephalem-conviction-offline', activityId, durationMs: 1 },
      sessionContent,
      0,
    );
    const completed = reconcileSessions(started, 1, sessionContent);

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(completed.character!.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({
        id: 'race:nephalem-conviction',
        potency: 1,
        counter: 0,
        persistent: true,
        sourcePotencies: { 'player:character-1': 1 },
      }),
    );
    const nextCombatActor = createCharacterCombatActor(
      completed.character!,
      content.items,
      content.rules.combat,
      [],
      content.races.get('nephalem'),
      content.systems,
      [...content.energies.values()],
      [...content.skills.values()],
    );
    expect(nextCombatActor.effects).toContainEqual(
      expect.objectContaining({ id: 'race:nephalem-conviction', potency: 1, persistent: true }),
    );
  });

  it('applies Ghost Rancor in the activity region during offline combat and persists its origin', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const sourceExpedition = content.expeditions.get(activity.expeditionId!)!;
    const sourceEnemy = content.enemies.values().next().value!;
    const enemy = {
      ...sourceEnemy,
      id: 'test:ghost-rancor-enemy',
      name: 'Rancor Test Target',
      tags: ['base:human'],
      hp: { current: 1, maximum: 1 },
      tenacity: { current: 0, maximum: 0 },
      massKg: 1,
      actions: [],
      actionPriority: [],
      lootTableId: undefined,
    };
    const expedition = {
      ...sourceExpedition,
      id: 'test:ghost-rancor-expedition',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'rancor-target', enemyId: enemy.id, weight: 1 }],
    };
    const sessionContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: expedition.id,
      }),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character!.raceId = 'ghost';
    initial.character!.racialAnchorRegionId = 'vaeloria';
    initial.character!.attributes.physical = {
      vigor: 100,
      resistance: 10,
      speed: 100,
      dexterity: 100,
      precision: 100,
      strength: 100,
    };
    initial.character!.attributes.energetic.chi = 100;
    initial.character!.energy = { affinity: 'aura', reserves: { aura: 100 } };
    const started = enqueueSession(
      initial,
      { id: 'ghost-rancor-offline', activityId, durationMs: 1 },
      sessionContent,
      0,
    );
    const completed = reconcileSessions(started, 1, sessionContent);
    const recordedCombat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(recordedCombat?.environment.regionId).toBe('apexia');
    expect(recordedCombat?.actors.find(({ side }) => side === 'party')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:fragile',
        potency: 4,
        persistent: true,
        source: { kind: 'race', id: 'base:ghost' },
      }),
    );
    expect(completed.character!.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({
        id: 'core:fragile',
        potency: 4,
        persistent: true,
        source: { kind: 'race', id: 'base:ghost' },
      }),
    );
  });

  it('absorbs 20 percent of a defeated Aura user’s Chi through offline combat and save state', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const sourceExpedition = content.expeditions.get(activity.expeditionId!)!;
    const sourceEnemy = content.enemies.values().next().value!;
    const enemy = {
      ...sourceEnemy,
      id: 'test:aura-chi-absorption-enemy',
      name: 'Cultivador de Aura',
      tags: [],
      energyPath: 'aura',
      energyPower: 1_000,
      attributes: { ...sourceEnemy.attributes, speed: 1 },
      hp: { current: 1, maximum: 1 },
      tenacity: { current: 0, maximum: 0 },
      actions: [],
      actionPriority: [],
      lootTableId: undefined,
    };
    const expedition = {
      ...sourceExpedition,
      id: 'test:aura-chi-absorption-expedition',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'aura-user', enemyId: enemy.id, weight: 1 }],
    };
    const sessionContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: expedition.id,
      }),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character!.energy = { affinity: 'aura', reserves: { aura: 0 } };
    initial.character!.attributes.energetic = { chi: 14_900 };
    initial.character!.attributes.physical = {
      vigor: 100,
      resistance: 10,
      speed: 100,
      dexterity: 100,
      precision: 100,
      strength: 100,
    };
    const started = enqueueSession(
      initial,
      { id: 'aura-chi-absorption-offline', activityId, durationMs: 1 },
      sessionContent,
      0,
    );
    const completed = reconcileSessions(started, 1, sessionContent);
    const reopened = reconcileSessions(completed, 86_401_000, sessionContent);

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(completed.character?.attributes.energetic.chi).toBe(15_100);
    expect(completed.character?.energy.reserves.aura).toBe(200);
    expect(completed.events).toContainEqual(
      expect.objectContaining({
        id: 'aura-chi-absorption-offline:energy-combat-reward:0:attribute:energy:chi',
        type: 'attribute.increased',
        attributeId: 'energy:chi',
        amount: 200,
        total: 15_100,
      }),
    );
    expect(reopened.character).toEqual(completed.character);
    expect(reopened.events).toEqual(completed.events);
  });

  it('reconciles a legacy character with no energy path without granting energy combat rewards', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.energy = { reserves: {} } as unknown as Character['energy'];
    const started = enqueueSession(
      initial,
      { id: 'legacy-energy-path', activityId: 'mining', durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(completed.character?.energy.affinity).toBeUndefined();
    expect(completed.character?.attributes.energetic.chi).toBeUndefined();
  });

  it('keeps legacy refreshes read-only and Kong ageless after his clock is anchored', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.raceId = 'kong';

    const refreshed = reconcileSessions(initial, 1_000, content);

    expect(refreshed).toBe(initial);
    expect(refreshed.character?.extensions.biologicalAge).toBeUndefined();

    const anchored = {
      ...initial,
      character: initializeBiologicalAge(initial.character!, 1_000),
    };
    const reconciled = reconcileSessions(
      anchored,
      1_000 + 100 * 365 * 24 * 60 * 60 * 1_000,
      content,
    );

    expect(anchored.character?.extensions.biologicalAge).toEqual({
      startedAt: 1_000,
      startingAgeYears: 18,
    });
    expect(
      getBiologicalAgeYears(
        reconciled.character!,
        content.races.get('kong'),
        1_000 + 100 * 365 * 24 * 60 * 60 * 1_000,
      ),
    ).toBe(18);
  });

  it('persists Oni devouring rewards and resets its need during an offline expedition', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const baseExpedition = content.expeditions.get(activity.expeditionId!)!;
    const human = content.enemies.get('core:p4-vaeloria-2')!;
    const devouringExpedition = {
      ...baseExpedition,
      id: 'test:oni-devouring',
      spawnIntervalMs: 1,
      encounters: [{ id: 'human-prey', enemyId: human.id, weight: 1 }],
    };
    const devouringHuman = {
      ...human,
      tags: ['base:human'],
      attributes: { ...human.attributes, speed: 101, strength: 60 },
      hp: { current: 1, maximum: 1 },
      actions: [],
      actionPriority: [],
    };
    const devouringContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: devouringExpedition.id,
      }),
      expeditions: new Map(content.expeditions).set(devouringExpedition.id, devouringExpedition),
      enemies: new Map(content.enemies).set(devouringHuman.id, devouringHuman),
    };
    const initial = createTestState();
    initial.character!.raceId = 'oni';
    initial.character!.attributes.physical = {
      vigor: 100,
      resistance: 100,
      speed: 100,
      dexterity: 100,
      precision: 100,
      strength: 100,
    };
    const started = enqueueSession(
      initial,
      { id: 'oni-devouring-session', activityId, durationMs: 1 },
      devouringContent,
      1_000,
    );
    const completed = reconcileSessions(started, 1_001, devouringContent);

    expect(completed.character!.attributes.physical.speed).toBe(105);
    expect(completed.character!.extensions.racialNeeds).toMatchObject({
      'human-flesh': { fedAt: 1_001, missedIntervals: 0 },
    });
    expect(completed.events).toContainEqual(
      expect.objectContaining({ type: 'racial.need.satisfied', needId: 'human-flesh' }),
    );
    expect(completed.events).toContainEqual(
      expect.objectContaining({
        type: 'attribute.increased',
        attributeId: 'physical:speed',
        amount: 5,
      }),
    );
    expect(reconcileSessions(completed, 86_401_001, devouringContent).character).toMatchObject({
      attributes: { physical: { speed: 105 } },
      extensions: {
        racialNeeds: { 'human-flesh': { fedAt: 1_001, missedIntervals: 0 } },
      },
    });
  });

  it('persists the Celestial Restriction life-force harvest from defeated enemies offline', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const baseExpedition = content.expeditions.get(activity.expeditionId!)!;
    const human = content.enemies.get('core:p4-vaeloria-2')!;
    const prey = {
      ...human,
      attributes: {
        vigor: 10,
        resistance: 20,
        speed: 101,
        dexterity: 30,
        precision: 40,
        strength: 60,
      },
      hp: { current: 1, maximum: 1 },
      actions: [],
      actionPriority: [],
    };
    const expedition = {
      ...baseExpedition,
      id: 'test:celestial-harvest',
      spawnIntervalMs: 1,
      encounters: [{ id: 'vital-prey', enemyId: prey.id, weight: 1 }],
    };
    const harvestContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: expedition.id,
      }),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(prey.id, prey),
    };
    const complete = (stage: 'incomplete' | 'celestial-restriction') => {
      const initial = createTestState();
      initial.character!.level = 100;
      initial.character!.attributes.physical = {
        vigor: 100,
        resistance: 100,
        speed: 100,
        dexterity: 100,
        precision: 100,
        strength: 100,
      };
      initial.character!.energy = {
        affinity: 'unaffiliated',
        unaffiliatedStage: stage,
        reserves: {},
      };
      const started = enqueueSession(
        initial,
        { id: `celestial-harvest-${stage}`, activityId, durationMs: 1 },
        harvestContent,
        1_000,
      );
      return reconcileSessions(started, 1_001, harvestContent);
    };
    const incomplete = complete('incomplete');
    const celestial = complete('celestial-restriction');

    expect(incomplete.character!.attributes.physical.speed).toBe(100);
    expect(celestial.character!.attributes.physical.speed).toBe(110);
    expect(celestial.events).toContainEqual(
      expect.objectContaining({
        type: 'attribute.increased',
        attributeId: 'physical:speed',
        amount: 10,
      }),
    );
    expect(reconcileSessions(celestial, 2_001, harvestContent).character).toMatchObject({
      attributes: { physical: { speed: 110 } },
    });
  });

  it('saves Angel banishment outcomes and excludes the enemy from later offline sessions', () => {
    const content = loadOfficialContent();
    const activityId = 'expedition:apexia:quest:1';
    const activity = content.activities.get(activityId)!;
    const expedition = content.expeditions.get(activity.expeditionId!)!;
    const ghost = content.enemies.get('core:echo-wraith')!;
    const banishmentContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, {
        ...activity,
        expeditionId: 'test:angel-banishment',
      }),
      expeditions: new Map(content.expeditions).set('test:angel-banishment', {
        ...expedition,
        id: 'test:angel-banishment',
        spawnIntervalMs: 1,
        encounters: [{ id: 'ghost', enemyId: ghost.id, weight: 1 }],
      }),
      enemies: new Map(content.enemies).set(ghost.id, {
        ...ghost,
        tags: ['base:ghost'],
        hp: { current: 100, maximum: 100 },
        tenacity: { current: 0, maximum: 0 },
        actions: [],
      }),
    };
    const state = createTestState();
    state.character!.raceId = 'angel';
    const first = reconcileSessions(
      enqueueSession(
        state,
        { id: 'angel-banishment-session', activityId, durationMs: 1 },
        banishmentContent,
        0,
      ),
      1,
      banishmentContent,
    );

    const banishedUntil = first.combatRecords?.[0]?.combats[0]?.actors.find(
      ({ speciesId }) => speciesId === 'core:echo-wraith',
    )?.banishedUntil;
    expect(first.enemyBanishments).toEqual({ 'core:echo-wraith': banishedUntil });
    expect(first.combatRecords?.[0]?.combats[0]?.actors).toContainEqual(
      expect.objectContaining({
        speciesId: 'core:echo-wraith',
        state: 'banished',
        banishedUntil,
      }),
    );
    expect(first.events).toContainEqual(
      expect.objectContaining({
        type: 'enemy.banished',
        enemyId: 'core:echo-wraith',
        destination: 'perda de forma',
        expiresAt: banishedUntil,
      }),
    );

    const second = reconcileSessions(
      enqueueSession(
        first,
        { id: 'angel-banishment-resume', activityId, durationMs: 1 },
        banishmentContent,
        1,
      ),
      2,
      banishmentContent,
    );
    expect(second.enemyBanishments).toEqual(first.enemyBanishments);
    expect(
      second.combatRecords?.find(({ id }) => id === 'angel-banishment-resume')?.combats,
    ).toEqual([]);
  });

  it('starts a declarative activity and awards its saved result once after offline time', () => {
    const initial = createTestState();
    delete initial.enemyBanishments;
    const started = enqueueSession(initial, newTestSession('s1'), testCatalog, 1_000);
    const completeAt = 1_000 + 1_800_000;
    const completed = reconcileSessions(started, completeAt, testCatalog);
    const reopened = reconcileSessions(completed, completeAt + 86_400_000, testCatalog);

    expect(started.queue).toEqual(['s1']);
    expect(started.sessions[0]?.status).toBe('active');
    expect(completed.queue).toEqual([]);
    expect(completed.sessions[0]?.status).toBe('completed');
    expect(completed.character?.inventory['iron-ore']).toBe(2);
    expect(completed.character?.experience).toEqual({ current: 20, total: 120 });
    expect(completed.character?.level).toBe(2);
    expect(completed.enemyBanishments).toEqual({});
    expect(reopened.character).toEqual(completed.character);
    expect(reopened.events).toEqual(completed.events);
    expect(completed.events.map((event) => event.type)).toEqual([
      'session.started',
      'session.completed',
      'reward.granted',
      'item.acquired',
      'experience.gained',
      'level.increased',
      'attribute.points_awarded',
      'activity.completed',
    ]);
  });

  it('reconciles persistent racial needs while idle between offline sessions', () => {
    const state = createTestState();
    state.character!.raceId = 'vampire';
    state.character!.extensions.racialNeeds = {
      blood: { fedAt: 0, observedAt: 0, missedIntervals: 0 },
    };

    const reconciled = reconcileSessions(state, 4 * 86_400_000, loadOfficialContent());

    expect(reconciled.character?.extensions.racialNeeds).toMatchObject({
      blood: { fedAt: 0, missedIntervals: 4 },
    });
    expect(
      getRacialNeedPenalties(reconciled.character!, loadOfficialContent().races.get('vampire')!)
        .suppressedPowerIds,
    ).toHaveLength(1);
  });

  it('reconciles Nephalem wing sacrifices and irreversible attribute loss while idle offline', () => {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const state = createTestState();
    const wishTime = 1_800_000_000_000;
    let character: Character = {
      ...state.character!,
      raceId: race.id,
      inventory: { 'alchemical-implant-01': 4 },
      attributes: {
        ...state.character!.attributes,
        physical: {
          vigor: 100,
          resistance: 100,
          speed: 100,
          dexterity: 100,
          precision: 100,
          strength: 100,
        },
      },
    };
    for (const [index, effect] of getSacrificialWishEffects(race, content).slice(0, 4).entries()) {
      character = grantSacrificialWish(
        character,
        race,
        content,
        {
          effectId: effect.id,
          sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
        },
        wishTime + index,
      );
    }
    state.character = character;

    const reconciled = reconcileSessions(
      state,
      wishTime + 3 + 2 * race.racialMechanics!.sacrificialWishes!.attributeDecayIntervalMs,
      content,
    );

    expect(reconciled.character?.attributes.physical).toEqual({
      vigor: 81,
      resistance: 81,
      speed: 81,
      dexterity: 81,
      precision: 81,
      strength: 81,
    });
    expect(reconciled.character?.extensions.progressionLocked).toBe(true);
    expect(reconciled.character?.extensions.persistentCombatEffects).toHaveLength(4);
  });

  it('does not train attributes after the fourth Nephalem wish locks progression', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character!.extensions.progressionLocked = true;
    const startingStrength = state.character!.attributes.physical.strength;
    const started = enqueueSession(
      state,
      { id: 'locked-training', activityId: 'train-physical', durationMs: 1 },
      content,
      1_000,
    );

    const completed = reconcileSessions(started, 1_001, content);

    expect(completed.character?.attributes.physical.strength).toBe(startingStrength);
    expect(completed.character?.experience.total).toBeGreaterThan(0);
    expect(completed.character?.skills['physical-training']?.experience).toBeGreaterThan(0);
  });

  it('activates the Oni hunger status after an offline week', () => {
    const state = createTestState();
    state.character!.raceId = 'oni';
    state.character!.extensions.racialNeeds = {
      'human-flesh': { fedAt: 0, observedAt: 0, missedIntervals: 0 },
    };
    const content = loadOfficialContent();
    const oni = content.races.get('oni')!;

    const reconciled = reconcileSessions(state, 7 * 86_400_000, content);

    expect(reconciled.character?.extensions.racialNeeds).toMatchObject({
      'human-flesh': { fedAt: 0, missedIntervals: 1 },
    });
    expect(getRacialNeedStatusEffects(reconciled.character!, oni)).toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds', potency: 1, persistent: true }),
    );
  });

  it('persists transformed Vampire allies through a completed offline expedition session', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character!.raceId = 'vampire';
    const activityId = 'expedition:apexia:quest:1';
    const activity = {
      ...content.activities.get(activityId)!,
      expeditionId: 'test:vampire-turning',
    };
    const enemy = {
      ...content.enemies.get('core:quarry-stalker')!,
      id: 'test:weak-enemy',
      name: 'Alvo debilitado',
      description: 'Alvo fraco para validar conversão persistente.',
      tags: [],
      level: 1,
      attributes: { vigor: 1, resistance: 0, speed: 1, dexterity: 1, precision: 1, strength: 1 },
      hp: { current: 1, maximum: 100 },
      tenacity: { current: 0, maximum: 0 },
      energy: {},
      equipment: [],
      actions: [],
      effects: [],
      policy: { id: 'base:idle', rules: [] },
      actionPriority: [],
      mitigation: { physical: 0, magical: 0 },
      position: { x: 1, y: 0 },
      experience: 0,
    };
    const expedition = {
      ...content.expeditions.get('expedition:apexia:quest:1')!,
      id: 'test:vampire-turning',
      name: 'Conversão vampírica',
      description: 'Expedição reduzida de teste.',
      activityKind: 'quest' as const,
      spawnIntervalMs: 1,
      deathRewardRetention: 1,
      environment: {},
      encounters: [{ id: 'weak-target', enemyId: enemy.id, weight: 1 }],
    };
    const quickContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, activity),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const started = enqueueSession(
      state,
      { id: 'offline-thrall-session', activityId, durationMs: 1 },
      quickContent,
      0,
    );

    const completed = reconcileSessions(started, 1, quickContent);

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(completed.combatRecords?.[0]?.combats[0]?.actors).toContainEqual(
      expect.objectContaining({ speciesId: 'vampire', side: 'party', state: 'alive' }),
    );
    expect(completed.character?.extensions.controlledEntities).toHaveLength(1);
    expect(completed.character?.extensions.controlledEntities).toEqual([
      expect.objectContaining({ speciesId: 'vampire', side: 'party', state: 'ready' }),
    ]);
  });

  it('uses the saved Dragon partial form in an offline expedition combat snapshot', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character = {
      ...state.character!,
      id: 'offline-partial-dragon',
      raceId: 'dragon',
      racialForm: 'partial',
      attributes: {
        ...state.character!.attributes,
        physical: { vigor: 6, resistance: 8, speed: 12, dexterity: 6, precision: 4, strength: 10 },
      },
    };
    const activityId = 'expedition:apexia:quest:1';
    const activity = {
      ...content.activities.get(activityId)!,
      expeditionId: 'test:offline-partial-dragon',
    };
    const enemy = {
      ...content.enemies.get('core:quarry-stalker')!,
      id: 'test:offline-partial-dragon-target',
      name: 'Alvo da Forma Parcial',
      description: 'Alvo fraco para validar a transformação persistida.',
      tags: [],
      level: 1,
      attributes: { vigor: 1, resistance: 0, speed: 1, dexterity: 1, precision: 1, strength: 1 },
      hp: { current: 1, maximum: 100 },
      tenacity: { current: 0, maximum: 0 },
      energy: {},
      equipment: [],
      actions: [],
      effects: [],
      policy: { id: 'base:idle', rules: [] },
      actionPriority: [],
      mitigation: { physical: 0, magical: 0 },
      position: { x: 1, y: 0 },
      experience: 0,
    };
    const expedition = {
      ...content.expeditions.get('expedition:apexia:quest:1')!,
      id: 'test:offline-partial-dragon',
      name: 'Forma Parcial em Expedição',
      description: 'Combate curto para validar a forma salva.',
      activityKind: 'quest' as const,
      spawnIntervalMs: 1,
      deathRewardRetention: 1,
      environment: {},
      encounters: [{ id: 'partial-form-target', enemyId: enemy.id, weight: 1 }],
    };
    const quickContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, activity),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const started = enqueueSession(
      state,
      { id: 'offline-partial-dragon-session', activityId, durationMs: 1 },
      quickContent,
      0,
    );
    const completed = reconcileSessions(started, 1, quickContent);
    const combatActors = completed.combatRecords?.[0]?.combats[0]?.actors ?? [];
    const dragonActor = combatActors.find(
      ({ speciesId, side }) => speciesId === 'dragon' && side === 'party',
    );

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combatActors).toContainEqual(
      expect.objectContaining({ speciesId: 'dragon', side: 'party' }),
    );
    expect(dragonActor).toMatchObject({
      speciesId: 'dragon',
      side: 'party',
      attributes: { vigor: 9, resistance: 12, speed: 18, dexterity: 9, precision: 6, strength: 15 },
      hp: { maximum: 45 },
      tenacity: { maximum: 120 },
    });
  });

  it('keeps Kong attack memory and its repeated-attack response in an offline expedition', () => {
    const official = loadOfficialContent();
    const state = createTestState();
    state.character = { ...state.character!, id: 'offline-kong-eyes', raceId: 'kong' };
    const activityId = 'expedition:apexia:quest:1';
    const activity = { ...official.activities.get(activityId)!, expeditionId: 'test:kong-eyes' };
    const sourceEnemy = official.enemies.get('core:quarry-stalker')!;
    const repeatedAttack: CombatAction = {
      id: 'test:kong-eyes-repeated-strike',
      name: 'Golpe memorizável',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1,
      accuracy: 1,
      maxUsesPerCombat: 2,
      properties: ['ranged'],
      damage: {
        amount: 1,
        channel: 'physical',
        properties: [],
        origin: { kind: 'ability', id: 'test:kong-eyes-repeated-strike' },
      },
    };
    const enemy = {
      ...sourceEnemy,
      id: 'test:kong-eyes-enemy',
      name: 'Alvo repetitivo',
      level: 1,
      hp: { current: 20, maximum: 20 },
      actions: [repeatedAttack],
      actionPriority: [repeatedAttack.id],
    } as typeof sourceEnemy;
    const expedition = {
      ...official.expeditions.get('expedition:apexia:quest:1')!,
      id: 'test:kong-eyes',
      name: 'Iluminação nos Olhos',
      description: 'Teste de repetição de ataque em combate offline.',
      activityKind: 'quest' as const,
      spawnIntervalMs: 1,
      deathRewardRetention: 1,
      environment: {},
      encounters: [{ id: 'kong-eyes-target', enemyId: enemy.id, weight: 1 }],
    };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activityId, activity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const started = enqueueSession(
      state,
      { id: 'offline-kong-eyes-session', activityId, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];
    const kong = combat?.actors.find(
      ({ speciesId, side }) => speciesId === 'kong' && side === 'party',
    );

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combat?.log.filter(({ actionId }) => actionId === repeatedAttack.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          effectsApplied: expect.arrayContaining([`memorized-action:${repeatedAttack.id}`]),
        }),
        expect.objectContaining({
          targetId: kong?.id,
          effectsApplied: expect.arrayContaining([`${kong?.id}:core:haste`]),
        }),
      ]),
    );
    expect(kong?.rememberedActionIds).toContain(repeatedAttack.id);
  });

  it('applies the Kong golden tiara penalties during offline combat reconciliation', () => {
    const official = loadOfficialContent();
    const state = createTestState();
    state.character = { ...state.character!, id: 'offline-kong-tiara', raceId: 'kong' };
    const race = official.races.get('kong')!;
    const inactiveKong = {
      ...race,
      racialMechanics: { ...race.racialMechanics, autonomousActions: false },
    } as typeof race;
    const activityId = 'expedition:apexia:quest:1';
    const content = {
      ...official,
      races: new Map(official.races).set('kong', inactiveKong),
    };
    const started = enqueueSession(
      state,
      { id: 'offline-kong-tiara-session', activityId, durationMs: 1 },
      content,
      0,
    );

    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];
    const kong = combat?.actors.find(
      ({ speciesId, side }) => speciesId === 'kong' && side === 'party',
    );

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(kong?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds', potency: 5, counter: 3 }),
        expect.objectContaining({ id: 'core:fragile', potency: 2, counter: 3 }),
      ]),
    );
    expect(
      combat?.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === kong?.id &&
          effectsApplied.includes(`${kong.id}:core:painful-wounds`) &&
          effectsApplied.includes(`${kong.id}:core:fragile`),
      ),
    ).toBe(true);
  });

  it('applies Kong Jade King wrath to holy attacks in offline combat', () => {
    const official = loadOfficialContent();
    const state = createTestState();
    state.character = { ...state.character!, id: 'offline-kong-jade', raceId: 'kong' };
    const race = official.races.get('kong')!;
    const holyStrike: CombatAction = {
      id: 'test:kong-offline-holy-strike',
      name: 'Golpe sagrado',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 100_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'magical',
        element: 'holy',
        properties: [],
        origin: { kind: 'ability', id: 'test:kong-offline-holy-strike' },
      },
    };
    const activeKong = {
      ...race,
      combatActions: [...(race.combatActions ?? []), holyStrike],
      combatPolicy: {
        id: 'test:kong-offline-holy-priority',
        rules: [{ actionId: holyStrike.id, priority: 10_000, conditions: [] }],
      },
    } as typeof race;
    const activityId = 'expedition:apexia:quest:1';
    const baseActivity = official.activities.get(activityId)!;
    const sourceEnemy = official.enemies.get('core:quarry-stalker')!;
    const enemy = {
      ...sourceEnemy,
      id: 'test:kong-jade-enemy',
      name: 'Alvo da Ira do Rei de Jade',
      hp: { current: 1, maximum: 1 },
      actions: [],
      actionPriority: [],
    } as typeof sourceEnemy;
    const expedition = {
      ...official.expeditions.get(baseActivity.expeditionId!)!,
      id: 'test:kong-jade-expedition',
      name: 'Ira do Rei de Jade',
      description: 'Teste da reação sagrada em uma expedição offline.',
      spawnIntervalMs: 100_000,
      deathRewardRetention: 1,
      encounters: [{ id: 'kong-jade-target', enemyId: enemy.id, weight: 1 }],
      environment: {},
    };
    const activity = { ...baseActivity, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activityId, activity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
      races: new Map(official.races).set('kong', activeKong),
    };
    const started = enqueueSession(
      state,
      { id: 'offline-kong-jade-session', activityId, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];

    expect(completed.sessions[0]?.status).toBe('completed');
    const holyStrikeLog = combat?.log.find(({ actionId }) => actionId === holyStrike.id);
    expect(holyStrikeLog?.effectsApplied).toEqual(
      expect.arrayContaining([
        `${holyStrikeLog?.targetId}:core:confusion`,
        `${holyStrikeLog?.targetId}:core:fragile`,
      ]),
    );
  });

  it('persists Kong bronze-skin selection and its charge cost through offline combat', () => {
    const official = loadOfficialContent();
    const state = createTestState();
    state.character = {
      ...state.character!,
      id: 'offline-kong-bronze',
      raceId: 'kong',
      racialPreferences: { kongJadeWrathMode: 'bronze-skin' },
    };
    const race = official.races.get('kong')!;
    const chargeAction: CombatAction = {
      id: 'test:kong-offline-charge',
      name: 'Carga de teste',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      requirements: [{ path: 'actor.effects', operator: 'not_includes_id', value: 'core:charge' }],
      effects: [{ id: 'core:charge', category: 'buff', potency: 4, counter: 99 }],
    };
    const bronzeAction = race.combatActions!.find(({ id }) => id === 'race:kong-bronze-skin')!;
    const holyStrike: CombatAction = {
      id: 'test:kong-offline-bronze-holy-strike',
      name: 'Golpe sagrado',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'magical',
        element: 'holy',
        properties: [],
        origin: { kind: 'ability', id: 'test:kong-offline-bronze-holy-strike' },
      },
    };
    const bronzeKong = {
      ...race,
      combatActions: [chargeAction, bronzeAction, holyStrike],
      combatPolicy: {
        id: 'test:kong-offline-bronze-priority',
        rules: [
          { actionId: chargeAction.id, priority: 30_000, conditions: chargeAction.requirements },
          { actionId: bronzeAction.id, priority: 20_000, conditions: [] },
          { actionId: holyStrike.id, priority: 10_000, conditions: [] },
        ],
      },
    } as typeof race;
    const activityId = 'expedition:apexia:quest:1';
    const baseActivity = official.activities.get(activityId)!;
    const sourceEnemy = official.enemies.get('core:quarry-stalker')!;
    const enemy = {
      ...sourceEnemy,
      id: 'test:kong-bronze-enemy',
      name: 'Alvo da Pele de Bronze',
      hp: { current: 1, maximum: 1 },
      actions: [],
      actionPriority: [],
    } as typeof sourceEnemy;
    const expedition = {
      ...official.expeditions.get(baseActivity.expeditionId!)!,
      id: 'test:kong-bronze-expedition',
      name: 'Pele de Bronze',
      description: 'Teste da postura racial em uma expedição offline.',
      spawnIntervalMs: 100_000,
      deathRewardRetention: 1,
      encounters: [{ id: 'kong-bronze-target', enemyId: enemy.id, weight: 1 }],
      environment: {},
    };
    const activity = { ...baseActivity, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activityId, activity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
      races: new Map(official.races).set('kong', bronzeKong),
    };
    const started = enqueueSession(
      state,
      { id: 'offline-kong-bronze-session', activityId, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);
    const combat = completed.combatRecords?.[0]?.combats[0];
    const stanceLog = combat?.log.find(({ actionId }) => actionId === bronzeAction.id);
    const holyStrikeLog = combat?.log.find(({ actionId }) => actionId === holyStrike.id);

    expect(completed.character?.racialPreferences?.kongJadeWrathMode).toBe('bronze-skin');
    expect(stanceLog?.effectsApplied).toEqual(
      expect.arrayContaining(['charge-consumed:core:charge', 'core:bronze-skin']),
    );
    expect(holyStrikeLog?.effectsApplied).not.toEqual(
      expect.arrayContaining([
        `${holyStrikeLog?.targetId}:core:confusion`,
        `${holyStrikeLog?.targetId}:core:fragile`,
      ]),
    );
  });

  it('summons Kong hair clones offline and keeps their cooldown across encounters', () => {
    const official = loadOfficialContent();
    const state = createTestState();
    state.character = { ...state.character!, id: 'offline-kong-clone', raceId: 'kong' };
    const activityId = 'expedition:apexia:quest:1';
    const baseActivity = official.activities.get(activityId)!;
    const sourceEnemy = official.enemies.get('core:quarry-stalker')!;
    const enemy = {
      ...sourceEnemy,
      id: 'test:kong-clone-dummy',
      name: 'Alvo de expedição',
      hp: { current: 1, maximum: 1 },
      actions: [],
      actionPriority: [],
    } as typeof sourceEnemy;
    const expedition = {
      ...official.expeditions.get(baseActivity.expeditionId!)!,
      id: 'test:kong-clone-expedition',
      name: 'Teste dos Clones de Fio',
      description: 'Confirma a invocação automática em sessão offline.',
      spawnIntervalMs: 5_000,
      encounters: [{ id: 'kong-clone-target', enemyId: enemy.id, weight: 1 }],
      environment: {},
    };
    const activity = { ...baseActivity, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activityId, activity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };

    const started = enqueueSession(
      state,
      { id: 'offline-kong-clone-session', activityId, durationMs: 10_000 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 10_000, content);
    const combats = completed.combatRecords?.[0]?.combats ?? [];
    const firstCombat = combats[0];
    const secondCombat = combats[1];
    const clone = firstCombat?.actors.find(
      ({ summonedByActionId }) => summonedByActionId === 'race:kong-wire-clones',
    );
    const riderId = `player:${state.character?.id}`;
    const firstRider = firstCombat?.actors.find(({ id }) => id === riderId);
    const secondRider = secondCombat?.actors.find(({ id }) => id === riderId);

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(combats).toHaveLength(2);
    expect(firstRider).toMatchObject({
      mount: { id: 'race:kong-nimbus', speedMultiplier: 4, speed: expect.any(Number) },
      tags: expect.arrayContaining(['base:flying']),
    });
    expect(secondRider?.mount?.id).toBe('race:kong-nimbus');
    expect(firstCombat?.log.some(({ actionId }) => actionId === 'race:kong-cloud-step')).toBe(true);
    expect(clone).toMatchObject({
      name: state.character?.name,
      speciesId: 'kong',
      tags: expect.arrayContaining(['race:kong-hair-clone']),
      hp: { current: 1, maximum: 1 },
      summonedByActionId: 'race:kong-wire-clones',
    });
    expect(firstCombat?.log.some(({ actionId }) => actionId === 'race:kong-wire-clones')).toBe(
      true,
    );
    expect(secondCombat?.log.some(({ actionId }) => actionId === 'race:kong-wire-clones')).toBe(
      false,
    );
  });

  it('persists an Intelligent Weapon carrier through successive offline expedition sessions', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character!.raceId = 'intelligent-weapon';
    const weaponRace = content.races.get('intelligent-weapon')!;
    state.character = selectRacialPreferenceFromRegistry(
      state.character!,
      weaponRace,
      'carrier',
      'core:p4-vaeloria-2',
      content.enemies.values(),
    );
    const activityId = 'expedition:apexia:quest:1';
    const activity = {
      ...content.activities.get(activityId)!,
      expeditionId: 'test:intelligent-weapon-carrier',
    };
    const enemy = {
      ...content.enemies.get('core:quarry-stalker')!,
      id: 'test:unarmed-enemy',
      name: 'Alvo sem combate',
      tags: [],
      level: 1,
      attributes: { vigor: 1, resistance: 0, speed: 1, dexterity: 1, precision: 1, strength: 1 },
      hp: { current: 1, maximum: 100 },
      tenacity: { current: 0, maximum: 0 },
      energy: {},
      equipment: [],
      actions: [],
      effects: [],
      policy: { id: 'base:idle', rules: [] },
      actionPriority: [],
      mitigation: { physical: 0, magical: 0 },
      position: { x: 1, y: 0 },
      experience: 0,
    };
    const expedition = {
      ...content.expeditions.get('expedition:apexia:quest:1')!,
      id: 'test:intelligent-weapon-carrier',
      name: 'Vínculo da arma',
      description: 'Expedição reduzida para validar o portador persistente.',
      activityKind: 'quest' as const,
      spawnIntervalMs: 1,
      deathRewardRetention: 1,
      environment: {},
      encounters: [{ id: 'unarmed-target', enemyId: enemy.id, weight: 1 }],
    };
    const sessionContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, activity),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const firstStarted = enqueueSession(
      state,
      { id: 'offline-weapon-carrier-first', activityId, durationMs: 1 },
      sessionContent,
      0,
    );
    const firstCompleted = reconcileSessions(firstStarted, 1, sessionContent);
    const carrier = (firstCompleted.character?.extensions.controlledEntities as CombatActor[])[0]!;

    expect(firstCompleted.sessions[0]?.status).toBe('completed');
    expect(firstCompleted.combatRecords?.[0]?.combats[0]?.actors).toContainEqual(
      expect.objectContaining({ id: carrier.id, speciesId: carrier.speciesId, side: 'party' }),
    );
    expect(carrier).toMatchObject({
      speciesId: 'core:p4-vaeloria-2',
      racialCarrierPreferenceId: 'carrier',
      side: 'party',
      state: 'ready',
    });

    const secondStarted = enqueueSession(
      firstCompleted,
      { id: 'offline-weapon-carrier-second', activityId, durationMs: 1 },
      sessionContent,
      1,
    );
    const secondCompleted = reconcileSessions(secondStarted, 2, sessionContent);
    expect(secondCompleted.combatRecords?.[1]?.combats[0]?.actors).toContainEqual(
      expect.objectContaining({ id: carrier.id, side: 'party' }),
    );
    expect(secondCompleted.character?.extensions.controlledEntities).toContainEqual(
      expect.objectContaining({ id: carrier.id, racialCarrierPreferenceId: 'carrier' }),
    );
  });

  it('persists true-name servitude and its transformed Kitsune through offline sessions', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character!.extensions.knownTrueNames = ['Sora'];
    const activityId = 'expedition:apexia:quest:1';
    const activity = {
      ...content.activities.get(activityId)!,
      expeditionId: 'test:true-name-servitude',
    };
    const enemy = content.enemies.get('core:p4-kitsune-sora')!;
    const expedition = {
      ...content.expeditions.get('core:p4-apexia-quest-1')!,
      id: 'test:true-name-servitude',
      name: 'O nome da raposa',
      description: 'Expedição reduzida para validar a maldição de nome verdadeiro.',
      activityKind: 'quest' as const,
      spawnIntervalMs: 1,
      deathRewardRetention: 1,
      environment: {},
      encounters: [{ id: 'known-name-target', enemyId: enemy.id, weight: 1 }],
    };
    const sessionContent = {
      ...content,
      activities: new Map(content.activities).set(activityId, activity),
      expeditions: new Map(content.expeditions).set(expedition.id, expedition),
      enemies: new Map(content.enemies).set(enemy.id, enemy),
    };
    const started = enqueueSession(
      state,
      { id: 'offline-true-name-session', activityId, durationMs: 1 },
      sessionContent,
      0,
    );

    const completed = reconcileSessions(started, 1, sessionContent);
    const savedServant = (completed.character?.extensions.controlledEntities as CombatActor[])[0]!;

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(savedServant).toMatchObject({
      speciesId: enemy.id,
      name: enemy.name,
      trueName: 'sora',
      side: 'party',
      effects: [
        expect.objectContaining({
          id: 'core:true-name-servitude',
          persistent: true,
          sourceActorId: 'player:character-1',
        }),
      ],
    });
    expect(
      completed.combatRecords?.[0]?.combats[0]?.actors.find(({ id }) => id === savedServant.id),
    ).toMatchObject({ side: 'party', trueName: 'sora' });

    const nextStarted = enqueueSession(
      completed,
      { id: 'offline-true-name-next-session', activityId, durationMs: 1 },
      sessionContent,
      1,
    );
    const nextCompleted = reconcileSessions(nextStarted, 2, sessionContent);
    expect(
      nextCompleted.combatRecords?.[1]?.combats[0]?.actors.find(({ id }) => id === savedServant.id),
    ).toMatchObject({ side: 'party', trueName: 'sora' });
    expect(nextCompleted.character?.extensions.controlledEntities).toHaveLength(2);
  });

  it('applies racial yields, skill progression, and Fragment earnings once per completed activity', () => {
    const content = loadContentPacks([
      testPack,
      {
        manifest: { id: 'test.progression', name: 'Progression Test', version: '1.0.0' },
        records: [
          {
            ...testPack.records[0],
            activityBonuses: [{ skillId: 'mining-skill', yieldMultiplier: 3 }],
          },
          {
            ...testPack.records[3],
            skillId: 'mining-skill',
            skillExperience: 250,
            fragmentReward: 7,
            outputItemId: 'iron-ore',
          },
        ],
      },
    ]);
    const initial = createTestState();
    initial.character!.extensions.unlockedRegions = [1, 'apexia'];
    const started = enqueueSession(initial, newTestSession('progression'), content, 0);
    const completed = reconcileSessions(started, 1_800_000, content);
    const reopened = reconcileSessions(completed, 3_600_000, content);

    expect(completed.character?.inventory['iron-ore']).toBe(6);
    expect(completed.character?.skills['mining-skill']).toMatchObject({ level: 3, experience: 50 });
    expect((completed.character?.extensions.wallet as Record<string, number>).fragments).toBe(7);
    expect(completed.events.map((event) => event.type)).toContain('activity.completed');
    expect(completed.events.map((event) => event.type)).toContain('currency.earned');
    expect(reopened.character).toEqual(completed.character);
    expect(reopened.events).toEqual(completed.events);
  });

  it('applies the Dwarf Sem Vínculo penalty to magical skill learning in offline sessions', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.raceId = 'dwarf';
    initial.character!.extensions.unlockedRegions = [1, 'apexia'];
    const started = enqueueSession(
      initial,
      { id: 'dwarf-sem-vinculo', activityId: 'spell-research', durationMs: 300_000 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 300_000, content);
    const reopened = reconcileSessions(completed, 600_000, content);

    expect(completed.character?.skills['magic-skill']).toMatchObject({ level: 1, experience: 12 });
    expect(reopened.character?.skills['magic-skill']).toEqual(
      completed.character?.skills['magic-skill'],
    );
  });

  it('applies valid yield milestones while ignoring malformed or unrelated effects', () => {
    const content = loadContentPacks([
      {
        manifest: { id: 'test.yield-effects', name: 'Yield effects', version: '1.0.0' },
        records: testPack.records.map((record) => {
          if (record.id === 'mining')
            return { ...record, skillId: 'mining-skill', outputItemId: 'iron-ore' };
          if (record.id === 'mining-skill') {
            return {
              ...record,
              milestones: [
                {
                  level: 1,
                  name: 'Yield rules',
                  effects: [
                    { type: 'yield_multiplier', value: 2 },
                    { type: 'yield_multiplier', value: 'bad' },
                    { type: 'yield_multiplier', value: Number.POSITIVE_INFINITY },
                    { type: 'yield_multiplier', value: 0 },
                    { type: 'unrelated', value: 10 },
                  ],
                },
              ],
            };
          }
          return record;
        }),
      },
    ]);
    const started = enqueueSession(
      createTestState(),
      newTestSession('yield-rules', 10),
      content,
      0,
    );
    const completed = reconcileSessions(started, 10, content);
    expect(completed.character?.inventory['iron-ore']).toBe(4);
  });

  it('applies declared physical and energy training when offline sessions complete', () => {
    const content = loadContentPacks([
      testPack,
      {
        manifest: { id: 'test.training', name: 'Training', version: '1.0.0' },
        records: [
          {
            ...testPack.records[3],
            skillId: 'mining-skill',
            trainingEffect: { attributeId: 'energy:chi', amount: 2 },
          },
          {
            ...testPack.records[6],
            milestones: [
              { level: 1, name: 'Test discipline', effects: [{ type: 'training_gain', value: 3 }] },
            ],
          },
        ],
      },
    ]);
    const started = enqueueSession(createTestState(), newTestSession('training'), content, 0);
    const completed = reconcileSessions(started, 1_800_000, content);
    const reopened = reconcileSessions(completed, 3_600_000, content);
    expect(completed.character?.attributes.energetic.chi).toBe(6);
    expect(completed.events.map((event) => event.type)).toContain('attribute.increased');
    expect(reopened.character).toEqual(completed.character);
    expect(reopened.events).toEqual(completed.events);
  });

  it('unlocks Equal to Heavens Aura storage at the training milestone during offline reconciliation', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.energy = { affinity: 'aura', reserves: { aura: 0 } };
    initial.character!.attributes.energetic = { chi: 99_990 };
    const started = enqueueSession(
      initial,
      { id: 'aura-realm-milestone', activityId: 'meditate-aura', durationMs: 1_800_000 },
      content,
      1_000,
    );

    const completed = reconcileSessions(started, 2_401_000, content);
    expect(completed.character?.attributes.energetic.chi).toBe(100_000);
    expect(completed.character?.energy.reserves.aura).toBe(110);
    expect(completed.character?.extensions).toMatchObject({
      auraExternalStorageLastObservedAt: 2_401_000,
      auraExternalStorageRemainder: 0,
    });

    const actor = createCharacterCombatActor(
      completed.character!,
      content.items,
      content.rules.combat,
      [],
      content.races.get(completed.character!.raceId),
      content.systems,
      [...content.energies.values()],
      [...content.skills.values()],
    );
    expect(actor.energy.aura).toBe(110);

    const repeated = reconcileSessions(completed, 2_401_000, content);
    expect(repeated.character?.energy.reserves.aura).toBe(110);
  });

  it('keeps Devoto Aura collection benefits after advancing into Sábio', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    initial.character!.energy = { affinity: 'aura', reserves: { aura: 30_000 } };
    initial.character!.attributes.energetic = { chi: 30_000 };
    const started = enqueueSession(
      initial,
      { id: 'sage-aura-training', activityId: 'meditate-aura', durationMs: 1_800_000 },
      content,
      0,
    );

    const completed = reconcileSessions(started, 1_800_000, content);

    expect(completed.character?.attributes.energetic.chi).toBe(30_010);
  });

  it('reconciles Equal to Heavens Aura storage while the character has no queued session', () => {
    const content = loadOfficialContent();
    const idle = createTestState();
    idle.character!.energy = {
      affinity: 'aura',
      reserves: { aura: 25 },
    };
    idle.character!.attributes.energetic = { chi: 100_000 };
    idle.character!.extensions.auraExternalStorageLastObservedAt = 1_000;
    idle.character!.extensions.auraExternalStorageRemainder = 0;

    const offline = reconcileSessions(idle, 601_000, content);
    expect(offline.character?.energy.reserves.aura).toBe(125);
    expect(offline.character?.extensions.auraExternalStorageLastObservedAt).toBe(601_000);
    expect(reconcileSessions(offline, 601_000, content).character?.energy.reserves.aura).toBe(125);
  });

  it('shortens Prodigy training sessions and preserves the requested duration while editing', () => {
    const content = loadOfficialContent();
    const activity = content.activities.get('train-physical')!;
    const trainingContent = {
      ...content,
      activities: new Map(content.activities).set(activity.id, {
        ...activity,
        trainingEffect: { attributeId: 'physical:strength' as const, amount: 5 },
      }),
    };
    const initial = createTestState();
    initial.character!.level = 20;
    initial.character!.prodigy = { archetype: 'intellectual', unlockedAtLevel: 20 };
    const human = content.races.get('human')!;
    const trainingTalent = createRacialTalent(initial.character!, human, content, {
      slotId: 'human:talent:level-1',
      name: 'Aceleração do Treino',
      description: 'O treino físico produz maior adaptação.',
      effect: { type: 'training_multiplier', attributeId: 'physical:strength', multiplier: 1.5 },
    });
    initial.character = createRacialTalent(trainingTalent, human, content, {
      slotId: 'human:talent:prodigy',
      name: 'Aprendizado Acelerado',
      description: 'Técnicas de treino são aprendidas rapidamente.',
      effect: { type: 'skill_experience_multiplier', skillId: 'physical-training', multiplier: 2 },
    });
    const started = enqueueSession(
      initial,
      { id: 'prodigy-training', activityId: activity.id, durationMs: 60_000 },
      trainingContent,
      0,
    );

    expect(started.sessions[0]).toMatchObject({
      durationMs: 30_000,
      requestedDurationMs: 60_000,
    });
    const completed = reconcileSessions(started, 30_000, trainingContent);
    expect(completed.character!.attributes.physical.strength).toBe(
      initial.character!.attributes.physical.strength + 9,
    );
    expect(completed.character!.skills['physical-training']?.experience).toBe(60);

    const queued = enqueueSession(
      started,
      { id: 'prodigy-training-queued', activityId: activity.id, durationMs: 60_000 },
      trainingContent,
      1,
    );
    const edited = editQueuedSession(
      queued,
      'prodigy-training-queued',
      { durationMs: 120_000 },
      trainingContent,
    );
    expect(edited.sessions.find(({ id }) => id === 'prodigy-training-queued')).toMatchObject({
      durationMs: 60_000,
      requestedDurationMs: 120_000,
    });

    const nonTrainingContent = {
      ...trainingContent,
      activities: new Map(trainingContent.activities).set(activity.id, {
        ...activity,
        trainingEffect: undefined,
      }),
    };
    const nonTrainingSession = enqueueSession(
      initial,
      { id: 'prodigy-non-training', activityId: activity.id, durationMs: 60_000 },
      nonTrainingContent,
      0,
    );
    expect(nonTrainingSession.sessions[0]).toMatchObject({ durationMs: 60_000 });
    expect(nonTrainingSession.sessions[0]?.requestedDurationMs).toBeUndefined();
  });

  it('rejects Prodigy training accelerations that exceed the safe duration range', () => {
    const content = loadOfficialContent();
    const prodigySystem = content.systems.get('system:prodigies')!;
    const systems = new Map(content.systems).set('system:prodigies', {
      ...prodigySystem,
      entries: prodigySystem.entries.map((entry) =>
        entry.id === 'archetypes'
          ? {
              ...entry,
              commonBenefits: {
                trainingSpeedMultiplier: Number.MIN_VALUE,
              },
            }
          : entry,
      ),
    });
    const invalidContent = { ...content, systems };
    const state = createTestState();
    state.character!.level = 20;
    state.character!.prodigy = { archetype: 'physical', unlockedAtLevel: 20 };

    expect(() =>
      enqueueSession(
        state,
        { id: 'overflowed-prodigy-training', activityId: 'train-physical', durationMs: 60_000 },
        invalidContent,
        0,
      ),
    ).toThrow('Effective session duration exceeds the safe integer range.');
  });

  it('cancels an offline Aura session when the character awakens Mana before settlement', () => {
    const content = loadOfficialContent();
    const initial = createTestState();
    const started = enqueueSession(
      initial,
      { id: 'path-change', activityId: 'meditate-aura', durationMs: 1_000 },
      content,
      0,
    );
    const awakened = {
      ...started,
      character: selectEnergyPath(started.character!, 'mana'),
    };

    const reconciled = reconcileSessions(awakened, 1_000, content);

    expect(reconciled.sessions[0]).toMatchObject({
      status: 'cancelled',
      finishedAt: 1_000,
    });
    expect(reconciled.queue).toEqual([]);
    expect(reconciled.character?.attributes.energetic.chi ?? 0).toBe(0);
    expect(reconciled.events.map((event) => event.type)).not.toContain('reward.granted');
    expect(reconciled.events).toContainEqual(
      expect.objectContaining({ type: 'session.cancelled', sessionId: 'path-change' }),
    );
  });

  it('doubles physical training gains for the Incomplete Sem Afinidade stage', () => {
    const official = loadOfficialContent();
    const content = loadContentPacks([
      {
        manifest: {
          id: 'test.unaffiliated-training',
          name: 'Sem Afinidade training',
          version: '1.0.0',
        },
        records: [
          ...testPack.records.map((record) =>
            record.id === 'mining'
              ? {
                  ...record,
                  trainingEffect: { attributeId: 'physical:strength', amount: 3 },
                }
              : record,
          ),
          official.energies.get('energy:unaffiliated')!,
        ],
      },
    ]);
    const initial = createTestState();
    initial.character!.energy = {
      affinity: 'unaffiliated',
      unaffiliatedStage: 'incomplete',
      reserves: {},
    };
    const started = enqueueSession(initial, newTestSession('unaffiliated-training'), content, 0);
    const completed = reconcileSessions(started, 1_800_000, content);

    expect(completed.character?.attributes.physical.strength).toBe(7);
    expect(completed.events).toContainEqual(
      expect.objectContaining({
        type: 'attribute.increased',
        attributeId: 'physical:strength',
        amount: 6,
        total: 7,
      }),
    );
  });

  it('persists the Doll heart transplant and restores offline physical training', () => {
    const dollRace = loadOfficialContent().races.get('doll')!;
    const content = {
      ...testCatalog,
      races: new Map(testCatalog.races).set('doll', dollRace),
      activities: new Map(testCatalog.activities).set('mining', {
        ...testCatalog.activities.get('mining')!,
        trainingEffect: { attributeId: 'physical:strength', amount: 10 },
      }),
    };
    const initial = createTestState();
    initial.character!.raceId = 'doll';
    initial.character!.level = 101;
    initial.character = { ...initial.character!, inventory: { 'human-heart': 1 } };
    expect(() =>
      enqueueSession(initial, newTestSession('before-heart-transplant', 10), content, 0),
    ).toThrow('Race Boneco cannot train physical:strength.');
    initial.character = applyRacialTransition(initial.character!, dollRace, 'heart-transplant');
    const started = enqueueSession(
      initial,
      newTestSession('after-heart-transplant', 10),
      content,
      0,
    );
    const completed = reconcileSessions(started, 10, content);

    expect(completed.character?.attributes.physical.strength).toBe(11);
    expect(completed.events).toContainEqual(
      expect.objectContaining({
        type: 'attribute.increased',
        attributeId: 'physical:strength',
        amount: 10,
        total: 11,
      }),
    );
    expect(completed.character?.inventory).not.toHaveProperty('human-heart');
    expect(completed.character?.extensions.racialTransitions).toEqual({
      doll: ['heart-transplant'],
    });
    const reopened = parseSaveFile(
      createSaveFile(completed, {
        applicationVersion: '0.1.0',
        databaseVersion: 2,
        exportedAt: 10,
        modDependencies: [],
      }),
    ).gameState;
    expect(reopened.character?.extensions.racialTransitions).toEqual({
      doll: ['heart-transplant'],
    });
    expect(getEffectiveRacialMechanics(reopened.character!, dollRace)?.blockRegeneration).toBe(
      false,
    );
  });

  it('uses the default training multiplier when an activity references an absent skill definition', () => {
    const activities = new Map(testCatalog.activities).set('mining', {
      ...testCatalog.activities.get('mining')!,
      skillId: 'missing-skill',
      skillExperience: 1,
      trainingEffect: { attributeId: 'energy:chi', amount: 3 },
    });
    const content = { ...testCatalog, activities };
    const started = enqueueSession(
      createTestState(),
      newTestSession('missing-skill-training', 10),
      content,
      0,
    );
    const completed = reconcileSessions(started, 10, content);
    expect(completed.character?.attributes.energetic.chi).toBe(3);
    expect(completed.character?.skills['missing-skill']?.experience).toBe(1);
  });

  it('simulates a Dungeon inside the existing session reconciliation and persists unique kill rewards', () => {
    const combatPack = {
      manifest: { id: 'test.dungeon', name: 'Test Dungeon', version: '1.0.0' },
      records: [
        {
          id: 'mining',
          kind: 'activity',
          name: 'Dungeon',
          description: '',
          rewardId: 'empty-reward',
          category: 'expedition',
          expeditionId: 'test:foundry',
        },
        {
          id: 'empty-reward',
          kind: 'reward',
          name: 'Empty',
          description: '',
          experience: 0,
          items: [],
        },
        {
          id: 'test:relic-drops',
          kind: 'loot_table',
          name: 'Relic drops',
          description: '',
          guaranteed: [{ itemId: 'iron-ore', quantity: 1 }],
        },
        {
          id: 'test:relic-guardian',
          kind: 'enemy',
          name: 'Relic Guardian',
          description: '',
          tags: ['base:construct'],
          lootTableId: 'test:relic-drops',
          experience: 9,
          attributes: {
            vigor: 1,
            resistance: 1,
            speed: 1,
            dexterity: 1,
            precision: 1,
            strength: 1,
          },
          hp: { current: 3, maximum: 3 },
          tenacity: { current: 0, maximum: 0 },
          energy: {},
          equipment: [],
          actions: [],
          effects: [],
          policy: { id: 'test:idle', rules: [] },
          actionPriority: [],
          mitigation: { physical: 0, magical: 0 },
          position: { x: 1, y: 0 },
        },
        {
          id: 'test:foundry',
          kind: 'expedition',
          name: 'Foundry',
          description: '',
          activityKind: 'dungeon',
          spawnIntervalMs: 60_000,
          deathRewardRetention: 0.25,
          environment: { type: 'cavern' },
          encounters: [{ id: 'guardian', enemyId: 'test:relic-guardian', weight: 1 }],
          nodeUnlocks: ['core:damage'],
        },
      ],
    };
    const content = loadContentPacks([testPack, combatPack]);
    const graph: NodeGraph = {
      schemaVersion: 1,
      id: 'test:heavy-strike',
      name: 'Heavy Strike',
      kind: 'ability',
      rootId: 'source',
      glyphIds: [],
      nodes: [
        { instanceId: 'source', definitionId: 'core:source-caster', children: ['type'] },
        { instanceId: 'type', definitionId: 'core:type-true', children: ['form'] },
        { instanceId: 'form', definitionId: 'core:form-weapon-strike', children: ['effect'] },
        {
          instanceId: 'effect',
          definitionId: 'core:effect-damage',
          children: [],
          parameters: { amount: 50 },
        },
      ],
    };
    const hero = createTestState().character!;
    const preparedHero = equipConstruction(
      saveConstruction(
        unlockNodes(
          hero,
          graph.nodes.map((node) => node.definitionId),
        ),
        graph,
        0,
      ),
      graph.id,
    );
    const state = {
      ...createTestState(),
      character: preparedHero,
      combatRecords: undefined as unknown as GameState['combatRecords'],
    };
    const started = enqueueSession(state, newTestSession('dungeon', 1_000), content, 0);
    const completed = reconcileSessions(started, 1_000, content);
    const record = (
      completed as GameState & {
        combatRecords?: Array<{
          kills: number;
          experience: number;
          drops: Array<{ rewardId: string }>;
        }>;
      }
    ).combatRecords?.[0];
    const reopened = reconcileSessions(completed, 86_401_000, content);

    expect(record).toMatchObject({ kills: 1, experience: 9 });
    expect(
      (record as NonNullable<GameState['combatRecords']>[number] | undefined)?.combats[0]?.log.find(
        (entry) => entry.actorId === 'player:character-1',
      )?.actionId,
    ).toBe(graph.id);
    expect(record?.drops).toHaveLength(1);
    expect(completed.character?.inventory['iron-ore']).toBe(1);
    expect(completed.character?.nodeLibrary?.unlockedNodeIds).toContain('core:damage');
    expect(completed.events.some((event) => event.type === 'expedition.completed')).toBe(true);
    expect(reopened.character).toEqual(completed.character);
    expect((reopened as GameState & { combatRecords?: unknown[] }).combatRecords).toEqual(
      (completed as GameState & { combatRecords?: unknown[] }).combatRecords,
    );

    const repeatedRecord = reconcileSessions(
      {
        ...started,
        combatRecords: (
          completed as GameState & { combatRecords?: NonNullable<GameState['combatRecords']> }
        ).combatRecords,
      },
      1_000,
      content,
    );
    expect(repeatedRecord.combatRecords).toHaveLength(1);
    const retainedRecords = reconcileSessions(
      {
        ...started,
        combatRecords: [{ id: 'older-run' } as NonNullable<GameState['combatRecords']>[number]],
      },
      1_000,
      content,
    );
    expect(retainedRecords.combatRecords).toHaveLength(2);
    const withoutExpedition = { ...content, expeditions: new Map(content.expeditions) };
    withoutExpedition.expeditions.delete('test:foundry');
    expect(() => reconcileSessions(started, 1_000, withoutExpedition)).toThrow(
      'Unknown expedition: test:foundry',
    );

    const legacyCharacter = {
      ...createTestState().character!,
      nodeLibrary: undefined,
    };
    const legacyState = { ...createTestState(), character: legacyCharacter };
    const legacyStarted = enqueueSession(
      legacyState,
      newTestSession('legacy-build', 1_000),
      content,
      0,
    );
    expect(() => reconcileSessions(legacyStarted, 1_000, content)).not.toThrow();
  });

  it('persists the soul anchor as broken after its one resurrection during an expedition', () => {
    const content = loadOfficialContent([
      {
        manifest: { id: 'test.soul-anchor', name: 'Soul Anchor', version: '1.0.0' },
        records: [
          {
            id: 'mining',
            kind: 'activity',
            name: 'Lethal expedition',
            description: '',
            rewardId: 'mining-iron',
            category: 'expedition',
            expeditionId: 'test:anchor-expedition',
          },
          {
            id: 'test:anchor-enemy',
            kind: 'enemy',
            name: 'Anchor Test Enemy',
            description: '',
            tags: [],
            experience: 1,
            attributes: {
              vigor: 10,
              resistance: 0,
              speed: 20,
              dexterity: 1,
              precision: 1,
              strength: 1,
            },
            hp: { current: 100, maximum: 100 },
            tenacity: { current: 0, maximum: 0 },
            energy: {},
            equipment: [],
            actions: [
              {
                id: 'test:lethal-hit',
                name: 'Lethal hit',
                kind: 'attack',
                target: 'enemy',
                intervalMs: 1_000,
                accuracy: 1,
                damage: {
                  amount: 10,
                  channel: 'physical',
                  subtype: 'crushing',
                  properties: [],
                  origin: { kind: 'ability', id: 'test:lethal-hit' },
                },
              },
            ],
            effects: [],
            policy: { id: 'test:lethal-policy', rules: [] },
            actionPriority: ['test:lethal-hit'],
            mitigation: { physical: 0, magical: 0 },
            position: { x: 1, y: 0 },
          },
          {
            id: 'test:anchor-expedition',
            kind: 'expedition',
            name: 'Anchor Test Expedition',
            description: '',
            activityKind: 'quest',
            spawnIntervalMs: 60_000,
            deathRewardRetention: 0.25,
            environment: {},
            encounters: [{ id: 'anchor', enemyId: 'test:anchor-enemy', weight: 1 }],
          },
        ],
      },
    ]);
    const character = {
      ...createTestState().character!,
      extensions: { installedImplants: ['implant-20'], alchemicalCapacity: 5 },
      attributes: {
        physical: { vigor: 1, resistance: 0, speed: 10, dexterity: 1, precision: 1, strength: 10 },
        energetic: {},
      },
    };
    delete character.energy.mastery;
    const state = { ...createTestState(), character };
    const started = enqueueSession(state, newTestSession('anchor-session', 1_000), content, 0);
    const completed = reconcileSessions(started, 1_000, content);

    expect(completed.character?.extensions.brokenImplants).toEqual(['implant-20']);
    expect(completed.character?.extensions.combatHp).toBe(5);
    expect(
      completed.combatRecords?.[0]?.combats[0]?.log.some((entry) =>
        entry.effectsApplied.includes('soul-anchor:resurrected-and-broken'),
      ),
    ).toBe(true);

    const malformedCharacter = {
      ...character,
      extensions: { ...character.extensions, brokenImplants: [1] },
    };
    const malformedStarted = enqueueSession(
      { ...createTestState(), character: malformedCharacter },
      newTestSession('malformed-anchor', 1_000),
      content,
      0,
    );
    expect(() => reconcileSessions(malformedStarted, 1_000, content)).toThrow(
      'Character broken implant list is invalid.',
    );
  });

  it('initializes combat history for legacy saves without a record field', () => {
    const initial = {
      ...createTestState(),
      combatRecords: undefined as unknown as GameState['combatRecords'],
    };
    const started = enqueueSession(initial, newTestSession('legacy', 100), testCatalog, 0);
    const completed = reconcileSessions(started, 100, testCatalog);
    expect(completed.combatRecords).toEqual([]);
  });

  it('accepts five total active and queued sessions and rejects a sixth', () => {
    let state: GameState = createTestState();
    for (let index = 1; index <= 5; index += 1) {
      state = enqueueSession(state, newTestSession(`s${index}`), testCatalog, index);
    }

    expect(state.queue).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(() => enqueueSession(state, newTestSession('s6'), testCatalog, 6)).toThrow(
      'A character can have at most five active or queued sessions.',
    );
  });

  it('keeps queued work sequential when multiple sessions finish offline', () => {
    const first = enqueueSession(createTestState(), newTestSession('s1', 100), testCatalog, 500);
    const second = enqueueSession(first, newTestSession('s2', 200), testCatalog, 600);
    const caughtUp = reconcileSessions(second, 900, testCatalog);

    expect(caughtUp.queue).toEqual([]);
    expect(
      caughtUp.sessions.map((session) => [session.id, session.status, session.startedAt]),
    ).toEqual([
      ['s1', 'completed', 500],
      ['s2', 'completed', 600],
    ]);
    expect(caughtUp.character?.inventory['iron-ore']).toBe(4);
  });

  it('cancels only the active unfinished result and starts the next session at cancellation time', () => {
    const first = enqueueSession(createTestState(), newTestSession('s1', 1_000), testCatalog, 100);
    const second = enqueueSession(first, newTestSession('s2', 1_000), testCatalog, 200);
    const cancelled = cancelActiveSession(second, 700);

    expect(cancelled.sessions.find((session) => session.id === 's1')?.status).toBe('cancelled');
    expect(cancelled.sessions.find((session) => session.id === 's2')).toMatchObject({
      status: 'active',
      startedAt: 700,
    });
    expect(cancelled.character?.inventory).toEqual({});
    expect(cancelled.events.map((event) => event.type)).toEqual([
      'session.started',
      'session.cancelled',
      'session.started',
    ]);
    expect(() => cancelActiveSession(createTestState(), 800)).toThrow(
      'There is no active session to cancel.',
    );
  });

  it('edits and reorders only queued sessions while keeping the active session fixed', () => {
    const first = enqueueSession(createTestState(), newTestSession('s1'), testCatalog, 0);
    const second = enqueueSession(first, newTestSession('s2', 500), testCatalog, 1);
    const third = enqueueSession(second, newTestSession('s3', 600), testCatalog, 2);
    const edited = editQueuedSession(third, 's2', { durationMs: 750 }, testCatalog);
    const reordered = reorderQueuedSession(edited, 's3', 1);

    expect(reordered.queue).toEqual(['s1', 's3', 's2']);
    expect(reordered.sessions.find((session) => session.id === 's2')?.durationMs).toBe(750);
    expect(() => editQueuedSession(reordered, 's1', { durationMs: 2 }, testCatalog)).toThrow(
      'Only queued sessions can be edited.',
    );
    expect(() =>
      editQueuedSession(reordered, 's2', { activityId: 'missing' }, testCatalog),
    ).toThrow('Unknown activity: missing');
    expect(() => editQueuedSession(reordered, 's2', { durationMs: 0 }, testCatalog)).toThrow(
      'Session duration must be a positive safe integer.',
    );
    expect(() => reorderQueuedSession(reordered, 's1', 1)).toThrow(
      'Only queued sessions can be reordered.',
    );
    expect(() => reorderQueuedSession(reordered, 's2', 0)).toThrow(
      'Queue position must be between 1 and 2.',
    );
    expect(() => reorderQueuedSession(reordered, 's2', 1.5)).toThrow(
      'Queue position must be between 1 and 2.',
    );
    expect(() => reorderQueuedSession({ ...reordered, queue: ['s1', 's3'] }, 's2', 1)).toThrow(
      'Only queued sessions can be reordered.',
    );
  });

  it('reports bounded progress from persisted timestamps and does not move backward', () => {
    const active = enqueueSession(createTestState(), newTestSession('s1', 1_000), testCatalog, 100);
    const session = active.sessions[0]!;

    expect(getSessionProgress(session, 50)).toEqual({ elapsedMs: 0, fraction: 0 });
    expect(getSessionProgress(session, 600)).toEqual({ elapsedMs: 500, fraction: 0.5 });
    expect(getSessionProgress(session, 2_000)).toEqual({ elapsedMs: 1_000, fraction: 1 });
    expect(getSessionProgress({ ...session, status: 'completed' }, 200)).toEqual({
      elapsedMs: 1_000,
      fraction: 1,
    });
    expect(getSessionProgress({ ...session, elapsedMs: 700 }, 500)).toEqual({
      elapsedMs: 700,
      fraction: 0.7,
    });
    expect(getSessionProgress({ ...session, status: 'queued', startedAt: undefined }, 200)).toEqual(
      { elapsedMs: 0, fraction: 0 },
    );
  });

  it('keeps active progress monotonic across clock rollback and restart, then completes once', () => {
    const started = enqueueSession(
      createTestState(),
      newTestSession('clock-safe', 1_000),
      testCatalog,
      100,
    );
    const checkpointed = reconcileSessions(started, 600, testCatalog);
    expect(checkpointed.sessions[0]).toMatchObject({
      status: 'active',
      startedAt: 100,
      elapsedMs: 500,
      lastObservedAt: 600,
    });

    const reopened = JSON.parse(JSON.stringify(checkpointed)) as GameState;
    const rolledBack = reconcileSessions(reopened, 250, testCatalog);
    expect(rolledBack.sessions[0]).toMatchObject({ elapsedMs: 500, lastObservedAt: 600 });
    expect(getSessionProgress(rolledBack.sessions[0]!, 250)).toEqual({
      elapsedMs: 500,
      fraction: 0.5,
    });

    const completed = reconcileSessions(rolledBack, 1_100, testCatalog);
    const rolledBackAgain = reconcileSessions(
      JSON.parse(JSON.stringify(completed)) as GameState,
      200,
      testCatalog,
    );
    expect(completed.sessions[0]).toMatchObject({ status: 'completed', elapsedMs: 1_000 });
    expect(rolledBackAgain.queue).toEqual([]);
    expect(rolledBackAgain.sessions[0]?.status).toBe('completed');
    expect(rolledBackAgain.character?.inventory['iron-ore']).toBe(2);
    expect(rolledBackAgain.events.filter((event) => event.type === 'reward.granted')).toHaveLength(
      1,
    );
    expect(rolledBackAgain.events).toEqual(completed.events);
  });

  it('hydrates an active legacy session without checkpoint fields', () => {
    const state = enqueueSession(
      createTestState(),
      newTestSession('legacy-active', 1_000),
      testCatalog,
      100,
    );
    const legacy = JSON.parse(JSON.stringify(state)) as GameState;
    delete legacy.sessions[0]!.elapsedMs;
    delete legacy.sessions[0]!.lastObservedAt;

    const checkpointed = reconcileSessions(legacy, 600, testCatalog);
    expect(checkpointed.sessions[0]).toMatchObject({ elapsedMs: 500, lastObservedAt: 600 });
    expect(getSessionProgress({ ...checkpointed.sessions[0]!, elapsedMs: undefined }, 600)).toEqual(
      {
        elapsedMs: 500,
        fraction: 0.5,
      },
    );
  });

  it('discards stale queue references to completed and cancelled sessions without granting again', () => {
    const first = enqueueSession(
      createTestState(),
      newTestSession('terminal-completed', 10),
      testCatalog,
      100,
    );
    const second = enqueueSession(
      first,
      newTestSession('terminal-cancelled', 10),
      testCatalog,
      101,
    );
    const completed = reconcileSessions(first, 110, testCatalog);
    const staleQueue: GameState = {
      ...completed,
      queue: ['terminal-completed', 'terminal-cancelled'],
      sessions: [
        ...completed.sessions,
        {
          ...second.sessions.find((session) => session.id === 'terminal-cancelled')!,
          status: 'cancelled' as const,
        },
      ],
    };

    const reconciled = reconcileSessions(staleQueue, 50, testCatalog);
    expect(reconciled.queue).toEqual([]);
    expect(reconciled.character?.inventory['iron-ore']).toBe(2);
    expect(reconciled.events).toEqual(completed.events);
    expect(reconciled.processedEventIds).toEqual(completed.processedEventIds);
    expect(second.sessions.some((session) => session.status === 'active')).toBe(true);
  });

  it('treats persisted completion event IDs as authoritative during recovery', () => {
    const started = enqueueSession(
      createTestState(),
      newTestSession('event-checkpoint', 100),
      testCatalog,
      100,
    );
    const completedMarker: GameState = {
      ...started,
      processedEventIds: [
        ...started.processedEventIds,
        'event-checkpoint:session.completed',
        'event-checkpoint:reward.granted',
      ],
    };

    const recovered = reconcileSessions(completedMarker, 1_000, testCatalog);
    expect(recovered.queue).toEqual([]);
    expect(recovered.sessions[0]).toMatchObject({ status: 'completed', elapsedMs: 100 });
    expect(recovered.character?.inventory).toEqual({});
    expect(recovered.events).toEqual(started.events);
  });

  it('starts the queued successor when a persisted completion marker is recovered and rejects corrupt active state', () => {
    const first = enqueueSession(
      createTestState(),
      newTestSession('recover-first', 100),
      testCatalog,
      100,
    );
    const withNext = enqueueSession(first, newTestSession('recover-next', 100), testCatalog, 150);
    const marked = {
      ...withNext,
      processedEventIds: [...withNext.processedEventIds, 'recover-first:session.completed'],
    };
    const recovered = reconcileSessions(marked, 200, testCatalog);
    expect(recovered.queue).toEqual(['recover-next']);
    expect(recovered.sessions.find((session) => session.id === 'recover-next')).toMatchObject({
      status: 'active',
      startedAt: 200,
    });

    const invalid = {
      ...first,
      sessions: first.sessions.map((session) => ({
        ...session,
        status: 'active' as const,
        startedAt: undefined,
      })),
    };
    expect(() => reconcileSessions(invalid, 200, testCatalog)).toThrow(
      'Invalid queued session state: recover-first',
    );
  });

  it('does not reopen an event-committed session after the device clock rolls backward', () => {
    const started = enqueueSession(
      createTestState(),
      newTestSession('committed-before-rollback', 100),
      testCatalog,
      1_000,
    );
    const eventCommitted: GameState = {
      ...started,
      processedEventIds: [
        ...started.processedEventIds,
        'committed-before-rollback:session.completed',
      ],
      events: [
        ...started.events,
        {
          id: 'committed-before-rollback:session.completed',
          type: 'session.completed',
          occurredAt: 1_100,
          sessionId: 'committed-before-rollback',
          activityId: 'mining',
        },
      ],
    };
    const recovered = reconcileSessions(eventCommitted, 500, testCatalog);
    expect(recovered.sessions[0]).toMatchObject({ status: 'completed', elapsedMs: 100 });
    expect(recovered.queue).toEqual([]);
    expect(recovered.character?.inventory).toEqual(started.character?.inventory);
  });

  it('does not grant partial work before completion and recovers a queued head after reopening', () => {
    const started = enqueueSession(createTestState(), newTestSession('s1', 100), testCatalog, 100);
    expect(reconcileSessions(started, 199, testCatalog).sessions[0]).toMatchObject({
      status: 'active',
      elapsedMs: 99,
      lastObservedAt: 199,
    });
    const queuedSave = {
      ...started,
      queue: ['s1'],
      sessions: [{ ...started.sessions[0]!, status: 'queued' as const, startedAt: undefined }],
    };
    const recovered = reconcileSessions(queuedSave, 500, testCatalog);

    expect(recovered.sessions[0]).toMatchObject({ status: 'active', startedAt: 500 });
  });

  it('leaves the character idle after reconciling an empty queue', () => {
    const state = {
      ...createTestState(),
      character: { ...createTestState().character!, activityState: 'active' as const },
    };
    expect(reconcileSessions(state, 0, testCatalog).character?.activityState).toBe('idle');
  });

  it('handles already-recorded start events and cancellation with no queued successor', () => {
    const base = createTestState();
    const knownEvent = { ...base, processedEventIds: ['s1:session.started'] };
    const started = enqueueSession(knownEvent, newTestSession('s1'), testCatalog, 100);
    expect(started.events).toEqual([]);
    const cancelled = cancelActiveSession(started, 200);
    expect(cancelled.queue).toEqual([]);

    const withoutCharacter = {
      ...enqueueSession(base, newTestSession('s2'), testCatalog, 100),
      character: null,
    };
    expect(cancelActiveSession(withoutCharacter, 200).character).toBeNull();
  });

  it('uses the cancellation time for an active session with legacy or missing clock fields', () => {
    const started = enqueueSession(
      createTestState(),
      newTestSession('legacy-clock'),
      testCatalog,
      100,
    );
    const legacyClock = {
      ...started,
      sessions: [{ ...started.sessions[0]!, startedAt: undefined, lastObservedAt: undefined }],
    };

    expect(cancelActiveSession(legacyClock, 200).sessions[0]?.finishedAt).toBe(200);
  });

  it('rejects a corrupt successor that is already active', () => {
    const first = enqueueSession(createTestState(), newTestSession('s1'), testCatalog, 100);
    const second = enqueueSession(first, newTestSession('s2'), testCatalog, 200);
    const invalid = {
      ...second,
      sessions: second.sessions.map((session) =>
        session.id === 's2' ? { ...session, status: 'active' as const } : session,
      ),
    };

    expect(() => cancelActiveSession(invalid, 300)).toThrow(
      'Session cannot start from status: active',
    );
  });

  it('validates duration, character, activity, ids, queue ordering, and recovery inputs', () => {
    const noCharacter = { ...createTestState(), character: null };
    expect(() => enqueueSession(noCharacter, newTestSession('s1'), testCatalog, 0)).toThrow(
      'A character is required before starting a session.',
    );
    expect(() =>
      enqueueSession(createTestState(), newTestSession('s1', 0), testCatalog, 0),
    ).toThrow('Session duration must be a positive safe integer.');
    expect(() =>
      enqueueSession(
        createTestState(),
        { ...newTestSession('s1'), activityId: 'missing' },
        testCatalog,
        0,
      ),
    ).toThrow('Unknown activity: missing');
    expect(() =>
      enqueueSession(createTestState(), { ...newTestSession('s1'), id: ' ' }, testCatalog, 0),
    ).toThrow('Session id cannot be empty.');
    const started = enqueueSession(createTestState(), newTestSession('s1'), testCatalog, 0);
    expect(() => enqueueSession(started, newTestSession('s1'), testCatalog, 1)).toThrow(
      'Session id already exists: s1',
    );
    expect(() =>
      enqueueSession(
        createTestState(),
        newTestSession('late', 100),
        testCatalog,
        Number.MAX_SAFE_INTEGER - 10,
      ),
    ).toThrow('Session end time exceeds the safe integer range.');
    expect(() => editQueuedSession(started, 'unknown', { durationMs: 1 }, testCatalog)).toThrow(
      'Unknown session: unknown',
    );
    expect(() => reorderQueuedSession(started, 'unknown', 1)).toThrow('Unknown session: unknown');
    expect(reconcileSessions({ ...started, queue: [] }, 10_000_000, testCatalog)).toMatchObject({
      queue: [],
    });
    expect(
      reconcileSessions({ ...started, character: null }, 10_000_000, testCatalog).character,
    ).toBeNull();
    expect(() => reconcileSessions(started, Number.NaN, testCatalog)).toThrow(
      'Current time must be a finite safe integer.',
    );
    expect(reconcileSessions({ ...started, queue: [''] }, 1, testCatalog).queue).toEqual(['']);
    const overflowingEnd = {
      ...started,
      sessions: [{ ...started.sessions[0]!, startedAt: Number.MAX_SAFE_INTEGER, durationMs: 1 }],
    };
    expect(() => reconcileSessions(overflowingEnd, Number.MAX_SAFE_INTEGER, testCatalog)).toThrow(
      'Session end time exceeds the safe integer range.',
    );
    expect(() => cancelActiveSession(started, Number.POSITIVE_INFINITY)).toThrow(
      'Current time must be a finite safe integer.',
    );
    const staleTerminalReference = reconcileSessions(
      { ...started, queue: ['s1'], sessions: [{ ...started.sessions[0]!, status: 'completed' }] },
      10_000_000,
      testCatalog,
    );
    expect(staleTerminalReference.queue).toEqual([]);
    expect(staleTerminalReference.character?.inventory).toEqual({});
    expect(() =>
      reconcileSessions(started, 10_000_000, { ...testCatalog, activities: new Map() }),
    ).toThrow('Unknown activity: mining');
    expect(() =>
      reconcileSessions(started, 10_000_000, { ...testCatalog, rewards: new Map() }),
    ).toThrow('Unknown reward: mining-reward');
    expect(() => getSessionProgress(started.sessions[0]!, Number.NaN)).toThrow(
      'Current time must be a finite safe integer.',
    );
    const withQueued = enqueueSession(started, newTestSession('queued'), testCatalog, 1);
    expect(() =>
      editQueuedSession({ ...withQueued, character: null }, 'queued', {}, testCatalog),
    ).toThrow('A character is required before editing a session.');
    expect(() =>
      enqueueSession(
        started,
        { ...newTestSession('locked', 100), activityId: 'locked-activity' },
        {
          ...testCatalog,
          activities: new Map([
            ...testCatalog.activities,
            [
              'locked-activity',
              { ...testCatalog.activities.get('mining')!, id: 'locked-activity', requiredLevel: 2 },
            ],
          ]),
        },
        10,
      ),
    ).toThrow('Activity requires character level 2.');
    const lockedContent = {
      ...testCatalog,
      activities: new Map([
        ...testCatalog.activities,
        [
          'locked-activity',
          { ...testCatalog.activities.get('mining')!, id: 'locked-activity', requiredLevel: 2 },
        ],
      ]),
    };
    expect(() =>
      editQueuedSession(withQueued, 'queued', { activityId: 'locked-activity' }, lockedContent),
    ).toThrow('Activity requires character level 2.');
  });

  it('rejects invalid generated reward quantities and repeated item overflow', () => {
    const activity = { ...testCatalog.activities.get('mining')!, outputItemId: 'iron-ore' };
    const activities = new Map(testCatalog.activities).set('mining', activity);
    const original = testCatalog.rewards.get('mining-reward')!;
    const invalidReward = { ...original, items: [{ itemId: 'iron-ore', quantity: 0 }] };
    const invalidContent = {
      ...testCatalog,
      activities,
      rewards: new Map(testCatalog.rewards).set('mining-reward', invalidReward),
    };
    const invalidStarted = enqueueSession(
      createTestState(),
      newTestSession('invalid-output', 10),
      invalidContent,
      0,
    );
    expect(() => reconcileSessions(invalidStarted, 10, invalidContent)).toThrow(
      'Activity output is invalid for iron-ore.',
    );

    const overflowingReward = {
      ...original,
      items: [
        { itemId: 'iron-ore', quantity: Number.MAX_SAFE_INTEGER },
        { itemId: 'iron-ore', quantity: 1 },
      ],
    };
    const overflowContent = {
      ...testCatalog,
      activities,
      rewards: new Map(testCatalog.rewards).set('mining-reward', overflowingReward),
    };
    const overflowStarted = enqueueSession(
      createTestState(),
      newTestSession('overflow-output', 10),
      overflowContent,
      0,
    );
    expect(() => reconcileSessions(overflowStarted, 10, overflowContent)).toThrow(
      'Activity output exceeds the safe integer range for iron-ore.',
    );
  });

  it('accumulates Doll combat fatigue offline, persists it, and clears it only after a full rest', () => {
    const official = loadOfficialContent();
    const activity = official.activities.get('lost-foundry')!;
    const baseExpedition = official.expeditions.get(activity.expeditionId!)!;
    const baseEnemy = official.enemies.get(baseExpedition.encounters[0]!.enemyId)!;
    const enemy = {
      ...baseEnemy,
      id: 'test:doll-rest-enemy',
      name: 'Rest Test Dummy',
      tags: ['base:construct'],
      hp: { current: 1, maximum: 1 },
      tenacity: { current: 0, maximum: 0 },
      attributes: { ...baseEnemy.attributes, speed: 1 },
      actions: [],
      actionPriority: [],
      lootTableId: undefined,
      experience: 0,
    };
    const expedition = {
      ...baseExpedition,
      id: 'test:doll-rest-expedition',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'rest-dummy', enemyId: enemy.id, weight: 1 }],
    };
    const combatActivity = { ...activity, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activity.id, combatActivity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const doll = official.races.get('doll')!;
    const restNeed = doll.racialMechanics!.restNeed!;
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      raceId: doll.id,
      attributes: {
        physical: {
          vigor: 100,
          resistance: 100,
          speed: 100,
          dexterity: 100,
          precision: 100,
          strength: 100,
        },
        energetic: {},
      },
    };
    const atRestStart = reconcileSessions(initial, 0, content);
    const started = enqueueSession(
      atRestStart,
      { id: 'doll-fatigue-expedition', activityId: activity.id, durationMs: 300_000 },
      content,
      5 * 86_400_000,
    );
    const completedAt = 5 * 86_400_000 + 300_000;
    const fatigued = reconcileSessions(started, completedAt, content);
    const storedFatigue = getRacialRestState(fatigued.character!, doll)!;
    const reopenedFatigue = parseSaveFile(
      createSaveFile(fatigued, {
        applicationVersion: '0.1.0',
        databaseVersion: 2,
        exportedAt: completedAt,
        modDependencies: [],
      }),
    ).gameState;

    expect(fatigued.sessions[0]?.status).toBe('completed');
    expect(fatigued.combatRecords?.[0]?.combats.length).toBeGreaterThan(1);
    expect(storedFatigue.combatsSinceRest).toBe(fatigued.combatRecords?.[0]?.combats.length);
    expect(getRacialRestState(reopenedFatigue.character!, doll)).toEqual(storedFatigue);

    const shortRestStarted = enqueueSession(
      fatigued,
      {
        id: 'doll-short-rest',
        activityId: restNeed.activityId,
        durationMs: restNeed.recoveryDurationMs - 1,
      },
      content,
      completedAt,
    );
    const shortRestCompletedAt = completedAt + restNeed.recoveryDurationMs - 1;
    const stillFatigued = reconcileSessions(shortRestStarted, shortRestCompletedAt, content);
    expect(getRacialRestState(stillFatigued.character!, doll)?.combatsSinceRest).toBe(
      storedFatigue.combatsSinceRest,
    );

    const fullRestStarted = enqueueSession(
      stillFatigued,
      {
        id: 'doll-full-rest',
        activityId: restNeed.activityId,
        durationMs: restNeed.recoveryDurationMs,
      },
      content,
      shortRestCompletedAt,
    );
    const fullyRested = reconcileSessions(
      fullRestStarted,
      shortRestCompletedAt + restNeed.recoveryDurationMs,
      content,
    );

    expect(getRacialRestState(fullyRested.character!, doll)).toEqual({
      restedAt: shortRestCompletedAt + restNeed.recoveryDurationMs,
      observedAt: shortRestCompletedAt + restNeed.recoveryDurationMs,
      combatsSinceRest: 0,
    });
    expect(fullyRested.events.map(({ type }) => type)).toContain('racial.rest.satisfied');
  }, 30_000);

  it('persists Doll shutdown through offline death and restores it only after its full creator-directed rest', () => {
    const official = loadOfficialContent();
    const race = official.races.get('doll')!;
    const recovery = race.racialMechanics!.consciousnessShutdown!;
    const baseActivity = official.activities.get('lost-foundry')!;
    const baseExpedition = official.expeditions.get(baseActivity.expeditionId!)!;
    const baseEnemy = official.enemies.get(baseExpedition.encounters[0]!.enemyId)!;
    const lethalAction = {
      id: 'test:doll-consciousness-killer',
      name: 'Shutdown strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1,
      accuracy: 1,
      damage: {
        amount: 1_000_000,
        channel: 'true',
        subtype: 'other',
        properties: [],
        origin: { kind: 'ability', id: 'test:doll-consciousness-killer' },
      },
    } satisfies (typeof baseEnemy.actions)[number];
    const enemy = {
      ...baseEnemy,
      id: 'test:doll-consciousness-enemy',
      hp: { current: 1_000_000_000, maximum: 1_000_000_000 },
      attributes: { ...baseEnemy.attributes, speed: 1_000_000 },
      actions: [lethalAction],
      actionPriority: [lethalAction.id],
      lootTableId: undefined,
      experience: 0,
    };
    const expedition = {
      ...baseExpedition,
      id: 'test:doll-consciousness-expedition',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'shutdown', enemyId: enemy.id, weight: 1 }],
    };
    const activity = { ...baseActivity, expeditionId: expedition.id };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activity.id, activity),
      expeditions: new Map(official.expeditions).set(expedition.id, expedition),
      enemies: new Map(official.enemies).set(enemy.id, enemy),
    };
    const initial = createTestState();
    initial.character = {
      ...initial.character!,
      id: 'offline-shutdown-doll',
      raceId: race.id,
      attributes: {
        physical: {
          vigor: 20,
          resistance: 20,
          speed: 1,
          dexterity: 20,
          precision: 20,
          strength: 20,
        },
        energetic: {},
      },
    };
    const fightStarted = enqueueSession(
      initial,
      { id: 'doll-shutdown-fight', activityId: activity.id, durationMs: 300_000 },
      content,
      0,
    );
    const died = reconcileSessions(fightStarted, 300_000, content);
    expect(died.combatRecords?.[0]?.deaths).toBe(1);
    expect(died.character?.extensions).toMatchObject({
      dollConsciousnessShutdown: true,
      combatHp: 0,
    });
    expect(() =>
      enqueueSession(
        died,
        { id: 'blocked-mining', activityId: 'mining', durationMs: 1 },
        content,
        300_000,
      ),
    ).toThrow('somente Repouso do Boneco');

    const shortRest = enqueueSession(
      died,
      {
        id: 'short-consciousness-rest',
        activityId: recovery.recoveryActivityId,
        durationMs: recovery.recoveryDurationMs - 1,
      },
      content,
      300_000,
    );
    const shortRestAt = 300_000 + recovery.recoveryDurationMs - 1;
    const stillShutDown = reconcileSessions(shortRest, shortRestAt, content);
    expect(stillShutDown.character?.extensions).toMatchObject({
      dollConsciousnessShutdown: true,
      combatHp: 0,
    });
    const reopened = parseSaveFile(
      createSaveFile(stillShutDown, {
        applicationVersion: '0.1.0',
        databaseVersion: 2,
        exportedAt: shortRestAt,
        modDependencies: [],
      }),
    ).gameState;
    expect(reopened.character?.extensions.dollConsciousnessShutdown).toBe(true);

    const fullRest = enqueueSession(
      reopened,
      {
        id: 'full-consciousness-rest',
        activityId: recovery.recoveryActivityId,
        durationMs: recovery.recoveryDurationMs,
      },
      content,
      shortRestAt,
    );
    const restored = reconcileSessions(
      fullRest,
      shortRestAt + recovery.recoveryDurationMs,
      content,
    );
    expect(restored.character?.extensions).toMatchObject({
      dollConsciousnessShutdown: false,
      combatHp: 100,
    });
    expect(restored.events.map(({ type }) => type)).toContain('racial.consciousness.restored');
  }, 30_000);

  it('reconciles expedition sessions safely when a legacy save references an unknown race', () => {
    const official = loadOfficialContent();
    const expeditionId = official.expeditions.keys().next().value as string;
    const activity = {
      ...official.activities.get('mining')!,
      id: 'test:unknown-race-expedition',
      expeditionId,
    };
    const content = {
      ...official,
      activities: new Map(official.activities).set(activity.id, activity),
      races: new Map([...official.races].filter(([raceId]) => raceId !== 'human')),
    };
    const started = enqueueSession(
      createTestState(),
      { id: 'unknown-race-expedition', activityId: activity.id, durationMs: 1 },
      content,
      0,
    );
    const completed = reconcileSessions(started, 1, content);

    expect(completed.sessions[0]?.status).toBe('completed');
    expect(completed.combatRecords?.[0]?.combats.length).toBeGreaterThan(0);
  });
});
