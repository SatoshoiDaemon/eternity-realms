import { describe, expect, it } from 'vitest';
import { createCharacter } from '../domain/model';
import { createFeralProfile } from '../domain/feral-profile';
import { loadOfficialContent } from '../content/registry';
import {
  chooseEncounter,
  fightToWinner,
  simulateExpedition,
  type EnemyDefinition,
  type ExpeditionDefinition,
} from './expedition';
import { createCombatState } from './combat-engine';
import { createCharacterCombatActor } from './player-actor';
import { loadTagRegistry, type EnemyTagDefinition } from './tag-registry';
import type { CombatActor, CombatAction, CombatStatusDefinition } from './types';
import type { LootTable } from './loot';

const strike: CombatAction = {
  id: 'base:strike',
  name: 'Strike',
  kind: 'attack',
  target: 'enemy',
  intervalMs: 1_000,
  accuracy: 1,
  damage: {
    amount: 100,
    channel: 'physical',
    subtype: 'crushing',
    properties: [],
    origin: { kind: 'ability', id: 'base:strike' },
  },
};

const player: CombatActor = {
  id: 'player',
  name: 'Hero',
  speciesId: 'player:hero',
  tags: [],
  side: 'party',
  attributes: { vigor: 10, resistance: 10, speed: 10, dexterity: 10, precision: 10, strength: 10 },
  hp: { current: 100, maximum: 100 },
  tenacity: { current: 0, maximum: 0 },
  energy: {},
  equipment: [],
  actions: [strike],
  effects: [],
  policy: { id: 'base:default', rules: [] },
  actionPriority: [strike.id],
  mitigation: { physical: 0, magical: 0 },
  position: { x: 0, y: 0 },
  nextEventAt: 0,
  state: 'ready',
};

const enemy: EnemyDefinition = {
  id: 'core:training-golem',
  name: 'Training Golem',
  tags: ['base:construct', 'base:mineral', 'base:armored'],
  attributes: { vigor: 1, resistance: 1, speed: 1, dexterity: 1, precision: 1, strength: 1 },
  hp: { current: 50, maximum: 50 },
  tenacity: { current: 0, maximum: 0 },
  energy: {},
  equipment: [],
  actions: [],
  effects: [],
  policy: { id: 'base:idle', rules: [] },
  actionPriority: [],
  mitigation: { physical: 0, magical: 0 },
  position: { x: 1, y: 0 },
  lootTableId: 'core:golem-loot',
  experience: 7,
};

const expedition: ExpeditionDefinition = {
  id: 'core:cavern',
  activityKind: 'dungeon',
  spawnIntervalMs: 60_000,
  deathRewardRetention: 0.25,
  environment: { type: 'cavern', condition: 'fertile' },
  encounters: [{ id: 'golems', enemyId: enemy.id, weight: 1 }],
};

const lootTables: LootTable[] = [
  { id: 'core:golem-loot', guaranteed: [{ itemId: 'iron-ore', quantity: 2 }] },
];
const officialContent = loadOfficialContent();

describe('expedition combat integration', () => {
  it('rejects invalid Doll consciousness recovery configuration', () => {
    expect(() =>
      simulateExpedition({
        sessionId: 'invalid-doll-consciousness-config',
        player,
        expedition,
        enemies: [enemy],
        lootTables,
        durationMs: 1,
        seed: 1,
        consciousnessShutdown: {
          extensionKey: 'dollConsciousnessShutdown',
          recoveryActivityId: 'activity:doll-rest',
          recoveryDurationMs: 0,
        },
      }),
    ).toThrow('Consciousness shutdown must have an extension key, activity, and duration.');
  });

  it('stops a Doll expedition at consciousness shutdown until its creator restores it', () => {
    const race = officialContent.races.get('doll')!;
    const recovery = race.racialMechanics!.consciousnessShutdown!;
    const shutdownAttack = {
      ...strike,
      id: 'test:shutdown-lethal-strike',
      damage: { ...strike.damage!, amount: 1_000 },
    };
    const attacker: EnemyDefinition = {
      ...enemy,
      id: 'test:shutdown-enemy',
      lootTableId: undefined,
      hp: { current: 10_000, maximum: 10_000 },
      attributes: { ...enemy.attributes!, speed: 1_000 },
      actions: [shutdownAttack],
      actionPriority: [shutdownAttack.id],
      experience: 0,
    };
    const doll: CombatActor = {
      ...player,
      id: 'player:doll-shutdown',
      speciesId: 'doll',
      tags: [race.combatTag!.id],
      attributes: { ...player.attributes!, speed: 1 },
      actions: [],
      actionPriority: [],
    };
    const result = simulateExpedition({
      sessionId: 'doll-consciousness-shutdown',
      player: doll,
      expedition: {
        ...expedition,
        spawnIntervalMs: 1,
        encounters: [{ id: 'doll-shutdown', enemyId: attacker.id, weight: 1 }],
      },
      enemies: [attacker],
      lootTables: [],
      durationMs: 10_000,
      seed: 77,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
      consciousnessShutdown: recovery,
    });

    expect(result).toMatchObject({
      deaths: 1,
      racialConsciousnessShutdown: recovery,
      nextPlayer: { state: 'dead', hp: { current: 0 } },
    });
    expect(result.combats).toHaveLength(1);
  });

  it('runs Triton freshwater stacking through the Dross expedition environment', () => {
    const tritonTag = officialContent.races.get('triton')!.combatTag!.id;
    const triton: CombatActor = {
      ...player,
      id: 'player:triton',
      name: 'Triton',
      tags: [tritonTag],
      hp: { current: 1_000_000, maximum: 1_000_000 },
      attributes: { ...player.attributes, speed: 1_000, strength: 1_000 },
      actions: [
        {
          ...strike,
          id: 'test:triton-freshwater-victory',
          damage: { ...strike.damage!, amount: 1_000_000, element: 'water' },
        },
      ],
    };
    const result = simulateExpedition({
      sessionId: 'triton-dross-freshwater',
      player: triton,
      expedition: officialContent.expeditions.get('core:p4-dross-quest-1')!,
      enemies: [...officialContent.enemies.values()],
      lootTables: [...officialContent.lootTables.values()],
      durationMs: 1,
      seed: 919,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()] as unknown as CombatStatusDefinition[],
    });
    const combat = result.combats[0]!;

    expect(combat.environment.condition).toBe('freshwater');
    expect(
      combat.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === triton.id && effectsApplied.includes(`${triton.id}:core:confusion`),
      ),
    ).toBe(true);
    expect(
      combat.log.filter(
        ({ actorId, effectsApplied }) =>
          actorId === triton.id && effectsApplied.includes('core:haste'),
      ),
    ).toHaveLength(2);
  });

  it('runs Tuba-tubarão in the submerged Riptide wreck expedition', () => {
    const tritonTag = officialContent.races.get('triton')!.combatTag!.id;
    const triton: CombatActor = {
      ...player,
      id: 'player:underwater-triton',
      name: 'Underwater Triton',
      tags: [tritonTag],
      hp: { current: 1_000_000, maximum: 1_000_000 },
      attributes: { ...player.attributes, speed: 1_000, strength: 1_000 },
      actions: [
        {
          ...strike,
          id: 'test:triton-underwater-strike',
          damage: { ...strike.damage!, amount: 1_000_000, element: 'water' },
        },
      ],
    };
    const result = simulateExpedition({
      sessionId: 'triton-riptide-underwater',
      player: triton,
      expedition: officialContent.expeditions.get('core:p4-riptide-dungeon-3')!,
      enemies: [...officialContent.enemies.values()],
      lootTables: [...officialContent.lootTables.values()],
      durationMs: 1,
      seed: 921,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()] as unknown as CombatStatusDefinition[],
    });
    const combat = result.combats[0]!;

    expect(combat.environment.condition).toBe('underwater');
    expect(
      combat.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === triton.id && effectsApplied.includes(`${triton.id}:core:haste`),
      ),
    ).toBe(true);
  });

  it('shuts down a configured Warforged after losing more than 80% of maximum HP in one fight', () => {
    const overloadAttack: CombatAction = {
      id: 'test:warforged-overload',
      name: 'Overload strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['inevitable'],
      damage: {
        amount: 81,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:warforged-overload' },
      },
    };
    const shutdown = {
      extensionKey: 'warforgedShutdownUntilMs',
      damageLossRatio: 0.8,
      durationMs: 43_200_000,
    };
    const orderedPlayer = { ...player, id: 'z-warforged' };
    const result = simulateExpedition({
      sessionId: 'warforged-shutdown',
      player: orderedPlayer,
      expedition: {
        ...expedition,
        spawnIntervalMs: 1,
        encounters: [{ id: 'golems', enemyId: enemy.id, weight: 1 }],
      },
      enemies: [
        {
          ...enemy,
          hp: { current: 100, maximum: 100 },
          attributes: { ...enemy.attributes, speed: 11 },
          actions: [overloadAttack],
        },
      ],
      lootTables,
      durationMs: 100_000,
      seed: 937,
      worldTimeStartMs: 1_000,
      enemyBanishments: { [enemy.id]: 1_001 },
      racialCombatShutdown: shutdown,
    } as Parameters<typeof simulateExpedition>[0]);

    expect(result.combats).toHaveLength(1);
    expect(result.combats[0]?.log).toContainEqual(
      expect.objectContaining({ targetId: orderedPlayer.id, hpChange: { before: 100, after: 19 } }),
    );
    expect(result.racialCombatShutdown).toEqual({
      extensionKey: shutdown.extensionKey,
      untilMs:
        result.combats[0]!.worldTimeStartMs! + result.combats[0]!.nowMs + shutdown.durationMs,
    });
  });

  it('does not trigger a configured Warforged shutdown at exactly 80% HP loss', () => {
    const thresholdAttack: CombatAction = {
      id: 'test:warforged-threshold',
      name: 'Threshold strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['inevitable'],
      damage: {
        amount: 80,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:warforged-threshold' },
      },
    };
    const result = simulateExpedition({
      sessionId: 'warforged-threshold',
      player: { ...player, id: 'z-warforged' },
      expedition: { ...expedition, spawnIntervalMs: 60_000 },
      enemies: [
        {
          ...enemy,
          hp: { current: 100, maximum: 100 },
          attributes: { ...enemy.attributes, speed: 11 },
          actions: [thresholdAttack],
        },
      ],
      lootTables,
      durationMs: 1_000,
      seed: 938,
      racialCombatShutdown: {
        extensionKey: 'warforgedShutdownUntilMs',
        damageLossRatio: 0.8,
        durationMs: 43_200_000,
      },
    } as Parameters<typeof simulateExpedition>[0]);

    expect(
      result.combats[0]!.log.reduce(
        (total, entry) =>
          entry.targetId === 'z-warforged' && entry.hpChange
            ? total + Math.max(0, entry.hpChange.before - entry.hpChange.after)
            : total,
        0,
      ),
    ).toBe(80);
    expect(result.racialCombatShutdown).toBeUndefined();
  });

  it('rejects invalid declared shutdown keys, ratios and durations before simulation', () => {
    const baseInput = {
      sessionId: 'invalid-shutdown-config',
      player,
      expedition,
      enemies: [enemy],
      lootTables,
      durationMs: 1_000,
      seed: 939,
    };
    const invalid = [
      { extensionKey: '', damageLossRatio: 0.8, durationMs: 1 },
      { extensionKey: 'shutdown', damageLossRatio: Number.NaN, durationMs: 1 },
      { extensionKey: 'shutdown', damageLossRatio: 0, durationMs: 1 },
      { extensionKey: 'shutdown', damageLossRatio: 1.1, durationMs: 1 },
      { extensionKey: 'shutdown', damageLossRatio: 0.8, durationMs: 0 },
      { extensionKey: 'shutdown', damageLossRatio: 0.8, durationMs: 1.5 },
    ];

    for (const racialCombatShutdown of invalid) {
      expect(() =>
        simulateExpedition({
          ...baseInput,
          racialCombatShutdown,
        } as Parameters<typeof simulateExpedition>[0]),
      ).toThrow('Racial combat shutdown must contain a valid key, ratio, and duration.');
    }
  });

  it('resumes an expedition when its activity still has time after the Warforged shutdown', () => {
    const overloadAttack: CombatAction = {
      id: 'test:warforged-resume',
      name: 'Overload strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['inevitable'],
      damage: {
        amount: 81,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:warforged-resume' },
      },
    };
    const shutdown = {
      extensionKey: 'warforgedShutdownUntilMs',
      damageLossRatio: 0.8,
      durationMs: 43_200_000,
    };
    const result = simulateExpedition({
      sessionId: 'warforged-resume',
      player: { ...player, id: 'z-warforged' },
      expedition: { ...expedition, spawnIntervalMs: 60_000 },
      enemies: [
        {
          ...enemy,
          hp: { current: 100, maximum: 100 },
          actions: [overloadAttack],
        },
      ],
      lootTables,
      durationMs: shutdown.durationMs + 60_000,
      seed: 940,
      racialCombatShutdown: shutdown,
    } as Parameters<typeof simulateExpedition>[0]);

    expect(result.combats).toHaveLength(2);
    expect(result.combats[1]?.worldTimeStartMs).toBe(shutdown.durationMs);
    expect(result.virtualDurationMs).toBe(shutdown.durationMs + 60_000);
    expect(result.racialCombatShutdown?.untilMs).toBe(shutdown.durationMs);
  });

  it('rejects a shutdown deadline that exceeds the safe world-clock range', () => {
    const overloadAttack: CombatAction = {
      id: 'test:warforged-overflow',
      name: 'Overload strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['inevitable'],
      damage: {
        amount: 81,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:warforged-overflow' },
      },
    };

    expect(() =>
      simulateExpedition({
        sessionId: 'warforged-overflow',
        player: { ...player, id: 'z-warforged' },
        expedition,
        enemies: [
          {
            ...enemy,
            hp: { current: 100, maximum: 100 },
            actions: [overloadAttack],
          },
        ],
        lootTables,
        durationMs: 1_000,
        seed: 941,
        worldTimeStartMs: Number.MAX_SAFE_INTEGER - 1_000,
        racialCombatShutdown: {
          extensionKey: 'warforgedShutdownUntilMs',
          damageLossRatio: 0.8,
          durationMs: 43_200_000,
        },
      } as Parameters<typeof simulateExpedition>[0]),
    ).toThrow('Racial combat shutdown expiry exceeds the safe integer range.');
  });

  it('consumes queued racial moral effects after the first real combat in an expedition', () => {
    const playerWithConsequence: CombatActor = {
      ...player,
      combatStartEffects: [
        {
          id: 'core:protection',
          category: 'buff',
          potency: 15,
          counter: 10,
          source: { kind: 'race', id: 'angel' },
        },
      ],
    };
    const result = simulateExpedition({
      sessionId: 'angel-moral-one-shot',
      player: playerWithConsequence,
      expedition: { ...expedition, spawnIntervalMs: 1 },
      enemies: [{ ...enemy, actions: [] }],
      lootTables,
      durationMs: 3,
      seed: 915,
      statusRegistry: [...officialContent.effects.values()] as unknown as CombatStatusDefinition[],
    });

    expect(result.combats).toHaveLength(3);
    expect(
      result.combats.map((combat) =>
        combat.actors
          .find((actor) => actor.id === player.id)
          ?.effects.some((effect) => effect.id === 'core:protection'),
      ),
    ).toEqual([true, false, false]);
    expect(result.nextPlayer.combatStartEffects).toEqual([]);
  });

  it('uses a configured Feral natural attack in offline expedition combat', () => {
    const race = officialContent.races.get('feral')!;
    const character = createFeralProfile(
      createCharacter({
        id: 'feral-offline-expedition',
        name: 'Feral Scout',
        raceId: 'feral',
        classId: 'wanderer',
      }),
      race,
      {
        animal: 'Gray Wolf',
        bodyDescription: 'A powerful jaw and keen hearing.',
        bodyAttribute: 'strength',
        bodyBonus: 4,
        abilityName: 'Rending bite',
        abilityDescription: 'A focused natural attack.',
        attackAttribute: 'strength',
        socialMode: 'solitary_habit',
        intimateCompanionIds: [],
      },
    );
    const builtActor = createCharacterCombatActor(
      character,
      officialContent.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      officialContent.systems,
      [...officialContent.energies.values()],
    );
    const animalAttack = builtActor.actions.find(({ id }) => id.includes('animal-side'))!;
    const result = simulateExpedition({
      sessionId: 'feral-animal-side-offline',
      player: { ...builtActor, actions: [animalAttack], actionPriority: [animalAttack.id] },
      expedition,
      enemies: [{ ...enemy, hp: { current: 40, maximum: 40 }, actions: [] }],
      lootTables,
      durationMs: 1_000,
      seed: 915,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()] as unknown as CombatStatusDefinition[],
    });

    expect(result.combats[0]?.log).toContainEqual(
      expect.objectContaining({
        actorId: builtActor.id,
        actionId: animalAttack.id,
        damageFinal: expect.any(Number),
      }),
    );
  });

  it('runs Celestial Premonition against an official ambush in an expedition', () => {
    const stalkerDefinition = officialContent.enemies.get('core:quarry-stalker')!;
    const stalker = {
      ...stalkerDefinition,
      actions: stalkerDefinition.actions.map((action) => ({ ...action, accuracy: 1 })),
    };
    const character = {
      ...createCharacter({
        id: 'celestial-expedition',
        name: 'Celestial',
        raceId: 'human',
        classId: 'wanderer',
      }),
      energy: {
        affinity: 'unaffiliated' as const,
        unaffiliatedStage: 'celestial-restriction' as const,
        reserves: {},
      },
    };
    const celestial = createCharacterCombatActor(
      character,
      officialContent.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      officialContent.races.get('human'),
      officialContent.systems,
      [...officialContent.energies.values()],
    );
    const celestialWithStrike = {
      ...celestial,
      id: 'z-celestial',
      actions: [strike],
      actionPriority: [strike.id],
    };
    const result = simulateExpedition({
      sessionId: 'celestial-official-ambush',
      player: celestialWithStrike,
      expedition: {
        id: 'test:stalker-ambush',
        activityKind: 'quest',
        spawnIntervalMs: 60_000,
        deathRewardRetention: 1,
        environment: {},
        encounters: [{ id: 'stalker', enemyId: stalker.id, weight: 1 }],
      },
      enemies: [stalker],
      lootTables: [...officialContent.lootTables.values()],
      durationMs: 1_000,
      seed: 403,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()] as unknown as CombatStatusDefinition[],
    });
    const combat = result.combats[0]!;
    const ambush = combat.log.find(({ actionId }) => actionId === 'core:stalker-pounce');

    expect(result.combats).toHaveLength(1);
    expect(ambush).toMatchObject({
      evaded: true,
      damageFinal: 0,
      effectsApplied: expect.arrayContaining([
        'charge-consumed:energy:unaffiliated-premonition',
        'forced-evasion:energy:celestial-premonition-reaction',
      ]),
    });
  });

  it('retains Elven loss penalties across death and removes only defeated source contributions', () => {
    const elfRace = officialContent.races.get('elf')!;
    const elf = createCharacterCombatActor(
      createCharacter({
        id: 'elf-profane-expedition',
        name: 'Elfo',
        raceId: 'elf',
        classId: 'wanderer',
      }),
      officialContent.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      elfRace,
    );
    const profaneEnemy: EnemyDefinition = {
      ...enemy,
      id: 'test:profane-opponent',
      name: 'Profane Opponent',
      tags: ['base:demonic'],
      attributes: { ...enemy.attributes, speed: 1_000, strength: 100 },
      hp: { current: 1_000, maximum: 1_000 },
      actions: [
        {
          ...strike,
          damage: { ...strike.damage!, amount: 1_000, properties: [] },
        },
      ],
      actionPriority: [strike.id],
      lootTableId: undefined,
    };
    const activity = {
      ...expedition,
      id: 'test:profane-defeat',
      spawnIntervalMs: 60_000,
      encounters: [{ id: 'profane-opponent', enemyId: profaneEnemy.id, weight: 1 }],
    };
    const lose = simulateExpedition({
      sessionId: 'elf-profane-defeat-session',
      player: { ...elf, hp: { current: 1, maximum: 1 }, nextEventAt: 0 },
      expedition: activity,
      enemies: [profaneEnemy],
      lootTables: [],
      durationMs: 1,
      seed: 835,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
    });

    expect(lose.deaths).toBe(1);
    expect(lose.nextPlayer.effects).toContainEqual(
      expect.objectContaining({
        id: 'race:elf-profane-defeat-penalty',
        potency: 2,
        persistent: true,
        sourcePotencies: { [profaneEnemy.id]: 2 },
      }),
    );

    const resolvePenalty = (sourcePotencies: Record<string, number>) => {
      const total = Object.values(sourcePotencies).reduce((sum, value) => sum + value, 0);
      const result = simulateExpedition({
        sessionId: `elf-profane-revenge-${Object.keys(sourcePotencies).length}`,
        player: {
          ...player,
          effects: [
            {
              id: 'race:elf-profane-defeat-penalty',
              category: 'debuff',
              potency: total,
              counter: 0,
              persistent: true,
              sourcePotencies,
            },
          ],
        },
        expedition: activity,
        enemies: [{ ...profaneEnemy, hp: { current: 1, maximum: 1 }, actions: [] }],
        lootTables: [],
        durationMs: 1,
        seed: 836,
        tagRegistry: [...officialContent.enemyTags.values()],
        statusRegistry: [...officialContent.effects.values()],
      });
      return result.nextPlayer.effects;
    };

    expect(resolvePenalty({ [profaneEnemy.id]: 2 })).toEqual([]);
    expect(resolvePenalty({ [profaneEnemy.id]: 2, 'test:another-profane': 2 })).toContainEqual(
      expect.objectContaining({
        id: 'race:elf-profane-defeat-penalty',
        potency: 2,
        sourcePotencies: { 'test:another-profane': 2 },
      }),
    );
    expect(
      resolvePenalty({ 'test:unrelated-profane': 2 }).find(
        ({ id }) => id === 'race:elf-profane-defeat-penalty',
      ),
    ).toMatchObject({ potency: 2, sourcePotencies: { 'test:unrelated-profane': 2 } });
  });

  it('reacts when defeating a source removes its last persistent status contribution', () => {
    const tagId = 'test:source-defeat-status-reaction';
    const penaltyId = 'race:elf-profane-defeat-penalty';
    const rewardId = 'test:source-defeat-reward';
    const tag: EnemyTagDefinition = {
      id: tagId,
      category: 'behavior',
      name: 'Source defeat reaction',
      description: 'Rewards the actor when a defeated source removes its final status stack.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['status.removed'],
      modifiers: [
        {
          id: `${tagId}:reward`,
          event: 'status.removed',
          conditions: [
            { path: 'status.id', op: 'eq', value: penaltyId },
            { path: 'cause', op: 'eq', value: 'source_dead' },
            { path: 'removalOperation', op: 'eq', value: 'defeated_source_stack' },
          ],
          interactionId: `${tagId}:reward`,
          potency: 1,
          priority: 1,
          effect: {
            type: 'status_stack',
            value: {
              status: {
                id: rewardId,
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
    const sourceId = 'test:source-stack-opponent';
    const sourceEnemy = { ...enemy, id: sourceId, name: 'Source opponent' };
    const activity = {
      ...expedition,
      id: 'test:source-stack-defeat',
      encounters: [{ id: 'source', enemyId: sourceEnemy.id, weight: 1 }],
    };
    const result = simulateExpedition({
      sessionId: 'source-stack-defeat-reaction',
      player: {
        ...player,
        tags: [tagId],
        effects: [
          {
            id: penaltyId,
            category: 'debuff',
            potency: 2,
            counter: 0,
            persistent: true,
            sourcePotencies: { [sourceId]: 2 },
            untrackedPotency: 0,
          },
        ],
      },
      expedition: activity,
      enemies: [sourceEnemy],
      lootTables,
      durationMs: 1,
      seed: 937,
      tagRegistry: [...officialContent.enemyTags.values(), tag],
      statusRegistry: [...officialContent.effects.values()],
    });
    const sourceCleanupLog = result.combats[0]?.log.find(
      ({ actionId }) => actionId === 'system:defeated-source-stack',
    );

    expect(result.nextPlayer.effects).not.toContainEqual(
      expect.objectContaining({ id: penaltyId }),
    );
    expect(result.nextPlayer.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(sourceCleanupLog?.effectsApplied).toEqual(
      expect.arrayContaining([
        `status-removed:${player.id}:${penaltyId}`,
        `${player.id}:${rewardId}`,
      ]),
    );

    const defeatedBeforeCombat = simulateExpedition({
      sessionId: 'source-stack-already-defeated-reaction',
      player: {
        ...player,
        tags: [tagId],
        effects: [
          {
            id: penaltyId,
            category: 'debuff',
            potency: 2,
            counter: 0,
            persistent: true,
            sourcePotencies: { [sourceId]: 2 },
            untrackedPotency: 0,
          },
        ],
      },
      expedition: activity,
      enemies: [{ ...sourceEnemy, hp: { current: 0, maximum: 50 }, actions: [] }],
      lootTables,
      durationMs: 1,
      seed: 938,
      tagRegistry: [...officialContent.enemyTags.values(), tag],
      statusRegistry: [...officialContent.effects.values()],
    });

    expect(defeatedBeforeCombat.nextPlayer.effects).toContainEqual(
      expect.objectContaining({ id: rewardId, persistent: true }),
    );
  });

  it('reacts to nonpersistent statuses when an expedition leaves the combat snapshot', () => {
    const tagId = 'test:expedition-status-transition-reaction';
    const statusId = 'test:expedition-temporary-status';
    const rewardId = 'test:expedition-transition-reward';
    const tag: EnemyTagDefinition = {
      id: tagId,
      category: 'behavior',
      name: 'Expedition transition reaction',
      description: 'Rewards the player when a temporary status is removed between encounters.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['status.removed'],
      modifiers: [
        {
          id: `${tagId}:reward`,
          event: 'status.removed',
          conditions: [
            { path: 'status.id', op: 'eq', value: statusId },
            { path: 'removalOperation', op: 'eq', value: 'combat_end' },
          ],
          interactionId: `${tagId}:reward`,
          potency: 1,
          priority: 1,
          effect: {
            type: 'status_stack',
            value: {
              status: {
                id: rewardId,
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
    const sourceEnemy = {
      ...enemy,
      hp: { current: 1, maximum: 1 },
    };
    const activity = {
      ...expedition,
      id: 'test:temporary-status-expedition',
      encounters: [{ id: 'temporary-status', enemyId: sourceEnemy.id, weight: 1 }],
    };
    const result = simulateExpedition({
      sessionId: 'temporary-status-expedition',
      player: {
        ...player,
        tags: [tagId],
        effects: [
          {
            id: statusId,
            category: 'buff',
            potency: 1,
            counter: 2,
            persistent: false,
          },
        ],
      },
      expedition: activity,
      enemies: [sourceEnemy],
      lootTables,
      durationMs: 1,
      seed: 939,
      tagRegistry: [...officialContent.enemyTags.values(), tag],
      statusRegistry: [...officialContent.effects.values()],
    });
    const recordedPlayer = result.combats[0]?.actors.find(({ id }) => id === player.id);

    expect(recordedPlayer?.effects).toContainEqual(expect.objectContaining({ id: statusId }));
    expect(result.nextPlayer.effects).not.toContainEqual(expect.objectContaining({ id: statusId }));
    expect(result.nextPlayer.effects).toContainEqual(
      expect.objectContaining({ id: rewardId, persistent: true }),
    );
    expect(result.combats[0]?.log.at(-1)).toMatchObject({
      actionId: 'system:expedition-status-cleanup',
      effectsApplied: expect.arrayContaining([
        `status-removed:${player.id}:${statusId}`,
        `combat-end-removed:${player.id}:${statusId}`,
        `${player.id}:${rewardId}`,
      ]),
    });
  });

  it('lets a surviving Oni devour defeated human prey for its strongest attribute and hunger', () => {
    const oniRace = officialContent.races.get('oni')!;
    const oni = createCharacterCombatActor(
      createCharacter({
        id: 'oni-devourer',
        name: 'Oni',
        raceId: 'oni',
        classId: 'wanderer',
      }),
      officialContent.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      oniRace,
      officialContent.systems,
      [...officialContent.energies.values()],
    );
    const human: EnemyDefinition = {
      ...enemy,
      id: 'test:human-prey',
      name: 'Human Prey',
      tags: ['base:human'],
      attributes: {
        vigor: 10,
        resistance: 14,
        speed: 41,
        dexterity: 20,
        precision: 24,
        strength: 41,
      },
      hp: { current: 10, maximum: 10 },
      actions: [],
      lootTableId: undefined,
    };
    const result = simulateExpedition({
      sessionId: 'oni-devours-human',
      player: { ...oni, actions: [strike], actionPriority: [strike.id] },
      expedition: {
        ...expedition,
        id: 'test:human-prey-expedition',
        encounters: [{ id: 'human-prey', enemyId: human.id, weight: 1 }],
      },
      enemies: [human],
      lootTables: [],
      durationMs: 1,
      seed: 31,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
    });

    expect(result.harvestedAttributes).toEqual([
      { attributeId: 'physical:speed', amount: 2, sourceEnemyId: human.id },
    ]);
    expect(result.satisfiedRacialNeeds).toEqual(['human-flesh']);
  });

  it('executes generic harvest rules only for configured attributes and skips missing gains', () => {
    const harvestTag = loadTagRegistry([
      {
        id: 'test:harvester',
        category: 'behavior',
        name: 'Harvester',
        description: 'A configurable post-combat harvest.',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['entity.devoured'],
        modifiers: [
          {
            id: 'other-operation',
            event: 'entity.devoured',
            conditions: [],
            interactionId: 'test:other-operation',
            potency: 1,
            priority: 1,
            effect: { type: 'environment_modifier', value: { healingBlocked: false } },
          },
          {
            id: 'missing-attribute',
            event: 'entity.devoured',
            conditions: [],
            interactionId: 'test:missing-attribute',
            potency: 1,
            priority: 1,
            effect: {
              type: 'attribute_harvest',
              value: {
                attributes: ['unregistered'],
                selection: 'highest',
                group: 'physical',
                percentage: 5,
              },
            },
          },
          {
            id: 'non-positive-attribute',
            event: 'entity.devoured',
            conditions: [],
            interactionId: 'test:non-positive-attribute',
            potency: 1,
            priority: 1,
            effect: {
              type: 'attribute_harvest',
              value: {
                attributes: ['wisdom', 'focus', 'strength'],
                selection: 'highest',
                group: 'physical',
                percentage: 5,
              },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: ['racial'],
      },
    ]);
    const human: EnemyDefinition = {
      ...enemy,
      id: 'test:human-without-attributes',
      tags: ['base:human'],
      attributes: { ...enemy.attributes, wisdom: Infinity, focus: -1, strength: 0 },
      hp: { current: 10, maximum: 10 },
      actions: [],
      lootTableId: undefined,
    };
    const result = simulateExpedition({
      sessionId: 'generic-attribute-harvest',
      player: {
        ...player,
        tags: ['test:harvester'],
        actions: [strike],
        actionPriority: [strike.id],
      },
      expedition: {
        ...expedition,
        encounters: [{ id: 'human', enemyId: human.id, weight: 1 }],
      },
      enemies: [human],
      lootTables: [],
      durationMs: 1,
      seed: 31,
      tagRegistry: [...officialContent.enemyTags.values(), ...harvestTag],
      statusRegistry: [...officialContent.effects.values()],
    });

    expect(result.harvestedAttributes).toEqual([]);
    expect(result.satisfiedRacialNeeds).toEqual([]);
  });

  it('gives unlevelled enemies a configurable combat level and preserves declared levels', () => {
    const simulateAgainst = (target: EnemyDefinition) =>
      simulateExpedition({
        sessionId: `enemy-level:${target.id}:${target.level ?? 'default'}`,
        player,
        expedition,
        enemies: [target],
        lootTables,
        durationMs: 1,
        seed: 31,
      });

    const defaultLevel = simulateAgainst(enemy).combats[0]!.actors.find(
      ({ speciesId }) => speciesId === enemy.id,
    )?.level;
    const configuredLevel = simulateAgainst({ ...enemy, level: 51 }).combats[0]!.actors.find(
      ({ speciesId }) => speciesId === enemy.id,
    )?.level;

    expect(defaultLevel).toBe(1);
    expect(configuredLevel).toBe(51);
  });

  it('runs the Vampire level-gated control against an unlevelled campaign enemy', () => {
    const content = loadOfficialContent();
    const vampire = {
      ...createCharacter({
        id: 'levelled-vampire',
        name: 'Vampire',
        raceId: 'vampire',
        classId: 'wanderer',
      }),
      level: 51,
    };
    const actor = createCharacterCombatActor(
      vampire,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('vampire'),
      content.systems,
      [...content.energies.values()],
    );
    const target = { ...enemy, hp: { current: 200, maximum: 200 } };
    const result = simulateExpedition({
      sessionId: 'vampire-mental-control-expedition',
      player: actor,
      expedition,
      enemies: [target],
      lootTables,
      durationMs: 1,
      seed: 32,
      tagRegistry: [...content.enemyTags.values()],
      statusRegistry: [...content.effects.values()],
    });

    expect(result.combats[0]?.actors.find(({ id }) => id.endsWith(':enemy:1'))?.level).toBe(1);
    expect(result.combats[0]?.log).toContainEqual(
      expect.objectContaining({
        actorId: actor.id,
        actionId: 'race:vampire-mental-domination',
        effectsApplied: expect.arrayContaining(['core:mental-control']),
      }),
    );
  });

  it('applies the Oni daylight weakness in simulated expedition combat', () => {
    const content = loadOfficialContent();
    const oni = createCharacterCombatActor(
      createCharacter({
        id: 'daylight-oni',
        name: 'Oni',
        raceId: 'oni',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('oni'),
      content.systems,
      [...content.energies.values()],
    );
    oni.hp = { current: 50, maximum: 100 };
    oni.regenerationPerAction = 5;
    oni.actions = [strike];
    oni.actionPriority = [strike.id];

    const result = simulateExpedition({
      sessionId: 'oni-daylight-expedition',
      player: oni,
      expedition,
      enemies: [enemy],
      lootTables,
      durationMs: 1,
      seed: 33,
      tagRegistry: [...content.enemyTags.values()],
      statusRegistry: [...content.effects.values()],
      worldTimeStartMs: Date.UTC(2026, 11, 5, 12),
    });
    const combat = result.combats[0]!;
    const savedOni = combat.actors.find(({ id }) => id === oni.id)!;

    expect(combat.environment.timeOfDay).toBe('day');
    expect(savedOni.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 10, counter: 10 }),
    );
    expect(savedOni.hp.current).toBe(50);
    expect(combat.log.some(({ actionId }) => actionId === 'status:core:burn')).toBe(false);
  });

  it('keeps Vampires Subvertidos alive as allies across encounters and saved expeditions', () => {
    const content = loadOfficialContent();
    const vampire = createCharacterCombatActor(
      createCharacter({
        id: 'persistent-vampire',
        name: 'Vampire',
        raceId: 'vampire',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('vampire'),
      content.systems,
      [...content.energies.values()],
    );
    const weakenedTarget = { ...enemy, hp: { current: 10, maximum: 100 } };
    const firstSession = simulateExpedition({
      sessionId: 'vampire-thrall-first-session',
      player: vampire,
      expedition: { ...expedition, spawnIntervalMs: 1 },
      enemies: [weakenedTarget],
      lootTables,
      durationMs: 2,
      seed: 326,
      tagRegistry: [...content.enemyTags.values()],
      statusRegistry: [...content.effects.values()],
    });
    const firstThrall = firstSession.controlledEntities[0];
    const secondSession = simulateExpedition({
      sessionId: 'vampire-thrall-second-session',
      player: vampire,
      expedition,
      enemies: [weakenedTarget],
      lootTables,
      durationMs: 1,
      seed: 327,
      controlledEntities: firstSession.controlledEntities,
      tagRegistry: [...content.enemyTags.values()],
      statusRegistry: [...content.effects.values()],
    });

    expect(firstSession.controlledEntities).toHaveLength(2);
    expect(firstSession.combats[1]?.actors).toContainEqual(
      expect.objectContaining({ id: firstThrall?.id, speciesId: 'vampire', side: 'party' }),
    );
    expect(secondSession.combats[0]?.actors).toContainEqual(
      expect.objectContaining({ id: firstThrall?.id, speciesId: 'vampire', side: 'party' }),
    );
  });

  it('keeps a registry-selected racial carrier in the party through an expedition encounter', () => {
    const carrier: CombatActor = {
      ...player,
      id: 'racial-carrier:weapon:carrier:vaeloria',
      name: 'Soldado da Vanguarda',
      speciesId: 'core:p4-vaeloria-2',
      tags: ['base:human'],
      racialCarrierPreferenceId: 'carrier',
    };
    const weapon = { ...player, actions: [], actionPriority: [] };
    const result = simulateExpedition({
      sessionId: 'intelligent-weapon-carrier-session',
      player: weapon,
      expedition,
      enemies: [enemy],
      lootTables,
      durationMs: 1,
      seed: 991,
      controlledEntities: [carrier],
    });

    expect(result.combats[0]?.actors).toContainEqual(
      expect.objectContaining({ id: carrier.id, side: 'party', speciesId: carrier.speciesId }),
    );
    expect(result.controlledEntities).toContainEqual(
      expect.objectContaining({ id: carrier.id, racialCarrierPreferenceId: 'carrier' }),
    );
    expect(result.combats[0]?.log).toContainEqual(
      expect.objectContaining({ actorId: carrier.id, actionId: strike.id, hit: true }),
    );
  });

  it('simulates spawn cadence through the combat engine and creates per-kill loot and XP', () => {
    const result = simulateExpedition({
      sessionId: 'session-1',
      player,
      expedition,
      enemies: [enemy],
      lootTables,
      durationMs: 120_000,
      seed: 15,
    });

    expect(result.kills).toBe(2);
    expect(result.deaths).toBe(0);
    expect(result.experience).toBe(14);
    expect(result.drops.map((drop) => [drop.itemId, drop.quantity])).toEqual([
      ['iron-ore', 2],
      ['iron-ore', 2],
    ]);
    expect(result.drops[0]?.rewardId).not.toBe(result.drops[1]?.rewardId);
    expect(result.combats).toHaveLength(2);
    expect(
      result.combats[0]?.log[0]?.tagInteractions.some((entry) => entry.tagId === 'base:construct'),
    ).toBe(true);
  });

  it('keeps Angel banishments unavailable through offline world time', () => {
    const angelTag = officialContent.enemyTags.get('race:angel-halo-genesi')!;
    const angel: CombatActor = {
      ...player,
      id: 'angel-player',
      speciesId: 'angel',
      tags: [angelTag.id],
      actions: [{ ...strike, damage: { ...strike.damage!, amount: 10 } }],
    };
    const ghost: EnemyDefinition = {
      ...enemy,
      id: 'test:echo-wraith',
      name: 'Echo Wraith',
      tags: ['base:ghost'],
      hp: { current: 100, maximum: 100 },
      tenacity: { current: 0, maximum: 0 },
      experience: 100,
    };
    const ghostExpedition: ExpeditionDefinition = {
      ...expedition,
      spawnIntervalMs: 1,
      encounters: [{ id: 'ghosts', enemyId: ghost.id, weight: 1 }],
    };
    const worldStart = 1_700_000_000_000;
    const first = simulateExpedition({
      sessionId: 'angel-banishment-first',
      player: angel,
      expedition: ghostExpedition,
      enemies: [ghost],
      lootTables,
      durationMs: 1_000,
      seed: 805,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
      worldTimeStartMs: worldStart,
    });

    expect(first.combats[0]?.actors).toContainEqual(
      expect.objectContaining({ speciesId: ghost.id, state: 'banished' }),
    );
    const banishedUntil = first.combats[0]?.actors.find(
      (actor) => actor.speciesId === ghost.id,
    )?.banishedUntil;
    expect(first).toMatchObject({
      kills: 0,
      experience: 0,
      drops: [],
      enemyBanishments: { [ghost.id]: banishedUntil },
    });
    expect(banishedUntil).toBeGreaterThan(worldStart + 86_400_000 - 1);

    const beforeExpiry = simulateExpedition({
      sessionId: 'angel-banishment-offline-resume',
      player: angel,
      expedition: ghostExpedition,
      enemies: [ghost],
      lootTables,
      durationMs: 1_000,
      seed: 806,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
      worldTimeStartMs: worldStart + 3_600_000,
      enemyBanishments: first.enemyBanishments,
    });
    expect(beforeExpiry.combats).toHaveLength(0);
    expect(beforeExpiry.enemyBanishments).toEqual(first.enemyBanishments);

    const expiryDuringActivity = simulateExpedition({
      sessionId: 'angel-banishment-expiry-during-activity',
      player: angel,
      expedition: ghostExpedition,
      enemies: [ghost],
      lootTables,
      durationMs: 90_000_000,
      seed: 808,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
      worldTimeStartMs: worldStart + 3_600_000,
      enemyBanishments: first.enemyBanishments,
    });
    expect(expiryDuringActivity.combats).toHaveLength(1);

    const afterExpiry = simulateExpedition({
      sessionId: 'angel-banishment-expired',
      player: angel,
      expedition: ghostExpedition,
      enemies: [ghost],
      lootTables,
      durationMs: 1_000,
      seed: 807,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
      worldTimeStartMs: worldStart + 86_400_001,
      enemyBanishments: first.enemyBanishments,
    });
    expect(afterExpiry.combats).toHaveLength(1);
  });

  it('validates banishment epoch timestamps and stored expiry maps', () => {
    const input = {
      sessionId: 'invalid-banishment-clock',
      player,
      expedition,
      enemies: [enemy],
      lootTables,
      durationMs: 1,
      seed: 809,
    };

    for (const worldTimeStartMs of [Number.NaN, -1]) {
      expect(() => simulateExpedition({ ...input, worldTimeStartMs })).toThrow(
        'Expedition world time must be a non-negative safe integer.',
      );
    }
    expect(() => simulateExpedition({ ...input, enemyBanishments: { '': 1 } })).toThrow(
      'Expedition banishments must contain enemy ids and valid timestamps.',
    );
    expect(() =>
      simulateExpedition({ ...input, enemyBanishments: { [enemy.id]: Number.NaN } }),
    ).toThrow('Expedition banishments must contain enemy ids and valid timestamps.');
    expect(() => simulateExpedition({ ...input, enemyBanishments: { [enemy.id]: -1 } })).toThrow(
      'Expedition banishments must contain enemy ids and valid timestamps.',
    );
    expect(() =>
      simulateExpedition({ ...input, worldTimeStartMs: Number.MAX_SAFE_INTEGER }),
    ).toThrow('Expedition world time exceeds the safe integer range.');
  });

  it('applies cumulative racial rest penalties to every post-grace offline encounter', () => {
    const heavyPlayer = {
      ...player,
      actions: [{ ...strike, damage: { ...strike.damage!, amount: 1_000 } }],
      effects: [
        { id: 'core:fragile', category: 'debuff', potency: 99, counter: 1 },
        { id: 'core:haste', category: 'buff', potency: 1, counter: 1 },
      ],
    };
    const result = simulateExpedition({
      sessionId: 'doll-rest-fatigue',
      player: heavyPlayer,
      expedition: { ...expedition, spawnIntervalMs: 60_000 },
      enemies: [{ ...enemy, hp: { current: 50, maximum: 50 }, actions: [] }],
      lootTables,
      durationMs: 120_000,
      seed: 34,
      statusRegistry: [...officialContent.effects.values()],
      worldTimeStartMs: 5 * 86_400_000,
      racialRestPenalty: {
        afterWorldTimeMs: 4 * 86_400_000,
        previousCombats: 2,
        penaltyEffects: [
          { id: 'core:fragile', category: 'debuff', potency: 0, counter: 0 },
          { id: 'core:attack-reduction', category: 'debuff', potency: 5, counter: 1 },
        ],
      },
    });
    const attackPenalties = result.combats.map(
      (combat) =>
        combat.log
          .find((entry) => entry.actorId === player.id && entry.actionId === strike.id)
          ?.modifiers.find(({ id }) => id === 'status-outgoing-damage')?.value,
    );

    expect(result.combats).toHaveLength(2);
    expect(result.racialRestCombats).toBe(2);
    expect(attackPenalties).toEqual([-150, -200]);
  });

  it('validates racial rest simulation configuration and preserves the grace period', () => {
    const input = {
      sessionId: 'doll-rest-validation',
      player,
      expedition,
      enemies: [enemy],
      lootTables,
      durationMs: 1,
      seed: 35,
    };
    const validPenalty = {
      afterWorldTimeMs: 4 * 86_400_000,
      previousCombats: 0,
      penaltyEffects: [{ id: 'core:fragile', category: 'debuff', potency: 1, counter: 1 }],
    };

    for (const racialRestPenalty of [
      { ...validPenalty, afterWorldTimeMs: Number.NaN },
      { ...validPenalty, afterWorldTimeMs: -1 },
      { ...validPenalty, previousCombats: Number.NaN },
      { ...validPenalty, previousCombats: -1 },
      { ...validPenalty, penaltyEffects: [] },
    ]) {
      expect(() => simulateExpedition({ ...input, racialRestPenalty })).toThrow(
        'Racial rest penalty must contain a valid deadline, count, and effects.',
      );
    }

    const beforeDeadline = simulateExpedition({
      ...input,
      worldTimeStartMs: 0,
      racialRestPenalty: validPenalty,
    });
    expect(beforeDeadline.racialRestCombats).toBe(0);
  });

  it('runs the Kitsune charge and will-o-wisp loop inside expedition combat', () => {
    const kitsune = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'kitsune',
          name: 'Kitsune',
          raceId: 'kitsune',
          classId: 'wanderer',
        }),
        attributes: {
          physical: {
            vigor: 6,
            resistance: 8,
            speed: 12,
            dexterity: 6,
            precision: 4,
            strength: 10,
          },
          energetic: { spirit: 4 },
        },
      },
      officialContent.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      officialContent.races.get('kitsune'),
      officialContent.systems,
      [...officialContent.energies.values()],
    );
    const durableGolem = { ...enemy, hp: { current: 10_000, maximum: 10_000 } };
    const result = simulateExpedition({
      sessionId: 'kitsune-wisp-expedition',
      player: kitsune,
      expedition,
      enemies: [durableGolem],
      lootTables,
      durationMs: 1,
      seed: 322,
      tagRegistry: [...officialContent.enemyTags.values()],
      statusRegistry: [...officialContent.effects.values()],
    });

    expect(
      result.combats[0]?.log.some(
        (entry) =>
          entry.actionId === 'race:kitsune-will-o-wisp' &&
          entry.effectsApplied.includes('charge-consumed:core:charge'),
      ),
    ).toBe(true);
    expect(result.combats[0]?.actors.find(({ side }) => side === 'enemy')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:burn', potency: 6 }),
        expect.objectContaining({ id: 'core:confusion', potency: 6 }),
      ]),
    );
  });

  it.each([
    {
      expeditionId: 'core:p4-apexia-quest-2',
      hazard: 'garlic',
      statusId: 'core:poison',
    },
    {
      expeditionId: 'core:p4-xochitlan-dungeon-3',
      hazard: 'sacred-symbol',
      statusId: 'core:stun',
    },
  ])(
    'carries the $hazard weakness through official expedition $expeditionId',
    ({ expeditionId, hazard, statusId }) => {
      const race = officialContent.races.get('vampire')!;
      const activity = officialContent.expeditions.get(expeditionId)!;
      const hazards = (activity.environment as unknown as { hazards?: string[] }).hazards;
      expect(hazards).toContain(hazard);

      const vampire: CombatActor = {
        ...player,
        id: 'a-vampire',
        name: 'Vampiro',
        speciesId: 'vampire',
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        hp: { current: 1_000, maximum: 1_000 },
      };
      const combatEnemy: EnemyDefinition = {
        ...enemy,
        hp: { current: 10_000, maximum: 10_000 },
        actions: [
          {
            ...strike,
            id: 'test:execution',
            damage: { ...strike.damage!, amount: 2_000 },
          },
        ],
        actionPriority: ['test:execution'],
      };
      const result = simulateExpedition({
        sessionId: `vampire-hazard-${hazard}`,
        player: vampire,
        expedition: {
          ...activity,
          encounters: [{ id: 'hazard-test', enemyId: combatEnemy.id, weight: 1 }],
        },
        enemies: [combatEnemy],
        lootTables,
        durationMs: 1,
        seed: 128,
        tagRegistry: [...officialContent.enemyTags.values()],
        statusRegistry: [...officialContent.effects.values()],
      });
      const combat = result.combats[0]!;

      expect(
        combat.log.some((entry) => entry.effectsApplied.includes(`a-vampire:${statusId}`)),
      ).toBe(true);
      if (hazard === 'sacred-symbol') {
        expect(combat.log.some((entry) => entry.actionId === strike.id)).toBe(false);
      }
    },
  );

  it('applies the configured death retention to XP and material quantities and restores the player', () => {
    const lethal: EnemyDefinition = {
      ...enemy,
      actions: [
        {
          ...strike,
          id: 'base:lethal',
          name: 'Lethal',
          damage: { ...strike.damage!, amount: 1_000 },
        },
      ],
      actionPriority: ['base:lethal'],
      experience: 10,
    };
    const nonFightingPlayer = {
      ...player,
      id: '0-player',
      actions: [strike],
      actionPriority: [strike.id],
    };
    const result = simulateExpedition({
      sessionId: 'session-death',
      player: nonFightingPlayer,
      expedition: {
        ...expedition,
        encounters: [{ id: 'lethal', enemyId: lethal.id, weight: 1, count: 2 }],
      },
      enemies: [lethal],
      lootTables,
      durationMs: 1,
      seed: 5,
    });

    expect(result.deaths).toBe(1);
    expect(result.experience).toBe(2);
    expect(result.drops).toHaveLength(0);
    expect(result.combats[0]?.actors.find((actor) => actor.id === '0-player')?.state).toBe('dead');
    expect(result.nextPlayer).toMatchObject({ hp: { current: 100, maximum: 100 }, state: 'ready' });
  });

  it('validates the expedition schedule, references, retention, and run identifiers', () => {
    const input = {
      sessionId: 'bad',
      player,
      expedition,
      enemies: [enemy],
      lootTables,
      durationMs: 10,
      seed: 1,
    };
    expect(() => simulateExpedition({ ...input, durationMs: 0 })).toThrow();
    expect(() => simulateExpedition({ ...input, seed: -1 })).toThrow();
    expect(() => simulateExpedition({ ...input, sessionId: ' ' })).toThrow();
    expect(() => simulateExpedition({ ...input, enemies: [] })).toThrow();
    expect(() =>
      simulateExpedition({ ...input, expedition: { ...expedition, spawnIntervalMs: 0 } }),
    ).toThrow();
    expect(() =>
      simulateExpedition({ ...input, expedition: { ...expedition, deathRewardRetention: 1.5 } }),
    ).toThrow();
    expect(() =>
      simulateExpedition({
        ...input,
        expedition: { ...expedition, encounters: [{ id: 'missing', enemyId: 'none', weight: 1 }] },
      }),
    ).toThrow();
    expect(() =>
      simulateExpedition({
        ...input,
        expedition: {
          ...expedition,
          encounters: [{ id: 'zero-count', enemyId: enemy.id, weight: 1, count: 0 }],
        },
      }),
    ).toThrow('Invalid encounter count');
    expect(() =>
      simulateExpedition({ ...input, expedition: { ...expedition, encounters: [] } }),
    ).toThrow('at least one encounter');
    expect(() => simulateExpedition({ ...input, lootTables: [] })).toThrow(
      'references missing loot table',
    );
  });

  it('supports deterministic encounter boundaries, variants, node unlocks, and enemies without loot', () => {
    expect(
      chooseEncounter(
        {
          ...expedition,
          encounters: [
            { id: 'first', enemyId: enemy.id, weight: 1 },
            { id: 'last', enemyId: enemy.id, weight: 1 },
          ],
        },
        () => 1,
      ).id,
    ).toBe('last');
    const noLoot = { ...enemy, lootTableId: undefined, variantId: 'Elite' };
    const dungeon = {
      ...expedition,
      nodeUnlocks: undefined,
      encounters: [{ id: 'variant', enemyId: noLoot.id, weight: 1, variantId: 'Ascended' }],
    };
    const result = simulateExpedition({
      sessionId: 'variant-run',
      player,
      expedition: dungeon,
      enemies: [noLoot],
      lootTables,
      durationMs: 1,
      seed: 0,
    });
    expect(result.kills).toBe(1);
    expect(result.drops).toEqual([]);
    expect(result.combats[0]?.actors.find((actor) => actor.side === 'enemy')?.name).toBe(
      'Training Golem · Ascended',
    );

    const quest = simulateExpedition({
      sessionId: 'quest-run',
      player,
      expedition: { ...expedition, activityKind: 'quest', nodeUnlocks: ['core:must-not-unlock'] },
      enemies: [enemy],
      lootTables: [{ ...lootTables[0]!, unlockNodeIds: ['core:loot-node'] }],
      durationMs: 1,
      seed: 1,
    });
    expect(quest.unlockedNodeIds).toEqual([]);
    const raid = simulateExpedition({
      sessionId: 'raid-run',
      player,
      expedition: {
        ...expedition,
        activityKind: 'raid',
        nodeUnlocks: ['core:raid-boss-node'],
      },
      enemies: [enemy],
      lootTables: [{ ...lootTables[0]!, unlockNodeIds: ['core:loot-node'] }],
      durationMs: 1,
      seed: 1,
    });
    expect(raid.unlockedNodeIds).toEqual(['core:loot-node', 'core:raid-boss-node']);
  });

  it('rejects combats without a valid next event', () => {
    const state = createCombatState(
      'bad-schedule',
      [
        player,
        {
          ...enemy,
          id: enemy.id,
          speciesId: enemy.id,
          side: 'enemy',
          state: 'ready',
          nextEventAt: 0,
        },
      ],
      2,
    );
    state.actors.forEach((actor) => {
      actor.nextEventAt = Number.NaN;
    });
    expect(() => fightToWinner(state)).toThrow('has no valid next event');
  });

  it('rejects accumulated experience outside safe integer bounds', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const longLived = { ...enemy, experience: max };
    expect(() =>
      simulateExpedition({
        sessionId: 'xp-overflow',
        player,
        expedition: {
          ...expedition,
          encounters: [{ id: 'pair', enemyId: enemy.id, weight: 1, count: 2 }],
        },
        enemies: [longLived],
        lootTables,
        durationMs: 1,
        seed: 2,
      }),
    ).toThrow('experience exceeds');
  });

  it('rejects accumulated virtual duration outside safe integer bounds', () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(() =>
      simulateExpedition({
        sessionId: 'time-overflow',
        player,
        expedition: { ...expedition, spawnIntervalMs: max - 1 },
        enemies: [enemy],
        lootTables,
        durationMs: max,
        seed: 2,
      }),
    ).toThrow('virtual duration exceeds');
  });
});
