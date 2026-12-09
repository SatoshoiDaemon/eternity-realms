import { describe, expect, it } from 'vitest';
import { createCharacter } from '../domain/model';
import type {
  CombatActor,
  CombatAction,
  CombatPolicyCondition,
  CombatStatusDefinition,
  AppliedCombatEffect,
  CombatEnvironment,
} from './types';
import { advanceCombat, comparePolicyCondition, createCombatState } from './combat-engine';
import { createCharacterCombatActor } from './player-actor';
import {
  BASE_ENEMY_TAGS,
  evaluateTagEffects,
  loadTagRegistry,
  type EnemyTagDefinition,
  type TagRule,
} from './tag-registry';
import { loadOfficialContent } from '../content/registry';
import { learnRacialTechnique } from '../domain/racial-technique-library';

const strike: CombatAction = {
  id: 'base:strike',
  name: 'Strike',
  kind: 'attack',
  target: 'enemy',
  intervalMs: 1_000,
  accuracy: 1,
  damage: {
    amount: 40,
    channel: 'physical',
    subtype: 'crushing',
    properties: [],
    origin: { kind: 'ability', id: 'base:strike' },
  },
};

function actor(
  id: string,
  side: 'party' | 'enemy',
  overrides: Partial<CombatActor> = {},
): CombatActor {
  return {
    id,
    name: id,
    speciesId: `${side}:test`,
    tags: [],
    side,
    attributes: { vigor: 10, resistance: 0, speed: 10, dexterity: 10, precision: 10, strength: 10 },
    hp: { current: 100, maximum: 100 },
    tenacity: { current: 0, maximum: 0 },
    energy: {},
    equipment: [],
    actions: [strike],
    effects: [],
    policy: { id: 'base:default', rules: [] },
    actionPriority: ['base:strike'],
    mitigation: { physical: 0, magical: 0 },
    position: { x: side === 'party' ? 0 : 1, y: 0 },
    nextEventAt: 0,
    state: 'ready',
    ...overrides,
  };
}

function areaEffectTag(id: string, event: string, value: unknown): EnemyTagDefinition {
  return {
    id,
    category: 'behavior',
    name: 'Area-effect test',
    description: 'Reusable area-effect test tag.',
    origin: 'test',
    activationConditions: [],
    eventsObserved: [event],
    modifiers: [
      {
        id: `${id}:rule`,
        event,
        conditions: [],
        interactionId: `${id}:interaction`,
        potency: 1,
        priority: 1,
        effect: { type: 'area_effect', value },
      },
    ],
    interactions: [{ id: `${id}:interaction`, counterplay: 'Test area-effect behavior.' }],
    requirements: [],
    properties: ['test'],
  };
}

function reactionRule(
  id: string,
  event: string,
  type: TagRule['effect']['type'],
  value: unknown,
  conditions: TagRule['conditions'],
  maxUsesPerCombat?: number,
): TagRule {
  return {
    id,
    event,
    conditions,
    interactionId: `${id}:interaction`,
    potency: 1,
    priority: 1,
    ...(maxUsesPerCombat === undefined ? {} : { maxUsesPerCombat }),
    effect: { type, value } as TagRule['effect'],
  };
}

function reactionTag(id: string, modifiers: TagRule[]): EnemyTagDefinition {
  const interactions = [...new Set(modifiers.map(({ interactionId }) => interactionId))].map(
    (interactionId) => ({ id: interactionId, counterplay: 'Test the reactive status.' }),
  );
  return {
    id,
    category: 'behavior',
    name: 'Reactive status test',
    description: 'Exercises reusable status event reactions.',
    origin: 'test',
    activationConditions: [],
    eventsObserved: [...new Set(modifiers.map(({ event }) => event))],
    modifiers,
    interactions,
    requirements: [],
    properties: ['test'],
  };
}

describe('deterministic event combat', () => {
  it('shuts down Doll consciousness and rejects automatic revival at lethal HP', () => {
    const race = loadOfficialContent().races.get('doll')!;
    const lethal: CombatAction = {
      ...strike,
      id: 'test:creator-only-restoration',
      damage: { ...strike.damage!, amount: 1_000 },
    };
    const killer = actor('a-hunter', 'enemy', {
      actions: [lethal],
      actionPriority: [lethal.id],
    });
    const doll = actor('z-doll', 'party', {
      tags: [race.combatTag!.id],
      actions: [],
      actionPriority: [],
      revivalCharges: 2,
      soulAnchorAvailable: true,
    });
    const result = advanceCombat(
      createCombatState('doll-consciousness-shutdown', [killer, doll], 18, {}, [
        ...loadOfficialContent().enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find(({ id }) => id === doll.id)).toMatchObject({
      state: 'dead',
      hp: { current: 0 },
      revivalCharges: 2,
      soulAnchorAvailable: true,
    });
  });

  it.each([
    { name: 'urban', environment: { type: 'urban' }, multiplier: 2 },
    { name: 'imperial city', environment: { type: 'imperial-city' }, multiplier: 2 },
    { name: 'cavern', environment: { type: 'cavern' }, multiplier: 2 },
    { name: 'volcanic cavern', environment: { type: 'volcanic_cavern' }, multiplier: 2 },
    {
      name: 'declared enclosed space',
      environment: { hazards: ['enclosed-space'] },
      multiplier: 2,
    },
    {
      name: 'urban enclosed space',
      environment: { type: 'urban', hazards: ['enclosed-space'] },
      multiplier: 4,
    },
    { name: 'open terrain', environment: { type: 'plains' }, multiplier: 1 },
  ])('doubles Elemental resource costs in $name environments', ({ environment, multiplier }) => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const tagRegistry = [
      ...content.enemyTags.values(),
      race.combatTag! as unknown as EnemyTagDefinition,
    ];
    const action: CombatAction = {
      ...strike,
      id: 'test:elemental-paid-spell',
      kind: 'magic',
      damage: {
        ...strike.damage!,
        amount: 1,
        channel: 'magical',
        element: 'fire',
        properties: ['energy'],
      },
      cost: { resource: 'mana', amount: 3 },
      properties: ['energy', 'requires-charge-4'],
    };
    const elemental = actor('elemental-caster', 'party', {
      tags: [...race.combatTags!, race.combatTag!.id],
      actions: [action],
      actionPriority: [action.id],
      energy: { mana: 100 },
      effects: [{ id: 'core:charge', category: 'buff', potency: 4 * multiplier, counter: 99 }],
    });
    const target = actor('elemental-cost-target', 'enemy', {
      hp: { current: 1_000, maximum: 1_000 },
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        `elemental-cost:${multiplier}:${environment.type ?? 'hazard'}`,
        [elemental, target],
        9_180 + multiplier,
        environment,
        tagRegistry,
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === elemental.id)?.energy.mana).toBe(
      100 - 3 * multiplier,
    );
    expect(result.log[0]?.resourceChanges).toContainEqual(
      expect.objectContaining({
        actorId: elemental.id,
        resource: 'mana',
        before: 100,
        after: 100 - 3 * multiplier,
      }),
    );
    expect(result.actors.find(({ id }) => id === elemental.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 2 }),
    );
  });

  it('doubles Elemental action status costs in urban and enclosed environments', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const action: CombatAction = {
      ...strike,
      id: 'test:elemental-charge-paid-spell',
      kind: 'magic',
      statusCost: { statusId: 'core:charge', amount: 3 },
      damage: { ...strike.damage!, amount: 1, channel: 'magical', element: 'fire' },
    };
    const run = (environment: CombatEnvironment) => {
      const caster = actor('elemental-charge-caster', 'party', {
        tags: [race.combatTag!.id],
        actions: [action],
        actionPriority: [action.id],
        effects: [{ id: 'core:charge', category: 'buff', potency: 6, counter: 99 }],
      });
      const target = actor('elemental-charge-target', 'enemy', {
        hp: { current: 1_000, maximum: 1_000 },
        nextEventAt: 10_000,
      });
      return advanceCombat(
        createCombatState(
          `elemental-status-cost:${environment.type ?? 'open'}`,
          [caster, target],
          9_185,
          environment,
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    };

    const urban = run({ type: 'urban' });
    const open = run({ type: 'plains' });
    expect(urban.log[0]?.actionId).toBe(action.id);
    expect(
      urban.actors.find(({ id }) => id === 'elemental-charge-caster')?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:charge' }));
    expect(open.actors.find(({ id }) => id === 'elemental-charge-caster')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 3 }),
    );
  });

  it('rounds fractional environmental status costs down without requiring a zero-cost status', () => {
    const content = loadOfficialContent();
    const costTag: EnemyTagDefinition = {
      id: 'mod:half-status-cost',
      category: 'behavior',
      name: 'Half status costs',
      description: 'Reduces declared status costs by half.',
      origin: 'test',
      activationConditions: ['a combat action is evaluated'],
      eventsObserved: ['environment.tick'],
      modifiers: [
        {
          id: 'mod:half-status-cost:environment',
          event: 'environment.tick',
          conditions: [],
          interactionId: 'mod:half-status-cost:environment',
          potency: 1,
          priority: 1,
          effect: {
            type: 'environment_modifier',
            value: { resourceCostMultiplier: 0.5 },
          },
        },
      ],
      interactions: [
        {
          id: 'mod:half-status-cost:environment',
          counterplay: 'The status cost rounds down to zero.',
        },
      ],
      requirements: [],
      properties: ['modded'],
    };
    const action: CombatAction = {
      ...strike,
      id: 'test:zero-status-cost',
      statusCost: { statusId: 'core:charge', amount: 1 },
    };
    const caster = actor('fractional-cost-caster', 'party', {
      tags: [costTag.id],
      actions: [action],
      actionPriority: [action.id],
      effects: [],
    });
    const target = actor('fractional-cost-target', 'enemy', {
      hp: { current: 1_000, maximum: 1_000 },
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'fractional-status-cost-floor',
        [caster, target],
        9_190,
        { type: 'plains' },
        [...content.enemyTags.values(), costTag],
      ),
      0,
    );

    expect(result.log[0]?.actionId).toBe(action.id);
    expect(result.actors.find(({ id }) => id === caster.id)?.effects).toEqual([]);
    expect(result.log[0]?.effectsApplied).not.toContain('status-consumed:core:charge');
  });

  it('ends Dragon complete form after three turns without a successful hit', () => {
    const content = loadOfficialContent();
    const dragon = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'dragon-tyrant',
          name: 'Tirano',
          raceId: 'dragon',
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
          energetic: {},
        },
        racialForm: 'complete',
      },
      content.items,
      { accuracy: 0.9, intervalMs: 1_000 },
      [],
      content.races.get('dragon'),
    );
    dragon.statusBaseBars = { hpMaximum: 60, tenacityMaximum: 160 };
    const missedStrike: CombatAction = {
      ...strike,
      id: 'test:dragon-missed-strike',
      accuracy: 0,
      damage: { ...strike.damage!, amount: 1 },
    };
    dragon.actions = [missedStrike];
    dragon.actionPriority = [missedStrike.id];
    const target = actor('target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 10_000,
    });
    const initial = createCombatState('dragon-tyrant-idle-form', [dragon, target], 127, {}, [
      ...content.enemyTags.values(),
    ]);

    const afterTwoMisses = advanceCombat(initial, 416);
    expect(afterTwoMisses.actors.find(({ id }) => id === dragon.id)?.racialForm).toBe('complete');
    expect(
      afterTwoMisses.actors
        .find(({ id }) => id === dragon.id)
        ?.effects.some(({ id }) => id === 'core:confusion'),
    ).toBe(false);

    delete afterTwoMisses.statusRegistry;
    const ended = advanceCombat(afterTwoMisses, 2_000);
    const endedDragon = ended.actors.find(({ id }) => id === dragon.id)!;
    expect(endedDragon.racialForm).toBeUndefined();
    expect(endedDragon.attributes).toMatchObject({
      vigor: 6,
      resistance: 8,
      speed: 12,
      dexterity: 6,
      precision: 4,
      strength: 10,
    });
    expect(endedDragon.hp.maximum).toBe(30);
    expect(endedDragon.tenacity.maximum).toBe(80);
    expect(endedDragon.statusBaseBars).toEqual({ hpMaximum: 30, tenacityMaximum: 80 });
    expect(endedDragon.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:dragon-complete-form' }),
    );
    expect(endedDragon.effects).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 2, counter: 1 }),
    );
  });

  it('pays the Dragon elemental breath tribute and advances the selected Mana affinity', () => {
    const content = loadOfficialContent();
    const race = content.races.get('dragon')!;
    const template = race.combatActions!.find(({ id }) => id === 'race:dragon-elemental-breath')!;
    const dragon = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'dragon-breath-mana',
          name: 'Draconic mage',
          raceId: 'dragon',
          classId: 'wanderer',
        }),
        energy: { affinity: 'mana', affinities: ['fire'], reserves: { mana: 30 } },
        racialElement: 'fire',
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      content.systems,
      [...content.energies.values()],
    );
    const breath = dragon.actions.find(({ id }) => id === template.id)!;
    dragon.actions = [breath];
    dragon.actionPriority = [breath.id];
    dragon.effects = [
      {
        id: 'core:charge',
        category: 'buff',
        potency: 5,
        counter: 99,
        sourcePotencies: { [dragon.id]: 5 },
        untrackedPotency: 0,
      },
    ];
    const target = actor('breath-target', 'enemy', {
      nextEventAt: 100_000,
      hp: { current: 10_000, maximum: 10_000 },
    });
    const result = advanceCombat(
      createCombatState('dragon-mana-breath', [dragon, target], 411, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    const updatedDragon = result.actors.find(({ id }) => id === dragon.id)!;
    const attack = result.log.find(({ actionId }) => actionId === breath.id)!;

    expect(attack.damageFinal).toBe(100);
    expect(attack.effectsApplied).toEqual(
      expect.arrayContaining(['status-consumed:core:charge', 'charge-consumed:core:charge']),
    );
    expect(updatedDragon.mastery?.['mana:fire']).toBe(1);
    expect(updatedDragon.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
  });

  it('uses a spell learned through the Dragon library in the real automatic combat loop', () => {
    const content = loadOfficialContent();
    const race = content.races.get('dragon')!;
    const mana = content.energies.get('energy:mana')!;
    const base = createCharacter({
      id: 'dragon-library-combat',
      name: 'Library Dragon',
      raceId: 'dragon',
      classId: 'wanderer',
    });
    const eligible = {
      ...base,
      energy: { affinity: 'mana', affinities: ['fire'], reserves: { mana: 1_500 } },
      racialElement: 'fire',
    };
    const learned = learnRacialTechnique(
      eligible,
      race,
      mana,
      'mana:fire-advanced-magma',
      Date.UTC(2026, 11, 7, 12),
    );
    const dragon = createCharacterCombatActor(
      learned,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      content.systems,
      [...content.energies.values()],
    );
    const magma = dragon.actions.find(({ id }) => id === 'mana:fire-advanced-magma')!;
    dragon.actions = [magma];
    dragon.actionPriority = [magma.id];
    const target = actor('dragon-library-target', 'enemy', {
      nextEventAt: 100_000,
      hp: { current: 10_000, maximum: 10_000 },
    });
    const result = advanceCombat(
      createCombatState('dragon-library-spell', [dragon, target], 424, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.log[0]).toMatchObject({ actionId: 'mana:fire-advanced-magma', damageFinal: 500 });
    expect(result.actors.find(({ id }) => id === dragon.id)?.energy.mana).toBe(500);
  });

  it('uses the non-Mana Dragon multiplier and permits status costs on other actions', () => {
    const content = loadOfficialContent();
    const race = content.races.get('dragon')!;
    const template = race.combatActions!.find(({ id }) => id === 'race:dragon-elemental-breath')!;
    const dragon = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'dragon-breath-unaffiliated',
          name: 'Unaffiliated dragon',
          raceId: 'dragon',
          classId: 'wanderer',
        }),
        energy: { affinity: 'unaffiliated', reserves: {} },
        racialElement: 'water',
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      content.systems,
      [...content.energies.values()],
    );
    const breath = dragon.actions.find(({ id }) => id === template.id)!;
    dragon.actions = [breath];
    dragon.actionPriority = [breath.id];
    dragon.effects = [
      {
        id: 'core:charge',
        category: 'buff',
        potency: 5,
        counter: 99,
      },
    ];
    const target = actor('physical-breath-target', 'enemy', {
      nextEventAt: 100_000,
      hp: { current: 10_000, maximum: 10_000 },
    });
    const result = advanceCombat(
      createCombatState('dragon-unaffiliated-breath', [dragon, target], 412, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(result.log.find(({ actionId }) => actionId === breath.id)?.damageFinal).toBe(75);
    expect(result.actors.find(({ id }) => id === dragon.id)?.mastery).not.toHaveProperty(
      'mana:water',
    );

    const payer = actor('status-cost-payer', 'party', {
      actions: [
        {
          ...strike,
          id: 'test:status-cost-strike',
          statusCost: { statusId: 'core:charge', amount: 2 },
        },
      ],
      actionPriority: ['test:status-cost-strike'],
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 5,
          counter: 5,
          sourcePotencies: { ally: 1, 'status-cost-payer': 3, 'zz-source': 1 },
        },
      ],
    });
    const payerTarget = actor('status-cost-target', 'enemy', { nextEventAt: 100_000 });
    const payerResult = advanceCombat(
      createCombatState('partial-status-cost', [payer, payerTarget], 413, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(payerResult.actors.find(({ id }) => id === payer.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:charge',
        potency: 3,
        sourcePotencies: { 'status-cost-payer': 2, 'zz-source': 1 },
        untrackedPotency: 0,
      }),
    );
    expect(payerResult.log[0]?.effectsApplied).toContain('status-consumed:core:charge');

    const genericTokenAction: CombatAction = {
      ...strike,
      id: 'test:generic-token-strike',
      statusCost: { statusId: 'test:token', amount: 1 },
    };
    const genericTokenPayer = actor('generic-token-payer', 'party', {
      actions: [genericTokenAction],
      actionPriority: [genericTokenAction.id],
      effects: [{ id: 'test:token', category: 'buff', potency: 3, counter: 5 }],
    });
    const genericTokenTarget = actor('generic-token-target', 'enemy', { nextEventAt: 100_000 });
    const genericTokenResult = advanceCombat(
      createCombatState('generic-status-cost', [genericTokenPayer, genericTokenTarget], 417, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(
      genericTokenResult.actors.find(({ id }) => id === genericTokenPayer.id)?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'test:token', potency: 2 }));
    expect(genericTokenResult.log[0]?.effectsApplied).toContain('status-consumed:test:token');

    const implicitPotencyPayer = actor('implicit-potency-payer', 'party', {
      actions: [genericTokenAction],
      actionPriority: [genericTokenAction.id],
      effects: [{ id: 'test:token', category: 'buff', counter: 5 }],
    });
    const implicitPotencyResult = advanceCombat(
      createCombatState(
        'implicit-status-cost-potency',
        [implicitPotencyPayer, actor('implicit-potency-target', 'enemy', { nextEventAt: 100_000 })],
        418,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );
    expect(implicitPotencyResult.log[0]?.kind).toBe('attack');
    expect(
      implicitPotencyResult.actors.find(({ id }) => id === implicitPotencyPayer.id)?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'test:token' }));
  });

  it('skips a status-cost action if its cost is removed by a pre-action reaction', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const angelTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const costAction: CombatAction = {
      ...strike,
      id: 'test:hierarchy-cost-action',
      statusCost: { statusId: 'core:charge', amount: 1 },
    };
    const disarmTag = reactionTag('test:disarm-status-cost', [
      reactionRule(
        'test:disarm-status-cost:incoming',
        'status.incoming',
        'status_remove',
        { target: 'counterpart', statusId: 'core:charge' },
        [],
      ),
    ]);
    const superior = actor('a-status-cost-superior', 'party', {
      level: 11,
      tags: [...angelTags, disarmTag.id],
      actions: [costAction],
      actionPriority: [costAction.id],
      effects: [{ id: 'core:charge', category: 'buff', potency: 1, counter: 1 }],
    });
    const defiant = actor('b-status-cost-defiant', 'party', {
      level: 10,
      tags: [...angelTags, disarmTag.id],
      racialPreferences: { angelObedience: 'defy' },
      actions: [strike],
      actionPriority: [strike.id],
      nextEventAt: 1_000,
    });
    const target = actor('z-status-cost-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'status-cost-removed-before-use',
        [superior, defiant, target],
        419,
        {},
        [...content.enemyTags.values(), disarmTag],
        [...content.effects.values()],
      ),
      0,
    );

    expect(
      result.log.find(({ actorId, actionId }) => actorId === superior.id && actionId),
    ).toMatchObject({
      kind: 'action_skipped',
      actionId: costAction.id,
      damageFinal: 0,
    });
    expect(result.actors.find(({ id }) => id === superior.id)?.actionUseCounts).toBeUndefined();
    expect(result.actors.find(({ id }) => id === target.id)?.hp.current).toBe(100);
    expect(result.actors.find(({ id }) => id === superior.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );

    const nonDamagingCostAction: CombatAction = {
      ...costAction,
      id: 'test:hierarchy-non-damaging-cost-action',
      kind: 'guard',
      damage: undefined,
    };
    const nonDamagingSuperior = actor('a-non-damaging-superior', 'party', {
      level: 11,
      tags: [...angelTags, disarmTag.id],
      actions: [nonDamagingCostAction],
      actionPriority: [nonDamagingCostAction.id],
      effects: [{ id: 'core:charge', category: 'buff', potency: 1, counter: 1 }],
    });
    const nonDamagingDefiant = actor('b-non-damaging-defiant', 'party', {
      level: 10,
      tags: [...angelTags, disarmTag.id],
      racialPreferences: { angelObedience: 'defy' },
      actions: [strike],
      actionPriority: [strike.id],
      nextEventAt: 1_000,
    });
    const nonDamagingResult = advanceCombat(
      createCombatState(
        'non-damaging-status-cost-removed-before-use',
        [
          nonDamagingSuperior,
          nonDamagingDefiant,
          actor('z-non-damaging-target', 'enemy', { actions: [] }),
        ],
        422,
        {},
        [...content.enemyTags.values(), disarmTag],
        [...content.effects.values()],
      ),
      0,
    );
    expect(
      nonDamagingResult.log.find(
        ({ actorId, actionId }) =>
          actorId === nonDamagingSuperior.id && actionId === nonDamagingCostAction.id,
      ),
    ).toMatchObject({ kind: 'action_skipped', damageInitial: 0 });
  });

  it('uses wildcard damage-path multipliers when the attacker has no energy path', () => {
    const action: CombatAction = {
      ...strike,
      id: 'test:unspecified-energy-path',
      damage: {
        ...strike.damage!,
        energyPathMultipliers: { '*': 1.5 },
      },
    };
    const attacker = actor('unspecified-energy-attacker', 'party', {
      actions: [action],
      actionPriority: [action.id],
    });
    const target = actor('unspecified-energy-target', 'enemy', { nextEventAt: 100_000 });
    const result = advanceCombat(
      createCombatState('unspecified-energy-path', [attacker, target], 420),
      0,
    );

    expect(result.log[0]?.damageFinal).toBe(60);
    expect(result.log[0]?.modifiers).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'energy-path:unspecified' })]),
    );
  });

  it('enforces declarative energy-path restrictions and weapon exemptions', () => {
    const restrictions = {
      forbiddenProperties: ['mana', 'aura', 'chi', 'spirit'],
      forbiddenResources: ['mana', 'aura', 'chi', 'spirit'],
      exemptProperties: ['physical-weapon', 'mechanical-weapon', 'passive-weapon'],
    };
    const freeMagic: CombatAction = {
      ...strike,
      id: 'test:free-magic',
      kind: 'magic',
      properties: ['mana'],
      damage: { ...strike.damage!, channel: 'magical', properties: [] },
    };
    const energyStrike = (id: string, properties: string[]): CombatAction => ({
      ...strike,
      id,
      properties: ['energy', ...properties],
      damage: { ...strike.damage!, properties: ['energy', ...properties] },
    });
    const run = (
      action: CombatAction,
      charge = false,
      energy: Record<string, number> = {},
      actionRestrictions: NonNullable<CombatActor['energyActionRestrictions']> = restrictions,
    ) => {
      const player = actor('unaffiliated-user', 'party', {
        energyPath: 'unaffiliated',
        energy,
        energyActionRestrictions: actionRestrictions,
        actions: [action],
        actionPriority: [action.id],
        effects: charge ? [{ id: 'core:charge', category: 'buff', potency: 1, counter: 2 }] : [],
      });
      const target = actor(`target:${action.id}`, 'enemy', { nextEventAt: 100_000 });
      return advanceCombat(createCombatState(`restriction:${action.id}`, [player, target], 500), 0);
    };

    expect(run(freeMagic).log[0]?.kind).toBe('action_skipped');
    expect(run(energyStrike('test:raw-energy', [])).log[0]?.kind).toBe('attack');
    expect(run(energyStrike('test:mana-energy', ['mana'])).log[0]?.kind).toBe('action_skipped');
    const paidMana = { ...strike, id: 'test:paid-mana', cost: { resource: 'mana', amount: 1 } };
    expect(run(paidMana, false, { mana: 10 }).log[0]?.kind).toBe('action_skipped');
    expect(run(paidMana, false, { mana: 10 }, { forbiddenResources: ['mana'] }).log[0]?.kind).toBe(
      'action_skipped',
    );
    const weaponExceptions: Array<[string, string]> = [
      ['physical-weapon', 'test:physical-energy-weapon'],
      ['mechanical-weapon', 'test:mechanical-energy-weapon'],
      ['passive-weapon', 'test:passive-energy-weapon'],
    ];
    for (const [property, id] of weaponExceptions) {
      const allowed = run(energyStrike(id, [property]));
      expect(allowed.log[0]).toMatchObject({ kind: 'attack', damageFinal: 40 });
    }

    const chargedPhysical = {
      ...strike,
      id: 'test:charged-physical-attack',
      statusCost: { statusId: 'core:charge', amount: 1 },
    } satisfies CombatAction;
    expect(run(chargedPhysical, true).log[0]?.kind).toBe('attack');
  });

  it('rejects elemental mastery increments that exceed the safe integer range', () => {
    const action: CombatAction = {
      ...strike,
      id: 'test:mastery-overflow',
      masteryFromElementPath: 'mana',
      damage: { ...strike.damage!, channel: 'magical', element: 'fire' },
    };
    const overMastered = actor('mastery-overflow', 'party', {
      energyPath: 'mana',
      mastery: { 'mana:fire': Number.MAX_SAFE_INTEGER },
      actions: [action],
      actionPriority: [action.id],
    });

    expect(() =>
      advanceCombat(
        createCombatState(
          'mastery-integer-overflow',
          [overMastered, actor('mastery-overflow-target', 'enemy')],
          421,
        ),
        0,
      ),
    ).toThrow('Mastery exceeds the safe integer range: mana:fire.');
  });

  it('treats zero status potency as one and leaves actions unavailable without tribute', () => {
    const content = loadOfficialContent();
    const statusCostAction: CombatAction = {
      ...strike,
      id: 'test:one-charge-strike',
      statusCost: { statusId: 'core:charge', amount: 1 },
    };
    const zeroCharge = actor('zero-charge', 'party', {
      actions: [statusCostAction],
      actionPriority: [statusCostAction.id],
      effects: [{ id: 'core:charge', category: 'buff', potency: 0, counter: 2 }],
    });
    const zeroChargeTarget = actor('zero-charge-target', 'enemy', { nextEventAt: 100_000 });
    const paid = advanceCombat(
      createCombatState('zero-charge-is-one', [zeroCharge, zeroChargeTarget], 414, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(paid.log[0]?.kind).toBe('attack');
    expect(paid.actors.find(({ id }) => id === zeroCharge.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );

    const empty = actor('empty-charge', 'party', {
      actions: [statusCostAction],
      actionPriority: [statusCostAction.id],
    });
    const emptyTarget = actor('empty-charge-target', 'enemy', { nextEventAt: 100_000 });
    const skipped = advanceCombat(
      createCombatState('missing-charge', [empty, emptyTarget], 415, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(skipped.log[0]?.kind).toBe('action_skipped');

    const silenced = actor('silenced-payer', 'party', {
      actions: [statusCostAction],
      actionPriority: [statusCostAction.id],
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 1,
          counter: 2,
        },
        {
          id: 'core:silence',
          category: 'control',
          potency: 1,
          counter: 2,
          mechanics: { operations: [], actionRules: { blockEnergyActions: true } },
        },
      ],
    });
    const silencedTarget = actor('silenced-target', 'enemy', { nextEventAt: 100_000 });
    const silencedResult = advanceCombat(
      createCombatState('silence-blocks-status-tribute', [silenced, silencedTarget], 416, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(silencedResult.log[0]?.kind).toBe('action_skipped');
    expect(silencedResult.actors.find(({ id }) => id === silenced.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
  });

  it('resets Dragon Tyrant inactivity when a successful hit lands', () => {
    const content = loadOfficialContent();
    const dragon = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'dragon-tyrant-hit',
          name: 'Tirano',
          raceId: 'dragon',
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
          energetic: {},
        },
        racialForm: 'complete',
      },
      content.items,
      { accuracy: 0.9, intervalMs: 1_000 },
      [],
      content.races.get('dragon'),
    );
    const firstHit: CombatAction = {
      ...strike,
      id: 'test:dragon-first-hit',
      accuracy: 1,
      maxUsesPerCombat: 1,
      damage: { ...strike.damage!, amount: 1 },
    };
    const missedStrike: CombatAction = {
      ...strike,
      id: 'test:dragon-followup-miss',
      accuracy: 0,
      damage: { ...strike.damage!, amount: 1 },
    };
    dragon.actions = [firstHit, missedStrike];
    dragon.actionPriority = [firstHit.id, missedStrike.id];
    const target = actor('target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 10_000,
    });
    const initial = createCombatState('dragon-tyrant-hit-resets-idle', [dragon, target], 128, {}, [
      ...content.enemyTags.values(),
    ]);

    const afterTwoMisses = advanceCombat(initial, 832);
    const stillTransformed = afterTwoMisses.actors.find(({ id }) => id === dragon.id)!;
    expect(stillTransformed.successfulHits).toBe(1);
    expect(stillTransformed.racialForm).toBe('complete');
    expect(stillTransformed.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:confusion' }),
    );

    const ended = advanceCombat(afterTwoMisses, 3_000);
    expect(ended.actors.find(({ id }) => id === dragon.id)?.racialForm).toBeUndefined();
  });

  it('uses declared form fallback for old combat saves and respects confusion immunity', () => {
    const content = loadOfficialContent();
    const dragon = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'dragon-tyrant-legacy',
          name: 'Tirano',
          raceId: 'dragon',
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
          energetic: {},
        },
        racialForm: 'complete',
      },
      content.items,
      { accuracy: 0.9, intervalMs: 1_000 },
      [],
      content.races.get('dragon'),
    );
    delete dragon.racialFormResetState;
    dragon.statusBaseBars = { hpMaximum: 60, tenacityMaximum: 160 };
    dragon.statusImmunities = ['core:confusion'];
    const missedStrike: CombatAction = {
      ...strike,
      id: 'test:dragon-legacy-missed-strike',
      accuracy: 0,
      damage: { ...strike.damage!, amount: 1 },
    };
    dragon.actions = [missedStrike];
    dragon.actionPriority = [missedStrike.id];
    const target = actor('target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 10_000,
    });
    const initial = createCombatState('dragon-tyrant-legacy-save', [dragon, target], 129, {}, [
      ...content.enemyTags.values(),
    ]);

    const ended = advanceCombat(initial, 2_000);
    const endedDragon = ended.actors.find(({ id }) => id === dragon.id)!;
    expect(endedDragon.racialForm).toBeUndefined();
    expect(endedDragon.attributes).toMatchObject({ vigor: 6, resistance: 8, strength: 10 });
    expect(endedDragon.hp).toEqual({ current: 30, maximum: 30 });
    expect(endedDragon.tenacity).toEqual({ current: 80, maximum: 80 });
    expect(endedDragon.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:confusion' }),
    );
  });

  it('restores additive form bonuses from fallback without adding absent attributes', () => {
    const formEffect: AppliedCombatEffect = {
      id: 'test:additive-racial-form',
      category: 'transformation',
      potency: 1,
      counter: 0,
      persistent: true,
      mechanics: {
        durationUnit: 'turns',
        operations: [
          {
            trigger: 'turn_end',
            operation: 'form_idle_termination',
            stateKey: 'test:additive-form-idle',
            formId: 'additive',
            missedTurnsBeforeEnd: 3,
            fallbackForm: {
              attributeBonuses: { strength: 5, untracked: 3 },
              attributeMultipliers: { dexterity: 2 },
              hpMultiplier: 1,
              tenacityMultiplier: 1,
            },
            penaltyStatus: {
              id: 'core:confusion',
              category: 'debuff',
              potency: 1,
              counter: 1,
            },
          },
        ],
      },
    };
    const missedStrike: CombatAction = {
      ...strike,
      id: 'test:additive-form-missed-strike',
      accuracy: 0,
      damage: { ...strike.damage!, amount: 1 },
    };
    const transformed = actor('additive-form-owner', 'party', {
      racialForm: 'additive',
      attributes: { ...actor('attribute-source', 'party').attributes, dexterity: 20, strength: 15 },
      effects: [formEffect],
      actions: [missedStrike],
      actionPriority: [missedStrike.id],
    });
    const target = actor('target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 10_000,
    });
    const initial = createCombatState('additive-form-fallback', [transformed, target], 131);

    const ended = advanceCombat(initial, 2_000);
    const endedActor = ended.actors.find(({ id }) => id === transformed.id)!;
    expect(endedActor.racialForm).toBeUndefined();
    expect(endedActor.attributes.strength).toBe(10);
    expect(endedActor.attributes.dexterity).toBe(10);
    expect(endedActor.attributes).not.toHaveProperty('untracked');
    expect(endedActor.effects).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 1, counter: 1 }),
    );

    const emptyFallbackEffect: AppliedCombatEffect = {
      id: 'test:empty-racial-form',
      category: 'transformation',
      potency: 1,
      counter: 0,
      persistent: true,
      mechanics: {
        durationUnit: 'turns',
        operations: [
          {
            trigger: 'turn_end',
            operation: 'form_idle_termination',
            stateKey: 'test:empty-form-idle',
            formId: 'empty',
            missedTurnsBeforeEnd: 3,
            fallbackForm: {},
            penaltyStatus: {
              id: 'core:confusion',
              category: 'debuff',
              potency: 1,
              counter: 1,
            },
          },
        ],
      },
    };
    const emptyFormOwner = actor('empty-form-owner', 'party', {
      racialForm: 'empty',
      effects: [emptyFallbackEffect],
      actions: [missedStrike],
      actionPriority: [missedStrike.id],
    });
    const emptyFallbackTarget = actor('empty-form-target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 10_000,
    });
    const emptyFallbackState = createCombatState(
      'empty-form-fallback',
      [emptyFormOwner, emptyFallbackTarget],
      132,
    );
    const emptyFallbackEnded = advanceCombat(emptyFallbackState, 2_000);
    const endedEmptyFormOwner = emptyFallbackEnded.actors.find(
      ({ id }) => id === emptyFormOwner.id,
    )!;
    expect(endedEmptyFormOwner.racialForm).toBeUndefined();
    expect(endedEmptyFormOwner.attributes).toEqual(emptyFormOwner.attributes);
  });

  it('ignores an idle-form rule when its form is no longer selected', () => {
    const content = loadOfficialContent();
    const dragon = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'dragon-tyrant-switched-form',
          name: 'Tirano',
          raceId: 'dragon',
          classId: 'wanderer',
        }),
        racialForm: 'complete',
      },
      content.items,
      { accuracy: 0.9, intervalMs: 1_000 },
      [],
      content.races.get('dragon'),
    );
    dragon.racialForm = 'other-form';
    const missedStrike: CombatAction = {
      ...strike,
      id: 'test:dragon-switched-form-missed-strike',
      accuracy: 0,
      damage: { ...strike.damage!, amount: 1 },
    };
    dragon.actions = [missedStrike];
    dragon.actionPriority = [missedStrike.id];
    const target = actor('target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 10_000,
    });
    const initial = createCombatState('dragon-tyrant-switched-form', [dragon, target], 130, {}, [
      ...content.enemyTags.values(),
    ]);

    const result = advanceCombat(initial, 2_000);
    const unchangedDragon = result.actors.find(({ id }) => id === dragon.id)!;
    expect(unchangedDragon.racialForm).toBe('other-form');
    expect(unchangedDragon.effects).toContainEqual(
      expect.objectContaining({ id: 'core:dragon-complete-form' }),
    );
    expect(unchangedDragon.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:confusion' }),
    );
  });

  it('expires world-clock statuses during a combat at their exact deadline', () => {
    const blessing = {
      id: 'core:blessing',
      category: 'buff',
      potency: 1,
      counter: 1,
      persistent: true,
      expiresAtWorldTime: 1_000,
    } as unknown as AppliedCombatEffect;
    const healing: CombatAction = {
      id: 'test:blessing-heal',
      name: 'Blessing heal',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 10,
    };
    const content = loadOfficialContent();
    const initial = createCombatState(
      'world-clock-status-expiry',
      [
        actor('player', 'party', {
          effects: [blessing],
          actions: [healing],
          actionPriority: [healing.id],
          hp: { current: 50, maximum: 100 },
        }),
        actor('enemy', 'enemy', { actions: [] }),
      ],
      900,
      {},
      undefined,
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
      0,
    );

    const blessedHealing = advanceCombat(initial, 0);
    const expired = advanceCombat(blessedHealing, 1_000);

    expect(expired.actors[0]?.effects).toEqual([]);
    expect(blessedHealing.actors[0]?.hp.current).toBe(61);
    expect(expired.actors[0]?.hp.current).toBe(71);
    expect(expired.log.some((entry) => entry.message === 'Efeito expirado: core:blessing.')).toBe(
      true,
    );
  });

  it('keeps world-clock statuses when a combat has no world-clock origin', () => {
    const blessing = {
      id: 'core:blessing',
      category: 'buff',
      potency: 1,
      counter: 1,
      persistent: true,
      expiresAtWorldTime: 1,
    } as unknown as AppliedCombatEffect;
    const initial = createCombatState(
      'world-clock-status-without-origin',
      [
        actor('player', 'party', { effects: [blessing] }),
        actor('enemy', 'enemy', {
          actions: [{ ...strike, damage: { ...strike.damage!, amount: 1 } }],
        }),
      ],
      901,
    );
    initial.worldTimeStartMs = undefined;

    const advanced = advanceCombat(initial, 1_000);

    expect(advanced.actors[0]?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing' }),
    );
  });

  it('rejects non-positive and non-finite declared actor heights', () => {
    for (const heightMeters of [0, Number.NaN]) {
      expect(() =>
        createCombatState(
          'invalid-actor-height',
          [actor('tall-invalid', 'party', { heightMeters }), actor('foe', 'enemy')],
          913,
        ),
      ).toThrow('Combat actor tall-invalid has invalid height.');
    }
  });

  it('rejects invalid world-clock origins and safely declines overflowed banishment expiry', () => {
    const actors = [actor('a-player', 'party'), actor('z-enemy', 'enemy')];
    for (const invalidWorldTime of [Number.NaN, -1]) {
      expect(() =>
        createCombatState(
          'invalid-world-clock',
          actors,
          801,
          {},
          undefined,
          undefined,
          invalidWorldTime,
        ),
      ).toThrow('Combat world time must be a non-negative safe integer.');
    }

    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    const overflowed = advanceCombat(
      createCombatState(
        'angel-banishment-overflow',
        [
          actor('angel', 'party', {
            speciesId: 'angel',
            tags: [angelTag.id],
            actions: [{ ...strike, damage: { ...strike.damage!, amount: 10 } }],
          }),
          actor('ghost', 'enemy', { tags: ['base:ghost'], actions: [] }),
        ],
        802,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
        Number.MAX_SAFE_INTEGER,
      ),
      0,
    );

    expect(overflowed.actors.find(({ id }) => id === 'ghost')?.state).toBe('alive');
  });

  it('derives configurable daylight hours, supports overnight windows, and honors explicit time', () => {
    const actors = [
      actor('a-player', 'party', { actions: [] }),
      actor('z-enemy', 'enemy', { actions: [] }),
    ];
    const dawn = createCombatState(
      'custom-dawn',
      actors,
      803,
      { daylightStartHour: 5, nightfallHour: 19 },
      undefined,
      undefined,
      Date.UTC(2026, 11, 5, 5),
    );
    const overnight = createCombatState(
      'custom-overnight-window',
      actors,
      804,
      { daylightStartHour: 18, nightfallHour: 6 },
      undefined,
      undefined,
      Date.UTC(2026, 11, 5, 2),
    );
    const explicitNight = advanceCombat(
      createCombatState(
        'explicit-environment-time',
        actors,
        805,
        { timeOfDay: 'night', daylightStartHour: 5, nightfallHour: 19 },
        undefined,
        undefined,
        Date.UTC(2026, 11, 5, 12),
      ),
      0,
    );

    expect(dawn.environment.timeOfDay).toBe('day');
    expect(overnight.environment.timeOfDay).toBe('day');
    expect(explicitNight.environment.timeOfDay).toBe('night');
    for (const environment of [
      { daylightStartHour: -1 },
      { nightfallHour: 24 },
      { daylightStartHour: 5.5 },
      { daylightStartHour: 7, nightfallHour: 7 },
    ]) {
      expect(() => createCombatState('invalid-daylight', actors, 806, environment)).toThrow(
        'Combat daylight hours must be distinct whole UTC hours between zero and 23.',
      );
    }
  });

  it('banishes weakened ghosts and demons for their declared world-clock duration', () => {
    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    const banish = (targetTags: string[], expectedDuration: number) => {
      const attacker = actor('angel', 'party', {
        speciesId: 'angel',
        tags: [angelTag.id],
        actions: [
          {
            ...strike,
            damage: {
              ...strike.damage!,
              amount: 10,
            },
          },
        ],
      });
      const target = actor('target', 'enemy', {
        tags: targetTags,
        actions: [],
        hp: { current: 100, maximum: 100 },
      });
      const state = advanceCombat(
        createCombatState(
          `angel-banishment:${targetTags.join(':')}`,
          [attacker, target],
          803,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()],
          1_700_000_000_000,
        ),
        0,
      );
      const banished = state.actors.find(({ id }) => id === 'target')!;
      expect(banished.state).toBe('banished');
      const hit = state.log.find(
        ({ actorId, actionId }) => actorId === 'angel' && actionId === strike.id,
      );
      expect(banished.banishedUntil).toBe(1_700_000_000_000 + hit!.timeMs + expectedDuration);
      expect(hit?.effectsApplied).toContain(`banished:${expectedDuration}`);
      expect(hit?.killed).toBe(false);
    };

    banish(['base:ghost'], 86_400_000);
    banish(['base:ethereal'], 86_400_000);
    banish(['base:demonic'], 172_800_000);
  });

  it('falls back to combat-relative time when no world-clock origin is present', () => {
    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    const state = createCombatState(
      'angel-banishment-without-world-clock',
      [
        actor('angel', 'party', {
          speciesId: 'angel',
          tags: [angelTag.id],
          actions: [{ ...strike, damage: { ...strike.damage!, amount: 10 } }],
        }),
        actor('ghost', 'enemy', { tags: ['base:ghost'], actions: [] }),
      ],
      803,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );
    state.worldTimeStartMs = undefined;

    const advanced = advanceCombat(state, 0);
    const ghost = advanced.actors.find(({ id }) => id === 'ghost')!;

    expect(ghost).toMatchObject({ banishedAt: 0, banishedUntil: 86_400_000 });
  });

  it('does not banish a target that stays at or above ninety percent HP', () => {
    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    const state = advanceCombat(
      createCombatState(
        'angel-banishment-threshold',
        [
          actor('angel', 'party', {
            speciesId: 'angel',
            tags: [angelTag.id],
            actions: [{ ...strike, damage: { ...strike.damage!, amount: 4 } }],
          }),
          actor('ghost', 'enemy', {
            tags: ['base:ghost'],
            actions: [],
            hp: { current: 100, maximum: 100 },
          }),
        ],
        804,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
        1_700_000_000_000,
      ),
      0,
    );

    const ghost = state.actors.find(({ id }) => id === 'ghost')!;
    expect(ghost).toMatchObject({
      state: 'alive',
      hp: { current: 90, maximum: 100 },
    });
    expect(ghost.banishedUntil).toBeUndefined();
  });

  it('evaluates target proximity and executes a reusable teleport movement', () => {
    const teleport = {
      id: 'test:teleport',
      name: 'Teleport',
      kind: 'move',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      movement: { kind: 'teleport', distance: 1 },
    } as unknown as CombatAction;
    const runAtDistance = (distance: number) =>
      advanceCombat(
        createCombatState(
          `teleport-distance:${distance}`,
          [
            actor('a-mover', 'party', {
              actions: [strike, teleport],
              actionPriority: [strike.id, teleport.id],
              policy: {
                id: 'test:proximity-policy',
                rules: [
                  {
                    actionId: teleport.id,
                    priority: 100,
                    conditions: [{ path: 'distance', operator: 'gt', value: 1 }],
                  },
                ],
              },
            }),
            actor('z-target', 'enemy', { actions: [], position: { x: distance, y: 0 } }),
          ],
          218,
        ),
        0,
      );

    const distant = runAtDistance(5);
    expect(distant.log[0]?.actionId).toBe(teleport.id);
    expect(distant.actors.find(({ id }) => id === 'a-mover')).toMatchObject({
      movementState: 'teleported',
      position: { x: 4, y: 0 },
    });
    expect(runAtDistance(1).log[0]?.actionId).toBe(strike.id);
  });

  it('keeps race actions locked until their declared character level', () => {
    const tailAction = {
      ...strike,
      id: 'race:test-tail-action',
      requiredLevel: 100,
    } as CombatAction;
    const runAtLevel = (level: number) =>
      advanceCombat(
        createCombatState(
          `race-action-level:${level}`,
          [
            actor('a-player', 'party', {
              ...({ level } as unknown as Partial<CombatActor>),
              actions: [tailAction, strike],
              actionPriority: [tailAction.id, strike.id],
            }),
            actor('z-target', 'enemy', { actions: [] }),
          ],
          219,
        ),
        0,
      );

    expect(runAtLevel(99).log[0]?.actionId).toBe(strike.id);
    expect(runAtLevel(100).log[0]?.actionId).toBe(tailAction.id);
    const unspecifiedLevel = advanceCombat(
      createCombatState(
        'race-action-default-level',
        [
          actor('a-player', 'party', {
            actions: [tailAction, strike],
            actionPriority: [tailAction.id, strike.id],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        220,
      ),
      0,
    );
    expect(unspecifiedLevel.log[0]?.actionId).toBe(strike.id);
  });

  it('limits a declared action to one use across the whole combat', () => {
    const limited = {
      ...strike,
      id: 'test:once-per-combat',
      name: 'Once per combat',
      target: 'lowest_enemy_hp' as const,
      damage: { ...strike.damage!, amount: 10 },
      maxUsesPerCombat: 1,
    } as CombatAction;
    const fallback = {
      ...strike,
      id: 'test:fallback-strike',
      name: 'Fallback strike',
      damage: { ...strike.damage!, amount: 1 },
    };
    const result = advanceCombat(
      createCombatState(
        'once-per-combat',
        [
          actor('a-limited', 'party', {
            actions: [limited, fallback],
            actionPriority: [limited.id, fallback.id],
          }),
          actor('b-first-target', 'enemy', {
            hp: { current: 1, maximum: 100 },
            actions: [],
          }),
          actor('z-second-target', 'enemy', { actions: [] }),
        ],
        322,
      ),
      2_000,
    );

    const actionIds = result.log
      .filter(({ actorId }) => actorId === 'a-limited')
      .map(({ actionId }) => actionId);
    expect(actionIds[0]).toBe(limited.id);
    expect(actionIds.filter((actionId) => actionId === limited.id)).toHaveLength(1);
    expect(actionIds.slice(1).every((actionId) => actionId === fallback.id)).toBe(true);
  });

  it('builds Fairy spell charge into one automated Rupture per combat', () => {
    const content = loadOfficialContent();
    const race = content.races.get('fairy')!;
    const rupture = race.combatActions!.find(({ id }) => id === 'race:fairy-rupture')!;
    const spell: CombatAction = {
      id: 'test:fairy-fire-spell',
      name: 'Fairy fire spell',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 20,
        channel: 'magical',
        element: 'fire',
        properties: [],
        origin: { kind: 'ability', id: 'test:fairy-fire-spell' },
      },
    };
    const fairy = actor('a-fairy', 'party', {
      tags: [...race.combatTags!, race.combatTag!.id],
      affinityElement: 'fire',
      actions: [spell, rupture, strike],
      actionPriority: [spell.id, rupture.id, strike.id],
      policy: race.combatPolicy!,
    });
    const target = actor('z-target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      actions: [],
      nextEventAt: 1_000_000,
    });
    const start = createCombatState(
      'fairy-rupture-automated',
      [fairy, target],
      323,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const firstSpell = advanceCombat(start, 0);
    expect(firstSpell.actors.find(({ id }) => id === fairy.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
    const afterEightSpells = advanceCombat(firstSpell, 7_000);
    expect(afterEightSpells.actors.find(({ id }) => id === fairy.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 8 }),
    );
    const ruptureState = advanceCombat(afterEightSpells, 8_000);
    expect(ruptureState.actors.find(({ id }) => id === target.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:rupture', potency: 1, counter: 3 }),
    );
    const result = advanceCombat(ruptureState, 17_000);
    const fairyActions = result.log.filter(({ actorId }) => actorId === fairy.id);
    const ruptureActions = fairyActions.filter(({ actionId }) => actionId === rupture.id);

    expect(firstSpell.log.find(({ actorId }) => actorId === fairy.id)).toMatchObject({
      actionId: spell.id,
      damageInitial: 20,
      damageFinal: 30,
    });
    expect(ruptureActions).toHaveLength(1);
    expect(ruptureActions[0]?.effectsApplied).toContain('core:rupture');
    expect(fairyActions.filter(({ actionId }) => actionId === spell.id).length).toBeGreaterThan(8);
    expect(
      result.actors
        .find(({ id }) => id === fairy.id)
        ?.effects.find(({ id }) => id === 'core:charge')?.potency,
    ).toBeGreaterThan(8);
  });

  it.each(['fire', 'water', 'earth', 'air'] as const)(
    'channels the Fairy selected element into an environmental attack buff for %s',
    (element) => {
      const content = loadOfficialContent();
      const race = content.races.get('fairy')!;
      const fairy = actor('a-elemental-fairy', 'party', {
        speciesId: race.id,
        tags: [...race.combatTags!, race.combatTag!.id],
        affinityElement: element,
        racialElement: element,
        actions: [
          {
            ...strike,
            damage: {
              ...strike.damage!,
              amount: 1,
              attributeScaling: { attribute: 'strength', baseValue: 10, perPoint: 1 },
            },
          },
        ],
      });
      const target = actor('z-elemental-target', 'enemy', {
        actions: [],
        nextEventAt: 1_000_000,
      });
      const state = createCombatState(
        `fairy-elemental-environment-${element}`,
        [fairy, target],
        735,
        { elements: [element] } as CombatEnvironment,
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      );

      const result = advanceCombat(state, 0);
      const resolvedFairy = result.actors.find(({ id }) => id === fairy.id)!;

      expect(resolvedFairy.effects).toContainEqual(
        expect.objectContaining({ id: 'core:attack-increase', potency: 3, counter: 1 }),
      );
      expect(result.log.find(({ actorId }) => actorId === fairy.id)?.damageInitial).toBe(31);
    },
  );

  it('does not grant the Fairy an elemental environmental buff when the elements differ', () => {
    const content = loadOfficialContent();
    const race = content.races.get('fairy')!;
    const fairy = actor('a-fire-fairy', 'party', {
      speciesId: race.id,
      tags: [...race.combatTags!, race.combatTag!.id],
      affinityElement: 'fire',
      racialElement: 'fire',
    });
    const state = createCombatState(
      'fairy-elemental-environment-mismatch',
      [fairy, actor('z-water-environment-target', 'enemy', { actions: [] })],
      736,
      { elements: ['water'] } as CombatEnvironment,
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === fairy.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase' }),
    );
  });

  it('applies the Fairy urban and technological vulnerabilities in combat', () => {
    const content = loadOfficialContent();
    const race = content.races.get('fairy')!;
    const fairyTags = [...race.combatTags!, race.combatTag!.id];
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const urbanFairy = actor('a-urban-fairy', 'party', { tags: fairyTags });
    for (const [index, expeditionId] of [
      'core:p4-apexia-quest-1',
      'core:p4-vrakkas-quest-1',
    ].entries()) {
      const expedition = content.expeditions.get(expeditionId)!;
      expect(['urban', 'imperial-city']).toContain(expedition.environment.type);
      const urbanCombat = advanceCombat(
        createCombatState(
          `fairy-urban-confusion:${expeditionId}`,
          [urbanFairy, actor('z-urban-foe', 'enemy', { actions: [] })],
          324 + index,
          expedition.environment,
          [...content.enemyTags.values()],
          statusRegistry,
        ),
        0,
      );
      expect(urbanCombat.actors.find(({ id }) => id === urbanFairy.id)?.effects).toContainEqual(
        expect.objectContaining({ id: 'core:confusion', potency: 12, counter: 1 }),
      );
    }

    const officialTechnologicalAction = content.enemies.get('core:p4-boss-apexia')!.actions[0]!;
    expect(officialTechnologicalAction.damage?.properties).toContain('technological');
    for (const enemyId of [
      'core:p4-apexia-1',
      'core:p4-apexia-2',
      'core:p4-dross-3',
      'core:p4-boss-apexia',
    ]) {
      expect(
        content.enemies
          .get(enemyId)!
          .actions.some((action) => action.damage?.properties.includes('technological')),
      ).toBe(true);
    }
    expect(officialTechnologicalAction.damage?.properties).toContain('ranged');
    const technologicalAction: CombatAction = {
      ...officialTechnologicalAction,
      accuracy: 1,
      damage: { ...officialTechnologicalAction.damage!, amount: 2 },
    };
    const technologyAttacker = actor('a-technology-attacker', 'enemy', {
      actions: [technologicalAction],
      actionPriority: [technologicalAction.id],
    });
    const exposedFairy = actor('z-exposed-fairy', 'party', {
      tags: fairyTags,
      actions: [],
      nextEventAt: 1_000,
    });
    const technologyCombat = advanceCombat(
      createCombatState(
        'fairy-technology-fragile',
        [technologyAttacker, exposedFairy],
        325,
        {},
        [...content.enemyTags.values()],
        statusRegistry,
      ),
      0,
    );
    expect(
      technologyCombat.actors.find(({ id }) => id === exposedFairy.id)?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:fragile', potency: 7, counter: 3 }));

    const ordinaryAttacker = actor('a-ordinary-attacker', 'enemy', {
      actions: [strike],
      actionPriority: [strike.id],
    });
    const protectedFairy = actor('z-protected-fairy', 'party', {
      tags: fairyTags,
      actions: [],
      nextEventAt: 1_000,
    });
    const ordinaryCombat = advanceCombat(
      createCombatState(
        'fairy-ordinary-attack',
        [ordinaryAttacker, protectedFairy],
        326,
        {},
        [...content.enemyTags.values()],
        statusRegistry,
      ),
      0,
    );
    expect(
      ordinaryCombat.actors.find(({ id }) => id === protectedFairy.id)?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:fragile' }));
  });

  it('shares nearby mental debuffs with Fairies that did not apply them', () => {
    const content = loadOfficialContent();
    const race = content.races.get('fairy')!;
    const fairyTags = [...race.combatTags!, race.combatTag!.id];
    const unrelatedNearbyTag = loadTagRegistry([
      {
        id: 'test:nearby-status-observer',
        category: 'behavior',
        name: 'Nearby status observer',
        description: '',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['status.nearby_applied'],
        modifiers: [
          {
            id: 'test:nearby-status-observer:rule',
            event: 'status.nearby_applied',
            conditions: [],
            interactionId: 'test:nearby-status-observer',
            potency: 1,
            priority: 1,
            effect: { type: 'policy_bias', value: 1 },
          },
        ],
        interactions: [{ id: 'test:nearby-status-observer', counterplay: 'test' }],
        requirements: [],
        properties: [],
      },
    ])[0]!;
    const tagRegistry = [...content.enemyTags.values(), unrelatedNearbyTag];
    const tagsWithObserver = [...fairyTags, unrelatedNearbyTag.id];
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const run = (
      sourceDistance: number,
      statusId = 'core:charm',
      fairyOverrides: Partial<CombatActor> = {},
      sourceIsFairy = false,
      omitStatusRegistry = false,
    ) => {
      const mentalAction: CombatAction = {
        id: `test:nearby-status:${sourceDistance}:${statusId}`,
        name: 'Nearby status',
        kind: 'magic',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        effects: [
          {
            id: statusId,
            category: statusId === 'core:burn' ? 'dot' : 'control',
            potency: 4,
            counter: 3,
          },
        ],
      };
      const caster = actor('a-caster', 'party', {
        tags: sourceIsFairy ? tagsWithObserver : [],
        actions: [mentalAction],
        actionPriority: [mentalAction.id],
      });
      const fairy = actor('b-fairy', 'party', {
        tags: tagsWithObserver,
        actions: [],
        nextEventAt: 1_000,
        position: { x: sourceDistance, y: 0 },
        ...fairyOverrides,
      });
      const state = createCombatState(
        `fairy-nearby-status:${sourceDistance}:${statusId}`,
        [caster, fairy, actor('z-target', 'enemy', { actions: [], nextEventAt: 1_000 })],
        327 + sourceDistance,
        {},
        tagRegistry,
        statusRegistry,
      );
      if (omitStatusRegistry) delete state.statusRegistry;
      const result = advanceCombat(state, 0);
      return {
        fairyEffects: result.actors.find(({ id }) => id === fairy.id)!.effects,
        sourceEffects: result.actors.find(({ id }) => id === caster.id)!.effects,
      };
    };

    expect(run(1).fairyEffects).toContainEqual(
      expect.objectContaining({
        id: 'core:charm',
        potency: 4,
        counter: 3,
        sourceActorId: 'a-caster',
      }),
    );
    expect(run(2).fairyEffects).not.toContainEqual(expect.objectContaining({ id: 'core:charm' }));
    expect(run(1, 'core:burn').fairyEffects).not.toContainEqual(
      expect.objectContaining({ id: 'core:burn' }),
    );
    for (const mentalStatus of [
      'core:confusion',
      'core:illusion-dot',
      'core:taunt',
      'core:mental-control',
      'core:terror',
      'core:charm',
      'core:illusion-cc',
      'core:madness',
    ]) {
      expect(run(1, mentalStatus).fairyEffects).toContainEqual(
        expect.objectContaining({
          id: mentalStatus,
          potency: 4,
          counter: 3,
          sourceActorId: 'a-caster',
        }),
      );
    }
    expect(
      run(1, 'core:charm', { statusImmunities: ['core:charm'] }).fairyEffects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:charm' }));
    expect(
      run(1, 'core:charm', {
        effects: [
          {
            id: 'core:charm',
            category: 'control',
            potency: 2,
            counter: 1,
            source: { kind: 'race', id: 'test:existing' },
          },
        ],
      }).fairyEffects,
    ).toContainEqual(expect.objectContaining({ id: 'core:charm', potency: 4, counter: 3 }));
    expect(
      run(1, 'core:charm', {
        effects: [
          {
            id: 'core:charm',
            category: 'control',
            potency: 5,
            counter: 1,
            source: { kind: 'item', id: 'test:existing' },
          },
        ],
      }).fairyEffects,
    ).toContainEqual(expect.objectContaining({ id: 'core:charm', potency: 5, counter: 1 }));
    const fairySource = run(1, 'core:charm', {}, true);
    expect(fairySource.sourceEffects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charm' }),
    );
    expect(fairySource.fairyEffects).toContainEqual(expect.objectContaining({ id: 'core:charm' }));
    expect(run(1, 'core:charm', {}, false, true).fairyEffects).toContainEqual(
      expect.objectContaining({ id: 'core:charm' }),
    );
  });

  it('keeps bestial attackers from striking Fairies until they are provoked', () => {
    const content = loadOfficialContent();
    const race = content.races.get('fairy')!;
    const fairyTags = [...race.combatTags!, race.combatTag!.id];
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const creatureAttack: CombatAction = {
      ...strike,
      id: 'test:creature-ranged-attack',
      properties: ['ranged'],
      damage: { ...strike.damage!, properties: ['ranged'] },
    };
    const run = (enemyTags: string[], fairyAttacks: boolean) => {
      const fairy = actor('a-fairy', 'party', {
        tags: fairyTags,
        actions: fairyAttacks ? [strike] : [],
        actionPriority: fairyAttacks ? [strike.id] : [],
        hp: { current: 100, maximum: 100 },
        nextEventAt: fairyAttacks ? 0 : 1_000,
      });
      const creature = actor('z-creature', 'enemy', {
        tags: enemyTags,
        actions: [creatureAttack],
        actionPriority: [creatureAttack.id],
        hp: { current: 1_000, maximum: 1_000 },
        nextEventAt: 0,
      });
      return advanceCombat(
        createCombatState(
          `fairy-beast-response:${enemyTags.join(',')}:${fairyAttacks}`,
          [fairy, creature],
          328,
          {},
          [...content.enemyTags.values()],
          statusRegistry,
        ),
        0,
      );
    };

    const unprovoked = run(['base:beast'], false);
    expect(unprovoked.log.find(({ actorId }) => actorId === 'z-creature')).toMatchObject({
      blocked: true,
      damageFinal: 0,
    });
    expect(unprovoked.actors.find(({ id }) => id === 'a-fairy')?.hp.current).toBe(100);

    const provoked = run(['base:beast'], true);
    expect(provoked.actors.find(({ id }) => id === 'z-creature')?.provokedBy).toEqual(['a-fairy']);
    expect(provoked.log.find(({ actorId }) => actorId === 'z-creature')).toMatchObject({
      targetId: 'a-fairy',
      hit: true,
      blocked: false,
    });

    const ordinaryEnemy = run([], false);
    expect(ordinaryEnemy.log.find(({ actorId }) => actorId === 'z-creature')).toMatchObject({
      targetId: 'a-fairy',
      hit: true,
      blocked: false,
    });
  });

  it('keeps unprovoked monsters from targeting Elementals, then allows retaliation', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const elemental = actor('a-elemental', 'party', {
      tags: [race.combatTag!.id],
      nextEventAt: 500,
    });
    const human = actor('b-human', 'party', {
      tags: ['base:human'],
      actions: [],
      nextEventAt: 100_000,
    });
    const monster = actor('z-monster', 'enemy', {
      tags: ['base:monster'],
      hp: { current: 1_000, maximum: 1_000 },
      nextEventAt: 0,
    });
    const tags = [...content.enemyTags.values()];
    const effects = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const initial = advanceCombat(
      createCombatState(
        'elemental-monster-nonaggression',
        [elemental, human, monster],
        330,
        {},
        tags,
        effects,
      ),
      0,
    );

    expect(initial.log.find(({ actorId }) => actorId === 'z-monster')).toMatchObject({
      targetId: 'a-elemental',
      blocked: true,
      damageFinal: 0,
    });
    expect(initial.actors.find(({ id }) => id === 'a-elemental')?.hp.current).toBe(100);

    const humanTarget = actor('b-human-target', 'party', {
      tags: ['base:human'],
      actions: [],
      nextEventAt: 100_000,
    });
    const humanEncounter = advanceCombat(
      createCombatState(
        'elemental-monster-human-target',
        [humanTarget, actor('z-monster', 'enemy', { tags: ['base:monster'] })],
        331,
        {},
        tags,
        effects,
      ),
      0,
    );
    expect(humanEncounter.log.find(({ actorId }) => actorId === 'z-monster')).toMatchObject({
      targetId: 'b-human-target',
      hit: true,
      blocked: false,
    });

    const beastEncounter = advanceCombat(
      createCombatState(
        'elemental-beast-nonaggression',
        [
          actor('a-elemental', 'party', {
            tags: [race.combatTag!.id],
            nextEventAt: 100_000,
          }),
          actor('z-beast', 'enemy', { tags: ['base:beast'] }),
        ],
        332,
        {},
        tags,
        effects,
      ),
      0,
    );
    expect(beastEncounter.log.find(({ actorId }) => actorId === 'z-beast')).toMatchObject({
      blocked: true,
      damageFinal: 0,
    });

    const provoked = advanceCombat(initial, 1_000);
    expect(provoked.actors.find(({ id }) => id === 'z-monster')?.provokedBy).toContain(
      'a-elemental',
    );
    expect(
      provoked.log
        .filter(({ actorId, kind }) => actorId === 'z-monster' && kind === 'attack')
        .at(-1),
    ).toMatchObject({
      targetId: 'a-elemental',
      hit: true,
    });
  });

  it('prioritizes nature-threatening targets for Elementals over ordinary objectives', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const hunter = content.enemies.get('core:p4-vaeloria-3')!;
    const choose = (tags: string[], seed: number) => {
      const elemental = actor('a-elemental', 'party', {
        tags,
        actions: [strike],
        actionPriority: [strike.id],
        nextEventAt: 0,
      });
      const human = actor('a-human', 'enemy', {
        tags: ['base:human'],
        actions: [],
        nextEventAt: 100_000,
      });
      const threat = actor('z-nature-threat', 'enemy', {
        tags: hunter.tags,
        actions: [],
        nextEventAt: 100_000,
      });
      const result = advanceCombat(
        createCombatState(
          `elemental-nature-priority-${seed}`,
          [elemental, human, threat],
          seed,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      return result.log.find(({ actorId, kind }) => actorId === 'a-elemental' && kind === 'attack')
        ?.targetId;
    };

    expect(choose([race.combatTag!.id], 333)).toBe('z-nature-threat');
    expect(choose([], 334)).toBe('a-human');
    expect(hunter.tags).toContain('base:nature-threat');
  });

  it('applies Fairy target gates before bestial actions without direct damage', () => {
    const content = loadOfficialContent();
    const race = content.races.get('fairy')!;
    const mentalAction: CombatAction = {
      id: 'test:beast-mental-attack',
      name: 'Mind lunge',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['ranged'],
      effects: [{ id: 'core:charm', category: 'control', potency: 1, counter: 2 }],
    };
    const simulate = (beastProvokedBy: string[], action = mentalAction) => {
      const fairy = actor('a-fairy', 'party', {
        tags: [...race.combatTags!, race.combatTag!.id],
        actions: [],
        nextEventAt: 1_000,
      });
      const beast = actor('z-beast', 'enemy', {
        tags: ['base:beast'],
        actions: [action],
        actionPriority: [action.id],
        provokedBy: beastProvokedBy,
        nextEventAt: 0,
      });
      return advanceCombat(
        createCombatState(
          `fairy-nondamaging-gate:${beastProvokedBy.join(',')}`,
          [fairy, beast],
          329,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    };

    expect(simulate([]).actors.find(({ id }) => id === 'a-fairy')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charm' }),
    );
    const provoked = simulate(['a-fairy']);
    expect(provoked.log.find(({ actorId }) => actorId === 'z-beast')).toMatchObject({
      targetId: 'a-fairy',
      actionId: mentalAction.id,
    });
    expect(provoked.actors.find(({ id }) => id === 'a-fairy')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charm', sourceActorId: 'z-beast' }),
    );
    const supportAction = {
      ...mentalAction,
      id: 'test:beast-support-control',
      kind: 'support' as const,
    };
    expect(
      simulate(['a-fairy'], supportAction).log.find(({ actorId }) => actorId === 'z-beast'),
    ).toMatchObject({
      targetId: 'a-fairy',
      actionId: supportAction.id,
    });
    const rangedAction = {
      ...mentalAction,
      id: 'test:beast-ranged-control',
      kind: 'ranged' as const,
    };
    expect(
      simulate(['a-fairy'], rangedAction).log.find(({ actorId }) => actorId === 'z-beast'),
    ).toMatchObject({
      targetId: 'a-fairy',
      actionId: rangedAction.id,
    });
  });

  it('executes Vampire hypnosis and only dominates targets at least fifty levels below', () => {
    const race = loadOfficialContent().races.get('vampire')!;
    const actions = race.combatActions ?? [];
    const domination = actions.find(({ id }) => id === 'race:vampire-mental-domination');
    expect(domination).toBeDefined();
    expect(actions.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['race:vampire-hypnosis', 'race:vampire-illusion']),
    );

    const simulate = (vampireLevel: number, targetLevel: number) => {
      let state = createCombatState(
        `vampire-control:${vampireLevel}:${targetLevel}`,
        [
          actor('a-ally', 'party', { actions: [], nextEventAt: 10_000 }),
          actor('z-vampire', 'party', {
            level: vampireLevel,
            actions,
            actionPriority: actions.map(({ id }) => id),
            policy: race.combatPolicy!,
            hp: { current: 10_000, maximum: 10_000 },
          }),
          actor('b-target', 'enemy', {
            level: targetLevel,
            actions: [strike],
            actionPriority: [strike.id],
            hp: { current: 10_000, maximum: 10_000 },
            nextEventAt: 1_000,
          }),
        ],
        222,
      );
      state = advanceCombat(state, 0);
      const vampireAction = state.log.find(({ actorId }) => actorId === 'z-vampire');
      const targetEffects = state.actors.find(({ id }) => id === 'b-target')!.effects;
      if (vampireLevel - targetLevel >= 50) {
        expect(vampireAction?.actionId).toBe(domination!.id);
        expect(targetEffects).toContainEqual(
          expect.objectContaining({ id: 'core:mental-control', sourceActorId: 'z-vampire' }),
        );
        state = advanceCombat(state, 1_000);
        expect(
          state.log.find(
            ({ actorId, actionId }) => actorId === 'b-target' && actionId === strike.id,
          ),
        ).toMatchObject({ targetId: 'z-vampire' });
      } else {
        expect(vampireAction?.actionId).toBe('race:vampire-hypnosis');
        expect(targetEffects).toContainEqual(expect.objectContaining({ id: 'core:charm' }));
        expect(targetEffects).not.toContainEqual(
          expect.objectContaining({ id: 'core:mental-control' }),
        );
      }
      return state;
    };

    simulate(51, 1);
    simulate(50, 1);
  });

  it('turns a very weakened foe into a persistent ally using the universal actor transform', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const actions = race.combatActions!;
    const bite = actions.find(({ id }) => id === 'race:vampire-subversion-bite')!;
    const enemy = actor('weakened-foe', 'enemy', {
      hp: { current: 10, maximum: 100 },
      tags: ['base:construct'],
      actions: [],
    });
    const state = advanceCombat(
      createCombatState(
        'vampire-subversion',
        [
          actor('vampire', 'party', {
            level: 20,
            tags: [...race.combatTags!, race.combatTag!.id],
            actions,
            actionPriority: actions.map(({ id }) => id),
            policy: race.combatPolicy!,
          }),
          enemy,
        ],
        224,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const converted = state.actors.find(({ id }) => id === enemy.id)!;

    expect(state.log[0]?.actionId).toBe(bite.id);
    expect(converted).toMatchObject({ speciesId: 'vampire', side: 'party', state: 'alive' });
    expect(converted.tags).toEqual([...race.combatTags!, race.combatTag!.id]);
    expect(converted.effects).toContainEqual(
      expect.objectContaining({ id: 'core:vampire-subverted', persistent: true, counter: 0 }),
    );
    expect(state.winner).toBe('party');
  });

  it('supports generic transforms that keep allegiance and add tags without replacing existing tags', () => {
    const transformAction: CombatAction = {
      id: 'test:transform-actor',
      name: 'Transform',
      kind: 'guard',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'test:actor-transform', category: 'racial', potency: 1, counter: 1 }],
    };
    const status: CombatStatusDefinition = {
      id: 'test:actor-transform',
      payload: {
        system: 'status-effect',
        mechanics: {
          operations: [
            {
              trigger: 'on_apply',
              operation: 'transform_actor',
              speciesId: 'converted',
              side: 'unchanged',
            },
            {
              trigger: 'on_apply',
              operation: 'transform_actor',
              speciesId: 'converted',
              side: 'unchanged',
              tags: ['base:undead'],
              replaceTags: false,
            },
          ],
        },
      },
    };
    const target = actor('target-to-transform', 'enemy', { tags: ['base:construct'] });
    const result = advanceCombat(
      createCombatState(
        'generic-actor-transform',
        [actor('transformer', 'party', { actions: [transformAction] }), target],
        226,
        {},
        undefined,
        [status],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === target.id)).toMatchObject({
      speciesId: 'converted',
      side: 'enemy',
      tags: ['base:construct', 'base:undead'],
    });
  });

  it('possesses weak enemies for five of their turns, restores their side, and will not possess them twice', () => {
    const content = loadOfficialContent();
    const race = content.races.get('ghost')!;
    const actions = race.combatActions!;
    const ghost = actor('a-ghost', 'party', {
      tags: [...race.combatTags!, race.combatTag!.id],
      actions,
      actionPriority: actions.map(({ id }) => id),
      policy: race.combatPolicy!,
    });
    const possessed = actor('b-possessed', 'enemy', {
      hp: { current: 10, maximum: 100 },
      nextEventAt: 1_000,
      actions: [strike],
      actionPriority: [strike.id],
    });
    const otherEnemy = actor('z-enemy', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 1_000,
      actions: [],
    });
    const start = (target: CombatActor) =>
      advanceCombat(
        createCombatState(
          `ghost-possession:${target.id}:${target.hp.current}`,
          [ghost, target, otherEnemy],
          227 + target.hp.current,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    const controlled = start(possessed);
    const controlledTarget = controlled.actors.find(({ id }) => id === possessed.id)!;
    const fourTurns = advanceCombat(controlled, 4_000).actors.find(
      ({ id }) => id === possessed.id,
    )!;
    const fiveTurns = advanceCombat(controlled, 5_000).actors.find(
      ({ id }) => id === possessed.id,
    )!;
    const afterCooldown = advanceCombat(controlled, 10_000).actors.find(
      ({ id }) => id === possessed.id,
    )!;

    expect(controlledTarget).toMatchObject({
      speciesId: 'enemy:test',
      side: 'party',
      effects: [expect.objectContaining({ id: 'core:ghost-possession', counter: 5 })],
    });
    expect(fourTurns).toMatchObject({
      side: 'party',
      effects: [expect.objectContaining({ id: 'core:ghost-possession', counter: 1 })],
    });
    expect(fiveTurns).toMatchObject({ side: 'enemy', effects: [] });
    expect(afterCooldown).toMatchObject({ side: 'enemy', effects: [] });
    expect(
      start(actor('healthy-target', 'enemy', { hp: { current: 11, maximum: 100 } })).actors.find(
        ({ id }) => id === 'healthy-target',
      )?.side,
    ).toBe('enemy');
    expect(
      start(
        actor('immune-target', 'enemy', {
          hp: { current: 10, maximum: 100 },
          statusImmunities: ['core:ghost-possession'],
        }),
      ).actors.find(({ id }) => id === 'immune-target')?.side,
    ).toBe('enemy');
  });

  it('uses Poltergeist energy to limit lifted mass and scale crushing damage', () => {
    const content = loadOfficialContent();
    const race = content.races.get('ghost')!;
    const actions = race.combatActions!;
    const runAtPower = (energyPower: number) => {
      const ghost = actor('a-ghost', 'party', {
        tags: [...race.combatTags!, race.combatTag!.id],
        actions,
        actionPriority: actions.map(({ id }) => id),
        policy: race.combatPolicy!,
        energyPower,
      });
      const target = actor('z-target', 'enemy', {
        tags: ['base:ethereal'],
        hp: { current: 100, maximum: 100 },
        massKg: 70,
        actions: [],
      });
      return advanceCombat(
        createCombatState(
          `ghost-poltergeist:${energyPower}`,
          [ghost, target],
          239 + energyPower,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
    };

    const enoughPower = runAtPower(70);
    const target = enoughPower.actors.find(({ id }) => id === 'z-target')!;
    const insufficientPower = runAtPower(69);

    expect(target).toMatchObject({ hp: { current: 30 }, movementState: 'displaced' });
    expect(target.position).toEqual({ x: 2, y: 0 });
    expect(enoughPower.log[0]).toMatchObject({
      actionId: 'race:ghost-poltergeist',
      damageInitial: 70,
      damageFinal: 70,
    });
    expect(insufficientPower.actors.find(({ id }) => id === 'z-target')?.hp.current).toBe(100);
    expect(
      insufficientPower.log.some(({ actionId }) => actionId === 'race:ghost-poltergeist'),
    ).toBe(false);
  });

  it('treats missing energy power as zero in reusable damage scaling', () => {
    const energyScaledStrike: CombatAction = {
      ...strike,
      id: 'test:energy-scaled-strike',
      damage: {
        ...strike.damage!,
        amount: 0,
        attributeScaling: { attribute: 'energyPower', perPoint: 1, baseValue: 0 },
      },
    };
    const result = advanceCombat(
      createCombatState(
        'missing-energy-power',
        [
          actor('a-user', 'party', {
            attributes: {
              vigor: 10,
              resistance: 0,
              speed: 10,
              dexterity: 10,
              precision: 10,
              strength: 10,
              energyPower: 0,
            },
            actions: [energyScaledStrike],
            actionPriority: [energyScaledStrike.id],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        245,
      ),
      0,
    );

    expect(result.log[0]).toMatchObject({ damageInitial: 0, damageFinal: 0 });
  });

  it('validates configured entity mass used by weight-based combat rules', () => {
    expect(() =>
      createCombatState(
        'invalid-entity-mass',
        [actor('a-invalid', 'party', { massKg: -1 }), actor('z-target', 'enemy', { actions: [] })],
        241,
      ),
    ).toThrow('Combat actor a-invalid has invalid mass.');
  });

  it('stuns Ghosts exposed to a sacred symbol through the shared environmental tag event', () => {
    const content = loadOfficialContent();
    const race = content.races.get('ghost')!;
    const ghost = actor('a-ghost', 'party', {
      tags: [...race.combatTags!, race.combatTag!.id],
      actions: [strike],
    });
    const result = advanceCombat(
      createCombatState(
        'ghost-sacred-symbol',
        [ghost, actor('z-foe', 'enemy', { actions: [] })],
        243,
        { hazards: ['sacred-symbol'] },
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === ghost.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:stun', potency: 1, counter: 2 }),
    );
    expect(result.log.some(({ actionId }) => actionId === strike.id)).toBe(false);
  });

  it('applies persistent Rancor outside the configured region and removes its damage bonus at home', () => {
    const content = loadOfficialContent();
    const resolve = (
      regionId: string | undefined,
      anchorRegionId: string | undefined,
      initialStatus?: AppliedCombatEffect,
    ) =>
      advanceCombat(
        createCombatState(
          `ghost-rancor:${String(regionId)}:${String(anchorRegionId)}`,
          [
            actor('a-ghost', 'party', {
              tags: ['base:ghost'],
              ...(anchorRegionId ? { racialAnchorRegionId: anchorRegionId } : {}),
              ...(initialStatus ? { effects: [initialStatus] } : {}),
            }),
            actor('z-attacker', 'enemy'),
          ],
          244,
          regionId ? { regionId } : {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    const away = resolve('dross', 'vaeloria');
    const home = resolve('vaeloria', 'vaeloria');
    const unconfigured = resolve('dross', undefined);
    const unknownRegion = resolve(undefined, 'vaeloria');
    const returnedToAnchor = resolve('vaeloria', 'vaeloria', {
      id: 'core:fragile',
      category: 'debuff',
      potency: 4,
      counter: 0,
      persistent: true,
      source: { kind: 'race', id: 'base:ghost' },
    });
    const unrelatedFragile = resolve('vaeloria', 'vaeloria', {
      id: 'core:fragile',
      category: 'debuff',
      potency: 5,
      counter: 0,
      persistent: true,
      source: { kind: 'item', id: 'mod:fragility-curse' },
    });
    const missingAnchorClearsRancor = resolve('dross', undefined, {
      id: 'core:fragile',
      category: 'debuff',
      potency: 4,
      counter: 0,
      persistent: true,
      source: { kind: 'race', id: 'base:ghost' },
    });
    const unknownRegionClearsRancor = resolve(undefined, 'vaeloria', {
      id: 'core:fragile',
      category: 'debuff',
      potency: 4,
      counter: 0,
      persistent: true,
      source: { kind: 'race', id: 'base:ghost' },
    });
    const incomingDamage = (state: typeof away) =>
      state.log.find(({ actorId, targetId }) => actorId === 'z-attacker' && targetId === 'a-ghost')
        ?.damageFinal;

    expect(away.actors.find(({ id }) => id === 'a-ghost')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:fragile',
        potency: 4,
        counter: 0,
        persistent: true,
        source: { kind: 'race', id: 'base:ghost' },
      }),
    );
    for (const state of [home, unconfigured, unknownRegion]) {
      expect(state.actors.find(({ id }) => id === 'a-ghost')?.effects).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'core:fragile' })]),
      );
    }
    expect(incomingDamage(home)).toBe(40);
    expect(incomingDamage(away)).toBe(56);
    expect(returnedToAnchor.actors.find(({ id }) => id === 'a-ghost')?.effects).toEqual([]);
    expect(unrelatedFragile.actors.find(({ id }) => id === 'a-ghost')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:fragile',
        potency: 5,
        source: { kind: 'item', id: 'mod:fragility-curse' },
      }),
    );
    expect(missingAnchorClearsRancor.actors.find(({ id }) => id === 'a-ghost')?.effects).toEqual(
      [],
    );
    expect(unknownRegionClearsRancor.actors.find(({ id }) => id === 'a-ghost')?.effects).toEqual(
      [],
    );
  });

  it('removes Rancor during an environment tick when the combat returns to the spiritual anchor', () => {
    const content = loadOfficialContent();
    const state = createCombatState(
      'ghost-rancor-environment-return',
      [
        actor('a-ghost', 'party', {
          tags: ['base:ghost'],
          racialAnchorRegionId: 'vaeloria',
          actions: [],
        }),
        actor('z-attacker', 'enemy', { actions: [] }),
      ],
      245,
      { regionId: 'dross' },
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    state.environment.regionId = 'vaeloria';

    const returned = advanceCombat(state, 0);

    expect(returned.actors.find(({ id }) => id === 'a-ghost')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:fragile' })]),
    );
  });

  it('restores the original faction when another action removes a temporary possession status', () => {
    const content = loadOfficialContent();
    const race = content.races.get('ghost')!;
    const actions = race.combatActions!;
    const ghost = actor('a-ghost', 'party', {
      tags: [...race.combatTags!, race.combatTag!.id],
      actions,
      actionPriority: actions.map(({ id }) => id),
      policy: race.combatPolicy!,
    });
    const cleanerAction: CombatAction = {
      id: 'test:remove-possession',
      name: 'Dispel possession',
      kind: 'support',
      target: 'lowest_ally_hp',
      intervalMs: 1_000,
      accuracy: 1,
      removeEffects: ['core:ghost-possession'],
    };
    const cleaner = actor('b-cleaner', 'party', {
      actions: [cleanerAction],
      actionPriority: [cleanerAction.id],
      nextEventAt: 1_000,
    });
    const possessed = actor('c-possessed', 'enemy', {
      hp: { current: 10, maximum: 100 },
      actions: [],
      nextEventAt: 1_000,
    });
    const otherEnemy = actor('z-enemy', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      actions: [],
      nextEventAt: 1_000,
    });
    const initial = advanceCombat(
      createCombatState(
        'ghost-possession-removed',
        [ghost, cleaner, possessed, otherEnemy],
        229,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const removed = advanceCombat(initial, 1_000);

    expect(initial.actors.find(({ id }) => id === possessed.id)?.side).toBe('party');
    expect(removed.actors.find(({ id }) => id === possessed.id)).toMatchObject({
      side: 'enemy',
      speciesId: 'enemy:test',
      effects: [],
    });
  });

  it('leaves stronger targets and immune targets unchanged by the automatic subversion bite', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const actions = race.combatActions!;
    const run = (hp: number, immunities: string[] = []) =>
      advanceCombat(
        createCombatState(
          `vampire-subversion-gates:${hp}:${immunities.join(',')}`,
          [
            actor('vampire', 'party', {
              tags: [...race.combatTags!, race.combatTag!.id],
              actions,
              actionPriority: actions.map(({ id }) => id),
              policy: race.combatPolicy!,
            }),
            actor('target', 'enemy', {
              hp: { current: hp, maximum: 100 },
              actions: [],
              statusImmunities: immunities,
            }),
          ],
          225 + hp,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    const healthy = run(11);
    expect(healthy.actors.find(({ id }) => id === 'target')).toMatchObject({
      speciesId: 'enemy:test',
      side: 'enemy',
    });
    expect(healthy.log[0]?.actionId).not.toBe('race:vampire-subversion-bite');
    const immune = run(10, ['core:vampire-subverted']);
    expect(immune.actors.find(({ id }) => id === 'target')).toMatchObject({
      speciesId: 'enemy:test',
      side: 'enemy',
    });
    expect(immune.actors.find(({ id }) => id === 'target')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:vampire-subverted' }),
    );
  });

  it('keeps teleport movement stable when mover and target share a position', () => {
    const teleport: CombatAction = {
      id: 'test:stationary-teleport',
      name: 'Stationary teleport',
      kind: 'move',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      movement: { kind: 'teleport', distance: 1 },
    };
    const result = advanceCombat(
      createCombatState(
        'stationary-teleport',
        [
          actor('a-mover', 'party', {
            actions: [teleport],
            actionPriority: [teleport.id],
            position: { x: 2, y: 2 },
          }),
          actor('z-target', 'enemy', { actions: [], position: { x: 2, y: 2 } }),
        ],
        221,
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'a-mover')).toMatchObject({
      movementState: 'teleported',
      position: { x: 2, y: 2 },
    });
  });

  it('spends a declared status cost only when a forced-evasion reaction can pay it', () => {
    const template = loadTagRegistry(BASE_ENEMY_TAGS)[0]!;
    const evasionTag = loadTagRegistry([
      {
        ...template,
        id: 'race:forced-evasion-test',
        modifiers: [
          {
            ...template.modifiers[0]!,
            id: 'forced-evasion-test:observe-only',
            event: 'attack.hit',
            interactionId: 'forced-evasion-test:observe-only',
            conditions: [],
            priority: 2,
            effect: { type: 'policy_bias', value: { actionKinds: [], bonus: 0 } },
          },
          {
            ...template.modifiers[0]!,
            id: 'forced-evasion-test:rule',
            event: 'attack.hit',
            interactionId: 'forced-evasion-test',
            conditions: [],
            effect: {
              type: 'forced_evasion',
              value: { statusId: 'test:charge', potencyCost: 8 },
            },
          },
        ],
      },
    ]);
    const attackWith = (potency?: number, registry: EnemyTagDefinition[] = evasionTag) => {
      const initial = createCombatState(
        `forced-evasion-charge:${potency ?? 'none'}`,
        [
          actor('a-attacker', 'party'),
          actor('z-defender', 'enemy', {
            tags: ['race:forced-evasion-test'],
            actions: [],
            effects:
              potency === undefined
                ? []
                : [{ id: 'test:charge', category: 'buff', potency, counter: 99 }],
          }),
        ],
        222,
        {},
        registry,
      );
      if (potency !== undefined) {
        expect(
          initial.actors
            .find(({ id }) => id === 'z-defender')
            ?.effects.find(({ id }) => id === 'test:charge')?.potency,
        ).toBe(potency);
      }
      return advanceCombat(initial, 0).log[0]!;
    };

    expect(attackWith().evaded).toBe(false);
    expect(attackWith(4).evaded).toBe(false);
    expect(attackWith(7).evaded).toBe(false);
    expect(attackWith(8)).toMatchObject({ evaded: true, damageFinal: 0 });
    const unaffordableChargeCost = evasionTag.map((tag) => ({
      ...tag,
      modifiers: tag.modifiers.map((rule) =>
        rule.effect.type === 'forced_evasion'
          ? {
              ...rule,
              effect: {
                type: 'forced_evasion' as const,
                value: { statusId: 'test:charge', potencyCost: Number.MAX_SAFE_INTEGER },
              },
            }
          : rule,
      ),
    }));
    expect(attackWith(8, unaffordableChargeCost)).toMatchObject({ evaded: false });

    const malformedChargeTag = {
      ...evasionTag[0]!,
      modifiers: evasionTag[0]!.modifiers.map((rule) =>
        rule.effect.type === 'forced_evasion'
          ? { ...rule, effect: { type: 'forced_evasion', value: { statusId: 'test:charge' } } }
          : rule,
      ),
    } as unknown as EnemyTagDefinition;
    expect(attackWith(8, [malformedChargeTag]).evaded).toBe(false);
  });

  it('adds the configured base potency for each successful status application', () => {
    const stackTag = loadTagRegistry([
      {
        id: 'race:test-two-charge-hit',
        kind: 'enemy_tag',
        name: 'Two charge hit',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['damage.dealt'],
        modifiers: [
          {
            id: 'two-charge-hit',
            event: 'damage.dealt',
            conditions: [],
            interactionId: 'two-charge-hit',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_hit_effect',
              value: {
                id: 'test:charge',
                category: 'buff',
                potency: 2,
                counter: 99,
                potencyPerApplication: 1,
              },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const result = advanceCombat(
      createCombatState(
        'two-charge-per-hit',
        [
          actor('a-charger', 'party', { tags: ['race:test-two-charge-hit'] }),
          actor('z-dummy', 'enemy', { hp: { current: 1_000, maximum: 1_000 }, actions: [] }),
        ],
        211,
        {},
        stackTag,
      ),
      1_000,
    );

    expect(result.actors.find(({ id }) => id === 'a-charger')?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:charge', potency: 4 }),
    );
  });

  it('honors declarative action requirements against actor and selected target state', () => {
    const waterKata: CombatAction = {
      ...strike,
      id: 'test:water-kata',
      name: 'Water Kata',
      requirements: [
        { path: 'actor.affinityElements', operator: 'includes', value: 'water' },
        { path: 'target.hpRatio', operator: 'lte', value: 0.5 },
      ],
    };
    const attempt = (affinities: string[], targetHp: number) =>
      advanceCombat(
        createCombatState(
          `action-requirements:${affinities.join('-')}:${targetHp}`,
          [
            actor('a-triton', 'party', {
              actions: [waterKata, strike],
              actionPriority: [waterKata.id, strike.id],
              affinityElements: affinities,
            }),
            actor('z-target', 'enemy', { hp: { current: targetHp, maximum: 100 } }),
          ],
          41,
        ),
        0,
      );

    const noWater = attempt([], 40);
    expect(noWater.log[0]?.actionId).toBe(strike.id);

    const healthyTarget = attempt(['water'], 80);
    expect(healthyTarget.log[0]?.actionId).toBe(strike.id);

    const available = attempt(['water'], 40);
    expect(available.log[0]?.actionId).toBe(waterKata.id);
  });

  it('defaults combat-start effects to the actor when no target group is declared', () => {
    const tag = loadTagRegistry([
      {
        id: 'race:test-start-self',
        kind: 'enemy_tag',
        name: 'Start effect',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['combat.start'],
        modifiers: [
          {
            id: 'start-self',
            event: 'combat.start',
            conditions: [],
            interactionId: 'start-self',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_combat_start_effect',
              value: {
                status: { id: 'core:protection', category: 'buff', potency: 2, counter: 3 },
              },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const state = createCombatState(
      'combat-start-default-self',
      [
        actor('a-start', 'party', { tags: ['race:test-start-self'], actions: [] }),
        actor('z-target', 'enemy'),
      ],
      35,
      {},
      tag,
    );

    expect(state.actors.find(({ id }) => id === 'a-start')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 2 }),
    );
    expect(state.actors.find(({ id }) => id === 'z-target')?.effects).toEqual([]);
  });

  it('applies queued one-shot actor statuses through combat-start rules and respects immunity', () => {
    const status = {
      id: 'core:confusion',
      category: 'control',
      potency: 15,
      counter: 4,
      source: { kind: 'race' as const, id: 'angel' },
      mechanics: { operations: [] },
      sourcePotencies: { 'enemy:unit': 2 },
    };
    const state = createCombatState(
      'queued-racial-moral-status',
      [
        actor('angel', 'party', { combatStartEffects: [status], actions: [] }),
        actor('immune', 'enemy', {
          statusImmunities: ['core:confusion'],
          combatStartEffects: [{ ...status, source: { kind: 'race', id: 'angel' } }],
          actions: [],
        }),
        actor('source-less', 'party', {
          speciesId: 'test:source-less',
          combatStartEffects: [
            {
              id: 'core:protection',
              category: 'buff',
              mechanics: { operations: [] },
              mechanicCounters: { decay: 1 },
              tickDamage: { amount: 1, channel: 'true', properties: ['test'] },
            },
          ],
          actions: [],
        }),
      ],
      19,
    );

    expect(state.actors.find(({ id }) => id === 'angel')?.effects).toContainEqual(
      expect.objectContaining({
        ...status,
        mechanics: expect.any(Object),
      }),
    );
    expect(state.actors.find(({ id }) => id === 'immune')?.effects).toEqual([]);
    expect(state.actors.find(({ id }) => id === 'source-less')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 1, counter: 1 }),
    );
    expect(state.log).toContainEqual(
      expect.objectContaining({
        actorId: 'angel',
        targetId: 'angel',
        effectsApplied: ['core:confusion'],
      }),
    );
  });

  it('falls back to a valid target when a forced source is absent or no longer eligible', () => {
    const status = (id: string, sourceActorId?: string, forceTargetSource = false) => ({
      id,
      category: 'control',
      counter: 2,
      sourceActorId,
      mechanics: {
        operations: [],
        actionRules: {
          ...(forceTargetSource ? { forceTargetSource: true } : {}),
          forbidTargetSource: true,
        },
      },
    });
    const result = advanceCombat(
      createCombatState(
        'forced-target-source-not-eligible',
        [
          actor('a-forced-source', 'party', {
            effects: [
              status('test:force-missing', 'z-missing', true),
              status('test:forbid-unknown'),
            ],
          }),
          actor('z-valid-target', 'enemy', { actions: [] }),
        ],
        36,
      ),
      0,
    );

    expect(result.log[0]).toMatchObject({ actorId: 'a-forced-source', targetId: 'z-valid-target' });
  });

  it('keeps Gene X actions at their declared cost despite racial cost multipliers', () => {
    const costlyMagic: CombatAction = {
      ...strike,
      id: 'test:gene-x-magic',
      kind: 'magic',
      properties: ['gene-x'],
      cost: { resource: 'mana', amount: 1 },
    };
    const result = advanceCombat(
      createCombatState(
        'gene-x-cost-override',
        [
          actor('a-mutant', 'party', {
            actions: [costlyMagic],
            actionPriority: [costlyMagic.id],
            resourceCostMultiplier: 2,
            energy: { mana: 1 },
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        38,
      ),
      0,
    );

    expect(result.log[0]?.resourceChanges).toContainEqual({
      actorId: 'a-mutant',
      resource: 'mana',
      before: 1,
      after: 0,
    });
  });

  it('keeps Gene X status costs at their declared value despite racial cost multipliers', () => {
    const costlyGeneX: CombatAction = {
      ...strike,
      id: 'test:gene-x-charge-cost',
      properties: ['gene-x', 'requires-charge-2'],
    };
    const result = advanceCombat(
      createCombatState(
        'gene-x-charge-cost-override',
        [
          actor('a-mutant', 'party', {
            actions: [costlyGeneX],
            actionPriority: [costlyGeneX.id],
            resourceCostMultiplier: 2,
            effects: [
              {
                id: 'core:charge',
                category: 'buff',
                potency: 2,
                counter: 1,
                mechanics: {
                  operations: [],
                  actionRules: {
                    grantsForProperties: ['requires-charge-2'],
                    consumePotencyForProperties: { 'requires-charge-2': 2 },
                  },
                },
              },
            ],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        39,
      ),
      0,
    );

    expect(result.log.find((entry) => entry.actorId === 'a-mutant')?.actionId).toBe(costlyGeneX.id);
    expect(result.actors.find(({ id }) => id === 'a-mutant')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('records constrained support reactions after healing and applies their status once', () => {
    const tag = loadTagRegistry([
      {
        id: 'race:test-support-reward',
        kind: 'enemy_tag',
        name: 'Support reward',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['support.completed'],
        modifiers: [
          {
            id: 'support-blessing-once',
            event: 'support.completed',
            conditions: [],
            interactionId: 'support-blessing-once',
            potency: 1,
            priority: 1,
            maxUsesPerCombat: 1,
            effect: {
              type: 'on_support_effect',
              value: { id: 'core:blessing', category: 'buff', potency: 2, counter: 3 },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const heal: CombatAction = {
      id: 'test:self-heal',
      name: 'Self heal',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 10,
    };
    const state = advanceCombat(
      createCombatState(
        'support-reaction-use-count',
        [
          actor('a-support', 'party', {
            tags: ['race:test-support-reward'],
            actions: [heal],
            actionPriority: [heal.id],
            hp: { current: 50, maximum: 100 },
          }),
          actor('z-support-opponent', 'enemy', { actions: [] }),
        ],
        39,
        {},
        tag,
      ),
      0,
    );
    const supporter = state.actors.find(({ id }) => id === 'a-support')!;

    expect(state.log[0]).toMatchObject({ actionId: heal.id, hpChange: { before: 50, after: 60 } });
    expect(supporter.tagUseCounts?.['support-blessing-once']).toBe(1);
    expect(supporter.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 2 }),
    );
  });

  it('does not replace stronger item protection from a weaker status-applied reaction', () => {
    const tag = loadTagRegistry([
      {
        id: 'race:test-weaker-status-reaction',
        kind: 'enemy_tag',
        name: 'Weaker reaction',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['status.applied'],
        modifiers: [
          {
            id: 'weaker-protection-reaction',
            event: 'status.applied',
            conditions: [],
            interactionId: 'weaker-protection-reaction',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_target_effect',
              value: { status: { id: 'core:protection', category: 'buff', counter: 3 } },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const reactionValue = tag[0]!.modifiers[0]!.effect.value as {
      status: { potency?: number };
    };
    delete reactionValue.status.potency;
    const attack: CombatAction = {
      ...strike,
      effects: [{ id: 'core:burn', category: 'dot', potency: 1, counter: 2 }],
    };
    const state = advanceCombat(
      createCombatState(
        'weaker-status-reaction-keeps-item-status',
        [
          actor('a-status-source', 'party', {
            tags: ['race:test-weaker-status-reaction'],
            actions: [attack],
            actionPriority: [attack.id],
          }),
          actor('z-status-target', 'enemy', {
            actions: [],
            effects: [
              {
                id: 'core:protection',
                category: 'buff',
                potency: 2,
                counter: 3,
                source: { kind: 'item', id: 'test:greater-protection' },
              },
            ],
          }),
        ],
        42,
        {},
        tag,
      ),
      0,
    );
    const target = state.actors.find(({ id }) => id === 'z-status-target')!;

    expect(target.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:protection',
        potency: 2,
        source: { kind: 'item', id: 'test:greater-protection' },
      }),
    );
  });

  it('refreshes only active statuses and handles turn-based, expiring, and persistent durations', () => {
    const refresh = (ruleId: string, statusId: string) => ({
      id: ruleId,
      event: 'damage.dealt',
      conditions: [],
      interactionId: ruleId,
      potency: 1,
      priority: 1,
      effect: {
        type: 'status_duration_refresh',
        value: { statusId, counter: 3 },
      },
    });
    const tag = loadTagRegistry([
      {
        id: 'race:test-duration-refresh',
        kind: 'enemy_tag',
        name: 'Duration refresh',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['damage.dealt'],
        modifiers: [
          refresh('refresh-missing', 'test:missing'),
          refresh('refresh-persistent', 'test:persistent'),
          refresh('refresh-expiring', 'test:expiring'),
          refresh('refresh-open', 'test:open'),
          refresh('refresh-turns', 'core:haste'),
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const source = actor('a-duration-source', 'party', {
      tags: ['race:test-duration-refresh'],
      effects: [
        {
          id: 'test:persistent',
          category: 'buff',
          potency: 1,
          counter: 0,
          persistent: true,
        },
        {
          id: 'test:expiring',
          category: 'buff',
          potency: 1,
          counter: 2,
          mechanics: { durationUnit: 'seconds', operations: [] },
        },
        {
          id: 'test:open',
          category: 'buff',
          potency: 1,
          counter: 2,
          mechanics: { durationUnit: 'seconds', operations: [] },
        },
        { id: 'core:haste', category: 'buff', potency: 2, counter: 2 },
      ],
    });
    let state = createCombatState(
      'refresh-duration-branches',
      [source, actor('z-duration-target', 'enemy', { actions: [] })],
      40,
      {},
      tag,
    );
    const actorState = state.actors.find(({ id }) => id === source.id)!;
    actorState.effects.find(({ id }) => id === 'test:open')!.expiresAt = undefined;
    actorState.effects.find(({ id }) => id === 'test:open')!.counter = undefined;
    const haste = actorState.effects.find(({ id }) => id === 'core:haste')!;
    haste.expiresAt = undefined;
    haste.counter = undefined;
    haste.mechanics = undefined;
    state.statusRegistry = undefined as unknown as typeof state.statusRegistry;

    state = advanceCombat(state, 0);
    const refreshed = state.actors.find(({ id }) => id === source.id)!;

    expect(refreshed.effects.find(({ id }) => id === 'test:persistent')?.counter).toBe(0);
    expect(refreshed.effects.find(({ id }) => id === 'test:expiring')?.expiresAt).toBe(3_000);
    expect(refreshed.effects.find(({ id }) => id === 'test:open')).toMatchObject({ counter: 3 });
    expect(refreshed.effects.find(({ id }) => id === 'core:haste')).toMatchObject({
      counter: 3,
      skipTurnAtActionCount: 1,
    });
    expect(refreshed.effects.some(({ id }) => id === 'test:missing')).toBe(false);
  });

  it('keeps higher-priority equal statuses and restores zero-based status attributes safely', () => {
    const duplicate = actor('a-duplicate', 'party', {
      actions: [],
      effects: [
        {
          id: 'core:protection',
          category: 'buff',
          potency: 5,
          counter: 4,
          source: { kind: 'ability', id: 'test:ability-protection' },
        },
        {
          id: 'core:protection',
          category: 'buff',
          potency: 5,
          counter: 9,
          source: { kind: 'race', id: 'test:race-protection' },
        },
        {
          id: 'core:protection',
          category: 'buff',
          potency: 6,
          counter: 2,
          source: { kind: 'race', id: 'test:stronger-race-protection' },
        },
      ],
    });
    const normalized = createCombatState(
      'status-duplicate-priority',
      [duplicate, actor('z-target', 'enemy')],
      37,
    );
    expect(normalized.actors.find(({ id }) => id === duplicate.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:protection',
        potency: 6,
        counter: 2,
        source: { kind: 'race', id: 'test:stronger-race-protection' },
      }),
    );

    const weakenAttributes: CombatAction = {
      ...strike,
      effects: [
        {
          id: 'test:zero-potency-debuff',
          category: 'debuff',
          potency: 3,
          counter: 1,
          mechanics: {
            operations: [],
            modifiers: [
              { target: 'attribute', attribute: 'vigor', mode: 'add', valuePerPotency: 1 },
              { target: 'attribute', attribute: 'resistance', mode: 'add', valuePerPotency: 1 },
            ],
          },
        },
      ],
    };
    const zeroAttributeTarget = actor('z-zero-attributes', 'enemy', {
      attributes: {
        vigor: 0,
        resistance: 0,
        speed: 10,
        dexterity: 10,
        precision: 10,
        strength: 10,
      },
      hp: { current: 100, maximum: 100 },
      tenacity: { current: 0, maximum: 0 },
      statusBaseBars: { hpMaximum: 100, tenacityMaximum: 10 },
      statusCategoryPotencyMultipliers: { debuff: 0 },
    });
    const result = advanceCombat(
      createCombatState(
        'zero-attribute-status-reconciliation',
        [
          actor('a-weaken-attributes', 'party', { actions: [weakenAttributes] }),
          zeroAttributeTarget,
        ],
        39,
      ),
      0,
    );
    const reconciled = result.actors.find(({ id }) => id === zeroAttributeTarget.id)!;
    expect(reconciled.effects).toContainEqual(
      expect.objectContaining({ id: 'test:zero-potency-debuff', potency: 1 }),
    );
    expect(reconciled.tenacity.maximum).toBe(10);
  });

  it('uses neutral precision, dexterity, and perception defaults in hit checks', () => {
    const preciseEnough = actor('a-no-precision-stat', 'party', {
      attributes: {
        vigor: 10,
        resistance: 0,
        speed: 20,
        dexterity: 10,
        precision: undefined as unknown as number,
        strength: 10,
      },
    });
    const unaware = actor('z-no-dexterity-stat', 'enemy', {
      attributes: {
        vigor: 10,
        resistance: 0,
        speed: 10,
        dexterity: 0,
        precision: 10,
        strength: 10,
      },
      perceptionSpeedMultiplier: 2,
    });
    const result = advanceCombat(
      createCombatState('neutral-hit-stat-defaults', [preciseEnough, unaware], 41),
      0,
    );
    expect(result.log[0]).toMatchObject({ hit: true, evaded: false });
  });

  it('uses the Water element for Triton martial arts independently of Mana affinity', () => {
    const triton = loadOfficialContent().races.get('triton')!;
    const waterKata = triton.combatActions!.find(({ id }) => id === 'race:triton-fish-karate')!;
    const simulate = (affinityElements: string[]) =>
      advanceCombat(
        createCombatState(
          `triton-water-kata:${affinityElements.join('-')}`,
          [
            actor('a-triton', 'party', {
              actions: [waterKata, strike],
              actionPriority: [waterKata.id, strike.id],
              affinityElements,
            }),
            actor('z-target', 'enemy'),
          ],
          43,
        ),
        0,
      );

    expect(waterKata.damage?.element).toBe('water');
    expect(simulate([]).log[0]?.actionId).toBe(waterKata.id);
    expect(simulate(['water']).log[0]?.actionId).toBe(waterKata.id);
  });

  it('uses Triton Fish-Man Karate charge for its empowered strike before the base kata', () => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const basicKata = triton.combatActions!.find(({ id }) => id === 'race:triton-fish-karate')!;
    const empoweredKata = triton.combatActions!.find(
      ({ id }) => id === 'race:triton-fish-karate-empowered',
    );
    expect(empoweredKata).toBeDefined();
    if (!empoweredKata) return;

    const simulate = (charge: number) => {
      const attacker = actor('a-triton-kata', 'party', {
        actions: [basicKata, empoweredKata],
        actionPriority: [empoweredKata.id, basicKata.id],
        policy: {
          id: 'race:triton-kata-priority',
          rules: triton.combatPolicy!.rules,
        },
        affinityElements: [],
        effects: [
          {
            id: 'core:charge',
            category: 'buff',
            potency: charge,
            counter: 4,
          },
        ],
      });
      const target = actor('z-kata-target', 'enemy', { actions: [] });
      const state = createCombatState(
        `triton-kata-charge:${charge}`,
        [attacker, target],
        915,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      );
      return advanceCombat(state, 0);
    };

    const empowered = simulate(6);
    expect(empowered.log[0]?.actionId).toBe(empoweredKata.id);
    expect(empowered.actors.find(({ id }) => id === 'a-triton-kata')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(empowered.actors.find(({ id }) => id === 'z-kata-target')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:fragile', potency: 6, counter: 3 }),
        expect.objectContaining({ id: 'core:slowness', potency: 9, counter: 3 }),
      ]),
    );
    expect(empowered.actors.find(({ id }) => id === 'z-kata-target')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:confusion' }),
    );

    const basic = simulate(5);
    expect(basic.log[0]?.actionId).toBe(basicKata.id);
    expect(basic.actors.find(({ id }) => id === 'a-triton-kata')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 5 }),
    );
    expect(basic.actors.find(({ id }) => id === 'z-kata-target')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 9, counter: 3 }),
        expect.objectContaining({ id: 'core:confusion', potency: 12, counter: 3 }),
      ]),
    );
  });

  it('builds Fish-Man Karate attack and defense stacks while unhurt, then resets them on damage', () => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const kata = triton.combatActions!.find(({ id }) => id === 'race:triton-fish-karate')!;
    const tag = triton.combatTag!.id;
    const create = (
      id: string,
      enemyNextEventAt = Number.POSITIVE_INFINITY,
      tritonOverrides: Partial<CombatActor> = {},
    ) =>
      createCombatState(
        id,
        [
          actor('a-triton-flow', 'party', {
            tags: [tag],
            actions: [kata],
            actionPriority: [kata.id],
            ...tritonOverrides,
          }),
          actor('z-flow-target', 'enemy', {
            hp: { current: 1_000, maximum: 1_000 },
            actions: enemyNextEventAt < Number.POSITIVE_INFINITY ? [strike] : [],
            actionPriority: enemyNextEventAt < Number.POSITIVE_INFINITY ? [strike.id] : [],
            nextEventAt: enemyNextEventAt,
          }),
        ],
        47,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      );

    const firstHit = advanceCombat(create('triton-unhurt-first-hit'), 0);
    expect(firstHit.actors.find(({ id }) => id === 'a-triton-flow')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 1 }),
        expect.objectContaining({ id: 'core:defense-increase', potency: 1 }),
      ]),
    );

    const secondHit = advanceCombat(firstHit, 1_300);
    expect(secondHit.actors.find(({ id }) => id === 'a-triton-flow')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 2 }),
        expect.objectContaining({ id: 'core:defense-increase', potency: 2 }),
      ]),
    );

    const capped = advanceCombat(
      create('triton-unhurt-stacks-cap', Number.POSITIVE_INFINITY, {
        effects: [
          { id: 'core:attack-increase', category: 'buff', potency: 98, counter: 99 },
          { id: 'core:defense-increase', category: 'buff', potency: 98, counter: 99 },
        ],
      }),
      0,
    );
    expect(capped.actors.find(({ id }) => id === 'a-triton-flow')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 99 }),
        expect.objectContaining({ id: 'core:defense-increase', potency: 99 }),
      ]),
    );

    const miss = advanceCombat(
      create('triton-unhurt-missed-strike', Number.POSITIVE_INFINITY, {
        actions: [{ ...kata, accuracy: 0 }],
      }),
      0,
    );
    const missedStrikeEffects = miss.actors.find(({ id }) => id === 'a-triton-flow')?.effects ?? [];
    expect(missedStrikeEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:attack-increase' })]),
    );
    expect(missedStrikeEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:defense-increase' })]),
    );
    expect(missedStrikeEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );

    const ordinaryStrike = advanceCombat(
      create('triton-unhurt-ordinary-strike', Number.POSITIVE_INFINITY, {
        actions: [strike],
        actionPriority: [strike.id],
      }),
      0,
    );
    const ordinaryStrikeEffects =
      ordinaryStrike.actors.find(({ id }) => id === 'a-triton-flow')?.effects ?? [];
    expect(ordinaryStrikeEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:attack-increase' })]),
    );
    expect(ordinaryStrikeEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:defense-increase' })]),
    );
    expect(ordinaryStrikeEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );

    const exposed = advanceCombat(create('triton-hit-breaks-flow', 500), 0);
    const struck = advanceCombat(exposed, 500);
    expect(struck.actors.find(({ id }) => id === 'a-triton-flow')?.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase' }),
        expect.objectContaining({ id: 'core:defense-increase' }),
      ]),
    );

    const unhurtByNoDamage = advanceCombat(
      create('triton-no-damage-keeps-flow', 500, {
        mitigation: { physical: 0.999, magical: 0.999 },
      }),
      500,
    );
    expect(unhurtByNoDamage.actors.find(({ id }) => id === 'a-triton-flow')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 1 }),
        expect.objectContaining({ id: 'core:defense-increase', potency: 1 }),
      ]),
    );
  });

  it('applies Triton bargain and swimming haste separately, plus desert status penalties', () => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const tritonTag = triton.combatTag!.id;
    const initialize = (condition: string) =>
      createCombatState(
        `triton-environment:${condition}`,
        [
          actor('a-triton', 'party', { tags: [tritonTag], actions: [] }),
          actor('b-ally', 'party', { actions: [] }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        916,
        { condition },
        [...content.enemyTags.values()],
        [...content.effects.values()],
      );

    const underwater = initialize('underwater');
    expect(underwater.actors.find(({ id }) => id === 'a-triton')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:haste',
        potency: 5,
        counter: 0,
        persistent: true,
        combatOnly: true,
      }),
    );
    expect(underwater.actors.find(({ id }) => id === 'b-ally')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 2, counter: 1 }),
    );

    const desert = advanceCombat(initialize('desert'), 0);
    expect(desert.actors.find(({ id }) => id === 'a-triton')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 7 }),
        expect.objectContaining({ id: 'core:confusion', potency: 7 }),
      ]),
    );
  });

  it('accumulates Triton Confusion once per turn while fighting in freshwater', () => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const state = createCombatState(
      'triton-freshwater-confusion',
      [
        actor('a-triton', 'party', { tags: [triton.combatTag!.id], actions: [] }),
        actor('z-enemy', 'enemy', { actions: [] }),
      ],
      918,
      { condition: 'freshwater' },
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const firstTurn = advanceCombat(state, 0);
    expect(firstTurn.actors.find(({ id }) => id === 'a-triton')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:confusion',
        potency: 1,
        counter: 0,
        persistent: true,
        combatOnly: true,
      }),
    );

    const laterTurn = advanceCombat(firstTurn, 20_000);
    const tritonAfterSeveralTurns = laterTurn.actors.find(({ id }) => id === 'a-triton')!;
    expect(tritonAfterSeveralTurns.effects.find(({ id }) => id === 'core:confusion')?.potency).toBe(
      tritonAfterSeveralTurns.actionsTaken,
    );
  });

  it.each(['underwater', 'freshwater'])(
    'keeps Tuba-tubarão Haste active while swimming in %s and adds its one-use water strike bonus',
    (condition) => {
      const content = loadOfficialContent();
      const triton = content.races.get('triton')!;
      const waterStrike: CombatAction = {
        ...strike,
        id: 'test:triton-water-strike',
        damage: { ...strike.damage!, amount: 1, element: 'water' },
      };
      const state = createCombatState(
        'triton-underwater-haste',
        [
          actor('a-triton', 'party', {
            tags: [triton.combatTag!.id],
            actions: [waterStrike],
            actionPriority: [waterStrike.id],
          }),
          actor('z-target', 'enemy', {
            hp: { current: 1_000, maximum: 1_000 },
            actions: [],
          }),
        ],
        920,
        { condition },
        [...content.enemyTags.values()],
        [...content.effects.values()],
      );
      const swimmer = state.actors.find(({ id }) => id === 'a-triton')!;
      expect(swimmer.effects).toContainEqual(
        expect.objectContaining({
          id: 'core:haste',
          potency: 5,
          persistent: true,
          combatOnly: true,
        }),
      );

      const firstHit = advanceCombat(state, 0);
      expect(firstHit.actors.find(({ id }) => id === 'a-triton')?.effects).toContainEqual(
        expect.objectContaining({ id: 'core:haste', potency: 7, persistent: true }),
      );

      const laterTurns = advanceCombat(firstHit, 10_000);
      const swimmerAfterRepeatedAttacks = laterTurns.actors.find(({ id }) => id === 'a-triton')!;
      expect(swimmerAfterRepeatedAttacks.actionsTaken).toBeGreaterThan(1);
      expect(
        swimmerAfterRepeatedAttacks.effects.find(({ id }) => id === 'core:haste')?.potency,
      ).toBe(7);
    },
  );

  it("reduces a Triton's attack accuracy on land and restores it in aquatic environments", () => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const land = createCombatState(
      'triton-imprecise-land-senses',
      [
        actor('a-triton', 'party', { tags: [triton.combatTag!.id] }),
        actor('z-target', 'enemy', { actions: [] }),
      ],
      12_800,
      { condition: 'desert' },
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );
    const water = createCombatState(
      'triton-aquatic-senses',
      [
        actor('a-triton', 'party', { tags: [triton.combatTag!.id] }),
        actor('z-target', 'enemy', { actions: [] }),
      ],
      12_800,
      { condition: 'freshwater' },
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const landTriton = land.actors.find(({ id }) => id === 'a-triton')!;
    expect(landTriton.effects).toContainEqual(
      expect.objectContaining({ id: 'race:triton-imprecise-senses', potency: 20 }),
    );
    const landResult = advanceCombat(land, 0);
    expect(landResult.log.find(({ actionId }) => actionId === strike.id)?.hit).toBe(false);

    const waterTriton = water.actors.find(({ id }) => id === 'a-triton')!;
    expect(waterTriton.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'race:triton-imprecise-senses' })]),
    );
    const waterResult = advanceCombat(water, 0);
    expect(waterResult.log.find(({ actionId }) => actionId === strike.id)?.hit).toBe(true);
  });

  it.each([
    { condition: 'desert', expectedPotency: 6, expectedDuration: 8 },
    { condition: 'temperate', expectedPotency: 3, expectedDuration: 4 },
  ])(
    'doubles only incoming fire debuff potency and duration for Tritons in $condition environments',
    ({ condition, expectedPotency, expectedDuration }) => {
      const content = loadOfficialContent();
      const triton = content.races.get('triton')!;
      const fireAttack: CombatAction = {
        ...strike,
        id: `test:fire-debuff-${condition}`,
        kind: 'magic',
        damage: { ...strike.damage!, amount: 1, channel: 'magical', element: 'fire' },
        effects: [{ id: 'core:burn', category: 'dot', potency: 3, counter: 4 }],
      };
      const state = createCombatState(
        `triton-fire-debuff-${condition}`,
        [
          actor('a-fire-source', 'enemy', {
            actions: [fireAttack],
            actionPriority: [fireAttack.id],
          }),
          actor('z-triton', 'party', {
            tags: [triton.combatTag!.id],
            actions: [],
            nextEventAt: 10_000,
          }),
        ],
        922,
        { condition },
        [...content.enemyTags.values()],
        [...content.effects.values()],
      );

      const result = advanceCombat(state, 0);

      expect(result.actors.find(({ id }) => id === 'z-triton')?.effects).toContainEqual(
        expect.objectContaining({
          id: 'core:burn',
          potency: expectedPotency,
          counter: expectedDuration,
        }),
      );
    },
  );

  it.each([
    ['core:stun', 'control'],
    ['core:freezing', 'control'],
    ['core:slowness', 'control'],
    ['core:paralysis', 'control'],
    ['core:terror', 'control'],
    ['core:hypothermia', 'dot'],
  ])('doubles third-party movement impairment duration for Tritons: %s', (statusId, category) => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const impairment: CombatAction = {
      ...strike,
      id: `test:triton-rhythm-${statusId}`,
      effects: [{ id: statusId, category, potency: 1, counter: 2 }],
    };
    const state = createCombatState(
      `triton-rhythm:${statusId}`,
      [
        actor('a-impairment-source', 'enemy', {
          actions: [impairment],
          actionPriority: [impairment.id],
        }),
        actor('z-rhythm-triton', 'party', {
          tags: [triton.combatTag!.id],
          actions: [],
          nextEventAt: 10_000,
        }),
      ],
      923,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === 'z-rhythm-triton')?.effects).toContainEqual(
      expect.objectContaining({ id: statusId, counter: 4 }),
    );
  });

  it('does not double the duration of self-applied movement impairment for Tritons', () => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const selfStun: CombatAction = {
      ...strike,
      id: 'test:triton-self-stun',
      target: 'self',
      damage: undefined,
      effects: [{ id: 'core:stun', category: 'control', potency: 1, counter: 2 }],
    };
    const state = createCombatState(
      'triton-self-stun-duration',
      [
        actor('a-self-stunning-triton', 'party', {
          tags: [triton.combatTag!.id],
          actions: [selfStun],
          actionPriority: [selfStun.id],
        }),
        actor('z-self-stun-foe', 'enemy', { actions: [], nextEventAt: 10_000 }),
      ],
      924,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === 'a-self-stunning-triton')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:stun', counter: 2 }),
    );
  });

  it.each([
    { terrain: 'mountain', actionProperties: [], damageProperties: [], expectedDamage: 60 },
    { terrain: 'fortress', actionProperties: [], damageProperties: [], expectedDamage: 60 },
    {
      terrain: 'plains',
      actionProperties: ['rigid-style'],
      damageProperties: [],
      expectedDamage: 60,
    },
    {
      terrain: 'plains',
      actionProperties: [],
      damageProperties: ['rigid-style'],
      expectedDamage: 60,
    },
    { terrain: 'plains', actionProperties: [], damageProperties: [], expectedDamage: 40 },
  ])(
    'applies terrain and rigid-style effectiveness to Tritons on $terrain',
    ({ terrain, actionProperties, damageProperties, expectedDamage }) => {
      const content = loadOfficialContent();
      const triton = content.races.get('triton')!;
      const rigidAttack: CombatAction = {
        ...strike,
        id: `test:rigid-triton-${terrain}-${[...actionProperties, ...damageProperties].join('-') || 'ordinary'}`,
        properties: actionProperties,
        damage: { ...strike.damage!, properties: damageProperties },
      };
      const result = advanceCombat(
        createCombatState(
          `triton-rigid-effectiveness:${terrain}:${[...actionProperties, ...damageProperties].join(',')}`,
          [
            actor('a-rigid-attacker', 'enemy', {
              actions: [rigidAttack],
              actionPriority: [rigidAttack.id],
            }),
            actor('z-rigid-terrain-triton', 'party', {
              tags: [triton.combatTag!.id],
              actions: [],
              nextEventAt: 10_000,
            }),
          ],
          925,
          { type: terrain },
          [...content.enemyTags.values()],
          [...content.effects.values()],
        ),
        0,
      );

      expect(result.log.find(({ actorId }) => actorId === 'a-rigid-attacker')?.damageFinal).toBe(
        expectedDamage,
      );
    },
  );

  it.each(['earth', 'ice'])('treats %s damage as effective against Tritons', (element) => {
    const content = loadOfficialContent();
    const triton = content.races.get('triton')!;
    const attack: CombatAction = {
      ...strike,
      id: `test:triton-vulnerability:${element}`,
      damage: { ...strike.damage!, element },
    };
    const state = createCombatState(
      `triton-vulnerability:${element}`,
      [
        actor('a-attacker', 'enemy', {
          actions: [attack],
          actionPriority: [attack.id],
        }),
        actor('z-triton', 'party', { tags: [triton.combatTag!.id], actions: [] }),
      ],
      917,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const result = advanceCombat(state, 0);
    expect(result.log.find(({ actorId }) => actorId === 'a-attacker')?.damageFinal).toBe(60);
  });

  it('coats a Demon limb with dark matter and spends exactly two Charge', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const demon = createCharacterCombatActor(
      createCharacter({
        id: 'demon-underworld-coating',
        name: 'Demon',
        raceId: 'demon',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const state = createCombatState(
      'demon-underworld-coating',
      [demon, actor('training-dummy', 'enemy', { actions: [] })],
      481,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );
    const charge = state.actors
      .find(({ id }) => id === demon.id)!
      .effects.find(({ id }) => id === 'core:charge')!;
    charge.potency = 3;

    const result = advanceCombat(state, 0);
    const coatedDemon = result.actors.find(({ id }) => id === demon.id)!;

    expect(result.log.some(({ actionId }) => actionId === 'race:demon-underworld-coating')).toBe(
      true,
    );
    expect(coatedDemon.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:protection', potency: 2, counter: 1 }),
        expect.objectContaining({ id: 'core:attack-increase', potency: 2, counter: 1 }),
      ]),
    );
    expect(coatedDemon.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge', potency: 1 })]),
    );
    expect(
      result.log.find(({ actionId }) => actionId === 'race:demon-underworld-coating')
        ?.effectsApplied,
    ).toContain('charge-consumed:core:charge');
  });

  it('does not coat a Demon limb when only one Charge is available', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const demon = createCharacterCombatActor(
      createCharacter({
        id: 'demon-underworld-low-charge',
        name: 'Demon',
        raceId: 'demon',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const state = createCombatState(
      'demon-underworld-low-charge',
      [demon, actor('training-dummy', 'enemy', { actions: [] })],
      482,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );
    const charge = state.actors
      .find(({ id }) => id === demon.id)!
      .effects.find(({ id }) => id === 'core:charge')!;
    charge.potency = 1;

    const result = advanceCombat(state, 0);
    const uncoatedDemon = result.actors.find(({ id }) => id === demon.id)!;

    expect(result.log.some(({ actionId }) => actionId === 'race:demon-underworld-coating')).toBe(
      false,
    );
    expect(uncoatedDemon.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:protection', potency: 2 })]),
    );
  });

  it('limits the dark-matter Attack Increase to attacks using the coated limb', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const configuredEffect = race.combatActions
      ?.find(({ id }) => id === 'race:demon-underworld-coating')
      ?.effects?.find(({ id }) => id === 'core:attack-increase');
    const configuredMechanics = configuredEffect?.mechanics as
      { modifiers?: unknown[] } | undefined;
    expect(configuredMechanics?.modifiers).toContainEqual(
      expect.objectContaining({
        target: 'offensive_attribute',
        requiredActionProperties: ['limb-coating'],
      }),
    );
    const damageFor = (properties: string[]) => {
      const attack: CombatAction = {
        ...strike,
        id: `test:coated-attack:${properties.join('-') || 'other'}`,
        properties,
        damage: {
          ...strike.damage!,
          properties,
          attributeScaling: { attribute: 'strength', perPoint: 3.5, baseValue: 10 },
        },
      };
      const attacker = actor('coated-demon', 'party', {
        tags: [race.combatTag!.id],
        actions: [attack],
        actionPriority: [attack.id],
        effects: [
          {
            ...configuredEffect!,
            source: { kind: 'race', id: race.id },
          },
        ],
      });
      const state = createCombatState(
        `demon-limb-attack:${properties.join('-') || 'other'}`,
        [attacker, actor('coating-dummy', 'enemy', { actions: [], nextEventAt: 1_000 })],
        487,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      );
      return advanceCombat(state, 0).log.find(({ actorId }) => actorId === attacker.id)
        ?.damageFinal;
    };

    expect(damageFor(['limb-coating'])).toBe(110);
    expect(damageFor(['other-method'])).toBe(40);
  });

  it('feeds a Demon Blessing and Charge for each negative status it inflicts', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const demon = createCharacterCombatActor(
      createCharacter({
        id: 'demon-pavor-inflicted',
        name: 'Demon',
        raceId: 'demon',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const state = createCombatState(
      'demon-pavor-inflicted',
      [demon, actor('pavor-target', 'enemy', { actions: [] })],
      483,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const result = advanceCombat(state, 0);
    const resolvedDemon = result.actors.find(({ id }) => id === demon.id)!;
    const target = result.actors.find(({ id }) => id === 'pavor-target')!;

    expect(target.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:confusion', potency: 5 }),
        expect.objectContaining({ id: 'core:burn', potency: 7 }),
      ]),
    );
    expect(resolvedDemon.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:blessing', potency: 3 }),
        expect.objectContaining({ id: 'core:charge', potency: 7 }),
      ]),
    );
  });

  it('rewards a Demon for witnessing a nearby negative emotion status', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const demon = actor('pavor-witness', 'party', {
      tags: [race.combatTag!.id],
      actions: [],
      nextEventAt: 1_000,
      position: { x: 1, y: 0 },
    });
    const mentalAction: CombatAction = {
      id: 'test:apply-terror',
      name: 'Cause terror',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:terror', category: 'control', potency: 2, counter: 2 }],
    };
    const caster = actor('pavor-caster', 'party', {
      actions: [mentalAction],
      actionPriority: [mentalAction.id],
      position: { x: 0, y: 0 },
    });
    const state = createCombatState(
      'demon-pavor-witness',
      [caster, demon, actor('pavor-victim', 'enemy', { actions: [], nextEventAt: 1_000 })],
      484,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const result = advanceCombat(state, 0);
    const rewardedDemon = result.actors.find(({ id }) => id === demon.id)!;

    expect(rewardedDemon.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:blessing', potency: 3 }),
        expect.objectContaining({ id: 'core:charge', potency: 3 }),
      ]),
    );
  });

  it('runs nearby status stacks, immunity checks, and non-copy reactions with a missing registry', () => {
    const content = loadOfficialContent();
    const terrorOnly: TagRule['conditions'] = [
      { path: 'status.id', op: 'eq', value: 'core:terror' },
    ];
    const tag = reactionTag('test:nearby-reactor', [
      reactionRule(
        'nearby-stack-fails',
        'status.nearby_applied',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'missing.id',
        },
        terrorOnly,
      ),
      reactionRule(
        'nearby-stack-succeeds',
        'status.nearby_applied',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        terrorOnly,
        1,
      ),
      reactionRule(
        'nearby-immune-blessing',
        'status.nearby_applied',
        'on_self_effect',
        { id: 'core:blessing', category: 'buff', potency: 2, counter: 2 },
        terrorOnly,
      ),
      reactionRule(
        'nearby-protection',
        'status.nearby_applied',
        'on_self_effect',
        { id: 'core:protection', category: 'buff', potency: 2, counter: 2 },
        terrorOnly,
      ),
    ]);
    const tagRegistry = loadTagRegistry([...content.enemyTags.values(), tag]);
    const action: CombatAction = {
      id: 'test:nearby-reactive-terror',
      name: 'Apply terror',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:terror', category: 'control', potency: 2, counter: 2 }],
    };
    const source = actor('nearby-source', 'party', {
      actions: [action],
      actionPriority: [action.id],
      position: { x: 0, y: 0 },
    });
    const observer = actor('nearby-observer', 'party', {
      tags: [tag.id],
      statusImmunities: ['core:blessing'],
      actions: [],
      position: { x: 1, y: 0 },
    });
    const state = createCombatState(
      'nearby-reactive-status',
      [source, observer, actor('nearby-victim', 'enemy', { actions: [], nextEventAt: 1_000 })],
      488,
      {},
      tagRegistry,
      [...content.effects.values()],
    );
    state.statusRegistry = undefined as unknown as CombatStatusDefinition[];

    const result = advanceCombat(state, 0);
    const resolvedObserver = result.actors.find(({ id }) => id === observer.id)!;
    const nearbyReactionEffects = result.log
      .filter(({ targetId }) => targetId === observer.id)
      .flatMap(({ effectsApplied }) => effectsApplied);

    expect(resolvedObserver.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge', potency: 1 }),
        expect.objectContaining({ id: 'core:protection', potency: 2 }),
      ]),
    );
    expect(resolvedObserver.effects.some(({ id }) => id === 'core:blessing')).toBe(false);
    expect(nearbyReactionEffects).toEqual(
      expect.arrayContaining([`${observer.id}:core:charge`, `${observer.id}:core:protection`]),
    );
  });

  it('executes multi-status reactions, rejects immune payloads, and chains source-tracked stacks', () => {
    const content = loadOfficialContent();
    const terrorOnly: TagRule['conditions'] = [
      { path: 'status.id', op: 'eq', value: 'core:terror' },
    ];
    const chargeOnly: TagRule['conditions'] = [
      { path: 'status.id', op: 'eq', value: 'core:charge' },
    ];
    const tag = reactionTag('test:multi-status-reactor', [
      reactionRule(
        'invalid-source-stack',
        'status.applied',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'missing.id',
        },
        terrorOnly,
      ),
      reactionRule(
        'tracked-charge-stack',
        'status.applied',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        terrorOnly,
        1,
      ),
      reactionRule(
        'remove-chained-charge',
        'status.applied',
        'status_remove',
        { target: 'owner', statusId: 'core:charge' },
        chargeOnly,
      ),
      reactionRule(
        'apply-multiple-self-statuses',
        'status.applied',
        'on_self_effects',
        [null, 'not a status', { id: 'core:haste', category: 'buff', potency: 2, counter: 2 }],
        terrorOnly,
        1,
      ),
    ]);
    const tagRegistry = loadTagRegistry([...content.enemyTags.values(), tag]);
    const run = (immune: boolean) => {
      const action: CombatAction = {
        id: `test:multi-status-terror:${immune}`,
        name: 'Apply terror',
        kind: 'magic',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        effects: [{ id: 'core:terror', category: 'control', potency: 2, counter: 2 }],
      };
      const source = actor(`multi-status-source:${immune}`, 'party', {
        tags: [tag.id],
        statusImmunities: immune ? ['core:haste'] : [],
        actions: [action],
        actionPriority: [action.id],
      });
      const state = createCombatState(
        `multi-status-reaction:${immune}`,
        [
          source,
          actor(`multi-status-target:${immune}`, 'enemy', { actions: [], nextEventAt: 1_000 }),
        ],
        immune ? 490 : 489,
        {},
        tagRegistry,
        [...content.effects.values()],
      );
      state.statusRegistry = undefined as unknown as CombatStatusDefinition[];
      return advanceCombat(state, 0).actors.find(({ id }) => id === source.id)!;
    };

    const supported = run(false);
    const immune = run(true);

    expect(supported.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:haste', potency: 2 })]),
    );
    expect(supported.effects.some(({ id }) => id === 'core:charge')).toBe(false);
    expect(immune.effects.some(({ id }) => id === 'core:haste')).toBe(false);
    expect(immune.effects.some(({ id }) => id === 'core:charge')).toBe(false);
  });

  it('applies and then chains a damage-dealt status stack through generic reactions', () => {
    const content = loadOfficialContent();
    const chargeOnly: TagRule['conditions'] = [
      { path: 'status.id', op: 'eq', value: 'core:charge' },
    ];
    const tag = reactionTag('test:damage-stack-reactor', [
      reactionRule(
        'damage-stack-no-source',
        'damage.dealt',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'missing.id',
        },
        [],
      ),
      reactionRule(
        'damage-stack-tracked-source',
        'damage.dealt',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'attacker.id',
        },
        [],
      ),
      reactionRule(
        'remove-damage-stack-after-application',
        'status.applied',
        'status_remove',
        { target: 'owner', statusId: 'core:charge' },
        chargeOnly,
      ),
    ]);
    const tagRegistry = loadTagRegistry([...content.enemyTags.values(), tag]);
    const attacker = actor('damage-stack-attacker', 'party', {
      tags: [tag.id],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const state = advanceCombat(
      createCombatState(
        'damage-stack-reaction',
        [attacker, actor('damage-stack-target', 'enemy', { actions: [], nextEventAt: 1_000 })],
        491,
        {},
        tagRegistry,
        [...content.effects.values()],
      ),
      0,
    );
    const resolvedAttacker = state.actors.find(({ id }) => id === attacker.id)!;
    const hit = state.log.find(({ actorId, kind }) => actorId === attacker.id && kind === 'attack');

    expect(hit?.effectsApplied).toContain(`${attacker.id}:core:charge`);
    expect(resolvedAttacker.effects.some(({ id }) => id === 'core:charge')).toBe(false);
  });

  it('gives the selected favorite-emotion reward only when a Demon inflicts that status', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const character = createCharacter({
      id: 'demon-favorite-emotion',
      name: 'Demon',
      raceId: 'demon',
      classId: 'wanderer',
    });
    character.racialPreferences = { favoriteEmotionStatusId: 'core:terror' };
    const demon = createCharacterCombatActor(
      character,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const terrorAction: CombatAction = {
      id: 'test:demon-favorite-terror',
      name: 'Favorite terror',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:terror', category: 'control', potency: 1, counter: 1 }],
    };
    demon.actions = [terrorAction];
    demon.actionPriority = [terrorAction.id];
    demon.policy = { id: 'test:demon-favorite-emotion', rules: [] };
    const state = createCombatState(
      'demon-favorite-emotion',
      [demon, actor('favorite-emotion-target', 'enemy', { actions: [] })],
      486,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );

    const result = advanceCombat(state, 0);
    const resolvedDemon = result.actors.find(({ id }) => id === demon.id)!;

    expect(resolvedDemon.racialPreferences).toEqual({
      favoriteEmotionStatusId: 'core:terror',
      demonObedience: 'obey',
    });
    expect(resolvedDemon.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 7, counter: 1 }),
        expect.objectContaining({ id: 'core:haste', potency: 3, counter: 1 }),
      ]),
    );
  });

  it('makes an inferior Demon follow the target of a living allied superior fifty levels above', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const focusTarget = actor('z-superior-focus', 'enemy', { actions: [] });
    const ordinaryTarget = actor('a-ordinary-target', 'enemy', { actions: [] });
    const superior = actor('a-demon-superior', 'party', {
      level: 70,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
      actionPriority: [],
      lastTargetId: focusTarget.id,
    });
    const subordinate = actor('b-demon-subordinate', 'party', {
      level: 20,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const result = advanceCombat(
      createCombatState(
        'demon-obeys-superior-focus',
        [superior, subordinate, ordinaryTarget, focusTarget],
        1_372,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(
      result.log.find(({ actorId, kind }) => actorId === subordinate.id && kind === 'attack')
        ?.targetId,
    ).toBe(focusTarget.id);
  });

  it.each([49, 50])(
    'shares the target only when the allied Demon superior is at least %i levels higher',
    (levelDifference) => {
      const content = loadOfficialContent();
      const race = content.races.get('demon')!;
      const focusTarget = actor('z-superior-focus', 'enemy', { actions: [] });
      const ordinaryTarget = actor('a-ordinary-target', 'enemy', { actions: [] });
      const superior = actor('a-demon-superior', 'party', {
        level: 20 + levelDifference,
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        actions: [],
        actionPriority: [],
        lastTargetId: focusTarget.id,
      });
      const subordinate = actor('b-demon-subordinate', 'party', {
        level: 20,
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        actions: [strike],
        actionPriority: [strike.id],
      });
      const result = advanceCombat(
        createCombatState(
          `demon-superior-difference-${levelDifference}`,
          [superior, subordinate, ordinaryTarget, focusTarget],
          1_373,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()],
        ),
        0,
      );

      expect(
        result.log.find(({ actorId, kind }) => actorId === subordinate.id && kind === 'attack')
          ?.targetId,
      ).toBe(levelDifference >= 50 ? focusTarget.id : ordinaryTarget.id);
    },
  );

  it('resolves an equal-level Demon hierarchy by stable actor ID', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const firstFocus = actor('a-first-focus', 'enemy', { actions: [] });
    const secondFocus = actor('b-second-focus', 'enemy', { actions: [] });
    const firstSuperior = actor('a-demon-superior', 'party', {
      level: 70,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
      actionPriority: [],
      lastTargetId: firstFocus.id,
    });
    const secondSuperior = actor('b-demon-superior', 'party', {
      level: 70,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
      actionPriority: [],
      lastTargetId: secondFocus.id,
    });
    const subordinate = actor('c-demon-subordinate', 'party', {
      level: 20,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const result = advanceCombat(
      createCombatState(
        'demon-superior-stable-tiebreak',
        [firstSuperior, secondSuperior, subordinate, firstFocus, secondFocus],
        1_377,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(
      result.log.find(({ actorId, kind }) => actorId === subordinate.id && kind === 'attack')
        ?.targetId,
    ).toBe(firstFocus.id);
  });

  it('uses the initial zero-level comparison defaults for declarative hierarchy rules', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const tagRegistry = [...content.enemyTags.values()].map((tag) =>
      tag.id !== race.combatTag!.id
        ? tag
        : {
            ...tag,
            modifiers: tag.modifiers.map((modifier) => {
              if (modifier.id !== 'demon-hierarchy-target-focus') return modifier;
              const ruleValue = modifier.effect.value as {
                shareTargetFocus: Record<string, unknown>;
              };
              const configuration = { ...ruleValue.shareTargetFocus };
              delete configuration.minimumLevelDifference;
              return {
                ...modifier,
                effect: {
                  ...modifier.effect,
                  value: { shareTargetFocus: configuration },
                },
              };
            }),
          },
    );
    const leaderAction = { ...strike, id: 'test:demon-default-level-order' };
    const subordinateAction = { ...strike, id: 'test:demon-default-level-defiance' };
    const superior = actor('a-demon-superior', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [leaderAction],
      actionPriority: [leaderAction.id],
    });
    const subordinate = actor('b-demon-no-level', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      racialPreferences: { demonObedience: 'defy' },
      actions: [subordinateAction],
      actionPriority: [subordinateAction.id],
      nextEventAt: 1_000,
    });
    const target = actor('z-order-target', 'enemy', { actions: [] });
    const state = createCombatState(
      'demon-default-level-comparison',
      [superior, subordinate, target],
      1_378,
      {},
      tagRegistry,
    );
    state.statusRegistry = undefined as unknown as CombatStatusDefinition[];
    const result = advanceCombat(state, 1_000);

    const order = result.log.find(
      ({ actorId, actionId }) => actorId === superior.id && actionId === leaderAction.id,
    );
    expect(order?.effectsApplied).toEqual(
      expect.arrayContaining([`${subordinate.id}:core:stun`, `${subordinate.id}:core:fragile`]),
    );
    expect(result.log.some(({ actorId, actionId }) => actorId === subordinate.id && actionId)).toBe(
      false,
    );
  });

  it('applies Stun and Fragile to a Demon that defies its superior in automatic combat', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const leaderAction = { ...strike, id: 'test:demon-superior-order' };
    const subordinateAction = { ...strike, id: 'test:demon-defiance-attack' };
    const superior = actor('a-demon-superior', 'party', {
      level: 70,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [leaderAction],
      actionPriority: [leaderAction.id],
    });
    const subordinate = actor('b-demon-defiant', 'party', {
      level: 20,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      racialPreferences: { demonObedience: 'defy' },
      actions: [subordinateAction],
      actionPriority: [subordinateAction.id],
      nextEventAt: 1_000,
    });
    const target = actor('z-command-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'demon-defies-superior-order',
        [superior, subordinate, target],
        1_374,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      1_000,
    );

    const order = result.log.find(
      ({ actorId, actionId }) => actorId === superior.id && actionId === leaderAction.id,
    );
    expect(order?.effectsApplied).toEqual(
      expect.arrayContaining([`${subordinate.id}:core:stun`, `${subordinate.id}:core:fragile`]),
    );
    expect(result.log.some(({ actorId, actionId }) => actorId === subordinate.id && actionId)).toBe(
      false,
    );
  });

  it('does not punish a Demon that is less than 50 levels below its superior', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const leaderAction = { ...strike, id: 'test:demon-order-below-threshold' };
    const superior = actor('a-demon-superior', 'party', {
      level: 69,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [leaderAction],
      actionPriority: [leaderAction.id],
    });
    const subordinate = actor('b-demon-defiant', 'party', {
      level: 20,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      racialPreferences: { demonObedience: 'defy' },
      actions: [strike],
      actionPriority: [strike.id],
      nextEventAt: 1_000,
    });
    const target = actor('z-command-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'demon-defiance-below-threshold',
        [superior, subordinate, target],
        1_379,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );
    const order = result.log.find(
      ({ actorId, actionId }) => actorId === superior.id && actionId === leaderAction.id,
    );

    expect(order).toBeDefined();
    expect(order?.effectsApplied).not.toEqual(
      expect.arrayContaining([`${subordinate.id}:core:stun`, `${subordinate.id}:core:fragile`]),
    );
    expect(result.actors.find(({ id }) => id === subordinate.id)?.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:stun' }),
        expect.objectContaining({ id: 'core:fragile' }),
      ]),
    );
  });

  it('does not treat an idle superior as a command for a defiant Demon', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const focusTarget = actor('z-superior-focus', 'enemy', { actions: [] });
    const ordinaryTarget = actor('a-ordinary-target', 'enemy', { actions: [] });
    const superior = actor('a-demon-superior', 'party', {
      level: 70,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
      actionPriority: [],
      lastTargetId: focusTarget.id,
    });
    const subordinate = actor('b-demon-defiant', 'party', {
      level: 20,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      racialPreferences: { demonObedience: 'defy' },
      actions: [strike],
      actionPriority: [strike.id],
    });
    const result = advanceCombat(
      createCombatState(
        'demon-defiance-without-order',
        [superior, subordinate, ordinaryTarget, focusTarget],
        1_375,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(
      result.log.find(({ actorId, kind }) => actorId === subordinate.id && kind === 'attack')
        ?.targetId,
    ).toBe(ordinaryTarget.id);
    const resolvedSubordinate = result.actors.find(({ id }) => id === subordinate.id)!;
    expect(resolvedSubordinate.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:stun' }),
    );
    expect(resolvedSubordinate.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
  });

  it('respects the inferior Demon’s immunity to the disobedience Stun', () => {
    const content = loadOfficialContent();
    const race = content.races.get('demon')!;
    const leaderAction = { ...strike, id: 'test:demon-superior-order' };
    const subordinateAction = { ...strike, id: 'test:demon-defiance-attack' };
    const superior = actor('a-demon-superior', 'party', {
      level: 70,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [leaderAction],
      actionPriority: [leaderAction.id],
    });
    const subordinate = actor('b-demon-defiant', 'party', {
      level: 20,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      racialPreferences: { demonObedience: 'defy' },
      statusImmunities: ['core:stun'],
      actions: [subordinateAction],
      actionPriority: [subordinateAction.id],
      nextEventAt: 1_000,
    });
    const target = actor('z-command-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'demon-defiance-stun-immunity',
        [superior, subordinate, target],
        1_376,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      1_000,
    );

    const order = result.log.find(
      ({ actorId, actionId }) => actorId === superior.id && actionId === leaderAction.id,
    );
    expect(order?.effectsApplied).toContain(`${subordinate.id}:core:fragile`);
    expect(order?.effectsApplied).not.toContain(`${subordinate.id}:core:stun`);
    expect(
      result.log.some(
        ({ actorId, actionId }) => actorId === subordinate.id && actionId === subordinateAction.id,
      ),
    ).toBe(true);
  });

  it.each([
    [10, false],
    [11, true],
  ])(
    'rewards Demon damage of %i HP against a 100 HP target only above 10%%',
    (damage, rewarded) => {
      const content = loadOfficialContent();
      const race = content.races.get('demon')!;
      const attack: CombatAction = {
        ...strike,
        damage: { ...strike.damage!, amount: damage },
      };
      const demon = actor('pavor-damage', 'party', {
        tags: [race.combatTag!.id],
        actions: [attack],
        actionPriority: [attack.id],
      });
      const state = createCombatState(
        `demon-pavor-damage:${damage}`,
        [demon, actor('pavor-damage-target', 'enemy', { actions: [], nextEventAt: 1_000 })],
        485 + damage,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      );

      const result = advanceCombat(state, 0);
      const resolvedDemon = result.actors.find(({ id }) => id === demon.id)!;

      expect(
        resolvedDemon.effects.some(({ id, potency }) => id === 'core:blessing' && potency === 3),
      ).toBe(rewarded);
      expect(
        resolvedDemon.effects.some(
          ({ id, potency }) => id === 'core:charge' && (potency ?? 0) >= 3,
        ),
      ).toBe(rewarded);
    },
  );

  it.each([
    ['fire', 'core:burn', 6, 3],
    ['water', 'core:confusion', 6, 3],
    ['earth', 'core:fragmentation', 6, 3],
    ['air', 'core:rupture', 1, 2],
    ['shadow', 'core:slowness', 6, 3],
    ['light', 'core:fragile', 4, 3],
    ['poison', 'core:poison', 15, 1],
  ])('spends four Carga for the Elemental %s effect', (element, statusId, potency, duration) => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const actions = race.combatActions!;
    const source = actor('a-elemental', 'party', {
      tags: [race.combatTag!.id],
      affinityElement: element,
      affinityElements: [element],
      actions,
      actionPriority: actions.map(({ id }) => id),
      effects: [{ id: 'core:charge', category: 'buff', potency: 4, counter: 99 }],
    });
    const result = advanceCombat(
      createCombatState(
        `elemental-charge:${element}`,
        [source, actor('z-target', 'enemy', { actions: [], nextEventAt: 10_000 })],
        47,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.log[0]?.actionId).toBe(`race:elemental-${element}`);
    expect(result.actors.find(({ id }) => id === 'a-elemental')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(result.actors.find(({ id }) => id === 'z-target')?.effects).toContainEqual(
      expect.objectContaining({ id: statusId, potency, counter: duration }),
    );
  });

  it('consumes configured Blessing potency for actions that require a Blessing cost', () => {
    const content = loadOfficialContent();
    const action: CombatAction = {
      id: 'test:blessing-shield',
      name: 'Blessing shield',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['requires-blessing-2'],
      effects: [{ id: 'core:shield', category: 'buff', potency: 4, counter: 2 }],
    };
    const result = advanceCombat(
      createCombatState(
        'elemental-blessing-cost',
        [
          actor('a-elemental', 'party', {
            actions: [action],
            actionPriority: [action.id],
            effects: [{ id: 'core:blessing', category: 'buff', potency: 3, counter: 5 }],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        51,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.log.find(({ actorId }) => actorId === 'a-elemental')?.actionId).toBe(action.id);
    expect(result.actors.find(({ id }) => id === 'a-elemental')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:blessing', potency: 1 }),
        expect.objectContaining({ id: 'core:shield', potency: 4, counter: 2 }),
      ]),
    );
  });

  it.each([
    ['shield', 'race:elemental-body-shield', 40, 'core:shield', 'default'],
    ['protection', 'race:elemental-body-protection', 80, 'core:protection', 'default'],
    [
      'player-prioritized protection',
      'race:elemental-body-protection',
      40,
      'core:protection',
      'reversed',
    ],
  ])(
    'lets Elemental Body spend two Blessing for %s',
    (choice, actionId, hp, statusId, priorityOrder) => {
      const content = loadOfficialContent();
      const race = content.races.get('elemental')!;
      const action = race.combatActions?.find(({ id }) => id === actionId);
      expect(action).toBeDefined();
      const bodyActions =
        race.combatActions?.filter(({ id }) =>
          ['race:elemental-body-shield', 'race:elemental-body-protection'].includes(id),
        ) ?? [];
      const prepared = createCharacterCombatActor(
        createCharacter({
          id: `elemental-body-${choice}`,
          name: 'Elemental',
          raceId: 'elemental',
          classId: 'wanderer',
        }),
        content.items,
        { accuracy: 1, intervalMs: 1_000 },
        [],
        race,
      );
      expect(prepared.actions).toContainEqual(expect.objectContaining({ id: action!.id }));
      expect(prepared.policy.rules.map(({ actionId: policyActionId }) => policyActionId)).toEqual(
        expect.arrayContaining(bodyActions.map(({ id }) => id)),
      );
      const caster = {
        ...prepared,
        hp: { current: hp, maximum: 100 },
        effects: [{ id: 'core:blessing', category: 'buff', potency: 2, counter: 5 }],
        actions: bodyActions,
        actionPriority: (priorityOrder === 'reversed'
          ? [...bodyActions].reverse()
          : bodyActions
        ).map(({ id }) => id),
      };
      const result = advanceCombat(
        createCombatState(
          `elemental-body-${choice}`,
          [caster, actor('z-target', 'enemy', { actions: [] })],
          52,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      expect(result.log.find(({ actorId }) => actorId === caster.id)?.actionId).toBe(action!.id);
      expect(result.actors.find(({ id }) => id === caster.id)?.effects).toContainEqual(
        expect.objectContaining({ id: statusId, potency: 4, counter: 2 }),
      );
      expect(result.actors.find(({ id }) => id === caster.id)?.effects).not.toContainEqual(
        expect.objectContaining({ id: 'core:blessing' }),
      );
    },
  );

  it('waits for two Blessings before activating Elemental Body', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const bodyActions =
      race.combatActions?.filter(({ id }) =>
        ['race:elemental-body-shield', 'race:elemental-body-protection'].includes(id),
      ) ?? [];
    const prepared = createCharacterCombatActor(
      createCharacter({
        id: 'elemental-body-insufficient-blessing',
        name: 'Elemental',
        raceId: 'elemental',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const caster = {
      ...prepared,
      hp: { current: 40, maximum: 100 },
      effects: [{ id: 'core:blessing', category: 'buff', potency: 1, counter: 5 }],
      actions: bodyActions,
      actionPriority: bodyActions.map(({ id }) => id),
    };
    const result = advanceCombat(
      createCombatState(
        'elemental-body-insufficient-blessing',
        [caster, actor('z-target', 'enemy', { actions: [] })],
        53,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(
      result.log.some(
        ({ actorId, actionId }) =>
          actorId === caster.id && bodyActions.some(({ id }) => id === actionId),
      ),
    ).toBe(false);
    expect(result.actors.find(({ id }) => id === caster.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 1 }),
    );
  });

  it('gains two Carga when an Elemental lands an energized attack', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const energyAttack: CombatAction = {
      ...strike,
      id: 'test:elemental-energy-hit',
      kind: 'magic',
      properties: ['energy'],
      damage: {
        ...strike.damage!,
        channel: 'magical',
        properties: ['energy'],
      },
    };
    const result = advanceCombat(
      createCombatState(
        'elemental-charge-generation',
        [
          actor('a-elemental', 'party', {
            tags: [race.combatTag!.id],
            actions: [energyAttack],
            actionPriority: [energyAttack.id],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        49,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'a-elemental')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 2, counter: 99 }),
    );
  });

  it('prioritizes the selected Elemental effect after two energized hits build four Carga', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const energyAttack: CombatAction = {
      ...strike,
      id: 'test:elemental-energy-hit',
      kind: 'magic',
      properties: ['energy'],
      damage: { ...strike.damage!, channel: 'magical', properties: ['energy'] },
    };
    const actions = [energyAttack, ...race.combatActions!];
    let result = createCombatState(
      'elemental-charge-automated-cast',
      [
        actor('a-elemental', 'party', {
          tags: [race.combatTag!.id],
          affinityElement: 'fire',
          affinityElements: ['fire'],
          actions,
          actionPriority: actions.map(({ id }) => id),
          policy: race.combatPolicy ?? { id: 'test:no-racial-priorities', rules: [] },
        }),
        actor('z-target', 'enemy', {
          actions: [],
          hp: { current: 10_000, maximum: 10_000 },
          nextEventAt: 10_000,
        }),
      ],
      53,
      {},
      [...content.enemyTags.values()],
    );

    result = advanceCombat(result, 0);
    result = advanceCombat(result, 1_000);
    expect(result.actors.find(({ id }) => id === 'a-elemental')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 4 }),
    );

    result = advanceCombat(result, 2_000);
    expect(result.log).toContainEqual(
      expect.objectContaining({ actorId: 'a-elemental', actionId: 'race:elemental-fire' }),
    );
    expect(result.actors.find(({ id }) => id === 'z-target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 6 }),
    );
  });

  const elementalMixOrigins = [
    { element: 'fire', statusId: 'core:burn', category: 'dot' },
    { element: 'water', statusId: 'core:confusion', category: 'control' },
    { element: 'earth', statusId: 'core:fragmentation', category: 'debuff' },
    { element: 'air', statusId: 'core:rupture', category: 'debuff' },
    { element: 'shadow', statusId: 'core:slowness', category: 'debuff' },
    { element: 'light', statusId: 'core:fragile', category: 'debuff' },
    { element: 'poison', statusId: 'core:poison', category: 'dot' },
  ] as const;

  it.each(elementalMixOrigins)(
    'automatically awakens Mix Elemental from the $element origin debuff',
    ({ element, statusId, category }) => {
      const content = loadOfficialContent();
      const race = content.races.get('elemental')!;
      const actionId = `race:elemental-mix-${element}`;
      const action = race.combatActions?.find(({ id }) => id === actionId) ?? {
        ...strike,
        id: 'test:missing-elemental-mix-action',
        target: 'self' as const,
      };
      const elemental = actor('a-elemental-mix', 'party', {
        tags: [race.combatTag!.id],
        affinityElement: element,
        actions: [action],
        actionPriority: [action.id],
        policy: race.combatPolicy!,
        effects: [
          { id: statusId, category, potency: 6, counter: 3 },
          { id: 'core:charge', category: 'buff', potency: 14, counter: 99 },
        ],
      });
      const result = advanceCombat(
        createCombatState(
          `elemental-mix-${element}`,
          [
            elemental,
            actor('z-elemental-mix-target', 'enemy', {
              actions: [],
              hp: { current: 10_000, maximum: 10_000 },
              nextEventAt: 10_000,
            }),
          ],
          10_000 +
            elementalMixOrigins.indexOf(
              elementalMixOrigins.find((origin) => origin.element === element)!,
            ),
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      expect(result.log).toContainEqual(
        expect.objectContaining({ actorId: elemental.id, actionId }),
      );
      expect(result.actors.find(({ id }) => id === elemental.id)?.effects).toContainEqual(
        expect.objectContaining({
          id: 'race:elemental-mix',
          potency: 1,
          persistent: true,
          combatOnly: true,
        }),
      );
      expect(result.actors.find(({ id }) => id === elemental.id)?.effects).toContainEqual(
        expect.objectContaining({ id: 'core:charge', potency: 2 }),
      );
    },
  );

  it.each([
    { name: 'open terrain', environment: { type: 'plains' }, multiplier: 1 },
    { name: 'urban area', environment: { type: 'urban' }, multiplier: 2 },
    { name: 'town', environment: { type: 'town' }, multiplier: 2 },
    { name: 'dark area', environment: { hazard: 'darkness' }, multiplier: 2 },
    {
      name: 'urban enclosed area',
      environment: { type: 'urban', hazards: ['enclosed-space'] },
      multiplier: 4,
    },
  ])('applies $name resource costs to Mix activation and upkeep', ({ environment, multiplier }) => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const action = race.combatActions!.find(({ id }) => id === 'race:elemental-mix-fire')!;
    const elemental = actor('a-elemental-mix-cost', 'party', {
      tags: [race.combatTag!.id],
      affinityElement: 'fire',
      actions: [action],
      actionPriority: [action.id],
      policy: race.combatPolicy!,
      effects: [
        { id: 'core:burn', category: 'dot', potency: 6, counter: 99 },
        { id: 'core:charge', category: 'buff', potency: 14 * multiplier, counter: 99 },
      ],
    });
    let result = advanceCombat(
      createCombatState(
        `elemental-mix-cost:${multiplier}`,
        [
          elemental,
          actor('z-elemental-mix-cost-target', 'enemy', {
            actions: [],
            nextEventAt: 10_000,
          }),
        ],
        10_100 + multiplier,
        environment,
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    result = advanceCombat(result, 1_000);

    expect(result.actors.find(({ id }) => id === elemental.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'race:elemental-mix', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === elemental.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('floors environmental status maintenance costs at zero without requiring the resource', () => {
    const fractionalCostTag: EnemyTagDefinition = {
      id: 'test:fractional-status-maintenance',
      category: 'behavior',
      name: 'Fractional maintenance',
      description: 'A fractional environmental cost rounds down to zero.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['environment.tick'],
      modifiers: [
        {
          id: 'test:fractional-status-maintenance:rule',
          event: 'environment.tick',
          conditions: [],
          interactionId: 'test:fractional-status-maintenance',
          potency: 1,
          priority: 1,
          effect: {
            type: 'environment_modifier',
            value: { resourceCostMultiplier: 0.5 },
          },
        },
      ],
      interactions: [
        {
          id: 'test:fractional-status-maintenance',
          counterplay: 'A fractional cost is floored before consumption.',
        },
      ],
      requirements: [],
      properties: ['test'],
    };
    const actorWithMaintenance = actor('fractional-maintenance-actor', 'party', {
      tags: [fractionalCostTag.id],
      effects: [
        {
          id: 'test:maintained-effect',
          category: 'buff',
          counter: 0,
          persistent: true,
          mechanics: {
            operations: [
              {
                trigger: 'turn_end',
                operation: 'status_consume',
                statusId: 'core:charge',
                amount: 1,
                removeSelfWhenInsufficient: true,
              },
            ],
          },
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'fractional-status-maintenance',
        [actorWithMaintenance, actor('fractional-maintenance-target', 'enemy')],
        10_811,
        {},
        [fractionalCostTag],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === actorWithMaintenance.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:maintained-effect', persistent: true }),
    );
  });

  it('stacks Mix Elemental to potency seven and then stops spending activation Carga', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const action = race.combatActions!.find(({ id }) => id === 'race:elemental-mix-fire')!;
    const elemental = actor('a-elemental-mix-cap', 'party', {
      tags: [race.combatTag!.id],
      affinityElement: 'fire',
      actions: [action],
      actionPriority: [action.id],
      policy: race.combatPolicy!,
      effects: [
        { id: 'core:burn', category: 'dot', potency: 6, counter: 3 },
        { id: 'race:elemental-mix', category: 'buff', potency: 6, counter: 0, persistent: true },
        { id: 'core:charge', category: 'buff', potency: 50, counter: 99 },
      ],
    });
    let result = createCombatState(
      'elemental-mix-cap',
      [
        elemental,
        actor('z-elemental-mix-cap-target', 'enemy', {
          actions: [],
          nextEventAt: 10_000,
        }),
      ],
      10_107,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    result = advanceCombat(result, 0);
    result = advanceCombat(result, 1_000);

    expect(
      result.log.filter(
        ({ actorId, actionId }) => actorId === elemental.id && actionId === action.id,
      ),
    ).toHaveLength(1);
    expect(result.actors.find(({ id }) => id === elemental.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'race:elemental-mix', potency: 7 }),
    );
    expect(result.actors.find(({ id }) => id === elemental.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 36 }),
    );
  });

  it.each([
    { channel: 'magical' as const, amount: 100, expectedDamage: 170 },
    { channel: 'physical' as const, amount: 0, expectedDamage: 17 },
  ])(
    'applies Mix Elemental Strength, Speed and damage bonuses to $channel attacks',
    ({ channel, amount, expectedDamage }) => {
      const content = loadOfficialContent();
      const magicAction: CombatAction = {
        ...strike,
        id: `test:elemental-mix-${channel}-attack`,
        kind: channel === 'magical' ? 'magic' : 'attack',
        damage: {
          ...strike.damage!,
          amount,
          channel,
          ...(channel === 'physical'
            ? { attributeScaling: { attribute: 'strength', perPoint: 1, baseValue: 0 } }
            : {}),
        },
      };
      const elemental = actor('a-elemental-mix-bonus', 'party', {
        actions: [magicAction],
        actionPriority: [magicAction.id],
        effects: [
          {
            id: 'race:elemental-mix',
            category: 'buff',
            potency: 7,
            counter: 0,
            persistent: true,
            combatOnly: true,
          },
          { id: 'core:charge', category: 'buff', potency: 10, counter: 99 },
        ],
      });
      const result = advanceCombat(
        createCombatState(
          `elemental-mix-bonus:${channel}`,
          [
            elemental,
            actor('z-elemental-mix-bonus-target', 'enemy', {
              hp: { current: 10_000, maximum: 10_000 },
              nextEventAt: 10_000,
            }),
          ],
          10_200 + amount,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      expect(result.log[0]?.damageFinal).toBe(expectedDamage);
      expect(result.actors.find(({ id }) => id === elemental.id)?.nextEventAt).toBe(588);
    },
  );

  it.each(elementalMixOrigins)(
    'blocks the $element origin debuff while Mix Elemental is active',
    ({ element, statusId, category }) => {
      const content = loadOfficialContent();
      const race = content.races.get('elemental')!;
      const incomingAction: CombatAction = {
        ...strike,
        id: `test:incoming-${element}-debuff`,
        kind: 'magic',
        damage: { ...strike.damage!, amount: 1, channel: 'magical' },
        effects: [{ id: statusId, category, potency: 9, counter: 5 }],
      };
      const elemental = actor('a-elemental-mix-immune', 'party', {
        tags: [race.combatTag!.id],
        affinityElement: element,
        nextEventAt: 10_000,
        effects: [
          { id: statusId, category, potency: 1, counter: 3 },
          {
            id: 'race:elemental-mix',
            category: 'buff',
            potency: 1,
            counter: 0,
            persistent: true,
            combatOnly: true,
          },
        ],
      });
      const result = advanceCombat(
        createCombatState(
          `elemental-mix-immunity:${element}`,
          [
            elemental,
            actor('z-elemental-mix-immune-source', 'enemy', {
              actions: [incomingAction],
              actionPriority: [incomingAction.id],
            }),
          ],
          10_300 +
            elementalMixOrigins.indexOf(
              elementalMixOrigins.find((origin) => origin.element === element)!,
            ),
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      expect(result.actors.find(({ id }) => id === elemental.id)?.effects).toContainEqual(
        expect.objectContaining({ id: statusId, potency: 1 }),
      );
    },
  );

  it('removes Mix Elemental when the chosen origin debuff expires', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const elemental = actor('a-elemental-mix-expiry', 'party', {
      tags: [race.combatTag!.id],
      affinityElement: 'fire',
      effects: [
        { id: 'core:burn', category: 'dot', potency: 1, counter: 1 },
        {
          id: 'race:elemental-mix',
          category: 'buff',
          potency: 3,
          counter: 0,
          persistent: true,
          combatOnly: true,
        },
        { id: 'core:charge', category: 'buff', potency: 10, counter: 99 },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'elemental-mix-expiry',
        [
          elemental,
          actor('z-elemental-mix-expiry-target', 'enemy', {
            hp: { current: 10_000, maximum: 10_000 },
            nextEventAt: 10_000,
          }),
        ],
        10_500,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === elemental.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'race:elemental-mix' }),
    );
  });

  it('runs Feral Impulso Selvagem and refreshes its buffs after physical hits', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const action = race.combatActions!.find(({ id }) => id === 'race:feral-primal-surge')!;
    expect(
      evaluateTagEffects(
        [race.combatTag!.id],
        'damage.dealt',
        { action: { damage: { channel: 'physical' } }, attacker: { effects: [] } },
        [...content.enemyTags.values()],
      )
        .filter(({ everyHits }) => everyHits !== undefined)
        .map(({ ruleId, everyHits }) => [ruleId, everyHits]),
    ).toEqual([
      ['feral-five-hit-haste', 5],
      ['feral-five-hit-protection', 5],
    ]);
    const feral = actor('a-feral', 'party', {
      tags: [race.combatTag!.id, ...(race.combatTags ?? [])],
      actions: [strike, action],
      actionPriority: [strike.id, action.id],
      policy: race.combatPolicy!,
    });
    const target = actor('z-target', 'enemy', {
      actions: [],
      hp: { current: 10_000, maximum: 10_000 },
      nextEventAt: 10_000,
    });
    let result = createCombatState('feral-primal-surge', [feral, target], 59, {}, [
      ...content.enemyTags.values(),
    ]);

    for (const time of [0, 1_000, 2_000, 3_000, 4_000]) {
      result = advanceCombat(result, time);
    }
    expect(result.log).toContainEqual(
      expect.objectContaining({ actorId: 'a-feral', actionId: action.id }),
    );
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:haste', potency: 4, counter: 1 }),
        expect.objectContaining({ id: 'core:attack-increase', potency: 4, counter: 1 }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === 'a-feral')?.tagHitCounts).toMatchObject({
      'feral-five-hit-haste': 4,
      'feral-five-hit-protection': 4,
    });
    expect(
      result.log.some((entry) => entry.effectsApplied?.includes('a-feral:core:protection')),
    ).toBe(false);

    result = advanceCombat(result, 5_000);
    expect(
      result.log
        .filter(({ actorId, actionId }) => actorId === 'a-feral' && actionId === strike.id)
        .at(-1)?.effectsApplied,
    ).toEqual(
      expect.arrayContaining([
        'duration-refreshed:core:haste',
        'duration-refreshed:core:attack-increase',
      ]),
    );
    expect(
      result.log.filter((entry) => entry.effectsApplied?.includes('a-feral:core:protection')),
    ).toHaveLength(1);
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:haste', counter: 1 }),
        expect.objectContaining({ id: 'core:attack-increase', counter: 1 }),
      ]),
    );

    result = advanceCombat(result, 9_000);
    expect(result.actors.find(({ id }) => id === 'a-feral')?.tagHitCounts).toMatchObject({
      'feral-five-hit-haste': 9,
      'feral-five-hit-protection': 9,
    });
    expect(
      result.log.some(
        (entry) =>
          entry.actorId === 'a-feral' && entry.effectsApplied?.includes('a-feral:core:protection'),
      ),
    ).toBe(true);
  });

  it('doubles configured Feral Animal Side benefits during Primal Surge only for its natural attack', () => {
    const content = loadOfficialContent();
    const animalAttack: CombatAction = {
      id: 'race:feral-animal-side:test',
      name: 'Rending bite',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['animal-side', 'natural-weapon'],
      damage: {
        amount: 12,
        channel: 'physical',
        properties: ['animal-side', 'natural-weapon'],
        origin: { kind: 'race', id: 'feral-animal-side' },
        attributeScaling: { attribute: 'strength', perPoint: 1, baseValue: 12 },
      },
    };
    const ordinaryAttack: CombatAction = {
      ...animalAttack,
      id: 'base:ordinary-attack',
      name: 'Ordinary attack',
      properties: [],
      damage: {
        ...animalAttack.damage!,
        properties: [],
        origin: { kind: 'ability', id: 'base:ordinary-attack' },
      },
    };
    const feral = actor('a-configured-feral', 'party', {
      attributes: {
        vigor: 10,
        resistance: 0,
        speed: 10,
        dexterity: 10,
        precision: 10,
        strength: 12,
      },
      feralBodyAttribute: 'strength',
      feralBodyBonus: 4,
      actions: [animalAttack, ordinaryAttack],
      actionPriority: [animalAttack.id, ordinaryAttack.id],
      effects: [
        {
          id: 'race:feral-animal-side-surge',
          category: 'buff',
          potency: 1,
          counter: 1,
          source: { kind: 'race', id: 'feral' },
        },
      ],
    });
    const target = actor('z-surge-target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      actions: [],
      nextEventAt: 1_000_000,
    });
    let state = createCombatState('feral-animal-side-surge', [feral, target], 911, {}, undefined, [
      ...content.effects.values(),
    ] as unknown as CombatStatusDefinition[]);

    state = advanceCombat(state, 0);
    expect(state.log.find(({ actorId }) => actorId === feral.id)?.damageFinal).toBe(32);
    const ordinaryFeral = actor('a-ordinary-feral', 'party', {
      ...feral,
      id: 'a-ordinary-feral',
      actions: [ordinaryAttack],
      actionPriority: [ordinaryAttack.id],
    });
    state = createCombatState(
      'feral-animal-side-surge-ordinary-attack',
      [
        ordinaryFeral,
        actor('z-ordinary-target', 'enemy', {
          hp: { current: 10_000, maximum: 10_000 },
          actions: [],
        }),
      ],
      912,
      {},
      undefined,
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    state = advanceCombat(state, 0);
    expect(
      state.log.find(
        ({ actorId, actionId }) => actorId === ordinaryFeral.id && actionId === ordinaryAttack.id,
      )?.damageFinal,
    ).toBe(16);

    const legacyFeral = actor('a-legacy-feral', 'party', {
      attributes: {
        vigor: 10,
        resistance: 0,
        speed: 10,
        dexterity: 10,
        precision: 10,
        strength: 12,
      },
      feralBodyAttribute: 'strength',
      actions: [animalAttack],
      actionPriority: [animalAttack.id],
      effects: [
        {
          id: 'race:feral-animal-side-surge',
          category: 'buff',
          potency: 1,
          counter: 1,
        },
      ],
    });
    state = advanceCombat(
      createCombatState(
        'feral-animal-side-surge-legacy-actor',
        [
          legacyFeral,
          actor('z-legacy-target', 'enemy', {
            hp: { current: 10_000, maximum: 10_000 },
            actions: [],
          }),
        ],
        913,
        {},
        undefined,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    expect(state.log.find(({ actorId }) => actorId === legacyFeral.id)?.damageFinal).toBe(24);
  });

  it.each([
    {
      reason: 'mass-strength attack',
      amount: 10,
      properties: ['mass-strength'],
      attackerLevel: 1,
    },
    {
      reason: 'effective attack',
      amount: 10,
      properties: ['effective'],
      attackerLevel: 1,
    },
    {
      reason: 'damage above fifteen percent of maximum HP',
      amount: 16,
      properties: [],
      attackerLevel: 1,
    },
    {
      reason: 'attacker at least fifty levels higher',
      amount: 10,
      properties: [],
      attackerLevel: 51,
    },
  ])(
    'triggers Feral Natural Prey for a $reason',
    ({ reason, amount, properties, attackerLevel }) => {
      const content = loadOfficialContent();
      const race = content.races.get('feral')!;
      const feral = actor('a-feral', 'party', {
        tags: [race.combatTag!.id, ...(race.combatTags ?? [])],
        actions: [],
        level: 1,
        statusDurationMultipliers: race.racialMechanics!.statusDurationMultipliers,
      });
      const attack: CombatAction = {
        ...strike,
        id: `test:feral-natural-prey:${reason}`,
        damage: { ...strike.damage!, amount, properties },
      };
      const attacker = actor('z-attacker', 'enemy', {
        level: attackerLevel,
        actions: [attack],
        actionPriority: [attack.id],
      });
      const result = advanceCombat(
        createCombatState(`feral-natural-prey:${reason}`, [feral, attacker], 60, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );

      expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'core:terror', potency: 15, counter: 2 }),
          expect.objectContaining({
            id: 'core:fragile',
            potency: 7,
            persistent: true,
            combatOnly: true,
          }),
        ]),
      );
    },
  );

  it('removes Feral Natural Prey combat-only Fragility when the battle ends', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const cleanupTagId = 'test:feral-combat-end-reaction';
    const rewardId = 'test:feral-combat-end-reward';
    const cleanupTag = reactionTag(cleanupTagId, [
      reactionRule(
        `${cleanupTagId}:reward-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'core:fragile' },
          { path: 'cause', op: 'eq', value: 'removed' },
          { path: 'removalOperation', op: 'eq', value: 'combat_end' },
        ],
      ),
    ]);
    const feral = actor('a-feral', 'party', {
      tags: [race.combatTag!.id, ...(race.combatTags ?? []), cleanupTagId],
      hp: { current: 100, maximum: 100 },
      actions: [],
      level: 1,
    });
    const lethalMassStrike: CombatAction = {
      ...strike,
      id: 'test:feral-natural-prey-lethal',
      damage: { ...strike.damage!, amount: 100, properties: ['mass-strength'] },
    };
    const attacker = actor('z-attacker', 'enemy', {
      actions: [lethalMassStrike],
      actionPriority: [lethalMassStrike.id],
    });
    const result = advanceCombat(
      createCombatState('feral-natural-prey-combat-end', [feral, attacker], 61, {}, [
        ...content.enemyTags.values(),
        cleanupTag,
      ]),
      0,
    );

    expect(result.winner).toBe('enemy');
    const effectsApplied = result.log.flatMap(({ effectsApplied }) => effectsApplied);
    expect(effectsApplied).toContain('core:fragile');
    expect(effectsApplied).toContain('combat-end-removed:a-feral:core:fragile');
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toContainEqual(
      expect.objectContaining({ id: rewardId }),
    );
    expect(effectsApplied).toContain('a-feral:test:feral-combat-end-reward');
  });

  it('recognizes an elemental weakness multiplier as effective damage for Natural Prey', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const elementalTag = content.enemyTags.get('race:elemental-single-origin')!;
    const feral = actor('a-feral', 'party', {
      tags: [race.combatTag!.id, ...(race.combatTags ?? []), elementalTag.id],
      affinityElement: 'water',
      statusDurationMultipliers: race.racialMechanics!.statusDurationMultipliers,
      actions: [],
      level: 1,
    });
    const attack: CombatAction = {
      ...strike,
      id: 'test:feral-natural-prey-elemental',
      damage: { ...strike.damage!, amount: 1, element: 'fire' },
    };
    const attacker = actor('z-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
      level: 1,
    });
    const result = advanceCombat(
      createCombatState(
        'feral-natural-prey-elemental',
        [feral, attacker],
        62,
        { elementOpposites: { water: ['fire'] } },
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:terror', potency: 15 }),
        expect.objectContaining({ id: 'core:fragile', potency: 7, combatOnly: true }),
      ]),
    );
  });

  it('recognizes a state damage multiplier as effective damage for Natural Prey', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const feral = actor('a-feral', 'party', {
      tags: [race.combatTag!.id, ...(race.combatTags ?? [])],
      effects: [
        {
          id: 'test:exposed',
          category: 'debuff',
          potency: 1,
          counter: 1,
          damageMultiplier: 2,
        },
      ],
      actions: [],
      level: 1,
    });
    const attack: CombatAction = {
      ...strike,
      id: 'test:feral-natural-prey-state-multiplier',
      damage: { ...strike.damage!, amount: 1 },
    };
    const attacker = actor('z-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
      level: 1,
    });
    const result = advanceCombat(
      createCombatState('feral-natural-prey-state-multiplier', [feral, attacker], 68, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.log.find(({ actionId }) => actionId === attack.id)).toMatchObject({
      damageFinal: 2,
    });
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:terror', potency: 15 }),
        expect.objectContaining({ id: 'core:fragile', potency: 7, combatOnly: true }),
      ]),
    );
  });

  it('does not trigger Feral Natural Prey at exactly fifteen percent HP damage', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const feral = actor('a-feral', 'party', {
      tags: [race.combatTag!.id, ...(race.combatTags ?? [])],
      actions: [],
      level: 1,
    });
    const attack: CombatAction = {
      ...strike,
      id: 'test:feral-natural-prey-threshold',
      damage: { ...strike.damage!, amount: 15 },
    };
    const attacker = actor('z-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
      level: 1,
    });
    const result = advanceCombat(
      createCombatState('feral-natural-prey-threshold', [feral, attacker], 63, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    const effects = result.actors.find(({ id }) => id === 'a-feral')?.effects ?? [];
    expect(effects).not.toContainEqual(expect.objectContaining({ id: 'core:terror' }));
    expect(effects).not.toContainEqual(expect.objectContaining({ id: 'core:fragile' }));
  });

  it('respects individual status immunity when one reaction declares multiple effects', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const feral = actor('a-feral', 'party', {
      tags: [race.combatTag!.id, ...(race.combatTags ?? [])],
      statusImmunities: ['core:terror'],
      actions: [],
      level: 1,
    });
    const attack: CombatAction = {
      ...strike,
      id: 'test:feral-natural-prey-immunity',
      damage: { ...strike.damage!, amount: 1, properties: ['mass-strength'] },
    };
    const attacker = actor('z-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
      level: 1,
    });
    const result = advanceCombat(
      createCombatState('feral-natural-prey-immunity', [feral, attacker], 65, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    const effects = result.actors.find(({ id }) => id === 'a-feral')?.effects ?? [];

    expect(effects).not.toContainEqual(expect.objectContaining({ id: 'core:terror' }));
    expect(effects).toContainEqual(expect.objectContaining({ id: 'core:fragile', potency: 7 }));
  });

  it('keeps Natural Prey Fragility active for the whole unfinished combat', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const feral = actor('a-feral', 'party', {
      tags: [race.combatTag!.id, ...(race.combatTags ?? [])],
      actions: [],
      level: 1,
    });
    const attack: CombatAction = {
      ...strike,
      id: 'test:feral-natural-prey-duration',
      damage: { ...strike.damage!, amount: 1, properties: ['mass-strength'] },
    };
    const attacker = actor('z-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
      level: 1,
    });
    let result = advanceCombat(
      createCombatState('feral-natural-prey-duration', [feral, attacker], 67, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    result.actors.find(({ id }) => id === 'z-attacker')!.actions = [];
    result = advanceCombat(result, 1_000);

    expect(result.winner).toBeUndefined();
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:fragile',
        potency: 7,
        persistent: true,
        combatOnly: true,
      }),
    );
  });

  it('skips malformed entries in reusable multiple self-effect operations', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const sourceTag = content.enemyTags.get(race.combatTag!.id)!;
    const multipleStatusPayload = {
      type: 'on_self_effects' as const,
      value: [
        null,
        'ignored',
        {},
        { id: undefined },
        { id: 'core:terror', category: 'control', potency: 1, counter: 1 },
      ],
    };
    const malformedListTag: EnemyTagDefinition = {
      ...sourceTag,
      eventsObserved: ['damage.received', 'damage.dealt', 'action.used'],
      modifiers: (['damage.received', 'damage.dealt', 'action.used'] as const).flatMap((event) =>
        (event === 'action.used'
          ? [[], multipleStatusPayload.value]
          : [multipleStatusPayload.value]
        ).map((statuses, index) => ({
          ...sourceTag.modifiers[0]!,
          id: `test:multiple-self-effects:${event}:${index}`,
          event,
          conditions: [],
          interactionId: `test:multiple-self-effects:${event}:${index}`,
          effect: { type: 'on_self_effects' as const, value: statuses },
        })),
      ),
    };
    const tagRegistry = loadTagRegistry([
      ...[...content.enemyTags.values()].filter(({ id }) => id !== sourceTag.id),
      malformedListTag,
    ]);
    const selfSupport: CombatAction = { ...strike, id: 'test:multiple-self-effects-action' };
    const feral = actor('a-feral', 'party', {
      tags: [malformedListTag.id],
      actions: [selfSupport],
      actionPriority: [selfSupport.id],
      level: 1,
    });
    const attack: CombatAction = { ...strike, id: 'test:multiple-self-effects-hit' };
    const attacker = actor('z-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
      level: 1,
    });
    const state = createCombatState(
      'feral-malformed-self-effects',
      [feral, attacker],
      66,
      {},
      tagRegistry,
    );
    state.statusRegistry = undefined;
    const result = advanceCombat(state, 0);

    expect(result.log).toContainEqual(
      expect.objectContaining({ actorId: 'a-feral', actionId: selfSupport.id }),
    );
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:terror', potency: 1 }),
    );
  });

  it('cleans combat-only effects from combat states that already have a winner', () => {
    const finished = createCombatState(
      'feral-natural-prey-pre-finished',
      [
        actor('a-feral', 'party', {
          hp: { current: 0, maximum: 100 },
          effects: [
            {
              id: 'core:fragile',
              category: 'debuff',
              potency: 7,
              persistent: true,
              combatOnly: true,
            },
          ],
        }),
        actor('z-attacker', 'enemy'),
      ],
      64,
    );
    const result = advanceCombat(finished, 0);

    expect(result.winner).toBe('enemy');
    expect(result.actors.find(({ id }) => id === 'a-feral')?.effects).toEqual([]);
  });

  it('applies the selected Feral social penalty to each attack using living companions', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const tags = [...(race.combatTags ?? []), race.combatTag!.id];
    const attack: CombatAction = { ...strike, id: 'test:feral-social-attack' };
    const combat = (
      mode: 'pack_need' | 'solitary_habit',
      companionIds: string[],
      intimateCompanionIds: string[] = [],
    ) => {
      const feral = actor('a-feral', 'party', {
        tags,
        feralSocialMode: mode,
        feralIntimateCompanionIds: intimateCompanionIds,
        actions: [attack],
        actionPriority: [attack.id],
      });
      const companions = companionIds.map((id) => actor(id, 'party', { actions: [] }));
      const state = createCombatState(
        `feral-social:${mode}:${companionIds.join(',')}`,
        [feral, ...companions, actor('z-target', 'enemy', { actions: [] })],
        87,
        {},
        [...content.enemyTags.values()],
      );
      return advanceCombat(state, 0).actors.find(({ id }) => id === feral.id)!;
    };

    const isolated = combat('pack_need', []);
    expect(isolated.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:fragile', potency: 2, counter: 1 }),
        expect.objectContaining({ id: 'core:attack-reduction', potency: 2, counter: 1 }),
      ]),
    );
    expect(combat('pack_need', ['b-companion']).effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
    expect(
      combat('solitary_habit', ['b-intimate', 'c-companion'], ['b-intimate']).effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:fragile' }));
    expect(
      combat('solitary_habit', ['b-intimate', 'c-companion', 'd-companion'], ['b-intimate'])
        .effects,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:fragile', potency: 2, counter: 1 }),
        expect.objectContaining({ id: 'core:attack-reduction', potency: 2, counter: 1 }),
      ]),
    );
  });

  it('shares automatic target focus only with nearby Ferals configured for the same animal', () => {
    const content = loadOfficialContent();
    const race = content.races.get('feral')!;
    const attack: CombatAction = { ...strike, id: 'test:feral-shared-focus', target: 'enemy' };
    const selectedTarget = (friendGroup: string) => {
      const tags = [...(race.combatTags ?? []), race.combatTag!.id];
      const feral = actor('a-feral', 'party', {
        tags,
        level: 1,
        feralAnimalGroup: 'gray wolf',
        actions: [attack],
        actionPriority: [attack.id],
        position: { x: 0, y: 0 },
      });
      const friend = actor('b-feral-friend', 'party', {
        tags,
        level: 10,
        feralAnimalGroup: friendGroup,
        lastTargetId: 'y-target',
        actions: [],
        position: { x: 1, y: 0 },
      });
      const result = advanceCombat(
        createCombatState(
          `feral-shared-focus:${friendGroup}`,
          [
            feral,
            friend,
            actor('x-target', 'enemy', { actions: [] }),
            actor('y-target', 'enemy', { actions: [] }),
          ],
          88,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      return result.log.find(
        ({ actorId, actionId }) => actorId === feral.id && actionId === attack.id,
      )?.targetId;
    };

    expect(selectedTarget('gray wolf')).toBe('y-target');
    expect(selectedTarget('fox')).toBe('x-target');
  });

  it('ignores shared focus group paths that resolve to an empty actor value', () => {
    const tag: EnemyTagDefinition = {
      id: 'test:missing-focus-group',
      category: 'behavior',
      name: 'Missing focus group',
      description: 'A reusable group path is absent from the actor.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['targeting.check'],
      modifiers: [
        {
          id: 'missing-focus-group',
          event: 'targeting.check',
          conditions: [],
          interactionId: 'test:missing-focus-group',
          potency: 1,
          priority: 1,
          effect: {
            type: 'targeting_modifier',
            value: {
              shareTargetFocus: {
                allyGroupPath: 'feralAnimalGroup',
                range: 1,
                leader: 'highest_level',
              },
            },
          },
        },
      ],
      interactions: [{ id: 'test:missing-focus-group', counterplay: 'Set a group value.' }],
      requirements: [],
      properties: [],
    };
    const attack: CombatAction = { ...strike, id: 'test:missing-focus-group-attack' };
    const result = advanceCombat(
      createCombatState(
        'missing-focus-group',
        [
          actor('a-no-group', 'party', {
            tags: [tag.id],
            actions: [attack],
            actionPriority: [attack.id],
          }),
          actor('x-target', 'enemy', { actions: [] }),
          actor('y-target', 'enemy', { actions: [] }),
        ],
        914,
        {},
        [tag],
      ),
      0,
    );

    expect(result.log.find(({ actorId }) => actorId === 'a-no-group')?.targetId).toBe('x-target');
  });

  it('shares target focus through a declarative ally group path', () => {
    const tag: EnemyTagDefinition = {
      id: 'test:shared-focus-group',
      category: 'behavior',
      name: 'Shared focus group',
      description: 'Shares a target with actors that expose the same group path.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['targeting.check'],
      modifiers: [
        {
          id: 'shared-focus-group',
          event: 'targeting.check',
          conditions: [],
          interactionId: 'test:shared-focus-group',
          potency: 1,
          priority: 1,
          effect: {
            type: 'targeting_modifier',
            value: {
              shareTargetFocus: {
                allyGroupPath: 'feralAnimalGroup',
                range: 1,
                leader: 'highest_level',
              },
            },
          },
        },
      ],
      interactions: [{ id: 'test:shared-focus-group', counterplay: 'Change the group value.' }],
      requirements: [],
      properties: ['test'],
    };
    const attack: CombatAction = { ...strike, id: 'test:shared-focus-group-attack' };
    const actorWithGroup = actor('a-group-member', 'party', {
      tags: [tag.id],
      level: 0,
      feralAnimalGroup: 'gray wolf',
      actions: [attack],
      actionPriority: [attack.id],
      position: { x: 0, y: 0 },
    });
    const leader = actor('b-group-leader', 'party', {
      tags: [tag.id],
      feralAnimalGroup: 'gray wolf',
      lastTargetId: 'y-target',
      actions: [],
      position: { x: 1, y: 0 },
    });
    const secondLeader = actor('c-group-leader', 'party', {
      tags: [tag.id],
      feralAnimalGroup: 'gray wolf',
      lastTargetId: 'z-target',
      actions: [],
      position: { x: 1, y: 0 },
    });
    const result = advanceCombat(
      createCombatState(
        'shared-focus-group-path',
        [
          actorWithGroup,
          leader,
          secondLeader,
          actor('x-target', 'enemy', { actions: [] }),
          actor('y-target', 'enemy', { actions: [] }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        915,
        {},
        [tag],
      ),
      0,
    );

    expect(
      result.log.find(
        ({ actorId, actionId }) => actorId === actorWithGroup.id && actionId === attack.id,
      )?.targetId,
    ).toBe('y-target');
  });

  it.each([
    ['eq true', 'eq', 'actor.id', 'hero', { actor: { id: 'hero' } }, true],
    ['eq false', 'eq', 'actor.id', 'enemy', { actor: { id: 'hero' } }, false],
    ['neq true', 'neq', 'actor.id', 'enemy', { actor: { id: 'hero' } }, true],
    ['neq false', 'neq', 'actor.id', 'hero', { actor: { id: 'hero' } }, false],
    [
      'eq_field true',
      'eq_field',
      'actor.id',
      'target.id',
      { actor: { id: 'hero' }, target: { id: 'hero' } },
      true,
    ],
    [
      'eq_field false',
      'eq_field',
      'actor.id',
      'target.id',
      { actor: { id: 'hero' }, target: { id: 'enemy' } },
      false,
    ],
    ['includes true', 'includes', 'actor.tags', 'fire', { actor: { tags: ['fire'] } }, true],
    ['includes false', 'includes', 'actor.tags', 'water', { actor: { tags: ['fire'] } }, false],
    ['includes non-array', 'includes', 'actor.tags', 'fire', { actor: { tags: 'fire' } }, false],
    [
      'includes_id true',
      'includes_id',
      'actor.effects',
      'core:burn',
      { actor: { effects: [null, 'x', {}, { id: 'core:burn' }] } },
      true,
    ],
    [
      'includes_id false',
      'includes_id',
      'actor.effects',
      'core:burn',
      { actor: { effects: [null, 'x', {}, { id: 'core:poison' }] } },
      false,
    ],
    [
      'includes_id non-array',
      'includes_id',
      'actor.effects',
      'core:burn',
      { actor: { effects: null } },
      false,
    ],
    [
      'not_includes_id true',
      'not_includes_id',
      'actor.effects',
      'core:burn',
      { actor: { effects: [{ id: 'core:poison' }] } },
      true,
    ],
    [
      'not_includes_id false',
      'not_includes_id',
      'actor.effects',
      'core:burn',
      { actor: { effects: [{ id: 'core:burn' }] } },
      false,
    ],
    [
      'not_includes_id non-array',
      'not_includes_id',
      'actor.effects',
      'core:burn',
      { actor: { effects: undefined } },
      true,
    ],
    [
      'not_includes true',
      'not_includes',
      'actor.tags',
      'water',
      { actor: { tags: ['fire'] } },
      true,
    ],
    [
      'not_includes false',
      'not_includes',
      'actor.tags',
      'fire',
      { actor: { tags: ['fire'] } },
      false,
    ],
    [
      'not_includes non-array',
      'not_includes',
      'actor.tags',
      'fire',
      { actor: { tags: null } },
      true,
    ],
    [
      'includes_any true',
      'includes_any',
      'actor.tags',
      ['air', 'fire'],
      { actor: { tags: ['fire'] } },
      true,
    ],
    [
      'includes_any false',
      'includes_any',
      'actor.tags',
      ['air', 'water'],
      { actor: { tags: ['fire'] } },
      false,
    ],
    [
      'includes_any wrong actual type',
      'includes_any',
      'actor.tags',
      ['fire'],
      { actor: { tags: 'fire' } },
      false,
    ],
    [
      'includes_any wrong value type',
      'includes_any',
      'actor.tags',
      'fire',
      { actor: { tags: ['fire'] } },
      false,
    ],
    [
      'not_includes_any true',
      'not_includes_any',
      'actor.tags',
      ['air', 'water'],
      { actor: { tags: ['fire'] } },
      true,
    ],
    [
      'not_includes_any false',
      'not_includes_any',
      'actor.tags',
      ['fire'],
      { actor: { tags: ['fire'] } },
      false,
    ],
    [
      'not_includes_any wrong actual type',
      'not_includes_any',
      'actor.tags',
      ['fire'],
      { actor: { tags: null } },
      true,
    ],
    [
      'not_includes_any wrong value type',
      'not_includes_any',
      'actor.tags',
      'fire',
      { actor: { tags: ['fire'] } },
      true,
    ],
    ['truthy true', 'truthy', 'actor.revealed', true, { actor: { revealed: true } }, true],
    ['truthy false', 'truthy', 'actor.revealed', true, { actor: { revealed: false } }, false],
    ['not_truthy true', 'not_truthy', 'actor.revealed', true, { actor: { revealed: false } }, true],
    [
      'not_truthy false',
      'not_truthy',
      'actor.revealed',
      true,
      { actor: { revealed: true } },
      false,
    ],
    ['lt true', 'lt', 'target.hpRatio', 0.5, { target: { hpRatio: 0.25 } }, true],
    ['lt false', 'lt', 'target.hpRatio', 0.5, { target: { hpRatio: 0.75 } }, false],
    ['lt non-number', 'lt', 'target.hpRatio', 0.5, { target: { hpRatio: '0.25' } }, false],
    ['lte true', 'lte', 'target.hpRatio', 0.5, { target: { hpRatio: 0.5 } }, true],
    ['lte false', 'lte', 'target.hpRatio', 0.5, { target: { hpRatio: 0.75 } }, false],
    ['gt true', 'gt', 'actor.actionsTaken', 0, { actor: { actionsTaken: 1 } }, true],
    ['gt false', 'gt', 'actor.actionsTaken', 0, { actor: { actionsTaken: 0 } }, false],
    ['gte true', 'gte', 'actor.actionsTaken', 1, { actor: { actionsTaken: 1 } }, true],
    ['gte false', 'gte', 'actor.actionsTaken', 1, { actor: { actionsTaken: 0 } }, false],
    [
      'lt_field true',
      'lt_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 2 }, defender: { energyPower: 3 } },
      true,
    ],
    [
      'lt_field false',
      'lt_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 3 }, defender: { energyPower: 3 } },
      false,
    ],
    [
      'lte_field true',
      'lte_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 3 }, defender: { energyPower: 3 } },
      true,
    ],
    [
      'lte_field false',
      'lte_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 4 }, defender: { energyPower: 3 } },
      false,
    ],
    [
      'gt_field true',
      'gt_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 4 }, defender: { energyPower: 3 } },
      true,
    ],
    [
      'gt_field false',
      'gt_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 3 }, defender: { energyPower: 3 } },
      false,
    ],
    [
      'gte_field true',
      'gte_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 3 }, defender: { energyPower: 3 } },
      true,
    ],
    [
      'gte_field false',
      'gte_field',
      'damage.amount',
      'defender.energyPower',
      { damage: { amount: 2 }, defender: { energyPower: 3 } },
      false,
    ],
    ['missing nested path', 'truthy', 'target.missing.value', true, { target: {} }, false],
    [
      'eq_any matches one declared value',
      'eq_any',
      'status.id',
      ['core:burn', 'core:confusion'],
      { status: { id: 'core:confusion' } },
      true,
    ],
    [
      'eq_any rejects unmatched values',
      'eq_any',
      'status.id',
      ['core:burn', 'core:confusion'],
      { status: { id: 'core:taunt' } },
      false,
    ],
    [
      'eq_any rejects a scalar comparison value',
      'eq_any',
      'status.id',
      'core:burn',
      { status: { id: 'core:burn' } },
      false,
    ],
  ] as Array<
    [
      string,
      CombatPolicyCondition['operator'],
      string,
      CombatPolicyCondition['value'],
      unknown,
      boolean,
    ]
  >)(
    'evaluates declarative policy condition: %s',
    (_name, operator, path, value, context, expected) => {
      expect(comparePolicyCondition({ operator, path, value }, context)).toBe(expected);
    },
  );

  it('uses an empty dynamic field path when a policy condition omits its comparison field', () => {
    expect(
      comparePolicyCondition(
        { operator: 'eq_field', path: 'missing' } as unknown as CombatPolicyCondition,
        {},
      ),
    ).toBe(true);
    for (const operator of ['lt_field', 'lte_field', 'gt_field', 'gte_field'] as const) {
      expect(
        comparePolicyCondition({ operator, path: 'value' } as unknown as CombatPolicyCondition, {
          value: 1,
        }),
      ).toBe(false);
    }
  });

  it('matches declarative policy conditions against status categories', () => {
    const condition = {
      operator: 'includes_category',
      path: 'target.effects',
      value: ['buff', 'energy-buff'],
    } as unknown as CombatPolicyCondition;

    expect(
      comparePolicyCondition(condition, {
        target: { effects: [{ category: 'debuff' }, { category: 'energy-buff' }] },
      }),
    ).toBe(true);
    expect(
      comparePolicyCondition(condition, { target: { effects: [{ category: 'debuff' }] } }),
    ).toBe(false);
    expect(comparePolicyCondition(condition, { target: { effects: { category: 'buff' } } })).toBe(
      false,
    );
    expect(
      comparePolicyCondition({ ...condition, value: 'buff' } as unknown as CombatPolicyCondition, {
        target: { effects: [{ category: 'buff' }] },
      }),
    ).toBe(true);
  });

  it('reads a named status potency from an array path for numeric policy conditions', () => {
    const condition = {
      operator: 'gte',
      path: 'target.effects.race:doll-puppet-strings.potency',
      value: 10,
    } as const;

    expect(
      comparePolicyCondition(condition, {
        target: {
          effects: [{ id: 'race:doll-puppet-strings', potency: 10 }],
        },
      }),
    ).toBe(true);
    expect(
      comparePolicyCondition(condition, {
        target: {
          effects: [{ id: 'race:doll-puppet-strings', potency: 9 }],
        },
      }),
    ).toBe(false);
  });

  it('supports numeric offsets in comparisons between dynamic fields', () => {
    const levelGap = {
      operator: 'gte_field',
      path: 'actor.level',
      value: 'target.level',
      offset: 50,
    } as const;

    expect(comparePolicyCondition(levelGap, { actor: { level: 51 }, target: { level: 1 } })).toBe(
      true,
    );
    expect(comparePolicyCondition(levelGap, { actor: { level: 50 }, target: { level: 1 } })).toBe(
      false,
    );
    expect(
      comparePolicyCondition(
        { operator: 'gte_field', path: 'actor.level', value: 'target.level' },
        { actor: { level: 1 }, target: { level: 1 } },
      ),
    ).toBe(true);
    expect(
      comparePolicyCondition(levelGap, { actor: { level: 100 }, target: { level: undefined } }),
    ).toBe(false);
  });

  it('checks whether a dynamic value appears in another dynamic list', () => {
    const condition = {
      operator: 'includes_field',
      path: 'actor.knownTrueNames',
      value: 'target.trueName',
    } as unknown as CombatPolicyCondition;

    expect(
      comparePolicyCondition(condition, {
        actor: { knownTrueNames: ['tsukiko', 'sora'] },
        target: { trueName: 'sora' },
      }),
    ).toBe(true);
    expect(
      comparePolicyCondition(condition, {
        actor: { knownTrueNames: ['tsukiko'] },
        target: { trueName: 'sora' },
      }),
    ).toBe(false);
    expect(
      comparePolicyCondition(condition, {
        actor: { knownTrueNames: 'sora' },
        target: { trueName: 'sora' },
      }),
    ).toBe(false);
    expect(
      comparePolicyCondition(condition, {
        actor: { knownTrueNames: ['sora'] },
        target: {},
      }),
    ).toBe(false);
    expect(
      comparePolicyCondition(
        { ...condition, value: undefined } as unknown as CombatPolicyCondition,
        {
          actor: { knownTrueNames: ['sora'] },
          target: { trueName: 'sora' },
        },
      ),
    ).toBe(false);
  });

  it('keeps class and race source ordering when equal statuses are normalized', () => {
    const state = createCombatState(
      'status-source-order',
      [
        actor('hero', 'party', {
          effects: [
            {
              id: 'core:source-order',
              category: 'buff',
              potency: 2,
              source: { kind: 'ability', id: 'ability:source-order' },
            },
            {
              id: 'core:source-order',
              category: 'buff',
              potency: 2,
              source: { kind: 'class', id: 'class:source-order' },
            },
            {
              id: 'core:source-order',
              category: 'buff',
              potency: 2,
              source: { kind: 'race', id: 'race:source-order' },
            },
          ],
        }),
        actor('enemy', 'enemy', { actions: [] }),
      ],
      7,
    );

    expect(state.actors[0]?.effects).toHaveLength(1);
    expect(state.actors[0]?.effects[0]?.source).toEqual({
      kind: 'ability',
      id: 'ability:source-order',
    });
  });

  it('applies combat-start statuses to self, allies, enemies, and everyone', () => {
    const tag = {
      id: 'mod:combat-start-targets',
      category: 'behavior' as const,
      name: 'Combat start targets',
      description: 'Applies a distinct status to each supported target group.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['combat.start'],
      interactions: [],
      requirements: [],
      properties: [],
      modifiers: (['self', 'allies', 'enemies', 'all'] as const).map((target) => ({
        id: `start-${target}`,
        event: 'combat.start',
        conditions: [],
        interactionId: `start-${target}`,
        potency: 1,
        priority: 1,
        effect: {
          type: 'on_combat_start_effect' as const,
          value: {
            target,
            status: { id: `core:start-${target}`, category: 'buff', potency: 1, counter: 1 },
          },
        },
      })),
    };
    const tags = loadTagRegistry([tag]);
    const state = createCombatState(
      'combat-start-target-groups',
      [
        actor('a-leader', 'party', { tags: [tag.id], actions: [] }),
        actor('b-ally', 'party', { actions: [] }),
        actor('z-enemy', 'enemy', { actions: [] }),
      ],
      9,
      {},
      tags,
    );

    const effectsFor = (id: string) => state.actors.find((entry) => entry.id === id)?.effects;
    expect(effectsFor('a-leader')?.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['core:start-self', 'core:start-allies', 'core:start-all']),
    );
    expect(effectsFor('b-ally')?.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['core:start-allies', 'core:start-all']),
    );
    expect(effectsFor('z-enemy')?.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['core:start-enemies', 'core:start-all']),
    );
  });

  it('filters combat-start effects by declared target tags', () => {
    const content = loadOfficialContent();
    const dragonTags = content.races.get('dragon')!.combatTags ?? [];
    const battle = advanceCombat(
      createCombatState(
        'combat-start-target-tags',
        [
          actor('a-dragon', 'party', {
            tags: dragonTags,
            actions: [],
            tagUseCounts: { 'dragon-creature-lord-first-strike': 1 },
          }),
          actor('b-beast', 'enemy', {
            tags: ['base:beast'],
            actions: [strike],
            actionPriority: [strike.id],
          }),
          actor('c-other', 'enemy', { tags: ['base:arcane'], actions: [] }),
        ],
        23,
        {},
        [...content.enemyTags.values()],
      ),
      1,
    );

    expect(battle.actors.find(({ id }) => id === 'b-beast')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:attack-reduction',
        potency: 2,
        persistent: true,
        combatOnly: true,
      }),
    );
    expect(battle.actors.find(({ id }) => id === 'c-other')?.effects).toEqual([]);
    expect(battle.log.find(({ actorId }) => actorId === 'b-beast')).toMatchObject({
      damageInitial: 40,
      damageFinal: 15,
      hit: true,
    });
    const withoutCreatureLord = actor('a-dragon-without-creature-lord', 'party', {
      tags: dragonTags.filter((tag) => tag !== 'base:creature-lord'),
      actions: [],
    });
    const comparison = advanceCombat(
      createCombatState(
        'combat-start-target-tags-control',
        [
          withoutCreatureLord,
          actor('b-unweakened-beast', 'enemy', {
            tags: ['base:beast'],
            actions: [strike],
            actionPriority: [strike.id],
          }),
        ],
        23,
        {},
        [...content.enemyTags.values()],
      ),
      1,
    );
    expect(
      comparison.log.find(({ actorId }) => actorId === 'b-unweakened-beast')?.damageFinal,
    ).toBe(30);
  });

  it('lets a creature-lord cancel one successful bestial attack and terrorize its attacker', () => {
    const content = loadOfficialContent();
    const firstBeast = actor('a-first-beast', 'enemy', {
      tags: ['base:beast'],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const secondBeast = actor('b-second-beast', 'enemy', {
      tags: ['base:beast'],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const dragon = actor('z-dragon', 'party', {
      tags: content.races.get('dragon')!.combatTags ?? [],
      actions: [],
      actionPriority: [],
    });
    const battle = advanceCombat(
      createCombatState('creature-lord-reaction', [dragon, firstBeast, secondBeast], 31, {}, [
        ...content.enemyTags.values(),
      ]),
      1,
    );

    expect(
      battle.log.filter(({ actorId, evaded }) => actorId === firstBeast.id && evaded),
    ).toHaveLength(1);
    expect(battle.actors.find(({ id }) => id === firstBeast.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:terror', counter: 2 }),
    );
    expect(battle.actors.find(({ id }) => id === secondBeast.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:terror' }),
    );
  });

  it('applies forced-evasion statuses to either combatant and respects immunity', () => {
    const tag = reactionTag('mod:forced-evasion-status-targets', [
      reactionRule(
        'intercept-status-targets',
        'attack.hit',
        'forced_evasion',
        {
          effects: [
            {
              target: 'defender',
              status: { id: 'core:protection', category: 'buff', potency: 1, counter: 2 },
            },
            {
              target: 'attacker',
              status: { id: 'core:terror', category: 'control', potency: 0, counter: 2 },
            },
          ],
        },
        [],
        1,
      ),
    ]);
    const attacker = actor('a-status-immune-attacker', 'enemy', {
      actions: [strike],
      actionPriority: [strike.id],
      statusImmunities: ['core:terror'],
    });
    const defender = actor('z-intercepting-defender', 'party', {
      tags: [tag.id],
      actions: [],
      actionPriority: [],
    });
    const state = createCombatState(
      'forced-evasion-status-targets',
      [attacker, defender],
      37,
      {},
      loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
    );
    delete state.statusRegistry;
    const battle = advanceCombat(state, 1);

    expect(battle.log.find(({ actorId }) => actorId === attacker.id)).toMatchObject({
      evaded: true,
      damageFinal: 0,
    });
    expect(battle.actors.find(({ id }) => id === defender.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', counter: 1 }),
    );
    expect(battle.actors.find(({ id }) => id === attacker.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:terror' }),
    );
  });

  it('skips malformed, immune, duplicate, and dead-recipient combat-start status operations', () => {
    const tag = {
      id: 'mod:combat-start-guards',
      category: 'behavior',
      name: 'Combat start guards',
      description: '',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['combat.start'],
      interactions: [],
      requirements: [],
      properties: [],
      modifiers: [
        { id: 'unrelated', effect: { type: 'targeting_modifier', value: 'forced_target' } },
        { id: 'primitive', effect: { type: 'on_combat_start_effect', value: 'invalid' } },
        { id: 'null', effect: { type: 'on_combat_start_effect', value: null } },
        {
          id: 'missing-status',
          effect: { type: 'on_combat_start_effect', value: { target: 'all' } },
        },
        {
          id: 'immune',
          effect: {
            type: 'on_combat_start_effect',
            value: {
              target: 'all',
              status: { id: 'core:denied-at-start', category: 'buff', potency: 1, counter: 1 },
            },
          },
        },
        ...[1, 2].map((index) => ({
          id: `duplicate-${index}`,
          effect: {
            type: 'on_combat_start_effect',
            value: {
              target: 'all',
              status: { id: 'core:duplicate-at-start', category: 'buff', potency: 1, counter: 1 },
            },
          },
        })),
      ].map((modifier) => ({
        ...modifier,
        event: 'combat.start',
        conditions: [],
        interactionId: modifier.id,
        potency: 1,
        priority: 1,
      })),
    } as unknown as EnemyTagDefinition;
    const state = createCombatState(
      'combat-start-invalid-guards',
      [
        actor('a-guard', 'party', {
          tags: [tag.id],
          statusImmunities: ['core:denied-at-start'],
          actions: [],
        }),
        actor('b-fallen', 'party', { hp: { current: 0, maximum: 100 }, actions: [] }),
        actor('z-enemy', 'enemy', { actions: [] }),
      ],
      13,
      {},
      [tag],
    );

    expect(state.actors.find(({ id }) => id === 'a-guard')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:duplicate-at-start' }),
    );
    expect(state.actors.find(({ id }) => id === 'a-guard')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:denied-at-start' }),
    );
    expect(state.actors.find(({ id }) => id === 'b-fallen')?.effects).toEqual([]);
  });

  it('restores capped resources and applies status mechanics to self and their source', () => {
    const engineStatus = {
      id: 'core:resource-and-status-trigger',
      category: 'buff' as const,
      potency: 2,
      counter: 2,
      sourceActorId: 'z-source',
      mechanics: {
        durationUnit: 'turns' as const,
        operations: [
          {
            trigger: 'turn_end' as const,
            operation: 'resource_restore' as const,
            resource: 'mana',
            amountPerPotency: 2,
          },
          {
            trigger: 'turn_end' as const,
            operation: 'status_apply' as const,
            target: 'self' as const,
            status: { id: 'core:self-gift', category: 'buff', potency: 1, counter: 2 },
          },
          {
            trigger: 'turn_end' as const,
            operation: 'status_apply' as const,
            target: 'source' as const,
            status: { id: 'core:source-gift', category: 'buff', potency: 1, counter: 2 },
          },
        ],
      },
    };
    const holder = actor('a-holder', 'party', {
      energy: { mana: 1 },
      energyCapacity: { mana: 5 },
      effects: [engineStatus],
    });
    const state = createCombatState(
      'status-resource-and-application',
      [holder, actor('z-source', 'enemy', { actions: [] })],
      11,
    );
    delete state.statusRegistry;

    const first = advanceCombat(state, 0);
    expect(first.actors.find(({ id }) => id === holder.id)).toMatchObject({
      energy: { mana: 5 },
      effects: expect.arrayContaining([expect.objectContaining({ id: 'core:self-gift' })]),
    });
    expect(first.actors.find(({ id }) => id === 'z-source')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:source-gift' }),
    );
    expect(first.log.some((entry) => entry.resourceChanges.some(({ after }) => after === 5))).toBe(
      true,
    );

    const capped = advanceCombat(first, 1_000);
    expect(capped.actors.find(({ id }) => id === holder.id)?.energy.mana).toBe(5);
  });

  it('reapplies omitted and zero status values with repeat-category bonuses', () => {
    const action: CombatAction = {
      ...strike,
      id: 'test:repeat-zero-status',
      intervalMs: 500,
      effects: [
        { id: 'test:zero-debuff', category: 'debuff', potency: 0, counter: 0 },
        { id: 'test:omitted-debuff', category: 'debuff' },
      ],
    };
    const attacker = actor('attacker', 'party', {
      actions: [action],
      actionPriority: [action.id],
    });
    const defender = actor('defender', 'enemy', {
      actions: [],
      repeatStatusCategories: ['debuff'],
      repeatStatusPotencyMultiplier: 2,
      repeatStatusDurationMultiplier: 2,
    });

    const result = advanceCombat(
      createCombatState('repeat-zero-status', [attacker, defender], 61),
      500,
    );

    expect(result.actors.find(({ id }) => id === defender.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'test:zero-debuff', potency: 2, counter: 2 }),
        expect.objectContaining({ id: 'test:omitted-debuff', potency: 2, counter: 2 }),
      ]),
    );
  });

  it('sorts multiple racial charge costs and leaves an insufficient charge untouched', () => {
    const action: CombatAction = {
      ...strike,
      id: 'test:two-charge-costs',
      properties: ['requires-charge-4', 'requires-charge-10'],
    };
    const charge = (
      id: string,
      potency: number,
      costs?: Record<string, number>,
      properties = ['requires-charge-4', 'requires-charge-10'],
    ) => ({
      id,
      category: 'buff',
      potency,
      counter: 99,
      mechanics: {
        durationUnit: 'turns' as const,
        operations: [],
        actionRules: {
          grantsForProperties: properties,
          ...(costs ? { consumePotencyForProperties: costs } : {}),
        },
      },
    });
    const attacker = actor('attacker', 'party', {
      actions: [action],
      actionPriority: [action.id],
      tagUseCounts: {},
      tagUseAtActionCounts: {},
      effects: [
        charge('test:short-charge', 3, { 'requires-charge-4': 4, 'requires-charge-10': 10 }),
        charge('test:full-charge', 10, { 'requires-charge-4': 4, 'requires-charge-10': 10 }),
        charge('test:default-cost-charge', 1, undefined, ['requires-charge-4']),
      ],
    });
    const defender = actor('defender', 'enemy', { actions: [] });

    const result = advanceCombat(
      createCombatState('multiple-charge-costs', [attacker, defender], 67),
      0,
    );
    const finalAttacker = result.actors.find(({ id }) => id === attacker.id)!;

    expect(finalAttacker.effects.map(({ id }) => id)).toContain('test:short-charge');
    expect(finalAttacker.effects.map(({ id }) => id)).not.toContain('test:full-charge');
    expect(finalAttacker.effects.map(({ id }) => id)).not.toContain('test:default-cost-charge');
    expect(result.log[0]?.effectsApplied).toEqual(
      expect.arrayContaining([
        'charge-consumed:test:full-charge',
        'charge-consumed:test:default-cost-charge',
      ]),
    );
  });

  it('executes periodic damage formulas, nearby-status scaling, and action filters', () => {
    const statuses: CombatStatusDefinition[] = [
      {
        id: 'mod:elapsed-damage',
        payload: {
          system: 'status-effect',
          mechanics: {
            durationUnit: 'turns',
            operations: [
              {
                trigger: 'turn_end',
                operation: 'damage',
                formula: 'potency_per_elapsed_turn',
                channel: 'true',
              },
              {
                trigger: 'turn_end',
                operation: 'damage',
                formula: 'potency',
                channel: 'true',
              },
              {
                trigger: 'turn_end',
                operation: 'damage',
                formula: 'max_hp_percent_per_nearby_status',
                percentage: 10,
                nearbyStatusId: 'mod:marker',
                channel: 'true',
              },
              {
                trigger: 'turn_end',
                operation: 'damage',
                formula: 'max_hp_percent_per_potency_per_elapsed_turn',
                percentage: 5,
                channel: 'true',
              },
              {
                trigger: 'turn_end',
                operation: 'damage',
                formula: 'max_hp_percent_per_potency',
                percentage: 0,
                channel: 'true',
              },
            ],
          },
        },
      },
      {
        id: 'mod:filtered-damage',
        payload: {
          system: 'status-effect',
          mechanics: {
            operations: [
              {
                trigger: 'action_start',
                operation: 'damage',
                formula: 'potency',
                amountPerPotency: 100,
                channel: 'true',
                requiresResourceCost: true,
              },
              {
                trigger: 'action_start',
                operation: 'damage',
                formula: 'potency',
                amountPerPotency: 100,
                channel: 'true',
                actionKinds: ['magic'],
              },
            ],
          },
        },
      },
    ];
    const target = actor('a-target', 'party', {
      hp: { current: 1_000, maximum: 1_000 },
      effects: [
        { id: 'mod:elapsed-damage', category: 'dot', potency: 2, counter: 3 },
        { id: 'mod:filtered-damage', category: 'dot', potency: 1, counter: 3 },
        { id: 'mod:marker', category: 'buff', potency: 1, counter: 3 },
      ],
    });
    const neighbor = actor('b-neighbor', 'party', {
      actions: [],
      position: { x: 1, y: 0 },
      effects: [{ id: 'mod:marker', category: 'buff', potency: 1, counter: 3 }],
    });
    const enemy = actor('z-enemy', 'enemy', { actions: [] });
    const state = createCombatState(
      'periodic-formulas-and-action-filters',
      [target, neighbor, enemy],
      97,
      {},
      undefined,
      statuses,
    );

    const firstTurn = advanceCombat(state, 0);
    const secondTurn = advanceCombat(firstTurn, 1_000);
    const periodicDamage = secondTurn.log
      .filter((entry) => entry.actionId === 'status:mod:elapsed-damage')
      .map((entry) => entry.damageFinal);

    expect(periodicDamage).toEqual([2, 2, 400, 100, 4, 2, 400, 200]);
    expect(secondTurn.log.some((entry) => entry.actionId === 'status:mod:filtered-damage')).toBe(
      false,
    );
  });

  it.each(['physical', 'magical'] as const)(
    'applies universal Sem Afinidade reduction to %s damage',
    (channel) => {
      const action: CombatAction = {
        ...strike,
        id: `test:${channel}-damage`,
        damage: { ...strike.damage!, channel },
      };
      const state = createCombatState(
        `universal-reduction:${channel}`,
        [
          actor('attacker', 'party', { actions: [action], actionPriority: [action.id] }),
          actor('defender', 'enemy', { actions: [], damageReduction: 0.2 }),
        ],
        4,
      );
      const resolved = advanceCombat(state, 0);
      expect(resolved.log.find((entry) => entry.actorId === 'attacker')).toMatchObject({
        damageInitial: 40,
        damageFinal: 32,
        modifiers: expect.arrayContaining([
          expect.objectContaining({ id: 'universal-damage-reduction', value: 0.2 }),
        ]),
      });
    },
  );

  it('lets true damage bypass every defensive status and mitigation layer', () => {
    const immunity = {
      id: 'test:true-damage-immunity',
      category: 'affinity' as const,
      name: 'Damage immunity',
      description: 'Blocks ordinary incoming damage.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['damage.incoming'],
      modifiers: [
        {
          id: 'test:true-damage-immunity:rule',
          event: 'damage.incoming',
          conditions: [],
          interactionId: 'test:true-damage-immunity',
          potency: 1,
          priority: 1,
          effect: { type: 'damage_multiplier', value: 0 },
        },
      ],
      interactions: [{ id: 'test:true-damage-immunity', counterplay: 'True damage.' }],
      requirements: [],
      properties: [],
    };
    const tags = loadTagRegistry([immunity]);
    const trueStrike: CombatAction = {
      ...strike,
      id: 'test:true-damage',
      damage: { ...strike.damage!, channel: 'true', subtype: undefined },
    };
    const result = advanceCombat(
      createCombatState(
        'true-damage-bypasses-defenses',
        [
          actor('attacker', 'party', {
            actions: [trueStrike],
            actionPriority: [trueStrike.id],
          }),
          actor('defender', 'enemy', {
            tags: [immunity.id],
            mitigation: { physical: 0.75, magical: 0.75 },
            damageReduction: 0.9,
            effects: [
              {
                id: 'core:protection',
                category: 'buff',
                potency: 5,
                counter: 3,
                damageMultiplier: 0,
              },
            ],
          }),
        ],
        4,
        {},
        tags,
      ),
      0,
    );

    expect(result.log.find((entry) => entry.actorId === 'attacker')).toMatchObject({
      damageInitial: 40,
      damageFinal: 40,
      modifiers: [],
      tagInteractions: [],
    });
  });

  it('spends a configured revival charge only when lethal damage starts above its HP threshold', () => {
    const lethal: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 100 },
    };
    const revivalState = createCombatState(
      'universal-revival',
      [
        actor('killer', 'party', { actions: [lethal], actionPriority: [lethal.id] }),
        actor('hearts', 'enemy', {
          hp: { current: 60, maximum: 100 },
          revivalCharges: 2,
          revivalThresholdRatio: 0.5,
          actions: [],
        }),
      ],
      43,
    );
    delete revivalState.statusRegistry;
    const revived = advanceCombat(revivalState, 0);
    expect(revived.actors.find(({ id }) => id === 'hearts')).toMatchObject({
      hp: { current: 1, maximum: 100 },
      revivalCharges: 1,
      state: 'alive',
      effects: [
        expect.objectContaining({ id: 'core:shield', potency: 10, counter: 1 }),
        expect.objectContaining({ id: 'core:protection', potency: 4, counter: 1 }),
      ],
    });

    const finished = advanceCombat(revived, 1_000);
    expect(finished.actors.find(({ id }) => id === 'hearts')).toMatchObject({
      hp: { current: 0, maximum: 100 },
      revivalCharges: 1,
      state: 'dead',
    });
  });

  it('applies declarative exhaustion statuses after the final racial revival charge', () => {
    const content = loadOfficialContent();
    const lethal: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 100 },
    };
    const exhaustionEffects: AppliedCombatEffect[] = [
      {
        id: 'core:painful-wounds',
        category: 'debuff',
        potency: 5,
        counter: 1,
        persistent: true,
        combatOnly: true,
      },
      {
        id: 'core:fragile',
        category: 'debuff',
        potency: 5,
        counter: 1,
        persistent: true,
        combatOnly: true,
      },
    ];
    const hearts = Object.assign(
      actor('hearts', 'enemy', {
        hp: { current: 60, maximum: 100 },
        revivalCharges: 1,
        revivalThresholdRatio: 0.5,
        actions: [],
      }),
      { revivalExhaustionEffects: exhaustionEffects },
    );
    const state = createCombatState(
      'final-racial-revival-exhaustion',
      [actor('killer', 'party', { actions: [lethal], actionPriority: [lethal.id] }), hearts],
      44,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()],
    );
    delete state.statusRegistry;

    const revived = advanceCombat(state, 0);
    const finalHearts = revived.actors.find(({ id }) => id === 'hearts')!;
    expect(finalHearts).toMatchObject({
      hp: { current: 1, maximum: 100 },
      revivalCharges: 0,
      state: 'alive',
      effects: expect.arrayContaining([
        expect.objectContaining({
          id: 'core:painful-wounds',
          potency: 5,
          persistent: true,
          combatOnly: true,
          counter: 0,
        }),
        expect.objectContaining({
          id: 'core:fragile',
          potency: 5,
          persistent: true,
          combatOnly: true,
          counter: 0,
        }),
      ]),
    });
    expect(revived.log.find(({ actorId }) => actorId === 'killer')?.effectsApplied).toEqual(
      expect.arrayContaining(['core:painful-wounds', 'core:fragile']),
    );

    const finished = advanceCombat(revived, 10_000);
    expect(finished.winner).toBe('party');
    const finishedEffects = finished.actors.find(({ id }) => id === 'hearts')?.effects;
    expect(finishedEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:painful-wounds' })]),
    );
    expect(finishedEffects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:fragile' })]),
    );
  });

  it('honors status immunity while applying racial revival exhaustion effects', () => {
    const content = loadOfficialContent();
    const lethal: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 100 },
    };
    const hearts = Object.assign(
      actor('immune-hearts', 'enemy', {
        hp: { current: 60, maximum: 100 },
        revivalCharges: 1,
        revivalThresholdRatio: 0.5,
        statusImmunities: ['core:fragile'],
        actions: [],
      }),
      {
        revivalExhaustionEffects: [
          {
            id: 'core:painful-wounds',
            category: 'debuff',
            potency: 5,
            counter: 1,
            persistent: true,
            combatOnly: true,
          },
          {
            id: 'core:fragile',
            category: 'debuff',
            potency: 5,
            counter: 1,
            persistent: true,
            combatOnly: true,
          },
        ] satisfies AppliedCombatEffect[],
      },
    );
    const result = advanceCombat(
      createCombatState(
        'racial-revival-exhaustion-immunity',
        [actor('killer', 'party', { actions: [lethal], actionPriority: [lethal.id] }), hearts],
        45,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'immune-hearts')?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:painful-wounds', potency: 5 })]),
    );
    expect(result.actors.find(({ id }) => id === 'immune-hearts')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:fragile' })]),
    );
  });

  it('preserves a stronger existing exhaustion status from another source', () => {
    const content = loadOfficialContent();
    const lethal: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 100 },
    };
    const hearts = Object.assign(
      actor('stronger-hearts', 'enemy', {
        hp: { current: 60, maximum: 100 },
        revivalCharges: 1,
        revivalThresholdRatio: 0.5,
        effects: [
          {
            id: 'core:fragile',
            category: 'debuff',
            potency: 6,
            counter: 3,
            source: { kind: 'item', id: 'item:stronger-fragile' },
          },
        ],
        actions: [],
      }),
      {
        revivalExhaustionEffects: [
          {
            id: 'core:fragile',
            category: 'debuff',
            potency: 5,
            counter: 1,
            persistent: true,
            combatOnly: true,
          },
        ] satisfies AppliedCombatEffect[],
      },
    );
    const result = advanceCombat(
      createCombatState(
        'racial-revival-exhaustion-preserves-potency',
        [actor('killer', 'party', { actions: [lethal], actionPriority: [lethal.id] }), hearts],
        47,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'stronger-hearts')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'core:fragile',
          potency: 6,
          source: { kind: 'item', id: 'item:stronger-fragile' },
        }),
      ]),
    );
    expect(result.log.find(({ actorId }) => actorId === 'killer')?.effectsApplied).not.toContain(
      'core:fragile',
    );
  });

  it('waits for the final racial revival charge before applying exhaustion effects', () => {
    const content = loadOfficialContent();
    const lethal: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 100 },
    };
    const hearts = Object.assign(
      actor('hearts', 'enemy', {
        hp: { current: 60, maximum: 100 },
        revivalCharges: 2,
        revivalThresholdRatio: 0.5,
        actions: [],
      }),
      {
        revivalExhaustionEffects: [
          {
            id: 'core:painful-wounds',
            category: 'debuff',
            potency: 5,
            counter: 1,
            persistent: true,
            combatOnly: true,
          },
        ] satisfies AppliedCombatEffect[],
      },
    );
    const result = advanceCombat(
      createCombatState(
        'racial-revival-exhaustion-before-final-heart',
        [actor('killer', 'party', { actions: [lethal], actionPriority: [lethal.id] }), hearts],
        46,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'hearts')).toMatchObject({
      revivalCharges: 1,
      effects: expect.not.arrayContaining([expect.objectContaining({ id: 'core:painful-wounds' })]),
    });
  });

  it.each([
    {
      label: 'racial revival charge',
      overrides: { revivalCharges: 1, revivalThresholdRatio: 0.5 },
      expectedField: 'revivalCharges',
      expectedValue: 1,
    },
    {
      label: 'soul anchor',
      overrides: { soulAnchorAvailable: true },
      expectedField: 'soulAnchorAvailable',
      expectedValue: true,
    },
  ])(
    'blocks $label for a soulless target',
    ({ label, overrides, expectedField, expectedValue }) => {
      const content = loadOfficialContent();
      const lethalStrike: CombatAction = {
        ...strike,
        damage: { ...strike.damage!, amount: 200 },
      };
      const attacker = actor('a-attacker', 'party', { actions: [lethalStrike] });
      const vampire = actor('z-vampire', 'enemy', {
        tags: ['base:soulless'],
        actions: [],
        hp: { current: 80, maximum: 100 },
        ...overrides,
      });
      const result = advanceCombat(
        createCombatState(`soulless-${label.replaceAll(' ', '-')}`, [attacker, vampire], 701, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );
      const target = result.actors.find((entry) => entry.id === 'z-vampire')!;

      expect(target).toMatchObject({
        state: 'dead',
        hp: { current: 0 },
        [expectedField]: expectedValue,
      });
      expect(result.log[0]?.tagInteractions).toContainEqual(
        expect.objectContaining({
          tagId: 'base:soulless',
          interactionId: 'revival:forbidden',
        }),
      );
    },
  );

  it('defaults omitted and zero status counters and potency to one', () => {
    const state = createCombatState(
      'status-defaults',
      [
        actor('hero', 'party', {
          effects: [
            { id: 'core:zero-status', category: 'debuff', potency: 0, counter: 0 },
            { id: 'core:omitted-status', category: 'buff' },
          ],
        }),
        actor('enemy', 'enemy'),
      ],
      5,
    );

    expect(state.actors[0]?.effects).toEqual([
      expect.objectContaining({ potency: 1, counter: 1, expiresAt: 1_000 }),
      expect.objectContaining({ potency: 1, counter: 1, expiresAt: 1_000 }),
    ]);
  });

  it('keeps the strongest duplicate status and resolves equal potency by source priority', () => {
    const duplicate = (
      potency: number,
      source: NonNullable<CombatActor['effects'][number]['source']>,
    ) => ({ id: 'mod:duplicate', category: 'buff', potency, counter: 2, source });
    const state = createCombatState(
      'duplicate-status-priority',
      [
        actor('hero', 'party', {
          effects: [
            duplicate(3, { kind: 'race', id: 'race:one' }),
            duplicate(2, { kind: 'item', id: 'item:weak' }),
            duplicate(3, { kind: 'race', id: 'race:equal' }),
            duplicate(3, { kind: 'item', id: 'item:strong' }),
          ],
        }),
        actor('enemy', 'enemy'),
      ],
      73,
    );
    const effects = state.actors.find(({ id }) => id === 'hero')?.effects;
    expect(effects).toEqual([
      expect.objectContaining({
        id: 'mod:duplicate',
        potency: 3,
        source: { kind: 'item', id: 'item:strong' },
      }),
    ]);
  });

  it('applies omitted legacy potency and charge costs during an automatic attack', () => {
    const chargedStrike: CombatAction = {
      ...strike,
      id: 'test:charged-strike',
      properties: ['requires-charge', 'requires-mana'],
    };
    const hero = actor('hero', 'party', {
      actions: [chargedStrike],
      actionPriority: [chargedStrike.id],
      effects: [
        {
          id: 'mod:charge',
          category: 'buff',
          potency: 1,
          counter: 3,
          mechanics: {
            actionRules: { grantsForProperties: ['requires-charge', 'requires-mana'] },
            operations: [],
          },
        },
        {
          id: 'mod:focus',
          category: 'buff',
          potency: 1,
          counter: 3,
          mechanics: {
            modifiers: [{ target: 'outgoing_damage', mode: 'multiply', valuePerPotency: 0.5 }],
            operations: [],
          },
        },
        {
          id: 'mod:consumed-on-attack',
          category: 'buff',
          potency: 1,
          counter: 3,
          mechanics: { actionRules: { consumeOnAttack: true }, operations: [] },
        },
      ],
    });
    const state = createCombatState(
      'legacy-status-potency',
      [hero, actor('enemy', 'enemy', { actions: [] })],
      79,
      {},
      undefined,
      [],
    );
    delete state.statusRegistry;
    const activeHero = state.actors.find(({ id }) => id === 'hero')!;
    activeHero.effects.find(({ id }) => id === 'mod:charge')!.potency = undefined;
    activeHero.effects.find(({ id }) => id === 'mod:focus')!.potency = undefined;

    const result = advanceCombat(state, 0);

    expect(result.log.find(({ actionId }) => actionId === chargedStrike.id)).toMatchObject({
      damageFinal: 60,
      effectsApplied: expect.arrayContaining([
        'charge-consumed:mod:charge',
        'consumed:mod:consumed-on-attack',
      ]),
    });
    expect(result.actors.find(({ id }) => id === 'hero')?.effects).toEqual([
      expect.objectContaining({ id: 'mod:focus' }),
    ]);
  });

  it('absorbs attacks into the active energy path and applies its declared status', () => {
    const absorptionTag = {
      id: 'mod:energy-absorption',
      category: 'behavior' as const,
      name: 'Energy absorption',
      description: 'Converts incoming damage into an energy reserve.',
      origin: 'mod:test',
      activationConditions: [],
      eventsObserved: ['damage.incoming'],
      modifiers: [
        {
          id: 'energy-absorption-rule',
          event: 'damage.incoming',
          conditions: [],
          interactionId: 'mod:energy-absorption',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 1,
          effect: {
            type: 'resource_absorption' as const,
            value: {
              resource: 'energyPath',
              status: { id: 'core:blessing', category: 'buff', potency: 2, counter: 2 },
            },
          },
        },
      ],
      interactions: [{ id: 'mod:energy-absorption', counterplay: 'Use true damage.' }],
      requirements: [],
      properties: ['racial'],
    };
    const makeTagRegistry = () => {
      const tags = loadTagRegistry([absorptionTag]);
      const payload = tags[0]!.modifiers[0]!.effect.value as Record<string, unknown>;
      delete payload.amountPerDamage;
      return tags;
    };
    const fight = (id: string, energyCapacity?: CombatActor['energyCapacity']) => {
      const state = createCombatState(
        id,
        [
          actor('attacker', 'party'),
          actor('absorber', 'enemy', {
            tags: [absorptionTag.id],
            energyCapacity,
            actions: [],
          }),
        ],
        83,
        {},
        makeTagRegistry(),
      );
      delete state.statusRegistry;
      return advanceCombat(state, 0);
    };

    const restored = fight('energy-absorption-restored');
    const absorber = restored.actors.find(({ id }) => id === 'absorber');
    expect(absorber).toMatchObject({
      hp: { current: 100 },
      energy: { mana: 40 },
      tagUseCounts: { 'energy-absorption-rule': 1 },
      effects: [expect.objectContaining({ id: 'core:blessing', potency: 2 })],
    });
    expect(restored.log.find(({ actorId }) => actorId === 'attacker')).toMatchObject({
      damageFinal: 0,
      effectsApplied: expect.arrayContaining(['absorbed:40', 'core:blessing']),
      resourceChanges: [{ actorId: 'absorber', resource: 'mana', before: 0, after: 40 }],
    });

    const atCapacity = fight('energy-absorption-capacity', { mana: 0 });
    expect(atCapacity.actors.find(({ id }) => id === 'absorber')?.hp.current).toBe(100);
    expect(atCapacity.log.find(({ actorId }) => actorId === 'attacker')).toMatchObject({
      damageFinal: 0,
      effectsApplied: expect.arrayContaining(['absorbed:40']),
      resourceChanges: [],
    });
  });

  it('honors minimum-use and turn-cooldown constraints on combat tag effects', () => {
    const makeTag = (
      id: string,
      ruleId: string,
      usage: { minUsesPerCombat?: number; cooldownTurns?: number },
    ) => ({
      id,
      category: 'behavior' as const,
      name: id,
      description: 'A constrained damage reaction.',
      origin: 'mod:test',
      activationConditions: [],
      eventsObserved: ['damage.incoming'],
      modifiers: [
        {
          id: ruleId,
          event: 'damage.incoming',
          conditions: [],
          interactionId: id,
          potency: 1,
          priority: 1,
          ...usage,
          effect: { type: 'damage_multiplier' as const, value: 0.5 },
        },
      ],
      interactions: [{ id, counterplay: 'Wait for the usage window.' }],
      requirements: [],
      properties: ['racial'],
    });
    const minUses = makeTag('mod:min-uses', 'min-uses-rule', { minUsesPerCombat: 1 });
    const cooldown = makeTag('mod:cooldown', 'cooldown-rule', { cooldownTurns: 1 });
    const state = createCombatState(
      'tag-use-window',
      [
        actor('attacker', 'party'),
        actor('defender', 'enemy', {
          tags: [minUses.id, cooldown.id],
          tagUseCounts: { 'cooldown-rule': 1 },
          tagUseAtActionCounts: { 'cooldown-rule': 0 },
          actions: [],
        }),
      ],
      89,
      {},
      loadTagRegistry([minUses, cooldown]),
    );
    const defender = state.actors.find(({ id }) => id === 'defender')!;
    delete defender.actionsTaken;

    const result = advanceCombat(state, 0);

    expect(result.log.find(({ actorId }) => actorId === 'attacker')).toMatchObject({
      damageInitial: 40,
      damageFinal: 40,
      tagInteractions: [],
    });

    const recurring = makeTag('mod:recurring', 'recurring-rule', { cooldownTurns: 2 });
    const repeatingState = createCombatState(
      'tag-use-cooldown',
      [
        actor('attacker', 'party', { actions: [{ ...strike, intervalMs: 1_000 }] }),
        actor('defender', 'enemy', {
          tags: [recurring.id],
          hp: { current: 1_000, maximum: 1_000 },
          actions: [],
        }),
      ],
      91,
      {},
      loadTagRegistry([recurring]),
    );
    const repeated = advanceCombat(repeatingState, 2_000);
    const hits = repeated.log.filter(
      ({ actorId, kind }) => actorId === 'attacker' && kind === 'attack',
    );
    expect(hits.map(({ damageFinal }) => damageFinal)).toEqual([20, 40, 20]);
    expect(repeated.actors.find(({ id }) => id === 'defender')?.tagUseCounts).toEqual({
      'recurring-rule': 2,
    });
  });

  it('keeps cooldown-only area reactions inactive before their source use and at cooldown expiry', () => {
    const content = loadOfficialContent();
    const cooldownOnlyTag = {
      id: 'mod:cooldown-only-area',
      category: 'behavior' as const,
      name: 'Cooldown-only area reaction',
      description: 'An area reaction that runs only between source cooldowns.',
      origin: 'mod:test',
      activationConditions: ['complete a movement action'],
      eventsObserved: ['action.used'],
      modifiers: [
        {
          id: 'cooldown-only-area-rule',
          event: 'action.used',
          conditions: [{ path: 'action.movement', op: 'truthy' }],
          interactionId: 'cooldown-only-area-rule',
          potency: 1,
          priority: 1,
          cooldownTurns: 5,
          onlyDuringCooldown: true,
          cooldownFromRule: 'source-stun-rule',
          effect: {
            type: 'area_effect' as const,
            value: {
              range: 1,
              scope: 'opposing_side' as const,
              statuses: [
                { id: 'core:fragile', category: 'debuff' as const, potency: 3, counter: 1 },
              ],
            },
          },
        },
        {
          id: 'fire-and-forget-area-rule',
          event: 'action.used',
          conditions: [{ path: 'action.movement', op: 'truthy' }],
          interactionId: 'fire-and-forget-area-rule',
          potency: 1,
          priority: 0,
          effect: {
            type: 'area_effect' as const,
            value: {
              range: 1,
              scope: 'opposing_side' as const,
              statuses: [
                { id: 'core:slowness', category: 'debuff' as const, potency: 1, counter: 1 },
              ],
            },
          },
        },
      ],
      interactions: [{ id: 'cooldown-only', counterplay: 'Wait for the source cooldown.' }],
      requirements: [],
      properties: ['modded'],
    };
    const step: CombatAction = {
      ...strike,
      id: 'base:test-step',
      kind: 'move',
      damage: undefined,
      movement: { kind: 'advance', distance: 0 },
    };
    const targetAtCooldownState = (cooldownState: Partial<CombatActor>) => {
      const result = advanceCombat(
        createCombatState(
          'cooldown-only-area',
          [
            actor('a-source', 'party', {
              tags: [cooldownOnlyTag.id],
              actions: [step],
              actionPriority: [step.id],
              ...cooldownState,
            }),
            actor('z-target', 'enemy', { actions: [], nextEventAt: 100_000 }),
          ],
          92,
          {},
          loadTagRegistry([cooldownOnlyTag]),
          [...content.effects.values()],
        ),
        0,
      );
      return result.actors.find(({ id }) => id === 'z-target')!;
    };

    const beforeSourceUse = targetAtCooldownState({ actionsTaken: 0 });
    expect(beforeSourceUse.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:slowness' })]),
    );
    expect(beforeSourceUse.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:fragile' })]),
    );
    expect(
      targetAtCooldownState({
        actionsTaken: 5,
        tagUseAtActionCounts: { 'source-stun-rule': 0 },
      }).effects,
    ).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: 'core:fragile' })]));
  });

  it('executes a charged area reaction to heavy damage and grants its configured self statuses', () => {
    const content = loadOfficialContent();
    const elementalExplosion = {
      id: 'mod:charged-damage-area',
      category: 'behavior' as const,
      name: 'Charged damage area',
      description: 'A costly reaction that affects nearby opponents and its source.',
      origin: 'mod:test',
      activationConditions: ['receive heavy damage'],
      eventsObserved: ['damage.received'],
      modifiers: [
        {
          id: 'mod:charged-damage-area:rule',
          event: 'damage.received',
          conditions: [{ path: 'defender.affinityElement', op: 'eq', value: 'fire' }],
          anyConditions: [{ path: 'damageRatio', op: 'gte', value: 0.2 }],
          interactionId: 'mod:charged-damage-area',
          potency: 1,
          priority: 1,
          cooldownTurns: 4,
          effect: {
            type: 'area_effect' as const,
            value: {
              range: 1,
              scope: 'opposing_side' as const,
              statuses: [{ id: 'core:burn', category: 'dot', potency: 6, counter: 3 }],
              selfStatuses: [
                { id: 'core:shield', category: 'buff', potency: 10, counter: 4 },
                { id: 'core:blessing', category: 'buff', potency: 4, counter: 4 },
              ],
              cost: { statusId: 'core:charge', amount: 8 },
            },
          },
        },
      ],
      interactions: [{ id: 'charged-area', counterplay: 'Avoid causing a charged hit.' }],
      requirements: [],
      properties: ['modded'],
    };
    const tagRegistry = loadTagRegistry([...content.enemyTags.values(), elementalExplosion]);
    const result = advanceCombat(
      createCombatState(
        'charged-damage-area',
        [
          actor('a-elemental', 'party', {
            tags: [elementalExplosion.id],
            affinityElement: 'fire',
            actions: [],
            effects: [{ id: 'core:charge', category: 'buff', potency: 8, counter: 99 }],
          }),
          actor('z-attacker', 'enemy'),
        ],
        82,
        {},
        tagRegistry,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    const elemental = result.actors.find(({ id }) => id === 'a-elemental')!;
    const attacker = result.actors.find(({ id }) => id === 'z-attacker')!;
    expect(attacker.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 6, counter: 3 }),
    );
    expect(elemental.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:shield', potency: 10, counter: 4 }),
        expect.objectContaining({ id: 'core:blessing', potency: 4, counter: 4 }),
      ]),
    );
    expect(elemental.effects).not.toContainEqual(expect.objectContaining({ id: 'core:charge' }));
  });

  it('applies zero and omitted self-status values through an action-used area effect', () => {
    const content = loadOfficialContent();
    const tag = areaEffectTag('mod:default-self-area', 'action.used', {
      range: 1,
      scope: 'opposing_side',
      statuses: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 3 }],
      selfStatuses: [
        { id: 'core:blessing', category: 'buff', potency: 0, counter: 0 },
        { id: 'core:shield', category: 'buff' },
      ],
    });
    const support: CombatAction = {
      id: 'test:default-self-area-action',
      name: 'Area support',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [],
    };
    const state = createCombatState(
      'default-self-area',
      [
        actor('a-source', 'party', {
          tags: [tag.id],
          actions: [support],
          actionPriority: [support.id],
        }),
        actor('z-target', 'enemy', { actions: [], nextEventAt: 100_000 }),
      ],
      90,
      {},
      [...content.enemyTags.values(), tag],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    state.statusRegistry = undefined;

    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === 'a-source')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:blessing', potency: 1, counter: 1 }),
        expect.objectContaining({ id: 'core:shield', potency: 1, counter: 1 }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === 'z-target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 2, counter: 3 }),
    );
  });

  it('preserves area cost when every target and self status is immune', () => {
    const content = loadOfficialContent();
    const tag = areaEffectTag('mod:immune-area-cost', 'damage.received', {
      range: 1,
      scope: 'opposing_side',
      statuses: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 3 }],
      selfStatuses: [{ id: 'core:shield', category: 'buff' }],
      cost: { statusId: 'core:charge', amount: 8 },
    });
    const result = advanceCombat(
      createCombatState(
        'immune-area-cost',
        [
          actor('a-source', 'party', {
            tags: [tag.id],
            actions: [],
            statusImmunities: ['core:shield'],
            effects: [{ id: 'core:charge', category: 'buff', potency: 8, counter: 99 }],
          }),
          actor('z-attacker', 'enemy', {
            actions: [strike],
            statusImmunities: ['core:burn'],
          }),
        ],
        91,
        {},
        [...content.enemyTags.values(), tag],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'a-source')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 8 }),
    );
    expect(result.actors.find(({ id }) => id === 'a-source')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:shield' })]),
    );
    expect(result.actors.find(({ id }) => id === 'z-attacker')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:burn' })]),
    );
  });

  it('supports partial non-Charge area costs without spending resources on failed self applications', () => {
    const content = loadOfficialContent();
    const tag = areaEffectTag('mod:partial-area-cost', 'damage.received', {
      range: 1,
      scope: 'opposing_side',
      statuses: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 3 }],
      selfStatuses: [{ id: 'core:blessing', category: 'buff', potency: 0, counter: 0 }],
      cost: { statusId: 'core:blessing', amount: 4 },
    });
    const result = advanceCombat(
      createCombatState(
        'partial-area-cost',
        [
          actor('a-source', 'party', {
            tags: [tag.id],
            actions: [],
            effects: [{ id: 'core:blessing', category: 'buff', potency: 8, counter: 99 }],
          }),
          actor('z-attacker', 'enemy'),
        ],
        92,
        {},
        [...content.enemyTags.values(), tag],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    const source = result.actors.find(({ id }) => id === 'a-source')!;
    const triggeringLog = result.log.find(({ actorId }) => actorId === 'z-attacker')!;
    expect(source.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 4 }),
    );
    expect(triggeringLog.effectsApplied).toContain('status-consumed:core:blessing');
    expect(triggeringLog.effectsApplied).not.toContain('charge-consumed:core:charge');
    expect(result.actors.find(({ id }) => id === 'z-attacker')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 2 }),
    );
  });

  it('uses omitted status potency as one when checking and consuming an area-effect cost', () => {
    const content = loadOfficialContent();
    const tag = areaEffectTag('mod:default-cost-area', 'damage.received', {
      range: 1,
      scope: 'opposing_side',
      statuses: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 3 }],
      cost: { statusId: 'core:charge', amount: 1 },
    });
    const state = createCombatState(
      'default-cost-area',
      [
        actor('a-source', 'party', {
          tags: [tag.id],
          actions: [],
          effects: [{ id: 'core:charge', category: 'buff', potency: 4, counter: 99 }],
        }),
        actor('z-attacker', 'enemy'),
      ],
      95,
      {},
      [...content.enemyTags.values(), tag],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    state.actors.find(({ id }) => id === 'a-source')!.effects[0]!.potency = undefined;
    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === 'z-attacker')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 2, counter: 3 }),
    );
    expect(result.actors.find(({ id }) => id === 'a-source')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );
    expect(result.log.find(({ actorId }) => actorId === 'z-attacker')?.effectsApplied).toEqual(
      expect.arrayContaining(['z-attacker:core:burn', 'status-consumed:core:charge']),
    );
  });

  it.each([undefined, 7])(
    'declines environmental area effects when eight Cargas are missing or insufficient',
    (charge) => {
      const content = loadOfficialContent();
      const tag = areaEffectTag('mod:environment-cost', 'environment.tick', {
        range: 1,
        scope: 'opposing_side',
        statuses: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 3 }],
        cost: { statusId: 'core:charge', amount: 8 },
      });
      const source = actor('a-source', 'party', {
        tags: [tag.id],
        actions: [],
        effects:
          charge === undefined
            ? []
            : [{ id: 'core:charge', category: 'buff', potency: charge, counter: 99 }],
      });
      const result = advanceCombat(
        createCombatState(
          `environment-area-cost:${String(charge)}`,
          [source, actor('z-target', 'enemy', { actions: [], nextEventAt: 100_000 })],
          93,
          {},
          [...content.enemyTags.values(), tag],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      expect(result.actors.find(({ id }) => id === 'z-target')?.effects).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'core:burn' })]),
      );
      if (charge === undefined) {
        expect(result.actors.find(({ id }) => id === 'a-source')?.effects).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
        );
      } else {
        expect(result.actors.find(({ id }) => id === 'a-source')?.effects).toContainEqual(
          expect.objectContaining({ id: 'core:charge', potency: 7 }),
        );
      }
    },
  );

  it('rejects unsafe self-status potency from an environmental area effect', () => {
    const tag = areaEffectTag('mod:unsafe-self-area', 'environment.tick', {
      range: 1,
      scope: 'opposing_side',
      statuses: [{ id: 'core:burn', category: 'dot', potency: 1, counter: 2 }],
      selfStatuses: [{ id: 'core:shield', category: 'buff', potency: Number.MAX_SAFE_INTEGER + 1 }],
    });
    const state = createCombatState(
      'unsafe-self-area',
      [
        actor('a-source', 'party', { tags: [tag.id], actions: [] }),
        actor('z-target', 'enemy', { actions: [], nextEventAt: 100_000 }),
      ],
      94,
      {},
      [tag],
    );

    expect(() => advanceCombat(state, 0)).toThrow(
      'Area status potency exceeds the safe integer range.',
    );
  });

  it.each([
    ['fire', 'core:burn', 6, 3],
    ['water', 'core:confusion', 6, 3],
    ['earth', 'core:fragmentation', 6, 3],
    ['air', 'core:rupture', 1, 2],
    ['shadow', 'core:slowness', 6, 3],
    ['light', 'core:fragile', 4, 3],
    ['poison', 'core:poison', 15, 1],
  ])(
    'Elemental explosion spends eight Carga and applies the %s reaction to nearby enemies',
    (element, statusId, potency, duration) => {
      const content = loadOfficialContent();
      const race = content.races.get('elemental')!;
      const result = advanceCombat(
        createCombatState(
          `elemental-explosion:${element}`,
          [
            actor('a-elemental', 'party', {
              tags: [race.combatTag!.id],
              affinityElement: element,
              actions: [],
              hp: { current: 100, maximum: 100 },
              effects: [{ id: 'core:charge', category: 'buff', potency: 8, counter: 99 }],
            }),
            actor('b-nearby-enemy', 'enemy', { actions: [], nextEventAt: 100_000 }),
            actor('z-attacker', 'enemy', { nextEventAt: 0 }),
          ],
          83,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      const elemental = result.actors.find(({ id }) => id === 'a-elemental')!;
      if (statusId === 'core:rupture') {
        expect(
          result.log.find(({ actorId }) => actorId === 'z-attacker')?.effectsApplied,
        ).toContain('b-nearby-enemy:core:rupture');
      } else {
        for (const targetId of ['b-nearby-enemy', 'z-attacker']) {
          expect(result.actors.find(({ id }) => id === targetId)?.effects).toContainEqual(
            expect.objectContaining({ id: statusId, potency, counter: duration }),
          );
        }
      }
      expect(elemental.effects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'core:shield', potency: 10, counter: 4 }),
          expect.objectContaining({ id: 'core:blessing', potency: 4, counter: 4 }),
        ]),
      );
      expect(elemental.effects).not.toContainEqual(expect.objectContaining({ id: 'core:charge' }));
    },
  );

  it('triggers Elemental explosion below thirty percent HP after a light hit', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const result = advanceCombat(
      createCombatState(
        'elemental-explosion-low-hp',
        [
          actor('a-elemental', 'party', {
            tags: [race.combatTag!.id],
            affinityElement: 'water',
            actions: [],
            hp: { current: 30, maximum: 100 },
            effects: [{ id: 'core:charge', category: 'buff', potency: 8, counter: 99 }],
          }),
          actor('z-attacker', 'enemy', {
            actions: [
              {
                ...strike,
                damage: { ...strike.damage!, amount: 5 },
              },
            ],
          }),
        ],
        84,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'a-elemental')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:shield', potency: 10, counter: 4 }),
        expect.objectContaining({ id: 'core:blessing', potency: 4, counter: 4 }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === 'z-attacker')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 6, counter: 3 }),
    );
  });

  it('requires eight Carga and an emergency trigger before Elemental explosion', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const resolve = (charges: number, damage: number, environment: CombatEnvironment = {}) =>
      advanceCombat(
        createCombatState(
          `elemental-explosion-gate:${charges}:${damage}`,
          [
            actor('a-elemental', 'party', {
              tags: [race.combatTag!.id],
              affinityElement: 'fire',
              actions: [],
              hp: { current: 100, maximum: 100 },
              effects:
                charges > 0
                  ? [{ id: 'core:charge', category: 'buff', potency: charges, counter: 99 }]
                  : [],
            }),
            actor('z-attacker', 'enemy', {
              actions: [
                {
                  ...strike,
                  damage: { ...strike.damage!, amount: damage },
                },
              ],
            }),
          ],
          85 + charges + damage,
          environment,
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    const insufficientCharge = resolve(7, 40);
    const safeHit = resolve(8, 10);
    const missingCharge = resolve(0, 40);
    const insufficientUrbanCharge = resolve(8, 40, { type: 'urban' });
    const sufficientUrbanCharge = resolve(16, 40, { type: 'urban' });
    for (const result of [insufficientCharge, safeHit, missingCharge, insufficientUrbanCharge]) {
      expect(result.actors.find(({ id }) => id === 'a-elemental')?.effects).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'core:shield' })]),
      );
      expect(result.actors.find(({ id }) => id === 'z-attacker')?.effects).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'core:burn' })]),
      );
    }
    expect(
      insufficientCharge.actors.find(({ id }) => id === 'a-elemental')?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:charge', potency: 7 }));
    expect(safeHit.actors.find(({ id }) => id === 'a-elemental')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 8 }),
    );
    expect(missingCharge.actors.find(({ id }) => id === 'a-elemental')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );
    expect(
      insufficientUrbanCharge.actors.find(({ id }) => id === 'a-elemental')?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:charge', potency: 8 }));
    expect(sufficientUrbanCharge.actors.find(({ id }) => id === 'a-elemental')?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:shield', potency: 10 })]),
    );
    expect(
      sufficientUrbanCharge.actors.find(({ id }) => id === 'a-elemental')?.effects,
    ).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]));
  });

  it.each([
    ['fire', 'fire', true],
    ['water', 'water', true],
    ['fire', 'water', false],
  ])(
    'Elemental origin hit %s with affinity %s triggers only when the elements match',
    (affinityElement, hitElement, matchesAffinity) => {
      const content = loadOfficialContent();
      const race = content.races.get('elemental')!;
      const originAttack: CombatAction = {
        ...strike,
        id: `test:elemental-origin-${hitElement}`,
        kind: 'magic',
        damage: { ...strike.damage!, amount: 10, channel: 'magical', element: hitElement },
      };
      const characterActor = createCharacterCombatActor(
        {
          ...createCharacter({
            id: `elemental-origin-${affinityElement}-${hitElement}`,
            name: 'Elemental',
            raceId: 'elemental',
            classId: 'wanderer',
          }),
          racialElement: affinityElement,
        },
        content.items,
        { accuracy: 1, intervalMs: 1_000 },
        [],
        race,
      );
      expect(characterActor.affinityElement).toBe(affinityElement);
      const sourceId = characterActor.id;
      const result = advanceCombat(
        createCombatState(
          `elemental-origin-hit:${hitElement}`,
          [
            {
              ...characterActor,
              actions: [originAttack],
              actionPriority: [originAttack.id],
            },
            actor('z-target', 'enemy', {
              actions: [],
              hp: { current: 10_000, maximum: 10_000 },
              nextEventAt: 100_000,
            }),
          ],
          87,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      if (matchesAffinity) {
        expect(result.actors.find(({ id }) => id === 'z-target')?.effects).toContainEqual(
          expect.objectContaining({ id: 'core:defense-reduction', potency: 6, counter: 1 }),
        );
        expect(result.actors.find(({ id }) => id === sourceId)?.effects).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'core:attack-increase', potency: 4, counter: 1 }),
            expect.objectContaining({ id: 'core:haste', potency: 4, counter: 2 }),
            expect.objectContaining({ id: 'core:blessing', potency: 4, counter: 2 }),
          ]),
        );
      } else {
        expect(result.actors.find(({ id }) => id === 'z-target')?.effects).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ id: 'core:defense-reduction' })]),
        );
        expect(result.actors.find(({ id }) => id === sourceId)?.effects).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ id: 'core:attack-increase' })]),
        );
      }
    },
  );

  it('reuses Elemental origin-hit effects after four of its own turns', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elemental')!;
    const originAttack: CombatAction = {
      ...strike,
      id: 'test:elemental-origin-cooldown',
      intervalMs: 1_000,
      kind: 'magic',
      damage: { ...strike.damage!, amount: 10, channel: 'magical', element: 'fire' },
    };
    let state = createCombatState(
      'elemental-origin-cooldown',
      [
        actor('a-elemental', 'party', {
          tags: [race.combatTag!.id],
          affinityElement: 'fire',
          actions: [originAttack],
          actionPriority: [originAttack.id],
        }),
        actor('z-target', 'enemy', {
          actions: [],
          hp: { current: 10_000, maximum: 10_000 },
          nextEventAt: 1_000_000,
        }),
      ],
      88,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    for (let turn = 0; turn < 5; turn += 1) {
      const source = state.actors.find(({ id }) => id === 'a-elemental')!;
      state = advanceCombat(state, Math.max(state.nowMs, source.nextEventAt));
    }

    const source = state.actors.find(({ id }) => id === 'a-elemental')!;
    expect(source.actionsTaken).toBe(5);
    expect(source.tagUseCounts?.['elemental-explosion-defense-reduction']).toBe(2);
    expect(source.tagUseCounts?.['elemental-explosion-hit-buffs']).toBe(2);
  });

  it('runs status-applied reactions for declarative multi-status damage triggers', () => {
    const content = loadOfficialContent();
    const template = content.enemyTags.get('race:elemental-single-origin')!;
    const reactiveTag: EnemyTagDefinition = {
      ...template,
      id: 'mod:multi-status-reaction',
      name: 'Multi-status reaction',
      eventsObserved: ['damage.dealt', 'status.applied'],
      modifiers: [
        {
          id: 'mod:multi-status-reaction:grant',
          event: 'damage.dealt',
          conditions: [],
          interactionId: 'mod:multi-status-reaction:grant',
          potency: 1,
          priority: 1,
          effect: {
            type: 'on_self_effects',
            value: [{ id: 'core:blessing', category: 'buff', potency: 1, counter: 2 }],
          },
        },
        {
          id: 'mod:multi-status-reaction:follow-up',
          event: 'status.applied',
          conditions: [{ path: 'status.id', op: 'eq', value: 'core:blessing' }],
          interactionId: 'mod:multi-status-reaction:follow-up',
          potency: 1,
          priority: 1,
          effect: {
            type: 'on_self_effect',
            value: { id: 'core:attack-increase', category: 'buff', potency: 2, counter: 1 },
          },
        },
      ],
    };
    const result = advanceCombat(
      createCombatState(
        'multi-status-applied-reaction',
        [
          actor('a-source', 'party', { tags: [reactiveTag.id] }),
          actor('z-target', 'enemy', { actions: [], nextEventAt: 100_000 }),
        ],
        89,
        {},
        [...content.enemyTags.values(), reactiveTag],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'a-source')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:blessing', potency: 1 }),
        expect.objectContaining({ id: 'core:attack-increase', potency: 2 }),
      ]),
    );
  });

  it('stops damage at a status shield and skips an expired shield before it', () => {
    const state = createCombatState(
      'status-shield-break',
      [
        actor('attacker', 'party'),
        actor('defender', 'enemy', {
          effects: [
            {
              id: 'mod:empty-shield',
              category: 'buff',
              potency: 1,
              counter: 3,
              mechanics: { shieldPerPotency: 10, operations: [] },
            },
            {
              id: 'mod:full-shield',
              category: 'buff',
              potency: 1,
              counter: 3,
              shieldRemaining: 100,
              mechanics: { shieldPerPotency: 100, operations: [] },
            },
          ],
          actions: [],
        }),
      ],
      97,
    );
    const defender = state.actors.find(({ id }) => id === 'defender')!;
    defender.effects.find(({ id }) => id === 'mod:empty-shield')!.shieldRemaining = undefined;

    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === 'defender')).toMatchObject({
      hp: { current: 100 },
      effects: expect.arrayContaining([
        expect.objectContaining({ id: 'mod:full-shield', shieldRemaining: 60 }),
      ]),
    });
    expect(result.log.find(({ actorId }) => actorId === 'attacker')?.effectsApplied).toContain(
      'shield-absorbed:40',
    );
  });

  it('keeps the existing equal-potency status when a stronger duration is reapplied', () => {
    const extended: CombatAction = {
      ...strike,
      id: 'test:extend-status',
      effects: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 9 }],
    };
    const current = {
      id: 'core:burn',
      category: 'dot',
      potency: 2,
      counter: 1,
    };
    const result = advanceCombat(
      createCombatState(
        'status-duplicate-priority',
        [
          actor('hero', 'party', {
            actions: [extended],
            actionPriority: [extended.id],
          }),
          actor('target', 'enemy', { effects: [current], nextEventAt: 1_000 }),
        ],
        6,
      ),
      0,
    );

    expect(result.actors.find((candidate) => candidate.id === 'target')?.effects).toEqual([
      expect.objectContaining({ potency: 2, counter: 1, expiresAt: undefined }),
    ]);
  });

  it('rejects invalid universal actor damage reduction', () => {
    for (const damageReduction of [-0.1, 1, Number.NaN]) {
      expect(() =>
        createCombatState(
          `invalid-reduction:${damageReduction}`,
          [actor('invalid', 'party', { damageReduction }), actor('target', 'enemy')],
          4,
        ),
      ).toThrow('damage reduction must be between zero and one.');
    }
  });

  it('applies an Oni racial trait as a fixed ten HP heal after each successful hit', () => {
    const content = loadOfficialContent();
    const oni = actor('oni', 'party', {
      hp: { current: 80, maximum: 100 },
      tags: ['race:oni'],
    });
    const state = createCombatState('oni-feeding', [oni, actor('victim', 'enemy')], 21, {}, [
      ...content.enemyTags.values(),
    ]);

    const result = advanceCombat(state, 0);
    expect(result.actors.find((entry) => entry.id === 'oni')?.hp.current).toBe(50);
    expect(result.actors.find((entry) => entry.id === 'oni')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 2, counter: 1 }),
    );
    expect(result.log.find((entry) => entry.actorId === 'oni')?.effectsApplied).toContain(
      'flat_vampirism:10',
    );
  });

  it('grants an Oni Pressa 4/4 after striking a bleeding target', () => {
    const content = loadOfficialContent();
    const oni = actor('oni', 'party', { tags: ['race:oni'] });
    const bleedingTarget = actor('victim', 'enemy', {
      actions: [],
      effects: [{ id: 'core:bleeding', category: 'dot', potency: 1, counter: 3 }],
    });
    const result = advanceCombat(
      createCombatState('oni-predator-bleeding-target', [oni, bleedingTarget], 23, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'oni')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 4, counter: 4 }),
    );
  });

  it('rejects an on-hit status when the attacker has a matching immunity', () => {
    const content = loadOfficialContent();
    const selfPoisonTag = {
      id: 'test:self-poison-on-hit',
      category: 'behavior' as const,
      name: 'Self poisoning on hit',
      description: 'Test tag for the attacker immunity path.',
      origin: 'test',
      activationConditions: ['successful hit'],
      eventsObserved: ['damage.dealt'],
      modifiers: [
        {
          id: 'self-poison',
          event: 'damage.dealt',
          conditions: [],
          interactionId: 'test:self-poison',
          potency: 1,
          priority: 100,
          effect: {
            type: 'on_hit_effect' as const,
            value: { id: 'base:poison', category: 'dot', potency: 1, counter: 2 },
          },
        },
      ],
      interactions: [{ id: 'self-poison', counterplay: 'test' }],
      requirements: [],
      properties: [],
    };
    const attacker = actor('toxic-attacker', 'party', {
      tags: ['base:toxic', selfPoisonTag.id],
    });
    const victim = actor('victim', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState('immune-on-hit-status', [attacker, victim], 31, {}, [
        ...content.enemyTags.values(),
        selfPoisonTag,
      ]),
      0,
    );

    expect(
      result.actors
        .find((entry) => entry.id === 'toxic-attacker')
        ?.effects.some((effect) => effect.id === 'base:poison'),
    ).toBe(false);
  });

  it.each([
    { hp: 80, bleeding: false, expectedHp: 90, label: 'base healing' },
    { hp: 80, bleeding: true, expectedHp: 100, label: 'a bleeding target' },
    { hp: 75, bleeding: false, expectedHp: 100, label: '25% HP lost' },
    { hp: 40, bleeding: false, expectedHp: 90, label: '50% HP lost' },
    { hp: 10, bleeding: false, expectedHp: 90, label: '10% HP remaining' },
    { hp: 20, bleeding: true, expectedHp: 70, label: 'overlapping conditions' },
  ])('scales Oni Fome Eterna healing for $label', ({ hp, bleeding, expectedHp }) => {
    const content = loadOfficialContent();
    const oni = actor('oni', 'party', {
      tags: ['race:oni'],
      hp: { current: hp, maximum: 100 },
    });
    const victim = actor('victim', 'enemy', {
      actions: [],
      effects: bleeding ? [{ id: 'core:bleeding', category: 'dot', potency: 1, counter: 2 }] : [],
    });
    const result = advanceCombat(
      createCombatState(`oni-fome-eterna:${hp}:${bleeding}`, [oni, victim], 29, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'oni')?.hp.current).toBe(expectedHp);
  });

  it('restores a Vampire two regeneration levels and one percent of maximum HP near bleeding foes', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      hp: { current: 50, maximum: 250 },
      actions: [],
    });
    const bleedingFoe = actor('z-foe', 'enemy', {
      actions: [],
      effects: [{ id: 'core:bleeding', category: 'dot', potency: 1, counter: 3 }],
    });
    const result = advanceCombat(
      createCombatState('vampire-blood-regeneration', [vampire, bleedingFoe], 101, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-vampire')?.hp.current).toBe(54);
    expect(result.log.find((entry) => entry.actorId === 'a-vampire')?.effectsApplied).toEqual(
      expect.arrayContaining(['regeneration:2', 'max_hp_regeneration:2']),
    );

    const fullHealthResult = advanceCombat(
      createCombatState(
        'vampire-blood-regeneration-at-cap',
        [
          actor('a-full-vampire', 'party', {
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            hp: { current: 250, maximum: 250 },
            actions: [],
          }),
          bleedingFoe,
        ],
        107,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );
    expect(fullHealthResult.actors.find((entry) => entry.id === 'a-full-vampire')?.hp.current).toBe(
      250,
    );
    expect(
      fullHealthResult.log.find((entry) => entry.actorId === 'a-full-vampire')?.effectsApplied,
    ).not.toContain('max_hp_regeneration:0');
  });

  it('converts Vampire-applied Bleeding into a charge-funded decaying damage status', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      effects: [{ id: 'core:charge', category: 'buff', potency: 4, counter: 99 }],
      actions: [
        {
          ...strike,
          effects: [{ id: 'core:bleeding', category: 'dot', potency: 2, counter: 3 }],
        },
      ],
    });
    const target = actor('z-target', 'enemy', {
      hp: { current: 1_000, maximum: 1_000 },
      actions: [strike],
    });
    const initial = advanceCombat(
      createCombatState('vampire-blood-magic-conversion', [vampire, target], 109, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    const appliedBleeding = initial.actors
      .find((entry) => entry.id === 'z-target')
      ?.effects.find((effect) => effect.id === 'core:bleeding');

    expect(appliedBleeding?.mechanics).toMatchObject({
      durationUnit: 'turns',
      operations: [
        {
          trigger: 'turn_end',
          operation: 'damage',
          formula: 'max_hp_percent_per_potency',
          percentage: 1,
          channel: 'physical',
        },
        {
          trigger: 'turn_end',
          operation: 'decay',
          potency: { mode: 'subtract', amount: 1 },
          counter: { mode: 'subtract', amount: 1 },
        },
      ],
    });
    expect(initial.actors.find((entry) => entry.id === 'a-vampire')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(
      initial.log.some(
        (entry) =>
          entry.effectsApplied.includes('status-modified:z-target:core:bleeding') &&
          entry.effectsApplied.includes('charge-consumed:core:charge'),
      ),
    ).toBe(true);

    const ticked = advanceCombat(initial, 1_000);
    expect(
      ticked.log.some(
        (entry) => entry.actionId === 'status:core:bleeding' && entry.damageFinal === 20,
      ),
    ).toBe(true);
  });

  it('lets any declarative status-applied reaction change active Potency and Duration', () => {
    const content = loadOfficialContent();
    const modifierTag: EnemyTagDefinition = {
      id: 'mod:status-modifier',
      category: 'behavior',
      name: 'Status modifier',
      description: 'Adjusts an active status after application.',
      origin: 'test',
      activationConditions: ['a status is applied'],
      eventsObserved: ['status.applied'],
      modifiers: [
        {
          id: 'mod:status-modifier:rule',
          event: 'status.applied',
          conditions: [{ path: 'status.id', op: 'eq', value: 'core:fragile' }],
          interactionId: 'mod:status-modifier',
          potency: 1,
          priority: 1,
          effect: {
            type: 'status_modify',
            value: {
              statusId: 'core:fragile',
              changes: { potency: 5, counter: 2 },
            },
          },
        },
      ],
      interactions: [{ id: 'mod:status-modifier', counterplay: 'Remove the status.' }],
      requirements: [],
      properties: ['modded'],
    };
    const source = actor('a-source', 'party', {
      tags: [modifierTag.id],
      actions: [
        {
          ...strike,
          effects: [{ id: 'core:fragile', category: 'debuff', potency: 1, counter: 3 }],
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'generic-status-modification',
        [source, actor('z-target', 'enemy', { actions: [], nextEventAt: 1_000 })],
        109,
        {},
        [...content.enemyTags.values(), modifierTag],
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 5, counter: 2 }),
    );
    expect(
      result.log.some((entry) =>
        entry.effectsApplied.includes('status-modified:z-target:core:fragile'),
      ),
    ).toBe(true);
  });

  it('handles generic status costs, declared caps, second timers, persistence, and missing targets', () => {
    const content = loadOfficialContent();
    const definitions = [
      {
        id: 'bleeding-cap',
        statusId: 'core:bleeding',
        changes: {
          mechanics: {
            durationUnit: 'seconds' as const,
            maxPotency: 4,
            maxDuration: 3,
            operations: [],
          },
        },
        maxUsesPerCombat: 1,
      },
      {
        id: 'fragile-token-cost',
        statusId: 'core:fragile',
        cost: { statusId: 'mod:token', amount: 2.5 },
        changes: {
          mechanics: { durationUnit: 'seconds' as const, operations: [] },
          potency: 0,
          counter: 0,
        },
      },
      {
        id: 'persistent-poison-timer',
        statusId: 'core:poison',
        changes: { mechanics: { durationUnit: 'seconds' as const, operations: [] } },
      },
      {
        id: 'missing-status-target',
        statusId: 'mod:missing-status',
        changes: { potency: 1 },
      },
      {
        id: 'potency-only',
        statusId: 'core:confusion',
        changes: { potency: 3 },
      },
      {
        id: 'default-charge-cost',
        statusId: 'core:haste',
        cost: { statusId: 'core:charge', amount: 1 },
        changes: { counter: 1 },
      },
    ];
    const modifierTag: EnemyTagDefinition = {
      id: 'mod:universal-status-rules',
      category: 'behavior',
      name: 'Universal status rules',
      description: 'Modifies statuses using shared operations.',
      origin: 'test',
      activationConditions: ['a status is applied'],
      eventsObserved: ['status.applied'],
      modifiers: definitions.map((definition) => ({
        id: `mod:universal-status-rules:${definition.id}`,
        event: 'status.applied',
        conditions: [
          {
            path: 'status.id',
            op: 'eq' as const,
            value: definition.id === 'missing-status-target' ? 'core:burn' : definition.statusId,
          },
        ],
        interactionId: `mod:universal-status-rules:${definition.id}`,
        potency: 1,
        priority: 1,
        maxUsesPerCombat: definition.maxUsesPerCombat,
        effect: {
          type: 'status_modify',
          value: {
            statusId: definition.statusId,
            cost: definition.cost,
            changes: definition.changes,
          },
        },
      })),
      interactions: definitions.map((definition) => ({
        id: `mod:universal-status-rules:${definition.id}`,
        counterplay: 'Remove the status or prevent its application.',
      })),
      requirements: [],
      properties: ['modded'],
    };
    const source = actor('a-source', 'party', {
      tags: [modifierTag.id],
      effects: [
        { id: 'mod:token', category: 'buff', potency: 5, counter: 5 },
        { id: 'core:charge', category: 'buff', potency: 4, counter: 5 },
      ],
      actions: [
        {
          ...strike,
          effects: [
            { id: 'core:bleeding', category: 'dot', potency: 8, counter: 5 },
            { id: 'core:fragile', category: 'debuff', potency: 2, counter: 2 },
            { id: 'core:poison', category: 'dot', potency: 1, counter: 3 },
            { id: 'core:burn', category: 'dot', potency: 1, counter: 3 },
            { id: 'core:haste', category: 'buff', potency: 1, counter: 3 },
            { id: 'core:confusion', category: 'debuff', potency: 1, counter: 3 },
          ],
        },
      ],
    });
    const target = actor('z-target', 'enemy', {
      statusPersistenceIds: ['core:poison'],
      actions: [],
      nextEventAt: 1_000,
    });
    const state = createCombatState(
      'universal-status-modification-cases',
      [source, target],
      109,
      {},
      [...content.enemyTags.values(), modifierTag],
    );
    const mutableSource = state.actors.find((entry) => entry.id === 'a-source')!;
    mutableSource.effects.find((effect) => effect.id === 'core:charge')!.potency = undefined;
    const result = advanceCombat(state, 0);
    const effects = result.actors.find((entry) => entry.id === 'z-target')!.effects;

    expect(effects).toContainEqual(
      expect.objectContaining({
        id: 'core:bleeding',
        potency: 4,
        counter: 3,
        expiresAt: 3_000,
      }),
    );
    expect(effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 1, counter: 1, expiresAt: 1_000 }),
    );
    expect(effects).toContainEqual(
      expect.objectContaining({ id: 'core:poison', persistent: true, expiresAt: undefined }),
    );
    expect(effects).toContainEqual(expect.objectContaining({ id: 'core:burn' }));
    expect(effects).toContainEqual(expect.objectContaining({ id: 'core:confusion', potency: 3 }));
    expect(result.actors.find((entry) => entry.id === 'a-source')?.effects).toContainEqual(
      expect.objectContaining({ id: 'mod:token', potency: 3 }),
    );
    expect(result.actors.find((entry) => entry.id === 'a-source')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(
      result.log.some((entry) =>
        entry.effectsApplied.includes('status-modified:z-target:core:burn'),
      ),
    ).toBe(false);
  });

  it.each([undefined, 3])(
    'does not convert Bleeding when a Vampire has less than four Carga (%s)',
    (charge) => {
      const content = loadOfficialContent();
      const race = content.races.get('vampire')!;
      const vampire = actor('a-vampire', 'party', {
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        effects:
          charge === undefined
            ? []
            : [{ id: 'core:charge', category: 'buff', potency: charge, counter: 99 }],
        actions: [
          {
            ...strike,
            effects: [{ id: 'core:bleeding', category: 'dot', potency: 2, counter: 3 }],
          },
        ],
      });
      const result = advanceCombat(
        createCombatState(
          `vampire-blood-magic-insufficient-charge:${charge ?? 'none'}`,
          [vampire, actor('z-target', 'enemy', { actions: [] })],
          109,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      const bleeding = result.actors
        .find((entry) => entry.id === 'z-target')
        ?.effects.find((effect) => effect.id === 'core:bleeding');

      expect(bleeding?.mechanics?.operations[0]).toMatchObject({
        trigger: 'action_start',
        formula: 'max_hp_percent_per_potency',
      });
      if (charge === undefined) {
        expect(result.actors.find((entry) => entry.id === 'a-vampire')?.effects).not.toContainEqual(
          expect.objectContaining({ id: 'core:charge' }),
        );
      } else {
        expect(result.actors.find((entry) => entry.id === 'a-vampire')?.effects).toContainEqual(
          expect.objectContaining({ id: 'core:charge', potency: charge }),
        );
      }
      expect(
        result.log.some((entry) =>
          entry.effectsApplied.includes('status-modified:z-target:core:bleeding'),
        ),
      ).toBe(false);
    },
  );

  it.each([
    { hazard: 'garlic', statusId: 'core:poison', potency: 15, counter: 15 },
    { hazard: 'sacred-symbol', statusId: 'core:stun', potency: 1, counter: 1 },
  ])(
    'applies the Vampire weakness to $hazard exposure',
    ({ hazard, statusId, potency, counter }) => {
      const content = loadOfficialContent();
      const race = content.races.get('vampire')!;
      const vampire = actor('a-vampire', 'party', {
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        actions: [],
      });
      const result = advanceCombat(
        createCombatState(
          `vampire-${hazard}-weakness`,
          [vampire, actor('z-foe', 'enemy', { actions: [] })],
          113,
          { hazards: [hazard], timeOfDay: 'night' },
          [...content.enemyTags.values()],
        ),
        0,
      );

      expect(result.actors.find((entry) => entry.id === 'a-vampire')?.effects).toContainEqual(
        expect.objectContaining({ id: statusId, potency, counter }),
      );
    },
  );

  it('lets a sacred symbol stop the Vampire from selecting an attack automatically', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [strike],
    });
    const foe = actor('z-foe', 'enemy', { actions: [], hp: { current: 100, maximum: 100 } });
    const result = advanceCombat(
      createCombatState(
        'vampire-sacred-symbol-action-lock',
        [vampire, foe],
        127,
        { hazards: ['sacred-symbol'], timeOfDay: 'night' },
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-foe')?.hp.current).toBe(100);
    expect(result.log.some((entry) => entry.actionId === strike.id)).toBe(false);
    expect(result.log.some((entry) => entry.effectsApplied.includes('a-vampire:core:stun'))).toBe(
      true,
    );
  });

  it.each([
    { property: 'stake-to-heart', expectedHp: 60 },
    { property: 'ordinary', expectedHp: 80 },
  ])('applies super-effective heart-stake damage for $property', ({ property, expectedHp }) => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      hp: { current: 100, maximum: 100 },
      actions: [],
    });
    const stakeAttack: CombatAction = {
      ...strike,
      id: 'test:heart-stake',
      damage: {
        ...strike.damage!,
        amount: 20,
        properties: property === 'stake-to-heart' ? ['stake-to-heart'] : [],
      },
    };
    const attacker = actor('z-staker', 'enemy', {
      actions: [stakeAttack],
      actionPriority: [stakeAttack.id],
    });
    const result = advanceCombat(
      createCombatState(
        `vampire-stake-super-effectiveness:${property}`,
        [vampire, attacker],
        131,
        { timeOfDay: 'night' },
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-vampire')?.hp.current).toBe(expectedHp);
  });

  it.each([
    { property: 'soul-strike', hasRupture: true },
    { property: 'ordinary', hasRupture: false },
  ])('makes a $property inflict the Vampire soul wound', ({ property, hasRupture }) => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
    });
    const soulAttack: CombatAction = {
      ...strike,
      id: 'test:soul-strike',
      damage: {
        ...strike.damage!,
        amount: 20,
        properties: property === 'soul-strike' ? ['soul-strike'] : [],
      },
    };
    const attacker = actor('z-soul-attacker', 'enemy', {
      actions: [soulAttack],
      actionPriority: [soulAttack.id],
    });
    const result = advanceCombat(
      createCombatState(
        `vampire-soul-wound:${property}`,
        [vampire, attacker],
        137,
        { timeOfDay: 'night' },
        [...content.enemyTags.values()],
      ),
      0,
    );
    const wound = result.actors
      .find((entry) => entry.id === 'a-vampire')
      ?.effects.find((effect) => effect.id === 'core:rupture');

    if (hasRupture) {
      expect(wound).toMatchObject({ potency: 25, counter: 2 });
    } else {
      expect(wound).toBeUndefined();
    }
  });

  it('uses the Vampire blood affinity to deal Blood damage and inflict Bleeding in combat', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = createCharacterCombatActor(
      createCharacter({
        id: 'blood-vampire',
        name: 'Vampiro',
        raceId: 'vampire',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const target = actor('z-blood-target', 'enemy', {
      hp: { current: 1_000, maximum: 1_000 },
      actions: [],
      effects: [
        { id: 'core:mental-control', category: 'control', potency: 1, counter: 2 },
        { id: 'core:charm', category: 'control', potency: 1, counter: 1 },
        { id: 'core:illusion-cc', category: 'control', potency: 1, counter: 1 },
      ],
    });
    const result = advanceCombat(
      createCombatState('vampire-blood-affinity', [vampire, target], 138, { timeOfDay: 'night' }, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    const wounded = result.actors.find((entry) => entry.id === target.id)!;

    expect(wounded.hp.current).toBe(990);
    expect(wounded.effects).toContainEqual(
      expect.objectContaining({ id: 'core:bleeding', potency: 1, counter: 2 }),
    );
    expect(result.log.some((entry) => entry.actionId === 'race:vampire-blood-lash')).toBe(true);
  });

  it.each([
    { property: 'soul-bound', actionOccurs: false },
    { property: 'ordinary', actionOccurs: true },
  ])('checks the Vampire soul-magic restriction for $property', ({ property, actionOccurs }) => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const spell: CombatAction = {
      ...strike,
      id: `test:${property}-spell`,
      name: 'Test spell',
      kind: 'magic',
      damage: { ...strike.damage!, channel: 'magical', amount: 20 },
      properties: property === 'soul-bound' ? ['soul-bound'] : [],
    };
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [spell],
      actionPriority: [spell.id],
    });
    const result = advanceCombat(
      createCombatState(
        `vampire-soul-magic:${property}`,
        [vampire, actor('z-target', 'enemy', { actions: [] })],
        139,
        { timeOfDay: 'night' },
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      result.log.some((entry) => entry.actorId === 'a-vampire' && entry.actionId === spell.id),
    ).toBe(actionOccurs);
  });

  it.each([
    {
      label: 'a nearby foe without bleeding',
      foe: { effects: [] },
      ally: undefined,
      expectedHp: 52,
    },
    {
      label: 'a bleeding foe outside the encounter distance',
      foe: {
        position: { x: 2, y: 0 },
        effects: [{ id: 'core:bleeding', category: 'dot', potency: 1, counter: 3 }],
      },
      ally: undefined,
      expectedHp: 52,
    },
    {
      label: 'a nearby bleeding ally',
      foe: { effects: [] },
      ally: {
        effects: [{ id: 'core:bleeding', category: 'dot', potency: 1, counter: 3 }],
      },
      expectedHp: 52,
    },
    {
      label: 'a nearby bleeding foe that is already dead',
      foe: {
        hp: { current: 0, maximum: 100 },
        effects: [{ id: 'core:bleeding', category: 'dot', potency: 1, counter: 3 }],
      },
      ally: undefined,
      extraFoe: true,
      expectedHp: 52,
    },
  ])('does not draw blood regeneration from $label', ({ foe, ally, extraFoe, expectedHp }) => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      hp: { current: 50, maximum: 250 },
      actions: [],
    });
    const bleedingFoe = actor('z-foe', 'enemy', { actions: [], ...foe });
    const actors = [
      vampire,
      ...(ally ? [actor('b-ally', 'party', { actions: [], ...ally })] : []),
      bleedingFoe,
      ...(extraFoe ? [actor('y-living-foe', 'enemy', { actions: [] })] : []),
    ];
    const result = advanceCombat(
      createCombatState('vampire-blood-regeneration-gates', actors, 103, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-vampire')?.hp.current).toBe(expectedHp);
  });

  it('applies sunlight Burn 99/99 to a Vampire and resolves its canonical damage ticks', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const vampire = actor('a-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      hp: { current: 20_000, maximum: 20_000 },
      actions: [],
    });
    const foe = actor('z-foe', 'enemy', { actions: [] });
    const sunlit = createCombatState(
      'vampire-sunlight',
      [vampire, foe],
      109,
      { timeOfDay: 'day' },
      [...content.enemyTags.values()],
    );
    const applied = advanceCombat(sunlit, 0);
    expect(applied.actors.find((entry) => entry.id === 'a-vampire')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:burn',
        potency: 99,
        counter: 99,
        tickDamage: { amount: 1, channel: 'magical' },
        tickIntervalMs: 1_000,
      }),
    );

    const ticked = advanceCombat(applied, 1_200);
    expect(ticked.actors.find((entry) => entry.id === 'a-vampire')?.hp.current).toBe(19_903);
    expect(ticked.log.some((entry) => entry.actionId === 'status:core:burn')).toBe(true);

    const fullDuration = advanceCombat(ticked, 99_000);
    expect(fullDuration.log.filter((entry) => entry.actionId === 'status:core:burn')).toHaveLength(
      99,
    );
    expect(
      fullDuration.actors.find((entry) => entry.id === 'a-vampire')?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:burn' }));
  });

  it('exposes Onis to daytime Burn and blocks their regeneration and Fome Eterna healing', () => {
    const content = loadOfficialContent();
    const race = content.races.get('oni')!;
    const makeOni = (id: string, currentHp = 50) =>
      actor(id, 'party', {
        speciesId: 'oni',
        tags: ['base:regenerative', ...(race.combatTags ?? []), race.combatTag!.id],
        hp: { current: currentHp, maximum: 100 },
        regenerationPerAction: 5,
        actions: [strike],
      });
    const foe = actor('z-foe', 'enemy', { actions: [] });
    const day = advanceCombat(
      createCombatState(
        'oni-sunlight-day',
        [makeOni('a-oni'), foe],
        114,
        {},
        [...content.enemyTags.values()],
        undefined,
        Date.UTC(2026, 11, 5, 12),
      ),
      0,
    );
    const night = advanceCombat(
      createCombatState(
        'oni-sunlight-night',
        [makeOni('a-oni', 80), foe],
        115,
        {},
        [...content.enemyTags.values()],
        undefined,
        Date.UTC(2026, 11, 5, 22),
      ),
      0,
    );
    const statusHeal = advanceCombat(
      createCombatState(
        'oni-sunlight-status-heal',
        [
          actor('a-oni', 'party', {
            speciesId: 'oni',
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            hp: { current: 40, maximum: 100 },
            actions: [strike],
            effects: [{ id: 'core:healing', category: 'buff', potency: 10, counter: 1 }],
          }),
          foe,
        ],
        118,
        { timeOfDay: 'day' },
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(day.environment.timeOfDay).toBe('day');
    expect(day.actors.find(({ id }) => id === 'a-oni')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 10, counter: 10 }),
    );
    expect(
      day.log.find((entry) => entry.kind === 'attack' && entry.actorId === 'a-oni')?.actorHpChange,
    ).toBeUndefined();
    expect(day.actors.find(({ id }) => id === 'a-oni')?.hp.current).toBeLessThanOrEqual(50);
    expect(night.environment.timeOfDay).toBe('night');
    expect(night.actors.find(({ id }) => id === 'a-oni')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:burn' }),
    );
    expect(night.actors.find(({ id }) => id === 'a-oni')?.hp.current).toBe(96);
    expect(statusHeal.log.some((entry) => entry.kind === 'heal')).toBe(false);
  });

  it('blocks ally healing on a sun-exposed Oni and updates world daylight at sunset', () => {
    const content = loadOfficialContent();
    const race = content.races.get('oni')!;
    const oni = actor('z-oni', 'party', {
      speciesId: 'oni',
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      hp: { current: 40, maximum: 100 },
      nextEventAt: 1_000,
      actions: [],
    });
    const healer = actor('a-healer', 'party', {
      actions: [
        {
          id: 'test:heal-ally',
          name: 'Cura',
          kind: 'heal',
          target: 'lowest_ally_hp',
          intervalMs: 1_000,
          accuracy: 1,
          healing: 25,
        },
      ],
      hp: { current: 100, maximum: 100 },
      actionPriority: ['test:heal-ally'],
    });
    const healed = advanceCombat(
      createCombatState(
        'oni-sunlight-blocked-support',
        [healer, oni, actor('enemy', 'enemy', { actions: [], nextEventAt: 1_000 })],
        116,
        { timeOfDay: 'day' },
        [...content.enemyTags.values()],
      ),
      0,
    );
    const crossing = advanceCombat(
      createCombatState(
        'world-daylight-sunset',
        [
          actor('a-oni', 'party', {
            speciesId: 'oni',
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            nextEventAt: 1_000,
            actions: [],
          }),
          actor('z-foe', 'enemy', { nextEventAt: 2_000, actions: [] }),
        ],
        117,
        {},
        [...content.enemyTags.values()],
        undefined,
        Date.UTC(2026, 11, 5, 17, 59, 59),
      ),
      1_000,
    );

    expect(healed.actors.find(({ id }) => id === 'z-oni')?.hp.current).toBe(40);
    expect(healed.log.find((entry) => entry.kind === 'heal')?.hpChange).toEqual({
      before: 40,
      after: 40,
    });
    expect(crossing.environment.timeOfDay).toBe('night');
    expect(crossing.actors.find(({ id }) => id === 'a-oni')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:burn' }),
    );
  });

  it('respects racial immunity when the environment applies a status', () => {
    const content = loadOfficialContent();
    const race = content.races.get('vampire')!;
    const immunity = {
      id: 'test:solar-burn-immunity',
      category: 'behavior' as const,
      name: 'Solar burn immunity',
      description: 'Test immunity for environment-applied status.',
      origin: 'test',
      activationConditions: ['incoming Burn'],
      eventsObserved: ['status.incoming'],
      modifiers: [
        {
          id: 'solar-burn-immunity',
          event: 'status.incoming',
          conditions: [{ path: 'status.id', op: 'eq' as const, value: 'core:burn' }],
          interactionId: 'test:solar-burn-immunity',
          potency: 1,
          priority: 100,
          effect: { type: 'status_immunity' as const, value: 'core:burn' },
        },
      ],
      interactions: [{ id: 'test:solar-burn-immunity', counterplay: 'test' }],
      requirements: [],
      properties: [],
    };
    const immuneVampire = actor('a-immune-vampire', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id, immunity.id],
      hp: { current: 500, maximum: 1_000 },
      actions: [],
    });
    const result = advanceCombat(
      createCombatState(
        'vampire-sunlight-immunity',
        [immuneVampire, actor('z-foe', 'enemy', { actions: [] })],
        113,
        { timeOfDay: 'day' },
        [...content.enemyTags.values(), immunity],
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-immune-vampire')?.effects).toEqual([]);
  });

  it('doubles received debuff duration for Nephalem without extending buffs', () => {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const nephalem = actor('z-nephalem', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      position: { x: 0, y: 0 },
      actions: [],
      nextEventAt: 1_000,
    });
    const nearby = actor('b-nearby', 'party', {
      position: { x: 1, y: 0 },
      actions: [],
      nextEventAt: 1_000,
    });
    const distant = actor('c-distant', 'party', {
      position: { x: 2, y: 0 },
      actions: [],
      nextEventAt: 1_000,
    });
    const immune = actor('d-immune', 'party', {
      position: { x: -1, y: 0 },
      statusImmunities: ['core:fragile'],
      actions: [],
      nextEventAt: 1_000,
    });
    const alreadyAffected = actor('e-affected', 'party', {
      position: { x: 0, y: 1 },
      effects: [{ id: 'core:fragile', category: 'debuff', potency: 10, counter: 10 }],
      actions: [],
      nextEventAt: 1_000,
    });
    const dead = actor('f-dead', 'party', {
      position: { x: 0, y: -1 },
      hp: { current: 0, maximum: 100 },
      actions: [],
      nextEventAt: 1_000,
    });
    const incoming: CombatAction = {
      id: 'test:debuff-and-buff',
      name: 'Debuff and buff',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [
        { id: 'core:fragile', category: 'debuff', potency: 2, counter: 2, expiresAt: 2_000 },
        { id: 'core:attack-increase', category: 'buff', potency: 2, counter: 2 },
      ],
    };
    const attacker = actor('a-attacker', 'enemy', {
      actions: [incoming],
      actionPriority: [incoming.id],
      position: { x: 10, y: 0 },
    });
    const state = createCombatState(
      'nephalem-debuff-duration',
      [attacker, nearby, distant, immune, alreadyAffected, dead, nephalem],
      37,
      {},
      [...content.enemyTags.values()],
    );
    state.statusRegistry = undefined;
    const result = advanceCombat(state, 0);
    const effects = result.actors.find((entry) => entry.id === 'z-nephalem')?.effects;
    const nearbyEffects = result.actors.find((entry) => entry.id === 'b-nearby')?.effects;
    const distantEffects = result.actors.find((entry) => entry.id === 'c-distant')?.effects;
    const immuneEffects = result.actors.find((entry) => entry.id === 'd-immune')?.effects;
    const alreadyAffectedEffects = result.actors.find(
      (entry) => entry.id === 'e-affected',
    )?.effects;
    const deadEffects = result.actors.find((entry) => entry.id === 'f-dead')?.effects;

    expect(effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:fragile', counter: 4, expiresAt: undefined }),
        expect.objectContaining({ id: 'core:attack-increase', counter: 2, expiresAt: undefined }),
      ]),
    );
    expect(nearbyEffects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', counter: 4 }),
    );
    expect(distantEffects).not.toContainEqual(expect.objectContaining({ id: 'core:fragile' }));
    expect(immuneEffects).toEqual([]);
    expect(alreadyAffectedEffects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 10, counter: 10 }),
    );
    expect(deadEffects).toEqual([]);
  });

  it('records the use limit for a Nephalem tragedy copy rule', () => {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const nearbyRuleId = 'race:nephalem-tragedy:nearby-debuff';
    const tagRegistry = [...content.enemyTags.values()].map((tag) =>
      tag.id !== race.combatTag!.id
        ? tag
        : {
            ...tag,
            modifiers: tag.modifiers.map((modifier) =>
              modifier.id === nearbyRuleId
                ? {
                    ...modifier,
                    maxUsesPerCombat: 1,
                    effect: { ...modifier.effect, value: {} },
                  }
                : modifier,
            ),
          },
    );
    const debuff: CombatAction = {
      id: 'test:two-debuffs',
      name: 'Two debuffs',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [
        { id: 'core:fragile', category: 'debuff', potency: 1, counter: 2 },
        { id: 'core:stun', category: 'debuff', potency: 1, counter: 2 },
      ],
    };
    const result = advanceCombat(
      createCombatState(
        'nephalem-copy-use-limit',
        [
          actor('a-attacker', 'enemy', {
            actions: [debuff],
            actionPriority: [debuff.id],
            position: { x: 10, y: 0 },
          }),
          actor('b-nearby', 'party', {
            actions: [],
            nextEventAt: 1_000,
            position: { x: 1, y: 0 },
          }),
          actor('z-nephalem', 'party', {
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            actions: [],
            nextEventAt: 1_000,
            position: { x: 0, y: 0 },
          }),
        ],
        38,
        {},
        tagRegistry,
      ),
      0,
    );

    expect(
      result.actors.find((entry) => entry.id === 'z-nephalem')?.tagUseCounts?.[nearbyRuleId],
    ).toBe(1);
    expect(result.actors.find((entry) => entry.id === 'b-nearby')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
    expect(result.actors.find((entry) => entry.id === 'b-nearby')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:stun' }),
    );
  });

  it('does not copy a Nephalem tragedy beyond adjacency', () => {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const tagRegistry = [...content.enemyTags.values()].map((tag) =>
      tag.id !== race.combatTag!.id
        ? tag
        : {
            ...tag,
            modifiers: tag.modifiers.map((modifier) =>
              modifier.id === 'race:nephalem-tragedy:nearby-debuff'
                ? { ...modifier, effect: { ...modifier.effect, value: true } }
                : modifier,
            ),
          },
    );
    const debuff: CombatAction = {
      id: 'test:isolated-debuff',
      name: 'Isolated debuff',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:fragile', category: 'debuff', potency: 1, counter: 2 }],
    };
    const result = advanceCombat(
      createCombatState(
        'nephalem-no-nearby-witnesses',
        [
          actor('a-attacker', 'enemy', {
            actions: [debuff],
            actionPriority: [debuff.id],
            position: { x: 10, y: 0 },
          }),
          actor('z-nephalem', 'party', {
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            actions: [],
            nextEventAt: 1_000,
            position: { x: 0, y: 0 },
          }),
        ],
        38,
        {},
        tagRegistry,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'z-nephalem')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', counter: 4 }),
    );
    expect(
      result.log.find(({ actorId }) => actorId === 'a-attacker')?.effectsApplied,
    ).not.toContain('a-attacker:core:fragile');
  });

  it('copies observed status within a configured same-side range', () => {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const tagRegistry = [...content.enemyTags.values()].map((tag) =>
      tag.id !== race.combatTag!.id
        ? tag
        : {
            ...tag,
            modifiers: tag.modifiers.map((modifier) =>
              modifier.id === 'race:nephalem-tragedy:nearby-debuff'
                ? {
                    ...modifier,
                    effect: {
                      ...modifier.effect,
                      value: { range: 2, scope: 'same_side', recursive: false },
                    },
                  }
                : modifier,
            ),
          },
    );
    const debuff: CombatAction = {
      id: 'test:configured-copy',
      name: 'Configured copy',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:fragile', category: 'debuff', potency: 1, counter: 2 }],
    };
    const result = advanceCombat(
      createCombatState(
        'nephalem-copy-same-side-range',
        [
          actor('a-attacker', 'enemy', {
            actions: [debuff],
            actionPriority: [debuff.id],
            position: { x: 10, y: 0 },
          }),
          actor('b-same-side', 'party', { actions: [], position: { x: 2, y: 0 } }),
          actor('y-opposite-side', 'enemy', { actions: [], position: { x: 1, y: 0 } }),
          actor('z-nephalem', 'party', {
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            actions: [],
            position: { x: 0, y: 0 },
          }),
        ],
        39,
        {},
        tagRegistry,
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'b-same-side')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
    expect(
      result.actors.find((entry) => entry.id === 'y-opposite-side')?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:fragile' }));
  });

  it('allows opposing-side status copies to propagate recursively when configured', () => {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const tagRegistry = [...content.enemyTags.values()].map((tag) =>
      tag.id !== race.combatTag!.id
        ? tag
        : {
            ...tag,
            modifiers: tag.modifiers.map((modifier) =>
              modifier.id === 'race:nephalem-tragedy:nearby-debuff'
                ? {
                    ...modifier,
                    effect: {
                      ...modifier.effect,
                      value: { range: 1, scope: 'opposing_side', recursive: true },
                    },
                  }
                : modifier,
            ),
          },
    );
    const debuff: CombatAction = {
      id: 'test:recursive-copy',
      name: 'Recursive copy',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:fragile', category: 'debuff', potency: 1, counter: 2 }],
    };
    const result = advanceCombat(
      createCombatState(
        'nephalem-copy-recursive-opposing-side',
        [
          actor('a-attacker', 'enemy', {
            actions: [debuff],
            actionPriority: [debuff.id],
            position: { x: 10, y: 0 },
          }),
          actor('b-nephalem', 'party', {
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            actions: [],
            position: { x: 0, y: 0 },
          }),
          actor('c-nephalem', 'enemy', {
            tags: [...(race.combatTags ?? []), race.combatTag!.id],
            actions: [],
            position: { x: 1, y: 0 },
          }),
          actor('d-final-recipient', 'party', { actions: [], position: { x: 2, y: 0 } }),
        ],
        40,
        {},
        tagRegistry,
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'c-nephalem')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
    expect(result.actors.find((entry) => entry.id === 'd-final-recipient')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
  });

  it('reduces the potency and duration of direct Mana and Aura effects under Celestial Restriction', () => {
    const energyEffect: CombatAction = {
      id: 'test:mana-binding',
      name: 'Mana binding',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['energy', 'mana'],
      effects: [{ id: 'core:stun', category: 'control', potency: 10, counter: 10 }],
    };
    const result = advanceCombat(
      createCombatState(
        'celestial-direct-energy-resistance',
        [
          actor('energy-user', 'party', {
            actions: [energyEffect],
            actionPriority: [energyEffect.id],
          }),
          actor('celestial-restriction', 'enemy', {
            actions: [],
            directEnergyEffectMultiplier: 0.2,
          }),
        ],
        52,
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'celestial-restriction')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:stun', potency: 2, counter: 2 }),
      ]),
    );
  });

  it.each(['enemy', 'lowest_enemy_hp'] as const)(
    'prioritizes Nephalem for enemy attacks targeting %s',
    (target) => {
      const content = loadOfficialContent();
      const race = content.races.get('nephalem')!;
      const attack: CombatAction = { ...strike, id: 'test:locked-strike', target };
      const attacker = actor('a-attacker', 'enemy', {
        actions: [attack],
        actionPriority: [attack.id],
      });
      const decoy = actor('a-decoy', 'party', {
        hp: { current: 10, maximum: 100 },
        actions: [],
      });
      const nephalem = actor('z-nephalem', 'party', {
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        actions: [],
      });
      const result = advanceCombat(
        createCombatState(
          `nephalem-target-priority:${target}`,
          [attacker, decoy, nephalem],
          43,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );

      expect(result.actors.find((entry) => entry.id === 'z-nephalem')?.hp.current).toBe(60);
      expect(result.actors.find((entry) => entry.id === 'a-decoy')?.hp.current).toBe(10);
    },
  );

  it('makes enemy actions prioritize a Giant as an obvious target', () => {
    const content = loadOfficialContent();
    const race = content.races.get('giant')!;
    const fullTag = content.enemyTags.get(race.combatTag!.id)!;
    const giantTargetRule = fullTag.modifiers.find(({ id }) => id === 'giant-force-priority')!;
    const targetingOnlyTag: EnemyTagDefinition = { ...fullTag, modifiers: [giantTargetRule] };
    const attack: CombatAction = { ...strike, target: 'lowest_enemy_hp' };
    const attacker = actor('a-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
    });
    const decoy = actor('a-decoy', 'party', {
      hp: { current: 10, maximum: 100 },
      actions: [],
    });
    const giant = actor('z-giant', 'party', {
      tags: [targetingOnlyTag.id],
      actions: [],
    });
    const result = advanceCombat(
      createCombatState('giant-obvious-target', [attacker, decoy, giant], 744, {}, [
        targetingOnlyTag,
      ]),
      0,
    );

    expect(result.actors.find(({ id }) => id === giant.id)?.hp.current).toBe(60);
    expect(result.actors.find(({ id }) => id === decoy.id)?.hp.current).toBe(10);
  });

  it('keeps normal duration when an incoming-status tag grants another effect type', () => {
    const content = loadOfficialContent();
    const tagId = 'race:test-status-immunity';
    const tagRegistry = loadTagRegistry([
      ...content.enemyTags.values(),
      {
        id: tagId,
        category: 'behavior',
        name: 'Status observer',
        description: 'Test-only status rule.',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['status.incoming'],
        modifiers: [
          {
            id: `${tagId}:rule`,
            event: 'status.incoming',
            conditions: [{ path: 'status.category', op: 'eq', value: 'debuff' }],
            interactionId: `${tagId}:interaction`,
            potency: 1,
            priority: 0,
            effect: { type: 'status_immunity', value: 'core:poison' },
          },
        ],
        interactions: [{ id: `${tagId}:interaction`, counterplay: 'test' }],
        requirements: [],
        properties: [],
      },
    ]);
    const incoming: CombatAction = {
      id: 'test:debuff',
      name: 'Debuff',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:fragile', category: 'debuff', potency: 2, counter: 2 }],
    };
    const attacker = actor('a-attacker', 'party', {
      actions: [incoming],
      actionPriority: [incoming.id],
    });
    const observer = actor('z-observer', 'enemy', {
      tags: [tagId],
      actions: [],
      nextEventAt: 1_000,
    });
    const result = advanceCombat(
      createCombatState('non-duration-status-rule', [attacker, observer], 41, {}, tagRegistry),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-observer')?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:fragile', counter: 2 })]),
    );
  });

  it('lets an Angel obey a higher-level celestial ally through shared target focus', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const focusTarget = actor('z-superior-focus', 'enemy', { actions: [] });
    const ordinaryTarget = actor('a-ordinary-target', 'enemy', { actions: [] });
    const angelTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const superior = actor('a-celestial-superior', 'party', {
      level: 11,
      tags: angelTags,
      actions: [],
      actionPriority: [],
      lastTargetId: focusTarget.id,
    });
    const subordinate = actor('b-celestial-subordinate', 'party', {
      level: 10,
      tags: angelTags,
      actions: [strike],
      actionPriority: [strike.id],
    });
    const result = advanceCombat(
      createCombatState(
        'angel-obedience-focus',
        [superior, subordinate, ordinaryTarget, focusTarget],
        1_380,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(
      result.log.find(
        ({ actorId, actionId }) => actorId === subordinate.id && actionId === strike.id,
      )?.targetId,
    ).toBe(focusTarget.id);
  });

  it('applies Angel defiance statuses with the global stun duration cap', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const angelTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const leaderAction = { ...strike, id: 'test:celestial-superior-order' };
    const superior = actor('a-celestial-superior', 'party', {
      level: 11,
      tags: angelTags,
      actions: [leaderAction],
      actionPriority: [leaderAction.id],
    });
    const subordinate = actor('b-celestial-defiant', 'party', {
      level: 10,
      tags: angelTags,
      racialPreferences: { angelObedience: 'defy' },
      actions: [strike],
      actionPriority: [strike.id],
      nextEventAt: 1_000,
    });
    const target = actor('z-command-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'angel-defiance-order',
        [superior, subordinate, target],
        1_381,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );
    const order = result.log.find(
      ({ actorId, actionId }) => actorId === superior.id && actionId === leaderAction.id,
    );

    expect(order?.effectsApplied).toEqual(
      expect.arrayContaining([`${subordinate.id}:core:stun`, `${subordinate.id}:core:fragile`]),
    );
    expect(result.actors.find(({ id }) => id === subordinate.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:stun', potency: 1, counter: 5 }),
        expect.objectContaining({ id: 'core:fragile', potency: 8, counter: 8 }),
      ]),
    );
  });

  it('executes Angel Expurgo on physical contact and amplifies its effects against malign targets', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const contact: CombatAction = {
      id: 'test:angel-contact',
      name: 'Contact strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 40,
        channel: 'physical',
        subtype: 'other',
        properties: [],
        origin: { kind: 'ability', id: 'test:angel-contact' },
      },
    };
    const registry = [...content.enemyTags.values()];
    const fight = (tags: string[], action = contact, statusImmunities: string[] = []) =>
      advanceCombat(
        createCombatState(
          `angel-expurgo:${tags.join(',')}:${action.id}`,
          [
            actor('a-angel', 'party', {
              tags: [...(race.combatTags ?? []), race.combatTag!.id],
              actions: [action],
              actionPriority: [action.id],
            }),
            actor('z-target', 'enemy', {
              tags,
              actions: [],
              statusImmunities,
              hp: { current: 10_000, maximum: 10_000 },
              nextEventAt: 1_000,
            }),
          ],
          907,
          {},
          registry,
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    expect(content.enemies.get('core:ashen-sovereign')?.tags).toContain('base:malignant');
    const ordinary = fight([]);
    expect(
      ordinary.log.find(
        ({ actorId, actionId }) => actorId === 'a-angel' && actionId === contact.id,
      ),
    ).toMatchObject({ damageInitial: 40, damageFinal: 100 });
    expect(ordinary.actors.find(({ id }) => id === 'z-target')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds', potency: 3, counter: 1 }),
        expect.objectContaining({ id: 'core:fragile', potency: 3, counter: 1 }),
      ]),
    );

    const malignant = fight(['base:malignant']);
    expect(
      malignant.log.find(
        ({ actorId, actionId }) => actorId === 'a-angel' && actionId === contact.id,
      ),
    ).toMatchObject({ damageInitial: 40, damageFinal: 200 });
    expect(malignant.actors.find(({ id }) => id === 'z-target')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds', potency: 6, counter: 2 }),
        expect.objectContaining({ id: 'core:fragile', potency: 6, counter: 2 }),
        expect.objectContaining({ id: 'core:stun', counter: 1 }),
        expect.objectContaining({ id: 'core:burn', potency: 7, counter: 6 }),
      ]),
    );

    const ranged = fight([], { ...contact, id: 'test:angel-ranged', kind: 'ranged' });
    expect(
      ranged.log.find(
        ({ actorId, actionId }) => actorId === 'a-angel' && actionId === 'test:angel-ranged',
      )?.damageFinal,
    ).toBe(40);
    const rangedEffects = ranged.actors.find(({ id }) => id === 'z-target')?.effects ?? [];
    expect(rangedEffects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds' }),
        expect.objectContaining({ id: 'core:fragile' }),
        expect.objectContaining({ id: 'core:stun' }),
        expect.objectContaining({ id: 'core:burn', potency: 7 }),
      ]),
    );

    const ethereal = fight(['base:ethereal']);
    expect(
      ethereal.log.find(
        ({ actorId, actionId }) => actorId === 'a-angel' && actionId === contact.id,
      ),
    ).toMatchObject({ damageInitial: 40, damageFinal: 100 });
    expect(ethereal.actors.find(({ id }) => id === 'z-target')?.state).toBe('alive');

    const hiddenEthereal = fight(['base:ethereal', 'base:invisible']);
    expect(
      hiddenEthereal.log.find(
        ({ actorId, actionId }) => actorId === 'a-angel' && actionId === contact.id,
      )?.blocked,
    ).toBe(true);

    const immune = fight([], contact, ['core:painful-wounds']);
    const immuneEffects = immune.actors.find(({ id }) => id === 'z-target')?.effects ?? [];
    expect(immuneEffects).not.toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds' }),
    );
    expect(immuneEffects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 3 }),
    );
  });

  it('runs Angel Halo weapon gains and spends eight Charge on light or sacred hits', () => {
    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    const registry = [...content.enemyTags.values()];
    const weaponStrike: CombatAction = {
      ...strike,
      damage: {
        ...strike.damage!,
        amount: 1,
        origin: { kind: 'weapon', id: 'test:angel-sword' },
      },
    };
    const haloStrike: CombatAction = {
      id: 'test:angel-holy-strike',
      name: 'Holy strike',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['holy'],
      damage: {
        amount: 1,
        channel: 'magical',
        element: 'light',
        properties: ['holy'],
        origin: { kind: 'ability', id: 'test:angel-holy-strike' },
      },
    };
    const lightOnly: CombatAction = {
      ...haloStrike,
      id: 'test:angel-light-only',
      properties: [],
      damage: { ...haloStrike.damage!, properties: [] },
    };
    const sacredOnly: CombatAction = {
      ...haloStrike,
      id: 'test:angel-sacred-only',
      properties: ['sacred'],
      damage: { ...haloStrike.damage!, element: undefined, properties: ['sacred'] },
    };
    const resolve = (
      action: CombatAction,
      charge = 0,
      statusImmunities: string[] = [],
      angelEffects?: AppliedCombatEffect[],
      targetEffects: AppliedCombatEffect[] = [],
    ) => {
      const state = createCombatState(
        `angel-halo:${action.id}:${charge}`,
        [
          actor('angel', 'party', {
            tags: [angelTag.id],
            actions: [action],
            actionPriority: [action.id],
            effects:
              angelEffects ??
              (charge > 0
                ? [{ id: 'core:charge', category: 'buff', potency: charge, counter: 99 }]
                : []),
          }),
          actor('target', 'enemy', { actions: [], statusImmunities, effects: targetEffects }),
        ],
        908,
        {},
        registry,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      );
      if (
        angelEffects?.some((effect) => effect.id === 'core:charge' && effect.potency === undefined)
      ) {
        state.actors
          .find(({ id }) => id === 'angel')!
          .effects.find(({ id }) => id === 'core:charge')!.potency = undefined;
      }
      return advanceCombat(state, 0);
    };

    const armed = resolve(weaponStrike);
    const armedAngel = armed.actors.find(({ id }) => id === 'angel')!;
    expect(armedAngel.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge', potency: 2, counter: 1 }),
        expect.objectContaining({ id: 'core:attack-increase', potency: 2, counter: 1 }),
      ]),
    );

    const charged = resolve(haloStrike, 12);
    const chargedHit = charged.log.find(
      ({ actorId, actionId }) => actorId === 'angel' && actionId === haloStrike.id,
    );
    expect(chargedHit?.effectsApplied).toEqual(
      expect.arrayContaining(['charge-consumed:core:charge', 'target:core:rupture']),
    );

    for (const action of [lightOnly, sacredOnly]) {
      const result = resolve(action, 8);
      expect(
        result.log.find(({ actorId, actionId }) => actorId === 'angel' && actionId === action.id)
          ?.effectsApplied,
      ).toContain('target:core:rupture');
    }

    const underfunded = resolve(haloStrike, 7);
    expect(
      underfunded.log.find(
        ({ actorId, actionId }) => actorId === 'angel' && actionId === haloStrike.id,
      )?.effectsApplied,
    ).not.toContain('target:core:rupture');
    expect(underfunded.actors.find(({ id }) => id === 'angel')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 7 }),
    );

    const uncharged = resolve(haloStrike);
    expect(
      uncharged.log.find(
        ({ actorId, actionId }) => actorId === 'angel' && actionId === haloStrike.id,
      )?.effectsApplied,
    ).not.toContain('target:core:rupture');

    const immune = resolve(haloStrike, 8, ['core:rupture']);
    const immuneHit = immune.log.find(
      ({ actorId, actionId }) => actorId === 'angel' && actionId === haloStrike.id,
    );
    expect(immuneHit?.effectsApplied).not.toContain('charge-consumed:core:charge');
    expect(immune.actors.find(({ id }) => id === 'angel')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 8 }),
    );

    const defaultPotency = resolve(
      haloStrike,
      0,
      [],
      [{ id: 'core:charge', category: 'buff', counter: 99 }],
    );
    expect(
      defaultPotency.log.find(
        ({ actorId, actionId }) => actorId === 'angel' && actionId === haloStrike.id,
      )?.effectsApplied,
    ).not.toContain('target:core:rupture');
    expect(defaultPotency.actors.find(({ id }) => id === 'angel')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: undefined }),
    );

    const strongerRupture = resolve(haloStrike, 8, [], undefined, [
      { id: 'core:rupture', category: 'debuff', potency: 2, counter: 99 },
    ]);
    expect(
      strongerRupture.log.find(
        ({ actorId, actionId }) => actorId === 'angel' && actionId === haloStrike.id,
      )?.effectsApplied,
    ).not.toContain('charge-consumed:core:charge');
    expect(strongerRupture.actors.find(({ id }) => id === 'angel')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 8 }),
    );
  });

  it('charges paid target effects from any declared status resource', () => {
    const tokenCostTag: EnemyTagDefinition = {
      id: 'race:test-token-cost',
      category: 'behavior',
      name: 'Token cost',
      description: 'Applies a target effect by spending a reusable status resource.',
      origin: 'test',
      activationConditions: ['a damage event resolves'],
      eventsObserved: ['damage.dealt'],
      modifiers: [
        {
          id: 'test-token-cost:blessing',
          event: 'damage.dealt',
          conditions: [],
          interactionId: 'test-token-cost:blessing',
          potency: 1,
          priority: 1,
          effect: {
            type: 'on_target_effect',
            value: {
              status: { id: 'core:blessing', category: 'buff', potency: 1, counter: 3 },
              cost: { statusId: 'mod:token', amount: 1 },
            },
          },
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    };
    const result = advanceCombat(
      createCombatState(
        'generic-paid-target-effect',
        [
          actor('source', 'party', {
            tags: [tokenCostTag.id],
            effects: [{ id: 'mod:token', category: 'buff', potency: 2, counter: 99 }],
          }),
          actor('target', 'enemy', { actions: [] }),
        ],
        908,
        {},
        [tokenCostTag],
        [...loadOfficialContent().effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === 'source')?.effects).toContainEqual(
      expect.objectContaining({ id: 'mod:token', potency: 1 }),
    );
    expect(result.log[0]?.effectsApplied).toContain('status-consumed:mod:token');
    expect(result.log[0]?.effectsApplied).not.toContain('charge-consumed:core:charge');
  });

  it('builds Angel Charge from weapon hits and spends it automatically on a Light strike', () => {
    const content = loadOfficialContent();
    const angelRace = content.races.get('angel')!;
    const lightStrike: CombatAction = {
      id: 'test:angel-charge-funded-light-strike',
      name: 'Charge-funded Light strike',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      requirements: [{ path: 'actor.statusPotencies.core:charge', operator: 'gte', value: 8 }],
      properties: ['holy'],
      damage: {
        amount: 1,
        channel: 'magical',
        element: 'light',
        properties: ['holy'],
        origin: { kind: 'ability', id: 'test:angel-charge-funded-light-strike' },
      },
    };
    const angelCharacter = createCharacter({
      id: 'angel-halo-player',
      name: 'Angel Halo',
      raceId: 'angel',
      classId: 'wanderer',
    });
    angelCharacter.attributes.physical = {
      vigor: 10,
      resistance: 1,
      speed: 10,
      dexterity: 10,
      precision: 10,
      strength: 10,
    };
    angelCharacter.equipment.primary = 'gear:iron-maul';
    const angelPlayer = createCharacterCombatActor(
      angelCharacter,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [lightStrike],
      angelRace,
    );
    const weaponAction = angelPlayer.actions.find(
      ({ damage }) => damage?.origin?.kind === 'weapon',
    )!;
    weaponAction.maxUsesPerCombat = 4;
    angelPlayer.actionPriority = [weaponAction.id, lightStrike.id];
    expect(angelPlayer.tags).toContain('race:angel-halo-genesi');
    expect(weaponAction.damage?.origin?.kind).toBe('weapon');

    const state = createCombatState(
      'angel-charge-build-and-spend',
      [
        angelPlayer,
        actor('target', 'enemy', {
          hp: { current: 10_000, maximum: 10_000 },
          actions: [],
          nextEventAt: 1_000_000,
        }),
      ],
      908,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const charged = advanceCombat(state, 3_000);
    const chargedAngel = charged.actors.find(({ id }) => id === angelPlayer.id)!;
    expect(
      charged.log.filter(
        ({ actorId, actionId }) => actorId === angelPlayer.id && actionId === weaponAction.id,
      ),
    ).toHaveLength(4);
    expect(chargedAngel.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 8 }),
    );

    const spent = advanceCombat(charged, 4_000);
    expect(
      spent.log.find(
        ({ actorId, actionId }) => actorId === angelPlayer.id && actionId === lightStrike.id,
      )?.effectsApplied,
    ).toEqual(expect.arrayContaining(['charge-consumed:core:charge', 'target:core:rupture']));
    expect(spent.actors.find(({ id }) => id === 'target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:rupture', potency: 1 }),
    );
    expect(spent.actors.find(({ id }) => id === angelPlayer.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('forbids Angel necromancy and uses the default duration for Halo provocation', () => {
    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    const necromancy: CombatAction = {
      ...strike,
      id: 'test:angel-necromancy',
      kind: 'magic',
      properties: ['necromancy'],
    };
    const physical: CombatAction = { ...strike, id: 'test:angel-physical' };
    const angel = actor('angel', 'party', {
      tags: [angelTag.id],
      actions: [necromancy, physical],
      actionPriority: [necromancy.id, physical.id],
    });
    const enemy = actor('enemy', 'enemy', { actions: [] });
    const initial = createCombatState('angel-celestial-restrictions', [angel, enemy], 909, {}, [
      ...content.enemyTags.values(),
    ]);
    expect(initial.actors.find(({ id }) => id === 'enemy')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:taunt', potency: 15, counter: 1 }),
    );

    const result = advanceCombat(initial, 0);
    expect(
      result.log.some(({ actorId, actionId }) => actorId === 'angel' && actionId === necromancy.id),
    ).toBe(false);
    expect(
      result.log.some(({ actorId, actionId }) => actorId === 'angel' && actionId === physical.id),
    ).toBe(true);
  });

  it('lets an Angel Halo reveal its bearer when enemies target concealment', () => {
    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    for (const concealment of ['base:invisible', 'base:camouflaged']) {
      const attacker = actor(`attacker:${concealment}`, 'party', {
        actions: [strike],
        actionPriority: [strike.id],
      });
      const angel = actor(`angel:${concealment}`, 'enemy', {
        tags: [angelTag.id, concealment],
        actions: [],
        nextEventAt: 10_000,
      });
      const result = advanceCombat(
        createCombatState(`angel-halo-disclosure:${concealment}`, [attacker, angel], 910, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );

      expect(result.log.find(({ actorId }) => actorId === attacker.id)).toMatchObject({
        kind: 'attack',
        blocked: false,
        targetId: angel.id,
      });
      expect(result.actors.find(({ id }) => id === angel.id)).toMatchObject({
        revealed: true,
        hp: { current: 66 },
      });
    }

    const angel = actor('angel:concealed-targeting', 'party', {
      tags: [angelTag.id],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const concealedEnemy = actor('enemy:concealed-targeting', 'enemy', {
      tags: ['base:invisible'],
      actions: [],
      nextEventAt: 10_000,
    });
    const unaffected = advanceCombat(
      createCombatState('angel-halo-does-not-reveal-enemies', [angel, concealedEnemy], 911, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(unaffected.log.find(({ actorId }) => actorId === angel.id)).toMatchObject({
      kind: 'action_skipped',
      targetId: concealedEnemy.id,
    });
    expect(unaffected.actors.find(({ id }) => id === concealedEnemy.id)?.revealed).toBeUndefined();
  });

  it('executes a surviving malignant target with Angel Expurgo, but adds nothing to a fatal hit', () => {
    const content = loadOfficialContent();
    const angelTag = content.enemyTags.get('race:angel-halo-genesi')!;
    const action: CombatAction = {
      ...strike,
      id: 'test:angel-execution',
      damage: { ...strike.damage!, amount: 10 },
    };
    const resolve = (hp: number, amount: number) =>
      advanceCombat(
        createCombatState(
          `angel-execution:${hp}:${amount}`,
          [
            actor('angel', 'party', {
              tags: [angelTag.id],
              actions: [{ ...action, damage: { ...action.damage!, amount } }],
            }),
            actor('target', 'enemy', {
              tags: ['base:malignant'],
              hp: { current: hp, maximum: hp },
              actions: [],
            }),
          ],
          910,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    const executed = resolve(1_000, 10);
    expect(executed.actors.find(({ id }) => id === 'target')?.state).toBe('dead');
    expect(
      executed.log.find(({ actorId, actionId }) => actorId === 'angel' && actionId === action.id),
    ).toMatchObject({
      killed: true,
      effectsApplied: expect.arrayContaining(['executed:target']),
    });

    const alreadyFatal = resolve(100, 100);
    expect(alreadyFatal.actors.find(({ id }) => id === 'target')?.state).toBe('dead');
    expect(
      alreadyFatal.log.find(
        ({ actorId, actionId }) => actorId === 'angel' && actionId === action.id,
      )?.effectsApplied,
    ).not.toContain('executed:target');
  });

  it('doubles Burn duration applied by an Angel', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const angel = actor('a-angel', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [
        {
          id: 'test:burn',
          name: 'Burn',
          kind: 'support',
          target: 'enemy',
          intervalMs: 1_000,
          accuracy: 1,
          effects: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 2 }],
        },
      ],
      actionPriority: ['test:burn'],
    });
    const target = actor('z-target', 'enemy', { actions: [], nextEventAt: 1_000 });
    const result = advanceCombat(
      createCombatState('angel-halo-burn-duration', [angel, target], 47, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-target')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:burn', counter: 4, expiresAt: undefined }),
      ]),
    );
  });

  it('halves received Painful Wounds potency and duration for an Angel', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const angel = actor('z-angel', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
      nextEventAt: 1_000,
    });
    const attack: CombatAction = {
      id: 'test:painful-wounds',
      name: 'Painful Wounds',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [
        { id: 'core:painful-wounds', category: 'debuff', potency: 4, counter: 3, expiresAt: 3_000 },
      ],
    };
    const attacker = actor('a-attacker', 'enemy', {
      actions: [attack],
      actionPriority: [attack.id],
    });
    const result = advanceCombat(
      createCombatState('angel-genesi-painful-wounds', [attacker, angel], 49, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-angel')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'core:painful-wounds',
          potency: 2,
          counter: 1,
          expiresAt: undefined,
        }),
      ]),
    );
  });

  it.each(['heal', 'buff'] as const)(
    'grants Genesi blessings to both participants after an Angel %s action',
    (trigger) => {
      const content = loadOfficialContent();
      const race = content.races.get('angel')!;
      const action: CombatAction =
        trigger === 'heal'
          ? {
              id: 'test:angel-heal',
              name: 'Heal',
              kind: 'heal',
              target: 'ally',
              intervalMs: 1_000,
              accuracy: 1,
              healing: 5,
            }
          : {
              id: 'test:angel-buff',
              name: 'Support buff',
              kind: 'support',
              target: 'ally',
              intervalMs: 1_000,
              accuracy: 1,
              effects: [{ id: 'core:attack-increase', category: 'buff', potency: 1, counter: 2 }],
            };
      const angel = actor('a-angel', 'party', {
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        actions: [action],
        actionPriority: [action.id],
        hp: { current: 80, maximum: 100 },
      });
      const ally = actor('b-ally', 'party', {
        hp: { current: 80, maximum: 100 },
        actions: [],
        nextEventAt: 1_000,
      });
      const enemy = actor('z-enemy', 'enemy', { actions: [] });
      const supportState = createCombatState(
        `angel-genesi-support:${trigger}`,
        [angel, ally, enemy],
        53,
        {},
        [...content.enemyTags.values()],
      );
      delete supportState.statusRegistry;
      const result = advanceCombat(supportState, 0);
      for (const recipientId of ['a-angel', 'b-ally']) {
        const effects = result.actors.find((entry) => entry.id === recipientId)?.effects;
        expect(effects).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'core:blessing', potency: 4, counter: 1 }),
            expect.objectContaining({ id: 'core:protection', potency: 4, counter: 1 }),
          ]),
        );
      }
    },
  );

  it('grants a single set of Genesi buffs when an Angel heals itself', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const healing: CombatAction = {
      id: 'test:angel-self-heal',
      name: 'Self heal',
      kind: 'heal',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 5,
    };
    const angel = actor('a-angel', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [healing],
      actionPriority: [healing.id],
      hp: { current: 80, maximum: 100 },
    });
    const enemy = actor('z-enemy', 'enemy', { actions: [] });
    const selfHealState = createCombatState('angel-genesi-self-heal', [angel, enemy], 61, {}, [
      ...content.enemyTags.values(),
    ]);
    delete selfHealState.statusRegistry;
    const result = advanceCombat(selfHealState, 0);
    const effects = result.actors.find((entry) => entry.id === 'a-angel')?.effects;

    expect(effects?.filter((effect) => effect.id === 'core:blessing')).toHaveLength(1);
    expect(effects?.filter((effect) => effect.id === 'core:protection')).toHaveLength(1);
  });

  it('respects support-status immunity, preserves equal buffs, and ignores other reaction types', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const immunityTagId = 'test:support-blessing-immunity';
    const reactionTagId = 'test:support-other-reaction';
    const tagRegistry = loadTagRegistry([
      ...content.enemyTags.values(),
      {
        id: immunityTagId,
        category: 'behavior',
        name: 'Blessing resistance',
        description: 'Rejects Blessing.',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['status.incoming'],
        modifiers: [
          {
            id: `${immunityTagId}:rule`,
            event: 'status.incoming',
            conditions: [{ path: 'status.id', op: 'eq', value: 'core:blessing' }],
            interactionId: `${immunityTagId}:interaction`,
            potency: 1,
            priority: 0,
            effect: { type: 'status_immunity', value: 'core:blessing' },
          },
        ],
        interactions: [{ id: `${immunityTagId}:interaction`, counterplay: 'test' }],
        requirements: [],
        properties: [],
      },
      {
        id: reactionTagId,
        category: 'behavior',
        name: 'Other support reaction',
        description: 'A different support event effect type.',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['support.completed'],
        modifiers: [
          {
            id: `${reactionTagId}:rule`,
            event: 'support.completed',
            conditions: [],
            interactionId: `${reactionTagId}:interaction`,
            potency: 1,
            priority: 0,
            effect: { type: 'regeneration', value: 3 },
          },
        ],
        interactions: [{ id: `${reactionTagId}:interaction`, counterplay: 'test' }],
        requirements: [],
        properties: [],
      },
    ]);
    const healing: CombatAction = {
      id: 'test:angel-heal',
      name: 'Heal',
      kind: 'heal',
      target: 'ally',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 5,
    };
    const angel = actor('a-angel', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id, reactionTagId],
      actions: [healing],
      actionPriority: [healing.id],
      hp: { current: 80, maximum: 100 },
      effects: [
        { id: 'core:blessing', category: 'buff', potency: 4, counter: 2 },
        { id: 'core:protection', category: 'buff', potency: 4, counter: 2 },
      ],
    });
    const ally = actor('b-ally', 'party', {
      tags: [immunityTagId],
      hp: { current: 80, maximum: 100 },
      actions: [],
      nextEventAt: 1_000,
    });
    const enemy = actor('z-enemy', 'enemy', { actions: [] });
    const supportState = createCombatState(
      'angel-genesi-support-edges',
      [angel, ally, enemy],
      67,
      {},
      tagRegistry,
    );
    delete supportState.statusRegistry;
    const result = advanceCombat(supportState, 0);
    const angelEffects = result.actors.find((entry) => entry.id === 'a-angel')?.effects;
    const allyEffects = result.actors.find((entry) => entry.id === 'b-ally')?.effects;

    expect(angelEffects?.filter((effect) => effect.id === 'core:blessing')).toHaveLength(1);
    expect(angelEffects?.filter((effect) => effect.id === 'core:protection')).toHaveLength(1);
    expect(allyEffects?.some((effect) => effect.id === 'core:blessing')).toBe(false);
    expect(allyEffects?.some((effect) => effect.id === 'core:protection')).toBe(true);
    expect(allyEffects?.some((effect) => effect.id === 'test:support-other-reaction')).toBe(false);
  });

  it('adds three Genesi regeneration levels per resolved Angel turn', () => {
    const content = loadOfficialContent();
    const race = content.races.get('angel')!;
    const angel = actor('a-angel', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      hp: { current: 80, maximum: 100 },
    });
    const enemy = actor('z-enemy', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState('angel-genesi-regeneration', [angel, enemy], 59, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-angel')?.hp.current).toBe(83);
  });

  it.each(['core:poison', 'core:bleeding'])(
    'Slime rejects the %s status through its racial physiology',
    (statusId) => {
      const content = loadOfficialContent();
      const race = content.races.get('slime')!;
      const slime = actor('z-slime', 'party', {
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        actions: [],
      });
      const application: CombatAction = {
        id: `test:apply-${statusId}`,
        name: 'Apply status',
        kind: 'support',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        effects: [{ id: statusId, category: 'dot', potency: 2, counter: 3 }],
      };
      const attacker = actor('a-attacker', 'enemy', {
        actions: [application],
        actionPriority: [application.id],
      });
      const result = advanceCombat(
        createCombatState(`slime-immunity:${statusId}`, [attacker, slime], 71, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );

      expect(result.actors.find((entry) => entry.id === 'z-slime')?.effects).not.toContainEqual(
        expect.objectContaining({ id: statusId }),
      );
    },
  );

  it('Slime doubles Burn potency and keeps Burn and Freeze until explicitly removed', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slime = actor('z-slime', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
    });
    const application: CombatAction = {
      id: 'test:apply-slime-elements',
      name: 'Apply statuses',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [
        { id: 'core:burn', category: 'dot', potency: 2, counter: 1 },
        { id: 'core:freeze', category: 'control', potency: 1, counter: 1 },
      ],
    };
    const attacker = actor('a-attacker', 'enemy', {
      actions: [application],
      actionPriority: [application.id],
    });
    const result = advanceCombat(
      createCombatState('slime-elemental-reaction', [attacker, slime], 73, {}, [
        ...content.enemyTags.values(),
      ]),
      4_000,
    );
    const effects = result.actors.find((entry) => entry.id === 'z-slime')?.effects;

    expect(effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:burn', potency: 4, counter: 0, expiresAt: undefined }),
        expect.objectContaining({ id: 'core:freeze', counter: 0, expiresAt: undefined }),
      ]),
    );
  });

  it('preserves Slime Burn and Freeze statuses already present at combat start', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slime = actor('a-slime', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      effects: [
        { id: 'core:burn', category: 'dot', potency: 2, counter: 4, expiresAt: 4_000 },
        { id: 'core:freeze', category: 'control', potency: 1, counter: 2, expiresAt: 2_000 },
      ],
    });
    const state = createCombatState(
      'slime-persistent-start-status',
      [slime, actor('z-enemy', 'enemy')],
      74,
      {},
      [...content.enemyTags.values()],
    );
    const effects = state.actors.find((entry) => entry.id === 'a-slime')?.effects;

    expect(effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:burn', counter: 0, expiresAt: undefined }),
        expect.objectContaining({ id: 'core:freeze', counter: 0, expiresAt: undefined }),
      ]),
    );
  });

  it('applies acidic poison and Fragile when a Slime is struck in melee', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const attacker = actor('a-attacker', 'party', { actions: [strike] });
    const slime = actor('z-slime', 'enemy', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
    });
    const result = advanceCombat(
      createCombatState('slime-acid-contact', [attacker, slime], 83, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-attacker')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:poison', potency: 15, counter: 1 }),
        expect.objectContaining({ id: 'core:fragile', potency: 7, counter: 3 }),
      ]),
    );
  });

  it('does not transmit acid effects to ranged attackers who never touch the Slime', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const ranged: CombatAction = {
      ...strike,
      id: 'test:ranged-strike',
      name: 'Ranged strike',
      kind: 'ranged',
    };
    const attacker = actor('a-attacker', 'party', {
      actions: [ranged],
      actionPriority: [ranged.id],
    });
    const slime = actor('z-slime', 'enemy', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
    });
    const result = advanceCombat(
      createCombatState('slime-ranged-counterplay', [attacker, slime], 87, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-attacker')?.effects).toEqual([]);
  });

  it('adds four regeneration levels per resolved Slime turn', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slime = actor('a-slime', 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      hp: { current: 80, maximum: 100 },
    });
    const enemy = actor('z-enemy', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState('slime-regeneration', [slime, enemy], 89, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-slime')?.hp.current).toBe(84);
  });

  it('shares a nearby Slime target focus chosen by the highest-level hive member', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slimeTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const highSlime = actor('a-high-slime', 'party', {
      level: 50,
      tags: slimeTags,
      actions: [{ ...strike, id: 'test:lowest-hp', target: 'lowest_enemy_hp' }],
      actionPriority: ['test:lowest-hp'],
      position: { x: 0, y: 0 },
    });
    const lowSlime = actor('b-low-slime', 'party', {
      level: 5,
      tags: slimeTags,
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
      position: { x: 0, y: 1 },
    });
    const firstEnemy = actor('c-first-enemy', 'enemy', { actions: [] });
    const weakerEnemy = actor('d-weaker-enemy', 'enemy', {
      actions: [],
      hp: { current: 90, maximum: 100 },
    });

    const result = advanceCombat(
      createCombatState(
        'slime-shared-target-focus',
        [highSlime, lowSlime, firstEnemy, weakerEnemy],
        92,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      result.log.filter((entry) => entry.kind === 'attack').map((entry) => entry.targetId),
    ).toEqual(['d-weaker-enemy', 'd-weaker-enemy']);
    expect(result.actors.find((entry) => entry.id === 'a-high-slime')?.lastTargetId).toBe(
      'd-weaker-enemy',
    );
  });

  it.each([
    ['a distant hive member', { x: 5, y: 5 }, ['base:gelatinous', 'race:slime-acidic-body']],
    ['a non-Slime ally', { x: 0, y: 1 }, []],
  ])('does not share a target focus with %s', (_, followerPosition, followerTags) => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const leader = actor('a-high-slime', 'party', {
      level: 50,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [{ ...strike, id: 'test:lowest-hp', target: 'lowest_enemy_hp' }],
      actionPriority: ['test:lowest-hp'],
    });
    const follower = actor('b-follower', 'party', {
      level: 5,
      tags: followerTags,
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
      position: followerPosition,
    });
    const result = advanceCombat(
      createCombatState(
        'slime-no-shared-target-focus',
        [
          leader,
          follower,
          actor('c-first-enemy', 'enemy', { actions: [] }),
          actor('d-weaker-enemy', 'enemy', {
            actions: [],
            hp: { current: 90, maximum: 100 },
          }),
        ],
        93,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      result.log.find((entry) => entry.actorId === 'b-follower' && entry.kind === 'attack')
        ?.targetId,
    ).toBe('c-first-enemy');
  });

  it('follows the target chosen by the highest-level nearby Slime', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slimeTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const middleSlime = actor('a-middle-slime', 'party', {
      level: 20,
      tags: slimeTags,
      lastTargetId: 'c-first-enemy',
      nextEventAt: 1_000,
      position: { x: 0, y: 1 },
    });
    const highestSlime = actor('b-highest-slime', 'party', {
      level: 50,
      tags: slimeTags,
      lastTargetId: 'd-weaker-enemy',
      nextEventAt: 1_000,
      position: { x: 1, y: 0 },
    });
    const follower = actor('z-follower', 'party', {
      level: 5,
      tags: slimeTags,
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
      position: { x: 0, y: 0 },
    });
    const result = advanceCombat(
      createCombatState(
        'slime-level-hierarchy',
        [
          middleSlime,
          highestSlime,
          follower,
          actor('c-first-enemy', 'enemy', { actions: [] }),
          actor('d-weaker-enemy', 'enemy', { actions: [] }),
        ],
        94,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      result.log.find((entry) => entry.actorId === 'z-follower' && entry.kind === 'attack')
        ?.targetId,
    ).toBe('d-weaker-enemy');
  });

  it('breaks equal or missing Slime levels by stable ally id', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slimeTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const firstPeer = actor('a-peer', 'party', {
      tags: slimeTags,
      lastTargetId: 'c-first-enemy',
      nextEventAt: 1_000,
      position: { x: 0, y: 1 },
    });
    const secondPeer = actor('b-peer', 'party', {
      tags: slimeTags,
      lastTargetId: 'd-second-enemy',
      nextEventAt: 1_000,
      position: { x: 1, y: 0 },
    });
    const follower = actor('z-follower', 'party', {
      level: 5,
      tags: slimeTags,
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
      position: { x: 0, y: 0 },
    });
    const result = advanceCombat(
      createCombatState(
        'slime-level-tie',
        [
          firstPeer,
          secondPeer,
          follower,
          actor('c-first-enemy', 'enemy', { actions: [] }),
          actor('d-second-enemy', 'enemy', { actions: [] }),
        ],
        95,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      result.log.find((entry) => entry.actorId === 'z-follower' && entry.kind === 'attack')
        ?.targetId,
    ).toBe('c-first-enemy');
  });

  it('responds to emotional distress sensed from a nearby Slime', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slimeTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const victim = actor('b-distressed-slime', 'party', {
      tags: slimeTags,
      nextEventAt: 1_000,
      position: { x: 1, y: 0 },
      effects: [
        {
          id: 'core:terror',
          category: 'control',
          potency: 5,
          counter: 3,
          sourceActorId: 'z-controller',
        },
      ],
    });
    const follower = actor('z-empathic-slime', 'party', {
      level: 5,
      tags: slimeTags,
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
      position: { x: 0, y: 0 },
    });
    const result = advanceCombat(
      createCombatState(
        'slime-emotion-sense',
        [
          follower,
          victim,
          actor('a-decoy', 'enemy', { actions: [] }),
          actor('z-controller', 'enemy', { actions: [] }),
        ],
        97,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      result.log.find((entry) => entry.actorId === follower.id && entry.kind === 'attack')
        ?.targetId,
    ).toBe('z-controller');
  });

  it('chooses the strongest emotional signal and treats omitted potency as one', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slimeTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const run = (effects: CombatActor['effects'], seed: number) => {
      const distressedSlime = actor('b-distressed-slime', 'party', {
        tags: slimeTags,
        nextEventAt: 1_000,
        position: { x: 1, y: 0 },
        effects,
      });
      const follower = actor('z-empathic-slime', 'party', {
        level: 5,
        tags: slimeTags,
        actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
        actionPriority: ['test:first-enemy'],
        position: { x: 0, y: 0 },
      });
      const state = createCombatState(
        `slime-emotion-strength:${seed}`,
        [
          follower,
          distressedSlime,
          actor('a-decoy', 'enemy', { actions: [] }),
          actor('b-controller', 'enemy', { actions: [] }),
          actor('z-controller', 'enemy', { actions: [] }),
        ],
        seed,
        {},
        [...content.enemyTags.values()],
      );
      state.actors.find(({ id }) => id === distressedSlime.id)!.effects = structuredClone(effects);
      const result = advanceCombat(state, 0);

      return result.log.find((entry) => entry.actorId === follower.id && entry.kind === 'attack')
        ?.targetId;
    };
    const omittedPotency = {
      id: 'core:terror',
      category: 'control',
      counter: 3,
      sourceActorId: 'z-controller',
    };
    const explicitPotency = {
      id: 'core:charm',
      category: 'control',
      potency: 5,
      counter: 3,
      sourceActorId: 'b-controller',
    };

    expect(run([omittedPotency, explicitPotency], 99)).toBe('b-controller');
    expect(run([explicitPotency, omittedPotency], 100)).toBe('b-controller');
  });

  it('lets the highest-level Slime leader focus override an emotional signal', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const slimeTags = [...(race.combatTags ?? []), race.combatTag!.id];
    const distressedSlime = actor('b-distressed-slime', 'party', {
      tags: slimeTags,
      nextEventAt: 1_000,
      position: { x: 1, y: 0 },
      effects: [
        {
          id: 'core:terror',
          category: 'control',
          potency: 5,
          counter: 3,
          sourceActorId: 'z-controller',
        },
      ],
    });
    const leader = actor('a-leader', 'party', {
      level: 30,
      tags: slimeTags,
      lastTargetId: 'a-decoy',
      nextEventAt: 1_000,
      position: { x: 0, y: 1 },
    });
    const follower = actor('z-follower', 'party', {
      level: 5,
      tags: slimeTags,
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
      position: { x: 0, y: 0 },
    });
    const result = advanceCombat(
      createCombatState(
        'slime-leader-emotion-priority',
        [
          leader,
          distressedSlime,
          follower,
          actor('a-decoy', 'enemy', { actions: [] }),
          actor('z-controller', 'enemy', { actions: [] }),
        ],
        98,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      result.log.find((entry) => entry.actorId === follower.id && entry.kind === 'attack')
        ?.targetId,
    ).toBe('a-decoy');
  });

  it('falls back to ordinary targeting when a mod has malformed focus data', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const targetTag = structuredClone(content.enemyTags.get(race.combatTag!.id)!);
    const focusRule = targetTag.modifiers.find(
      (rule) => rule.interactionId === 'race:slime:hive-mind-focus',
    )!;
    focusRule.effect.value = { shareTargetFocus: {} };
    const tagRegistry = [...content.enemyTags.values()].map((tag) =>
      tag.id === targetTag.id ? targetTag : tag,
    );
    const slime = actor('a-slime', 'party', {
      level: 5,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
    });
    const result = advanceCombat(
      createCombatState(
        'slime-malformed-focus-config',
        [
          slime,
          actor('c-first-enemy', 'enemy', { actions: [] }),
          actor('d-second-enemy', 'enemy', { actions: [] }),
        ],
        96,
        {},
        tagRegistry,
      ),
      0,
    );

    expect(
      result.log.find((entry) => entry.actorId === 'a-slime' && entry.kind === 'attack')?.targetId,
    ).toBe('c-first-enemy');
  });

  it('falls back to ordinary targeting when a mod has malformed emotion-sensing data', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const targetTag = structuredClone(content.enemyTags.get(race.combatTag!.id)!);
    const focusRule = targetTag.modifiers.find(
      (rule) => rule.interactionId === 'race:slime:hive-mind-focus',
    )!;
    focusRule.effect.value = { senseAllyEmotions: {} };
    const tagRegistry = [...content.enemyTags.values()].map((tag) =>
      tag.id === targetTag.id ? targetTag : tag,
    );
    const slime = actor('a-slime', 'party', {
      level: 5,
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [{ ...strike, id: 'test:first-enemy', target: 'enemy' }],
      actionPriority: ['test:first-enemy'],
    });
    const result = advanceCombat(
      createCombatState(
        'slime-malformed-emotion-config',
        [
          slime,
          actor('c-first-enemy', 'enemy', { actions: [] }),
          actor('d-second-enemy', 'enemy', { actions: [] }),
        ],
        100,
        {},
        tagRegistry,
      ),
      0,
    );

    expect(
      result.log.find((entry) => entry.actorId === slime.id && entry.kind === 'attack')?.targetId,
    ).toBe('c-first-enemy');
  });

  it('keeps a Slime permanently Fragile and attracts beginner Iron and Silver attacks', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const human = content.races.get('human')!;
    const runMetalStrike = (level: number, weaponId: string) => {
      const base = createCharacter({
        id: 'a-beginner',
        name: 'Iniciante',
        raceId: 'human',
        classId: 'wanderer',
      });
      const attacker = createCharacterCombatActor(
        {
          ...base,
          level,
          attributes: {
            ...base.attributes,
            physical: {
              vigor: 10,
              resistance: 10,
              speed: 10,
              dexterity: 10,
              precision: 10,
              strength: 10,
            },
          },
          equipment: { ...base.equipment, primary: weaponId },
        },
        content.items,
        { accuracy: 1, intervalMs: 1_000 },
        [],
        human,
      );
      const slime = actor('z-slime', 'enemy', {
        tags: [...(race.combatTags ?? []), race.combatTag!.id],
        actions: [],
      });
      return advanceCombat(
        createCombatState(`slime-novice:${level}:${weaponId}`, [attacker, slime], 90, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );
    };
    const iron = runMetalStrike(20, 'gear:iron-maul');
    const silver = runMetalStrike(20, 'gear:silver-sabre');
    const experienced = runMetalStrike(21, 'gear:iron-maul');
    const experiencedSilver = runMetalStrike(21, 'gear:silver-sabre');
    const unmarked = runMetalStrike(20, 'gear:mithril-spear');
    const experiencedUnmarked = runMetalStrike(21, 'gear:mithril-spear');

    const slime = iron.actors.find((entry) => entry.id === 'z-slime');
    const damage = (state: typeof iron) =>
      state.log.find((entry) => entry.kind === 'attack')?.damageFinal ?? 0;

    expect(slime?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 1, counter: 0, persistent: true }),
    );
    expect(damage(iron)).toBe(Math.floor(damage(experienced) * 1.25));
    expect(damage(silver)).toBe(Math.floor(damage(experiencedSilver) * 1.25));
    expect(damage(unmarked)).toBe(damage(experiencedUnmarked));
  });

  it('forms a short Protection against an unarmed punch and uses it on the next hit', () => {
    const content = loadOfficialContent();
    const race = content.races.get('slime')!;
    const human = content.races.get('human')!;
    const base = createCharacter({
      id: 'a-attacker',
      name: 'Atacante desarmado',
      raceId: 'human',
      classId: 'wanderer',
    });
    const attacker = createCharacterCombatActor(
      {
        ...base,
        attributes: {
          ...base.attributes,
          physical: { ...base.attributes.physical, vigor: 10, strength: 10 },
        },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      human,
    );
    const slime = actor('z-slime', 'enemy', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
    });
    const result = advanceCombat(
      createCombatState('slime-unarmed-protection', [attacker, slime], 91, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.log.find((entry) => entry.kind === 'attack')?.damageFinal).toBe(30);
  });

  it('prevents Ghosts from choosing ordinary physical attacks but permits spiritual attacks', () => {
    const content = loadOfficialContent();
    const race = content.races.get('ghost')!;
    const tags = [...(race.combatTags ?? []), race.combatTag!.id];
    const ordinary = actor('a-ghost', 'party', { tags, actions: [strike] });
    const ordinaryResult = advanceCombat(
      createCombatState(
        'ghost-physical-anchor',
        [ordinary, actor('z-target', 'enemy', { actions: [] })],
        101,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );
    expect(ordinaryResult.actors.find((entry) => entry.id === 'z-target')?.hp.current).toBe(100);

    for (const property of ['spiritual', 'telekinetic']) {
      const empowered: CombatAction = {
        ...strike,
        id: `test:${property}-attack`,
        properties: [property],
      };
      const empoweredGhost = actor('a-ghost', 'party', {
        tags,
        actions: [empowered],
        actionPriority: [empowered.id],
      });
      const empoweredResult = advanceCombat(
        createCombatState(
          `ghost-${property}-attack`,
          [empoweredGhost, actor('z-target', 'enemy', { actions: [] })],
          property === 'spiritual' ? 103 : 105,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      expect(empoweredResult.actors.find((entry) => entry.id === 'z-target')?.hp.current).toBe(60);
    }
  });

  it('applies invisible targeting counterplay and spiritual criticals against Ghosts in combat', () => {
    const hidden = actor('z-hidden', 'enemy', { tags: ['base:invisible'], actions: [] });
    const untargeted = advanceCombat(
      createCombatState(
        'invisible-target-block',
        [actor('a-attacker', 'party'), hidden],
        5101,
        {},
        [...loadOfficialContent().enemyTags.values()],
      ),
      0,
    );
    expect(untargeted.log[0]?.blocked).toBe(true);

    const trackingStrike: CombatAction = { ...strike, properties: ['tracking'] };
    const detected = advanceCombat(
      createCombatState(
        'invisible-target-tracked',
        [actor('a-attacker', 'party', { actions: [trackingStrike] }), hidden],
        5103,
        {},
        [...loadOfficialContent().enemyTags.values()],
      ),
      0,
    );
    expect(detected.actors.find((entry) => entry.id === 'z-hidden')?.hp.current).toBe(60);

    const ghost = actor('z-ghost', 'enemy', {
      tags: ['base:ghost', 'base:ethereal', 'base:flying', 'base:invisible'],
      actions: [],
    });
    const spiritualStrike: CombatAction = {
      ...strike,
      properties: ['spiritual', 'revealing', 'ranged'],
    };
    const critical = advanceCombat(
      createCombatState(
        'spiritual-critical-ghost',
        [actor('a-spiritual', 'party', { actions: [spiritualStrike] }), ghost],
        5107,
        {},
        [...loadOfficialContent().enemyTags.values()],
      ),
      0,
    );

    expect(critical.actors.find((entry) => entry.id === 'z-ghost')?.hp.current).toBe(30);
    expect(critical.log[0]?.effectsApplied).toContain('critical:1.75');
    expect(critical.log[0]?.tagInteractions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tagId: 'base:ghost',
          interactionId: 'critical:spiritual-against-ghost',
        }),
      ]),
    );

    const holyStrike: CombatAction = {
      ...strike,
      properties: ['revealing', 'ranged'],
      damage: { ...strike.damage!, element: 'holy' },
    };
    const holyResult = advanceCombat(
      createCombatState(
        'holy-damage-ghost',
        [
          actor('a-holy', 'party', { actions: [holyStrike] }),
          actor('z-holy-ghost', 'enemy', {
            tags: ['base:ghost', 'base:ethereal', 'base:flying', 'base:invisible'],
            actions: [],
          }),
        ],
        5113,
        {},
        [...loadOfficialContent().enemyTags.values()],
      ),
      0,
    );
    expect(holyResult.log[0]?.damageFinal).toBe(80);
  });

  it('keeps Sem Afinidade without presence through tracking and revelation but allows area damage', () => {
    const content = loadOfficialContent();
    const absent = actor('z-absent', 'enemy', {
      tags: ['base:invisible', 'energy:unaffiliated-invisible'],
      actions: [],
    });
    const run = (action: CombatAction, isRevealed = false) => {
      const target = { ...structuredClone(absent), revealed: isRevealed };
      return advanceCombat(
        createCombatState(
          `unaffiliated-absence:${action.id}:${isRevealed}`,
          [
            actor('a-attacker', 'party', { actions: [action], actionPriority: [action.id] }),
            target,
          ],
          5151,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
    };
    const tracked = run({ ...strike, id: 'test:tracking-absence', properties: ['tracking'] });
    const revealed = run(
      { ...strike, id: 'test:revealing-absence', properties: ['revealing'] },
      true,
    );
    const area = run({ ...strike, id: 'test:area-absence', kind: 'area', properties: ['area'] });

    expect(tracked.actors.find(({ id }) => id === absent.id)?.hp.current).toBe(100);
    expect(revealed.actors.find(({ id }) => id === absent.id)?.hp.current).toBe(100);
    expect(area.actors.find(({ id }) => id === absent.id)?.hp.current).toBe(60);
    expect(tracked.log[0]?.blocked).toBe(true);
    expect(revealed.log[0]?.blocked).toBe(true);
  });

  it('lets Oni sense living hidden targets and see through combat darkness', () => {
    const content = loadOfficialContent();
    const oniRace = content.races.get('oni');
    expect(oniRace?.combatTag?.modifiers.map((modifier) => modifier.id)).toEqual(
      expect.arrayContaining([
        'oni-living-scent-invisibility',
        'oni-living-scent-camouflage',
        'oni-dark-vision',
      ]),
    );
    const oniTags = [
      ...(oniRace?.combatTags ?? []),
      ...(oniRace?.combatTag ? [oniRace.combatTag.id] : []),
    ];
    const tagRegistry = [...content.enemyTags.values()];

    for (const concealment of ['base:invisible', 'base:camouflaged']) {
      const sensed = advanceCombat(
        createCombatState(
          `oni-scent-${concealment}`,
          [
            actor('a-oni', 'party', { speciesId: 'oni', tags: oniTags }),
            actor('z-hidden-living', 'enemy', { tags: [concealment], actions: [] }),
          ],
          51,
          {},
          tagRegistry,
        ),
        0,
      );
      expect(sensed.actors.find((entry) => entry.id === 'z-hidden-living')?.hp.current).toBe(60);
    }

    for (const nonLivingTags of [
      ['base:ghost', 'base:invisible'],
      ['base:construct', 'base:invisible'],
      ['base:undead', 'base:invisible'],
    ]) {
      const unsensed = advanceCombat(
        createCombatState(
          `oni-scent-excluded-${nonLivingTags[0]}`,
          [
            actor('a-oni', 'party', { speciesId: 'oni', tags: oniTags }),
            actor('z-hidden-nonliving', 'enemy', { tags: nonLivingTags, actions: [] }),
          ],
          53,
          {},
          tagRegistry,
        ),
        0,
      );
      expect(unsensed.actors.find((entry) => entry.id === 'z-hidden-nonliving')?.hp.current).toBe(
        100,
      );
      expect(unsensed.log[0]?.blocked).toBe(true);
    }

    const unseen = actor('z-target-in-darkness', 'enemy', { actions: [] });
    for (const [attacker, expectedHp, expectedBlocked] of [
      [actor('a-human', 'party'), 100, true],
      [actor('a-oni', 'party', { speciesId: 'oni', tags: oniTags }), 60, false],
    ] as const) {
      const result = advanceCombat(
        createCombatState(
          `dark-vision-${attacker.id}`,
          [attacker, unseen],
          59,
          { hazards: ['darkness'] },
          tagRegistry,
        ),
        0,
      );
      expect(result.actors.find((entry) => entry.id === unseen.id)?.hp.current).toBe(expectedHp);
      expect(result.log[0]?.blocked).toBe(expectedBlocked);
    }

    for (const property of ['area', 'illuminated', 'revealing', 'tracking']) {
      const counterplay = {
        ...strike,
        id: `test:dark-counterplay-${property}`,
        properties: [property],
      };
      const result = advanceCombat(
        createCombatState(
          `dark-counterplay-${property}`,
          [
            actor('a-human', 'party', {
              actions: [counterplay],
              actionPriority: [counterplay.id],
            }),
            unseen,
          ],
          61,
          { hazard: 'darkness' },
          tagRegistry,
        ),
        0,
      );
      expect(result.actors.find((entry) => entry.id === unseen.id)?.hp.current).toBe(60);
      expect(result.log[0]?.blocked).toBe(false);
    }
  });

  it('makes Elf physical and metal weaknesses change real combat damage and statuses', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const elf = createCharacterCombatActor(
      {
        ...createCharacter({ id: 'elf-defender', name: 'Elf', raceId: 'elf', classId: 'wanderer' }),
        attributes: {
          physical: {
            vigor: 10,
            resistance: 10,
            speed: 10,
            dexterity: 10,
            precision: 10,
            strength: 10,
          },
          energetic: {},
        },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      content.systems,
      [...content.energies.values()],
    );
    elf.actions = [];
    elf.actionPriority = [];
    elf.nextEventAt = 10_000;
    expect(elf.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 1, persistent: true }),
    );

    const simulateHit = (damage: NonNullable<CombatAction['damage']>) => {
      const attack = { ...strike, id: `test:elf-hit-${damage.properties.join('-')}`, damage };
      const combat = advanceCombat(
        createCombatState(
          `elf-weakness-${damage.properties.join('-')}`,
          [
            actor('a-elf-hunter', 'enemy', {
              actions: [attack],
              actionPriority: [attack.id],
              nextEventAt: 0,
            }),
            { ...elf, effects: structuredClone(elf.effects) },
          ],
          77,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      return {
        entry: combat.log.find(({ actorId }) => actorId === 'a-elf-hunter')!,
        defender: combat.actors.find(({ id }) => id === elf.id)!,
      };
    };
    const metalHit = simulateHit({
      ...strike.damage!,
      amount: 4,
      subtype: 'crushing',
      properties: ['iron', 'heavy'],
    });
    const nonmetalHit = simulateHit({
      ...strike.damage!,
      amount: 2,
      subtype: 'other',
      properties: ['wooden'],
    });
    const crushingHit = simulateHit({
      ...strike.damage!,
      amount: 2,
      subtype: 'crushing',
      properties: ['wooden'],
    });
    const thresholdHit = simulateHit({
      ...strike.damage!,
      amount: elf.hp.maximum / 10,
      subtype: 'other',
      properties: ['wooden'],
    });

    expect(metalHit.entry.damageFinal).toBe(8);
    expect(metalHit.defender.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds', potency: 7, counter: 3 }),
        expect.objectContaining({ id: 'core:attack-reduction', potency: 6, counter: 1 }),
        expect.objectContaining({ id: 'core:stun', potency: 10, counter: 1 }),
      ]),
    );
    expect(nonmetalHit.entry.damageFinal).toBe(2);
    expect(nonmetalHit.defender.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds' }),
        expect.objectContaining({ id: 'core:attack-reduction' }),
        expect.objectContaining({ id: 'core:stun' }),
      ]),
    );
    expect(crushingHit.defender.effects).toContainEqual(
      expect.objectContaining({ id: 'core:attack-reduction', potency: 6, counter: 1 }),
    );
    expect(thresholdHit.defender.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:stun' }),
    );

    const human = createCharacter({
      id: 'elf-metal-hunter',
      name: 'Caçador',
      raceId: 'human',
      classId: 'wanderer',
    });
    const hunter = createCharacterCombatActor(
      {
        ...human,
        attributes: {
          ...human.attributes,
          physical: {
            vigor: 10,
            resistance: 10,
            speed: 10,
            dexterity: 10,
            precision: 10,
            strength: 10,
          },
        },
        equipment: { ...human.equipment, primary: 'gear:iron-maul' },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('human')!,
    );
    const equippedMaul = hunter.actions.find(({ id }) => id === 'gear:iron-maul')!;
    const equippedHit = advanceCombat(
      createCombatState(
        'elf-metal-equipment-hit',
        [
          { ...hunter, side: 'enemy', actions: [equippedMaul], actionPriority: [equippedMaul.id] },
          { ...elf, effects: structuredClone(elf.effects) },
        ],
        78,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    expect(equippedMaul.damage?.properties).toContain('iron');
    expect(equippedHit.log[0]?.damageFinal).toBe(
      Math.floor((equippedMaul.damage?.amount ?? 0) * 2.2),
    );
    expect(equippedHit.actors.find(({ id }) => id === elf.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds', potency: 7, counter: 3 }),
    );
  });

  it('grants Elves Charge for activating a Light ability even when the attack misses', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const elf = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'elf-light-user',
          name: 'Elfo',
          raceId: 'elf',
          classId: 'wanderer',
        }),
        attributes: {
          physical: {
            vigor: 10,
            resistance: 10,
            speed: 10,
            dexterity: 10,
            precision: 10,
            strength: 10,
          },
          energetic: {},
        },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const light = {
      ...strike,
      id: 'test:elf-light-ability',
      accuracy: 0,
      damage: {
        ...strike.damage!,
        amount: 1,
        channel: 'magical' as const,
        element: 'light',
        properties: ['energy'],
      },
    };
    elf.actions = [light];
    elf.actionPriority = [light.id];
    elf.nextEventAt = 0;
    const combat = advanceCombat(
      createCombatState(
        'elf-light-charge-on-use',
        [elf, actor('z-light-target', 'enemy', { actions: [], nextEventAt: 10_000 })],
        79,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(combat.log.find(({ actorId }) => actorId === elf.id)).toMatchObject({
      actionId: light.id,
      hit: false,
    });
    expect(combat.actors.find(({ id }) => id === elf.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 4, counter: 2 }),
    );
  });

  it('executes the Elf Enemy of Darkness action against eligible targets', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const actionId = 'race:elf-enemy-of-darkness';
    const baseCharacter = createCharacter({
      id: 'elf-darkness-user',
      name: 'Elfo',
      raceId: 'elf',
      classId: 'wanderer',
    });
    const character = {
      ...baseCharacter,
      energy: {
        ...baseCharacter.energy,
        affinity: 'mana',
        affinities: ['fire'],
        reserves: { mana: 0 },
      },
    };
    const elf = createCharacterCombatActor(
      character,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      undefined,
      [...content.energies.values()],
    );
    elf.effects.push({ id: 'core:charge', category: 'buff', potency: 40, counter: 3 });
    elf.nextEventAt = 0;
    const ordinary = actor('a-ordinary', 'enemy', { actions: [], nextEventAt: 10_000 });
    const spirit = actor('z-spirit', 'enemy', {
      tags: ['base:ghost'],
      actions: [],
      nextEventAt: 10_000,
      hp: { current: 1_000, maximum: 1_000 },
      tenacity: { current: 300, maximum: 300 },
      mitigation: { physical: 0.9, magical: 0.9 },
      damageReduction: 0.9,
      effects: [
        { id: 'core:shield', category: 'buff', potency: 1, counter: 5, shieldRemaining: 1_000 },
        { id: 'core:blessing', category: 'buff', potency: 1, counter: 5 },
        { id: 'core:fragile', category: 'debuff', potency: 1, counter: 5 },
      ],
    });
    const run = (chargePotency: number) => {
      const combatElf = structuredClone(elf);
      combatElf.effects = [
        ...combatElf.effects.filter(({ id }) => id !== 'core:charge'),
        { id: 'core:charge', category: 'buff', potency: chargePotency, counter: 3 },
      ];
      return advanceCombat(
        createCombatState(
          `elf-darkness-enemy-${chargePotency}`,
          [combatElf, structuredClone(ordinary), structuredClone(spirit)],
          83 + chargePotency,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    };

    expect(elf.actions.find(({ id }) => id === actionId)?.damage).toMatchObject({
      channel: 'true',
      element: 'light',
      includePrimaryAffinity: true,
      targetMaxHpFraction: 0.2,
      elements: ['light', 'fire'],
    });
    expect(race.combatActions?.find(({ id }) => id === actionId)).toMatchObject({
      maxUsesPerCombat: 1,
      removeEffectCategories: ['buff'],
      properties: expect.arrayContaining(['requires-charge-20']),
    });

    const result = run(40);
    const darkAction = result.log.find(
      ({ actionId: loggedActionId }) => loggedActionId === actionId,
    );
    expect(darkAction).toMatchObject({
      targetId: spirit.id,
      damageInitial: 200,
      damageFinal: 400,
    });
    expect(result.actors.find(({ id }) => id === spirit.id)).toMatchObject({
      hp: { current: 600, maximum: 1_000 },
      tenacity: { current: 300, maximum: 300 },
    });
    expect(result.actors.find(({ id }) => id === spirit.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:stun', potency: 1, counter: 2 }),
        expect.objectContaining({ id: 'core:fragile' }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === spirit.id)?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ category: 'buff' })]),
    );
    expect(result.actors.find(({ id }) => id === elf.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 20 }),
    );
    expect(result.actors.find(({ id }) => id === ordinary.id)?.hp.current).toBe(100);

    const repeated = advanceCombat(result, 2_000);
    expect(
      repeated.log.filter(({ actionId: loggedActionId }) => loggedActionId === actionId),
    ).toHaveLength(1);
    const unavailable = run(19);
    expect(
      unavailable.log.some(({ actionId: loggedActionId }) => loggedActionId === actionId),
    ).toBe(false);
    expect(unavailable.actors.find(({ id }) => id === elf.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 19 }),
    );
  });

  it('applies Elf subtlety only to fine weapons as critical damage and lethality', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const baseCharacter = createCharacter({
      id: 'elf-subtlety-user',
      name: 'Elfo',
      raceId: 'elf',
      classId: 'wanderer',
    });
    const elf = createCharacterCombatActor(
      {
        ...baseCharacter,
        equipment: { ...baseCharacter.equipment, primary: 'gear:silver-sabre' },
        attributes: {
          ...baseCharacter.attributes,
          physical: { ...baseCharacter.attributes.physical, dexterity: 10 },
        },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const fineWeapon = elf.actions.find(({ id }) => id === 'gear:silver-sabre')!;
    const ordinaryWeapon: CombatAction = {
      ...fineWeapon,
      id: 'test:ordinary-weapon',
      name: 'Arma comum',
      properties: fineWeapon.properties?.filter((property) => property !== 'fine-weapon'),
      damage: {
        ...fineWeapon.damage!,
        properties: fineWeapon.damage!.properties.filter((property) => property !== 'fine-weapon'),
      },
    };
    const alwaysCritical: AppliedCombatEffect = {
      id: 'test:always-critical',
      category: 'buff',
      potency: 1,
      counter: 3,
      mechanics: {
        operations: [],
        modifiers: [{ target: 'critical_chance', mode: 'add', valuePerPotency: 1 }],
      },
    };
    const run = (action: CombatAction) =>
      advanceCombat(
        createCombatState(
          `elf-subtlety:${action.id}`,
          [
            {
              ...elf,
              tags: [...new Set([...elf.tags, race.combatTag!.id])],
              actions: [action],
              actionPriority: [action.id],
              effects: [...elf.effects, alwaysCritical],
              nextEventAt: 0,
            },
            actor('z-target', 'enemy', {
              hp: { current: 200, maximum: 200 },
              mitigation: { physical: 0.5, magical: 0 },
              actions: [],
              nextEventAt: 1_000,
            }),
          ],
          821,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    const fine = run(fineWeapon);
    const ordinary = run(ordinaryWeapon);
    expect(fineWeapon.damage?.properties).toContain('fine-weapon');
    expect(fine.log[0]?.effectsApplied).toContain('critical:1.2');
    expect(fine.log[0]?.damageFinal).toBe(63);
    expect(ordinary.log[0]?.effectsApplied).not.toContain('critical:1.2');
    expect(ordinary.log[0]?.damageFinal).toBe(26);
  });

  it('stuns Elves struck by mass strength even when damage stays below ten percent', () => {
    const content = loadOfficialContent();
    const elfRace = content.races.get('elf')!;
    const humanRace = content.races.get('human')!;
    const baseHuman = createCharacter({
      id: 'mass-strength-attacker',
      name: 'Atacante',
      raceId: 'human',
      classId: 'wanderer',
    });
    const attacker = createCharacterCombatActor(
      {
        ...baseHuman,
        equipment: { ...baseHuman.equipment, primary: 'gear:iron-maul' },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      humanRace,
    );
    const maul = attacker.actions.find(({ id }) => id === 'gear:iron-maul')!;
    const ordinaryHeavy: CombatAction = {
      ...maul,
      id: 'test:ordinary-heavy',
      properties: maul.properties?.filter((property) => property !== 'mass-strength'),
      damage: {
        ...maul.damage!,
        properties: maul.damage!.properties.filter((property) => property !== 'mass-strength'),
      },
    };
    const run = (action: CombatAction) =>
      advanceCombat(
        createCombatState(
          `elf-pride:${action.id}`,
          [
            {
              ...attacker,
              actions: [action],
              actionPriority: [action.id],
              nextEventAt: 0,
            },
            actor('z-elf', 'enemy', {
              tags: [elfRace.combatTag!.id],
              hp: { current: 5_000, maximum: 5_000 },
              actions: [],
              nextEventAt: 1_000,
            }),
          ],
          action.id === maul.id ? 827 : 829,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    const massStrengthHit = run(maul);
    const ordinaryHit = run(ordinaryHeavy);
    const targetAfterMassStrength = massStrengthHit.actors.find(({ id }) => id === 'z-elf')!;
    const targetAfterOrdinary = ordinaryHit.actors.find(({ id }) => id === 'z-elf')!;
    expect(maul.damage?.properties).toContain('mass-strength');
    expect(massStrengthHit.log[0]?.damageFinal).toBeLessThan(500);
    expect(targetAfterMassStrength.effects).toContainEqual(
      expect.objectContaining({ id: 'core:stun', potency: 10, counter: 1 }),
    );
    expect(targetAfterOrdinary.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:stun' }),
    );
  });

  it('lets Elves perceive camouflaged and invisible targets during automatic selection', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const baseCharacter = createCharacter({
      id: 'elf-natural-perception',
      name: 'Elfo',
      raceId: 'elf',
      classId: 'wanderer',
    });
    const elf = createCharacterCombatActor(
      baseCharacter,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const hiddenTarget = actor('z-hidden-target', 'enemy', {
      tags: ['base:invisible', 'base:camouflaged'],
      actions: [],
      nextEventAt: 10_000,
    });
    const run = (perceptive: boolean) =>
      advanceCombat(
        createCombatState(
          `elf-natural-perception:${perceptive}`,
          [
            {
              ...elf,
              tags: perceptive ? elf.tags : [],
              actions: [strike],
              actionPriority: [strike.id],
              nextEventAt: 0,
            },
            structuredClone(hiddenTarget),
          ],
          perceptive ? 831 : 833,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );

    const elfResult = run(true);
    const ordinaryResult = run(false);
    expect(elfResult.log[0]?.blocked).toBe(false);
    expect(elfResult.actors.find(({ id }) => id === hiddenTarget.id)).toMatchObject({
      revealed: true,
      hp: { current: 60 },
    });
    expect(ordinaryResult.log[0]?.blocked).toBe(true);
    const ordinaryTarget = ordinaryResult.actors.find(({ id }) => id === hiddenTarget.id)!;
    expect(ordinaryTarget.revealed).toBeFalsy();
    expect(ordinaryTarget.hp.current).toBe(100);
  });

  it('senses hidden energy users without sight until Celestial Restriction', () => {
    const content = loadOfficialContent();
    const hiddenEnergyUser = actor('z-hidden-energy-user', 'enemy', {
      tags: ['base:invisible', 'base:camouflaged'],
      energy: { mana: 100, aura: 0 },
      actions: [],
      nextEventAt: 10_000,
    });
    const run = (
      senseTag: string | undefined,
      energy: CombatActor['energy'],
      energyPower?: number,
      energyPath?: string,
      perceivedEnergyPower?: number,
    ) => {
      const attacker = actor('a-unaffiliated', 'party', {
        ...(senseTag ? { tags: [senseTag] } : {}),
        actions: [strike],
        actionPriority: [strike.id],
      });
      const target = {
        ...structuredClone(hiddenEnergyUser),
        energy,
        ...(energyPower === undefined ? {} : { energyPower }),
        ...(energyPath ? { energyPath } : {}),
        ...(perceivedEnergyPower === undefined ? {} : { perceivedEnergyPower }),
      };
      const result = advanceCombat(
        createCombatState(
          `unaffiliated-energy-sense:${senseTag ?? 'none'}:${JSON.stringify(energy)}`,
          [attacker, target],
          834,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      return {
        attack: result.log.find((entry) => entry.actorId === attacker.id),
        target: result.actors.find(({ id }) => id === target.id)!,
      };
    };

    const incomplete = run('energy:unaffiliated-sixth-sense', { mana: 100, aura: 0 });
    const auraSense = run('energy:aura-sense', { mana: 0, aura: 100 }, 100);
    const concealedAuraSense = run(
      'energy:aura-sense',
      { mana: 0, aura: 100_000 },
      100_000,
      'aura',
      1_000,
    );
    const auraSenseWithoutAura = run('energy:aura-sense', { mana: 100, aura: 0 });
    const auraSenseDepletedMana = run('energy:aura-sense', { mana: 0, aura: 0 }, 0, 'mana');
    const auraSenseCustomEnergy = run('energy:aura-sense', { astral: 100 });
    const auraSenseMixedNulo = run('energy:aura-sense', { mana: 100, nulo: 10 }, undefined, 'mana');
    const auraSenseNulo = run('energy:aura-sense', { nulo: 100 });
    const auraSenseNuloPath = run('energy:aura-sense', { mana: 100 }, 100, 'nulo');
    const ordinary = run(undefined, { mana: 100, aura: 0 });
    const nonEnergetic = run('energy:unaffiliated-sixth-sense', { mana: 0, aura: 0 });
    const celestial = run('energy:unaffiliated-energy-sight', { mana: 100, aura: 0 });

    expect(incomplete.attack?.blocked).toBe(false);
    expect(incomplete.target).not.toHaveProperty('revealed');
    expect(auraSense.attack?.blocked).toBe(false);
    expect(auraSense.target).not.toHaveProperty('revealed');
    expect(auraSense.attack?.sensedStrengthEstimate).toBe(150);
    expect(concealedAuraSense.attack?.sensedStrengthEstimate).toBe(1_050);
    expect(auraSenseWithoutAura.attack?.blocked).toBe(false);
    expect(auraSenseWithoutAura.attack?.sensedStrengthEstimate).toBe(150);
    expect(auraSenseDepletedMana.attack?.blocked).toBe(false);
    expect(auraSenseDepletedMana.attack?.sensedStrengthEstimate).toBe(50);
    expect(auraSenseCustomEnergy.attack?.blocked).toBe(false);
    expect(auraSenseCustomEnergy.attack?.sensedStrengthEstimate).toBe(150);
    expect(auraSenseMixedNulo.attack?.sensedStrengthEstimate).toBe(150);
    expect(auraSenseNulo.attack?.blocked).toBe(true);
    expect(auraSenseNuloPath.attack?.blocked).toBe(true);
    expect(ordinary.attack?.blocked).toBe(true);
    expect(nonEnergetic.attack?.blocked).toBe(true);
    expect(celestial.attack?.blocked).toBe(false);
    expect(celestial.target.revealed).toBe(true);
  });

  it('uses Aura density to scale declared Aura damage in the combat pipeline', () => {
    const content = loadOfficialContent();
    const base = createCharacter({
      id: 'aura-density-striker',
      name: 'Cultivador',
      raceId: 'human',
      classId: 'wanderer',
    });
    const cultivated = {
      ...base,
      attributes: {
        ...base.attributes,
        physical: {
          vigor: 10,
          resistance: 10,
          speed: 10,
          dexterity: 10,
          precision: 10,
          strength: 10,
        },
        energetic: { chi: 30_000 },
      },
      energy: { affinity: 'aura', reserves: { aura: 1_000 } },
    };
    const attacker = createCharacterCombatActor(
      cultivated,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('human'),
      content.systems,
      [...content.energies.values()],
      [...content.skills.values()],
    );
    attacker.actionPriority = ['aura:materialize'];
    const target = actor('z-aura-density-target', 'enemy', {
      actions: [],
      hp: { current: 10_000, maximum: 10_000 },
    });
    const result = advanceCombat(
      createCombatState('aura-density-combat', [attacker, target], 8_613, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find(({ id }) => id === target.id)?.hp.current).toBe(7_000);
    expect(result.actors.find(({ id }) => id === attacker.id)?.energy.aura).toBe(500);
    expect(result.log.find(({ actorId }) => actorId === attacker.id)?.damageFinal).toBe(3_000);
  });

  it('gives Restrição Celestial immunity to illusion, subordination, intimidation and seduction', () => {
    const content = loadOfficialContent();
    const statusIds = [
      'core:confusion',
      'core:illusion-dot',
      'core:illusion-cc',
      'core:mental-control',
      'core:terror',
      'core:charm',
    ];
    const incoming: CombatAction = {
      id: 'test:unaffiliated-mental-effects',
      name: 'Mental effects',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['area'],
      effects: statusIds.map((id) => ({
        id,
        category: id === 'core:illusion-dot' ? 'dot' : 'control',
        potency: 1,
        counter: 2,
      })),
    };
    const attackSource = actor('a-mental-attacker', 'enemy', {
      actions: [incoming],
      actionPriority: [incoming.id],
    });
    const targetFor = (stage: 'incomplete' | 'celestial-restriction') => {
      const base = createCharacter({
        id: `unaffiliated-${stage}`,
        name: 'Sem Afinidade',
        raceId: 'human',
        classId: 'wanderer',
      });
      return createCharacterCombatActor(
        {
          ...base,
          energy: {
            affinity: 'unaffiliated',
            ...(stage === 'celestial-restriction' ? { unaffiliatedStage: stage } : {}),
            reserves: {},
          },
        },
        content.items,
        { accuracy: 1, intervalMs: 1_000 },
        [],
        content.races.get('human'),
        undefined,
        [...content.energies.values()],
      );
    };
    const run = (stage: 'incomplete' | 'celestial-restriction') => {
      const target = targetFor(stage);
      const result = advanceCombat(
        createCombatState(
          `unaffiliated-will:${stage}`,
          [attackSource, target],
          901,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      return result.actors.find(({ id }) => id === target.id)!.effects;
    };

    expect(run('incomplete').map(({ id }) => id)).toEqual(statusIds);
    expect(run('celestial-restriction').map(({ id }) => id)).toEqual([
      'energy:unaffiliated-premonition',
    ]);
  });

  it('stacks a persistent Elven loss penalty against profane sources up to its configured cap', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const baseElf = createCharacterCombatActor(
      createCharacter({
        id: 'elf-profane-defeat',
        name: 'Elfo',
        raceId: 'elf',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const loseTo = (effects: AppliedCombatEffect[], speciesId: string, opponentTags: string[]) =>
      advanceCombat(
        createCombatState(
          `elf-profane-defeat:${speciesId}:${effects.length}`,
          [
            {
              ...baseElf,
              hp: { current: 1, maximum: 1 },
              tenacity: { current: 0, maximum: 0 },
              effects: structuredClone(effects),
              nextEventAt: 10_000,
            },
            actor(`opponent:${speciesId}`, 'enemy', {
              speciesId,
              tags: opponentTags,
              actions: [
                {
                  ...strike,
                  damage: { ...strike.damage!, amount: 10, properties: [] },
                },
              ],
              nextEventAt: 0,
            }),
          ],
          834,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()],
        ),
        0,
      );
    const getPenalty = (effects: AppliedCombatEffect[]) =>
      effects.find(({ id }) => id === 'race:elf-profane-defeat-penalty');

    const first = loseTo([], 'test:demon-a', ['base:demonic']);
    const second = loseTo(
      first.actors.find(({ id }) => id === baseElf.id)!.effects,
      'test:demon-b',
      ['base:demonic'],
    );
    const third = loseTo(
      second.actors.find(({ id }) => id === baseElf.id)!.effects,
      'test:demon-a',
      ['base:demonic'],
    );
    const fourth = loseTo(
      third.actors.find(({ id }) => id === baseElf.id)!.effects,
      'test:demon-b',
      ['base:demonic'],
    );
    const capped = loseTo(
      fourth.actors.find(({ id }) => id === baseElf.id)!.effects,
      'test:demon-a',
      ['base:demonic'],
    );
    const ordinary = loseTo([], 'test:ordinary', ['base:human']);

    const penalty = getPenalty(capped.actors.find(({ id }) => id === baseElf.id)!.effects)!;
    expect(getPenalty(first.actors.find(({ id }) => id === baseElf.id)!.effects)).toMatchObject({
      potency: 2,
      persistent: true,
      sourcePotencies: { 'test:demon-a': 2 },
    });
    expect(getPenalty(second.actors.find(({ id }) => id === baseElf.id)!.effects)).toMatchObject({
      potency: 4,
      sourcePotencies: { 'test:demon-a': 2, 'test:demon-b': 2 },
    });
    expect(penalty).toMatchObject({
      potency: 8,
      persistent: true,
      sourcePotencies: { 'test:demon-a': 4, 'test:demon-b': 4 },
    });
    expect(
      getPenalty(ordinary.actors.find(({ id }) => id === baseElf.id)!.effects),
    ).toBeUndefined();
  });

  it('handles status-stack attribution, immunity, legacy effects, defaults, and rejected replacements', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const tag = content.enemyTags.get('race:elf-physical-weaknesses')!;
    const baseElf = createCharacterCombatActor(
      createCharacter({
        id: 'elf-status-stack-branches',
        name: 'Elfo',
        raceId: 'elf',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const statusId = 'race:elf-profane-defeat-penalty';
    const runLoss = (
      options: {
        sourcePath?: string;
        status?: AppliedCombatEffect;
        effects?: AppliedCombatEffect[];
        statusImmunities?: string[];
        statusPotencyCaps?: Record<string, number>;
        legacyWithoutPotency?: boolean;
        omitStatusRegistry?: boolean;
      } = {},
    ) => {
      const configuredTag = structuredClone(tag);
      const lossRule = configuredTag.modifiers.find(({ event }) => event === 'combat.loss')!;
      const configuration = structuredClone(
        lossRule.effect.value as {
          status: AppliedCombatEffect;
          potencyPerTrigger: number;
          maximumPotency: number;
          sourcePath: string;
        },
      );
      if (options.sourcePath !== undefined) configuration.sourcePath = options.sourcePath;
      if (options.status !== undefined) configuration.status = options.status;
      lossRule.effect.value = configuration;
      const tagRegistry = [...content.enemyTags.values()].map((definition) =>
        definition.id === configuredTag.id ? configuredTag : definition,
      );
      const state = createCombatState(
        `elf-status-stack-branches:${options.sourcePath ?? 'species'}:${options.effects?.length ?? 0}`,
        [
          {
            ...baseElf,
            hp: { current: 1, maximum: 1 },
            tenacity: { current: 0, maximum: 0 },
            effects: structuredClone(options.effects ?? []),
            statusImmunities: options.statusImmunities,
            statusPotencyCaps: options.statusPotencyCaps,
            nextEventAt: 10_000,
          },
          actor('opponent:stack-branch-demon', 'enemy', {
            speciesId: 'test:stack-branch-demon',
            tags: ['base:demonic'],
            actions: [{ ...strike, damage: { ...strike.damage!, amount: 10, properties: [] } }],
          }),
        ],
        835,
        {},
        tagRegistry,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      );
      if (options.omitStatusRegistry) delete state.statusRegistry;
      if (options.legacyWithoutPotency) {
        const previous = state.actors
          .find(({ id }) => id === baseElf.id)
          ?.effects.find(({ id }) => id === statusId);
        if (previous) delete previous.potency;
      }
      return advanceCombat(state, 0).actors.find(({ id }) => id === baseElf.id)!.effects;
    };

    expect(
      runLoss({ sourcePath: 'opponent.missing-species-id' }).find(({ id }) => id === statusId),
    ).toBeUndefined();
    expect(
      runLoss({ statusImmunities: [statusId] }).find(({ id }) => id === statusId),
    ).toBeUndefined();

    const defaults = runLoss({
      status: { id: statusId, category: 'debuff', potency: 2 },
      omitStatusRegistry: true,
    });
    expect(defaults).toContainEqual(
      expect.objectContaining({
        id: statusId,
        potency: 2,
        counter: 0,
        persistent: true,
        sourcePotencies: { 'test:stack-branch-demon': 2 },
      }),
    );

    const legacy = runLoss({
      effects: [{ id: statusId, category: 'debuff', potency: 3, counter: 0, persistent: true }],
      legacyWithoutPotency: true,
    });
    expect(legacy).toContainEqual(
      expect.objectContaining({
        id: statusId,
        potency: 3,
        untrackedPotency: 1,
        sourcePotencies: { 'test:stack-branch-demon': 2 },
      }),
    );

    const rejected = runLoss({
      effects: [
        {
          id: statusId,
          category: 'debuff',
          potency: 2,
          counter: 0,
          persistent: true,
          source: { kind: 'race', id: tag.id },
          sourcePotencies: { 'test:stack-branch-demon': 2 },
        },
      ],
      statusPotencyCaps: { [statusId]: 2 },
    });
    expect(rejected).toContainEqual(
      expect.objectContaining({
        id: statusId,
        potency: 2,
        sourcePotencies: { 'test:stack-branch-demon': 2 },
      }),
    );
  });

  it('supports attack stat modifiers with independent optional fields', () => {
    const baseTag: EnemyTagDefinition = {
      id: 'mod:attack-stat-options',
      name: 'Attack stat options',
      category: 'behavior',
      description: 'Tests optional outgoing attack modifiers.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['attack.outgoing', 'damage.dealt'],
      modifiers: [
        {
          id: 'mod:attack-stat-options:critical',
          event: 'attack.outgoing',
          maxUsesPerCombat: 1,
          conditions: [
            { path: 'action.damage.properties', op: 'includes', value: 'critical-only' },
          ],
          interactionId: 'mod:attack-stat-options:critical',
          potency: 1,
          priority: 1,
          effect: { type: 'attack_stat_modifier', value: { criticalDamageBonus: 0.1 } },
        },
        {
          id: 'mod:attack-stat-options:penetration',
          event: 'attack.outgoing',
          conditions: [
            { path: 'action.damage.properties', op: 'includes', value: 'zero-penetration' },
          ],
          interactionId: 'mod:attack-stat-options:penetration',
          potency: 1,
          priority: 1,
          effect: { type: 'attack_stat_modifier', value: { resistancePenetration: 0 } },
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    };
    const tagRegistry = loadTagRegistry([baseTag]);
    const alwaysCritical: AppliedCombatEffect = {
      id: 'test:always-critical',
      category: 'buff',
      potency: 1,
      counter: 3,
      mechanics: {
        operations: [],
        modifiers: [{ target: 'critical_chance', mode: 'add', valuePerPotency: 1 }],
      },
    };
    const run = (property: string) => {
      const action: CombatAction = {
        ...strike,
        id: `test:${property}`,
        properties: [property],
        damage: { ...strike.damage!, properties: [property] },
      };
      return advanceCombat(
        createCombatState(
          `attack-stat-option:${property}`,
          [
            actor('a-attacker', 'party', {
              tags: [baseTag.id],
              actions: [action],
              actionPriority: [action.id],
              effects: [alwaysCritical],
            }),
            actor('z-target', 'enemy', {
              actions: [],
              mitigation: { physical: 0.5, magical: 0 },
            }),
          ],
          823,
          {},
          tagRegistry,
        ),
        0,
      );
    };

    const criticalOnly = run('critical-only');
    expect(criticalOnly.log[0]?.damageFinal).toBe(22);
    expect(
      criticalOnly.actors.find(({ id }) => id === 'a-attacker')?.tagUseCounts?.[
        'mod:attack-stat-options:critical'
      ],
    ).toBe(1);
    expect(run('zero-penetration').log[0]?.damageFinal).toBe(20);
  });

  it('roots Plant targets and Nature element targets hit by an Elf', () => {
    const content = loadOfficialContent();
    const race = content.races.get('elf')!;
    const base = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'elf-nature-attacker',
          name: 'Elfo',
          raceId: 'elf',
          classId: 'wanderer',
        }),
        attributes: {
          physical: {
            vigor: 10,
            resistance: 10,
            speed: 10,
            dexterity: 10,
            precision: 10,
            strength: 10,
          },
          energetic: {},
        },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const simulate = (element: string, targetTags: string[]) => {
      const action = {
        ...strike,
        id: `test:elf-nature-${element}`,
        damage: {
          ...strike.damage!,
          amount: 2,
          channel: 'magical' as const,
          element,
          properties: ['energy'],
        },
      };
      const elf = {
        ...base,
        actions: [action],
        actionPriority: [action.id],
        effects: structuredClone(base.effects),
        nextEventAt: 0,
      };
      const target = actor('z-plant-target', 'enemy', {
        tags: targetTags,
        actions: [],
        nextEventAt: 10_000,
      });
      const state = advanceCombat(
        createCombatState(
          `elf-nature-${element}-${targetTags.join('-') || 'ordinary'}`,
          [elf, target],
          81,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      return state.actors.find(({ id }) => id === target.id)!.effects;
    };
    const plantHit = simulate('light', ['base:plant']);
    const natureHit = simulate('nature', []);
    const ordinaryHit = simulate('light', []);

    for (const effects of [plantHit, natureHit]) {
      expect(effects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'core:defense-reduction', potency: 2, counter: 1 }),
          expect.objectContaining({ id: 'core:rooted', potency: 2, counter: 1 }),
        ]),
      );
    }
    expect(ordinaryHit).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:defense-reduction' }),
        expect.objectContaining({ id: 'core:rooted' }),
      ]),
    );
  });

  it('applies action-used target effects and only spends declared status costs on success', () => {
    const content = loadOfficialContent();
    const tag: EnemyTagDefinition = {
      id: 'test:action-used-effects',
      category: 'behavior' as const,
      name: 'Action used effect',
      description: 'Applies a status to the selected target after the action begins.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['action.used'],
      modifiers: [
        {
          id: 'action-used-root',
          event: 'action.used',
          conditions: [],
          interactionId: 'test:action-used-root',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 1,
          effect: {
            type: 'on_target_effect',
            value: {
              status: { id: 'core:rooted', category: 'control', potency: 2, counter: 1 },
              cost: { statusId: 'core:charge', amount: 2 },
            },
          },
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    };
    const run = (
      chargePotency?: number,
      options: { immune?: boolean; existingRootedPotency?: number } = {},
    ) => {
      const caster = actor('a-action-user', 'party', {
        tags: [tag.id],
        actions: [strike],
        actionPriority: [strike.id],
        effects:
          chargePotency === undefined
            ? []
            : [{ id: 'core:charge', category: 'buff', potency: chargePotency, counter: 2 }],
      });
      const target = actor('z-action-target', 'enemy', {
        actions: [],
        nextEventAt: 10_000,
        statusImmunities: options.immune ? ['core:rooted'] : [],
        effects:
          options.existingRootedPotency === undefined
            ? []
            : [
                {
                  id: 'core:rooted',
                  category: 'control',
                  potency: options.existingRootedPotency,
                  counter: 2,
                },
              ],
      });
      return advanceCombat(
        createCombatState(
          `action-used-cost-${chargePotency ?? 'none'}`,
          [caster, target],
          80,
          {},
          [tag],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    };

    const successful = run(2);
    const partial = run(3);
    const insufficient = run(1);
    const absent = run();
    const immune = run(2, { immune: true });
    const strongerExistingStatus = run(2, { existingRootedPotency: 4 });
    expect(successful.actors.find(({ id }) => id === 'z-action-target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:rooted', potency: 2, counter: 1 }),
    );
    expect(successful.actors.find(({ id }) => id === 'a-action-user')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(successful.log[0]?.tagInteractions).toContainEqual(
      expect.objectContaining({ interactionId: 'test:action-used-root' }),
    );
    expect(
      successful.actors.find(({ id }) => id === 'a-action-user')?.tagUseCounts?.[
        'action-used-root'
      ],
    ).toBe(1);
    expect(partial.actors.find(({ id }) => id === 'a-action-user')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
    for (const state of [insufficient, absent, immune]) {
      expect(state.actors.find(({ id }) => id === 'z-action-target')?.effects).not.toContainEqual(
        expect.objectContaining({ id: 'core:rooted' }),
      );
      expect(state.log[0]?.tagInteractions).not.toContainEqual(
        expect.objectContaining({ interactionId: 'test:action-used-root' }),
      );
      expect(
        state.actors.find(({ id }) => id === 'a-action-user')?.tagUseCounts?.['action-used-root'],
      ).toBeUndefined();
    }
    expect(
      strongerExistingStatus.actors.find(({ id }) => id === 'z-action-target')?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:rooted', potency: 4 }));
    expect(
      strongerExistingStatus.actors.find(({ id }) => id === 'a-action-user')?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:charge', potency: 2 }));
    expect(insufficient.actors.find(({ id }) => id === 'a-action-user')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
  });

  it('defaults optional action-used values and ignores malformed event operations', () => {
    const energyStrike: CombatAction = {
      ...strike,
      id: 'test:action-used-energy-strike',
      properties: ['mana'],
    };
    const tag: EnemyTagDefinition = {
      id: 'test:action-used-defaults',
      category: 'behavior',
      name: 'Action used defaults',
      description: 'Exercises optional and invalid action-used operation payloads.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['action.used'],
      modifiers: [
        {
          id: 'action-used-free-status',
          event: 'action.used',
          conditions: [],
          interactionId: 'test:action-used-free-status',
          potency: 1,
          priority: 1,
          effect: {
            type: 'on_target_effect',
            value: { status: { id: 'core:rooted', category: 'control', counter: 1 } },
          },
        },
        {
          id: 'action-used-non-charge-cost',
          event: 'action.used',
          conditions: [],
          interactionId: 'test:action-used-non-charge-cost',
          potency: 1,
          priority: 2,
          effect: {
            type: 'on_target_effect',
            value: {
              status: { id: 'core:stun', category: 'control', potency: 1, counter: 1 },
              cost: { statusId: 'core:mana', amount: 1 },
            },
          },
        },
        {
          id: 'action-used-unaffordable-cost',
          event: 'action.used',
          conditions: [],
          interactionId: 'test:action-used-unaffordable-cost',
          potency: 1,
          priority: 3,
          effect: {
            type: 'on_target_effect',
            value: {
              status: { id: 'core:poison', category: 'dot', potency: 1, counter: 1 },
              cost: { statusId: 'core:charge', amount: 1 },
            },
          },
        },
        {
          id: 'action-used-unsupported-operation',
          event: 'action.used',
          conditions: [],
          interactionId: 'test:action-used-unsupported-operation',
          potency: 1,
          priority: 4,
          effect: { type: 'damage_multiplier', value: 2 },
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    } as unknown as EnemyTagDefinition;
    const state = createCombatState(
      'action-used-default-values',
      [
        actor('a-default-user', 'party', {
          tags: [tag.id],
          actions: [energyStrike],
          actionPriority: [energyStrike.id],
          effects: [{ id: 'core:mana', category: 'buff', potency: 2, counter: 2 }],
        }),
        actor('z-default-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
      ],
      81,
      {},
      [tag],
    );
    delete state.statusRegistry;
    const mana = state.actors.find(({ id }) => id === 'a-default-user')?.effects[0];
    if (mana) delete mana.potency;

    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === 'z-default-target')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:rooted', potency: 1, counter: 1 }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === 'z-default-target')?.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:stun' }),
        expect.objectContaining({ id: 'core:poison' }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === 'a-default-user')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:mana' })]),
    );
  });

  it('draws animal and human aggression toward Oni without changing other target selection', () => {
    const content = loadOfficialContent();
    const oniRace = content.races.get('oni')!;
    const oniTags = [...(oniRace.combatTags ?? []), oniRace.combatTag!.id];
    const humanTag = content.enemyTags.get('base:human');
    expect(humanTag?.properties).toContain('human');
    expect(oniRace.combatTag?.modifiers.map((modifier) => modifier.id)).toContain(
      'presence-heavy-target-priority',
    );

    const selectedTarget = (hunterTag: string) => {
      const attack = { ...strike, id: 'test:presence-heavy-attack' };
      const result = advanceCombat(
        createCombatState(
          `presence-heavy-${hunterTag}`,
          [
            actor('a-companion', 'party', { actions: [] }),
            actor('z-oni', 'party', { speciesId: 'oni', tags: oniTags, actions: [] }),
            actor('b-hunter', 'enemy', {
              tags: [hunterTag],
              actions: [attack],
              actionPriority: [attack.id],
            }),
          ],
          66,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      return result.log.find((entry) => entry.actorId === 'b-hunter' && entry.kind === 'attack')
        ?.targetId;
    };

    expect(selectedTarget('base:human')).toBe('z-oni');
    expect(selectedTarget('base:beast')).toBe('z-oni');
    expect(selectedTarget('base:construct')).toBe('a-companion');
  });

  it.each(['core:confusion', 'core:exhaustion', 'core:haste', 'core:speed-increase'])(
    'applies the Dwarf racial immunity to %s without granting immunity to other statuses',
    (statusId) => {
      const content = loadOfficialContent();
      const dwarfRace = content.races.get('dwarf')!;
      const dwarf = actor('z-dwarf', 'party', {
        tags: [dwarfRace.combatTag!.id],
        actions: [],
      });
      const incoming: CombatAction = {
        id: 'test:apply-dwarf-status',
        name: 'Status test',
        kind: 'support',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        effects: [
          {
            id: statusId,
            category: ['core:confusion', 'core:exhaustion'].includes(statusId)
              ? statusId === 'core:exhaustion'
                ? 'debuff'
                : 'control'
              : 'buff',
            potency: 1,
            counter: 2,
          },
          { id: 'core:poison', category: 'dot', potency: 1, counter: 2 },
        ],
      };
      const attacker = actor('a-attacker', 'enemy', {
        actions: [incoming],
        actionPriority: [incoming.id],
      });
      const result = advanceCombat(
        createCombatState(
          'dwarf-status-immunity',
          [attacker, dwarf],
          17,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      expect(result.actors.find((entry) => entry.id === 'z-dwarf')?.effects).toEqual([
        expect.objectContaining({ id: 'core:poison' }),
      ]);
    },
  );

  it('allows Dwarf to receive speed-reducing effects', () => {
    const content = loadOfficialContent();
    const action: CombatAction = {
      id: 'test:apply-slowing-effect',
      name: 'Slowing effect',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:slowness', category: 'debuff', potency: 1, counter: 2 }],
    };
    const result = advanceCombat(
      createCombatState(
        'dwarf-accepts-speed-debuff',
        [
          actor('a-slowing-attacker', 'enemy', {
            actions: [action],
            actionPriority: [action.id],
          }),
          actor('z-dwarf', 'party', { tags: ['race:dwarf-resilience'], actions: [] }),
        ],
        18,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === 'z-dwarf')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:slowness' }),
    );
  });

  it('removes only an action-speed increase from a status received by Dwarf', () => {
    const content = loadOfficialContent();
    const haste: AppliedCombatEffect = {
      id: 'mod:rapid-actions',
      category: 'buff',
      potency: 1,
      counter: 5,
      mechanics: {
        durationUnit: 'seconds',
        maxDuration: 5,
        operations: [],
        modifiers: [{ target: 'action_interval', mode: 'multiply', valueByPotency: [0.5] }],
      },
    };
    const action: CombatAction = {
      id: 'test:apply-rapid-actions',
      name: 'Rapid actions',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [haste],
    };
    const result = advanceCombat(
      createCombatState(
        'dwarf-action-speed-immunity',
        [
          actor('a-haste-user', 'enemy', { actions: [action], actionPriority: [action.id] }),
          actor('z-dwarf', 'party', { tags: ['race:dwarf-resilience'], actions: [] }),
        ],
        20,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const received = result.actors
      .find(({ id }) => id === 'z-dwarf')
      ?.effects.find(({ id }) => id === haste.id);

    expect(received?.mechanics?.modifiers).toEqual([]);
    expect(received?.counter).toBe(5);
  });

  it('ignores missing entries in a status modifier potency curve', () => {
    const malformedCurve: AppliedCombatEffect = {
      id: 'mod:malformed-curve',
      category: 'buff',
      potency: 1,
      counter: 5,
      mechanics: {
        operations: [],
        modifiers: [
          {
            target: 'action_interval',
            mode: 'multiply',
            valueByPotency: [undefined as unknown as number],
          },
        ],
      },
    };
    const hero = actor('hero', 'party', {
      effects: [malformedCurve],
      nextEventAt: 0,
    });
    const action: CombatAction = { ...strike, target: 'enemy' };
    const state = advanceCombat(
      createCombatState(
        'status-modifier-potency-curve-guard',
        [
          { ...hero, actions: [action], actionPriority: [action.id] },
          actor('z-target', 'enemy', { actions: [] }),
        ],
        21,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'hero')?.nextEventAt).toBe(1_000);
  });

  it('supports additive status modifier potency curves', () => {
    const additiveCurve: AppliedCombatEffect = {
      id: 'mod:additive-interval-curve',
      category: 'buff',
      potency: 1,
      counter: 5,
      mechanics: {
        operations: [],
        modifiers: [{ target: 'action_interval', mode: 'add', valueByPotency: [0.5] }],
      },
    };
    const action: CombatAction = { ...strike, target: 'enemy' };
    const state = advanceCombat(
      createCombatState(
        'status-modifier-additive-potency-curve',
        [
          actor('hero', 'party', {
            actions: [action],
            actionPriority: [action.id],
            effects: [additiveCurve],
            nextEventAt: 0,
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        22,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'hero')?.nextEventAt).toBe(1_500);
  });

  it('keeps other benefits from a status while removing its speed increase for Dwarf', () => {
    const content = loadOfficialContent();
    const auraId = 'core:aura-concentration';
    const auraDefinition = content.effects.get(auraId) as unknown as
      CombatStatusDefinition | undefined;
    const auraMechanics = auraDefinition?.payload?.mechanics;
    if (!auraMechanics) throw new Error('Aura concentration status mechanics are missing.');
    const aura = {
      id: auraId,
      category: 'buff',
      potency: 1,
      counter: 99,
      mechanics: { ...auraMechanics, maxDuration: 99, operations: [] },
    };
    const action: CombatAction = {
      id: 'test:apply-aura-concentration',
      name: 'Aura concentration',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [aura],
    };
    const strengthAttack: CombatAction = {
      ...strike,
      id: 'test:dwarf-aura-strength-attack',
      damage: {
        ...strike.damage!,
        amount: 0,
        attributeScaling: { attribute: 'strength', perPoint: 1, baseValue: 0 },
      },
    };
    const result = advanceCombat(
      createCombatState(
        'dwarf-partial-speed-modifier-immunity',
        [
          actor('a-aura-user', 'enemy', {
            actions: [action],
            actionPriority: [action.id],
          }),
          actor('z-dwarf', 'party', {
            tags: ['race:dwarf-resilience'],
            actions: [strengthAttack],
            actionPriority: [strengthAttack.id],
            attributes: {
              vigor: 10,
              resistance: 20,
              speed: 20,
              dexterity: 10,
              precision: 10,
              strength: 20,
            },
          }),
        ],
        19,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const dwarf = result.actors.find(({ id }) => id === 'z-dwarf')!;
    const activeAura = dwarf.effects.find(({ id }) => id === aura.id)!;

    expect(activeAura.mechanics?.modifiers).not.toContainEqual(
      expect.objectContaining({ target: 'attribute', attribute: 'speed' }),
    );
    expect(activeAura.mechanics?.modifiers).toContainEqual(
      expect.objectContaining({ target: 'attribute', attribute: 'strength' }),
    );
    expect(result.log.find(({ actorId }) => actorId === dwarf.id)?.damageFinal).toBe(22);
    expect(dwarf.nextEventAt).toBe(500);
  });

  it('executes status.applied reactions through the shared race and mod tag registry', () => {
    const reactionTag = {
      id: 'mod:status-applied-reward',
      category: 'behavior' as const,
      name: 'Status reward',
      description: 'Applying a debuff grants the source a buff.',
      origin: 'mod:test',
      activationConditions: ['apply poison'],
      eventsObserved: ['status.applied'],
      modifiers: [
        {
          id: 'status-applied-reward-rule',
          event: 'status.applied',
          conditions: [{ path: 'status.id', op: 'eq' as const, value: 'core:poison' }],
          interactionId: 'mod:status-applied-reward',
          potency: 1,
          priority: 1,
          effect: {
            type: 'on_self_effect' as const,
            value: { id: 'core:blessing', category: 'buff', potency: 2, counter: 2 },
          },
        },
      ],
      interactions: [{ id: 'status-applied-reward', counterplay: 'prevent the status' }],
      requirements: [],
      properties: ['modded'],
    };
    const tags = loadTagRegistry([reactionTag]);
    const poisonousStrike: CombatAction = {
      ...strike,
      effects: [{ id: 'core:poison', category: 'dot', potency: 2, counter: 2 }],
    };
    const reactionState = createCombatState(
      'status-applied-trigger',
      [
        actor('source', 'party', {
          tags: [reactionTag.id],
          actions: [poisonousStrike],
          actionPriority: [poisonousStrike.id],
        }),
        actor('target', 'enemy', { actions: [] }),
      ],
      44,
      {},
      tags,
    );
    delete reactionState.statusRegistry;
    const result = advanceCombat(reactionState, 0);
    expect(result.actors.find(({ id }) => id === 'source')?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:blessing', potency: 2 })]),
    );
  });

  it('lets a status.incoming reaction remove a named status from its owner', () => {
    const content = loadOfficialContent();
    const race = content.races.get('yordle')!;
    const tags = [...content.enemyTags.values()];
    const stunStrike: CombatAction = {
      ...strike,
      kind: 'ranged',
      properties: ['ranged'],
      damage: { ...strike.damage!, properties: ['ranged'] },
      effects: [
        { id: 'core:stun', category: 'control', potency: 2, counter: 1 },
        { id: 'core:fragile', category: 'debuff', potency: 1, counter: 2 },
      ],
    };
    const target = createCharacterCombatActor(
      createCharacter({ id: 'z-captured', name: 'Yordle', raceId: 'yordle', classId: 'wanderer' }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      content.systems,
      [...content.energies.values()],
    );
    target.side = 'enemy';
    target.position = { x: 1, y: 0 };
    target.actions = [];
    target.actionPriority = [];
    target.nextEventAt = 10_000;
    target.effects.push({ id: 'core:charge', category: 'buff', potency: 5, counter: 2 });
    expect(target.tags).toContain('race:yordle-capture');
    expect(target.statusCategoryPotencyMultipliers).toMatchObject({ control: 2, debuff: 2 });
    expect(
      evaluateTagEffects(
        target.tags,
        'status.incoming',
        { status: { id: 'core:stun', category: 'control' } },
        tags,
      ),
    ).toContainEqual(expect.objectContaining({ type: 'status_remove' }));
    const result = advanceCombat(
      createCombatState(
        'incoming-status-removal',
        [actor('a-captor', 'party', { actions: [stunStrike] }), target],
        45,
        {},
        tags,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const captured = result.actors.find(({ id }) => id === target.id)!;

    expect(captured.effects).toContainEqual(
      expect.objectContaining({ id: 'core:stun', potency: 4 }),
    );
    expect(captured.effects).not.toContainEqual(expect.objectContaining({ id: 'core:charge' }));
    expect(captured.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 2 }),
    );
  });

  it('lets a status.applied reaction remove a named status from the event counterpart', () => {
    const content = loadOfficialContent();
    const removalTag = {
      id: 'mod:counterpart-status-removal',
      category: 'behavior' as const,
      name: 'Counterpart status removal',
      description: 'An applied status removes charge from its holder.',
      origin: 'mod:test',
      activationConditions: ['a status is applied'],
      eventsObserved: ['status.applied'],
      modifiers: [
        {
          id: 'counterpart-status-removal-rule',
          event: 'status.applied',
          conditions: [{ path: 'status.id', op: 'eq' as const, value: 'core:fragile' }],
          interactionId: 'mod:counterpart-status-removal',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 1,
          effect: {
            type: 'status_remove',
            value: { target: 'counterpart', statusId: 'core:charge' },
          },
        },
      ],
      interactions: [
        { id: 'mod:counterpart-status-removal', counterplay: 'Prevent the applied status.' },
      ],
      requirements: [],
      properties: [],
    } as unknown as EnemyTagDefinition;
    const tags = loadTagRegistry([...content.enemyTags.values(), removalTag]);
    const fragileStrike: CombatAction = {
      ...strike,
      effects: [{ id: 'core:fragile', category: 'debuff', potency: 1, counter: 1 }],
    };
    const target = actor('z-status-holder', 'enemy', {
      actions: [],
      effects: [{ id: 'core:charge', category: 'buff', potency: 3, counter: 2 }],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'counterpart-status-removal',
        [actor('a-source', 'party', { tags: [removalTag.id], actions: [fragileStrike] }), target],
        46,
        {},
        tags,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === target.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('makes Beast body attacks cause Bleeding while ordinary weapon attacks do not', () => {
    const content = loadOfficialContent();
    const race = content.races.get('beast')!;
    const bodyAttack: CombatAction = {
      ...strike,
      id: 'test:beast-body-attack',
      properties: ['unarmed'],
      damage: { ...strike.damage!, properties: ['unarmed'] },
    };
    const armedAttack: CombatAction = {
      ...bodyAttack,
      id: 'test:beast-armed-attack',
      properties: ['metal-weapon'],
      damage: { ...bodyAttack.damage!, properties: ['metal-weapon'] },
    };
    const magicalBodyAttack: CombatAction = {
      ...bodyAttack,
      id: 'test:beast-magical-body-attack',
      kind: 'magic',
      damage: { ...bodyAttack.damage!, channel: 'magical' },
    };
    const fight = (action: CombatAction, seed: number) =>
      advanceCombat(
        createCombatState(
          `beast-body-bleeding-${seed}`,
          [
            actor('a-beast', 'party', {
              speciesId: race.id,
              tags: [...race.combatTags!, 'race:beast-body-bleeding'],
              actions: [action],
              actionPriority: [action.id],
            }),
            actor('z-victim', 'enemy', { actions: [], nextEventAt: 10_000 }),
          ],
          seed,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    const bodyHit = fight(bodyAttack, 47).actors.find(({ id }) => id === 'z-victim')!;
    const weaponHit = fight(armedAttack, 48).actors.find(({ id }) => id === 'z-victim')!;
    const magicalHit = fight(magicalBodyAttack, 49).actors.find(({ id }) => id === 'z-victim')!;

    expect(bodyHit.effects).toContainEqual(
      expect.objectContaining({ id: 'core:bleeding', potency: 12, counter: 1 }),
    );
    expect(weaponHit.effects).not.toContainEqual(expect.objectContaining({ id: 'core:bleeding' }));
    expect(magicalHit.effects).not.toContainEqual(expect.objectContaining({ id: 'core:bleeding' }));
  });

  it('stacks received-damage Protection by source through universal status reactions', () => {
    const content = loadOfficialContent();
    const race = content.races.get('beast')!;
    const protectionTag = content.enemyTags.get('race:beast-confrontation')!;
    expect(race.combatTags).toContain(protectionTag.id);
    const beast = actor('a-beast', 'party', {
      speciesId: race.id,
      tags: race.combatTags!,
      hp: { current: 1_000, maximum: 1_000 },
      actions: [],
    });
    const firstSource = actor('m-source-a', 'enemy', {
      actions: [{ ...strike, intervalMs: 2_000 }],
      actionPriority: [strike.id],
    });
    const secondSourceAction: CombatAction = {
      ...strike,
      id: 'test:confrontation-magic-source',
      kind: 'magic',
      damage: { ...strike.damage!, channel: 'magical' },
    };
    const secondSource = actor('z-source-b', 'enemy', {
      actions: [{ ...secondSourceAction, maxUsesPerCombat: 1 }],
      actionPriority: [secondSourceAction.id],
      nextEventAt: 1_000,
    });
    const initial = createCombatState(
      'source-specific-confrontation',
      [beast, firstSource, secondSource],
      611,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const secondSourceHit = advanceCombat(initial, 1_000);
    expect(
      secondSourceHit.log.find(({ actorId }) => actorId === secondSource.id)?.damageFinal,
    ).toBe(40);

    const adapted = advanceCombat(secondSourceHit, 2_000);
    expect(
      adapted.log.filter(({ actorId }) => actorId === firstSource.id).at(-1)?.damageFinal,
    ).toBe(36);
    expect(adapted.actors.find(({ id }) => id === beast.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:protection',
        potency: 3,
        sourcePotencies: { [firstSource.id]: 2, [secondSource.id]: 1 },
        combatOnly: true,
      }),
    );

    const heavyStrike: CombatAction = {
      ...strike,
      id: 'test:repeated-confrontation-strike',
      intervalMs: 1_000,
      damage: { ...strike.damage!, amount: 100 },
    };
    const capped = advanceCombat(
      createCombatState(
        'confrontation-protection-cap',
        [
          actor('a-adaptive-beast', 'party', {
            tags: [protectionTag.id],
            hp: { current: 100_000, maximum: 100_000 },
            actions: [],
          }),
          ...['m-repeated-source-a', 'z-repeated-source-b'].map((id) =>
            actor(id, 'enemy', {
              actions: [heavyStrike],
              actionPriority: [heavyStrike.id],
            }),
          ),
        ],
        612,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      10_000,
    );
    expect(capped.actors.find(({ id }) => id === 'a-adaptive-beast')?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:protection',
        potency: 20,
        sourcePotencies: { 'm-repeated-source-a': 10, 'z-repeated-source-b': 10 },
      }),
    );
  });

  it('executes the Beast empty-shell buff and mental-status rules from status metadata', () => {
    const content = loadOfficialContent();
    const beast = content.races.get('beast')!;
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const tags = [...content.enemyTags.values()];
    const apply = (
      sourceIsBeast: boolean,
      status: AppliedCombatEffect,
      targetSelf = false,
    ): AppliedCombatEffect | undefined => {
      const action: CombatAction = {
        ...strike,
        id: `test:beast-empty-shell:${status.id}:${sourceIsBeast}:${targetSelf}`,
        target: targetSelf ? 'self' : 'enemy',
        effects: [status],
      };
      const sourceId = sourceIsBeast ? 'a-beast' : 'z-caster';
      const sourceSide = sourceIsBeast ? 'party' : 'enemy';
      const targetId = targetSelf ? sourceId : sourceIsBeast ? 'z-target' : 'a-beast';
      const targetSide = targetSelf ? sourceSide : sourceIsBeast ? 'enemy' : 'party';
      const source = actor(sourceId, sourceSide, {
        speciesId: sourceIsBeast ? beast.id : 'other:test',
        tags: sourceIsBeast ? beast.combatTags! : [],
        actions: [action],
        actionPriority: [action.id],
        hp: { current: 10_000, maximum: 10_000 },
      });
      const target = targetSelf
        ? source
        : actor(targetId, targetSide, {
            speciesId: targetId === 'a-beast' ? beast.id : 'other:test',
            tags: targetId === 'a-beast' ? beast.combatTags! : [],
            actions: [],
            hp: { current: 10_000, maximum: 10_000 },
            nextEventAt: 10_000,
          });
      const result = advanceCombat(
        createCombatState(
          `beast-empty-shell:${status.id}:${sourceIsBeast}:${targetSelf}`,
          targetSelf ? [source, actor('z-enemy', 'enemy', { actions: [] })] : [source, target],
          711,
          {},
          tags,
          statusRegistry,
        ),
        0,
      );
      return result.actors
        .find(({ id }) => id === targetId)
        ?.effects.find(({ id }) => id === status.id);
    };

    expect(
      apply(true, { id: 'core:blessing', category: 'buff', potency: 2, counter: 4 }),
    ).toMatchObject({ potency: 2, counter: 2 });
    expect(
      apply(false, { id: 'core:blessing', category: 'buff', potency: 2, counter: 4 }),
    ).toMatchObject({ potency: 2, counter: 2 });
    expect(
      apply(false, {
        id: 'test:energy-buff',
        category: 'energy-buff',
        potency: 2,
        counter: 4,
      }),
    ).toMatchObject({ potency: 2, counter: 2 });
    expect(
      apply(true, { id: 'core:blessing', category: 'buff', potency: 2, counter: 4 }, true),
    ).toMatchObject({ potency: 2, counter: 4 });
    expect(
      apply(true, { id: 'core:blessing', category: 'buff', potency: 2, counter: 3 }),
    ).toMatchObject({ potency: 2, counter: 1 });
    for (const statusId of [
      'core:confusion',
      'core:illusion-dot',
      'core:taunt',
      'core:mental-control',
      'core:terror',
      'core:charm',
      'core:illusion-cc',
      'core:madness',
    ]) {
      const statusDefinition = content.effects.get(statusId)!;
      expect(
        apply(false, {
          id: statusId,
          category: String(statusDefinition.payload.family),
          potency: 3,
          counter: 4,
        }),
      ).toMatchObject({ potency: 6, counter: 8 });
    }
    expect(
      apply(false, { id: 'core:terror', category: 'control', potency: 0, counter: 0 }),
    ).toMatchObject({ potency: 2, counter: 2 });
    expect(
      apply(false, { id: 'core:stun', category: 'control', potency: 3, counter: 4 }),
    ).toMatchObject({ potency: 3, counter: 4 });
  });

  it('marks one automatically selected Beast prey through its first racial action', () => {
    const content = loadOfficialContent();
    const race = content.races.get('beast')!;
    const markAction = race.combatActions?.find(({ id }) => id === 'race:beast-mark-prey');
    expect(markAction).toBeDefined();
    const beast = actor('a-marking-beast', 'party', {
      speciesId: race.id,
      tags: race.combatTags!,
      actions: race.combatActions!,
      actionPriority: race.combatActions!.map(({ id }) => id),
      policy: race.combatPolicy!,
    });
    const firstPrey = actor('m-first-prey', 'enemy', { actions: [], nextEventAt: 10_000 });
    const secondPrey = actor('z-second-prey', 'enemy', { actions: [], nextEventAt: 10_000 });
    const result = advanceCombat(
      createCombatState(
        'beast-marks-a-single-prey',
        [beast, firstPrey, secondPrey],
        712,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const preyMarks = result.actors.flatMap((combatant) =>
      combatant.effects.filter(({ id }) => id === 'race:beast-prey-mark'),
    );

    expect(preyMarks).toHaveLength(1);
    expect(preyMarks[0]).toMatchObject({ potency: 1, counter: 99, sourceActorId: beast.id });
    expect(result.log.find(({ actorId }) => actorId === beast.id)?.actionId).toBe(markAction?.id);
  });

  it('lets Beast spare its marked prey through four turns, including direct execution', () => {
    const content = loadOfficialContent();
    const race = content.races.get('beast')!;
    const template = content.enemyTags.get('base:malignant')!;
    const executionTag: EnemyTagDefinition = {
      ...template,
      id: 'test:marked-prey-execution',
      eventsObserved: ['damage.dealt'],
      modifiers: [
        {
          id: 'execute-marked-prey',
          event: 'damage.dealt',
          conditions: [],
          interactionId: 'test:execute-marked-prey',
          potency: 1,
          priority: 100,
          effect: { type: 'execute_target', value: true },
        },
      ],
      interactions: [
        { id: 'test:execute-marked-prey', counterplay: 'The target is still marked.' },
      ],
    };
    const registry = loadTagRegistry([...content.enemyTags.values(), executionTag]);
    const mark = content.effects.get('race:beast-prey-mark')!;
    const hitAt = (actionsTaken: number, sourceActorId?: string, damageAmount = 500) => {
      const hunter = actor('a-beast', 'party', {
        speciesId: race.id,
        tags: [...race.combatTags!, executionTag.id],
        actions: [{ ...strike, damage: { ...strike.damage!, amount: damageAmount } }],
        hp: { current: 500, maximum: 500 },
        actionsTaken,
      });
      const prey = actor('z-prey', 'enemy', {
        hp: { current: 10, maximum: 10 },
        effects:
          sourceActorId === undefined
            ? []
            : [
                {
                  id: mark.id,
                  category: 'racial',
                  potency: 1,
                  counter: 99,
                  source: { kind: 'race', id: race.id },
                  sourceActorId,
                  mechanics: mark.payload.mechanics as AppliedCombatEffect['mechanics'],
                },
              ],
        nextEventAt: 10_000,
      });
      const result = advanceCombat(
        createCombatState(
          `marked-prey-nonlethal:${actionsTaken}:${sourceActorId ?? 'unmarked'}`,
          [hunter, prey],
          719,
          {},
          registry,
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      return {
        state: result,
        prey: result.actors.find(({ id }) => id === prey.id)!,
        hit: result.log.find(({ actorId }) => actorId === hunter.id)!,
      };
    };

    const fourthOpeningAction = hitAt(3, 'a-beast');
    expect(fourthOpeningAction.hit.effectsApplied).toContain('nonlethal:z-prey');
    expect(fourthOpeningAction.prey).toMatchObject({ state: 'alive', hp: { current: 1 } });
    expect(fourthOpeningAction.hit).toMatchObject({
      killed: false,
      effectsApplied: expect.arrayContaining(['nonlethal:z-prey']),
    });
    expect(hitAt(0, 'a-beast').prey.state).toBe('alive');
    expect(hitAt(0, 'a-beast', 1).hit.effectsApplied).toContain('nonlethal:z-prey');
    expect(hitAt(4, 'a-beast', 1).prey.state).toBe('dead');
    expect(hitAt(0, 'another-beast').prey.state).toBe('dead');
    expect(hitAt(0).prey.state).toBe('dead');

    const firstMarkedHit = hitAt(1, 'a-beast');
    expect(firstMarkedHit.prey.state).toBe('alive');
    expect(firstMarkedHit.prey.effects).not.toContainEqual(
      expect.objectContaining({ id: mark.id }),
    );
    expect(
      firstMarkedHit.state.actors.find(({ id }) => id === 'a-beast')?.nonlethalTargets,
    ).toEqual({ 'beast-luz-morrendo-protects-marked-prey': 'z-prey' });
    const afterFirstHit = structuredClone(firstMarkedHit.state);
    const secondHit = advanceCombat(afterFirstHit, 1_000);
    expect(secondHit.actors.find(({ id }) => id === 'z-prey')).toMatchObject({
      state: 'alive',
      hp: { current: 1 },
    });
    expect(
      secondHit.log.filter(({ actorId, kind }) => actorId === 'a-beast' && kind === 'attack').at(-1)
        ?.effectsApplied,
    ).toContain('nonlethal:z-prey');
    const thirdHit = advanceCombat(secondHit, 2_000);
    expect(thirdHit.actors.find(({ id }) => id === 'z-prey')?.state).toBe('alive');
    const fourthTurn = advanceCombat(thirdHit, 3_000);
    expect(fourthTurn.actors.find(({ id }) => id === 'z-prey')?.state).toBe('dead');

    const anySourceTag: EnemyTagDefinition = {
      ...template,
      id: 'test:any-source-prey-protection',
      eventsObserved: ['attack.outgoing'],
      modifiers: [
        {
          id: 'protect-any-marked-prey',
          event: 'attack.outgoing',
          conditions: [],
          interactionId: 'test:any-source-prey-protection',
          potency: 1,
          priority: 1,
          effect: {
            type: 'nonlethal_target',
            value: { statusId: 'test:shared-prey-mark', source: 'any', beforeActions: 2 },
          },
        },
      ],
      interactions: [
        {
          id: 'test:any-source-prey-protection',
          counterplay: 'The opening action window expires.',
        },
      ],
    };
    const anySourceRegistry = loadTagRegistry([...content.enemyTags.values(), anySourceTag]);
    const anySourceHunter = actor('a-any-source-hunter', 'party', {
      tags: [anySourceTag.id],
      actions: [{ ...strike, damage: { ...strike.damage!, amount: 500 } }],
    });
    const foreignMarkedPrey = actor('z-foreign-marked-prey', 'enemy', {
      hp: { current: 10, maximum: 10 },
      effects: [
        {
          id: 'test:shared-prey-mark',
          category: 'racial',
          potency: 1,
          counter: 1,
          sourceActorId: 'another-hunter',
        },
      ],
      nextEventAt: 10_000,
    });
    const anySourceResult = advanceCombat(
      createCombatState(
        'any-source-nonlethal-prey',
        [anySourceHunter, foreignMarkedPrey],
        720,
        {},
        anySourceRegistry,
      ),
      0,
    );
    expect(anySourceResult.actors.find(({ id }) => id === foreignMarkedPrey.id)?.state).toBe(
      'alive',
    );
  });

  it('adds one potency to Beast prey only when the Beast has not attacked since the prior turn', () => {
    const content = loadOfficialContent();
    const race = content.races.get('beast')!;
    const wait: CombatAction = {
      id: 'test:wait-without-attacking',
      name: 'Wait',
      kind: 'guard',
      target: 'self',
      intervalMs: 5_000,
      accuracy: 1,
    };
    const beast = actor('a-idle-beast', 'party', {
      speciesId: race.id,
      actions: [wait],
      actionPriority: [wait.id],
      nextEventAt: 0,
      attacksTaken: 0,
    });
    const mark = content.effects.get('race:beast-prey-mark')!;
    const prey = actor('z-idle-prey', 'enemy', {
      actions: [wait],
      actionPriority: [wait.id],
      nextEventAt: 1_000,
      effects: [
        {
          id: mark.id,
          category: 'racial',
          potency: 1,
          counter: 99,
          source: { kind: 'race', id: race.id },
          sourceActorId: beast.id,
          mechanics: mark.payload.mechanics as AppliedCombatEffect['mechanics'],
          mechanicCounters: { 'source-attacks': 0 },
          sourcePotencies: { 'z-other-source': 1 },
          untrackedPotency: 0,
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'beast-prey-grows-while-idle',
        [beast, prey],
        713,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      1_000,
    );

    expect(result.actors.find(({ id }) => id === prey.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: mark.id,
        potency: 2,
        sourcePotencies: { 'a-idle-beast': 1, 'z-other-source': 1 },
        untrackedPotency: 0,
      }),
    );

    const attackedBeast = actor('a-active-beast', 'party', {
      actions: [strike],
      actionPriority: [strike.id],
      nextEventAt: 0,
      attacksTaken: 0,
    });
    const decoy = actor('m-decoy', 'enemy', { nextEventAt: 10_000 });
    const markedPrey = actor('z-marked-prey', 'enemy', {
      actions: [wait],
      actionPriority: [wait.id],
      nextEventAt: 1_000,
      effects: [
        {
          id: mark.id,
          category: 'racial',
          potency: 1,
          counter: 99,
          source: { kind: 'race', id: race.id },
          sourceActorId: attackedBeast.id,
          mechanics: mark.payload.mechanics as AppliedCombatEffect['mechanics'],
          mechanicCounters: { 'source-attacks': 0 },
        },
      ],
    });
    const afterAttack = advanceCombat(
      createCombatState(
        'beast-prey-pauses-after-an-attack',
        [attackedBeast, decoy, markedPrey],
        714,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      1_000,
    );

    expect(
      afterAttack.actors.find(({ id }) => id === attackedBeast.id)?.attacksTaken,
    ).toBeGreaterThan(0);
    expect(afterAttack.actors.find(({ id }) => id === markedPrey.id)?.effects).toContainEqual(
      expect.objectContaining({ id: mark.id, potency: 1 }),
    );
  });

  it('prioritizes and consumes Beast prey on a hit, converting its potency to attack and charge', () => {
    const content = loadOfficialContent();
    const race = content.races.get('beast')!;
    const markedPrey = actor('z-marked-prey', 'enemy', {
      hp: { current: 500, maximum: 500 },
      effects: [
        {
          id: 'race:beast-prey-mark',
          category: 'racial',
          potency: 3,
          counter: 99,
          source: { kind: 'race', id: race.id },
          sourceActorId: 'm-beast',
        },
      ],
    });
    const unmarkedEnemy = actor('a-unmarked-enemy', 'enemy', {
      hp: { current: 500, maximum: 500 },
    });
    const beast = actor('m-beast', 'party', {
      speciesId: race.id,
      tags: race.combatTags!,
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 2,
          counter: 1,
          sourceActorId: 'm-beast',
        },
      ],
      actions: [{ ...strike, id: 'test:beast-attack', damage: { ...strike.damage!, amount: 1 } }],
      actionPriority: ['test:beast-attack'],
    });
    markedPrey.effects[0]!.sourceActorId = beast.id;
    const result = advanceCombat(
      createCombatState(
        'beast-attacks-its-marked-prey',
        [beast, unmarkedEnemy, markedPrey],
        715,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const resolvedBeast = result.actors.find(({ id }) => id === beast.id)!;

    expect(result.log.find(({ actorId }) => actorId === beast.id)?.targetId).toBe(markedPrey.id);
    expect(result.actors.find(({ id }) => id === markedPrey.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'race:beast-prey-mark' }),
    );
    expect(resolvedBeast.effects).toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase', potency: 3, counter: 1 }),
    );
    expect(resolvedBeast.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 3, persistent: false }),
    );
    expect(resolvedBeast.attacksTaken).toBe(1);
  });

  it('ignores non-priority targeting modifier values declared by other content', () => {
    const content = loadOfficialContent();
    const template = content.enemyTags.get('base:beast')!;
    const customTag = {
      ...template,
      id: 'mod:non-priority-targeting-value',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'non-priority-target-value',
          event: 'targeting.check',
          conditions: [],
          interactionId: 'mod:non-priority-target-value',
          effect: { type: 'targeting_modifier' as const, value: 'ordinary' },
        },
      ],
    };
    const beast = actor('m-mod-targeting', 'party', {
      tags: [customTag.id],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const firstTarget = actor('a-target', 'enemy');
    const secondTarget = actor('z-target', 'enemy');
    const result = advanceCombat(
      createCombatState(
        'non-priority-targeting-value',
        [beast, firstTarget, secondTarget],
        718,
        {},
        [...content.enemyTags.values(), customTag],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.log.find(({ actorId }) => actorId === beast.id)?.targetId).toBe(firstTarget.id);
  });

  it('only consumes prey owned by the attacker and respects immunity to converted rewards', () => {
    const content = loadOfficialContent();
    const race = content.races.get('beast')!;
    const mark = content.effects.get('race:beast-prey-mark')!;
    const play = (
      beastId: string,
      sourceActorId: string,
      statusImmunities: string[] = [],
      options: {
        omitPotency?: boolean;
        omitStatusRegistry?: boolean;
        existingAttackPotency?: number;
      } = {},
    ) => {
      const prey = actor(`z-prey-${beastId}`, 'enemy', {
        effects: [
          {
            id: mark.id,
            category: 'racial',
            ...(options.omitPotency ? {} : { potency: 3 }),
            counter: 99,
            source: { kind: 'race', id: race.id },
            sourceActorId,
          },
        ],
      });
      const beast = actor(beastId, 'party', {
        speciesId: race.id,
        tags: race.combatTags!,
        statusImmunities,
        effects:
          options.existingAttackPotency === undefined
            ? []
            : [
                {
                  id: 'core:attack-increase',
                  category: 'buff',
                  potency: options.existingAttackPotency,
                  counter: 99,
                  sourceActorId: beastId,
                },
              ],
        actions: [
          { ...strike, id: `test:${beastId}-attack`, damage: { ...strike.damage!, amount: 1 } },
        ],
        actionPriority: [`test:${beastId}-attack`],
      });
      prey.effects[0]!.sourceActorId = sourceActorId;
      const state = createCombatState(
        `beast-prey-reward-${beastId}`,
        [beast, prey],
        716,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      );
      if (options.omitPotency) {
        const activeMark = state.actors
          .find(({ id }) => id === prey.id)
          ?.effects.find(({ id }) => id === mark.id);
        if (activeMark) delete activeMark.potency;
      }
      if (options.omitStatusRegistry) delete state.statusRegistry;
      const result = advanceCombat(state, 0);
      return { beast: result.actors.find(({ id }) => id === beastId)!, prey: result.actors[1]! };
    };

    const foreignMark = play('m-foreign-mark', 'another-beast');
    expect(foreignMark.prey.effects).toContainEqual(
      expect.objectContaining({ id: mark.id, sourceActorId: 'another-beast' }),
    );
    expect(foreignMark.beast.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase' }),
    );
    expect(foreignMark.beast.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );

    const immuneReward = play('m-immune-reward', 'm-immune-reward', ['core:attack-increase']);
    expect(immuneReward.prey.effects).not.toContainEqual(expect.objectContaining({ id: mark.id }));
    expect(immuneReward.beast.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase' }),
    );
    expect(immuneReward.beast.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );

    const immuneCharge = play('m-immune-charge', 'm-immune-charge', ['core:charge']);
    expect(immuneCharge.prey.effects).not.toContainEqual(expect.objectContaining({ id: mark.id }));
    expect(immuneCharge.beast.effects).toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase', potency: 3 }),
    );
    expect(immuneCharge.beast.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 3 }),
    );

    const strongerExisting = play('m-stronger-attack', 'm-stronger-attack', [], {
      existingAttackPotency: 5,
    });
    expect(strongerExisting.prey.effects).not.toContainEqual(
      expect.objectContaining({ id: mark.id }),
    );
    expect(strongerExisting.beast.effects).toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase', potency: 5 }),
    );

    const defaults = play('m-default-reward', 'm-default-reward', [], {
      omitPotency: true,
      omitStatusRegistry: true,
    });
    expect(defaults.prey.effects).not.toContainEqual(expect.objectContaining({ id: mark.id }));
    expect(defaults.beast.effects).toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase', potency: 1 }),
    );
  });

  it('does not grow orphaned prey marks and obeys the target potency cap', () => {
    const content = loadOfficialContent();
    const mark = content.effects.get('race:beast-prey-mark')!;
    const wait: CombatAction = {
      id: 'test:wait-for-prey-growth',
      name: 'Wait',
      kind: 'guard',
      target: 'self',
      intervalMs: 5_000,
      accuracy: 1,
    };
    const source = actor('a-idle-source', 'party', {
      actions: [wait],
      actionPriority: [wait.id],
      nextEventAt: 5_000,
    });
    const orphaned = actor('m-orphaned-prey', 'enemy', {
      actions: [wait],
      actionPriority: [wait.id],
      nextEventAt: 1_000,
      effects: [
        {
          id: mark.id,
          category: 'racial',
          potency: 1,
          counter: 99,
          sourceActorId: 'missing-source',
          mechanics: mark.payload.mechanics as AppliedCombatEffect['mechanics'],
          mechanicCounters: {},
        },
      ],
    });
    const capped = actor('z-capped-prey', 'enemy', {
      actions: [wait],
      actionPriority: [wait.id],
      nextEventAt: 1_000,
      statusPotencyCaps: { [mark.id]: 1 },
      effects: [
        {
          id: mark.id,
          category: 'racial',
          counter: 99,
          sourceActorId: source.id,
          mechanics: mark.payload.mechanics as AppliedCombatEffect['mechanics'],
        },
      ],
    });
    const state = createCombatState(
      'orphaned-and-capped-prey',
      [source, orphaned, capped],
      717,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const cappedMark = state.actors
      .find(({ id }) => id === capped.id)
      ?.effects.find(({ id }) => id === mark.id);
    if (cappedMark) delete cappedMark.potency;
    delete state.statusRegistry;
    const result = advanceCombat(state, 1_000);

    for (const prey of [orphaned, capped]) {
      expect(result.actors.find(({ id }) => id === prey.id)?.effects).toContainEqual(
        expect.objectContaining({ id: mark.id, potency: 1 }),
      );
    }
  });

  it('uses legacy sourceActorId for source-bound modifiers without a potency map', () => {
    const sourceBoundModifier: AppliedCombatEffect = {
      id: 'test:source-bound-attack-reduction',
      category: 'buff',
      potency: 2,
      counter: 0,
      persistent: true,
      sourceActorId: 'z-defender',
      mechanics: {
        operations: [],
        modifiers: [
          {
            target: 'outgoing_damage',
            mode: 'multiply',
            valuePerPotency: -0.25,
            onlyAgainstSource: true,
          },
        ],
      },
    };
    const result = advanceCombat(
      createCombatState(
        'legacy-source-bound-modifier',
        [
          actor('a-attacker', 'party', { effects: [sourceBoundModifier] }),
          actor('z-defender', 'enemy', { actions: [] }),
        ],
        613,
      ),
      0,
    );

    expect(result.log.find(({ actorId }) => actorId === 'a-attacker')?.damageFinal).toBe(20);
  });

  it('counts limited damage-received status stacks through the universal reaction path', () => {
    const content = loadOfficialContent();
    const protectionTag = content.enemyTags.get('race:beast-confrontation')!;
    const limitedTag = loadTagRegistry([
      {
        ...protectionTag,
        id: 'race:test-limited-confrontation',
        modifiers: [
          {
            ...protectionTag.modifiers[0]!,
            id: 'limited-confrontation-stack',
            maxUsesPerCombat: 2,
            effect: {
              type: 'status_stack',
              value: {
                status: {
                  id: 'core:protection',
                  category: 'buff',
                  potency: 1,
                  counter: 0,
                  persistent: true,
                  combatOnly: true,
                  mechanics: {
                    operations: [],
                    modifiers: [
                      {
                        target: 'incoming_damage',
                        mode: 'multiply',
                        valuePerPotency: -0.01,
                        onlyAgainstSource: true,
                      },
                    ],
                  },
                },
                potencyPerTrigger: 1,
                maximumPotencyPerSource: 1,
                sourcePath: 'attacker.id',
              },
            },
          },
        ],
      },
    ])[0]!;
    const state = createCombatState(
      'limited-damage-received-stack',
      [
        actor('a-beast', 'party', {
          tags: [limitedTag.id],
          hp: { current: 1_000, maximum: 1_000 },
          actions: [],
        }),
        actor('z-source', 'enemy'),
      ],
      614,
      {},
      [limitedTag],
    );
    const result = advanceCombat(state, 1_000);
    const beast = result.actors.find(({ id }) => id === 'a-beast')!;

    expect(beast.tagUseCounts?.['limited-confrontation-stack']).toBe(1);
    expect(beast.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:protection',
        potency: 1,
        sourcePotencies: { 'z-source': 1 },
      }),
    );
  });

  it('runs target status reactions, stacks their payloads, and ignores malformed optional payloads', () => {
    const reactionTag = {
      id: 'mod:target-status-reactions',
      category: 'behavior' as const,
      name: 'Target status reactions',
      description: 'Adds a target status in response to each applied effect.',
      origin: 'mod:test',
      activationConditions: ['apply statuses'],
      eventsObserved: ['status.applied', 'damage.dealt'],
      modifiers: [
        {
          id: 'missing-target-status',
          event: 'status.applied',
          conditions: [],
          interactionId: 'mod:missing-target-status',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 1,
          effect: { type: 'on_target_effect', value: {} },
        },
        {
          id: 'non-string-self-status',
          event: 'status.applied',
          conditions: [],
          interactionId: 'mod:non-string-self-status',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 1,
          effect: { type: 'on_self_effect', value: { id: 7, category: 'buff' } },
        },
        {
          id: 'stacked-target-status',
          event: 'status.applied',
          conditions: [],
          interactionId: 'mod:stacked-target-status',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 2,
          effect: {
            type: 'on_target_effect',
            value: {
              status: { id: 'core:haste', category: 'buff', potency: 1, counter: 3 },
              potencyPerApplication: 1,
            },
          },
        },
        {
          id: 'damage-missing-target-status',
          event: 'damage.dealt',
          conditions: [],
          interactionId: 'mod:damage-missing-target-status',
          potency: 1,
          priority: 1,
          effect: { type: 'on_target_effect', value: {} },
        },
      ],
      interactions: [{ id: 'status-reactions', counterplay: 'remove the tag' }],
      requirements: [],
      properties: ['modded'],
    } as unknown as EnemyTagDefinition;
    const action: CombatAction = {
      ...strike,
      id: 'test:apply-two-statuses',
      effects: [
        { id: 'core:poison', category: 'dot', potency: 1, counter: 3 },
        { id: 'core:burn', category: 'dot', potency: 1, counter: 3 },
      ],
    };
    const reactionState = createCombatState(
      'target-status-reactions',
      [
        actor('source', 'party', {
          tags: [reactionTag.id],
          actions: [action],
          actionPriority: [action.id],
        }),
        actor('target', 'enemy', { actions: [] }),
      ],
      71,
      {},
      [reactionTag],
    );
    delete reactionState.statusRegistry;
    const result = advanceCombat(reactionState, 0);

    expect(result.actors.find(({ id }) => id === 'target')?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:haste', potency: 2 })]),
    );
    expect(result.actors.find(({ id }) => id === 'source')?.effects).toEqual([]);
  });

  it('forces failed actions, consumes the failure charge, and stops an actor killed at action start', () => {
    const support: CombatAction = {
      id: 'test:failed-support',
      name: 'Failed support',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const failure = {
      id: 'test:forced-failure',
      category: 'control',
      potency: 1,
      counter: 3,
      mechanics: {
        operations: [],
        actionRules: { failActions: true, failActionKinds: ['support' as const] },
      },
    };
    const skipped = advanceCombat(
      createCombatState(
        'forced-support-failure',
        [
          actor('a-hero', 'party', {
            actions: [support],
            actionPriority: [support.id],
            effects: [failure],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        79,
      ),
      0,
    );
    expect(skipped.log).toContainEqual(
      expect.objectContaining({
        kind: 'action_skipped',
        actionId: support.id,
        damageInitial: 0,
        effectsApplied: ['failed:test:forced-failure'],
      }),
    );
    expect(skipped.actors.find(({ id }) => id === 'a-hero')?.effects).toEqual([]);

    const lethalDot = {
      id: 'test:action-start-lethal-dot',
      category: 'dot',
      potency: 1,
      counter: 2,
      mechanics: {
        operations: [
          {
            trigger: 'action_start' as const,
            operation: 'damage' as const,
            formula: 'potency' as const,
            amountPerPotency: 5,
            channel: 'true' as const,
          },
        ],
      },
    };
    const killedAtStart = advanceCombat(
      createCombatState(
        'actor-killed-at-action-start',
        [
          actor('a-doomed', 'party', {
            hp: { current: 1, maximum: 100 },
            effects: [lethalDot],
          }),
          actor('z-survivor', 'enemy', { actions: [] }),
        ],
        83,
      ),
      0,
    );
    expect(killedAtStart.actors.find(({ id }) => id === 'a-doomed')).toMatchObject({
      state: 'dead',
      actionsTaken: 1,
    });
  });

  it.each([
    ['attack.evaded', 'attacker', 'core:haste'],
    ['attack.blocked', 'defender', 'core:attack-increase'],
  ] as const)(
    'applies declared status reactions when an attack is %s',
    (event, owner, statusId) => {
      const tagId = `test:${event}-status`;
      const tag = reactionTag(tagId, [
        reactionRule(
          `${tagId}:rule`,
          event,
          'status_stack',
          {
            status: { id: statusId, category: 'buff', potency: 1, counter: 2 },
            potencyPerTrigger: 4,
            maximumPotency: 4,
            sourcePath: 'actor.id',
          },
          [],
          1,
        ),
        reactionRule(`${tagId}:other-event-effect`, event, 'counterattack', true, []),
      ]);
      const attacker = actor('a-attacker', 'party', {
        tags: owner === 'attacker' ? [tagId] : [],
        actions: [strike],
        actionPriority: [strike.id],
      });
      const defender = actor('z-defender', 'enemy', {
        tags: [
          ...(event === 'attack.blocked' ? ['base:invisible'] : []),
          ...(owner === 'defender' ? [tagId] : []),
        ],
        guarantees: { hits: 0, semiHits: 0, evasions: event === 'attack.evaded' ? 1 : 0 },
        actions: [],
        nextEventAt: 10_000,
      });
      const state = advanceCombat(
        createCombatState(
          `attack-outcome-status:${event}`,
          [attacker, defender],
          7,
          {},
          loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
        ),
        0,
      );
      const ownerId = owner === 'attacker' ? attacker.id : defender.id;

      expect(
        state.log.find((entry) => entry.actorId === attacker.id)?.[
          event === 'attack.evaded' ? 'evaded' : 'blocked'
        ],
      ).toBe(true);
      expect(state.actors.find(({ id }) => id === ownerId)?.effects).toContainEqual(
        expect.objectContaining({ id: statusId, potency: 4, counter: 2 }),
      );
    },
  );

  it('builds Intelligent Weapon learning charges from misses, defended blows, and received damage', () => {
    const content = loadOfficialContent();
    const race = content.races.get('intelligent-weapon')!;
    const tagId = race.combatTag!.id;
    const streakId = 'race:intelligent-weapon:miss-streak';
    const registry = [...content.enemyTags.values()];
    const missAction: CombatAction = { ...strike, id: 'test:learning-miss', accuracy: 0 };

    const missed = advanceCombat(
      createCombatState(
        'weapon-learning-missed',
        [
          actor('a-missed-weapon', 'party', {
            tags: [tagId],
            actions: [missAction],
            actionPriority: [missAction.id],
            guarantees: { hits: 0, semiHits: 0, evasions: 0 },
          }),
          actor('z-missed-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        31,
        {},
        registry,
      ),
      0,
    );
    expect(missed.actors.find(({ id }) => id === 'a-missed-weapon')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge', potency: 1, counter: 2 }),
        expect.objectContaining({ id: streakId, potency: 1, persistent: true, combatOnly: true }),
      ]),
    );

    const defended = advanceCombat(
      createCombatState(
        'weapon-learning-defended',
        [
          actor('a-defended-weapon', 'party', { tags: [tagId] }),
          actor('z-defending-target', 'enemy', {
            tags: ['base:invisible'],
            actions: [],
            nextEventAt: 10_000,
          }),
        ],
        32,
        {},
        registry,
      ),
      0,
    );
    expect(defended.actors.find(({ id }) => id === 'a-defended-weapon')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge', potency: 1 }),
        expect.objectContaining({ id: streakId, potency: 1 }),
      ]),
    );

    const injured = advanceCombat(
      createCombatState(
        'weapon-learning-injured',
        [
          actor('a-injuring-foe', 'party'),
          actor('z-injured-weapon', 'enemy', {
            tags: [tagId],
            actions: [],
            nextEventAt: 10_000,
          }),
        ],
        33,
        {},
        registry,
      ),
      0,
    );
    expect(injured.actors.find(({ id }) => id === 'z-injured-weapon')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1, counter: 2 }),
    );
  });

  it('spends all learned charges on the next hit after four misses', () => {
    const content = loadOfficialContent();
    const tagId = content.races.get('intelligent-weapon')!.combatTag!.id;
    const streakId = 'race:intelligent-weapon:miss-streak';
    const learnedStrike: CombatAction = {
      ...strike,
      damage: {
        ...strike.damage!,
        attributeScaling: { attribute: 'strength', perPoint: 1, baseValue: 10 },
      },
    };
    const weapon = actor('a-learning-weapon', 'party', {
      tags: [tagId],
      actions: [learnedStrike],
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 2,
          counter: 2,
          persistent: true,
          sourceActorId: 'a-learning-weapon',
        },
        {
          id: streakId,
          category: 'racial',
          potency: 4,
          counter: 0,
          persistent: true,
          sourceActorId: 'a-learning-weapon',
          source: { kind: 'race', id: tagId },
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'weapon-learning-release',
        [weapon, actor('z-learning-target', 'enemy', { actions: [], nextEventAt: 10_000 })],
        34,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.log[0]).toMatchObject({ damageInitial: 120, damageFinal: 120 });
    expect(result.actors.find(({ id }) => id === weapon.id)?.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge' }),
        expect.objectContaining({ id: streakId }),
      ]),
    );
  });

  it('automatically spends ordinary learning charges on attack, haste, and low-health protection', () => {
    const content = loadOfficialContent();
    const tagId = content.races.get('intelligent-weapon')!.combatTag!.id;
    const registry = [...content.enemyTags.values()];
    const learnedStrike: CombatAction = {
      ...strike,
      damage: {
        ...strike.damage!,
        attributeScaling: { attribute: 'strength', perPoint: 1, baseValue: 10 },
      },
    };
    const actorWithCharges = (id: string, hp: number, charge: number) =>
      actor(id, 'party', {
        tags: [tagId],
        actions: [learnedStrike],
        hp: { current: hp, maximum: 100 },
        effects: [
          {
            id: 'core:charge',
            category: 'buff',
            potency: charge,
            counter: 2,
            persistent: true,
            sourceActorId: id,
          },
        ],
      });

    const ordinary = advanceCombat(
      createCombatState(
        'weapon-learning-ordinary-spend',
        [
          actorWithCharges('a-ordinary-weapon', 100, 3),
          actor('z-ordinary-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        35,
        {},
        registry,
      ),
      0,
    );
    expect(ordinary.log[0]).toMatchObject({ damageInitial: 60, damageFinal: 60 });
    expect(ordinary.actors.find(({ id }) => id === 'a-ordinary-weapon')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 2, counter: 1 }),
        expect.objectContaining({ id: 'core:haste', potency: 1, counter: 1 }),
      ]),
    );

    const protectedCarrier = advanceCombat(
      createCombatState(
        'weapon-learning-protection',
        [
          actorWithCharges('a-protected-weapon', 20, 1),
          actor('z-protection-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        36,
        {},
        registry,
      ),
      0,
    );
    expect(
      protectedCarrier.actors.find(({ id }) => id === 'a-protected-weapon')?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:protection', potency: 1, counter: 1 }));
  });

  it('exchanges a target resource and removes owner statuses on action-used events', () => {
    const tagId = 'test:action-used-status-operations';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:a-partial-exchange`,
        'action.used',
        'status_exchange',
        {
          consumeStatusId: 'core:charge',
          consumeFrom: 'target',
          consumeAmount: 1,
          rewardTo: 'target',
          rewards: [{ status: { id: 'core:haste', category: 'buff', potency: 1, counter: 1 } }],
        },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:b-insufficient-exchange`,
        'action.used',
        'status_exchange',
        {
          consumeStatusId: 'core:charge',
          consumeFrom: 'target',
          consumeAmount: 2,
          rewardTo: 'target',
          rewards: [
            { status: { id: 'core:protection', category: 'buff', potency: 1, counter: 1 } },
          ],
        },
        [],
      ),
      reactionRule(
        `${tagId}:remove-owner-status`,
        'action.used',
        'status_remove',
        { target: 'owner', statusId: 'test:carrier-marker' },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:remove-missing-owner-status`,
        'action.used',
        'status_remove',
        { target: 'owner', statusId: 'test:missing-carrier-marker' },
        [],
      ),
      reactionRule(
        `${tagId}:remove-unmetered-owner-status`,
        'action.used',
        'status_remove',
        { target: 'owner', statusId: 'test:unmetered-carrier-marker' },
        [],
      ),
    ]);
    const carrier = actor('a-operation-carrier', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:carrier-marker',
          category: 'racial',
          potency: 1,
          counter: 0,
          persistent: true,
        },
        {
          id: 'test:unmetered-carrier-marker',
          category: 'racial',
          potency: 1,
          counter: 0,
          persistent: true,
        },
      ],
    });
    const target = actor('z-operation-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 2,
          counter: 2,
          sourceActorId: carrier.id,
          sourcePotencies: { [carrier.id]: 2 },
          untrackedPotency: 0,
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'action-used-status-operations',
        [carrier, target],
        37,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalTarget = result.actors.find(({ id }) => id === target.id)!;

    expect(finalTarget.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'core:charge',
          potency: 1,
          sourcePotencies: { [carrier.id]: 1 },
        }),
        expect.objectContaining({ id: 'core:haste', potency: 1, sourceActorId: carrier.id }),
      ]),
    );
    expect(finalTarget.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:protection' }),
    );
    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:carrier-marker' }),
    );
    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:unmetered-carrier-marker' }),
    );

    const splitCarrier = actor('a-split-operation-carrier', 'party', { tags: [tagId] });
    const splitTarget = actor('z-split-operation-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 2,
          counter: 2,
          sourceActorId: splitCarrier.id,
          sourcePotencies: { [splitCarrier.id]: 1, 'another-source': 1 },
          untrackedPotency: 0,
        },
      ],
    });
    const split = advanceCombat(
      createCombatState(
        'action-used-status-operations-split-source',
        [splitCarrier, splitTarget],
        40,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    expect(split.actors.find(({ id }) => id === splitTarget.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:charge',
        potency: 1,
        sourcePotencies: { 'another-source': 1 },
      }),
    );
  });

  it('reacts when a stronger status replaces an active status with the same ID', () => {
    const tagId = 'test:status-replacement-reaction';
    const statusId = 'test:replaceable-status';
    const rewardId = 'test:status-replacement-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:reward-replacement`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: statusId },
          { path: 'cause', op: 'eq', value: 'replaced' },
          { path: 'removalOperation', op: 'eq', value: 'status_replacement' },
        ],
      ),
    ]);
    const attack: CombatAction = {
      ...strike,
      id: 'test:replace-status',
      effects: [{ id: statusId, category: 'buff', potency: 2, counter: 2 }],
    };
    const attacker = actor('a-status-replacement-attacker', 'party', {
      actions: [attack],
      actionPriority: [attack.id],
    });
    const defender = actor('z-status-replacement-defender', 'enemy', {
      tags: [tagId],
      effects: [{ id: statusId, category: 'buff', potency: 1, counter: 2 }],
    });
    const result = advanceCombat(
      createCombatState(
        'status-replacement-reaction',
        [attacker, defender],
        56,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalDefender = result.actors.find(({ id }) => id === defender.id)!;

    expect(finalDefender.effects).toContainEqual(
      expect.objectContaining({ id: statusId, potency: 2 }),
    );
    expect(finalDefender.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actionId: 'system:status-replacement',
        effectsApplied: expect.arrayContaining([`${defender.id}:${rewardId}`]),
      }),
    );
  });

  it('reacts when a turn-based status expires at turn end', () => {
    const tagId = 'test:turn-expiring-status-reaction';
    const statusId = 'test:turn-expiring-trigger';
    const rewardId = 'test:turn-expiring-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:reward-expiry`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: statusId },
          { path: 'cause', op: 'eq', value: 'expired' },
          { path: 'removalOperation', op: 'eq', value: 'duration_expired' },
        ],
      ),
    ]);
    const action = { ...strike, id: 'test:turn-expiry-action' };
    const holder = actor('a-turn-expiring-holder', 'party', {
      tags: [tagId],
      actions: [action],
      actionPriority: [action.id],
      effects: [
        {
          id: statusId,
          category: 'buff',
          potency: 1,
          counter: 1,
          mechanics: { durationUnit: 'turns', operations: [] },
        },
      ],
    });
    const target = actor('z-turn-expiring-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'turn-expiring-status-reaction',
        [holder, target],
        50,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalHolder = result.actors.find(({ id }) => id === holder.id)!;

    expect(finalHolder.effects).not.toContainEqual(expect.objectContaining({ id: statusId }));
    expect(finalHolder.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actorId: holder.id,
        effectsApplied: expect.arrayContaining([`${holder.id}:${rewardId}`]),
      }),
    );
  });

  it('reacts when a failed action consumes its forcing status', () => {
    const tagId = 'test:action-failure-status-removal';
    const statusId = 'test:action-failure-trigger';
    const rewardId = 'test:action-failure-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:reward-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: statusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'action_failure' },
        ],
      ),
    ]);
    const action = { ...strike, id: 'test:failed-action' };
    const actorWithFailure = actor('a-action-failure-holder', 'party', {
      tags: [tagId],
      actions: [action],
      actionPriority: [action.id],
      effects: [
        {
          id: statusId,
          category: 'control',
          potency: 1,
          counter: 2,
          mechanics: {
            operations: [],
            actionRules: { failActions: true, consumePotencyOnFailure: 1 },
          },
        },
      ],
    });
    const target = actor('z-action-failure-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'action-failure-status-removal',
        [actorWithFailure, target],
        53,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalActor = result.actors.find(({ id }) => id === actorWithFailure.id)!;

    expect(finalActor.effects).not.toContainEqual(expect.objectContaining({ id: statusId }));
    expect(finalActor.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(result.log).toContainEqual(
      expect.objectContaining({
        kind: 'action_skipped',
        actorId: actorWithFailure.id,
        effectsApplied: expect.arrayContaining([`${actorWithFailure.id}:${rewardId}`]),
      }),
    );
  });

  it('reacts when forced evasion consumes its required status', () => {
    const tagId = 'test:forced-evasion-status-removal';
    const statusId = 'test:forced-evasion-charge';
    const rewardId = 'test:forced-evasion-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:evade`,
        'attack.hit',
        'forced_evasion',
        { statusId, potencyCost: 1 },
        [],
      ),
      reactionRule(
        `${tagId}:reward-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: statusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'forced_evasion' },
        ],
      ),
    ]);
    const attacker = actor('a-forced-evasion-attacker', 'party');
    const defender = actor('z-forced-evasion-defender', 'enemy', {
      tags: [tagId],
      actions: [],
      effects: [{ id: statusId, category: 'buff', potency: 1, counter: 2 }],
    });
    const result = advanceCombat(
      createCombatState(
        'forced-evasion-status-removal',
        [attacker, defender],
        51,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalDefender = result.actors.find(({ id }) => id === defender.id)!;

    expect(finalDefender.effects).not.toContainEqual(expect.objectContaining({ id: statusId }));
    expect(finalDefender.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actorId: attacker.id,
        targetId: defender.id,
        evaded: true,
        effectsApplied: expect.arrayContaining([`${defender.id}:${rewardId}`]),
      }),
    );
  });

  it('lets the Kong remember an incoming attack and gain haste when the same action returns', () => {
    const content = loadOfficialContent();
    const repeatedAttack: CombatAction = {
      ...strike,
      id: 'enemy:repeatable-heavy-swing',
      intervalMs: 1_000,
      damage: { ...strike.damage!, amount: 1 },
    };
    const kong = actor('z-kong', 'party', {
      tags: ['race:kong-illumination'],
      actions: [
        {
          ...strike,
          id: 'kong:wait',
          intervalMs: 10_000,
          damage: { ...strike.damage!, amount: 0 },
        },
      ],
      actionPriority: ['kong:wait'],
    });
    const attacker = actor('a-attacker', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      actions: [repeatedAttack],
      actionPriority: [repeatedAttack.id],
    });
    const started = createCombatState('kong-repeated-attack-memory', [kong, attacker], 8_321, {}, [
      ...content.enemyTags.values(),
    ]);
    const opening = advanceCombat(started, 0);
    const result = advanceCombat(opening, 1_000);
    const incomingAttacks = result.log.filter(({ actorId }) => actorId === attacker.id);
    const finalKong = result.actors.find(({ id }) => id === kong.id)!;

    expect(incomingAttacks).toHaveLength(2);
    expect(incomingAttacks[0]?.effectsApplied).toContain(`memorized-action:${repeatedAttack.id}`);
    expect(incomingAttacks[1]?.effectsApplied).toContain(`${kong.id}:core:haste`);
    expect(finalKong.rememberedActionIds).toEqual([repeatedAttack.id]);
    expect(finalKong.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 4, counter: 1 }),
    );
  });

  it('applies the Kong golden tiara penalties at turn end when no attack was attempted', () => {
    const content = loadOfficialContent();
    const race = content.races.get('kong')!;
    const healingAction: CombatAction = {
      id: 'kong:healing-breath',
      name: 'Healing breath',
      kind: 'heal',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 5,
    };
    const kong = actor('kong-tiara', 'party', {
      tags: race.combatTags,
      hp: { current: 50, maximum: 100 },
      actions: [healingAction],
      actionPriority: [healingAction.id],
    });
    const opponent = actor('tiara-opponent', 'enemy', { nextEventAt: 10_000 });
    const state = createCombatState('kong-golden-tiara', [kong, opponent], 8_325, {}, [
      ...content.enemyTags.values(),
    ]);

    const result = advanceCombat(state, 0);
    const finalKong = result.actors.find(({ id }) => id === kong.id)!;

    expect(finalKong.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds', potency: 5, counter: 3 }),
        expect.objectContaining({ id: 'core:fragile', potency: 2, counter: 3 }),
      ]),
    );
  });

  it('automatically spends four Kong charges to activate bronze skin before a sacred attack', () => {
    const content = loadOfficialContent();
    const race = content.races.get('kong')!;
    const kong = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'kong-bronze-stance',
          name: 'Kong',
          raceId: 'kong',
          classId: 'wanderer',
        }),
        racialPreferences: { kongJadeWrathMode: 'bronze-skin' },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const bronzeAction = race.combatActions!.find(({ id }) => id === 'race:kong-bronze-skin')!;
    const holyAttack: CombatAction = {
      ...strike,
      id: 'test:kong-holy-strike',
      accuracy: 0,
      damage: {
        ...strike.damage!,
        amount: 1,
        channel: 'magical',
        element: 'holy',
      },
    };
    kong.actions = [bronzeAction, holyAttack];
    kong.actionPriority = [bronzeAction.id, holyAttack.id];
    kong.attributes.speed = 10;
    kong.effects.push({ id: 'core:charge', category: 'buff', potency: 4, counter: 99 });
    const target = actor('z-kong-bronze-target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      actions: [],
      actionPriority: [],
      nextEventAt: 10_000,
    });
    const initial = createCombatState(
      'kong-bronze-skin-automatic',
      [kong, target],
      8_330,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const result = advanceCombat(initial, 1_001);
    const finalKong = result.actors.find(({ id }) => id === kong.id)!;
    const finalTarget = result.actors.find(({ id }) => id === target.id)!;

    expect(result.log.some(({ actionId }) => actionId === bronzeAction.id)).toBe(true);
    expect(result.log.some(({ actionId }) => actionId === holyAttack.id)).toBe(true);
    expect(
      result.log.some(
        ({ actionId, effectsApplied }) =>
          actionId === bronzeAction.id &&
          effectsApplied.includes('core:bronze-skin') &&
          effectsApplied.includes('charge-consumed:core:charge'),
      ),
    ).toBe(true);
    expect(finalKong.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );
    expect(finalKong.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds', potency: 5 }),
        expect.objectContaining({ id: 'core:fragile', potency: 2 }),
      ]),
    );
    expect(finalTarget.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:confusion' }),
        expect.objectContaining({ id: 'core:fragile' }),
      ]),
    );
  });

  it('applies Jade King wrath to sacred attacks and halves external buffs on Kong', () => {
    const content = loadOfficialContent();
    const race = content.races.get('kong')!;
    const attackEffects = (element: string, properties: string[] = [], bronzeSkin = false) => {
      const action: CombatAction = {
        ...strike,
        id: `kong:${element}:${properties.join('-') || 'element'}`,
        accuracy: 0,
        damage: {
          ...strike.damage!,
          amount: 1,
          channel: 'magical',
          element,
          properties,
        },
      };
      const kong = actor('a-kong', 'party', {
        tags: race.combatTags,
        actions: [action],
        actionPriority: [action.id],
        effects: bronzeSkin
          ? [{ id: 'core:bronze-skin', category: 'buff', potency: 1, counter: 1 }]
          : [],
      });
      const target = actor('z-target', 'enemy', {
        hp: { current: 10_000, maximum: 10_000 },
        actions: [],
        nextEventAt: 10_000,
      });
      const state = createCombatState(`kong-jade-wrath:${action.id}`, [kong, target], 8_327, {}, [
        ...content.enemyTags.values(),
      ]);
      const result = advanceCombat(state, 0);
      return {
        effects: result.actors.find(({ id }) => id === target.id)!.effects,
        log: result.log,
      };
    };

    for (const element of ['holy', 'profane']) {
      const result = attackEffects(element);
      expect(result.log).toContainEqual(
        expect.objectContaining({
          hit: false,
          effectsApplied: expect.arrayContaining(['z-target:core:confusion']),
        }),
      );
      expect(result.effects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'core:confusion', potency: 6, counter: 6 }),
          expect.objectContaining({ id: 'core:fragile', potency: 4, counter: 3 }),
        ]),
      );
    }
    expect(attackEffects('holy', [], true).effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:confusion' }),
        expect.objectContaining({ id: 'core:fragile' }),
      ]),
    );

    const protection: AppliedCombatEffect = {
      id: 'core:protection',
      category: 'buff',
      potency: 4,
      counter: 8,
    };
    const externalSupport: CombatAction = {
      id: 'test:external-protection',
      name: 'External protection',
      kind: 'support',
      target: 'ally',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [protection],
    };
    const caster = actor('a-caster', 'party', {
      actions: [externalSupport],
      actionPriority: [externalSupport.id],
    });
    const protectedKong = actor('b-protected-kong', 'party', {
      tags: race.combatTags,
      actions: [],
      actionPriority: [],
      nextEventAt: 10_000,
    });
    const enemy = actor('z-enemy', 'enemy', { actions: [], nextEventAt: 10_000 });
    const externalState = createCombatState(
      'kong-external-buff-duration',
      [caster, protectedKong, enemy],
      8_328,
      {},
      [...content.enemyTags.values()],
    );
    const externallyBuffed = advanceCombat(externalState, 0).actors.find(
      ({ id }) => id === protectedKong.id,
    )!;
    expect(externallyBuffed.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 4, counter: 4 }),
    );

    const selfSupport: CombatAction = {
      ...externalSupport,
      id: 'kong:self-protection',
      target: 'self',
    };
    const selfBuffedKong = actor('a-self-kong', 'party', {
      tags: race.combatTags,
      actions: [selfSupport],
      actionPriority: [selfSupport.id],
    });
    const selfState = createCombatState(
      'kong-self-buff-duration',
      [selfBuffedKong, actor('z-self-enemy', 'enemy', { actions: [], nextEventAt: 10_000 })],
      8_329,
      {},
      [...content.enemyTags.values()],
    );
    expect(
      advanceCombat(selfState, 0).actors.find(({ id }) => id === selfBuffedKong.id)?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:protection', potency: 4, counter: 8 }));
  });

  it('does not trigger the Kong golden tiara when an attack is attempted or the actor is idle', () => {
    const content = loadOfficialContent();
    const race = content.races.get('kong')!;
    const run = (id: string, actions: CombatAction[], overrides: Partial<CombatActor> = {}) => {
      const kong = actor(id, 'party', {
        tags: race.combatTags,
        actions,
        actionPriority: actions.map(({ id: actionId }) => actionId),
        ...overrides,
      });
      const opponent = actor(`${id}-opponent`, 'enemy', { nextEventAt: 10_000 });
      const state = createCombatState(id, [kong, opponent], 8_326, {}, [
        ...content.enemyTags.values(),
      ]);
      const result = advanceCombat(state, 0);
      return {
        actor: result.actors.find(({ id: actorId }) => actorId === kong.id)!,
        log: result.log,
      };
    };

    const attackingKong = run('kong-attacking-through-tiara', [strike]).actor;
    const idleKong = run('kong-idle-under-tiara', []).actor;
    const immuneKong = run('kong-immune-to-tiara', [], {
      statusImmunities: ['core:painful-wounds'],
    }).actor;
    const resistantKong = run('kong-statuses-stronger-than-tiara', [], {
      effects: [
        { id: 'core:painful-wounds', category: 'debuff', potency: 7, counter: 9 },
        { id: 'core:fragile', category: 'debuff', potency: 6, counter: 9 },
      ],
    }).actor;
    const failedAttack = run('kong-failed-attack-through-tiara', [strike], {
      effects: [
        {
          id: 'test:arm-next-attack-fail',
          category: 'buff',
          potency: 1,
          counter: 1,
          mechanics: {
            operations: [
              {
                trigger: 'action_start',
                operation: 'status_apply',
                target: 'self',
                status: {
                  id: 'test:forced-action-failure',
                  category: 'control',
                  potency: 1,
                  counter: 1,
                  mechanics: {
                    operations: [],
                    actionRules: { failActions: true, failActionKinds: ['attack'] },
                  },
                },
              },
            ],
          },
        },
      ],
    });
    const deadBeforeTurnEnd = run('kong-dies-before-tiara', [strike], {
      hp: { current: 1, maximum: 100 },
      effects: [
        {
          id: 'test:lethal-action-start',
          category: 'dot',
          potency: 1,
          counter: 1,
          mechanics: {
            operations: [
              {
                trigger: 'action_start',
                operation: 'damage',
                formula: 'potency',
                amountPerPotency: 100,
                channel: 'true',
              },
            ],
          },
        },
      ],
    }).actor;

    expect(attackingKong.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds' }),
        expect.objectContaining({ id: 'core:fragile' }),
      ]),
    );
    expect(idleKong.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds', potency: 5, counter: 3 }),
        expect.objectContaining({ id: 'core:fragile', potency: 2, counter: 3 }),
      ]),
    );
    expect(immuneKong.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds' }),
    );
    expect(immuneKong.effects).toContainEqual(expect.objectContaining({ id: 'core:fragile' }));
    expect(resistantKong.effects).toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds', potency: 7 }),
    );
    expect(resistantKong.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 6 }),
    );
    expect(failedAttack.actor.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds' }),
        expect.objectContaining({ id: 'core:fragile' }),
      ]),
    );
    expect(failedAttack.log).toContainEqual(
      expect.objectContaining({
        actorId: failedAttack.actor.id,
        kind: 'action_skipped',
        message: expect.stringContaining('falha em executar'),
      }),
    );
    expect(deadBeforeTurnEnd.state).toBe('dead');
    expect(deadBeforeTurnEnd.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:painful-wounds' }),
        expect.objectContaining({ id: 'core:fragile' }),
      ]),
    );
  });

  it('respects status immunity and stronger duplicate haste during Kong attack anticipation', () => {
    const content = loadOfficialContent();
    const action: CombatAction = {
      ...strike,
      id: 'enemy:repeated-arcane-swipe',
      intervalMs: 1_000,
      damage: { ...strike.damage!, amount: 1 },
    };
    const run = (id: string, overrides: Partial<CombatActor>) => {
      const kong = actor(id, 'party', {
        tags: ['race:kong-illumination'],
        actions: [
          {
            ...strike,
            id: `${id}:wait`,
            intervalMs: 10_000,
            damage: { ...strike.damage!, amount: 0 },
          },
        ],
        actionPriority: [`${id}:wait`],
        ...overrides,
      });
      const attacker = actor(`${id}:attacker`, 'enemy', {
        actions: [action],
        actionPriority: [action.id],
      });
      const state = createCombatState(`${id}:anticipation`, [kong, attacker], 8_322, {}, [
        ...content.enemyTags.values(),
      ]);
      return advanceCombat(advanceCombat(state, 0), 1_000).actors.find(
        ({ id: actorId }) => actorId === id,
      )!;
    };
    const immuneKong = run('immune-kong', { statusImmunities: ['core:haste'] });
    const strongerKong = run('stronger-kong', {
      effects: [{ id: 'core:haste', category: 'buff', potency: 7, counter: 4 }],
    });

    expect(immuneKong.rememberedActionIds).toEqual([action.id]);
    expect(immuneKong.effects).not.toContainEqual(expect.objectContaining({ id: 'core:haste' }));
    expect(strongerKong.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 7 }),
    );
  });

  it('applies bundled incoming statuses and records their constrained rule use', () => {
    const content = loadOfficialContent();
    const action: CombatAction = {
      ...strike,
      id: 'enemy:repeated-bundled-swipe',
      intervalMs: 1_000,
      damage: { ...strike.damage!, amount: 1 },
    };
    const bundledResponse: EnemyTagDefinition = {
      id: 'mod:kong-bundled-response',
      category: 'behavior',
      name: 'Bundled response',
      description: 'Applies two statuses to a repeated attack.',
      origin: 'mod:test',
      activationConditions: [],
      eventsObserved: ['attack.incoming'],
      modifiers: [
        {
          id: 'kong-bundled-response',
          event: 'attack.incoming',
          conditions: [
            {
              path: 'defender.rememberedActionIds',
              op: 'includes_field',
              value: 'action.id',
            },
          ],
          interactionId: 'kong-bundled-response',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 1,
          effect: {
            type: 'on_self_effects',
            value: [
              null,
              'ignored',
              {},
              { id: 'core:haste', category: 'buff', potency: 2, counter: 2 },
              { id: 'core:shield', category: 'buff', potency: 1, counter: 2 },
            ],
          },
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    };
    const kong = actor('z-kong-bundled', 'party', {
      tags: ['race:kong-illumination', bundledResponse.id],
      actions: [],
      actionPriority: [],
    });
    const attacker = actor('a-bundled-attacker', 'enemy', {
      actions: [action],
      actionPriority: [action.id],
    });
    const state = createCombatState('kong-bundled-incoming-response', [kong, attacker], 8_324, {}, [
      ...content.enemyTags.values(),
      bundledResponse,
    ]);
    state.statusRegistry = undefined;

    const result = advanceCombat(advanceCombat(state, 0), 1_000);
    const finalKong = result.actors.find(({ id }) => id === kong.id)!;
    const repeatedAttack = result.log.find(
      ({ actorId, effectsApplied }) =>
        actorId === attacker.id && effectsApplied.includes(`${kong.id}:core:shield`),
    );

    expect(repeatedAttack?.effectsApplied).toContain(`${kong.id}:core:haste`);
    expect(repeatedAttack?.effectsApplied).toContain(`${kong.id}:core:shield`);
    expect(finalKong.effects).toContainEqual(expect.objectContaining({ id: 'core:shield' }));
    expect(finalKong.tagUseCounts?.['kong-bundled-response']).toBe(1);
  });

  it('records use constraints for declarative incoming-action memory', () => {
    const tag: EnemyTagDefinition = {
      id: 'mod:limited-action-memory',
      category: 'behavior',
      name: 'Limited action memory',
      description: 'Memorize one incoming action.',
      origin: 'mod:test',
      activationConditions: [],
      eventsObserved: ['attack.incoming'],
      modifiers: [
        {
          id: 'limited-memory',
          event: 'attack.incoming',
          conditions: [],
          interactionId: 'limited-memory',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 1,
          effect: { type: 'memorize_action', value: true },
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    };
    const firstAction = { ...strike, id: 'enemy:first-observed-action', maxUsesPerCombat: 1 };
    const secondAction = { ...strike, id: 'enemy:second-observed-action', maxUsesPerCombat: 1 };
    const observer = actor('z-limited-observer', 'party', {
      tags: [tag.id],
      actions: [],
      actionPriority: [],
    });
    const firstEnemy = actor('a-first-enemy', 'enemy', {
      actions: [firstAction],
      actionPriority: [firstAction.id],
    });
    const secondEnemy = actor('b-second-enemy', 'enemy', {
      actions: [secondAction],
      actionPriority: [secondAction.id],
    });
    const result = advanceCombat(
      createCombatState(
        'limited-action-memory',
        [observer, firstEnemy, secondEnemy],
        8_323,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === observer.id)?.rememberedActionIds).toEqual([
      firstAction.id,
    ]);
  });

  it('reacts when a charged area effect consumes its status cost', () => {
    const tagId = 'test:charged-area-cost-removal';
    const costStatusId = 'test:area-cost-charge';
    const paidStatusId = 'test:area-paid-status';
    const rewardId = 'test:area-cost-removal-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:area-effect`,
        'damage.received',
        'area_effect',
        {
          range: 0,
          scope: 'same_side',
          statuses: [{ id: paidStatusId, category: 'buff', potency: 1, counter: 2 }],
          cost: { statusId: costStatusId, amount: 1 },
        },
        [],
      ),
      reactionRule(
        `${tagId}:reward-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: costStatusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'area_effect' },
        ],
      ),
    ]);
    const attacker = actor('a-area-cost-attacker', 'party');
    const defender = actor('z-area-cost-defender', 'enemy', {
      tags: [tagId],
      actions: [],
      effects: [{ id: costStatusId, category: 'buff', potency: 1, counter: 2 }],
    });
    const result = advanceCombat(
      createCombatState(
        'charged-area-cost-removal',
        [attacker, defender],
        52,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalDefender = result.actors.find(({ id }) => id === defender.id)!;

    expect(finalDefender.effects).not.toContainEqual(expect.objectContaining({ id: costStatusId }));
    expect(finalDefender.effects).toContainEqual(expect.objectContaining({ id: paidStatusId }));
    expect(finalDefender.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actorId: attacker.id,
        targetId: defender.id,
        effectsApplied: expect.arrayContaining([`${defender.id}:${rewardId}`]),
      }),
    );
  });

  it('reacts to an area effect status cost triggered by environment tick', () => {
    const tagId = 'test:environment-area-cost-removal';
    const costStatusId = 'test:environment-area-cost';
    const areaStatusId = 'test:environment-area-status';
    const selfStatusId = 'test:environment-area-self-status';
    const rewardId = 'test:environment-area-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:environment-area-effect`,
        'environment.tick',
        'area_effect',
        {
          range: 0,
          scope: 'same_side',
          statuses: [{ id: areaStatusId, category: 'buff', potency: 1, counter: 2 }],
          selfStatuses: [{ id: selfStatusId, category: 'buff', potency: 1, counter: 2 }],
          cost: { statusId: costStatusId, amount: 1 },
        },
        [],
      ),
      reactionRule(
        `${tagId}:reward-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: costStatusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'area_effect' },
        ],
      ),
    ]);
    const action = { ...strike, id: 'test:environment-area-action' };
    const holder = actor('a-environment-area-holder', 'party', {
      tags: [tagId],
      actions: [action],
      actionPriority: [action.id],
      effects: [{ id: costStatusId, category: 'buff', potency: 1, counter: 2 }],
    });
    const target = actor('z-environment-area-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'environment-area-cost-removal',
        [holder, target],
        54,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalHolder = result.actors.find(({ id }) => id === holder.id)!;

    expect(finalHolder.effects).not.toContainEqual(expect.objectContaining({ id: costStatusId }));
    expect(finalHolder.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: areaStatusId }),
        expect.objectContaining({ id: selfStatusId }),
        expect.objectContaining({ id: rewardId }),
      ]),
    );
  });

  it('does not consume an action failure status already removed by a prior removal reaction', () => {
    const tagId = 'test:action-failure-removal-chain';
    const firstStatusId = 'test:action-failure-first';
    const secondStatusId = 'test:action-failure-second';
    const rewardId = 'test:action-failure-chain-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:remove-second`,
        'status.removed',
        'status_remove',
        { target: 'owner', statusId: secondStatusId },
        [
          { path: 'status.id', op: 'eq', value: firstStatusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'action_failure' },
        ],
      ),
      reactionRule(
        `${tagId}:reward-second-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: secondStatusId },
          { path: 'removalOperation', op: 'eq', value: 'status_remove' },
        ],
      ),
    ]);
    const action = { ...strike, id: 'test:action-failure-chain' };
    const holder = actor('a-action-failure-chain', 'party', {
      tags: [tagId],
      actions: [action],
      actionPriority: [action.id],
      effects: [firstStatusId, secondStatusId].map((id) => ({
        id,
        category: 'control',
        potency: 1,
        counter: 2,
        mechanics: {
          operations: [],
          actionRules: { failActions: true, consumePotencyOnFailure: 1 },
        },
      })),
    });
    const target = actor('z-action-failure-chain-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'action-failure-removal-chain',
        [holder, target],
        55,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalHolder = result.actors.find(({ id }) => id === holder.id)!;
    const failureLog = result.log.find(
      ({ actorId, actionId }) => actorId === holder.id && actionId === action.id,
    );

    expect(finalHolder.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(finalHolder.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstStatusId }),
        expect.objectContaining({ id: secondStatusId }),
      ]),
    );
    expect(failureLog?.effectsApplied.filter((effect) => effect.startsWith('failed:'))).toEqual([
      `failed:${firstStatusId}`,
    ]);
  });

  it('reacts to a removed status through the universal combat event', () => {
    const tagId = 'test:status-removed-reaction';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:remove-marker`,
        'action.used',
        'status_remove',
        { target: 'owner', statusId: 'test:removed-trigger' },
        [],
      ),
      reactionRule(
        `${tagId}:gain-charge`,
        'status.removed',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [{ path: 'status.id', op: 'eq', value: 'test:removed-trigger' }],
      ),
    ]);
    const carrier = actor('a-status-removal-reactor', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:removed-trigger',
          category: 'racial',
          potency: 1,
          counter: 1,
          sourceActorId: 'a-status-removal-reactor',
        },
      ],
    });
    const target = actor('z-status-removal-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'status-removed-reaction',
        [carrier, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge', potency: 1, counter: 2 }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:removed-trigger' }),
    );
  });

  it.each([
    {
      name: 'removeEffects',
      actionRemoval: { removeEffects: ['test:action-removal-trigger'] },
      removalOperation: 'action.removeEffects',
    },
    {
      name: 'removeEffectCategories',
      actionRemoval: { removeEffectCategories: ['debuff'] },
      removalOperation: 'action.removeEffectCategories',
    },
  ])(
    'reacts when an action removes a status through $name',
    ({ name, actionRemoval, removalOperation }) => {
      const tagId = `test:action-${name}-removal-reaction`;
      const statusId = 'test:action-removal-trigger';
      const rewardId = 'test:action-removal-reward';
      const tag = reactionTag(tagId, [
        reactionRule(
          `${tagId}:reward-removal`,
          'status.removed',
          'status_stack',
          {
            status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
            potencyPerTrigger: 1,
            sourcePath: 'actor.id',
          },
          [
            { path: 'status.id', op: 'eq', value: statusId },
            { path: 'cause', op: 'eq', value: 'removed' },
            { path: 'removalOperation', op: 'eq', value: removalOperation },
          ],
        ),
      ]);
      const action: CombatAction = {
        ...strike,
        ...actionRemoval,
        id: `test:${name}-removal`,
      };
      const remover = actor('a-action-status-remover', 'party', {
        actions: [action],
        actionPriority: [action.id],
      });
      const holder = actor('z-action-status-holder', 'enemy', {
        tags: [tagId],
        actions: [],
        nextEventAt: 10_000,
        effects: [{ id: statusId, category: 'debuff', potency: 1, counter: 2 }],
      });

      const result = advanceCombat(
        createCombatState(
          `action-${name}-removal-reaction`,
          [remover, holder],
          46,
          {},
          loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
        ),
        0,
      );

      expect(result.actors.find(({ id }) => id === holder.id)?.effects).not.toContainEqual(
        expect.objectContaining({ id: statusId }),
      );
      expect(result.actors.find(({ id }) => id === holder.id)?.effects).toContainEqual(
        expect.objectContaining({ id: rewardId, potency: 1 }),
      );
      expect(
        result.log.find(({ actorId, actionId }) => actorId === remover.id && actionId === action.id)
          ?.effectsApplied,
      ).toContain(`${holder.id}:${rewardId}`);
    },
  );

  it('reacts when an action consumes the status granting its required property', () => {
    const tagId = 'test:action-property-cost-removal';
    const statusId = 'test:action-property-charge';
    const rewardId = 'test:action-property-cost-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:reward-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: statusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'action_granted_property' },
        ],
      ),
    ]);
    const action: CombatAction = {
      ...strike,
      id: 'test:requires-action-property-charge',
      properties: ['requires-action-property-charge'],
    };
    const carrier = actor('a-action-property-cost-source', 'party', {
      tags: [tagId],
      actions: [action],
      actionPriority: [action.id],
      effects: [
        {
          id: statusId,
          category: 'buff',
          potency: 1,
          counter: 2,
          mechanics: {
            operations: [],
            actionRules: { grantsForProperties: ['requires-action-property-charge'] },
          },
        },
      ],
    });
    const target = actor('z-action-property-cost-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'action-property-cost-removal',
        [carrier, target],
        47,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: statusId }),
    );
    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).toContainEqual(
      expect.objectContaining({ id: rewardId, potency: 1 }),
    );
    expect(
      result.log.find(
        ({ actorId, actionId, effectsApplied }) =>
          actorId === carrier.id &&
          actionId === action.id &&
          effectsApplied.includes(`${carrier.id}:${rewardId}`),
      ),
    ).toBeDefined();
  });

  it('reacts when consumeOnAttack removes its status after an attack', () => {
    const tagId = 'test:consume-on-attack-removal';
    const statusId = 'test:consume-on-attack-trigger';
    const rewardId = 'test:consume-on-attack-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:reward-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: statusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'consumeOnAttack' },
        ],
      ),
    ]);
    const action = { ...strike, id: 'test:consume-on-attack' };
    const carrier = actor('a-consume-on-attack-source', 'party', {
      tags: [tagId],
      actions: [action],
      actionPriority: [action.id],
      effects: [
        {
          id: statusId,
          category: 'buff',
          potency: 1,
          counter: 2,
          mechanics: { operations: [], actionRules: { consumeOnAttack: true } },
        },
      ],
    });
    const target = actor('z-consume-on-attack-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'consume-on-attack-removal',
        [carrier, target],
        48,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: statusId }),
    );
    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).toContainEqual(
      expect.objectContaining({ id: rewardId, potency: 1 }),
    );
    expect(
      result.log.find(({ actorId, actionId }) => actorId === carrier.id && actionId === action.id)
        ?.effectsApplied,
    ).toContain(`${carrier.id}:${rewardId}`);
  });

  it('does not consume a later attack status already removed by a removal reaction', () => {
    const tagId = 'test:consume-on-attack-removal-chain';
    const firstStatusId = 'test:consume-on-attack-first';
    const secondStatusId = 'test:consume-on-attack-second';
    const rewardId = 'test:consume-on-attack-chain-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:remove-second-status`,
        'status.removed',
        'status_remove',
        { target: 'owner', statusId: secondStatusId },
        [
          { path: 'status.id', op: 'eq', value: firstStatusId },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'consumeOnAttack' },
        ],
      ),
      reactionRule(
        `${tagId}:reward-second-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: secondStatusId },
          { path: 'removalOperation', op: 'eq', value: 'status_remove' },
        ],
      ),
    ]);
    const action = { ...strike, id: 'test:consume-on-attack-chain' };
    const carrier = actor('a-consume-on-attack-chain-source', 'party', {
      tags: [tagId],
      actions: [action],
      actionPriority: [action.id],
      effects: [firstStatusId, secondStatusId].map((id) => ({
        id,
        category: 'buff',
        potency: 1,
        counter: 2,
        mechanics: { operations: [], actionRules: { consumeOnAttack: true } },
      })),
    });
    const target = actor('z-consume-on-attack-chain-target', 'enemy', { actions: [] });
    const result = advanceCombat(
      createCombatState(
        'consume-on-attack-removal-chain',
        [carrier, target],
        49,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalCarrier = result.actors.find(({ id }) => id === carrier.id)!;
    const attackLog = result.log.find(
      ({ actorId, actionId }) => actorId === carrier.id && actionId === action.id,
    );

    expect(finalCarrier.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstStatusId }),
        expect.objectContaining({ id: secondStatusId }),
      ]),
    );
    expect(finalCarrier.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(attackLog?.effectsApplied).toEqual(
      expect.arrayContaining([
        `consumed:${firstStatusId}`,
        `status-removed:${carrier.id}:${secondStatusId}`,
        `${carrier.id}:${rewardId}`,
      ]),
    );
    expect(attackLog?.effectsApplied).not.toContain(`consumed:${secondStatusId}`);
  });

  it('reacts when an on-target effect consumes its final status cost', () => {
    const tagId = 'test:on-target-cost-removal-reaction';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:apply-target-marker`,
        'action.used',
        'on_target_effect',
        {
          status: { id: 'test:paid-target-marker', category: 'buff', potency: 1, counter: 2 },
          cost: { statusId: 'core:charge', amount: 1 },
        },
        [],
      ),
      reactionRule(
        `${tagId}:reward-final-cost-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: 'test:on-target-cost-reward', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'core:charge' },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'on_target_effect' },
        ],
      ),
    ]);
    const carrier = actor('a-on-target-cost-source', 'party', {
      tags: [tagId],
      effects: [{ id: 'core:charge', category: 'buff', potency: 1, counter: 2 }],
    });
    const target = actor('z-on-target-cost-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });

    const result = advanceCombat(
      createCombatState(
        'on-target-cost-removal-reaction',
        [carrier, target],
        44,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === target.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:paid-target-marker', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(result.actors.find(({ id }) => id === carrier.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:on-target-cost-reward', potency: 1 }),
    );

    const partialCarrier = actor('a-on-target-cost-partial-source', 'party', {
      tags: [tagId],
      effects: [{ id: 'core:charge', category: 'buff', potency: 2, counter: 2 }],
    });
    const partialTarget = actor('z-on-target-cost-partial-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const partialResult = advanceCombat(
      createCombatState(
        'on-target-cost-partial-removal-reaction',
        [partialCarrier, partialTarget],
        45,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(partialResult.actors.find(({ id }) => id === partialCarrier.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
    expect(
      partialResult.actors.find(({ id }) => id === partialCarrier.id)?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'test:on-target-cost-reward' }));
  });

  it('reacts when damage-dealt on-target effects consume their final status cost', () => {
    const tagId = 'test:damage-dealt-on-target-cost-reaction';
    const rewardId = 'test:damage-dealt-cost-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:apply-target-marker`,
        'damage.dealt',
        'on_target_effect',
        {
          status: {
            id: 'test:damage-dealt-target-marker',
            category: 'buff',
            potency: 1,
            counter: 2,
          },
          cost: { statusId: 'core:charge', amount: 1 },
        },
        [],
      ),
      reactionRule(
        `${tagId}:reward-final-cost-removal`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'core:charge' },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'on_target_effect' },
        ],
      ),
    ]);
    const attacker = actor('a-damage-dealt-cost-source', 'party', {
      tags: [tagId],
      actions: [strike],
      actionPriority: [strike.id],
      effects: [{ id: 'core:charge', category: 'buff', potency: 1, counter: 2 }],
    });
    const target = actor('z-damage-dealt-cost-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'damage-dealt-on-target-cost-removal-reaction',
        [attacker, target],
        45,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );
    const finalAttacker = result.actors.find(({ id }) => id === attacker.id)!;
    const finalTarget = result.actors.find(({ id }) => id === target.id)!;
    const attackLog = result.log.find(
      ({ actorId, actionId }) => actorId === attacker.id && actionId === strike.id,
    );

    expect(finalTarget.effects).toContainEqual(
      expect.objectContaining({
        id: 'test:damage-dealt-target-marker',
      }),
    );
    expect(finalAttacker.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(finalAttacker.effects).toContainEqual(expect.objectContaining({ id: rewardId }));
    expect(attackLog?.effectsApplied).toEqual(
      expect.arrayContaining([`status-consumed:core:charge`, `${attacker.id}:${rewardId}`]),
    );
  });

  it('reacts to a status that expires through the universal combat event', () => {
    const tagId = 'test:status-expired-reaction';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:gain-charge`,
        'status.removed',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'test:expiring-trigger' },
          { path: 'cause', op: 'eq', value: 'expired' },
        ],
      ),
    ]);
    const expiring = actor('a-status-expiry-reactor', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:expiring-trigger',
          category: 'racial',
          potency: 1,
          counter: 1,
          expiresAt: 1_000,
          sourceActorId: 'a-status-expiry-reactor',
        },
      ],
    });
    const target = actor('z-status-expiry-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'status-expired-reaction',
        [expiring, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      1_000,
    );

    expect(result.actors.find(({ id }) => id === expiring.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1, counter: 1 }),
    );
    expect(result.actors.find(({ id }) => id === expiring.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:expiring-trigger' }),
    );
  });

  it('reacts when an environmental rule removes a status', () => {
    const tagId = 'test:environment-status-removal';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:remove-marker`,
        'environment.tick',
        'status_remove',
        { target: 'owner', statusId: 'test:environment-marker' },
        [],
      ),
      reactionRule(
        `${tagId}:gain-charge`,
        'status.removed',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'test:environment-marker' },
          { path: 'cause', op: 'eq', value: 'removed' },
        ],
      ),
    ]);
    const environmentalActor = actor('a-environment-status-removal', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:environment-marker',
          category: 'debuff',
          potency: 1,
          counter: 2,
          sourceActorId: 'z-environment-status-target',
        },
      ],
    });
    const target = actor('z-environment-status-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'environment-status-removal',
        [environmentalActor, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === environmentalActor.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1, counter: 2 }),
    );
    expect(
      result.actors.find(({ id }) => id === environmentalActor.id)?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'test:environment-marker' }));
  });

  it('reacts to a status removed by a combat-start rule', () => {
    const tagId = 'test:combat-start-status-removal';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:remove-marker`,
        'combat.start',
        'status_remove',
        { target: 'owner', statusId: 'test:combat-start-marker' },
        [],
      ),
      reactionRule(
        `${tagId}:gain-charge`,
        'status.removed',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [{ path: 'status.id', op: 'eq', value: 'test:combat-start-marker' }],
      ),
    ]);
    const combatant = actor('a-combat-start-status-removal', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:combat-start-marker',
          category: 'debuff',
          potency: 1,
          counter: 2,
          sourceActorId: 'a-combat-start-status-removal',
        },
      ],
      actions: [],
    });
    const target = actor('z-combat-start-status-target', 'enemy', { actions: [] });

    const result = createCombatState(
      'combat-start-status-removal',
      [combatant, target],
      43,
      {},
      loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:combat-start-marker' }),
    );
  });

  it('reacts when a status.applied rule removes another status', () => {
    const tagId = 'test:status-applied-removal-reaction';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:apply-trigger`,
        'action.used',
        'on_self_effect',
        { id: 'test:status-applied-trigger', category: 'buff', potency: 1, counter: 1 },
        [],
      ),
      reactionRule(
        `${tagId}:remove-marker`,
        'status.applied',
        'status_remove',
        { target: 'owner', statusId: 'test:status-applied-marker' },
        [{ path: 'status.id', op: 'eq', value: 'test:status-applied-trigger' }],
      ),
      reactionRule(
        `${tagId}:gain-charge`,
        'status.removed',
        'status_stack',
        {
          status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [{ path: 'status.id', op: 'eq', value: 'test:status-applied-marker' }],
      ),
    ]);
    const supportAction: CombatAction = {
      id: 'test:status-applied-removal-support',
      name: 'Trigger status reaction',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const combatant = actor('a-status-applied-removal', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:status-applied-marker',
          category: 'debuff',
          potency: 1,
          counter: 2,
          sourceActorId: 'z-status-applied-target',
        },
      ],
      actions: [supportAction],
      actionPriority: [supportAction.id],
    });
    const target = actor('z-status-applied-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'status-applied-removal-reaction',
        [combatant, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1, counter: 2 }),
    );
    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:status-applied-marker' }),
    );
  });

  it('reacts when status_exchange fully consumes a status', () => {
    const tagId = 'test:status-exchange-removal';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:consume-charge`,
        'attack.outgoing',
        'status_exchange',
        {
          consumeStatusId: 'core:charge',
          consumeAmount: 1,
          consumeFrom: 'actor',
          consumeSource: 'attacker',
          rewards: [
            {
              status: {
                id: 'test:exchange-reward',
                category: 'buff',
                potency: 1,
                counter: 2,
              },
              stack: true,
            },
          ],
        },
        [],
      ),
      reactionRule(
        `${tagId}:react-to-charge-consumption`,
        'status.removed',
        'status_stack',
        {
          status: {
            id: 'test:exchange-charge-reacted',
            category: 'buff',
            potency: 1,
            counter: 2,
          },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'core:charge' },
          { path: 'cause', op: 'eq', value: 'consumed' },
        ],
      ),
    ]);
    const combatant = actor('a-status-exchange-removal', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 1,
          counter: 2,
          sourceActorId: 'a-status-exchange-removal',
        },
      ],
    });
    const target = actor('z-status-exchange-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'status-exchange-removal',
        [combatant, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:exchange-charge-reacted', potency: 1, counter: 2 }),
    );
    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('reacts when a status mechanic removes another status', () => {
    const tagId = 'test:status-mechanic-removal';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:remove-marker`,
        'status.removed',
        'status_stack',
        {
          status: {
            id: 'test:status-mechanic-removal-reward',
            category: 'buff',
            potency: 1,
            counter: 2,
          },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'test:mechanic-removed-marker' },
          { path: 'cause', op: 'eq', value: 'status_mechanic' },
        ],
      ),
    ]);
    const combatant = actor('a-status-mechanic-removal', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:status-removing-mechanic',
          category: 'buff',
          potency: 1,
          counter: 3,
          mechanics: {
            durationUnit: 'turns',
            operations: [
              {
                trigger: 'action_start',
                operation: 'status_remove',
                statusId: 'test:mechanic-removed-marker',
              },
            ],
          },
        },
        {
          id: 'test:mechanic-removed-marker',
          category: 'debuff',
          potency: 1,
          counter: 2,
          sourceActorId: 'z-status-mechanic-target',
        },
      ],
    });
    const target = actor('z-status-mechanic-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'status-mechanic-removal',
        [combatant, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:status-mechanic-removal-reward', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:mechanic-removed-marker' }),
    );
  });

  it('reacts when a status mechanic consumes a status completely', () => {
    const tagId = 'test:status-mechanic-consumption';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:gain-reward`,
        'status.removed',
        'status_stack',
        {
          status: {
            id: 'test:status-mechanic-consumption-reward',
            category: 'buff',
            potency: 1,
            counter: 2,
          },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'test:mechanic-consumed-status' },
          { path: 'cause', op: 'eq', value: 'status_mechanic' },
        ],
      ),
    ]);
    const combatant = actor('a-status-mechanic-consumption', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:status-consuming-mechanic',
          category: 'buff',
          potency: 1,
          counter: 3,
          mechanics: {
            durationUnit: 'turns',
            operations: [
              {
                trigger: 'action_start',
                operation: 'status_consume',
                statusId: 'test:mechanic-consumed-status',
                amount: 1,
                removeSelfWhenInsufficient: false,
              },
            ],
          },
        },
        {
          id: 'test:mechanic-consumed-status',
          category: 'buff',
          potency: 1,
          counter: 2,
          sourceActorId: 'a-status-mechanic-consumption',
        },
      ],
    });
    const target = actor('z-status-mechanic-consumption-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'status-mechanic-consumption',
        [combatant, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:status-mechanic-consumption-reward', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:mechanic-consumed-status' }),
    );
  });

  it('keeps source contributions aligned after a partial status mechanic consumption', () => {
    const combatant = actor('a-partial-status-mechanic-consumption', 'party', {
      actions: [strike],
      actionPriority: [strike.id],
      effects: [
        {
          id: 'test:partial-status-consuming-mechanic',
          category: 'buff',
          potency: 1,
          counter: 3,
          mechanics: {
            durationUnit: 'turns',
            operations: [
              {
                trigger: 'action_start',
                operation: 'status_consume',
                statusId: 'test:partial-mechanic-consumed-status',
                amount: 2,
                removeSelfWhenInsufficient: false,
              },
            ],
          },
        },
        {
          id: 'test:partial-mechanic-consumed-status',
          category: 'buff',
          potency: 5,
          counter: 2,
          untrackedPotency: 1,
          sourcePotencies: {
            'a-source': 2,
            'z-source': 2,
          },
        },
      ],
    });
    const target = actor('z-partial-status-mechanic-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState('partial-status-mechanic-consumption', [combatant, target], 43),
      0,
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'test:partial-mechanic-consumed-status',
        potency: 3,
        untrackedPotency: 0,
        sourcePotencies: { 'a-source': 1, 'z-source': 2 },
      }),
    );
  });

  it('reconciles stale source contributions when starting or resuming combat', () => {
    const combatant = actor('a-status-source-reconciliation', 'party', {
      actions: [],
      nextEventAt: 10_000,
      effects: [
        {
          id: 'test:overtracked-status',
          category: 'buff',
          potency: 2,
          counter: 2,
          untrackedPotency: 1,
          sourcePotencies: {
            'a-source': 2,
            'z-source': 2,
            'legacy-empty-source': undefined as unknown as number,
          },
        },
        {
          id: 'test:undertracked-status',
          category: 'buff',
          potency: 4,
          counter: 2,
          sourcePotencies: { 'source-with-partial-record': 1 },
        },
      ],
    });
    const target = actor('z-status-source-reconciliation-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const saved = createCombatState('status-source-reconciliation', [combatant, target], 43);
    const normalizedActor = saved.actors.find(({ id }) => id === combatant.id)!;
    expect(normalizedActor.effects).toContainEqual(
      expect.objectContaining({
        id: 'test:overtracked-status',
        potency: 2,
        untrackedPotency: 0,
        sourcePotencies: { 'z-source': 2 },
      }),
    );
    expect(normalizedActor.effects).toContainEqual(
      expect.objectContaining({
        id: 'test:undertracked-status',
        potency: 4,
        untrackedPotency: 3,
        sourcePotencies: { 'source-with-partial-record': 1 },
      }),
    );

    const staleOvertracked = normalizedActor.effects.find(
      ({ id }) => id === 'test:overtracked-status',
    )!;
    staleOvertracked.potency = undefined as unknown as number;
    staleOvertracked.untrackedPotency = 1;
    staleOvertracked.sourcePotencies = { 'a-source': 2, 'z-source': 2 };
    const resumed = advanceCombat(saved, 0);
    expect(resumed.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'test:overtracked-status',
        potency: 1,
        untrackedPotency: 0,
        sourcePotencies: { 'z-source': 1 },
      }),
    );
  });

  it('consumes a status exchange from the preferred source before other contributors', () => {
    const tagId = 'test:partial-status-exchange-source';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:consume-charge`,
        'attack.outgoing',
        'status_exchange',
        {
          consumeStatusId: 'core:charge',
          consumeAmount: 1,
          consumeFrom: 'actor',
          consumeSource: 'attacker',
          rewards: [
            {
              status: {
                id: 'test:partial-exchange-reward',
                category: 'buff',
                potency: 1,
                counter: 1,
              },
            },
          ],
        },
        [],
      ),
    ]);
    const combatant = actor('a-partial-status-exchange', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 2,
          counter: 2,
          sourceActorId: 'a-partial-status-exchange',
          sourcePotencies: { 'a-partial-status-exchange': 1, 'z-other-source': 1 },
          untrackedPotency: 0,
        },
      ],
    });
    const target = actor('z-partial-status-exchange-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'partial-status-exchange-source',
        [combatant, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:charge',
        potency: 1,
        sourcePotencies: { 'z-other-source': 1 },
        untrackedPotency: 0,
      }),
    );
  });

  it('reacts when status_modify consumes its final cost status', () => {
    const tagId = 'test:status-modify-cost-removal';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:apply-trigger`,
        'action.used',
        'on_self_effect',
        { id: 'test:status-modify-trigger', category: 'buff', potency: 1, counter: 1 },
        [],
      ),
      reactionRule(
        `${tagId}:modify-status`,
        'status.applied',
        'status_modify',
        {
          statusId: 'test:modifiable-status',
          cost: { statusId: 'core:charge', amount: 1 },
          changes: { counter: 3, potency: 3 },
        },
        [{ path: 'status.id', op: 'eq', value: 'test:status-modify-trigger' }],
      ),
      reactionRule(
        `${tagId}:react-to-consumption`,
        'status.removed',
        'status_stack',
        {
          status: {
            id: 'test:status-modify-consumption-reward',
            category: 'buff',
            potency: 1,
            counter: 2,
          },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'core:charge' },
          { path: 'cause', op: 'eq', value: 'consumed' },
          { path: 'removalOperation', op: 'eq', value: 'status_modify' },
        ],
      ),
    ]);
    const combatant = actor('a-status-modify-cost-removal', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          potency: 1,
          counter: 2,
          sourceActorId: 'a-status-modify-cost-removal',
        },
        {
          id: 'test:modifiable-status',
          category: 'buff',
          potency: 1,
          counter: 2,
          sourcePotencies: { 'z-status-source': 1 },
        },
      ],
    });
    const target = actor('z-status-modify-cost-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'status-modify-cost-removal',
        [combatant, target],
        43,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:status-modify-consumption-reward', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'test:modifiable-status',
        potency: 3,
        counter: 3,
        sourcePotencies: { 'z-status-source': 1 },
        untrackedPotency: 2,
      }),
    );
    expect(result.actors.find(({ id }) => id === combatant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('runs status exchanges and counterpart removals on received-damage reactions', () => {
    const tagId = 'test:damage-received-status-operations';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:exchange`,
        'damage.received',
        'status_exchange',
        {
          consumeStatusId: 'core:charge',
          consumeFrom: 'actor',
          consumeAmount: 1,
          rewardTo: 'actor',
          rewards: [
            { status: { id: 'core:protection', category: 'buff', potency: 1, counter: 1 } },
            { status: { id: 'core:haste', category: 'buff', potency: 1, counter: 1 } },
            { status: { id: 'core:attack-increase', category: 'buff', potency: 1, counter: 1 } },
          ],
        },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:unmetered-exchange`,
        'damage.received',
        'status_exchange',
        {
          consumeStatusId: 'test:unmetered-resource',
          consumeFrom: 'actor',
          rewardTo: 'actor',
          rewards: [{ status: { id: 'core:blessing', category: 'buff', potency: 1, counter: 1 } }],
        },
        [],
      ),
      reactionRule(
        `${tagId}:missing-exchange`,
        'damage.received',
        'status_exchange',
        {
          consumeStatusId: 'test:missing-resource',
          consumeFrom: 'actor',
          rewardTo: 'actor',
          rewards: [
            { status: { id: 'core:protection', category: 'buff', potency: 1, counter: 1 } },
          ],
        },
        [],
      ),
      reactionRule(
        `${tagId}:a-wrong-source`,
        'damage.received',
        'status_remove',
        {
          target: 'counterpart',
          statusId: 'test:incoming-mark',
          source: { kind: 'race', id: 'test:other-source' },
        },
        [],
      ),
      reactionRule(
        `${tagId}:b-remove-source-status`,
        'damage.received',
        'status_remove',
        {
          target: 'counterpart',
          statusId: 'test:incoming-mark',
          source: { kind: 'race', id: tagId },
        },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:remove-unmetered-counterpart-status`,
        'damage.received',
        'status_remove',
        { target: 'counterpart', statusId: 'test:unmetered-incoming-mark' },
        [],
      ),
    ]);
    const attacker = actor('a-incoming-attacker', 'party', {
      effects: [
        {
          id: 'test:incoming-mark',
          category: 'debuff',
          potency: 1,
          counter: 1,
          source: { kind: 'race', id: tagId },
          sourceActorId: 'z-learning-defender',
        },
        {
          id: 'test:unmetered-incoming-mark',
          category: 'debuff',
          potency: 1,
          counter: 1,
          sourceActorId: 'z-learning-defender',
        },
      ],
    });
    const defender = actor('z-learning-defender', 'enemy', {
      tags: [tagId],
      statusImmunities: ['core:protection'],
      actions: [],
      nextEventAt: 10_000,
      effects: [
        {
          id: 'core:haste',
          category: 'buff',
          potency: 5,
          counter: 4,
          persistent: true,
          source: { kind: 'item', id: 'test:greater-haste' },
          sourceActorId: 'z-learning-defender',
        },
        {
          id: 'test:unmetered-resource',
          category: 'racial',
          potency: 1,
          counter: 1,
          sourceActorId: 'z-learning-defender',
        },
        {
          id: 'core:charge',
          category: 'buff',
          potency: 1,
          counter: 2,
          sourceActorId: 'z-learning-defender',
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'damage-received-status-operations',
        [attacker, defender],
        38,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === defender.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:haste',
        potency: 5,
        source: expect.objectContaining({ kind: 'item' }),
      }),
    );
    expect(result.actors.find(({ id }) => id === defender.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === defender.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === defender.id)?.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge' }),
        expect.objectContaining({ id: 'core:protection' }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:incoming-mark' }),
    );
    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:unmetered-incoming-mark' }),
    );
  });

  it('uses universal status operations on missed-attack outcomes and accepts any source', () => {
    const tagId = 'test:missed-attack-status-operations';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:a-source-mismatch`,
        'attack.missed',
        'status_exchange',
        {
          consumeStatusId: 'core:charge',
          consumeFrom: 'actor',
          consumeAmount: 1,
          rewardTo: 'actor',
          rewards: [
            { status: { id: 'core:protection', category: 'buff', potency: 1, counter: 1 } },
          ],
        },
        [],
      ),
      reactionRule(
        `${tagId}:b-exchange`,
        'attack.missed',
        'status_exchange',
        {
          consumeStatusId: 'core:charge',
          consumeSource: 'any',
          consumeFrom: 'actor',
          rewardTo: 'actor',
          rewards: [
            { status: { id: 'core:haste', category: 'buff', potency: 1, counter: 1 } },
            { status: { id: 'core:protection', category: 'buff', potency: 1, counter: 1 } },
            {
              status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
              potencyPerConsumed: 1,
              stack: true,
            },
            {
              status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
              potencyPerConsumed: 1,
              stack: true,
            },
          ],
        },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:c-unmetered-exchange`,
        'attack.missed',
        'status_exchange',
        {
          consumeStatusId: 'test:unmetered-missed-resource',
          consumeFrom: 'actor',
          rewardTo: 'actor',
          rewards: [{ status: { id: 'core:blessing', category: 'buff', potency: 1, counter: 1 } }],
        },
        [],
      ),
      reactionRule(
        `${tagId}:remove-target-status`,
        'attack.missed',
        'status_remove',
        { target: 'counterpart', statusId: 'test:miss-mark' },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:remove-unmetered-target-status`,
        'attack.missed',
        'status_remove',
        { target: 'counterpart', statusId: 'test:unmetered-miss-mark' },
        [],
      ),
      reactionRule(
        `${tagId}:remove-missing-target-status`,
        'attack.missed',
        'status_remove',
        { target: 'counterpart', statusId: 'test:missing-miss-mark' },
        [],
      ),
    ]);
    const missAction: CombatAction = { ...strike, id: 'test:operation-miss', accuracy: 0 };
    const attacker = actor('a-missed-operation', 'party', {
      tags: [tagId],
      actions: [missAction],
      statusImmunities: ['core:protection'],
      statusPotencyCaps: { 'core:charge': 1 },
      effects: [
        {
          id: 'core:charge',
          category: 'buff',
          counter: 2,
          persistent: true,
          sourceActorId: 'another-combatant',
        },
        {
          id: 'test:unmetered-missed-resource',
          category: 'racial',
          potency: 1,
          counter: 1,
          sourceActorId: 'a-missed-operation',
        },
      ],
    });
    const defender = actor('z-marked-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
      effects: [
        { id: 'test:miss-mark', category: 'debuff', potency: 1, counter: 1 },
        { id: 'test:unmetered-miss-mark', category: 'debuff', potency: 1, counter: 1 },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'missed-attack-status-operations',
        [attacker, defender],
        39,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:haste', potency: 1 }),
        expect.objectContaining({ id: 'core:blessing', potency: 1 }),
      ]),
    );
    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:protection' }),
    );
    expect(result.actors.find(({ id }) => id === defender.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:miss-mark' }),
    );
    expect(result.actors.find(({ id }) => id === defender.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:unmetered-miss-mark' }),
    );
  });

  it('runs outgoing status exchanges before damage and accounts for status use limits', () => {
    const tagId = 'test:outgoing-status-operations';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:exchange`,
        'attack.outgoing',
        'status_exchange',
        {
          consumeStatusId: 'test:outgoing-resource',
          consumeFrom: 'actor',
          consumeAmount: 1,
          rewardTo: 'actor',
          rewards: [
            {
              status: { id: 'core:blessing', category: 'buff', counter: 1 },
              potencyPerConsumed: 1,
            },
          ],
        },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:exchange-without-resource`,
        'attack.outgoing',
        'status_exchange',
        {
          consumeStatusId: 'test:missing-outgoing-resource',
          consumeFrom: 'actor',
          rewardTo: 'actor',
          rewards: [
            { status: { id: 'core:protection', category: 'buff', potency: 1, counter: 1 } },
          ],
        },
        [],
      ),
      reactionRule(
        `${tagId}:remove-owner-status`,
        'attack.outgoing',
        'status_remove',
        { target: 'owner', statusId: 'test:outgoing-marker' },
        [],
        1,
      ),
      reactionRule(
        `${tagId}:remove-missing-owner-status`,
        'attack.outgoing',
        'status_remove',
        { target: 'owner', statusId: 'test:missing-outgoing-marker' },
        [],
      ),
    ]);
    const attacker = actor('a-outgoing-operation-actor', 'party', {
      tags: [tagId],
      effects: [
        {
          id: 'test:outgoing-resource',
          category: 'racial',
          potency: 1,
          counter: 1,
          sourceActorId: 'a-outgoing-operation-actor',
        },
        { id: 'test:outgoing-marker', category: 'racial', potency: 1, counter: 1 },
      ],
    });
    const defender = actor('z-outgoing-operation-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
    });
    const result = advanceCombat(
      createCombatState(
        'outgoing-status-operations',
        [attacker, defender],
        42,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 2 }),
    );
    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'test:outgoing-resource' }),
        expect.objectContaining({ id: 'test:outgoing-marker' }),
        expect.objectContaining({ id: 'core:protection' }),
      ]),
    );
    expect(result.log[0]).toMatchObject({ hit: true, damageFinal: 40 });
  });

  it('keeps legacy damage-dealt status exchanges on the generic operation path', () => {
    const tagId = 'test:legacy-damage-exchange';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:consume-mark`,
        'damage.dealt',
        'status_exchange',
        {
          consumeStatusId: 'test:prey-mark',
          rewards: [
            {
              status: { id: 'core:charge', category: 'buff', potency: 1, counter: 2 },
              stack: true,
            },
          ],
        },
        [],
      ),
    ]);
    const attacker = actor('a-legacy-exchange', 'party', { tags: [tagId] });
    const defender = actor('z-legacy-marked', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
      effects: [
        {
          id: 'test:prey-mark',
          category: 'debuff',
          potency: 1,
          counter: 2,
          sourceActorId: attacker.id,
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'legacy-damage-exchange',
        [attacker, defender],
        41,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === defender.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:prey-mark' }),
    );
    expect(result.actors.find(({ id }) => id === attacker.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
  });

  it('keeps attack-outcome reactions behind the normal status-immunity check', () => {
    const tagId = 'test:attack-outcome-immunity';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:rule`,
        'attack.evaded',
        'status_stack',
        {
          status: { id: 'core:haste', category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 4,
          maximumPotency: 4,
          sourcePath: 'actor.id',
        },
        [],
        1,
      ),
    ]);
    const attacker = actor('a-immune-attacker', 'party', {
      tags: [tagId],
      statusImmunities: ['core:haste'],
      actions: [strike],
      actionPriority: [strike.id],
    });
    const defender = actor('z-evader', 'enemy', {
      guarantees: { hits: 0, semiHits: 0, evasions: 1 },
      actions: [],
      nextEventAt: 10_000,
    });
    const state = advanceCombat(
      createCombatState(
        'attack-outcome-immunity',
        [attacker, defender],
        8,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === attacker.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:haste' }),
    );
    expect(state.actors.find(({ id }) => id === attacker.id)?.tagUseCounts).toBeUndefined();
  });

  it('runs a declared counterattack and consumes a forced-failure effect when it triggers', () => {
    const counterTag = {
      id: 'mod:counterattack-test',
      category: 'behavior' as const,
      name: 'Counterattack test',
      description: 'Counters an evaded attack.',
      origin: 'mod:test',
      activationConditions: ['an attack is evaded'],
      eventsObserved: ['attack.evaded'],
      modifiers: [
        {
          id: 'counter-on-evasion',
          event: 'attack.evaded',
          conditions: [],
          interactionId: 'mod:counter-on-evasion',
          potency: 1,
          priority: 1,
          effect: { type: 'counterattack', value: true },
        },
      ],
      interactions: [{ id: 'counterattack', counterplay: 'avoid the trigger' }],
      requirements: [],
      properties: ['modded'],
    };
    const counterAction: CombatAction = {
      ...strike,
      id: 'test:counter-attack',
      name: 'Counter attack',
    };
    const counterFailure = {
      id: 'test:counter-failure',
      category: 'control',
      potency: 1,
      counter: 3,
      mechanics: { operations: [], actionRules: { failActions: true } },
    };
    const result = advanceCombat(
      createCombatState(
        'counterattack-forced-failure',
        [
          actor('a-attacker', 'party'),
          actor('z-defender', 'enemy', {
            tags: [counterTag.id],
            actions: [counterAction],
            actionPriority: [counterAction.id],
            effects: [counterFailure],
            guarantees: { hits: 0, semiHits: 0, evasions: 1 },
            nextEventAt: 1_000,
          }),
        ],
        89,
        {},
        loadTagRegistry([counterTag]),
      ),
      0,
    );

    expect(result.log).toContainEqual(
      expect.objectContaining({
        kind: 'action_skipped',
        actionId: counterAction.id,
        effectsApplied: ['failed:test:counter-failure'],
      }),
    );
    expect(result.actors.find(({ id }) => id === 'z-defender')?.effects).toEqual([]);
  });

  it.each([false, true])(
    'reacts when a counterattack consumes its granted property (forced failure: %s)',
    (forceFailure) => {
      const tagId = `test:counterattack-property-cost-${forceFailure ? 'failure' : 'normal'}`;
      const statusId = 'test:counterattack-property-charge';
      const rewardId = 'test:counterattack-property-reward';
      const tag = reactionTag(tagId, [
        reactionRule(`${tagId}:counter`, 'attack.evaded', 'counterattack', true, []),
        reactionRule(
          `${tagId}:reward-removal`,
          'status.removed',
          'status_stack',
          {
            status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
            potencyPerTrigger: 1,
            sourcePath: 'actor.id',
          },
          [
            { path: 'status.id', op: 'eq', value: statusId },
            { path: 'cause', op: 'eq', value: 'consumed' },
            { path: 'removalOperation', op: 'eq', value: 'action_granted_property' },
          ],
        ),
      ]);
      const counterAction: CombatAction = {
        ...strike,
        id: 'test:counterattack-with-property-cost',
        properties: ['requires-counterattack-charge'],
      };
      const counterEffects: AppliedCombatEffect[] = [
        {
          id: statusId,
          category: 'buff',
          potency: 1,
          counter: 2,
          mechanics: {
            operations: [],
            actionRules: { grantsForProperties: ['requires-counterattack-charge'] },
          },
        },
        ...(forceFailure
          ? [
              {
                id: 'test:counterattack-forced-failure',
                category: 'control',
                potency: 1,
                counter: 2,
                mechanics: { operations: [], actionRules: { failActions: true } },
              },
            ]
          : []),
      ];
      const result = advanceCombat(
        createCombatState(
          `counterattack-property-cost:${forceFailure}`,
          [
            actor('a-counterattack-property-source', 'party'),
            actor('z-counterattack-property-holder', 'enemy', {
              tags: [tagId],
              actions: [counterAction],
              actionPriority: [counterAction.id],
              effects: counterEffects,
              guarantees: { hits: 0, semiHits: 0, evasions: 1 },
              nextEventAt: 1_000,
            }),
          ],
          149,
          {},
          loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
        ),
        0,
      );
      const counterattackLog = result.log.find(
        ({ actorId, actionId }) =>
          actorId === 'z-counterattack-property-holder' && actionId === counterAction.id,
      );

      expect(
        result.actors.find(({ id }) => id === 'z-counterattack-property-holder')?.effects,
      ).not.toContainEqual(expect.objectContaining({ id: statusId }));
      expect(
        result.actors.find(({ id }) => id === 'z-counterattack-property-holder')?.effects,
      ).toContainEqual(expect.objectContaining({ id: rewardId, potency: 1 }));
      expect(counterattackLog?.effectsApplied).toEqual(
        expect.arrayContaining([
          `charge-consumed:${statusId}`,
          'z-counterattack-property-holder:test:counterattack-property-reward',
          ...(forceFailure ? ['failed:test:counterattack-forced-failure'] : []),
        ]),
      );
      expect(counterattackLog?.kind).toBe(forceFailure ? 'action_skipped' : 'attack');
    },
  );

  it('respects minimum use history and action-count cooldowns on racial reactions', () => {
    const cooldownTag = {
      id: 'mod:cooldown-reaction',
      category: 'behavior' as const,
      name: 'Cooldown reaction',
      description: 'A reaction with minimum uses and a two-action cooldown.',
      origin: 'mod:test',
      activationConditions: ['hit an enemy'],
      eventsObserved: ['damage.dealt'],
      modifiers: [
        {
          id: 'cooldown-heal',
          event: 'damage.dealt',
          conditions: [],
          interactionId: 'mod:cooldown-heal',
          potency: 1,
          priority: 1,
          minUsesPerCombat: 1,
          maxUsesPerCombat: 3,
          cooldownTurns: 2,
          effect: { type: 'flat_vampirism', value: 10 },
        },
      ],
      interactions: [{ id: 'cooldown', counterplay: 'avoid the trigger' }],
      requirements: [],
      properties: ['modded'],
    };
    const attack: CombatAction = { ...strike, intervalMs: 500 };
    const result = advanceCombat(
      createCombatState(
        'minimum-use-and-cooldown',
        [
          actor('a-attacker', 'party', {
            hp: { current: 50, maximum: 100 },
            tags: [cooldownTag.id],
            actions: [attack],
            actionPriority: [attack.id],
            tagUseCounts: { 'cooldown-heal': 1 },
            tagUseAtActionCounts: {},
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        101,
        {},
        loadTagRegistry([cooldownTag]),
      ),
      1_000,
    );

    expect(result.actors.find(({ id }) => id === 'a-attacker')).toMatchObject({
      hp: { current: 70, maximum: 100 },
      tagUseCounts: { 'cooldown-heal': 3 },
      tagUseAtActionCounts: { 'cooldown-heal': 2 },
    });
  });

  it('limits Mótsognir to three Protection reactions per combat after physical hits', () => {
    const content = loadOfficialContent();
    const dwarf = content.races.get('dwarf')!;
    const repeatedStrike = { ...strike, intervalMs: 1_000 };
    const state = advanceCombat(
      createCombatState(
        'dwarf-motsognir-limit',
        [
          actor('a-attacker', 'enemy', {
            actions: [repeatedStrike],
            actionPriority: [repeatedStrike.id],
          }),
          actor('z-dwarf', 'party', { tags: [dwarf.combatTag!.id], actions: [] }),
        ],
        41,
        {},
        [...content.enemyTags.values()],
      ),
      5_000,
    );

    expect(state.actors.find(({ id }) => id === 'z-dwarf')?.tagUseCounts).toMatchObject({
      'motsognir-body-hit': 3,
    });
  });

  it('applies the Dwarven refined-weapon attack reduction only to fine-weapon attacks', () => {
    const content = loadOfficialContent();
    const race = content.races.get('dwarf')!;
    const template = createCharacter({
      id: 'dwarf-fine-weapon-penalty',
      name: 'Dwarf',
      raceId: 'dwarf',
      classId: 'wanderer',
    });
    const dwarf = createCharacterCombatActor(
      {
        ...template,
        equipment: { ...template.equipment, primary: 'gear:silver-sabre' },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const equippedSabre = dwarf.actions.find(({ id }) => id === 'gear:silver-sabre')!;
    const fineStrike = {
      ...equippedSabre,
      damage: { ...equippedSabre.damage!, amount: 100 },
    };
    const plainStrike: CombatAction = {
      ...strike,
      id: 'test:dwarf-plain-strike',
      damage: { ...strike.damage!, amount: 100, properties: [] },
    };
    const resolve = (action: CombatAction) =>
      advanceCombat(
        createCombatState(
          `dwarf-fine-weapon:${action.id}`,
          [
            { ...dwarf, actions: [action], actionPriority: [action.id] },
            actor('z-target', 'enemy', { hp: { current: 200, maximum: 200 }, actions: [] }),
          ],
          43,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

    const fineResult = resolve(fineStrike);
    const plainResult = resolve(plainStrike);
    expect(fineResult.log.find(({ actorId }) => actorId === dwarf.id)?.damageFinal).toBe(40);
    expect(plainResult.log.find(({ actorId }) => actorId === dwarf.id)?.damageFinal).toBe(100);
  });

  it('limits Dwarf fine-movement acceleration to 40%, then 60%, 80%, and 100%', () => {
    const content = loadOfficialContent();
    const race = content.races.get('dwarf')!;
    const template = createCharacter({
      id: 'dwarf-fine-movement-stages',
      name: 'Dwarf',
      raceId: 'dwarf',
      classId: 'wanderer',
    });
    const createdDwarf = createCharacterCombatActor(
      template,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const dwarf = { ...createdDwarf, attributes: { ...createdDwarf.attributes, speed: 10 } };
    const action = race.combatActions?.find(({ id }) => id === 'race:dwarf-fine-step');
    if (!action) throw new Error('Dwarf Passo Preciso action is missing.');
    const initial = createCombatState(
      'dwarf-fine-movement-stages',
      [
        { ...dwarf, actions: [action], actionPriority: [action.id] },
        actor('z-target', 'enemy', { position: { x: 100, y: 0 }, actions: [] }),
      ],
      45,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const intervalByStage = [2_500, 1_666, 1_250, 1_000];
    let state = initial;
    for (let stage = 1; stage <= 4; stage += 1) {
      const previousDwarf = state.actors.find(({ id }) => id === dwarf.id)!;
      state = advanceCombat(state, previousDwarf.nextEventAt);
      const advancedDwarf = state.actors.find(({ id }) => id === dwarf.id)!;
      expect(advancedDwarf.effects).toContainEqual(
        expect.objectContaining({
          id: 'race:dwarf-fine-movement',
          potency: stage,
          persistent: true,
        }),
      );
      expect(advancedDwarf.nextEventAt - state.nowMs).toBe(intervalByStage[stage - 1]);
      expect(advancedDwarf.position).toEqual({ x: stage, y: 0 });
    }

    const cappedDwarf = state.actors.find(({ id }) => id === dwarf.id)!;
    const afterCap = advanceCombat(state, cappedDwarf.nextEventAt);
    expect(afterCap.actors.find(({ id }) => id === dwarf.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'race:dwarf-fine-movement', potency: 4, persistent: true }),
    );
  });

  it('does not apply Slow Body acceleration to a burst-movement action', () => {
    const content = loadOfficialContent();
    const race = content.races.get('dwarf')!;
    const template = createCharacter({
      id: 'dwarf-burst-movement',
      name: 'Dwarf',
      raceId: 'dwarf',
      classId: 'wanderer',
    });
    const created = createCharacterCombatActor(
      template,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const burst: CombatAction = {
      id: 'test:dwarf-burst-step',
      name: 'Burst step',
      kind: 'move',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['burst-movement'],
      movement: { kind: 'advance', distance: 1 },
    };
    const dwarf = {
      ...created,
      attributes: { ...created.attributes, speed: 10 },
      actions: [burst],
      actionPriority: [burst.id],
      effects: [
        {
          id: 'race:dwarf-fine-movement',
          category: 'racial',
          potency: 1,
          counter: 0,
          persistent: true,
        },
      ],
    };
    const state = createCombatState(
      'dwarf-burst-movement',
      [dwarf, actor('z-target', 'enemy', { position: { x: 5, y: 0 }, actions: [] })],
      46,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const result = advanceCombat(state, 0);

    expect(result.actors.find(({ id }) => id === dwarf.id)?.nextEventAt).toBe(1_000);
  });

  it('records successful limited stacks and leaves capped action stacks unchanged', () => {
    const content = loadOfficialContent();
    const action: CombatAction = {
      id: 'test:staged-movement',
      name: 'Staged movement',
      kind: 'move',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['fine-movement'],
      movement: { kind: 'advance', distance: 1 },
    };
    const tag: EnemyTagDefinition = {
      ...content.enemyTags.get('base:human')!,
      id: 'test:limited-action-stack',
      modifiers: [
        {
          id: 'limited-action-stack',
          event: 'action.used',
          conditions: [],
          interactionId: 'test:limited-action-stack',
          potency: 1,
          priority: 1,
          maxUsesPerCombat: 2,
          effect: {
            type: 'status_stack',
            value: {
              status: {
                id: 'core:speed-increase',
                category: 'buff',
                potency: 1,
                counter: 0,
                persistent: true,
              },
              potencyPerTrigger: 1,
              maximumPotency: 1,
              sourcePath: 'source.id',
            },
          },
        },
      ],
    };
    const state = createCombatState(
      'limited-action-status-stack',
      [
        actor('a-stacker', 'party', {
          tags: [tag.id],
          actions: [action],
          actionPriority: [action.id],
        }),
        actor('z-target', 'enemy', { position: { x: 4, y: 0 }, actions: [] }),
      ],
      46,
      {},
      [tag],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const first = advanceCombat(state, 0);
    expect(first.actors.find(({ id }) => id === 'a-stacker')?.tagUseCounts).toEqual({
      'limited-action-stack': 1,
    });
    const second = advanceCombat(
      first,
      first.actors.find(({ id }) => id === 'a-stacker')!.nextEventAt,
    );
    expect(second.actors.find(({ id }) => id === 'a-stacker')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:speed-increase', potency: 1 }),
    );
    expect(second.actors.find(({ id }) => id === 'a-stacker')?.tagUseCounts).toEqual({
      'limited-action-stack': 1,
    });
  });

  it('uses Rupture and Stun on the first heavy weapon hit and Fragmentation on later hits', () => {
    const content = loadOfficialContent();
    const dwarf = content.races.get('dwarf')!;
    const heavyStrike: CombatAction = {
      ...strike,
      id: 'test:dwarf-heavy-strike',
      damage: { ...strike.damage!, properties: ['heavy'] },
    };
    const state = advanceCombat(
      createCombatState(
        'dwarf-heavy-weapon',
        [
          actor('a-dwarf', 'party', {
            tags: [dwarf.combatTag!.id],
            actions: [heavyStrike],
            actionPriority: [heavyStrike.id],
          }),
          actor('z-target', 'enemy', { hp: { current: 500, maximum: 500 }, actions: [] }),
        ],
        42,
        {},
        [...content.enemyTags.values()],
      ),
      1_000,
    );

    const dwarfAttacks = state.log.filter((entry) => entry.actorId === 'a-dwarf');
    expect(dwarfAttacks[0]?.effectsApplied).toEqual(
      expect.arrayContaining(['z-target:core:rupture', 'z-target:core:stun']),
    );
    expect(dwarfAttacks[1]?.effectsApplied).toContain('z-target:core:fragmentation');
  });

  it.each([
    ['doll', 'core:confusion'],
    ['doll', 'core:charm'],
    ['giant', 'core:haste'],
  ])('applies the %s racial status immunity to %s', (raceId, statusId) => {
    const content = loadOfficialContent();
    const race = content.races.get(raceId)!;
    const target = actor(`z-${raceId}`, 'party', {
      tags: [...(race.combatTags ?? []), race.combatTag!.id],
      actions: [],
    });
    const incoming: CombatAction = {
      id: 'test:apply-racial-status',
      name: 'Status test',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [
        {
          id: statusId,
          category: statusId === 'core:haste' ? 'buff' : 'control',
          potency: 1,
          counter: 2,
        },
        { id: 'core:poison', category: 'dot', potency: 1, counter: 2 },
      ],
    };
    const attacker = actor('a-attacker', 'enemy', {
      actions: [incoming],
      actionPriority: [incoming.id],
    });
    const result = advanceCombat(
      createCombatState(`racial-immunity:${raceId}:${statusId}`, [attacker, target], 19, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find((entry) => entry.id === `z-${raceId}`)?.effects).toEqual([
      expect.objectContaining({ id: 'core:poison' }),
    ]);
  });

  it('uses Megadorza to raise an Earth wall for a wounded ally and reduce incoming damage', () => {
    const content = loadOfficialContent();
    const race = content.races.get('giant')!;
    const wall = race.combatActions?.find(({ id }) => id === 'race:giant-megadorza-wall');
    expect(wall).toBeDefined();
    const preparedGiant = createCharacterCombatActor(
      createCharacter({
        id: 'giant-megadorza',
        name: 'Jotun',
        raceId: 'giant',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    expect(preparedGiant.actions).toContainEqual(expect.objectContaining({ id: wall!.id }));
    const giant = {
      ...preparedGiant,
      id: 'a-giant',
      hp: { current: 100, maximum: 100 },
      actions: [wall!],
      actionPriority: [wall!.id],
    };
    const woundedAlly = actor('b-wounded-ally', 'party', {
      hp: { current: 50, maximum: 100 },
      actions: [],
    });
    const enemyAttack: CombatAction = {
      ...strike,
      id: 'test:attack-the-wounded',
      kind: 'area',
      damage: { ...strike.damage!, amount: 100 },
    };
    const enemy = actor('z-enemy', 'enemy', {
      actions: [enemyAttack],
      actionPriority: [enemyAttack.id],
      nextEventAt: 1_000,
    });
    const result = advanceCombat(
      createCombatState(
        'giant-megadorza-wall',
        [giant, woundedAlly, enemy],
        91,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      1_000,
    );

    expect(result.actors.find(({ id }) => id === woundedAlly.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 5 }),
    );
    expect(
      result.log.find(
        ({ actorId, targetId, actionId }) =>
          actorId === enemy.id && targetId === woundedAlly.id && actionId === enemyAttack.id,
      )?.damageFinal,
    ).toBe(50);
  });

  it('applies a character regeneration implant on turns and respects recorded suppression', () => {
    const regenerator = actor('a-regenerator', 'party', {
      hp: { current: 20, maximum: 100 },
      regenerationPerAction: 5,
    });
    const first = advanceCombat(
      createCombatState(
        'implant-regeneration',
        [regenerator, actor('z-target', 'enemy', { actions: [] })],
        1,
      ),
      0,
    );
    expect(first.actors.find((entry) => entry.id === 'a-regenerator')?.hp.current).toBe(25);
    expect(first.log.find((entry) => entry.actorId === 'a-regenerator')?.effectsApplied).toContain(
      'regeneration:5',
    );

    const suppressed = advanceCombat(
      createCombatState(
        'suppressed-implant-regeneration',
        [
          actor('a-regenerator', 'party', {
            hp: { current: 20, maximum: 100 },
            regenerationPerAction: 5,
            effects: [
              { id: 'base:regeneration-suppressed', category: 'debuff', potency: 1, counter: 2 },
            ],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(suppressed.actors.find((entry) => entry.id === 'a-regenerator')?.hp.current).toBe(20);

    const full = advanceCombat(
      createCombatState(
        'full-implant-regeneration',
        [
          actor('a-regenerator', 'party', { regenerationPerAction: 5 }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(full.actors.find((entry) => entry.id === 'a-regenerator')?.hp.current).toBe(100);
    expect(
      full.log.find((entry) => entry.actorId === 'a-regenerator')?.effectsApplied,
    ).not.toContain('regeneration:0');
  });

  it('resurrects once at 1 HP with the soul anchor marked broken', () => {
    const revived = advanceCombat(
      createCombatState(
        'soul-anchor',
        [
          actor('a-anchored', 'party', {
            hp: { current: 20, maximum: 100 },
            soulAnchorAvailable: true,
          }),
          actor('z-enemy', 'enemy', {
            actions: [
              {
                ...strike,
                id: 'enemy:lethal',
                damage: {
                  ...strike.damage!,
                  amount: 40,
                  origin: { kind: 'ability', id: 'enemy:lethal' },
                },
              },
            ],
            actionPriority: ['enemy:lethal'],
          }),
        ],
        1,
      ),
      0,
    );
    const anchor = revived.actors.find((entry) => entry.id === 'a-anchored');
    const lethalLog = revived.log.find((entry) => entry.actorId === 'z-enemy');
    expect(anchor).toMatchObject({
      hp: { current: 1, maximum: 100 },
      state: 'alive',
      soulAnchorAvailable: false,
      soulAnchorUsed: true,
    });
    expect(lethalLog).toMatchObject({ killed: false });
    expect(lethalLog?.effectsApplied).toContain('soul-anchor:resurrected-and-broken');
  });

  it('resolves the same ordered events when continuous or resumed in offline batches', () => {
    const actors = [actor('hero', 'party'), actor('beast', 'enemy')];
    const continuous = advanceCombat(createCombatState('run-1', actors, 1234), 4_000);
    const firstBatch = advanceCombat(createCombatState('run-1', actors, 1234), 1_500);
    const resumed = advanceCombat(firstBatch, 4_000);

    expect(resumed).toEqual(continuous);
    expect(continuous.log.map((entry) => entry.id)).toEqual(
      continuous.log.map((_, index) => `run-1:event:${index + 1}`),
    );
  });

  it('uses stable actor ordering for simultaneous events and gives faster actors more turns', () => {
    const slow = actor('z-slow', 'enemy', {
      attributes: { ...actor('z-slow', 'enemy').attributes, speed: 5 },
    });
    const fast = actor('a-fast', 'party', {
      attributes: { ...actor('a-fast', 'party').attributes, speed: 20 },
    });
    const result = advanceCombat(createCombatState('speed', [slow, fast], 5), 2_000);
    const initialTimeEvents = result.log.filter((entry) => entry.timeMs === 0);

    expect(initialTimeEvents.map((entry) => entry.actorId)).toEqual(['a-fast', 'z-slow']);
    expect(result.log.filter((entry) => entry.actorId === 'a-fast').length).toBeGreaterThan(
      result.log.filter((entry) => entry.actorId === 'z-slow').length,
    );
  });

  it('checks hit and dodge separately from damage channel, so true damage can miss', () => {
    const trueStrike: CombatAction = {
      ...strike,
      id: 'base:true-strike',
      accuracy: 0,
      damage: { ...strike.damage!, amount: 99, channel: 'true', subtype: undefined },
    };
    const result = advanceCombat(
      createCombatState(
        'miss',
        [
          actor('hero', 'party', { actions: [trueStrike], actionPriority: ['base:true-strike'] }),
          actor('dummy', 'enemy'),
        ],
        99,
      ),
      1_000,
    );

    expect(result.log.find((entry) => entry.actorId === 'hero')?.hit).toBe(false);
    expect(result.actors.find((entry) => entry.id === 'dummy')?.hp.current).toBe(100);
  });

  it('applies the physical and magical mitigation pipeline, while true damage bypasses defense', () => {
    const physical = advanceCombat(
      createCombatState(
        'physical',
        [
          actor('hero', 'party', { actions: [strike], actionPriority: ['base:strike'] }),
          actor('target', 'enemy', { mitigation: { physical: 0.5, magical: 0.75 } }),
        ],
        1,
      ),
      1,
    );
    const trueStrike = {
      ...strike,
      damage: { ...strike.damage!, channel: 'true' as const, subtype: undefined },
    };
    const trueDamage = advanceCombat(
      createCombatState(
        'true',
        [
          actor('hero', 'party', { actions: [trueStrike], actionPriority: ['base:strike'] }),
          actor('target', 'enemy', { mitigation: { physical: 0.5, magical: 0.75 } }),
        ],
        1,
      ),
      1,
    );

    expect(physical.log[0]?.damageFinal).toBe(20);
    expect(trueDamage.log[0]?.damageFinal).toBe(40);
  });

  it('sends true damage through HP while bypassing Tenacity and defensive states', () => {
    const trueStrike: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 40, channel: 'true', subtype: undefined },
    };
    const state = advanceCombat(
      createCombatState(
        'true-damage-bypasses-tenacity',
        [
          actor('hero', 'party', { actions: [trueStrike], actionPriority: [trueStrike.id] }),
          actor('target', 'enemy', {
            hp: { current: 30, maximum: 30 },
            tenacity: { current: 100, maximum: 100 },
            mitigation: { physical: 0.9, magical: 0.9 },
            effects: [{ id: 'core:protection', category: 'buff', potency: 9, counter: 9 }],
          }),
        ],
        23,
      ),
      0,
    );

    expect(state.actors.find((entry) => entry.id === 'target')).toMatchObject({
      hp: { current: 0 },
      tenacity: { current: 100 },
      state: 'dead',
    });
  });

  it('turns Attack Increase Potency into the action specialty attribute', () => {
    const scaledStrike: CombatAction = {
      ...strike,
      id: 'test:scaled-strike',
      damage: {
        ...strike.damage!,
        amount: 35,
        attributeScaling: { attribute: 'strength', perPoint: 3.5, baseValue: 10 },
      },
    };
    const state = advanceCombat(
      createCombatState(
        'attack-increase-attribute',
        [
          actor('hero', 'party', {
            actions: [scaledStrike],
            actionPriority: [scaledStrike.id],
            effects: [{ id: 'core:attack-increase', category: 'buff', potency: 1, counter: 2 }],
          }),
          actor('target', 'enemy', { actions: [], nextEventAt: 1 }),
        ],
        24,
      ),
      0,
    );

    expect(state.actors.find((entry) => entry.id === 'target')?.hp.current).toBe(30);
  });

  it('adds the Defense Increase Resistance points to the Tenacity bar without extra mitigation', () => {
    const state = advanceCombat(
      createCombatState(
        'defense-increase-resistance',
        [
          actor('hero', 'party', { actions: [strike], actionPriority: [strike.id] }),
          actor('target', 'enemy', {
            actions: [],
            attributes: {
              vigor: 10,
              resistance: 10,
              speed: 10,
              dexterity: 10,
              precision: 10,
              strength: 10,
            },
            hp: { current: 100, maximum: 100 },
            tenacity: { current: 100, maximum: 100 },
            effects: [{ id: 'core:defense-increase', category: 'buff', potency: 1, counter: 2 }],
            nextEventAt: 1,
          }),
        ],
        25,
      ),
      0,
    );

    expect(state.actors.find((entry) => entry.id === 'target')).toMatchObject({
      hp: { current: 80 },
      tenacity: { current: 180, maximum: 200 },
    });
  });

  it('uses Rupture Potency to bypass resistance on its next attack', () => {
    const state = advanceCombat(
      createCombatState(
        'rupture-resistance-bypass',
        [
          actor('hero', 'party', {
            actions: [strike],
            effects: [{ id: 'core:rupture', category: 'debuff', potency: 2, counter: 3 }],
          }),
          actor('target', 'enemy', {
            actions: [],
            hp: { current: 100, maximum: 100 },
            tenacity: { current: 100, maximum: 100 },
            nextEventAt: 1,
          }),
        ],
        26,
      ),
      0,
    );

    expect(state.actors.find((entry) => entry.id === 'target')).toMatchObject({
      hp: { current: 60 },
      tenacity: { current: 100 },
    });
    expect(state.actors.find((entry) => entry.id === 'hero')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:rupture' }),
    );
  });

  it('keeps only the highest-Potency duplicate status present at combat start', () => {
    const state = createCombatState(
      'initial-duplicate-status',
      [
        actor('hero', 'party', {
          actions: [],
          effects: [
            {
              id: 'core:blessing',
              category: 'buff',
              potency: 2,
              counter: 2,
              source: { kind: 'race', id: 'race:angel' },
            },
            {
              id: 'core:blessing',
              category: 'buff',
              potency: 4,
              counter: 3,
              source: { kind: 'item', id: 'gear:saintly-ring' },
            },
          ],
        }),
        actor('enemy', 'enemy', { actions: [] }),
      ],
      27,
    );

    expect(state.actors[0]?.effects).toHaveLength(1);
    expect(state.actors[0]?.effects[0]).toMatchObject({
      id: 'core:blessing',
      potency: 4,
      source: { kind: 'item', id: 'gear:saintly-ring' },
    });
  });

  it('executes declarative status application operations on their configured trigger', () => {
    const state = advanceCombat(
      createCombatState(
        'status-apply-operation',
        [
          actor('hero', 'party', {
            actions: [],
            effects: [
              {
                id: 'race:dragonborn-backlash',
                category: 'debuff',
                potency: 1,
                counter: 4,
              },
            ],
          }),
          actor('enemy', 'enemy', { actions: [] }),
        ],
        28,
      ),
      0,
    );

    expect(state.actors.find((entry) => entry.id === 'hero')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'race:dragonborn-backlash', counter: 3 }),
        expect.objectContaining({ id: 'core:confusion', potency: 1, counter: 1 }),
      ]),
    );
  });

  it('requires and consumes the configured Potency for a status granted action property', () => {
    const gatedAttack: CombatAction = {
      ...strike,
      id: 'test:charge-ten-attack',
      properties: ['requires-charge-10'],
    };
    const short = advanceCombat(
      createCombatState(
        'charge-requirement-shortfall',
        [
          actor('hero', 'party', {
            actions: [gatedAttack],
            actionPriority: [gatedAttack.id],
            effects: [{ id: 'core:charge', category: 'buff', potency: 9, counter: 3 }],
          }),
          actor('enemy', 'enemy', { actions: [], nextEventAt: 1 }),
        ],
        30,
      ),
      0,
    );
    expect(short.actors.find((entry) => entry.id === 'enemy')?.hp.current).toBe(100);
    expect(short.log.some((entry) => entry.actionId === gatedAttack.id)).toBe(false);

    const sufficient = advanceCombat(
      createCombatState(
        'charge-requirement-met',
        [
          actor('hero', 'party', {
            actions: [gatedAttack],
            actionPriority: [gatedAttack.id],
            effects: [{ id: 'core:charge', category: 'buff', potency: 10, counter: 3 }],
          }),
          actor('enemy', 'enemy', { actions: [], nextEventAt: 1 }),
        ],
        31,
      ),
      0,
    );
    expect(sufficient.actors.find((entry) => entry.id === 'enemy')?.hp.current).toBe(60);
    expect(sufficient.actors.find((entry) => entry.id === 'hero')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('reconciles Tenacity when a Resistance status is explicitly removed', () => {
    const removeDefense: CombatAction = {
      ...strike,
      id: 'test:remove-defense',
      removeEffects: ['core:defense-increase'],
    };
    const state = advanceCombat(
      createCombatState(
        'remove-resistance-status',
        [
          actor('hero', 'party', { actions: [removeDefense], actionPriority: [removeDefense.id] }),
          actor('target', 'enemy', {
            actions: [],
            attributes: {
              vigor: 10,
              resistance: 10,
              speed: 10,
              dexterity: 10,
              precision: 10,
              strength: 10,
            },
            hp: { current: 100, maximum: 100 },
            tenacity: { current: 100, maximum: 100 },
            effects: [{ id: 'core:defense-increase', category: 'buff', potency: 1, counter: 2 }],
            nextEventAt: 1,
          }),
        ],
        32,
      ),
      0,
    );

    expect(state.actors.find((entry) => entry.id === 'target')).toMatchObject({
      hp: { current: 80 },
      tenacity: { current: 90, maximum: 100 },
      effects: [],
    });
  });

  it('lets area damage interact with a segmented creature', () => {
    const areaStrike: CombatAction = {
      ...strike,
      id: 'base:area-strike',
      kind: 'area',
      properties: ['area'],
    };
    const result = advanceCombat(
      createCombatState(
        'segmented-area',
        [
          actor('hero', 'party', { actions: [areaStrike], actionPriority: [areaStrike.id] }),
          actor('segments', 'enemy', { tags: ['base:segmented'] }),
        ],
        10,
      ),
      1,
    );
    expect(result.log.find((entry) => entry.actorId === 'hero')).toMatchObject({
      damageInitial: 40,
      damageFinal: 50,
      tagInteractions: [expect.objectContaining({ tagId: 'base:segmented' })],
    });
  });

  it('resolves area attacks against every living target with independent logs and rolls', () => {
    const areaStrike: CombatAction = {
      ...strike,
      id: 'base:wide-strike',
      kind: 'area',
      properties: [],
    };
    const result = advanceCombat(
      createCombatState(
        'area-group',
        [
          actor('hero', 'party', { actions: [areaStrike], actionPriority: [areaStrike.id] }),
          actor('a-swarm', 'enemy', { tags: ['base:swarm'] }),
          actor('b-swarm', 'enemy', { tags: ['base:swarm'] }),
        ],
        15,
      ),
      1,
    );
    const hits = result.log.filter((entry) => entry.actorId === 'hero');

    expect(hits.map((entry) => entry.targetId)).toEqual(['a-swarm', 'b-swarm']);
    expect(hits.map((entry) => entry.damageFinal)).toEqual([60, 60]);
    expect(
      result.actors.filter((entry) => entry.side === 'enemy').map((entry) => entry.hp.current),
    ).toEqual([40, 40]);
  });

  it('applies an area action to the configured ally group or its explicit self target', () => {
    const allyArea: CombatAction = {
      ...strike,
      id: 'base:ally-area',
      kind: 'area',
      target: 'ally',
    };
    const allyResult = advanceCombat(
      createCombatState(
        'ally-area',
        [
          actor('hero', 'party', { actions: [allyArea], actionPriority: [allyArea.id] }),
          actor('support', 'party', { actions: [] }),
          actor('foe', 'enemy', { actions: [] }),
        ],
        16,
      ),
      1,
    );
    expect(
      allyResult.log.filter((entry) => entry.actorId === 'hero').map((entry) => entry.targetId),
    ).toEqual(['support']);
    expect(allyResult.actors.find((entry) => entry.id === 'foe')?.hp.current).toBe(100);

    const selfArea: CombatAction = { ...allyArea, id: 'base:self-area', target: 'self' };
    const selfResult = advanceCombat(
      createCombatState(
        'self-area',
        [
          actor('hero', 'party', { actions: [selfArea], actionPriority: [selfArea.id] }),
          actor('foe', 'enemy', { actions: [] }),
        ],
        17,
      ),
      1,
    );
    expect(selfResult.log.find((entry) => entry.actorId === 'hero')?.targetId).toBe('hero');
    expect(selfResult.actors.find((entry) => entry.id === 'hero')?.hp.current).toBe(60);
  });

  it('skips area targets killed by an earlier death-trigger in the same action', () => {
    const areaStrike: CombatAction = {
      ...strike,
      id: 'base:volatile-area',
      kind: 'area',
    };
    const volatile = actor('a-volatile', 'enemy', {
      tags: ['base:volatile'],
      hp: { current: 20, maximum: 20 },
      position: { x: 1, y: 0 },
    });
    const burstTarget = actor('b-burst-target', 'enemy', {
      hp: { current: 20, maximum: 20 },
      position: { x: 2, y: 0 },
    });
    const result = advanceCombat(
      createCombatState(
        'area-death-trigger',
        [
          actor('hero', 'party', { actions: [areaStrike], actionPriority: [areaStrike.id] }),
          volatile,
          burstTarget,
        ],
        18,
      ),
      1,
    );

    expect(result.actors.find((entry) => entry.id === 'b-burst-target')?.state).toBe('dead');
    expect(
      result.log.filter((entry) => entry.actorId === 'hero').map((entry) => entry.targetId),
    ).toEqual(['a-volatile']);
  });

  it('splits damage between HP and Tenacity and only dies after both are depleted', () => {
    const heavyStrike = { ...strike, damage: { ...strike.damage!, amount: 160 } };
    const result = advanceCombat(
      createCombatState(
        'tenacity',
        [
          actor('hero', 'party', { actions: [heavyStrike], actionPriority: ['base:strike'] }),
          actor('target', 'enemy', {
            hp: { current: 30, maximum: 30 },
            tenacity: { current: 100, maximum: 100 },
          }),
        ],
        1,
      ),
      1,
    );

    expect(result.actors.find((entry) => entry.id === 'target')).toMatchObject({
      hp: { current: 0 },
      tenacity: { current: 20 },
      state: 'alive',
    });
  });

  it('uses declared action priorities, validates energy costs, and applies player-selectable priorities', () => {
    const cheap = { ...strike, id: 'base:cheap' };
    const costly = { ...strike, id: 'base:costly', cost: { resource: 'mana', amount: 9 } };
    const hero = actor('hero', 'party', {
      actions: [costly, cheap],
      actionPriority: ['base:costly', 'base:cheap'],
      energy: { mana: 2 },
    });
    const result = advanceCombat(
      createCombatState('priority', [hero, actor('enemy', 'enemy')], 10),
      1,
    );

    expect(result.log.find((entry) => entry.actorId === 'hero')?.actionId).toBe('base:cheap');
    expect(result.log.find((entry) => entry.actorId === 'hero')?.resourceChanges).toEqual([]);
  });

  it('records evades, tag interactions, status effects, and deaths in structured log entries', () => {
    const poisonStrike: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 101, element: 'venom' },
      effects: [{ id: 'base:poison', category: 'dot', potency: 3, counter: 2 }],
    };
    const result = advanceCombat(
      createCombatState(
        'log',
        [
          actor('hero', 'party', { actions: [poisonStrike], actionPriority: ['base:strike'] }),
          actor('enemy', 'enemy', {
            tags: ['base:toxic'],
            effects: [],
            evasion: { chance: 0, guaranteed: 0 },
            hp: { current: 40, maximum: 40 },
          }),
        ],
        7,
      ),
      1,
    );

    const heroEntry = result.log.find((entry) => entry.actorId === 'hero');
    expect(heroEntry).toMatchObject({ actorId: 'hero', targetId: 'enemy', hit: true });
    expect(heroEntry?.tagInteractions.length).toBeGreaterThan(0);
    expect(heroEntry?.killed).toBe(true);
    expect(heroEntry?.effectsApplied).toContain('hero:base:poison');
  });

  it('ticks configured damage statuses on virtual time and resumes them identically in offline batches', () => {
    const poisonStrike: CombatAction = {
      ...strike,
      id: 'base:poison-strike',
      damage: { ...strike.damage!, amount: 1 },
      effects: [
        {
          id: 'base:poison',
          category: 'dot',
          potency: 2,
          counter: 4,
          tickDamage: { amount: 3, channel: 'magical', element: 'poison', properties: ['toxic'] },
          tickIntervalMs: 1_000,
        },
      ],
    };
    const actors = [
      actor('hero', 'party', { actions: [poisonStrike], actionPriority: [poisonStrike.id] }),
      actor('target', 'enemy', {
        hp: { current: 100, maximum: 100 },
        actions: [{ ...strike, damage: { ...strike.damage!, amount: 0 } }],
      }),
    ];
    const uninterrupted = advanceCombat(createCombatState('poison', actors, 55), 3_000);
    const resumed = advanceCombat(
      advanceCombat(createCombatState('poison', actors, 55), 1_250),
      3_000,
    );
    expect(resumed).toEqual(uninterrupted);
    expect(
      uninterrupted.log
        .filter((entry) => entry.actionId === 'status:base:poison')
        .map((entry) => entry.damageFinal),
    ).toEqual([6, 6, 6]);
    expect(uninterrupted.actors.find((entry) => entry.id === 'target')?.hp.current).toBeLessThan(
      100,
    );
  });

  it('runs guardian interception, counterattacks, vampirism, corrosion, conduction, and death bursts', () => {
    const hero = actor('hero', 'party', {
      hp: { current: 20, maximum: 100 },
      tags: ['base:vampiric'],
    });
    const target = actor('target', 'enemy', {
      tags: ['base:counterattacker'],
      evasion: { chance: 1, guaranteed: 0 },
    });
    const counter = advanceCombat(createCombatState('counter', [hero, target], 2), 0);
    expect(counter.log.some((entry) => entry.message.includes('contra-ataca'))).toBe(true);

    const guardian = actor('z-guardian', 'enemy', { tags: ['base:guardian'] });
    const guarded = actor('a-target', 'enemy');
    const intercepted = advanceCombat(
      createCombatState('intercept', [actor('a-hero', 'party'), guardian, guarded], 2),
      0,
    );
    expect(intercepted.log.find((entry) => entry.actorId === 'a-hero')?.targetId).toBe(
      'z-guardian',
    );

    const lifesteal = advanceCombat(
      createCombatState(
        'lifesteal',
        [hero, actor('weak', 'enemy', { hp: { current: 100, maximum: 100 } })],
        2,
      ),
      0,
    );
    expect(lifesteal.log.find((entry) => entry.actorId === 'hero')?.actorHpChange).toEqual({
      before: 20,
      after: 30,
    });

    const corrosive = actor('acid', 'enemy', { tags: ['base:corrosive'] });
    const corroded = advanceCombat(
      createCombatState(
        'corrosion',
        [actor('a-player', 'party', { mitigation: { physical: 0.5, magical: 0.5 } }), corrosive],
        2,
      ),
      0,
    );
    expect(corroded.actors.find((entry) => entry.id === 'a-player')?.mitigation).toEqual({
      physical: 0,
      magical: 0,
    });

    const lightning: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 40, channel: 'magical', element: 'lightning' },
    };
    const primary = actor('a-main', 'enemy', {
      tags: ['base:stormbound'],
      hp: { current: 200, maximum: 200 },
    });
    const adjacent = actor('z-adjacent', 'enemy', {
      hp: { current: 200, maximum: 200 },
      position: { x: 2, y: 0 },
    });
    const chained = advanceCombat(
      createCombatState(
        'chain',
        [
          actor('hero', 'party', { actions: [lightning], actionPriority: [lightning.id] }),
          primary,
          adjacent,
        ],
        2,
      ),
      0,
    );
    expect(
      chained.log.some(
        (entry) => entry.actionId === `chain:${lightning.id}` && entry.targetId === 'z-adjacent',
      ),
    ).toBe(true);

    const lethal: CombatAction = { ...strike, damage: { ...strike.damage!, amount: 500 } };
    const volatile = actor('volatile', 'enemy', {
      tags: ['base:volatile'],
      hp: { current: 1, maximum: 1 },
      tenacity: { current: 0, maximum: 0 },
    });
    const burst = advanceCombat(
      createCombatState(
        'burst',
        [actor('hero', 'party', { actions: [lethal], actionPriority: [lethal.id] }), volatile],
        2,
      ),
      0,
    );
    expect(
      burst.log.some(
        (entry) => entry.actionId === 'death-burst:volatile' && entry.targetId === 'hero',
      ),
    ).toBe(true);
  });

  it('applies forced movement and honors colossal or partial displacement resistance', () => {
    const shove: CombatAction = {
      ...strike,
      id: 'base:shove',
      movement: { kind: 'push', distance: 2 },
    };
    const colossal = advanceCombat(
      createCombatState(
        'colossal-move',
        [
          actor('hero', 'party', { actions: [shove], actionPriority: [shove.id] }),
          actor('target', 'enemy', { tags: ['base:colossal'] }),
        ],
        8,
      ),
      0,
    );
    expect(colossal.actors.find((entry) => entry.id === 'target')?.position).toEqual({
      x: 1,
      y: 0,
    });
    expect(colossal.log[0]?.tagInteractions.some((entry) => entry.tagId === 'base:colossal')).toBe(
      true,
    );

    const slow = advanceCombat(
      createCombatState(
        'slow-move',
        [
          actor('hero', 'party', {
            actions: [{ ...shove, movement: { kind: 'push', distance: 1 } }],
            actionPriority: [shove.id],
          }),
          actor('target', 'enemy', { tags: ['base:slow'] }),
        ],
        8,
      ),
      0,
    );
    expect(slow.actors.find((entry) => entry.id === 'target')?.position.x).toBe(1.5);
  });

  it('validates participants and time windows', () => {
    expect(() => createCombatState('empty', [], 1)).toThrow('Combat requires at least two actors.');
    expect(() =>
      createCombatState('duplicate', [actor('same', 'party'), actor('same', 'enemy')], 1),
    ).toThrow('Combat actor ids must be unique.');
    expect(() =>
      createCombatState('same-side', [actor('a', 'party'), actor('b', 'party')], 1),
    ).toThrow('Combat requires at least two opposing sides.');
    expect(() =>
      advanceCombat(createCombatState('time', [actor('a', 'party'), actor('b', 'enemy')], 1), -1),
    ).toThrow('Combat time cannot move backwards.');
    expect(() =>
      createCombatState('empty-region', [actor('a', 'party'), actor('b', 'enemy')], 1, {
        regionId: ' ',
      }),
    ).toThrow('Combat region id cannot be empty.');
  });

  it('rejects invalid identities, seeds, actor stats, mitigation, evasion, and actions', () => {
    const hero = actor('hero', 'party');
    const foe = actor('foe', 'enemy');
    expect(() => createCombatState('', [hero, foe], 1)).toThrow('Combat id cannot be empty.');
    expect(() => createCombatState('seed', [hero, foe], -1)).toThrow(
      'Combat seed must be a non-negative safe integer.',
    );
    expect(() => createCombatState('seed', [hero, foe], Number.NaN)).toThrow(
      'Combat seed must be a non-negative safe integer.',
    );

    const invalidActors: Array<[Partial<CombatActor>, string]> = [
      [{ id: ' ' }, 'identity fields'],
      [{ name: ' ' }, 'identity fields'],
      [{ speciesId: ' ' }, 'identity fields'],
      [{ racialAnchorRegionId: ' ' }, 'invalid racial anchor region'],
      [{ hp: { current: Number.NaN, maximum: 10 } }, 'invalid HP'],
      [{ hp: { current: 1, maximum: 0 } }, 'invalid HP'],
      [{ tenacity: { current: 1.5, maximum: 2 } }, 'invalid Tenacity'],
      [{ regenerationPerAction: -1 }, 'invalid regeneration'],
      [{ soulAnchorAvailable: 'yes' as never }, 'invalid soul anchor state'],
      [{ soulAnchorAvailable: false, soulAnchorUsed: 1 as never }, 'invalid soul anchor state'],
      [{ attributes: { ...hero.attributes, speed: 0 } }, 'positive Speed'],
      [{ mitigation: { physical: 1, magical: 0 } }, 'mitigation'],
      [{ evasion: { chance: 2, guaranteed: 0 } }, 'invalid evasion'],
      [{ actions: [{ ...strike, id: ' ', accuracy: 1 }] }, 'invalid action'],
      [{ actions: [{ ...strike, intervalMs: 0 }] }, 'invalid action'],
      [{ actions: [{ ...strike, accuracy: 2 }] }, 'invalid action'],
      [{ actions: [{ ...strike, cooldownMs: -1 }] }, 'invalid action'],
      [{ actions: [{ ...strike, cooldownMs: Number.NaN }] }, 'invalid action'],
      [{ actionCooldowns: { 'base:strike': Number.NaN } }, 'invalid action cooldowns'],
      [
        { actions: [{ ...strike, damage: { ...strike.damage!, amount: -1 } }] },
        'invalid attack damage',
      ],
      [
        { actions: [{ ...strike, movement: { kind: 'push', distance: -1 } }] },
        'invalid movement action',
      ],
    ];
    for (const [override, message] of invalidActors) {
      expect(() =>
        createCombatState('invalid', [actor('invalid', 'party', override), foe], 1),
      ).toThrow(message);
    }
  });

  it('deep-copies action, equipment, policy, status, evasion, and guarantee state', () => {
    const equippedAction: CombatAction = {
      ...strike,
      properties: ['ranged'],
      damage: {
        ...strike.damage!,
        modifiers: [
          {
            id: 'item:edge',
            interactionId: 'edge',
            operation: 'add',
            value: 2,
            potency: 1,
            origin: { kind: 'item', id: 'item:edge' },
          },
        ],
      },
      cost: { resource: 'mana', amount: 1 },
      effects: [
        {
          id: 'base:ward',
          category: 'buff',
          potency: 1,
          counter: 1,
          source: { kind: 'effect', id: 'base:ward' },
        },
      ],
    };
    const state = createCombatState(
      'copy',
      [
        actor('hero', 'party', {
          equipment: [{ id: 'sword', properties: ['cutting'] }],
          actions: [equippedAction],
          effects: [
            {
              id: 'base:guard',
              category: 'buff',
              potency: 1,
              counter: 2,
              source: { kind: 'item', id: 'shield' },
            },
          ],
          policy: {
            id: 'base:conditional',
            rules: [
              {
                actionId: 'base:strike',
                priority: 2,
                conditions: [{ path: 'actor.hpRatio', operator: 'lt', value: 0.5 }],
              },
            ],
          },
          evasion: { chance: 0.25, guaranteed: 1 },
          guarantees: { hits: 1, semiHits: 2, evasions: 3 },
        }),
        actor('foe', 'enemy'),
      ],
      0,
    );

    expect(state.rngState).not.toBe(0);
    expect(state.actors[0]?.equipment[0]?.properties).toEqual(['cutting']);
    expect(state.actors[0]?.actions[0]?.damage?.modifiers?.[0]?.origin.kind).toBe('item');
    expect(state.actors[0]?.actions[0]?.effects?.[0]?.source?.id).toBe('base:ward');
    expect(state.actors[0]?.policy.rules[0]?.conditions?.[0]?.operator).toBe('lt');
    expect(state.actors[0]?.guarantees).toEqual({ hits: 1, semiHits: 2, evasions: 3 });
  });

  it('resolves inevitable and guaranteed hits, accuracy misses, guaranteed evasion, semi hits, and random evasion', () => {
    const run = (
      id: string,
      action: CombatAction,
      attackerOverrides: Partial<CombatActor> = {},
      defenderOverrides: Partial<CombatActor> = {},
    ) =>
      advanceCombat(
        createCombatState(
          id,
          [
            actor('a-hero', 'party', {
              actions: [action],
              actionPriority: [action.id],
              ...attackerOverrides,
            }),
            actor('z-target', 'enemy', { actions: [], ...defenderOverrides }),
          ],
          123,
        ),
        0,
      ).log[0];
    const unavoidable = {
      ...strike,
      id: 'base:unavoidable',
      accuracy: 0,
      damage: { ...strike.damage!, properties: ['inevitable'] },
    };
    const guaranteed = { ...strike, id: 'base:guaranteed', accuracy: 0 };
    const evadable = { ...strike, id: 'base:evadable', accuracy: 1 };

    expect(run('inevitable', unavoidable)?.hit).toBe(true);
    expect(
      run('guaranteed', guaranteed, { guarantees: { hits: 1, semiHits: 0, evasions: 0 } })?.hit,
    ).toBe(true);
    expect(run('miss', guaranteed)?.hit).toBe(false);
    expect(
      run('guaranteed-dodge', evadable, {}, { guarantees: { hits: 0, semiHits: 0, evasions: 1 } })
        ?.evaded,
    ).toBe(true);
    expect(
      run(
        'semi-hit',
        evadable,
        { guarantees: { hits: 0, semiHits: 1, evasions: 0 } },
        { evasion: { chance: 1, guaranteed: 0 } },
      )?.evaded,
    ).toBe(false);
    expect(
      run('random-dodge', evadable, {}, { evasion: { chance: 1, guaranteed: 0 } })?.evaded,
    ).toBe(true);
    expect(
      run(
        'prodigy-perceives-fast-attack',
        evadable,
        { attributes: { ...actor('a-fast', 'party').attributes, speed: 20 } },
        { perceptionSpeedMultiplier: 2 },
      ),
    ).toMatchObject({
      perceived: true,
      evaded: false,
      message: expect.stringContaining('percebe'),
    });
    expect(
      run(
        'prodigy-perceives-fast-miss',
        { ...evadable, accuracy: 0 },
        { attributes: { ...actor('a-fast', 'party').attributes, speed: 20 } },
        { perceptionSpeedMultiplier: 2 },
      ),
    ).toMatchObject({
      perceived: true,
      hit: false,
      evaded: false,
      message: expect.stringContaining('percebe'),
    });
    const tooFastToPerceive = run(
      'prodigy-too-fast-to-perceive',
      evadable,
      { attributes: { ...actor('a-fast', 'party').attributes, speed: 21 } },
      { perceptionSpeedMultiplier: 2 },
    );
    expect(tooFastToPerceive?.perceived).toBeUndefined();
    expect(tooFastToPerceive?.evaded).toBe(false);
  });

  it('selects policy actions by conditions, player priority, tag behavior, target mode, and available resources', () => {
    const attack = { ...strike, id: 'base:policy-attack' };
    const guard: CombatAction = {
      id: 'base:guard',
      name: 'Guard',
      kind: 'guard',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const expensive = { ...strike, id: 'base:expensive', cost: { resource: 'mana', amount: 10 } };
    const policy = actor('a-hero', 'party', {
      tags: ['base:berserker'],
      actions: [guard, attack, expensive],
      actionPriority: [attack.id, guard.id, expensive.id],
      energy: { mana: 1 },
      policy: {
        id: 'base:threshold',
        rules: [
          {
            actionId: guard.id,
            priority: 100,
            conditions: [
              { path: 'actor.side', operator: 'eq', value: 'party' },
              { path: 'target.side', operator: 'neq', value: 'party' },
              { path: 'target.hpRatio', operator: 'gte', value: 0.5 },
              { path: 'target.hpRatio', operator: 'lte', value: 0.5 },
              { path: 'actor.attributes.speed', operator: 'gt', value: 5 },
              { path: 'actor.attributes.speed', operator: 'lt', value: 11 },
            ],
          },
        ],
      },
    });
    const result = advanceCombat(
      createCombatState('policy', [policy, actor('z-enemy', 'enemy')], 3),
      0,
    );

    expect(result.log.find((entry) => entry.actorId === 'a-hero')?.actionId).toBe(attack.id);
    expect(result.actors.find((entry) => entry.id === 'a-hero')?.energy.mana).toBe(1);
  });

  it('applies weapon modifier precedence, elemental relations, adaptive resistance, and status damage modifiers', () => {
    const modifiedStrike: CombatAction = {
      ...strike,
      damage: {
        ...strike.damage!,
        amount: 40,
        element: 'water',
        modifiers: [
          {
            id: 'item-edge',
            interactionId: 'edge',
            operation: 'add',
            value: 5,
            potency: 10,
            origin: { kind: 'item', id: 'edge' },
          },
          {
            id: 'race-edge',
            interactionId: 'edge',
            operation: 'add',
            value: 20,
            potency: 5,
            origin: { kind: 'race', id: 'race' },
          },
          {
            id: 'ability-force',
            operation: 'multiply',
            value: 2,
            potency: 1,
            origin: { kind: 'ability', id: 'force' },
          },
          {
            id: 'ability-overflow',
            operation: 'add',
            value: 0,
            potency: 1,
            origin: { kind: 'ability', id: 'force' },
          },
        ],
      },
    };
    const elementalTarget = actor('z-target', 'enemy', {
      tags: ['base:elemental'],
      affinityElement: 'fire',
      lastDamageChannel: 'physical',
      effects: [
        { id: 'base:exposed', category: 'debuff', potency: 2, counter: 2, damageMultiplier: 2 },
        {
          id: 'base:channel-match',
          category: 'buff',
          potency: 1,
          counter: 1,
          damageMultiplier: 1,
          damageChannel: 'physical',
          source: { kind: 'item', id: 'amulet' },
        },
        {
          id: 'base:channel-mismatch',
          category: 'buff',
          potency: 1,
          counter: 1,
          damageMultiplier: 99,
          damageChannel: 'magical',
        },
        {
          id: 'base:duplicate-channel',
          category: 'buff',
          potency: 1,
          counter: 1,
          damageMultiplier: 1,
          damageChannel: 'physical',
        },
        {
          id: 'base:duplicate-channel',
          category: 'buff',
          potency: 2,
          counter: 1,
          damageMultiplier: 1,
          damageChannel: 'physical',
          source: { kind: 'item', id: 'ring' },
        },
        {
          id: 'base:duplicate-channel',
          category: 'buff',
          potency: 2,
          counter: 1,
          damageMultiplier: 1,
          damageChannel: 'physical',
        },
      ],
    });
    const first = advanceCombat(
      createCombatState(
        'mods',
        [
          actor('a-hero', 'party', {
            actions: [modifiedStrike],
            actionPriority: [modifiedStrike.id],
          }),
          elementalTarget,
        ],
        2,
        { elementOpposites: { fire: ['water'] } },
      ),
      0,
    );

    expect(first.log.find((entry) => entry.actorId === 'a-hero')?.damageFinal).toBe(270);
    expect(
      first.log
        .find((entry) => entry.actorId === 'a-hero')
        ?.modifiers.map((modifier) => modifier.source),
    ).toContain('item:edge');

    const sameElementStrike = {
      ...modifiedStrike,
      damage: { ...modifiedStrike.damage!, element: 'fire', modifiers: [] },
    };
    const sameElement = advanceCombat(
      createCombatState(
        'same-element',
        [
          actor('a-hero', 'party', {
            actions: [sameElementStrike],
            actionPriority: [sameElementStrike.id],
          }),
          actor('z-target', 'enemy', { tags: ['base:elemental'], affinityElement: 'fire' }),
        ],
        2,
      ),
      0,
    );
    expect(sameElement.log.find((entry) => entry.actorId === 'a-hero')?.damageFinal).toBe(20);

    const adaptive = advanceCombat(
      createCombatState(
        'adaptive',
        [
          actor('a-hero', 'party'),
          actor('z-target', 'enemy', { tags: ['base:adaptive'], lastDamageChannel: 'physical' }),
        ],
        2,
      ),
      0,
    );
    expect(adaptive.log.find((entry) => entry.actorId === 'a-hero')?.damageFinal).toBe(30);
  });

  it('executes the elf profane-defeat penalty as outgoing attack reduction', () => {
    const content = loadOfficialContent();
    const penalty: AppliedCombatEffect = {
      id: 'race:elf-profane-defeat-penalty',
      category: 'debuff',
      potency: 2,
      source: { kind: 'race', id: 'race:elf' },
    };
    const result = advanceCombat(
      createCombatState(
        'elf-profane-defeat-damage',
        [
          actor('a-elf', 'party', { effects: [penalty] }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        8,
        {},
        undefined,
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.log.find(({ actorId }) => actorId === 'a-elf')?.damageFinal).toBe(20);
  });

  it('applies and replaces statuses by potency and counter, rejects immune effects, and logs expiry', () => {
    const incoming: CombatAction = {
      ...strike,
      effects: [
        { id: 'base:poison', category: 'dot', potency: 2, counter: 3 },
        { id: 'base:weakening', category: 'debuff', potency: 4, counter: 2 },
      ],
    };
    const target = actor('z-target', 'enemy', {
      tags: ['base:toxic'],
      effects: [
        { id: 'base:weakening', category: 'debuff', potency: 1, counter: 1 },
        { id: 'base:expired', category: 'buff', potency: 1, counter: 1, expiresAt: 0 },
        { id: 'base:lasting', category: 'buff', potency: 1, counter: 3, expiresAt: 500 },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'effects',
        [actor('a-hero', 'party', { actions: [incoming], actionPriority: [incoming.id] }), target],
        4,
      ),
      1_000,
    );
    const savedTarget = result.actors.find((entry) => entry.id === 'z-target');
    const heroEntry = result.log.find((entry) => entry.actorId === 'a-hero');

    expect(savedTarget?.effects.some((effect) => effect.id === 'base:poison')).toBe(false);
    expect(savedTarget?.effects.find((effect) => effect.id === 'base:weakening')?.potency).toBe(4);
    expect(heroEntry?.effectsApplied).toContain('a-hero:base:poison');
    expect(
      result.log.some((entry) => entry.message.includes('Efeito expirado: base:expired')),
    ).toBe(true);
    expect(
      result.log.some((entry) => entry.message.includes('Efeito expirado: base:lasting')),
    ).toBe(true);
  });

  it('executes Queimadura from its status definition and decays it after each target turn', () => {
    const target = actor('z-target', 'enemy', {
      actions: [],
      hp: { current: 200, maximum: 200 },
      effects: [
        {
          id: 'core:burn',
          category: 'dot',
          potency: 2,
          counter: 3,
          sourceActorId: 'a-source',
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'burn-status-runtime',
        [actor('a-source', 'party', { actions: [] }), target],
        7,
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-target')?.hp.current).toBe(196);
    expect(result.actors.find((entry) => entry.id === 'z-target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 1, counter: 2 }),
    );
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actionId: 'status:core:burn',
        targetId: 'z-target',
        damageFinal: 4,
      }),
    );
  });

  it('executes Poison accumulation and half-duration decay from the status registry', () => {
    const target = actor('z-target', 'enemy', {
      actions: [],
      hp: { current: 200, maximum: 200 },
      effects: [
        { id: 'core:poison', category: 'dot', potency: 2, counter: 3, sourceActorId: 'a-source' },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'poison-status-runtime',
        [actor('a-source', 'party', { actions: [] }), target],
        8,
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-target')?.hp.current).toBe(196);
    expect(result.actors.find((entry) => entry.id === 'z-target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:poison', potency: 2, counter: 1, elapsedTurns: 1 }),
    );
    expect(result.log).toContainEqual(
      expect.objectContaining({ actionId: 'status:core:poison', damageFinal: 4 }),
    );
  });

  it('executes Bleeding when an actor begins an attack and halves its potency', () => {
    const hero = actor('a-hero', 'party', {
      effects: [{ id: 'core:bleeding', category: 'dot', potency: 3, counter: 3 }],
    });
    const target = actor('z-target', 'enemy', {
      actions: [],
      hp: { current: 200, maximum: 200 },
      nextEventAt: 1_000,
    });
    const result = advanceCombat(
      createCombatState('bleeding-action-trigger', [hero, target], 9),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'a-hero')?.hp.current).toBe(97);
    expect(result.actors.find((entry) => entry.id === 'a-hero')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:bleeding', potency: 1, counter: 2 }),
    );
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actionId: 'status:core:bleeding',
        targetId: 'a-hero',
        damageFinal: 3,
      }),
    );
  });

  it('drains each energy reserve under Confusion and executes fractional periodic damage', () => {
    const target = actor('z-target', 'enemy', {
      actions: [],
      energy: { mana: 100, aura: 200 },
      effects: [{ id: 'core:confusion', category: 'dot', potency: 2, counter: 2 }],
    });
    const result = advanceCombat(
      createCombatState(
        'confusion-resource-runtime',
        [actor('a-source', 'party', { actions: [] }), target],
        10,
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-target')?.energy).toEqual({
      mana: 98,
      aura: 196,
    });
    expect(result.log).toContainEqual(
      expect.objectContaining({
        resourceChanges: expect.arrayContaining([
          expect.objectContaining({
            actorId: 'z-target',
            resource: 'mana',
            before: 100,
            after: 98,
          }),
          expect.objectContaining({
            actorId: 'z-target',
            resource: 'aura',
            before: 200,
            after: 196,
          }),
        ]),
      }),
    );
  });

  it('executes Hypothermia and Corrosion damage, stat changes, and documented decay', () => {
    const target = actor('z-target', 'enemy', {
      actions: [],
      hp: { current: 200, maximum: 200 },
      effects: [
        { id: 'core:hypothermia', category: 'dot', potency: 20, counter: 2 },
        { id: 'core:corrosion', category: 'dot', potency: 5, counter: 2 },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'hypothermia-corrosion-runtime',
        [actor('a-source', 'party', { actions: [] }), target],
        11,
      ),
      0,
    );
    const updated = result.actors.find((entry) => entry.id === 'z-target')!;

    expect(updated.hp.current).toBe(175);
    expect(updated.nextEventAt).toBe(1_111);
    expect(updated.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:hypothermia', potency: 18, counter: 1 }),
        expect.objectContaining({ id: 'core:corrosion', potency: 5, counter: 1 }),
      ]),
    );
  });

  it('heals over each turn from the Healing status definition', () => {
    const target = actor('z-target', 'enemy', {
      actions: [],
      hp: { current: 50, maximum: 100 },
      effects: [{ id: 'core:healing', category: 'buff', potency: 3, counter: 2 }],
    });
    const result = advanceCombat(
      createCombatState(
        'healing-status-runtime',
        [actor('a-source', 'party', { actions: [] }), target],
        12,
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-target')?.hp.current).toBe(53);
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actionId: 'status:core:healing',
        hpChange: { before: 50, after: 53 },
      }),
    );
  });

  it('blocks unaffordable-style energy actions with Silence while allowing physical attacks', () => {
    const magic: CombatAction = {
      id: 'test:costly-magic',
      name: 'Magic',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      cost: { resource: 'mana', amount: 1 },
      damage: { ...strike.damage!, amount: 80, channel: 'magical' },
    };
    const hero = actor('a-hero', 'party', {
      actions: [magic, strike],
      actionPriority: [magic.id, strike.id],
      effects: [{ id: 'core:silence', category: 'control', counter: 2 }],
    });
    const target = actor('z-target', 'enemy', { actions: [], hp: { current: 200, maximum: 200 } });
    const result = advanceCombat(createCombatState('silence-action-filter', [hero, target], 13), 0);

    expect(result.log.find((entry) => entry.actorId === 'a-hero')?.actionId).toBe(strike.id);
    expect(result.actors.find((entry) => entry.id === 'z-target')?.hp.current).toBe(160);
  });

  it('forces taunted targets onto the applier, applies status damage modifiers, and absorbs shield damage', () => {
    const taunted = actor('a-taunted', 'party', {
      effects: [
        {
          id: 'core:taunt',
          category: 'control',
          potency: 2,
          counter: 2,
          sourceActorId: 'z-taunter',
        },
      ],
    });
    const taunter = actor('z-taunter', 'enemy', {
      actions: [],
      hp: { current: 200, maximum: 200 },
    });
    const decoy = actor('b-decoy', 'enemy', { actions: [], hp: { current: 200, maximum: 200 } });
    const result = advanceCombat(
      createCombatState('taunt-target-priority', [taunted, taunter, decoy], 14),
      0,
    );
    expect(result.log.find((entry) => entry.actorId === 'a-taunted')?.targetId).toBe('z-taunter');

    const shieldedTarget = actor('z-protected', 'enemy', {
      actions: [],
      effects: [
        { id: 'core:protection', category: 'buff', potency: 2, counter: 2 },
        { id: 'core:shield', category: 'buff', potency: 2, counter: 2 },
      ],
    });
    const attack = actor('a-attacker', 'party', {
      actions: [{ ...strike, damage: { ...strike.damage!, amount: 40 } }],
    });
    const protectedResult = advanceCombat(
      createCombatState('protection-shield-runtime', [attack, shieldedTarget], 15),
      0,
    );
    const protectedTarget = protectedResult.actors.find((entry) => entry.id === 'z-protected')!;
    expect(protectedTarget.hp.current).toBe(88);
    expect(
      protectedTarget.effects.find((effect) => effect.id === 'core:shield')?.shieldRemaining,
    ).toBe(0);
  });

  it('handles optional policy conditions, duplicate statuses, missing cleanses, and initialized status ticks', () => {
    const repeatedStatus = { id: 'base:repeated', category: 'debuff', potency: 1, counter: 1 };
    const action: CombatAction = {
      ...strike,
      id: 'base:optional-policy',
      effects: [repeatedStatus, repeatedStatus],
      removeEffects: ['base:absent'],
    };
    const attacker = actor('a-hero', 'party', {
      actions: [action],
      actionPriority: [action.id],
      policy: { id: 'base:no-conditions', rules: [{ actionId: action.id, priority: 5 }] },
    });
    const target = actor('z-target', 'enemy', {
      actions: [],
      effects: [
        {
          id: 'base:implicit-tick',
          category: 'dot',
          potency: 1,
          counter: 2,
          tickDamage: { amount: 1, channel: 'true' },
          tickIntervalMs: 10,
        },
      ],
    });
    const state = createCombatState('optional-policy', [attacker, target], 6);
    expect(state.actors.find((entry) => entry.id === target.id)?.effects[0]?.nextTickAt).toBe(10);
    const result = advanceCombat(state, 10);
    const heroLog = result.log.find((entry) => entry.actorId === attacker.id);
    expect(heroLog?.actionId).toBe(action.id);
    expect(heroLog?.effectsApplied).toEqual(['base:repeated']);
    expect(result.log.some((entry) => entry.actionId === 'status:base:implicit-tick')).toBe(true);
  });

  it('uses pathless elemental relations and declines adaptive resistance after a different channel', () => {
    const customTags = loadTagRegistry([
      {
        id: 'mod:pathless-elemental',
        category: 'affinity',
        name: 'Pathless',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['damage.incoming'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'relation',
            event: 'damage.incoming',
            conditions: [],
            interactionId: 'mod:pathless-relation',
            potency: 1,
            priority: 1,
            effect: { type: 'elemental_relation', sameElement: 0.5, oppositeElement: 2 },
          },
        ],
      },
      {
        id: 'mod:nonmatching-adaptive',
        category: 'behavior',
        name: 'Nonmatching Adaptive',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['damage.incoming'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'adaptive',
            event: 'damage.incoming',
            conditions: [],
            interactionId: 'mod:nonmatching-adaptive',
            potency: 1,
            priority: 1,
            effect: { type: 'adaptive_resistance', value: 0.25 },
          },
        ],
      },
    ]);
    const run = (id: string, element: string, elements?: string[]) => {
      const elemental = {
        ...strike,
        id: `base:${id}`,
        damage: {
          ...strike.damage!,
          element,
          ...(elements ? { elements } : {}),
        },
      };
      return advanceCombat(
        createCombatState(
          id,
          [
            actor('a-hero', 'party', { actions: [elemental], actionPriority: [elemental.id] }),
            actor('z-target', 'enemy', {
              tags: ['mod:pathless-elemental'],
              affinityElement: 'fire',
            }),
          ],
          2,
          { elementOpposites: { fire: ['water'] } },
          customTags,
        ),
        0,
      ).log[0]?.damageFinal;
    };
    expect(run('same-pathless', 'fire')).toBe(20);
    expect(run('opposite-pathless', 'water')).toBe(80);
    expect(run('combined-pathless', 'water', ['fire'])).toBe(40);
    expect(run('unrelated-pathless', 'earth')).toBe(40);

    const differentChannel = {
      ...strike,
      damage: { ...strike.damage!, channel: 'physical' as const },
    };
    const noAdapt = advanceCombat(
      createCombatState(
        'adaptive-no-match',
        [
          actor('a-hero', 'party', {
            actions: [differentChannel],
            actionPriority: [differentChannel.id],
          }),
          actor('z-target', 'enemy', {
            tags: ['mod:nonmatching-adaptive'],
            lastDamageChannel: 'magical',
          }),
        ],
        2,
        {},
        customTags,
      ),
      0,
    );
    expect(noAdapt.log[0]?.damageFinal).toBe(40);
  });

  it('allows a counterattack with a zero-cost resource absent from the actor', () => {
    const counterAction: CombatAction = {
      ...strike,
      id: 'base:free-counter',
      cost: { resource: 'focus', amount: 0 },
    };
    const hero = actor('a-hero', 'party', { actions: [strike], actionPriority: [strike.id] });
    const counter = actor('z-counter', 'enemy', {
      tags: ['base:counterattacker'],
      evasion: { chance: 1, guaranteed: 0 },
      energy: {},
      actions: [counterAction],
      actionPriority: [counterAction.id],
    });
    const result = advanceCombat(createCombatState('free-counter', [hero, counter], 2), 0);
    expect(
      result.log.some(
        (entry) => entry.actorId === counter.id && entry.actionId === counterAction.id,
      ),
    ).toBe(true);
  });

  it('handles healing, support, empty targets, blocked phase attacks, and non-damaging actions', () => {
    const heal: CombatAction = {
      id: 'base:heal',
      name: 'Heal',
      kind: 'heal',
      target: 'lowest_ally_hp',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 15,
    };
    const guard: CombatAction = {
      id: 'base:guard',
      name: 'Guard',
      kind: 'guard',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const phaseStrike = { ...strike, id: 'base:phase-strike' };
    const healed = advanceCombat(
      createCombatState(
        'heal',
        [
          actor('a-healer', 'party', { actions: [heal], actionPriority: [heal.id] }),
          actor('b-ally', 'party', { hp: { current: 10, maximum: 100 }, actions: [] }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(healed.actors.find((entry) => entry.id === 'b-ally')?.hp.current).toBe(25);

    const nonDamaging = advanceCombat(
      createCombatState(
        'guard',
        [
          actor('a-hero', 'party', { actions: [guard], actionPriority: [guard.id] }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(nonDamaging.log.find((entry) => entry.actorId === 'a-hero')?.message).toContain(
      'executa Guard',
    );

    const phased = advanceCombat(
      createCombatState(
        'phased',
        [
          actor('a-hero', 'party', { actions: [phaseStrike], actionPriority: [phaseStrike.id] }),
          actor('z-ghost', 'enemy', { tags: ['base:ethereal'], actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(phased.log.find((entry) => entry.actorId === 'a-hero')?.blocked).toBe(true);

    const allyOnly: CombatAction = { ...guard, id: 'base:ally-only', target: 'ally' };
    const noTarget = advanceCombat(
      createCombatState(
        'no-target',
        [
          actor('a-hero', 'party', { actions: [allyOnly], actionPriority: [allyOnly.id] }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(noTarget.log[0]?.kind).toBe('action_skipped');
  });

  it('applies environmental regeneration, time-of-day action cadence, and fast movement tags', () => {
    const actorWithEnvironment = actor('a-hero', 'party', {
      tags: ['base:plant', 'base:nocturnal', 'base:fast'],
      hp: { current: 50, maximum: 100 },
      actions: [],
    });
    const initial = createCombatState(
      'environment',
      [actorWithEnvironment, actor('z-enemy', 'enemy', { actions: [] })],
      1,
      {
        condition: 'fertile',
        timeOfDay: 'night',
      },
    );
    const result = advanceCombat(initial, 0);
    const saved = result.actors.find((entry) => entry.id === 'a-hero');
    expect(saved?.hp.current).toBe(51);
    expect(saved?.nextEventAt).toBe(600);
    expect(result.log[0]?.effectsApplied).toContain('regeneration:1');
  });

  it('interacts with all player-selectable target modes and ends after a side is defeated', () => {
    const selfGuard: CombatAction = {
      id: 'base:self',
      name: 'Self',
      kind: 'guard',
      target: 'self',
      intervalMs: 1,
      accuracy: 1,
    };
    const allyHeal: CombatAction = {
      id: 'base:ally',
      name: 'Ally',
      kind: 'heal',
      target: 'ally',
      intervalMs: 1,
      accuracy: 1,
      healing: 5,
    };
    const lowestEnemy: CombatAction = {
      ...strike,
      id: 'base:lowest-enemy',
      target: 'lowest_enemy_hp',
      damage: { ...strike.damage!, amount: 10_000 },
    };
    const first = advanceCombat(
      createCombatState(
        'self',
        [
          actor('a-hero', 'party', { actions: [selfGuard], actionPriority: [selfGuard.id] }),
          actor('b-ally', 'party', {
            actions: [allyHeal],
            actionPriority: [allyHeal.id],
            hp: { current: 1, maximum: 100 },
          }),
          actor('z-enemy', 'enemy', { actions: [lowestEnemy], actionPriority: [lowestEnemy.id] }),
        ],
        1,
      ),
      0,
    );
    expect(
      first.log.some((entry) => entry.actorId === 'a-hero' && entry.targetId === 'a-hero'),
    ).toBe(true);
    expect(
      first.log.some((entry) => entry.actorId === 'b-ally' && entry.targetId === 'a-hero'),
    ).toBe(true);
    expect(first.winner).toBeUndefined();

    const finisher = advanceCombat(
      createCombatState(
        'finisher',
        [
          actor('a-hero', 'party', { actions: [strike], actionPriority: [strike.id] }),
          actor('z-enemy', 'enemy', { hp: { current: 1, maximum: 100 }, actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(finisher.winner).toBe('party');
    expect(finisher.log.at(-1)?.killed).toBe(true);
  });

  it('runs mod-provided tag rules through the same combat event pipeline', () => {
    const modTags = loadTagRegistry([
      {
        id: 'mod:empowered',
        category: 'affinity',
        name: 'Empowered',
        description: '',
        origin: 'mod:combat-pack',
        activationConditions: [],
        eventsObserved: ['attack.outgoing'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'damage-boost',
            event: 'attack.outgoing',
            conditions: [],
            interactionId: 'mod:damage-boost',
            potency: 1,
            priority: 10,
            effect: { type: 'damage_multiplier', value: 2 },
          },
        ],
      },
      {
        id: 'mod:nonbias',
        category: 'behavior',
        name: 'Non Bias',
        description: '',
        origin: 'mod:combat-pack',
        activationConditions: [],
        eventsObserved: ['action.select'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'other-action-rule',
            event: 'action.select',
            conditions: [],
            interactionId: 'mod:other-action-rule',
            potency: 1,
            priority: 1,
            effect: { type: 'hazard_awareness' },
          },
        ],
      },
    ]);
    const amplified = actor('a-mod-hero', 'party', { tags: ['mod:empowered', 'mod:nonbias'] });
    const result = advanceCombat(
      createCombatState('mod-tags', [amplified, actor('z-target', 'enemy')], 7, {}, modTags),
      0,
    );
    expect(result.log[0]).toMatchObject({
      damageInitial: 40,
      damageFinal: 80,
      tagInteractions: [
        expect.objectContaining({ tagId: 'mod:empowered', ruleId: 'damage-boost' }),
      ],
    });
  });

  it('creates a combat-contract summon, counts living auxiliaries, and resumes deterministically', () => {
    const summonAction: CombatAction = {
      id: 'base:call-wisp',
      name: 'Call Wisp',
      kind: 'summon',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      summon: {
        id: 'core:rift-wisp',
        name: 'Rift Wisp',
        speciesId: 'core:rift-wisp',
        tags: ['base:ethereal'],
        attributes: {
          vigor: 2,
          resistance: 1,
          speed: 20,
          dexterity: 8,
          precision: 12,
          strength: 3,
        },
        hp: { current: 20, maximum: 20 },
        tenacity: { current: 0, maximum: 0 },
        energy: {},
        damage: {
          amount: 8,
          channel: 'magical',
          element: 'arcane',
          properties: ['spiritual'],
          origin: { kind: 'ability', id: 'core:rift-wisp-bolt' },
        },
        intervalMs: 500,
        accuracy: 1,
        mitigation: { physical: 0, magical: 0 },
        positionOffset: { x: 0, y: 1 },
      },
    };
    const actors = [
      actor('a-summoner', 'enemy', {
        tags: ['base:summoner'],
        actions: [strike, summonAction],
        actionPriority: [strike.id, summonAction.id],
      }),
      actor('z-target', 'party', { actions: [], hp: { current: 200, maximum: 200 } }),
    ];
    const complete = advanceCombat(createCombatState('summons', actors, 12), 1_000);
    const resumed = advanceCombat(
      advanceCombat(createCombatState('summons', actors, 12), 500),
      1_000,
    );
    const wisp = complete.actors.find((candidate) => candidate.speciesId === 'core:rift-wisp');

    expect(resumed).toEqual(complete);
    expect(wisp).toMatchObject({
      side: 'enemy',
      summonedBy: 'a-summoner',
      state: 'alive',
      massKg: 70,
    });
    expect(complete.log.filter((entry) => entry.actionId === summonAction.id)).toHaveLength(1);
    expect(complete.log.some((entry) => entry.actorId === wisp?.id)).toBe(true);

    const physicalSummonAction: CombatAction = {
      ...summonAction,
      id: 'base:call-iron-wisp',
      summon: {
        ...summonAction.summon!,
        id: 'core:iron-wisp',
        massKg: 42,
        heightMeters: 2.3,
        damage: {
          ...summonAction.summon!.damage,
          channel: 'physical',
          subtype: 'crushing',
          attributeScaling: { attribute: 'strength', perPoint: 1, baseValue: 0 },
        },
      },
    };
    const physicalResult = advanceCombat(
      createCombatState(
        'physical-summon',
        [
          actor('summoner', 'party', {
            actions: [physicalSummonAction],
            actionPriority: [physicalSummonAction.id],
          }),
          actor('foe', 'enemy'),
        ],
        13,
      ),
      1_000,
    );
    expect(
      physicalResult.actors.find((candidate) => candidate.summonedBy === 'summoner'),
    ).toMatchObject({ massKg: 42, heightMeters: 2.3 });
    expect(
      physicalResult.actors.find((candidate) => candidate.summonedBy === 'summoner')?.actions[0]
        ?.damage?.attributeScaling,
    ).toEqual({ attribute: 'strength', perPoint: 1, baseValue: 0 });
    expect(
      physicalResult.actors.find((candidate) => candidate.summonedBy === 'summoner')?.actions[0]
        ?.kind,
    ).toBe('attack');
  });

  it('can summon an identity and attribute-scaled copy of its actor', () => {
    const cloneAction: CombatAction = {
      id: 'race:kong-wire-clones',
      name: 'Clones de Fio',
      kind: 'summon',
      target: 'self',
      intervalMs: 3_700,
      cooldownMs: 2_000,
      accuracy: 1,
      summon: {
        id: 'race:kong-wire-clone',
        name: 'Clone',
        speciesId: 'race:kong-wire-clone',
        tags: ['race:kong-hair-clone'],
        inheritActor: {
          identity: true,
          tags: true,
          attributes: { multiplier: 0.1 },
        },
        attributes: {
          vigor: 1,
          resistance: 0,
          speed: 1,
          dexterity: 0,
          precision: 0,
          strength: 0,
        },
        hp: { current: 1, maximum: 1 },
        tenacity: { current: 0, maximum: 0 },
        energy: {},
        damage: {
          amount: 0,
          channel: 'physical',
          properties: ['racial', 'clone'],
          origin: { kind: 'race', id: 'kong' },
          attributeScaling: { attribute: 'strength', perPoint: 1, baseValue: 0 },
        },
        intervalMs: 10_000,
        accuracy: 1,
        mitigation: { physical: 0, magical: 0 },
        positionOffset: { x: 0, y: 1 },
      },
    };
    const source = actor('a-kong', 'party', {
      name: 'Kong',
      speciesId: 'kong',
      tags: ['race:kong-illumination'],
      massKg: 96,
      heightMeters: 2.15,
      attributes: {
        vigor: 51,
        resistance: 29,
        speed: 37,
        dexterity: 22,
        precision: 18,
        strength: 43,
      },
      actions: [cloneAction, { ...strike, intervalMs: 3_700, cooldownMs: 0 }],
      actionPriority: [cloneAction.id, strike.id],
      policy: {
        id: 'test:kong-clone-priority',
        rules: [{ actionId: cloneAction.id, priority: 100, conditions: [] }],
      },
    });
    const targetClone: CombatAction = {
      ...strike,
      id: 'test:hit-clone-with-zero-damage',
      requirements: [{ path: 'target.tags', operator: 'includes', value: 'race:kong-hair-clone' }],
      damage: { ...strike.damage!, amount: 0 },
    };
    const enemy = actor('z-target', 'enemy', {
      hp: { current: 10_000, maximum: 10_000 },
      actions: [targetClone],
      actionPriority: [targetClone.id],
    });
    const content = loadOfficialContent();
    const initial = createCombatState('kong-identity-clone', [source, enemy], 13, {}, [
      ...content.enemyTags.values(),
    ]);
    const complete = advanceCombat(initial, 2_500);
    const resumed = advanceCombat(
      advanceCombat(
        createCombatState('kong-identity-clone', [source, enemy], 13, {}, [
          ...content.enemyTags.values(),
        ]),
        1_250,
      ),
      2_500,
    );
    const clones = complete.actors.filter(
      ({ summonedByActionId }) => summonedByActionId === cloneAction.id,
    );
    const clone = clones[0];

    expect(resumed).toEqual(complete);
    expect(clones).toHaveLength(2);
    expect(clones.every(({ state }) => state === 'dead')).toBe(true);
    expect(clone).toMatchObject({
      name: 'Kong',
      speciesId: 'kong',
      tags: expect.arrayContaining(['race:kong-illumination', 'race:kong-hair-clone']),
      attributes: { vigor: 5, resistance: 2, speed: 3, dexterity: 2, precision: 1, strength: 4 },
      hp: { current: 0, maximum: 1 },
      summonedBy: source.id,
      massKg: 96,
      heightMeters: 2.15,
    });
    expect(clone?.actions[0]?.damage?.attributeScaling).toEqual({
      attribute: 'strength',
      perPoint: 1,
      baseValue: 0,
    });
    expect(complete.log).toContainEqual(
      expect.objectContaining({
        actorId: enemy.id,
        targetId: clone?.id,
        hit: true,
        damageFinal: 0,
        killed: true,
        effectsApplied: expect.arrayContaining([`despawned:${clone?.id}`]),
      }),
    );
    expect(complete.actors.find(({ id }) => id === source.id)?.actionCooldowns).toEqual({
      [cloneAction.id]: 4_000,
    });
  });

  it('mounts a summoned vehicle and applies its speed and flight to the rider', () => {
    const mountAction: CombatAction = {
      id: 'race:kong-cloud-step',
      name: 'Passo das Nuvens',
      kind: 'mount',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      mount: {
        id: 'race:kong-nimbus',
        name: 'Nimbus',
        speciesId: 'nimbus',
        tags: ['base:flying'],
        riderTags: ['base:flying'],
        speedMultiplier: 4,
      },
    };
    const summonObserver = reactionTag('test:nimbus-summon-observer', [
      reactionRule(
        'test:nimbus-summon-blessing',
        'summon',
        'on_self_effect',
        { id: 'core:blessing', category: 'buff', potency: 1, counter: 2 },
        [],
      ),
    ]);
    const tagRegistry = loadTagRegistry([...BASE_ENEMY_TAGS, summonObserver]);
    const state = createCombatState(
      'cloud-step',
      [
        actor('rider', 'party', {
          tags: [summonObserver.id],
          actions: [mountAction],
          actionPriority: [mountAction.id],
        }),
        actor('enemy', 'enemy', { nextEventAt: 100_000 }),
      ],
      31,
      {},
      tagRegistry,
    );

    const mounted = advanceCombat(state, 1);
    const rider = mounted.actors.find(({ id }) => id === 'rider');
    expect(rider).toMatchObject({
      mount: {
        id: 'race:kong-nimbus',
        name: 'Nimbus',
        speciesId: 'nimbus',
        tags: ['base:flying'],
        speed: 40,
        speedMultiplier: 4,
      },
      tags: expect.arrayContaining(['base:flying']),
      nextEventAt: 250,
    });
    expect(rider?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:blessing', counter: 2 })]),
    );
    expect(mounted.log[0]).toMatchObject({
      kind: 'summon',
      actionId: 'race:kong-cloud-step',
      effectsApplied: expect.arrayContaining(['summoned:race:kong-nimbus', 'rider:core:blessing']),
    });

    const afterMounting = advanceCombat(mounted, 250);
    expect(
      afterMounting.log.filter(({ actionId }) => actionId === 'race:kong-cloud-step'),
    ).toHaveLength(1);
  });

  it('rejects mounted combatants with malformed mount tags', () => {
    expect(() =>
      createCombatState(
        'invalid-mount',
        [
          actor('rider', 'party', {
            mount: {
              id: 'race:kong-nimbus',
              name: 'Nimbus',
              speciesId: 'nimbus',
              tags: [' '],
              riderTags: [],
              speedMultiplier: 4,
              speed: 40,
            },
          }),
          actor('enemy', 'enemy'),
        ],
        1,
      ),
    ).toThrow('Combat actor rider has an invalid mount.');
  });

  it('rejects a mount whose initial speed exceeds the safe integer range', () => {
    const mountAction: CombatAction = {
      id: 'test:unsafe-mount-speed',
      name: 'Unsafe mount',
      kind: 'mount',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      mount: {
        id: 'test:unsafe-mount',
        name: 'Unsafe mount',
        speciesId: 'mount',
        tags: [],
        riderTags: [],
        speedMultiplier: Number.MAX_VALUE,
      },
    };
    const state = createCombatState(
      'unsafe-mount-speed',
      [
        actor('rider', 'party', { actions: [mountAction], actionPriority: [mountAction.id] }),
        actor('enemy', 'enemy', { nextEventAt: 100_000 }),
      ],
      1,
    );

    expect(() => advanceCombat(state, 1)).toThrow(
      'Combat mount test:unsafe-mount has an unsafe Speed.',
    );
  });

  it('rejects unsafe mounted speed recalculation after an action', () => {
    const state = createCombatState(
      'unsafe-mounted-speed-update',
      [
        actor('rider', 'party', {
          mount: {
            id: 'test:unsafe-mount',
            name: 'Unsafe mount',
            speciesId: 'mount',
            tags: [],
            riderTags: [],
            speedMultiplier: Number.MAX_VALUE,
            speed: 1,
          },
        }),
        actor('enemy', 'enemy', { nextEventAt: 100_000 }),
      ],
      1,
    );

    expect(() => advanceCombat(state, 1)).toThrow(
      'Combat actor rider has an unsafe mounted Speed.',
    );
  });

  it('resolves equal-time actors with declared last combat order after ordinary actors', () => {
    const state = createCombatState(
      'last-combat-order',
      [actor('a-kong', 'party', { combatOrder: 'last' }), actor('z-enemy', 'enemy')],
      9,
    );

    const result = advanceCombat(state, 1);

    expect(result.log.slice(0, 2).map(({ actorId }) => actorId)).toEqual(['z-enemy', 'a-kong']);
  });

  it('suppresses the Kong Elixir against weaker opponents and allows it against stronger attributes', () => {
    const kongRace = loadOfficialContent().races.get('kong')!;
    const elixir = kongRace.combatTag!;
    const tagRegistry = loadTagRegistry([...BASE_ENEMY_TAGS, elixir]);
    const hit = (id: string): CombatAction => ({
      ...strike,
      id,
      name: id,
      damage: {
        ...strike.damage!,
        amount: 1,
        origin: { kind: 'ability', id },
      },
    });
    const kongStrike = hit('test:kong-elixir-strike');
    const enemyStrike = hit('test:opponent-strike');
    const physical = {
      vigor: 20,
      resistance: 20,
      speed: 10,
      dexterity: 20,
      precision: 20,
      strength: 20,
    };
    const kong = actor('a-kong', 'party', {
      level: 20,
      tags: [elixir.id],
      attributes: physical,
      actions: [kongStrike],
      actionPriority: [kongStrike.id],
      combatOrder: 'last',
    });
    const target = (id: string, strength: number) =>
      actor(id, 'enemy', {
        level: 1,
        attributes: {
          vigor: 1,
          resistance: 1,
          speed: 1,
          dexterity: 1,
          precision: 1,
          strength,
        },
        actions: [enemyStrike],
        actionPriority: [enemyStrike.id],
      });

    const weakResult = advanceCombat(
      createCombatState('kong-elixir-vs-weaker', [kong, target('z-weak', 1)], 1, {}, tagRegistry),
      1,
    );
    const weakKong = weakResult.actors.find(({ id }) => id === kong.id)!;
    expect(weakKong.effects.map(({ id }) => id)).not.toEqual(
      expect.arrayContaining(['core:haste', 'core:charge', 'core:protection']),
    );

    const strongResult = advanceCombat(
      createCombatState(
        'kong-elixir-vs-stronger-attribute',
        [kong, target('z-stronger-attribute', 21)],
        1,
        {},
        tagRegistry,
      ),
      1,
    );
    const strongKong = strongResult.actors.find(({ id }) => id === kong.id)!;
    expect(strongKong.effects.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['core:haste', 'core:charge']),
    );
    expect(
      strongResult.log.some(
        ({ targetId, effectsApplied }) =>
          targetId === kong.id && effectsApplied.includes('core:protection'),
      ),
    ).toBe(true);
  });

  it('requires a non-weaker opponent before spending the Kong Elixir blessing', () => {
    const kongRace = loadOfficialContent().races.get('kong')!;
    const blessing = kongRace.combatActions!.find(
      ({ id }) => id === 'race:kong-golden-elixir-blessing',
    )!;
    const tagRegistry = loadTagRegistry([...BASE_ENEMY_TAGS, kongRace.combatTag!]);
    const enemyStrike: CombatAction = {
      ...strike,
      id: 'test:blessing-opponent-strike',
      damage: {
        ...strike.damage!,
        amount: 1,
        origin: { kind: 'ability', id: 'test:blessing-opponent-strike' },
      },
    };
    const kong = actor('a-kong', 'party', {
      level: 20,
      attributes: {
        vigor: 10,
        resistance: 10,
        speed: 10,
        dexterity: 10,
        precision: 10,
        strength: 10,
      },
      actions: [blessing],
      actionPriority: [blessing.id],
      tags: [kongRace.combatTag!.id],
      racialPreferences: { kongJadeWrathMode: 'jade-wrath' },
      effects: [{ id: 'core:charge', category: 'buff', potency: 4, counter: 99 }],
    });
    const target = (id: string, strength: number) =>
      actor(id, 'enemy', {
        level: 1,
        attributes: {
          vigor: 1,
          resistance: 1,
          speed: 1,
          dexterity: 1,
          precision: 1,
          strength,
        },
        actions: [enemyStrike],
        actionPriority: [enemyStrike.id],
      });

    const weakResult = advanceCombat(
      createCombatState('kong-blessing-vs-weaker', [kong, target('z-weak', 1)], 1, {}, tagRegistry),
      1,
    );
    expect(weakResult.actors.find(({ id }) => id === kong.id)?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge', potency: 4 })]),
    );
    expect(weakResult.log.some(({ actionId }) => actionId === blessing.id)).toBe(false);

    const strongResult = advanceCombat(
      createCombatState(
        'kong-blessing-vs-stronger-attribute',
        [kong, target('z-strong', 21)],
        1,
        {},
        tagRegistry,
      ),
      1,
    );
    const blessedKong = strongResult.actors.find(({ id }) => id === kong.id)!;
    expect(blessedKong.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:blessing', potency: 4 })]),
    );
    expect(blessedKong.effects.some(({ id }) => id === 'core:charge')).toBe(false);
  });

  it('swaps positions with a marked ally and consumes the declared status cost', () => {
    const swap: CombatAction = {
      id: 'race:kong-clone-swap',
      name: 'Troca com o clone',
      kind: 'move',
      target: 'ally',
      intervalMs: 1_000,
      accuracy: 1,
      requirements: [{ path: 'target.tags', operator: 'includes', value: 'race:kong-hair-clone' }],
      statusCost: { statusId: 'core:charge', amount: 6 },
      movement: { kind: 'swap', distance: 0 },
    };
    const kong = actor('a-kong', 'party', {
      actions: [swap],
      actionPriority: [swap.id],
      effects: [{ id: 'core:charge', category: 'buff', potency: 6, counter: 1 }],
      position: { x: 1, y: 2 },
    });
    const clone = actor('b-clone', 'party', {
      tags: ['race:kong-hair-clone'],
      actions: [],
      actionPriority: [],
      position: { x: -3, y: 8 },
      nextEventAt: 10_000,
    });

    const content = loadOfficialContent();
    const result = advanceCombat(
      createCombatState(
        'kong-clone-position-swap',
        [kong, clone, actor('z-enemy', 'enemy')],
        14,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === kong.id)).toMatchObject({
      position: clone.position,
      movementState: 'swapped',
      effects: [],
    });
    expect(result.actors.find(({ id }) => id === clone.id)).toMatchObject({
      position: kong.position,
      movementState: 'swapped',
    });
    expect(result.log[0]).toMatchObject({
      actionId: swap.id,
      targetId: clone.id,
      effectsApplied: expect.arrayContaining(['movement:swap:0', 'charge-consumed:core:charge']),
    });
  });

  it('keeps a hair clone when an incoming attack misses', () => {
    const content = loadOfficialContent();
    const missedAttack: CombatAction = {
      ...strike,
      id: 'test:miss-clone',
      accuracy: 0,
      requirements: [{ path: 'target.tags', operator: 'includes', value: 'race:kong-hair-clone' }],
    };
    const clone = actor('a-clone', 'party', {
      tags: ['race:kong-hair-clone'],
      actions: [],
      actionPriority: [],
      hp: { current: 1, maximum: 1 },
    });
    const attacker = actor('z-attacker', 'enemy', {
      actions: [missedAttack],
      actionPriority: [missedAttack.id],
    });
    const result = advanceCombat(
      createCombatState('kong-clone-missed-attack', [clone, attacker], 15, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.log.find(({ actionId }) => actionId === missedAttack.id)).toMatchObject({
      hit: false,
      targetId: clone.id,
    });
    expect(result.actors.find(({ id }) => id === clone.id)).toMatchObject({
      state: 'alive',
      hp: { current: 1, maximum: 1 },
    });
  });

  it('rejects missing summon profiles and summon profiles attached to other action kinds', () => {
    const missingProfile = { ...strike, kind: 'summon' as const };
    const mismatchedProfile = {
      ...strike,
      summon: {
        id: 'core:broken',
      },
    } as unknown as CombatAction;
    expect(() =>
      createCombatState(
        'bad-summon',
        [actor('hero', 'party', { actions: [missingProfile] }), actor('foe', 'enemy')],
        1,
      ),
    ).toThrow('Combat actor hero has an invalid summon action.');
    expect(() =>
      createCombatState(
        'bad-summon-kind',
        [actor('hero', 'party', { actions: [mismatchedProfile] }), actor('foe', 'enemy')],
        1,
      ),
    ).toThrow('Combat actor hero has an invalid summon action.');
  });

  it('burrows from self movement and blocks ordinary attacks until revealed or countered', () => {
    const burrow = actor('burrower', 'enemy', {
      tags: ['base:burrowing'],
      actions: [
        {
          id: 'base:burrow',
          name: 'Burrow',
          kind: 'move',
          target: 'self',
          intervalMs: 1_000,
          accuracy: 1,
          movement: { kind: 'burrow', distance: 0 },
        },
      ],
      actionPriority: ['base:burrow'],
    });
    const burrowed = advanceCombat(
      createCombatState('burrow', [actor('hero', 'party'), burrow], 3),
      1,
    );
    expect(burrowed.actors.find((entry) => entry.id === 'burrower')?.movementState).toBe(
      'burrowed',
    );

    const blocked = advanceCombat(
      createCombatState(
        'burrow-gate',
        [
          actor('hero', 'party'),
          actor('hidden', 'enemy', { tags: ['base:burrowing'], movementState: 'burrowed' }),
        ],
        4,
      ),
      1,
    );
    expect(blocked.log.find((entry) => entry.actorId === 'hero')?.blocked).toBe(true);

    const countered = advanceCombat(
      createCombatState(
        'burrow-counter',
        [
          actor('earth-sensor', 'party', { tags: ['base:subterranean'] }),
          actor('hidden', 'enemy', { tags: ['base:burrowing'], movementState: 'burrowed' }),
        ],
        5,
      ),
      1,
    );
    expect(countered.log.find((entry) => entry.actorId === 'earth-sensor')?.blocked).toBe(false);
    expect(countered.actors.find((entry) => entry.id === 'hidden')?.revealed).toBe(true);
  });

  it('lets a burrowed creature emerge through its configured movement action', () => {
    const emerge = actor('burrower', 'enemy', {
      movementState: 'burrowed',
      actions: [
        {
          id: 'base:emerge',
          name: 'Emerge',
          kind: 'move',
          target: 'self',
          intervalMs: 1_000,
          accuracy: 1,
          movement: { kind: 'emerge', distance: 0 },
        },
      ],
      actionPriority: ['base:emerge'],
    });
    const result = advanceCombat(
      createCombatState('emerge', [actor('hero', 'party'), emerge], 6),
      1,
    );
    expect(result.actors.find((entry) => entry.id === 'burrower')?.movementState).toBe('pursuing');
  });

  it('does not replace an equal on-hit effect already carried by the attacker', () => {
    const reactiveTag = loadTagRegistry([
      {
        id: 'mod:reactive-ward',
        category: 'behavior',
        name: 'Reactive Ward',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['damage.received'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'ward-on-hit',
            event: 'damage.received',
            conditions: [],
            interactionId: 'mod:ward-on-hit',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_hit_effect',
              value: { id: 'mod:ward', category: 'buff', potency: 1, counter: 1 },
            },
          },
        ],
      },
    ]);
    const ward: NonNullable<CombatActor['effects'][number]> = {
      id: 'mod:ward',
      category: 'buff',
      potency: 1,
      counter: 1,
    };
    const result = advanceCombat(
      createCombatState(
        'existing-reactive-ward',
        [
          actor('a-hero', 'party', { effects: [ward] }),
          actor('z-defender', 'enemy', { tags: ['mod:reactive-ward'] }),
        ],
        2,
        {},
        reactiveTag,
      ),
      0,
    );
    const hit = result.log.find((entry) => entry.actorId === 'a-hero');
    expect(hit?.effectsApplied).not.toContain('a-hero:mod:ward');
    expect(result.actors.find((entry) => entry.id === 'a-hero')?.effects).toHaveLength(1);
  });

  it('initializes and returns a finished combat when only one side has living actors', () => {
    const finished = createCombatState(
      'already-finished',
      [
        actor('a-dead', 'party', { hp: { current: 0, maximum: 100 }, actions: [] }),
        actor('z-alive', 'enemy', { actions: [] }),
      ],
      4,
    );
    expect(finished.winner).toBe('enemy');
    expect(advanceCombat(finished, 1000)).toEqual(finished);
  });

  it('lets tracking reveal camouflage and lets fast hunters acquire fleeing targets', () => {
    const revealed = advanceCombat(
      createCombatState(
        'reveal',
        [
          actor('a-tracker', 'party', { tags: ['base:beast'] }),
          actor('z-camouflaged', 'enemy', { tags: ['base:camouflaged', 'base:beast'] }),
        ],
        8,
      ),
      0,
    );
    expect(revealed.log.find((entry) => entry.actorId === 'a-tracker')).toMatchObject({
      hit: true,
      blocked: false,
    });
    expect(revealed.actors.find((entry) => entry.id === 'z-camouflaged')?.revealed).toBe(true);

    const fastAction = { ...strike, id: 'base:fast-hunt' };
    const hunted = advanceCombat(
      createCombatState(
        'fleeing-target',
        [
          actor('a-fast', 'party', {
            tags: ['base:fast'],
            actions: [fastAction],
            actionPriority: [fastAction.id],
          }),
          actor('z-fleeing', 'enemy', { movementState: 'fleeing' }),
        ],
        9,
      ),
      0,
    );
    expect(hunted.log.find((entry) => entry.actorId === 'a-fast')?.targetId).toBe('z-fleeing');
  });

  it('ignores unrelated environmental tag operations without affecting the action', () => {
    const customTags = loadTagRegistry([
      ...BASE_ENEMY_TAGS,
      {
        id: 'mod:environment-policy',
        category: 'behavior',
        name: 'Environment Policy',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['environment.tick'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'policy',
            event: 'environment.tick',
            conditions: [],
            interactionId: 'mod:environment-policy',
            potency: 1,
            priority: 1,
            effect: { type: 'policy_bias', value: { actionKinds: ['attack'], bonus: 1 } },
          },
        ],
      },
    ]);
    const state = createCombatState(
      'ignored-environment',
      [
        actor('a-policy', 'party', { tags: ['mod:environment-policy'], actions: [] }),
        actor('z-idle', 'enemy', { actions: [] }),
      ],
      2,
      {},
      customTags,
    );
    expect(advanceCombat(state, 0).log[0]?.kind).toBe('action_skipped');
  });

  it('lets Chosen by Death act and move through declared spacetime fields', () => {
    const content = loadOfficialContent();
    const fieldMultipliers: EnemyTagDefinition = {
      id: 'mod:field-multipliers',
      category: 'movement',
      name: 'Field Multipliers',
      description: '',
      origin: 'mod:test',
      activationConditions: [],
      eventsObserved: ['environment.tick'],
      interactions: [],
      requirements: [],
      properties: [],
      modifiers: [
        {
          id: 'mod:field-multipliers:rule',
          event: 'environment.tick',
          conditions: [],
          interactionId: 'mod:field-multipliers',
          potency: 1,
          priority: 1,
          effect: {
            type: 'environment_modifier',
            value: { actionIntervalMultiplier: 2, movementDistanceMultiplier: 0.5 },
          },
        },
      ],
    };
    const tagRegistry = loadTagRegistry([...content.enemyTags.values(), fieldMultipliers]);
    const move: CombatAction = {
      id: 'test:advance',
      name: 'Advance',
      kind: 'move',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      movement: { kind: 'advance', distance: 2 },
    };
    const runMovement = (tags: string[], environment: CombatEnvironment) =>
      advanceCombat(
        createCombatState(
          `chosen-by-death-movement:${tags.length}`,
          [
            actor('a-traveler', 'party', {
              tags,
              actions: [move],
              actionPriority: [move.id],
            }),
            actor('z-obstacle', 'enemy', { actions: [], position: { x: 10, y: 0 } }),
          ],
          18,
          environment,
          tagRegistry,
        ),
        0,
      );

    const ordinary = runMovement([], { hazard: 'gravity-distortion' });
    const celestial = runMovement(['energy:unaffiliated-chosen-by-death'], {
      hazard: 'gravity-distortion',
    });
    const configuredMovement = runMovement([], {
      hazards: ['gravity-distortion'],
      movementDistanceMultiplier: 0.25,
    });
    const combinedMovement = runMovement(['mod:field-multipliers'], {
      hazard: 'gravity-distortion',
    });
    expect(ordinary.actors.find(({ id }) => id === 'a-traveler')?.position.x).toBe(1);
    expect(celestial.actors.find(({ id }) => id === 'a-traveler')?.position.x).toBe(2);
    expect(configuredMovement.actors.find(({ id }) => id === 'a-traveler')?.position.x).toBe(0.5);
    expect(combinedMovement.actors.find(({ id }) => id === 'a-traveler')?.position.x).toBe(0.5);

    const nextActionTime = (tags: string[], id: string, environment: CombatEnvironment) =>
      advanceCombat(
        createCombatState(
          id,
          [
            actor('a-waiter', 'party', { tags, actions: [] }),
            actor('z-waiter', 'enemy', { actions: [] }),
          ],
          19,
          environment,
          tagRegistry,
        ),
        0,
      ).actors.find(({ id }) => id === 'a-waiter')?.nextEventAt;

    expect(nextActionTime([], 'ordinary-time-field', { hazard: 'time-distortion' })).toBe(2_000);
    expect(
      nextActionTime(['mod:field-multipliers'], 'combined-time-field', {
        hazard: 'time-distortion',
      }),
    ).toBe(4_000);
    expect(
      nextActionTime(['energy:unaffiliated-chosen-by-death'], 'celestial-time-field', {
        hazard: 'time-distortion',
      }),
    ).toBe(1_000);
    expect(
      nextActionTime([], 'ordinary-time-stop', {
        hazards: ['time-stop'],
        actionIntervalMultiplier: 25,
      }),
    ).toBe(25_000);
    expect(
      nextActionTime(['energy:unaffiliated-chosen-by-death'], 'celestial-time-stop', {
        hazards: ['time-stop'],
        actionIntervalMultiplier: 25,
      }),
    ).toBe(1_000);
    expect(nextActionTime([], 'default-time-stop', { hazard: 'time-stop' })).toBe(100_000);
  });

  it('validates universal temporal and spatial environment multipliers', () => {
    const actors = [actor('a-player', 'party'), actor('z-enemy', 'enemy')];
    for (const actionIntervalMultiplier of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        createCombatState('invalid-time-field', actors, 20, { actionIntervalMultiplier }),
      ).toThrow('Combat action interval multiplier must be finite and positive.');
    }
    for (const movementDistanceMultiplier of [-0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        createCombatState('invalid-space-field', actors, 21, { movementDistanceMultiplier }),
      ).toThrow('Combat movement distance multiplier must be finite and non-negative.');
    }
  });

  it('covers targeting, policy, adaptive affinity, and optional state branches', () => {
    const tickActor = actor('a-tick-copy', 'party', {
      effects: [
        {
          id: 'base:explicit-expiry',
          category: 'buff',
          potency: 1,
          counter: 3,
          expiresAt: 500,
          tickDamage: { amount: 1, channel: 'true', properties: ['direct'] },
          tickIntervalMs: 10,
          nextTickAt: 5,
        },
        { id: 'base:no-expiry', category: 'buff', potency: 1, counter: 0 },
        {
          id: 'base:explicit-tick',
          category: 'dot',
          potency: 1,
          counter: 2,
          tickDamage: { amount: 1, channel: 'true' },
          tickIntervalMs: 10,
          nextTickAt: 20,
        },
      ],
    });
    const cloned = createCombatState(
      'optional-state',
      [tickActor, actor('z-idle', 'enemy', { actions: [] })],
      1,
    );
    expect(
      cloned.actors[0]?.effects.map((effect) => [effect.expiresAt, effect.nextTickAt]),
    ).toEqual([
      [500, 5],
      [1_000, undefined],
      [2_000, 20],
    ]);

    const lowest: CombatAction = {
      ...strike,
      id: 'base:lowest-tie',
      target: 'lowest_enemy_hp',
      damage: { ...strike.damage!, properties: [], amount: 1 },
    };
    const hunter = actor('a-lowest', 'party', {
      tags: ['base:caster'],
      actions: [lowest],
      actionPriority: [],
      policy: {
        id: 'base:conditional-lowest',
        rules: [
          {
            actionId: lowest.id,
            priority: 4,
            conditions: [{ path: 'actor.hpRatio', operator: 'gte', value: 0.5 }],
          },
        ],
      },
    });
    const tied = advanceCombat(
      createCombatState(
        'lowest-tie',
        [
          hunter,
          actor('b-ratio', 'enemy', { hp: { current: 50, maximum: 100 }, actions: [] }),
          actor('z-ratio', 'enemy', { hp: { current: 25, maximum: 50 }, actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(tied.log.find((entry) => entry.actorId === hunter.id)?.targetId).toBe('b-ratio');

    const noDamageGuard: CombatAction = {
      id: 'base:unarmed-intercept',
      name: 'Intercept',
      kind: 'guard',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const intercepted = advanceCombat(
      createCombatState(
        'support-intercept',
        [
          actor('a-scout', 'party', {
            actions: [noDamageGuard],
            actionPriority: [noDamageGuard.id],
            tags: ['base:caster'],
          }),
          actor('b-selected', 'enemy', { actions: [] }),
          actor('c-guardian', 'enemy', { tags: ['base:guardian'], actions: [] }),
        ],
        2,
      ),
      0,
    );
    expect(intercepted.log.find((entry) => entry.actorId === 'a-scout')?.targetId).toBe(
      'c-guardian',
    );

    const adaptiveMismatch = advanceCombat(
      createCombatState(
        'adaptive-mismatch',
        [
          actor('a-hero', 'party'),
          actor('z-adaptive', 'enemy', { tags: ['base:adaptive'], lastDamageChannel: 'magical' }),
        ],
        2,
      ),
      0,
    );
    expect(adaptiveMismatch.log.find((entry) => entry.actorId === 'a-hero')?.damageFinal).toBe(40);

    const lonelyHeal: CombatAction = {
      id: 'base:lonely-heal',
      name: 'Lonely Heal',
      kind: 'heal',
      target: 'ally',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const noAlly = advanceCombat(
      createCombatState(
        'missing-target',
        [
          actor('a-no-ally', 'party', { actions: [lonelyHeal], actionPriority: [] }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        4,
      ),
      0,
    );
    expect(noAlly.log.find((entry) => entry.actorId === 'a-no-ally')?.kind).toBe('action_skipped');

    const freeAction = { ...strike, id: 'base:free-focus', cost: { resource: 'focus', amount: 0 } };
    const freeCast = advanceCombat(
      createCombatState(
        'missing-resource',
        [
          actor('a-free', 'party', {
            actions: [freeAction],
            actionPriority: [freeAction.id],
            energy: {},
          }),
          actor('z-free-target', 'enemy', { actions: [] }),
        ],
        5,
      ),
      0,
    );
    expect(freeCast.log.find((entry) => entry.actorId === 'a-free')?.resourceChanges).toEqual([
      { actorId: 'a-free', resource: 'focus', before: 0, after: 0 },
    ]);

    const noHealValue: CombatAction = {
      id: 'base:no-heal-value',
      name: 'No Healing',
      kind: 'heal',
      target: 'lowest_ally_hp',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const healing = advanceCombat(
      createCombatState(
        'default-heal',
        [
          actor('a-no-heal-value', 'party', {
            actions: [noHealValue],
            actionPriority: [noHealValue.id],
          }),
          actor('b-injured', 'party', { hp: { current: 10, maximum: 100 }, actions: [] }),
          actor('z-heal-enemy', 'enemy', { actions: [] }),
        ],
        6,
      ),
      0,
    );
    expect(healing.actors.find((entry) => entry.id === 'b-injured')?.hp.current).toBe(10);
  });

  it('executes declarative counterplay, reactive effects, and default death-burst fields', () => {
    const extraTags = loadTagRegistry([
      ...BASE_ENEMY_TAGS,
      {
        id: 'mod:value-gate',
        category: 'anatomy',
        name: 'Value Gate',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['targeting.check'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'value-gate',
            event: 'targeting.check',
            conditions: [],
            interactionId: 'mod:value-gate',
            potency: 1,
            priority: 1,
            effect: { type: 'target_gate', value: { requiredProperties: ['spiritual'] } },
          },
        ],
      },
      {
        id: 'mod:scalar-gate',
        category: 'anatomy',
        name: 'Scalar Gate',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['targeting.check'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'scalar-gate',
            event: 'targeting.check',
            conditions: [],
            interactionId: 'mod:scalar-gate',
            potency: 1,
            priority: 1,
            effect: { type: 'target_gate', value: 'ignored' },
          },
        ],
      },
      {
        id: 'mod:path-affinity',
        category: 'affinity',
        name: 'Path Affinity',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['damage.incoming'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'path-relation',
            event: 'damage.incoming',
            conditions: [],
            interactionId: 'mod:path-affinity',
            potency: 1,
            priority: 1,
            effect: {
              type: 'elemental_relation',
              value: 1,
              affinityPath: 'defender.affinityElement',
              oppositesPath: 'environment.elementOpposites',
              sameElement: 1.5,
              oppositeElement: 0.5,
            },
          },
        ],
      },
      {
        id: 'mod:path-affinity-array',
        category: 'affinity',
        name: 'Path Affinity Array',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['damage.incoming'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'path-relation-array',
            event: 'damage.incoming',
            conditions: [],
            interactionId: 'mod:path-affinity-array',
            potency: 1,
            priority: 1,
            effect: {
              type: 'elemental_relation',
              value: 1,
              affinityPath: 'defender.affinityElements',
              oppositesPath: 'environment.elementOpposites',
              sameElement: 1.5,
              oppositeElement: 0.5,
            },
          },
        ],
      },
      {
        id: 'mod:energy-immunity',
        category: 'affinity',
        name: 'Energy Immunity',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['status.incoming'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'energy-immunity',
            event: 'status.incoming',
            conditions: [],
            interactionId: 'mod:energy-immunity',
            potency: 1,
            priority: 1,
            effect: { type: 'status_immunity', value: 'energy' },
          },
        ],
      },
      {
        id: 'mod:zero-vampirism',
        category: 'behavior',
        name: 'Dry Vampirism',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['damage.dealt'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'zero-vampirism',
            event: 'damage.dealt',
            conditions: [],
            interactionId: 'mod:zero-vampirism',
            potency: 1,
            priority: 1,
            effect: { type: 'vampirism', value: 0 },
          },
        ],
      },
      {
        id: 'mod:negative-corrosion',
        category: 'affinity',
        name: 'Negative Corrosion',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['damage.received'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'negative-corrosion',
            event: 'damage.received',
            conditions: [],
            interactionId: 'mod:negative-corrosion',
            potency: 1,
            priority: 1,
            effect: { type: 'corrode_armor', value: -1 },
          },
        ],
      },
      {
        id: 'mod:no-radius-burst',
        category: 'behavior',
        name: 'No Radius Burst',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['combat.death'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'default-burst',
            event: 'combat.death',
            conditions: [],
            interactionId: 'mod:no-radius-burst',
            potency: 1,
            priority: 1,
            effect: { type: 'death_burst', value: { amount: 5, channel: 'true' } },
          },
        ],
      },
    ]);

    const gateAction = { ...strike, id: 'base:gate-test' };
    const gated = advanceCombat(
      createCombatState(
        'gate-values',
        [
          actor('a-gate-attacker', 'party', {
            actions: [gateAction],
            actionPriority: [gateAction.id],
          }),
          actor('z-gated', 'enemy', { tags: ['mod:value-gate', 'mod:scalar-gate'], actions: [] }),
        ],
        8,
        {},
        extraTags,
      ),
      0,
    );
    expect(gated.log.find((entry) => entry.actorId === 'a-gate-attacker')?.blocked).toBe(true);

    const water = {
      ...strike,
      id: 'base:water-path',
      damage: { ...strike.damage!, channel: 'magical' as const, element: 'water' },
    };
    const affinity = advanceCombat(
      createCombatState(
        'path-affinity',
        [
          actor('a-water', 'party', { actions: [water], actionPriority: [water.id] }),
          actor('z-fire', 'enemy', {
            tags: ['mod:path-affinity'],
            affinityElement: 'fire',
            actions: [],
          }),
        ],
        9,
        { elementOpposites: { fire: ['water'] } },
        extraTags,
      ),
      0,
    );
    expect(affinity.log.find((entry) => entry.actorId === 'a-water')?.damageFinal).toBe(20);

    const noSelectedAffinity = advanceCombat(
      createCombatState(
        'no-selected-affinity',
        [
          actor('a-no-affinity', 'party', { actions: [water], actionPriority: [water.id] }),
          actor('z-unattuned', 'enemy', { tags: ['mod:path-affinity'], actions: [] }),
        ],
        9,
        { elementOpposites: { fire: ['water'] } },
        extraTags,
      ),
      0,
    );
    expect(
      noSelectedAffinity.log.find((entry) => entry.actorId === 'a-no-affinity')?.damageFinal,
    ).toBe(40);

    const affinityArrayPath = advanceCombat(
      createCombatState(
        'path-affinity-array',
        [
          actor('a-water-array', 'party', { actions: [water], actionPriority: [water.id] }),
          actor('z-fire-water-array', 'enemy', {
            tags: ['mod:path-affinity-array'],
            affinityElement: 'fire',
            affinityElements: ['fire', 'water'],
            actions: [],
          }),
        ],
        9,
        { elementOpposites: { fire: ['water'] } },
        extraTags,
      ),
      0,
    );
    expect(
      affinityArrayPath.log.find((entry) => entry.actorId === 'a-water-array')?.damageFinal,
    ).toBe(60);

    const multipleAffinities = advanceCombat(
      createCombatState(
        'multiple-path-affinities',
        [
          actor('a-water', 'party', { actions: [water], actionPriority: [water.id] }),
          actor('z-fire-water', 'enemy', {
            tags: ['mod:path-affinity'],
            affinityElement: 'fire',
            affinityElements: ['fire', 'water'],
            actions: [],
          }),
        ],
        9,
        { elementOpposites: { fire: ['water'] } },
        extraTags,
      ),
      0,
    );
    expect(multipleAffinities.log.find((entry) => entry.actorId === 'a-water')?.damageFinal).toBe(
      60,
    );

    const energyEffect: CombatAction = {
      ...strike,
      id: 'base:energy-status',
      effects: [
        {
          id: 'mod:energy-bind',
          category: 'control',
          potency: 1,
          counter: 2,
          source: { kind: 'effect', id: 'mod:energy-bolt' },
        },
      ],
    };
    const immune = advanceCombat(
      createCombatState(
        'effect-immunity',
        [
          actor('a-energy', 'party', {
            actions: [energyEffect],
            actionPriority: [energyEffect.id],
          }),
          actor('z-immune', 'enemy', { tags: ['mod:energy-immunity'], actions: [] }),
        ],
        10,
        {},
        extraTags,
      ),
      0,
    );
    expect(immune.actors.find((entry) => entry.id === 'z-immune')?.effects).toEqual([]);

    const vamp = advanceCombat(
      createCombatState(
        'zero-vamp',
        [
          actor('a-no-vamp', 'party', {
            tags: ['mod:zero-vampirism'],
            hp: { current: 10, maximum: 100 },
          }),
          actor('z-vamp-target', 'enemy', { actions: [] }),
        ],
        11,
        {},
        extraTags,
      ),
      0,
    );
    expect(vamp.actors.find((entry) => entry.id === 'a-no-vamp')?.hp.current).toBe(10);

    const corrosion = advanceCombat(
      createCombatState(
        'negative-corrosion',
        [
          actor('a-corrosion-attacker', 'party', { mitigation: { physical: 0.5, magical: 0.5 } }),
          actor('z-corrosive', 'enemy', { tags: ['mod:negative-corrosion'], actions: [] }),
        ],
        12,
        {},
        extraTags,
      ),
      0,
    );
    expect(
      corrosion.actors.find((entry) => entry.id === 'a-corrosion-attacker')?.mitigation,
    ).toEqual({ physical: 0.5, magical: 0.5 });

    const finisher = {
      ...strike,
      id: 'base:burst-finisher',
      damage: { ...strike.damage!, amount: 100 },
    };
    const burst = advanceCombat(
      createCombatState(
        'default-burst-payload',
        [
          actor('a-killer', 'party', { actions: [finisher], actionPriority: [finisher.id] }),
          actor('b-near-ally', 'party', { position: { x: 2, y: 0 }, actions: [] }),
          actor('c-burst', 'enemy', {
            tags: ['mod:no-radius-burst'],
            hp: { current: 1, maximum: 1 },
            position: { x: 1, y: 0 },
            actions: [],
          }),
          actor('z-far', 'enemy', { position: { x: 20, y: 20 }, actions: [] }),
        ],
        13,
        {},
        extraTags,
      ),
      0,
    );
    expect(
      burst.log.some(
        (entry) => entry.actionId === 'death-burst:c-burst' && entry.targetId === 'b-near-ally',
      ),
    ).toBe(true);
    expect(
      burst.log.some(
        (entry) => entry.actionId === 'death-burst:c-burst' && entry.targetId === 'z-far',
      ),
    ).toBe(false);
  });

  it('selects policy and movement actions from declarative conditions and preferred range', () => {
    const forbiddenMove: CombatAction = {
      id: 'base:move-forbidden',
      name: 'Move',
      kind: 'move',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
    };
    const retreat: CombatAction = {
      ...forbiddenMove,
      id: 'base:retreat',
      name: 'Retreat',
      movement: { kind: 'retreat', distance: 1 },
    };
    const advance: CombatAction = {
      ...forbiddenMove,
      id: 'base:advance',
      name: 'Advance',
      movement: { kind: 'advance', distance: 1 },
    };
    const conditions = [
      { path: 'target.side', operator: 'eq' as const, value: 'enemy' },
      { path: 'actor.side', operator: 'neq' as const, value: 'enemy' },
      { path: 'target.hp.current', operator: 'lt' as const, value: 200 },
      { path: 'target.hp.current', operator: 'lte' as const, value: 100 },
      { path: 'actor.attributes.speed', operator: 'gt' as const, value: 5 },
      { path: 'actor.attributes.speed', operator: 'gte' as const, value: 10 },
    ];
    const hero = actor('a-hero', 'party', {
      tags: ['base:caster'],
      actions: [forbiddenMove, retreat, advance, strike],
      actionPriority: [forbiddenMove.id, retreat.id, advance.id, strike.id],
      policy: {
        id: 'policy:movement',
        rules: [
          ...conditions.map((condition) => ({
            actionId: retreat.id,
            priority: 10,
            conditions: [condition],
          })),
          {
            actionId: retreat.id,
            priority: 99,
            conditions: [{ path: 'actor.missing.value', operator: 'eq' as const, value: true }],
          },
          {
            actionId: retreat.id,
            priority: 99,
            conditions: [{ path: 'actor.name', operator: 'eq' as const, value: 'not-hero' }],
          },
          {
            actionId: retreat.id,
            priority: 99,
            conditions: [{ path: 'actor.name', operator: 'neq' as const, value: 'a-hero' }],
          },
        ],
      },
    });
    const result = advanceCombat(
      createCombatState('policy-movement', [hero, actor('z-enemy', 'enemy')], 1),
      0,
    );
    expect(result.log.find((entry) => entry.actorId === 'a-hero')?.actionId).toBe(retreat.id);
    expect(result.actors.find((entry) => entry.id === 'a-hero')?.position.x).toBe(-1);

    const stationary = advanceCombat(
      createCombatState(
        'stationary-policy',
        [
          actor('a-stationary', 'party', {
            tags: ['base:stationary'],
            actions: [forbiddenMove, strike],
            actionPriority: [forbiddenMove.id, strike.id],
          }),
          actor('z-stationary-target', 'enemy'),
        ],
        2,
      ),
      0,
    );
    expect(stationary.log.find((entry) => entry.actorId === 'a-stationary')?.actionId).toBe(
      strike.id,
    );

    const advancing = advanceCombat(
      createCombatState(
        'preferred-advance',
        [
          actor('a-caster', 'party', {
            tags: ['base:caster'],
            actions: [advance],
            actionPriority: [advance.id],
          }),
          actor('z-far-target', 'enemy', { position: { x: 5, y: 0 }, actions: [] }),
        ],
        2,
      ),
      0,
    );
    expect(advancing.actors.find((entry) => entry.id === 'a-caster')?.position.x).toBe(1);
  });

  it('intercepts through stable guardian ordering and removes or replaces statuses by the canonical precedence', () => {
    const intercepted = advanceCombat(
      createCombatState(
        'multiple-guardians',
        [
          actor('a-hero', 'party'),
          actor('a-guardian', 'enemy', { tags: ['base:guardian'], actions: [] }),
          actor('b-guardian', 'enemy', { tags: ['base:guardian'], actions: [] }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        1,
      ),
      0,
    );
    expect(intercepted.log.find((entry) => entry.actorId === 'a-hero')?.targetId).toBe(
      'b-guardian',
    );

    const cleanse: CombatAction = {
      ...strike,
      id: 'base:cleanse',
      removeEffects: ['base:old'],
      effects: [
        { id: 'base:renewed', category: 'buff', potency: 2, counter: 5 },
        { id: 'base:biology', category: 'biological', potency: 3, counter: 2 },
      ],
    };
    const effects = advanceCombat(
      createCombatState(
        'cleanse',
        [
          actor('a-hero', 'party', { actions: [cleanse], actionPriority: [cleanse.id] }),
          actor('z-construct', 'enemy', {
            tags: ['base:construct'],
            effects: [
              { id: 'base:old', category: 'debuff', potency: 1, counter: 1 },
              { id: 'base:renewed', category: 'buff', potency: 2, counter: 1 },
            ],
          }),
        ],
        1,
      ),
      0,
    );
    expect(effects.actors.find((entry) => entry.id === 'z-construct')?.effects).toContainEqual(
      expect.objectContaining({ id: 'base:renewed', counter: 1 }),
    );
    expect(
      effects.actors
        .find((entry) => entry.id === 'z-construct')
        ?.effects.some((effect) => effect.id === 'base:biology' || effect.id === 'base:old'),
    ).toBe(false);
    expect(effects.log.find((entry) => entry.actorId === 'a-hero')?.effectsApplied).toContain(
      'removed:base:old',
    );
  });

  it('handles hazards, full-health regeneration, lethal effect ticks, and their offline winner event', () => {
    const environmentState = createCombatState(
      'hazard-environment',
      [
        actor('a-beast', 'party', {
          tags: ['base:beast', 'base:plant', 'base:amphibious', 'base:nocturnal'],
          actions: [],
          hp: { current: 100, maximum: 100 },
        }),
        actor('z-enemy', 'enemy', { actions: [] }),
      ],
      1,
      { hazard: 'trap', condition: 'fertile', type: 'water', timeOfDay: 'night' },
    );
    const environmentResult = advanceCombat(environmentState, 0);
    expect(environmentResult.log[0]?.effectsApplied).toContain('hazard-awareness:trap');
    expect(
      environmentResult.log[0]?.effectsApplied.some((effect) => effect.startsWith('environment:')),
    ).toBe(true);
    expect(environmentResult.log[0]?.effectsApplied).not.toContain('regeneration:0');
    expect(environmentResult.actors.find((entry) => entry.id === 'a-beast')?.nextEventAt).toBe(800);

    const ticking = actor('z-ticking', 'enemy', {
      hp: { current: 2, maximum: 2 },
      effects: [
        { id: 'base:no-tick', category: 'buff', potency: 1, counter: 1 },
        {
          id: 'base:future-tick',
          category: 'dot',
          potency: 1,
          counter: 4,
          tickDamage: { amount: 1, channel: 'true' },
          tickIntervalMs: 1000,
          nextTickAt: 2000,
        },
        {
          id: 'base:expiry-tick',
          category: 'dot',
          potency: 1,
          counter: 1,
          expiresAt: 1000,
          tickDamage: { amount: 1, channel: 'true' },
          tickIntervalMs: 1000,
          nextTickAt: 1000,
        },
        {
          id: 'base:lethal-tick',
          category: 'dot',
          potency: 0,
          counter: 2,
          tickDamage: { amount: 2, channel: 'true' },
          tickIntervalMs: 1000,
          nextTickAt: 1000,
          expiresAt: 2000,
        },
      ],
    });
    const alreadyDead = actor('y-dead-status', 'enemy', {
      hp: { current: 0, maximum: 10 },
      actions: [],
      effects: [
        {
          id: 'base:dead-dot',
          category: 'dot',
          potency: 1,
          counter: 2,
          tickDamage: { amount: 1, channel: 'true' },
          tickIntervalMs: 1000,
          nextTickAt: 1000,
        },
      ],
    });
    const ticked = advanceCombat(
      createCombatState(
        'lethal-tick',
        [actor('a-source', 'party', { actions: [] }), ticking, alreadyDead],
        2,
      ),
      1000,
    );
    expect(ticked.winner).toBe('party');
    expect(
      ticked.log.find((entry) => entry.actionId === 'status:base:lethal-tick')?.damageFinal,
    ).toBe(2);
    expect(
      ticked.log.find((entry) => entry.actionId === 'status:base:expiry-tick')?.damageFinal,
    ).toBe(1);
  });

  it('records paid counterattacks, skips unavailable reactions, handles death bursts, and clones detailed logs', () => {
    const costlyCounter = {
      ...strike,
      id: 'base:costly-counter',
      cost: { resource: 'mana', amount: 2 },
    };
    const alternateCounter = {
      ...strike,
      id: 'base:alternate-counter',
      damage: { ...strike.damage!, amount: 20 },
    };
    const countered = advanceCombat(
      createCombatState(
        'costly-counter',
        [
          actor('a-hero', 'party', { actions: [strike], actionPriority: [strike.id] }),
          actor('z-counter', 'enemy', {
            tags: ['base:counterattacker'],
            actions: [costlyCounter, alternateCounter],
            actionPriority: [costlyCounter.id, alternateCounter.id],
            energy: { mana: 2 },
            evasion: { chance: 1, guaranteed: 0 },
          }),
        ],
        1,
      ),
      0,
    );
    expect(countered.actors.find((entry) => entry.id === 'z-counter')?.energy.mana).toBe(0);
    expect(countered.log.some((entry) => entry.message.includes('contra-ataca'))).toBe(true);

    const noReaction = advanceCombat(
      createCombatState(
        'no-reaction',
        [
          actor('a-hero', 'party'),
          actor('z-defender', 'enemy', { evasion: { chance: 1, guaranteed: 0 } }),
        ],
        1,
      ),
      0,
    );
    expect(noReaction.log.filter((entry) => entry.message.includes('contra-ataca'))).toHaveLength(
      0,
    );
    const noCounterAction = advanceCombat(
      createCombatState(
        'no-counter-action',
        [
          actor('a-hero', 'party'),
          actor('z-empty-counter', 'enemy', {
            tags: ['base:counterattacker'],
            actions: [],
            evasion: { chance: 1, guaranteed: 0 },
          }),
        ],
        1,
      ),
      0,
    );
    expect(
      noCounterAction.log.filter((entry) => entry.message.includes('contra-ataca')),
    ).toHaveLength(0);

    const noPriority = advanceCombat(
      createCombatState(
        'counter-priority-tie',
        [
          actor('a-priority-hero', 'party'),
          actor('z-priority-counter', 'enemy', {
            tags: ['base:counterattacker'],
            actions: [costlyCounter, alternateCounter],
            actionPriority: [],
            energy: { mana: 2 },
            evasion: { chance: 1, guaranteed: 0 },
          }),
        ],
        14,
      ),
      0,
    );
    expect(noPriority.log.find((entry) => entry.message.includes('contra-ataca'))?.actionId).toBe(
      alternateCounter.id,
    );

    const missCounter = { ...strike, id: 'base:miss-counter', accuracy: 0 };
    const missedReaction = advanceCombat(
      createCombatState(
        'counter-miss',
        [
          actor('a-miss-hero', 'party'),
          actor('z-miss-counter', 'enemy', {
            tags: ['base:counterattacker'],
            actions: [missCounter],
            actionPriority: [missCounter.id],
            evasion: { chance: 1, guaranteed: 1 },
          }),
        ],
        15,
      ),
      0,
    );
    expect(missedReaction.log.find((entry) => entry.message.includes('contra-ataca'))?.hit).toBe(
      false,
    );

    const paidAction = { ...strike, id: 'base:paid-action', cost: { resource: 'mana', amount: 1 } };
    const paid = advanceCombat(
      createCombatState(
        'paid-action',
        [
          actor('a-paid', 'party', {
            actions: [paidAction],
            actionPriority: [paidAction.id],
            energy: { mana: 2 },
          }),
          actor('z-paid-target', 'enemy', { actions: [] }),
        ],
        2,
      ),
      0,
    );
    expect(paid.log[0]?.resourceChanges).toEqual([
      { actorId: 'a-paid', resource: 'mana', before: 2, after: 1 },
    ]);

    const badBurst = loadTagRegistry([
      ...BASE_ENEMY_TAGS,
      {
        id: 'mod:invalid-burst',
        category: 'behavior',
        name: 'Invalid Burst',
        description: '',
        origin: 'mod:test',
        activationConditions: [],
        eventsObserved: ['combat.death'],
        interactions: [],
        requirements: [],
        properties: [],
        modifiers: [
          {
            id: 'null-payload',
            event: 'combat.death',
            conditions: [],
            interactionId: 'mod:null-burst',
            potency: 1,
            priority: 1,
            effect: { type: 'death_burst', value: null },
          },
          {
            id: 'wrong-payload',
            event: 'combat.death',
            conditions: [],
            interactionId: 'mod:wrong-burst',
            potency: 1,
            priority: 1,
            effect: { type: 'death_burst', value: { amount: 'large', channel: 'energy' } },
          },
        ],
      },
    ]);
    const burst = advanceCombat(
      createCombatState(
        'death-burst-range',
        [
          actor('a-hero', 'party', {
            hp: { current: 1, maximum: 100 },
            actions: [{ ...strike, damage: { ...strike.damage!, amount: 500 } }],
            actionPriority: [strike.id],
          }),
          actor('b-backup', 'party', { position: { x: 8, y: 0 }, actions: [] }),
          actor('z-volatile', 'enemy', {
            tags: ['base:volatile', 'mod:invalid-burst'],
            hp: { current: 1, maximum: 1 },
            actions: [],
          }),
        ],
        3,
        {},
        badBurst,
      ),
      0,
    );
    expect(
      burst.log.some(
        (entry) => entry.actionId === 'death-burst:z-volatile' && entry.targetId === 'a-hero',
      ),
    ).toBe(true);
    expect(
      burst.log.some(
        (entry) => entry.actionId === 'death-burst:z-volatile' && entry.targetId === 'b-backup',
      ),
    ).toBe(false);

    const lightning: CombatAction = {
      ...strike,
      id: 'base:chain-lethal',
      damage: { ...strike.damage!, amount: 400, channel: 'magical', element: 'lightning' },
    };
    const chain = advanceCombat(
      createCombatState(
        'chain-kill',
        [
          actor('a-chain-hero', 'party', { actions: [lightning], actionPriority: [lightning.id] }),
          actor('b-storm', 'enemy', {
            tags: ['base:stormbound'],
            hp: { current: 200, maximum: 200 },
            actions: [],
          }),
          actor('c-near', 'enemy', { position: { x: 2, y: 0 }, actions: [] }),
          actor('z-volatile-chain', 'enemy', {
            tags: ['base:volatile'],
            hp: { current: 1, maximum: 1 },
            position: { x: 2, y: 0 },
            actions: [],
          }),
        ],
        5,
      ),
      0,
    );
    expect(
      chain.log.some(
        (entry) =>
          entry.actionId === `chain:${lightning.id}` &&
          entry.targetId === 'z-volatile-chain' &&
          entry.killed,
      ),
    ).toBe(true);
    expect(
      chain.log.some(
        (entry) => entry.actionId === 'death-burst:z-volatile-chain' && entry.targetId === 'c-near',
      ),
    ).toBe(true);

    const seeded = createCombatState(
      'clone-log',
      [actor('a-idle', 'party', { actions: [] }), actor('z-idle', 'enemy', { actions: [] })],
      4,
    );
    seeded.log.push({
      id: 'seed:event:1',
      timeMs: 0,
      kind: 'attack',
      actorId: 'a',
      hit: true,
      evaded: false,
      blocked: false,
      damageInitial: 0,
      damageFinal: 0,
      modifiers: [{ id: 'm', source: 's', stage: 'damage', value: 1 }],
      tagInteractions: [{ tagId: 't', ruleId: 'r', interactionId: 'i', reason: 'r' }],
      resourceChanges: [{ actorId: 'a', resource: 'mana', before: 1, after: 0 }],
      effectsApplied: ['effect'],
      killed: false,
      message: 'stored',
    });
    expect(advanceCombat(seeded, 0).log[0]).toEqual(seeded.log[0]);
  });

  it('preserves status Potency and Duration above 99 when content declares no limit', () => {
    const state = createCombatState(
      'status-global-limits',
      [
        actor('a-hero', 'party', {
          actions: [],
          effects: [{ id: 'core:potency', category: 'buff', potency: 500, counter: 500 }],
        }),
        actor('z-enemy', 'enemy', { actions: [] }),
      ],
      17,
    );

    expect(state.actors[0]?.effects[0]).toMatchObject({ potency: 500, counter: 500 });
  });

  it('applies explicit canonical status limits without imposing them on other effects', () => {
    const state = createCombatState(
      'status-declared-limits',
      [
        actor('a-hero', 'party', {
          actions: [],
          effects: [
            { id: 'core:slowness', category: 'debuff', potency: 20, counter: 20 },
            { id: 'core:silence', category: 'control', potency: 20, counter: 20 },
          ],
        }),
        actor('z-enemy', 'enemy', { actions: [] }),
      ],
      17,
    );

    expect(state.actors[0]?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 9, counter: 9 }),
        expect.objectContaining({ id: 'core:silence', potency: 20, counter: 5 }),
      ]),
    );
  });

  it('uses item priority to replace an equal-Potency racial status application', () => {
    const itemStrike: CombatAction = {
      ...strike,
      id: 'item:blessed-blade',
      damage: {
        ...strike.damage!,
        origin: { kind: 'item', id: 'item:blessed-blade' },
      },
      effects: [{ id: 'core:blessing', category: 'buff', potency: 2, counter: 2 }],
    };
    const target = actor('z-target', 'enemy', {
      actions: [],
      effects: [
        {
          id: 'core:blessing',
          category: 'buff',
          potency: 2,
          counter: 9,
          source: { kind: 'race', id: 'race:angel' },
        },
      ],
    });
    const result = advanceCombat(
      createCombatState(
        'status-source-priority',
        [actor('a-attacker', 'party', { actions: [itemStrike] }), target],
        18,
      ),
      0,
    );

    expect(result.actors.find((entry) => entry.id === 'z-target')?.effects[0]).toMatchObject({
      id: 'core:blessing',
      counter: 1,
      source: { kind: 'item', id: 'item:blessed-blade' },
    });
  });

  it('keeps Rooted until Potency halves away and blocks only displacement', () => {
    const move: CombatAction = {
      ...strike,
      id: 'test:advance',
      kind: 'move',
      movement: { kind: 'advance', distance: 3 },
      damage: undefined,
    };
    const result = advanceCombat(
      createCombatState(
        'rooted-potency-only',
        [
          actor('a-rooted', 'party', {
            actions: [move],
            actionPriority: [move.id],
            effects: [{ id: 'core:rooted', category: 'control', potency: 4 }],
          }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        19,
      ),
      0,
    );

    const rooted = result.actors.find((entry) => entry.id === 'a-rooted')!;
    expect(rooted.position).toEqual({ x: 0, y: 0 });
    expect(rooted.effects).toContainEqual(
      expect.objectContaining({ id: 'core:rooted', potency: 2, counter: 1 }),
    );
  });

  it('makes Illusion CC fail only offensive and defensive actions, consuming Potency', () => {
    const illusion = { id: 'core:illusion-cc', category: 'control', potency: 2, counter: 1 };
    const failed = advanceCombat(
      createCombatState(
        'illusion-cc-offense',
        [
          actor('a-confused', 'party', { effects: [illusion] }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        20,
      ),
      0,
    );
    expect(failed.actors.find((entry) => entry.id === 'z-enemy')?.hp.current).toBe(100);
    expect(failed.actors.find((entry) => entry.id === 'a-confused')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:illusion-cc', potency: 1 }),
    );
    expect(failed.log).toContainEqual(
      expect.objectContaining({ actionId: strike.id, effectsApplied: ['failed:core:illusion-cc'] }),
    );

    const selfHeal: CombatAction = {
      ...strike,
      id: 'test:self-heal',
      kind: 'heal',
      target: 'self',
      damage: undefined,
      healing: 10,
    };
    const defended = advanceCombat(
      createCombatState(
        'illusion-cc-support',
        [
          actor('a-confused', 'party', {
            hp: { current: 80, maximum: 100 },
            effects: [illusion],
            actions: [selfHeal],
            actionPriority: [selfHeal.id],
          }),
          actor('z-enemy', 'enemy', { actions: [] }),
        ],
        21,
      ),
      0,
    );
    expect(defended.actors.find((entry) => entry.id === 'a-confused')?.hp.current).toBe(90);
  });

  it('keeps the strongest initial duplicate and does not refresh an equal-priority application', () => {
    const initial = createCombatState(
      'initial-status-source-priority',
      [
        actor('a-hero', 'party', {
          actions: [],
          effects: [
            {
              id: 'test:duplicate-status',
              category: 'buff',
              potency: 4,
              counter: 8,
              source: { kind: 'item', id: 'item:strong' },
            },
            {
              id: 'test:duplicate-status',
              category: 'buff',
              potency: 3,
              counter: 9,
              source: { kind: 'ability', id: 'ability:weak' },
            },
            {
              id: 'test:duplicate-status',
              category: 'buff',
              potency: 4,
              counter: 10,
              source: { kind: 'race', id: 'race:equal' },
            },
          ],
        }),
        actor('z-foe', 'enemy', { actions: [] }),
      ],
      101,
    );
    const strongest = initial.actors.find(({ id }) => id === 'a-hero')!.effects[0]!;
    expect(strongest).toMatchObject({
      potency: 4,
      counter: 8,
      source: { kind: 'item', id: 'item:strong' },
    });

    const equalApplication: CombatAction = {
      ...strike,
      id: 'test:equal-status-application',
      effects: [{ id: 'test:stable-status', category: 'buff', potency: 2, counter: 1 }],
    };
    const unchanged = advanceCombat(
      createCombatState(
        'equal-status-source-priority',
        [
          actor('a-source', 'party', {
            actions: [equalApplication],
            actionPriority: [equalApplication.id],
          }),
          actor('z-target', 'enemy', {
            actions: [],
            effects: [
              {
                id: 'test:stable-status',
                category: 'buff',
                potency: 2,
                counter: 9,
                source: { kind: 'ability', id: equalApplication.id },
              },
            ],
          }),
        ],
        103,
      ),
      0,
    );
    expect(unchanged.actors.find(({ id }) => id === 'z-target')?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:stable-status', counter: 9 }),
    );
  });

  it('defaults incoming status potency and derives shields without a declared potency ceiling', () => {
    const appliedStatus = {
      ...strike,
      id: 'test:default-incoming-potency',
      effects: [
        { id: 'test:old-status', category: 'buff', counter: 2 },
        {
          id: 'test:unbounded-shield',
          category: 'buff',
          potency: 2,
          counter: 3,
          mechanics: { shieldPerPotency: 5, operations: [] },
        },
      ],
    } satisfies CombatAction;
    const state = createCombatState(
      'default-incoming-potency-and-shield',
      [
        actor('a-source', 'party', {
          actions: [appliedStatus],
          actionPriority: [appliedStatus.id],
        }),
        actor('z-target', 'enemy', {
          actions: [],
          statusPotencyMultipliers: { 'test:unbounded-shield': 0.1 },
          effects: [
            {
              id: 'test:old-status',
              category: 'buff',
              potency: 2,
              counter: 9,
              source: { kind: 'item', id: 'item:original' },
            },
          ],
        }),
      ],
      105,
    );
    const oldStatus = state.actors.find(({ id }) => id === 'z-target')!.effects[0]!;
    delete oldStatus.potency;
    const result = advanceCombat(state, 0);
    const target = result.actors.find(({ id }) => id === 'z-target')!;

    expect(target.effects).toContainEqual(
      expect.objectContaining({
        id: 'test:old-status',
        counter: 9,
        source: expect.objectContaining({ kind: 'item' }),
      }),
    );
    expect(target.effects).toContainEqual(
      expect.objectContaining({ id: 'test:unbounded-shield', potency: 1, shieldRemaining: 5 }),
    );
  });

  it('retains stronger item defenses after racial revival and uses the default revival threshold', () => {
    const lethal: CombatAction = {
      ...strike,
      damage: { ...strike.damage!, amount: 1_000 },
    };
    const result = advanceCombat(
      createCombatState(
        'racial-revival-preserves-items',
        [
          actor('a-killer', 'party', { actions: [lethal], actionPriority: [lethal.id] }),
          actor('z-reviver', 'enemy', {
            actions: [],
            hp: { current: 70, maximum: 100 },
            revivalCharges: 1,
            effects: [
              {
                id: 'core:shield',
                category: 'buff',
                potency: 12,
                counter: 8,
                source: { kind: 'item', id: 'item:shield' },
              },
              {
                id: 'core:protection',
                category: 'buff',
                potency: 8,
                counter: 7,
                source: { kind: 'item', id: 'item:protection' },
              },
            ],
          }),
        ],
        111,
      ),
      0,
    );
    const reviver = result.actors.find(({ id }) => id === 'z-reviver')!;
    expect(reviver).toMatchObject({ state: 'alive', hp: { current: 1 }, revivalCharges: 0 });
    expect(reviver.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:shield', potency: 12, counter: 7 }),
        expect.objectContaining({ id: 'core:protection', potency: 8, counter: 6 }),
      ]),
    );
  });

  it('keeps only the strongest damage modifier for duplicate live status IDs', () => {
    const state = createCombatState(
      'duplicate-damage-status-runtime',
      [actor('a-attacker', 'party'), actor('z-defender', 'enemy', { actions: [] })],
      107,
    );
    const defender = state.actors.find(({ id }) => id === 'z-defender')!;
    const missingPotency = {
      id: 'test:stacked-mitigation',
      category: 'buff',
      counter: 4,
      damageMultiplier: 0.5,
      damageChannel: 'physical' as const,
    };
    defender.effects.push(
      missingPotency,
      {
        id: 'test:stacked-mitigation',
        category: 'buff',
        counter: 4,
        damageMultiplier: 0.4,
        damageChannel: 'physical',
      },
      {
        id: 'test:stacked-mitigation',
        category: 'buff',
        potency: 2,
        counter: 4,
        damageMultiplier: 0.25,
        damageChannel: 'physical',
      },
      {
        id: 'test:mismatched-damage-channel',
        category: 'buff',
        potency: 4,
        counter: 4,
        damageMultiplier: 0,
        damageChannel: 'magical',
      },
    );

    const result = advanceCombat(state, 0);
    expect(result.log.find(({ actorId }) => actorId === 'a-attacker')?.damageFinal).toBe(10);
  });

  it('does not remove or apply action statuses when an attack misses', () => {
    const miss: CombatAction = {
      ...strike,
      id: 'test:status-on-miss',
      accuracy: 0,
      removeEffects: ['test:existing'],
      effects: [{ id: 'test:missed-status', category: 'debuff', potency: 2, counter: 2 }],
    };
    const result = advanceCombat(
      createCombatState(
        'missed-status-action',
        [
          actor('a-attacker', 'party', { actions: [miss], actionPriority: [miss.id] }),
          actor('z-target', 'enemy', {
            actions: [],
            effects: [{ id: 'test:existing', category: 'buff', potency: 1, counter: 4 }],
          }),
        ],
        109,
      ),
      0,
    );

    expect(result.log[0]?.hit).toBe(false);
    expect(result.actors.find(({ id }) => id === 'z-target')?.effects).toEqual([
      expect.objectContaining({ id: 'test:existing' }),
    ]);
  });

  it('absorbs damage without a resource and can block its optional status', () => {
    const tag = loadTagRegistry([
      {
        id: 'race:test-absorb-only',
        kind: 'enemy_tag',
        name: 'Absorb only',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['damage.incoming'],
        modifiers: [
          {
            id: 'absorb-only-rule',
            event: 'damage.incoming',
            conditions: [],
            interactionId: 'absorb-only-rule',
            potency: 1,
            priority: 1,
            effect: { type: 'resource_absorption', value: {} },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
      {
        id: 'race:test-absorb-immune-status',
        kind: 'enemy_tag',
        name: 'Absorb with status',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['damage.incoming'],
        modifiers: [
          {
            id: 'absorb-status-rule',
            event: 'damage.incoming',
            conditions: [],
            interactionId: 'absorb-status-rule',
            potency: 1,
            priority: 1,
            effect: {
              type: 'resource_absorption',
              value: {
                resource: 'energyPath',
                status: { id: 'core:blessing', category: 'buff', potency: 1, counter: 3 },
              },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
      {
        id: 'race:test-absorb-mana',
        kind: 'enemy_tag',
        name: 'Absorb Mana',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['damage.incoming'],
        modifiers: [
          {
            id: 'absorb-mana-rule',
            event: 'damage.incoming',
            conditions: [],
            interactionId: 'absorb-mana-rule',
            potency: 1,
            priority: 1,
            effect: { type: 'resource_absorption', value: { resource: 'mana' } },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const manaRuleValue = tag.find(({ id }) => id === 'race:test-absorb-mana')!.modifiers[0]!.effect
      .value as { amountPerDamage?: number };
    delete manaRuleValue.amountPerDamage;
    const fight = (id: string, tags: string[], statusImmunities: string[] = []) => {
      const state = createCombatState(
        id,
        [
          actor('a-attacker', 'party'),
          actor('z-absorber', 'enemy', {
            tags,
            actions: [],
            statusImmunities,
            nextEventAt: 10_000,
          }),
        ],
        113,
        {},
        tag,
      );
      delete state.statusRegistry;
      return advanceCombat(state, 0);
    };

    const absorbed = fight('absorb-only', ['race:test-absorb-only']);
    expect(absorbed.actors.find(({ id }) => id === 'z-absorber')?.hp.current).toBe(100);
    expect(absorbed.actors.find(({ id }) => id === 'z-absorber')?.tagUseCounts).toBeUndefined();
    expect(absorbed.log.find(({ actorId }) => actorId === 'a-attacker')?.resourceChanges).toEqual(
      [],
    );

    const immune = fight(
      'absorb-immune-status',
      ['race:test-absorb-immune-status'],
      ['core:blessing'],
    );
    const absorber = immune.actors.find(({ id }) => id === 'z-absorber')!;
    expect(absorber.hp.current).toBe(100);
    expect(absorber.energy.mana).toBe(40);
    expect(absorber.effects).not.toContainEqual(expect.objectContaining({ id: 'core:blessing' }));

    const directResource = fight('absorb-direct-mana', ['race:test-absorb-mana']);
    expect(directResource.actors.find(({ id }) => id === 'z-absorber')?.energy.mana).toBe(40);
  });

  it('runs received and dealt status reactions through the shared registry fallback', () => {
    const tags = loadTagRegistry([
      {
        id: 'race:test-received-statuses',
        kind: 'enemy_tag',
        name: 'Received statuses',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['damage.received'],
        modifiers: [
          {
            id: 'received-self',
            event: 'damage.received',
            conditions: [],
            interactionId: 'received-self',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_self_effect',
              value: { id: 'test:received-self', category: 'buff' },
            },
          },
          {
            id: 'received-attacker',
            event: 'damage.received',
            conditions: [],
            interactionId: 'received-attacker',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_hit_effect',
              value: { id: 'test:received-attacker', category: 'buff' },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
      {
        id: 'race:test-dealt-statuses',
        kind: 'enemy_tag',
        name: 'Dealt statuses',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['damage.dealt'],
        modifiers: [
          {
            id: 'dealt-self',
            event: 'damage.dealt',
            conditions: [],
            interactionId: 'dealt-self',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_hit_effect',
              value: { id: 'test:dealt-self', category: 'buff', counter: 3 },
            },
          },
          {
            id: 'dealt-target',
            event: 'damage.dealt',
            conditions: [],
            interactionId: 'dealt-target',
            potency: 1,
            priority: 1,
            effect: {
              type: 'on_target_effect',
              value: { status: { id: 'test:dealt-target', category: 'debuff', counter: 3 } },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    for (const tag of tags) {
      for (const modifier of tag.modifiers) {
        const value = modifier.effect.value as
          { potency?: number; status?: { potency?: number } } | undefined;
        if (value?.status) delete value.status.potency;
        else if (value) delete value.potency;
      }
    }
    const state = createCombatState(
      'shared-reaction-status-fallback',
      [
        actor('a-attacker', 'party', {
          tags: ['race:test-dealt-statuses'],
          nextEventAt: 0,
        }),
        actor('z-defender', 'enemy', {
          tags: ['race:test-received-statuses'],
          actions: [],
          nextEventAt: 10_000,
        }),
      ],
      149,
      {},
      tags,
    );
    delete state.statusRegistry;

    const resolved = advanceCombat(state, 0);
    expect(resolved.actors.find(({ id }) => id === 'a-attacker')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'test:received-attacker', potency: 1 }),
        expect.objectContaining({ id: 'test:dealt-self', potency: 1 }),
      ]),
    );
    expect(resolved.actors.find(({ id }) => id === 'z-defender')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'test:received-self', potency: 1 }),
        expect.objectContaining({ id: 'test:dealt-target', potency: 1 }),
      ]),
    );
  });

  it('resolves missing status values across mechanics and skips application to a dead source', () => {
    const defaultStatus: CombatActor['effects'][number] = {
      id: 'test:default-status-operations',
      category: 'buff',
      potency: 2,
      counter: 4,
      sourceActorId: 'b-donor',
      mechanics: {
        operations: [
          {
            trigger: 'action_start',
            operation: 'resource_restore',
            resource: 'mana',
            amountPerPotency: 3,
          },
          {
            trigger: 'action_start',
            operation: 'resource_transfer',
            from: 'source',
            to: 'self',
            fromResource: 'aura',
            toResource: 'chi',
            amountPerPotency: 2,
          },
          {
            trigger: 'action_start',
            operation: 'resource_transfer',
            from: 'source',
            to: 'self',
            fromResource: 'mana',
            toResource: 'mana',
            amountPerPotency: 2,
          },
          {
            trigger: 'action_start',
            operation: 'status_apply',
            target: 'self',
            status: { id: 'test:default-applied', category: 'buff' },
          },
          {
            trigger: 'turn_end',
            operation: 'resource_drain',
            resource: 'all',
            fractionPerPotency: 0.5,
          },
          { trigger: 'turn_end', operation: 'heal', maxHpPercentPerPotency: 10 },
        ],
      },
    };
    const deadSourceStatus: CombatActor['effects'][number] = {
      id: 'test:dead-source-status',
      category: 'buff',
      sourceActorId: 'z-dead-source',
      mechanics: {
        operations: [
          {
            trigger: 'action_start',
            operation: 'status_apply',
            target: 'source',
            status: { id: 'test:never-applied', category: 'buff' },
          },
        ],
      },
    };
    const halfDecayStatus: CombatActor['effects'][number] = {
      id: 'test:default-half-decay',
      category: 'buff',
      potency: 2,
      counter: 4,
      mechanics: {
        operations: [
          {
            trigger: 'action_start',
            operation: 'decay',
            counter: { mode: 'half' },
            potency: { mode: 'subtract', amount: 1 },
          },
        ],
      },
    };
    const subtractStatus: CombatActor['effects'][number] = {
      id: 'test:default-subtract-decay',
      category: 'buff',
      potency: 1,
      counter: 2,
      mechanics: {
        operations: [
          { trigger: 'action_start', operation: 'decay', counter: { mode: 'subtract' } },
        ],
      },
    };
    const turnStatus: CombatActor['effects'][number] = {
      id: 'test:default-turn-duration',
      category: 'buff',
      counter: 2,
      mechanics: { durationUnit: 'turns', operations: [] },
    };
    const state = createCombatState(
      'default-mechanic-properties',
      [
        actor('a-holder', 'party', {
          hp: { current: 10, maximum: 100 },
          energy: { aura: 0 },
          effects: [defaultStatus, deadSourceStatus, halfDecayStatus, subtractStatus, turnStatus],
        }),
        actor('b-donor', 'enemy', {
          actions: [],
          energy: { aura: 6 },
        }),
        actor('z-dead-source', 'enemy', {
          hp: { current: 0, maximum: 100 },
          actions: [],
        }),
        actor('y-opponent', 'enemy', { actions: [] }),
      ],
      127,
    );
    const holder = state.actors.find(({ id }) => id === 'a-holder')!;
    for (const effect of holder.effects) {
      if (
        effect.id === defaultStatus.id ||
        effect.id === subtractStatus.id ||
        effect.id === halfDecayStatus.id
      ) {
        delete effect.potency;
        delete effect.counter;
      }
      if (effect.id === turnStatus.id) delete effect.counter;
    }
    delete state.statusRegistry;

    const resolved = advanceCombat(state, 0);
    const finalHolder = resolved.actors.find(({ id }) => id === 'a-holder')!;
    expect(finalHolder.energy).toMatchObject({ mana: 2, chi: 1 });
    expect(finalHolder.hp.current).toBe(20);
    expect(finalHolder.effects).toContainEqual(
      expect.objectContaining({ id: 'test:default-applied', potency: 1 }),
    );
    expect(finalHolder.effects.map(({ id }) => id)).not.toContain('test:default-turn-duration');
    expect(resolved.actors.find(({ id }) => id === 'z-dead-source')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:never-applied' }),
    );
  });

  it('defaults tick potency and turn operation values, and skips healing at full HP', () => {
    const ticking: CombatActor['effects'][number] = {
      id: 'test:default-tick-potency',
      category: 'dot',
      potency: 2,
      counter: 3,
      tickDamage: { amount: 5, channel: 'true' },
      tickIntervalMs: 1_000,
      nextTickAt: 1_000,
    };
    const defaultDamage: CombatActor['effects'][number] = {
      id: 'test:default-turn-damage',
      category: 'dot',
      potency: 2,
      counter: 3,
      mechanics: {
        operations: [
          {
            trigger: 'turn_end',
            operation: 'damage',
            formula: 'max_hp_percent_per_potency',
            channel: 'true',
          },
          {
            trigger: 'turn_end',
            operation: 'damage',
            formula: 'max_hp_percent_per_nearby_status',
            nearbyStatusId: 'test:nearby-marker',
            channel: 'true',
          },
        ],
      },
    };
    const fullHealthHealing: CombatActor['effects'][number] = {
      id: 'test:full-health-heal',
      category: 'buff',
      potency: 2,
      counter: 3,
      mechanics: {
        operations: [{ trigger: 'turn_end', operation: 'heal', maxHpPercentPerPotency: 10 }],
      },
    };
    const state = createCombatState(
      'default-tick-turn-mechanics',
      [
        actor('a-holder', 'party', {
          effects: [ticking, defaultDamage],
        }),
        actor('b-full-health', 'party', {
          actions: [],
          effects: [fullHealthHealing, { id: 'test:nearby-marker', category: 'buff' }],
        }),
        actor('z-target', 'enemy', { actions: [] }),
      ],
      131,
    );
    const holder = state.actors.find(({ id }) => id === 'a-holder')!;
    const tick = holder.effects.find(({ id }) => id === ticking.id)!;
    const damage = holder.effects.find(({ id }) => id === defaultDamage.id)!;
    delete tick.potency;
    delete damage.potency;
    const resolved = advanceCombat(state, 1_000);

    expect(resolved.log.some((entry) => entry.actionId === `status:${ticking.id}`)).toBe(true);
    expect(resolved.actors.find(({ id }) => id === 'b-full-health')?.hp.current).toBe(100);
  });

  it('uses fallback status registries for environmental status effects', () => {
    const tags = loadTagRegistry([
      {
        id: 'race:test-environment-status',
        kind: 'enemy_tag',
        name: 'Environment status',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['environment.tick'],
        modifiers: [
          {
            id: 'environment-status-rule',
            event: 'environment.tick',
            conditions: [],
            interactionId: 'environment-status-rule',
            potency: 1,
            priority: 1,
            effect: {
              type: 'environment_status',
              value: { id: 'test:environment-status', category: 'buff', counter: 2 },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const state = createCombatState(
      'environment-status-registry-fallback',
      [
        actor('a-environmental', 'party', { tags: ['race:test-environment-status'] }),
        actor('z-opponent', 'enemy', { actions: [] }),
      ],
      137,
      {},
      tags,
    );
    delete state.statusRegistry;

    const resolved = advanceCombat(state, 0);
    expect(resolved.actors.find(({ id }) => id === 'a-environmental')?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:environment-status' }),
    );
  });

  it('stops a counterattack when its action-start status kills the counterattacker', () => {
    const counterattackTag = loadTagRegistry([
      {
        id: 'race:test-counterattack',
        kind: 'enemy_tag',
        name: 'Counterattack',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['attack.evaded'],
        modifiers: [
          {
            id: 'counterattack-rule',
            event: 'attack.evaded',
            conditions: [],
            interactionId: 'counterattack-rule',
            potency: 1,
            priority: 1,
            effect: { type: 'counterattack', value: true },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const state = advanceCombat(
      createCombatState(
        'counterattacker-dies-at-action-start',
        [
          actor('a-attacker', 'party'),
          actor('z-counterattacker', 'enemy', {
            tags: ['race:test-counterattack'],
            actions: [strike],
            actionPriority: [strike.id],
            nextEventAt: 10_000,
            evasion: { chance: 1, guaranteed: 1 },
            effects: [
              {
                id: 'test:counter-doom',
                category: 'dot',
                potency: 1,
                counter: 1,
                mechanics: {
                  operations: [
                    {
                      trigger: 'action_start',
                      operation: 'damage',
                      formula: 'potency',
                      amountPerPotency: 100,
                      channel: 'true',
                    },
                  ],
                },
              },
            ],
          }),
        ],
        139,
        {},
        counterattackTag,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'z-counterattacker')?.state).toBe('dead');
    expect(
      state.log.some(
        ({ actorId, actionId, kind }) =>
          actorId === 'z-counterattacker' && actionId === strike.id && kind === 'attack',
      ),
    ).toBe(false);
  });

  it('uses action-kind exclusions and default failure potency without consuming a retained charge', () => {
    const counterattackTag = loadTagRegistry([
      {
        id: 'race:test-counterattack-failure',
        kind: 'enemy_tag',
        name: 'Counterattack failure',
        description: '',
        category: 'behavior',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['attack.evaded'],
        modifiers: [
          {
            id: 'counterattack-failure-rule',
            event: 'attack.evaded',
            conditions: [],
            interactionId: 'counterattack-failure-rule',
            potency: 1,
            priority: 1,
            effect: { type: 'counterattack', value: true },
          },
        ],
        interactions: [],
        requirements: [],
        properties: [],
      },
    ]);
    const excludedFailure: CombatActor['effects'][number] = {
      id: 'test:excluded-counter-failure',
      category: 'control',
      potency: 1,
      counter: 2,
      mechanics: { operations: [], actionRules: { failActions: true, failActionKinds: ['magic'] } },
    };
    const retainedFailure: CombatActor['effects'][number] = {
      id: 'test:retained-counter-failure',
      category: 'control',
      potency: 2,
      counter: 2,
      mechanics: {
        operations: [],
        actionRules: { failActions: true, consumePotencyOnFailure: 0 },
      },
    };
    const state = createCombatState(
      'counterattack-failure-defaults',
      [
        actor('a-attacker', 'party'),
        actor('z-counterattacker', 'enemy', {
          tags: ['race:test-counterattack-failure'],
          actions: [strike],
          actionPriority: [strike.id],
          nextEventAt: 10_000,
          evasion: { chance: 1, guaranteed: 1 },
          effects: [excludedFailure, retainedFailure],
        }),
      ],
      151,
      {},
      counterattackTag,
    );
    const counter = state.actors.find(({ id }) => id === 'z-counterattacker')!;
    delete counter.effects.find(({ id }) => id === retainedFailure.id)!.potency;

    const resolved = advanceCombat(state, 0);
    const retained = resolved.actors.find(({ id }) => id === 'z-counterattacker')!.effects;
    expect(retained).toContainEqual(
      expect.objectContaining({ id: 'test:retained-counter-failure', potency: 1 }),
    );
    expect(resolved.log).toContainEqual(
      expect.objectContaining({
        kind: 'action_skipped',
        actorId: 'z-counterattacker',
        actionId: strike.id,
        effectsApplied: ['failed:test:retained-counter-failure'],
      }),
    );

    const mainFailure = createCombatState(
      'main-action-failure-default-potency',
      [
        actor('a-failing', 'party', {
          effects: [
            {
              id: 'test:missing-failure-potency',
              category: 'control',
              potency: 2,
              counter: 2,
              mechanics: {
                operations: [],
                actionRules: { failActions: true },
              },
            },
          ],
        }),
        actor('z-target', 'enemy', { actions: [] }),
      ],
      157,
    );
    delete mainFailure.actors[0]!.effects[0]!.potency;
    const mainResolved = advanceCombat(mainFailure, 0);
    expect(mainResolved.log[0]?.effectsApplied).toContain('failed:test:missing-failure-potency');
    expect(mainResolved.actors[0]?.effects).toEqual([]);
  });
});

describe('Nephalem Oni-potency in automatic combat', () => {
  function nephalemActor(id: string, effects: AppliedCombatEffect[] = []): CombatActor {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const character = createCharacter({
      id,
      name: 'Nephalem',
      raceId: 'nephalem',
      classId: 'wanderer',
    });
    const player = createCharacterCombatActor(
      character,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    return {
      ...player,
      actions: [],
      actionPriority: [],
      effects,
      position: { x: 0, y: 0 },
      nextEventAt: 0,
    };
  }

  it('pulls, slows, and roots opposing actors in Manhattan range using conviction potency', () => {
    const content = loadOfficialContent();
    const conviction = content.effects.get('race:nephalem-conviction')!;
    const nephalem = nephalemActor('nephalem-oni-field', [
      {
        id: conviction.id,
        category: 'buff',
        potency: 2,
        counter: 0,
        persistent: true,
      },
    ]);
    const result = advanceCombat(
      createCombatState(
        'nephalem-oni-area-field',
        [
          nephalem,
          actor('ally-nearby', 'party', {
            actions: [],
            position: { x: 0, y: 1 },
            nextEventAt: 10_000,
          }),
          actor('enemy-nearby', 'enemy', {
            actions: [],
            position: { x: 2, y: 0 },
            nextEventAt: 10_000,
          }),
          actor('enemy-immune-root', 'enemy', {
            actions: [],
            position: { x: 3, y: 0 },
            statusImmunities: ['core:rooted'],
            nextEventAt: 10_000,
          }),
          actor('enemy-anchored', 'enemy', {
            actions: [],
            tags: ['base:colossal'],
            position: { x: 1, y: 0 },
            nextEventAt: 10_000,
          }),
          actor('enemy-stronger-slow', 'enemy', {
            actions: [],
            effects: [{ id: 'core:slowness', category: 'debuff', potency: 9, counter: 9 }],
            position: { x: 0, y: 2 },
            nextEventAt: 10_000,
          }),
          actor('enemy-outside-range', 'enemy', {
            actions: [],
            position: { x: 4, y: 0 },
            nextEventAt: 10_000,
          }),
          actor('enemy-dead-nearby', 'enemy', {
            actions: [],
            hp: { current: 0, maximum: 100 },
            position: { x: 1, y: 2 },
            nextEventAt: 10_000,
          }),
        ],
        1,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const find = (id: string) => result.actors.find((entry) => entry.id === id)!;

    expect(find('enemy-nearby').position).toEqual({ x: -1, y: 0 });
    expect(find('enemy-nearby').effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 3 }),
        expect.objectContaining({ id: 'core:rooted', potency: 3 }),
      ]),
    );
    expect(find('enemy-immune-root').position).toEqual({ x: 0, y: 0 });
    expect(find('enemy-immune-root').effects).toContainEqual(
      expect.objectContaining({ id: 'core:slowness', potency: 3 }),
    );
    expect(find('enemy-immune-root').effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:rooted' }),
    );
    expect(find('enemy-anchored').position).toEqual({ x: 1, y: 0 });
    expect(find('enemy-anchored').effects).toContainEqual(
      expect.objectContaining({ id: 'core:rooted', potency: 3 }),
    );
    expect(find('enemy-stronger-slow').effects).toContainEqual(
      expect.objectContaining({ id: 'core:slowness', potency: 9 }),
    );
    expect(find('ally-nearby').effects).toEqual([]);
    expect(find('enemy-outside-range').effects).toEqual([]);
    expect(find('enemy-outside-range').position).toEqual({ x: 4, y: 0 });
    expect(find('enemy-dead-nearby').state).toBe('dead');
    expect(find('enemy-dead-nearby').effects).toEqual([]);
  });

  it('supports same-side and all-sides scopes with omitted area defaults', () => {
    const content = loadOfficialContent();
    const raceTag = content.enemyTags.get('race:nephalem-oni-potency')!;
    const run = (scope: 'same_side' | 'all') => {
      const configuredTag: EnemyTagDefinition = {
        ...raceTag,
        modifiers: raceTag.modifiers.map((modifier) => {
          if (modifier.id !== 'race:nephalem-oni-potency:gravity-field') return modifier;
          const value = structuredClone(modifier.effect.value) as Record<string, unknown>;
          delete value.sourcePotencyStatusId;
          delete value.potencyPerStack;
          value.scope = scope;
          value.statuses = [
            { id: 'core:slowness', category: 'debuff', counter: 0 },
            { id: 'core:rooted', category: 'debuff', potency: 0, counter: 1 },
            { id: 'core:attack-increase', category: 'buff', potency: 1 },
          ];
          value.movement = { kind: 'pull' };
          return { ...modifier, effect: { ...modifier.effect, value } };
        }),
      };
      const tagRegistry = loadTagRegistry(
        [...content.enemyTags.values()].map((tag) =>
          tag.id === configuredTag.id ? configuredTag : tag,
        ),
      );
      return advanceCombat(
        createCombatState(
          `nephalem-oni-scope-${scope}`,
          [
            nephalemActor(`nephalem-scope-${scope}`),
            actor(`ally-scope-${scope}`, 'party', {
              actions: [],
              position: { x: 1, y: 0 },
              nextEventAt: 10_000,
            }),
            actor(`enemy-scope-${scope}`, 'enemy', {
              actions: [],
              position: { x: 0, y: 1 },
              nextEventAt: 10_000,
            }),
          ],
          4,
          {},
          tagRegistry,
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    };

    const sameSide = run('same_side');
    expect(sameSide.actors.find(({ id }) => id === 'ally-scope-same_side')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 1, counter: 1 }),
        expect.objectContaining({ id: 'core:rooted', potency: 1 }),
      ]),
    );
    expect(sameSide.actors.find(({ id }) => id === 'enemy-scope-same_side')?.effects).toEqual([]);
    expect(sameSide.actors.find(({ id }) => id === 'ally-scope-same_side')?.position).toEqual({
      x: 1,
      y: 0,
    });

    const allSides = run('all');
    expect(allSides.actors.find(({ id }) => id === 'enemy-scope-all')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 1, counter: 1 }),
        expect.objectContaining({ id: 'core:rooted', potency: 1 }),
      ]),
    );
  });

  it('rejects area calculations that exceed safe integer precision', () => {
    const content = loadOfficialContent();
    const raceTag = content.enemyTags.get('race:nephalem-oni-potency')!;
    const run = (movement: unknown, potencyPerStack: number) => {
      const configuredTag: EnemyTagDefinition = {
        ...raceTag,
        modifiers: raceTag.modifiers.map((modifier) => {
          if (modifier.id !== 'race:nephalem-oni-potency:gravity-field') return modifier;
          const value = structuredClone(modifier.effect.value) as Record<string, unknown>;
          value.movement = movement;
          value.potencyPerStack = potencyPerStack;
          return { ...modifier, effect: { ...modifier.effect, value } };
        }),
      };
      const tagRegistry = loadTagRegistry(
        [...content.enemyTags.values()].map((tag) =>
          tag.id === configuredTag.id ? configuredTag : tag,
        ),
      );
      return advanceCombat(
        createCombatState(
          'nephalem-oni-safe-integer',
          [
            nephalemActor('nephalem-safe-integer', [
              {
                id: 'race:nephalem-conviction',
                category: 'buff',
                potency: 2,
                counter: 0,
                persistent: true,
              },
            ]),
            actor('enemy-safe-integer', 'enemy', {
              actions: [],
              position: { x: 1, y: 0 },
              nextEventAt: 10_000,
            }),
          ],
          5,
          {},
          tagRegistry,
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
    };

    expect(() =>
      run({ kind: 'pull', baseDistance: Number.MAX_SAFE_INTEGER, distancePerStack: 1 }, 1),
    ).toThrow('Area movement distance exceeds the safe integer range.');
    expect(() =>
      run({ kind: 'pull', baseDistance: 0, distancePerStack: 0 }, Number.MAX_SAFE_INTEGER),
    ).toThrow('Area status potency exceeds the safe integer range.');
  });

  it('uses the base field before a conviction stack exists', () => {
    const content = loadOfficialContent();
    const initial = createCombatState(
      'nephalem-oni-base-field',
      [
        nephalemActor('nephalem-oni-base'),
        actor('enemy-base-field', 'enemy', {
          actions: [],
          position: { x: 1, y: 0 },
          nextEventAt: 10_000,
        }),
      ],
      2,
      {},
      [...content.enemyTags.values()],
    );
    delete initial.statusRegistry;
    const result = advanceCombat(initial, 0);
    const target = result.actors.find(({ id }) => id === 'enemy-base-field')!;

    expect(target.position).toEqual({ x: 0, y: 0 });
    expect(target.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 1 }),
        expect.objectContaining({ id: 'core:rooted', potency: 1 }),
      ]),
    );
  });

  it('uses canonical Potency 1 for legacy conviction stacks missing the value', () => {
    const content = loadOfficialContent();
    const initial = createCombatState(
      'nephalem-oni-legacy-conviction',
      [
        nephalemActor('nephalem-legacy-conviction', [
          {
            id: 'race:nephalem-conviction',
            category: 'buff',
            counter: 0,
            persistent: true,
          },
        ]),
        actor('enemy-legacy-conviction', 'enemy', {
          actions: [],
          position: { x: 2, y: 0 },
          nextEventAt: 10_000,
        }),
      ],
      6,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const source = initial.actors.find(({ id }) => id === 'player:nephalem-legacy-conviction')!;
    delete source.effects.find(({ id }) => id === 'race:nephalem-conviction')!.potency;
    const result = advanceCombat(initial, 0);
    const target = result.actors.find(({ id }) => id === 'enemy-legacy-conviction')!;

    expect(target.position).toEqual({ x: 0, y: 0 });
    expect(target.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness', potency: 2 }),
        expect.objectContaining({ id: 'core:rooted', potency: 2 }),
      ]),
    );
  });

  it('gains one persistent conviction stack per victory without retriggering a finished fight', () => {
    const content = loadOfficialContent();
    const race = content.races.get('nephalem')!;
    const oniTag = content.enemyTags.get('race:nephalem-oni-potency')!;
    const tagRegistry = [...content.enemyTags.values()];
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const battle = (
      id: string,
      effects: AppliedCombatEffect[] = [],
      tags: EnemyTagDefinition[] = tagRegistry,
    ) =>
      createCombatState(
        id,
        [
          {
            ...nephalemActor('persistent-nephalem', effects),
            actions: [strike],
            actionPriority: [strike.id],
          },
          actor(`enemy-${id}`, 'enemy', {
            hp: { current: 1, maximum: 1 },
            actions: [],
            nextEventAt: 10_000,
          }),
        ],
        3,
        {},
        tags,
        statusRegistry,
      );

    expect(race.combatTags).toContain('race:nephalem-oni-potency');
    const first = advanceCombat(battle('victory-one'), 0);
    const firstActor = first.actors.find(({ id }) => id === 'player:persistent-nephalem')!;
    const firstConviction = firstActor.effects.find(({ id }) => id === 'race:nephalem-conviction')!;
    expect(first.winner).toBe('party');
    expect(firstConviction).toMatchObject({
      potency: 1,
      counter: 0,
      persistent: true,
      sourcePotencies: { 'player:persistent-nephalem': 1 },
    });
    const afterFinishedAdvance = advanceCombat(first, 10_000);
    expect(
      afterFinishedAdvance.actors
        .find(({ id }) => id === 'player:persistent-nephalem')!
        .effects.find(({ id }) => id === 'race:nephalem-conviction')?.potency,
    ).toBe(1);

    const second = advanceCombat(battle('victory-two', [firstConviction]), 0);
    expect(
      second.actors
        .find(({ id }) => id === 'player:persistent-nephalem')!
        .effects.find(({ id }) => id === 'race:nephalem-conviction'),
    ).toMatchObject({
      potency: 2,
      counter: 0,
      persistent: true,
      sourcePotencies: { 'player:persistent-nephalem': 2 },
    });

    const missingSourceTag: EnemyTagDefinition = {
      ...oniTag,
      modifiers: oniTag.modifiers.map((modifier) => {
        if (modifier.event !== 'combat.victory') return modifier;
        const value = structuredClone(modifier.effect.value) as Record<string, unknown>;
        value.sourcePath = 'actor.missing-id';
        return { ...modifier, effect: { ...modifier.effect, value } };
      }),
    };
    const missingSourceRegistry = loadTagRegistry(
      tagRegistry.map((tag) => (tag.id === oniTag.id ? missingSourceTag : tag)),
    );
    const missingSourceVictory = advanceCombat(
      battle('victory-missing-source', [], missingSourceRegistry),
      0,
    );
    expect(
      missingSourceVictory.actors
        .find(({ id }) => id === 'player:persistent-nephalem')!
        .effects.some(({ id }) => id === 'race:nephalem-conviction'),
    ).toBe(false);

    const unexpectedVictoryTag = {
      ...oniTag,
      modifiers: oniTag.modifiers.map((modifier) =>
        modifier.event === 'combat.victory'
          ? {
              ...modifier,
              effect: {
                type: 'on_self_effect',
                value: { id: 'core:attack-increase', category: 'buff', potency: 1, counter: 1 },
              },
            }
          : modifier,
      ),
    } as unknown as EnemyTagDefinition;
    const unexpectedVictoryRegistry = tagRegistry.map((tag) =>
      tag.id === oniTag.id ? unexpectedVictoryTag : tag,
    );
    const unexpectedVictory = advanceCombat(
      battle('victory-unexpected-reaction', [], unexpectedVictoryRegistry),
      0,
    );
    expect(
      unexpectedVictory.actors
        .find(({ id }) => id === 'player:persistent-nephalem')!
        .effects.some(({ id }) => id === 'race:nephalem-conviction'),
    ).toBe(false);
  });

  it('lets declarative Aura sixth sense repeatedly react to blind-spot attacks without a charge', () => {
    const senseTag: EnemyTagDefinition = {
      id: 'test:aura-sixth-sense',
      category: 'affinity',
      name: 'Aura sixth sense',
      description: 'React to blind-spot attacks.',
      origin: 'energy:aura',
      activationConditions: [],
      eventsObserved: ['attack.hit'],
      modifiers: [
        {
          id: 'aura-sixth-sense-reaction',
          event: 'attack.hit',
          conditions: [
            { path: 'attack.properties', op: 'includes', value: 'blind_spot' },
            { path: 'attack.properties', op: 'not_includes', value: 'inevitable' },
          ],
          interactionId: 'energy:aura-sixth-sense-reaction',
          potency: 1,
          priority: 100,
          effect: {
            type: 'forced_evasion',
            value: { message: 'Aura sixth sense reacts to the blind spot.' },
          },
        },
      ],
      interactions: [
        {
          id: 'energy:aura-sixth-sense-reaction',
          counterplay: 'Only actions marked blind_spot trigger the reaction.',
        },
      ],
      requirements: [],
      properties: ['aura', 'sixth-sense'],
    };
    const registry = loadTagRegistry([...BASE_ENEMY_TAGS, senseTag]);
    const run = (properties: string[], durationMs: number) => {
      const action: CombatAction = {
        ...strike,
        id: `test:sixth-sense-${properties.join('-') || 'ordinary'}`,
        intervalMs: 1_000,
        properties,
        damage: { ...strike.damage!, properties },
      };
      const observer = actor('a-aura-equal-heavens', 'party', {
        tags: [senseTag.id],
        actions: [],
        actionPriority: [],
      });
      const attacker = actor('z-blind-spot-attacker', 'enemy', {
        actions: [action],
        actionPriority: [action.id],
      });
      return advanceCombat(
        createCombatState(
          `aura-sixth-sense:${properties.join('-')}`,
          [observer, attacker],
          702,
          {},
          registry,
        ),
        durationMs,
      ).log.filter(({ actionId }) => actionId === action.id);
    };

    const blindSpotAttacks = run(['blind_spot'], 1_000);
    expect(blindSpotAttacks).toHaveLength(2);
    expect(blindSpotAttacks.map(({ evaded }) => evaded)).toEqual([true, true]);
    expect(blindSpotAttacks[0]?.effectsApplied).toContain(
      'forced-evasion:energy:aura-sixth-sense-reaction',
    );
    expect(
      blindSpotAttacks[0]?.effectsApplied.some((effect) => effect.startsWith('charge-consumed:')),
    ).toBe(false);
    expect(run([], 0)[0]?.evaded).toBe(false);
    expect(run(['blind_spot', 'inevitable'], 0)[0]?.evaded).toBe(false);
  });

  it('integrates Equal to Heavens sixth sense with the official Quarry Stalker ambush', () => {
    const content = loadOfficialContent();
    const stalkerDefinition = content.enemies.get('core:quarry-stalker')!;
    const pounce = stalkerDefinition.actions[0]!;
    expect(pounce.properties).toContain('blind_spot');

    const equalToHeavens = actor('a-aura-equal-to-heavens', 'party', {
      tags: ['energy:aura-sixth-sense'],
      actions: [],
      actionPriority: [],
    });
    const stalker = actor('z-quarry-stalker', 'enemy', {
      tags: [...stalkerDefinition.tags],
      actions: [{ ...pounce, accuracy: 1 }],
      actionPriority: [pounce.id],
      attributes: { ...actor('stalker-stats', 'enemy').attributes, speed: 20 },
    });
    const initial = createCombatState(
      'equal-to-heavens-blind-spot',
      [equalToHeavens, stalker],
      703,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const firstAttack = advanceCombat(initial, 0);
    const secondAttack = advanceCombat(firstAttack, 700);
    const pounceAttacks = secondAttack.log.filter(({ actionId }) => actionId === pounce.id);

    expect(pounceAttacks.length).toBeGreaterThanOrEqual(2);
    expect(pounceAttacks.every(({ evaded }) => evaded)).toBe(true);
    expect(pounceAttacks[0]?.message).toContain('Sexto Sentido de Aura');
    expect(pounceAttacks[0]?.effectsApplied).toContain(
      'forced-evasion:energy:aura-sixth-sense-reaction',
    );
    expect(
      pounceAttacks[0]?.effectsApplied.some((effect) => effect.startsWith('charge-consumed:')),
    ).toBe(false);
  });

  it('uses the Celestial premonition to evade one official surprise attack per combat', () => {
    const content = loadOfficialContent();
    const stalkerDefinition = content.enemies.get('core:quarry-stalker')!;
    const pounce = stalkerDefinition.actions[0]!;
    expect(pounce.properties).toContain('surprise');

    const celestial = actor('a-celestial', 'party', {
      tags: ['energy:unaffiliated-premonition'],
      actions: [],
      actionPriority: [],
      hp: { current: 500, maximum: 500 },
    });
    const stalker = actor('z-stalker', 'enemy', {
      tags: [...stalkerDefinition.tags],
      actions: [{ ...pounce, accuracy: 1 }],
      actionPriority: [pounce.id],
      attributes: { ...actor('stalker-stats', 'enemy').attributes, speed: 20 },
    });
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const initial = createCombatState(
      'celestial-premonition',
      [celestial, stalker],
      401,
      {},
      [...content.enemyTags.values()],
      statusRegistry,
    );

    expect(
      initial.actors
        .find(({ id }) => id === celestial.id)
        ?.effects.some(({ id }) => id === 'energy:unaffiliated-premonition'),
    ).toBe(true);

    const firstAttack = advanceCombat(initial, 0);
    expect(firstAttack.log.find(({ actionId }) => actionId === pounce.id)).toMatchObject({
      evaded: true,
      damageFinal: 0,
      effectsApplied: expect.arrayContaining([
        'charge-consumed:energy:unaffiliated-premonition',
        'forced-evasion:energy:celestial-premonition-reaction',
      ]),
    });
    expect(
      firstAttack.actors
        .find(({ id }) => id === celestial.id)
        ?.effects.some(({ id }) => id === 'energy:unaffiliated-premonition'),
    ).toBe(false);

    const secondAttack = advanceCombat(firstAttack, 700);
    const pounceAttacks = secondAttack.log.filter(({ actionId }) => actionId === pounce.id);
    expect(pounceAttacks.at(-1)).toMatchObject({
      evaded: false,
      damageFinal: expect.any(Number),
    });
    expect(pounceAttacks.at(-1)?.timeMs).toBeGreaterThan(0);
    expect(pounceAttacks[0]?.message).toContain('Prenúncio Celestial');
    expect(pounceAttacks[0]?.message).not.toContain('se torna uma ilusão');
  });

  it.each([
    { properties: [], label: 'ordinary attacks' },
    { properties: ['surprise', 'inevitable'], label: 'inevitable attacks' },
  ])('keeps premonition charges for $label', ({ properties }) => {
    const content = loadOfficialContent();
    const pounce: CombatAction = {
      id: `test:${properties.join('-') || 'ordinary'}-attack`,
      name: 'Test attack',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties,
      damage: {
        amount: 10,
        channel: 'physical',
        properties,
        origin: { kind: 'ability', id: 'test:attack' },
      },
    };
    const celestial = actor('a-celestial', 'party', {
      tags: ['energy:unaffiliated-premonition'],
      actions: [],
      actionPriority: [],
    });
    const attacker = actor('z-attacker', 'enemy', {
      actions: [pounce],
      actionPriority: [pounce.id],
    });
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const result = advanceCombat(
      createCombatState(
        `premonition-${properties.join('-') || 'ordinary'}`,
        [celestial, attacker],
        402,
        {},
        [...content.enemyTags.values()],
        statusRegistry,
      ),
      0,
    );

    expect(result.log.find(({ actionId }) => actionId === pounce.id)?.evaded).toBe(false);
    expect(
      result.actors
        .find(({ id }) => id === celestial.id)
        ?.effects.some(({ id }) => id === 'energy:unaffiliated-premonition'),
    ).toBe(true);
  });

  it('keeps the Celestial premonition ready in long combats until its surprise reaction is used', () => {
    const content = loadOfficialContent();
    const celestial = actor('a-celestial', 'party', {
      tags: ['energy:unaffiliated-premonition'],
      actions: [],
      actionPriority: [],
    });
    const opponent = actor('z-opponent', 'enemy', { actions: [], actionPriority: [] });
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const result = advanceCombat(
      createCombatState(
        'long-celestial-premonition',
        [celestial, opponent],
        404,
        {},
        [...content.enemyTags.values()],
        statusRegistry,
      ),
      100_000,
    );

    expect(
      result.actors
        .find(({ id }) => id === celestial.id)
        ?.effects.find(({ id }) => id === 'energy:unaffiliated-premonition'),
    ).toMatchObject({ counter: 99, persistent: false, expiresAt: undefined });
  });

  it('lets Yordles enact one selected non-damaging dream rule by spending twelve Cargas', () => {
    const content = loadOfficialContent();
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const environmentObserver: EnemyTagDefinition = {
      id: 'test:yordle-environment-observer',
      name: 'Environmental rule listener',
      description: 'Reacts when a rule of reality changes.',
      category: 'behavior',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['environment.changed'],
      modifiers: [
        {
          id: 'test:yordle-environment-observer:blessing',
          event: 'environment.changed',
          conditions: [],
          interactionId: 'test:yordle-environment-observer:blessing',
          potency: 1,
          priority: 1,
          effect: {
            type: 'on_self_effect',
            value: { id: 'core:blessing', category: 'buff', potency: 1, counter: 2 },
          },
        },
      ],
      interactions: [
        { id: 'test:yordle-environment-observer:blessing', counterplay: 'test event' },
      ],
      requirements: [],
      properties: [],
    };
    const cases = [
      {
        preference: 'folded-space',
        property: 'movementDistanceMultiplier',
        multiplier: 0.5,
      },
      {
        preference: 'time-dilation',
        property: 'actionIntervalMultiplier',
        multiplier: 2,
      },
    ] as const;

    for (const [index, dreamRule] of cases.entries()) {
      const action = {
        id: `race:yordle:dream-${dreamRule.preference}`,
        name: 'Colhedor de Sonhos',
        kind: 'support',
        target: 'self',
        intervalMs: 1_000,
        accuracy: 1,
        maxUsesPerCombat: 1,
        requirements: [
          {
            path: 'actor.racialPreferences.yordleDreamRule',
            operator: 'eq',
            value: dreamRule.preference,
          },
        ],
        properties: ['requires-charge-12', 'dream-rule'],
        environmentChanges: [{ property: dreamRule.property, multiplier: dreamRule.multiplier }],
      } as unknown as CombatAction;
      const state = advanceCombat(
        createCombatState(
          `yordle-dream-rule-${index}`,
          [
            actor('a-yordle', 'party', {
              speciesId: 'yordle',
              tags: [environmentObserver.id],
              racialPreferences: { yordleDreamRule: dreamRule.preference },
              actions: [action],
              actionPriority: [action.id],
              effects: [{ id: 'core:charge', category: 'buff', potency: 24, counter: 99 }],
            }),
            actor('z-dream-target', 'enemy', { actions: [], actionPriority: [] }),
          ],
          900 + index,
          {},
          [...content.enemyTags.values(), environmentObserver],
          statusRegistry,
        ),
        0,
      );
      expect(state.environment[dreamRule.property]).toBe(dreamRule.multiplier);
      expect(state.actors.find(({ id }) => id === 'a-yordle')?.effects).toContainEqual(
        expect.objectContaining({ id: 'core:charge', potency: 12 }),
      );
      expect(state.log.find(({ actionId }) => actionId === action.id)?.effectsApplied).toContain(
        `environment:${dreamRule.property}×${dreamRule.multiplier}`,
      );
      expect(state.actors.find(({ id }) => id === 'a-yordle')?.effects).toContainEqual(
        expect.objectContaining({ id: 'core:blessing', potency: 1 }),
      );

      const continued = advanceCombat(state, 4_000);
      expect(continued.environment[dreamRule.property]).toBe(dreamRule.multiplier);
      expect(continued.log.filter(({ actionId }) => actionId === action.id)).toHaveLength(1);
    }
  });

  it('builds the Yordle dream reserve through real hits and invokes the configured rule', () => {
    const content = loadOfficialContent();
    const yordle = content.races.get('yordle')!;
    const dreamAction = yordle.combatActions!.find(
      ({ id }) => id === 'race:yordle:dream-folded-space',
    )!;
    const state = advanceCombat(
      createCombatState(
        'yordle-dream-through-combat',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            tags: yordle.combatTags,
            racialPreferences: { yordleDreamRule: 'folded-space' },
            actions: [dreamAction, strike],
            actionPriority: [dreamAction.id, strike.id],
          }),
          actor('z-dream-target', 'enemy', {
            actions: [],
            actionPriority: [],
            hp: { current: 100_000, maximum: 100_000 },
          }),
        ],
        904,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      12_000,
    );

    expect(state.environment.movementDistanceMultiplier).toBe(0.5);
    expect(
      state.log.some(
        ({ actorId, actionId }) => actorId === 'a-yordle' && actionId === dreamAction.id,
      ),
    ).toBe(true);
    expect(
      state.log.filter(({ actorId, actionId }) => actorId === 'a-yordle' && actionId === strike.id)
        .length,
    ).toBeGreaterThanOrEqual(12);
  });

  it('does not enact a Yordle dream rule without twelve Cargas', () => {
    const content = loadOfficialContent();
    const action = content.races
      .get('yordle')!
      .combatActions!.find(({ id }) => id === 'race:yordle:dream-folded-space')!;
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const state = advanceCombat(
      createCombatState(
        'yordle-dream-rule-insufficient-charge',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            racialPreferences: { yordleDreamRule: 'folded-space' },
            actions: [action],
            actionPriority: [action.id],
            effects: [{ id: 'core:charge', category: 'buff', potency: 11, counter: 99 }],
          }),
          actor('z-dream-target', 'enemy', { actions: [], actionPriority: [] }),
        ],
        902,
        {},
        [...content.enemyTags.values()],
        statusRegistry,
      ),
      0,
    );

    expect(state.environment.movementDistanceMultiplier).toBeUndefined();
    expect(state.actors.find(({ id }) => id === 'a-yordle')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 11 }),
    );
    expect(state.log).toContainEqual(
      expect.objectContaining({ actorId: 'a-yordle', kind: 'action_skipped' }),
    );
  });

  it('keeps environmental multipliers finite when declared changes would overflow', () => {
    const content = loadOfficialContent();
    const action = {
      id: 'test:overflowing-environment-change',
      name: 'Overflowing fold',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['requires-charge-12'],
      environmentChanges: [
        { property: 'movementDistanceMultiplier', multiplier: Number.MAX_VALUE },
      ],
    } as unknown as CombatAction;
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const state = advanceCombat(
      createCombatState(
        'overflowing-environment-change',
        [
          actor('a-yordle', 'party', {
            actions: [action],
            actionPriority: [action.id],
            effects: [{ id: 'core:charge', category: 'buff', potency: 12, counter: 99 }],
          }),
          actor('z-environment-target', 'enemy', { actions: [], actionPriority: [] }),
        ],
        903,
        { movementDistanceMultiplier: Number.MAX_VALUE },
        [...content.enemyTags.values()],
        statusRegistry,
      ),
      0,
    );

    expect(state.environment.movementDistanceMultiplier).toBe(Number.MAX_VALUE);
    expect(Number.isFinite(state.environment.movementDistanceMultiplier)).toBe(true);
    expect(state.log.find(({ actionId }) => actionId === action.id)?.effectsApplied).not.toContain(
      'environment:movementDistanceMultiplier×1.7976931348623157e+308',
    );
  });

  it('rejects third-party buffs and pact actions for Yordles while preserving self-buffs', () => {
    const content = loadOfficialContent();
    const yordle = content.races.get('yordle')!;
    const outsideBlessing: CombatAction = {
      id: 'test:outside-blessing',
      name: 'Outside blessing',
      kind: 'support',
      target: 'ally',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:protection', category: 'buff', potency: 2, counter: 2 }],
    };
    const prohibitedOaths = ['pact', 'vow', 'divine-vow', 'profane-vow'].map(
      (property): CombatAction => ({
        id: `test:yordle-${property}`,
        name: property,
        kind: 'support',
        target: 'self',
        intervalMs: 1_000,
        accuracy: 1,
        properties: [property],
        effects: [{ id: 'core:blessing', category: 'buff', potency: 3, counter: 2 }],
      }),
    );
    const yordleSelfBuff: CombatAction = {
      id: 'test:yordle-self-buff',
      name: 'Self blessing',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:haste', category: 'buff', potency: 1, counter: 2 }],
    };
    const state = advanceCombat(
      createCombatState(
        'yordle-personal-space',
        [
          actor('a-ally', 'party', {
            actions: [outsideBlessing],
            actionPriority: [outsideBlessing.id],
          }),
          actor('b-yordle', 'party', {
            speciesId: 'yordle',
            tags: yordle.combatTags,
            actions: [...prohibitedOaths, yordleSelfBuff],
            actionPriority: [...prohibitedOaths.map(({ id }) => id), yordleSelfBuff.id],
          }),
          actor('z-enemy', 'enemy', { actions: [], actionPriority: [] }),
        ],
        905,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    const resolvedYordle = state.actors.find(({ id }) => id === 'b-yordle')!;
    expect(resolvedYordle.effects.map(({ id }) => id)).toContain('core:haste');
    expect(resolvedYordle.effects.map(({ id }) => id)).not.toContain('core:protection');
    expect(resolvedYordle.effects.map(({ id }) => id)).not.toContain('core:blessing');
    for (const oath of prohibitedOaths) {
      expect(
        state.log.some(({ actorId, actionId }) => actorId === 'b-yordle' && actionId === oath.id),
      ).toBe(false);
    }
  });

  it('changes declared body height and restores it after the form expires', () => {
    const transform = {
      id: 'race:yordle:gigantified-form',
      category: 'transformation',
      potency: 1,
      counter: 2,
      mechanics: {
        durationUnit: 'turns',
        operations: [
          {
            trigger: 'on_apply',
            operation: 'transform_actor',
            side: 'unchanged',
            heightMeters: 10,
            restoreOnExpire: true,
          },
        ],
      },
    } as unknown as AppliedCombatEffect;
    const action: CombatAction = {
      id: 'race:yordle:grow',
      name: 'Grow',
      kind: 'support',
      target: 'self',
      intervalMs: 5_000,
      accuracy: 1,
      maxUsesPerCombat: 1,
      effects: [transform],
    };
    const initial = createCombatState(
      'yordle-growth-restores-height',
      [
        actor('a-yordle', 'party', {
          speciesId: 'yordle',
          ...({ heightMeters: 0.39 } as unknown as Partial<CombatActor>),
          actions: [action, strike],
          actionPriority: [action.id, strike.id],
        }),
        actor('z-enemy', 'enemy', { actions: [], actionPriority: [], nextEventAt: 5_000 }),
      ],
      909,
    );

    const grown = advanceCombat(initial, 0);
    expect((grown.actors[0] as CombatActor & { heightMeters?: number }).heightMeters).toBe(10);
    const returned = advanceCombat(grown, 6_000);
    expect((returned.actors[0] as CombatActor & { heightMeters?: number }).heightMeters).toBe(0.39);
  });

  it('removes temporary height when a form expires from an actor without a stored height', () => {
    const transform: AppliedCombatEffect = {
      id: 'test:height-form',
      category: 'transformation',
      potency: 1,
      counter: 1,
      mechanics: {
        durationUnit: 'turns',
        operations: [
          {
            trigger: 'on_apply',
            operation: 'transform_actor',
            side: 'unchanged',
            heightMeters: 3,
            restoreOnExpire: true,
          },
        ],
      },
    };
    const action: CombatAction = {
      id: 'test:height-form-action',
      name: 'Take form',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [transform],
    };
    const grown = advanceCombat(
      createCombatState(
        'height-form-no-original-height',
        [
          actor('transformer', 'party', {
            actions: [action],
            actionPriority: [action.id],
          }),
          actor('foe', 'enemy', { actions: [], actionPriority: [] }),
        ],
        914,
      ),
      0,
    );
    expect(grown.actors[0]?.heightMeters).toBe(3);

    const returned = advanceCombat(grown, 1_000);
    expect(returned.actors[0]?.heightMeters).toBeUndefined();
  });

  it('restores legacy saved transformations that do not contain the optional height field', () => {
    const actorWithLegacyForm = actor('legacy-transform', 'party', {
      speciesId: 'transformed',
      tags: [],
      heightMeters: 4,
      effects: [
        {
          id: 'test:legacy-form',
          category: 'transformation',
          potency: 1,
          counter: 0,
          expiresAt: 0,
          actorRestore: { side: 'party', speciesId: 'original', tags: [] },
        },
      ],
      actions: [],
      actionPriority: [],
    });
    const restored = advanceCombat(
      createCombatState(
        'legacy-transform-restore',
        [actorWithLegacyForm, actor('foe', 'enemy', { actions: [], actionPriority: [] })],
        915,
      ),
      0,
    );

    expect(restored.actors[0]).toMatchObject({
      side: 'party',
      speciesId: 'original',
      tags: [],
      heightMeters: 4,
    });
    expect(restored.actors[0]?.effects).toEqual([]);
  });

  it('releases persistent servants immediately when their true-name master dies', () => {
    const tagId = 'test:released-servant-reaction';
    const rewardId = 'test:released-servant-reward';
    const tag = reactionTag(tagId, [
      reactionRule(
        `${tagId}:reward-release`,
        'status.removed',
        'status_stack',
        {
          status: { id: rewardId, category: 'buff', potency: 1, counter: 2 },
          potencyPerTrigger: 1,
          sourcePath: 'actor.id',
        },
        [
          { path: 'status.id', op: 'eq', value: 'core:true-name-servitude' },
          { path: 'cause', op: 'eq', value: 'source_dead' },
          { path: 'removalOperation', op: 'eq', value: 'releaseWhenSourceDead' },
        ],
      ),
    ]);
    const master = actor('a-master', 'party', {
      hp: { current: 1, maximum: 100 },
      actions: [],
      actionPriority: [],
      nextEventAt: 1_000,
    });
    const servant = actor('b-servant', 'party', {
      speciesId: 'kitsune',
      tags: [tagId],
      effects: [
        {
          id: 'core:true-name-servitude',
          category: 'control',
          potency: 1,
          counter: 1,
          persistent: true,
          sourceActorId: master.id,
          mechanics: {
            actionRules: { forbidTargetSource: true },
            releaseWhenSourceDead: true,
            operations: [
              {
                trigger: 'on_apply',
                operation: 'transform_actor',
                side: 'source',
                restoreOnExpire: true,
              },
            ],
          },
          actorRestore: { side: 'enemy', speciesId: 'kitsune', tags: [tagId] },
        },
      ],
      actions: [],
      actionPriority: [],
      nextEventAt: 1_000,
    });
    const executeMaster: CombatAction = {
      id: 'test:kill-master',
      name: 'Kill the master',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'true',
        properties: [],
        origin: { kind: 'ability', id: 'test:kill-master' },
      },
    };
    const hunter = actor('z-hunter', 'enemy', {
      actions: [executeMaster],
      actionPriority: [executeMaster.id],
      nextEventAt: 0,
    });

    const state = advanceCombat(
      createCombatState(
        'true-name-master-death',
        [master, servant, hunter],
        1_976,
        {},
        loadTagRegistry([...BASE_ENEMY_TAGS, tag]),
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === master.id)?.state).toBe('dead');
    expect(state.actors.find(({ id }) => id === servant.id)).toMatchObject({
      side: 'enemy',
      speciesId: 'kitsune',
    });
    expect(state.actors.find(({ id }) => id === servant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:true-name-servitude' }),
    );
    expect(state.actors.find(({ id }) => id === servant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: rewardId }),
    );
    expect(state.log.at(-1)?.effectsApplied).toContain(`${servant.id}:${rewardId}`);
  });

  it('grants attribute-scaled guaranteed evasions when a status is applied', () => {
    const shrinkingForm = {
      id: 'race:yordle:miniaturized-form',
      category: 'transformation',
      potency: 1,
      counter: 99,
      mechanics: {
        durationUnit: 'turns',
        operations: [
          {
            trigger: 'on_apply',
            operation: 'grant_guarantees',
            target: 'self',
            guarantee: 'evasions',
            attribute: 'speed',
            amountPerAttribute: 1,
          },
        ],
      },
    } as unknown as AppliedCombatEffect;
    const action: CombatAction = {
      id: 'race:yordle:shrink',
      name: 'Shrink',
      kind: 'support',
      target: 'self',
      intervalMs: 5_000,
      accuracy: 1,
      effects: [shrinkingForm],
    };
    const initial = createCombatState(
      'yordle-shrink-grants-evasions',
      [
        actor('a-yordle', 'party', {
          speciesId: 'yordle',
          attributes: {
            vigor: 10,
            resistance: 0,
            speed: 3,
            dexterity: 10,
            precision: 10,
            strength: 10,
          },
          guarantees: { hits: 0, semiHits: 0, evasions: 0 },
          actions: [action],
          actionPriority: [action.id],
        }),
        actor('z-enemy', 'enemy', {
          actions: [strike],
          actionPriority: [strike.id],
          nextEventAt: 1_000,
        }),
      ],
      911,
    );

    const readied = advanceCombat(initial, 0);
    expect(readied.actors.find(({ id }) => id === 'a-yordle')?.guarantees?.evasions).toBe(3);
    const attacked = advanceCombat(readied, 1_000);
    expect(attacked.log).toContainEqual(
      expect.objectContaining({ actorId: 'z-enemy', hit: true, evaded: true }),
    );
    expect(attacked.actors.find(({ id }) => id === 'a-yordle')?.guarantees?.evasions).toBe(2);
  });

  it('can grant a source actor an attribute-scaled guaranteed hit through the universal operation', () => {
    const targetStatus: CombatStatusDefinition = {
      id: 'test:source-guarantee',
      payload: {
        system: 'status-effect',
        mechanics: {
          operations: [
            {
              trigger: 'on_apply',
              operation: 'grant_guarantees',
              target: 'source',
              guarantee: 'hits',
              attribute: 'strength',
              amountPerAttribute: 0.5,
            },
          ],
        },
      },
    };
    const action: CombatAction = {
      id: 'test:mark-target',
      name: 'Mark',
      kind: 'support',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: targetStatus.id, category: 'racial', counter: 1 }],
    };
    const state = advanceCombat(
      createCombatState(
        'source-guarantee',
        [
          actor('source', 'party', {
            attributes: {
              vigor: 10,
              resistance: 0,
              speed: 10,
              dexterity: 10,
              precision: 10,
              strength: 4,
            },
            actions: [action],
            actionPriority: [action.id],
          }),
          actor('target', 'enemy', { actions: [], actionPriority: [] }),
        ],
        913,
        {},
        undefined,
        [targetStatus],
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'source')?.guarantees).toEqual({
      hits: 2,
      semiHits: 0,
      evasions: 0,
    });
    expect(state.actors.find(({ id }) => id === 'target')?.guarantees).toBeUndefined();
  });
});

describe('Yordle Polymorph in automatic combat', () => {
  const content = loadOfficialContent();
  const race = content.races.get('yordle')!;
  const statuses = [...content.effects.values()] as unknown as CombatStatusDefinition[];

  it('stuns a Yordle for one turn when struck by a mass-strength attack', () => {
    const massStrengthStrike: CombatAction = {
      ...strike,
      id: 'test:mass-strength-strike',
      kind: 'ranged',
      properties: ['ranged'],
      damage: { ...strike.damage!, properties: ['mass-strength', 'ranged'] },
    };
    expect(
      evaluateTagEffects(
        race.combatTags ?? [],
        'damage.received',
        {
          action: massStrengthStrike,
          attacker: actor('z-attacker', 'enemy'),
          defender: actor('a-yordle', 'party', { speciesId: 'yordle' }),
        },
        [...content.enemyTags.values()],
      ),
    ).toContainEqual(
      expect.objectContaining({
        type: 'on_self_effect',
        ruleId: 'yordle-capture-mass-strength-stun',
      }),
    );
    const state = advanceCombat(
      createCombatState(
        'yordle-mass-strength-stun',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            tags: race.combatTags,
            actions: [],
            actionPriority: [],
          }),
          actor('z-attacker', 'enemy', {
            actions: [massStrengthStrike],
            actionPriority: [massStrengthStrike.id],
          }),
        ],
        917,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );
    expect(state.log).toContainEqual(
      expect.objectContaining({ actorId: 'z-attacker', targetId: 'a-yordle', kind: 'attack' }),
    );
    expect(state.actors.find(({ id }) => id === 'a-yordle')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:stun', category: 'control', potency: 1, counter: 1 }),
    );

    const ordinaryRangedStrike: CombatAction = {
      ...massStrengthStrike,
      id: 'test:ordinary-ranged-strike',
      damage: { ...massStrengthStrike.damage!, properties: ['ranged'] },
    };
    const ordinary = advanceCombat(
      createCombatState(
        'yordle-ordinary-ranged-hit',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            tags: race.combatTags,
            actions: [],
            actionPriority: [],
          }),
          actor('z-attacker', 'enemy', {
            actions: [ordinaryRangedStrike],
            actionPriority: [ordinaryRangedStrike.id],
          }),
        ],
        918,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );
    expect(ordinary.actors.find(({ id }) => id === 'a-yordle')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:stun' }),
    );
  });

  it('teleports only the Yordle three meters away from its combat target once', () => {
    const teleport = race.combatActions!.find(({ id }) => id === 'race:yordle:short-teleport')!;
    const state = advanceCombat(
      createCombatState(
        'yordle-short-teleport',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            tags: race.combatTags,
            actions: [teleport],
            actionPriority: [teleport.id],
          }),
          actor('z-enemy', 'enemy', { actions: [], actionPriority: [] }),
        ],
        916,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'a-yordle')).toMatchObject({
      position: { x: -2, y: 0 },
      movementState: 'teleported',
      actionUseCounts: {
        [`combat:${teleport.id}`]: 1,
        [`${teleport.id}:z-enemy`]: 1,
      },
    });
    expect(state.actors.find(({ id }) => id === 'z-enemy')?.position).toEqual({ x: 1, y: 0 });
    expect(state.log).toContainEqual(
      expect.objectContaining({
        actorId: 'a-yordle',
        actionId: teleport.id,
        effectsApplied: expect.arrayContaining(['movement:teleport:3']),
      }),
    );
  });

  it('keeps a Yordle attack nonlethal until its party is threatened', () => {
    const lethal = {
      ...strike,
      id: 'test:yordle-high-damage',
      damage: { ...strike.damage!, amount: 25 },
    };
    const state = advanceCombat(
      createCombatState(
        'yordle-nonlethal-boundary',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            tags: race.combatTags,
            actions: [lethal],
            actionPriority: [lethal.id],
          }),
          actor('z-target', 'enemy', { hp: { current: 40, maximum: 40 }, actions: [] }),
        ],
        919,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'z-target')).toMatchObject({
      state: 'alive',
      hp: { current: 20 },
    });
    expect(state.log).toContainEqual(
      expect.objectContaining({
        actorId: 'a-yordle',
        targetId: 'z-target',
        effectsApplied: expect.arrayContaining(['nonlethal:z-target']),
      }),
    );
  });

  it('allows lethal defense against party aggressors but never through a racial action', () => {
    const enemyStrike: CombatAction = {
      ...strike,
      id: 'test:enemy-threatens-yordle-party',
      intervalMs: 10_000,
      maxUsesPerCombat: 1,
      damage: { ...strike.damage!, amount: 10 },
    };
    const ordinaryYordleStrike = {
      ...strike,
      id: 'test:yordle-defensive-attack',
      damage: { ...strike.damage!, amount: 500 },
    };
    const createThreatenedParty = (attack: CombatAction) =>
      createCombatState(
        `yordle-defends:${attack.id}`,
        [
          actor('a-ally', 'party', { actions: [], actionPriority: [] }),
          actor('b-enemy', 'enemy', {
            actions: [enemyStrike],
            actionPriority: [enemyStrike.id],
            hp: { current: 40, maximum: 40 },
          }),
          actor('z-yordle', 'party', {
            speciesId: 'yordle',
            tags: race.combatTags,
            actions: [attack],
            actionPriority: [attack.id],
            nextEventAt: 1_000,
          }),
        ],
        920,
        {},
        [...content.enemyTags.values()],
        statuses,
      );

    const ordinaryThreatened = advanceCombat(createThreatenedParty(ordinaryYordleStrike), 0);
    const ordinaryDefense = advanceCombat(ordinaryThreatened, 1_000);
    expect(ordinaryDefense.log).toContainEqual(
      expect.objectContaining({ actorId: 'b-enemy', targetId: 'a-ally', kind: 'attack' }),
    );
    expect(
      ordinaryDefense.actors.find(({ id }) => id === 'z-yordle')?.hostileAggressorIds,
    ).toContain('b-enemy');
    expect(ordinaryDefense.actors.find(({ id }) => id === 'b-enemy')?.state).toBe('dead');

    const racialStrike: CombatAction = {
      ...ordinaryYordleStrike,
      id: 'race:yordle:protective-spell',
      origin: { kind: 'ability', id: 'ability:racial-protection-spell' },
      properties: ['racial'],
    };
    const racialThreatened = advanceCombat(createThreatenedParty(racialStrike), 0);
    const racialDefense = advanceCombat(racialThreatened, 1_000);
    expect(racialDefense.actors.find(({ id }) => id === 'b-enemy')).toMatchObject({
      state: 'alive',
      hp: { current: 20 },
    });
    expect(racialDefense.log.at(-1)?.effectsApplied).toContain('nonlethal:b-enemy');
  });

  it('does not record an aggressor when an attack deals no damage', () => {
    const zeroDamage: CombatAction = {
      ...strike,
      id: 'test:yordle-zero-damage',
      damage: { ...strike.damage!, amount: 0 },
    };
    const state = advanceCombat(
      createCombatState(
        'yordle-zero-damage',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            tags: race.combatTags,
            actions: [zeroDamage],
            actionPriority: [zeroDamage.id],
          }),
          actor('z-target', 'enemy', { actions: [] }),
        ],
        921,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'z-target')?.hp.current).toBe(100);
    expect(state.actors.find(({ id }) => id === 'a-yordle')?.hostileAggressorIds).toBeUndefined();
  });

  it('does not treat damage absorbed by a party shield as a threat', () => {
    const enemyStrike: CombatAction = {
      ...strike,
      id: 'test:shielded-party-attack',
      maxUsesPerCombat: 1,
      damage: { ...strike.damage!, amount: 10 },
    };
    const state = advanceCombat(
      createCombatState(
        'yordle-shielded-party',
        [
          actor('a-ally', 'party', {
            actions: [],
            effects: [
              {
                id: 'test:party-shield',
                category: 'buff',
                potency: 1,
                counter: 3,
                shieldRemaining: 100,
                mechanics: { shieldPerPotency: 100, operations: [] },
              },
            ],
          }),
          actor('b-enemy', 'enemy', {
            actions: [enemyStrike],
            actionPriority: [enemyStrike.id],
          }),
          actor('z-yordle', 'party', {
            speciesId: 'yordle',
            tags: race.combatTags,
            actions: [],
            actionPriority: [],
          }),
        ],
        923,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'a-ally')?.hp.current).toBe(100);
    expect(state.actors.find(({ id }) => id === 'z-yordle')?.hostileAggressorIds).toBeUndefined();
  });

  it('keeps nonlethal behavior when its declarative rule disallows lethal defense', () => {
    const sourceTag = content.enemyTags.get('race:yordle-capture')!;
    const sourceRule = sourceTag.modifiers.find(
      ({ effect }) => effect.type === 'nonlethal_attack',
    )!;
    const strictTag: EnemyTagDefinition = {
      ...sourceTag,
      id: 'mod:strict-nonlethal-attacks',
      name: 'Strict nonlethal attacks',
      eventsObserved: ['attack.outgoing'],
      modifiers: [
        {
          ...sourceRule,
          id: 'strict-nonlethal-attack-rule',
          interactionId: 'mod:strict-nonlethal-attacks',
          maxUsesPerCombat: 1,
          effect: { type: 'nonlethal_attack', value: { allowLethalInDefense: false } },
        },
      ],
      interactions: [
        {
          id: 'mod:strict-nonlethal-attacks',
          counterplay: 'This rule never allows lethal attacks.',
        },
      ],
    };
    const tags = loadTagRegistry([...content.enemyTags.values(), strictTag]);
    const lethal = { ...strike, damage: { ...strike.damage!, amount: 500 } };
    const state = advanceCombat(
      createCombatState(
        'strict-nonlethal-attacks',
        [
          actor('a-attacker', 'party', {
            tags: [strictTag.id],
            actions: [lethal],
            actionPriority: [lethal.id],
            hostileAggressorIds: ['z-target'],
          }),
          actor('z-target', 'enemy', { hp: { current: 40, maximum: 40 }, actions: [] }),
        ],
        922,
        {},
        tags,
        statuses,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'z-target')).toMatchObject({
      state: 'alive',
      hp: { current: 1 },
    });
    expect(
      state.actors.find(({ id }) => id === 'a-attacker')?.tagUseCounts?.[
        'strict-nonlethal-attack-rule'
      ],
    ).toBe(1);
    const spent = advanceCombat(state, 1_000);
    expect(spent.actors.find(({ id }) => id === 'z-target')?.state).toBe('dead');
  });

  it('grows to ten meters and applies five Protection by spending four Cargas', () => {
    const action = race.combatActions!.find(({ id }) => id === 'race:yordle:polymorph-grow')!;
    const state = advanceCombat(
      createCombatState(
        'yordle-polymorph-grow',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            racialPreferences: { yordlePolymorph: 'giant' },
            heightMeters: 0.39,
            actions: [action, strike],
            actionPriority: [action.id, strike.id],
            effects: [{ id: 'core:charge', category: 'buff', potency: 4, counter: 99 }],
          }),
          actor('z-enemy', 'enemy', { actions: [], actionPriority: [] }),
        ],
        919,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === 'a-yordle')).toMatchObject({ heightMeters: 10 });
    expect(state.actors.find(({ id }) => id === 'a-yordle')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 5, counter: 1 }),
    );
    expect(state.actors.find(({ id }) => id === 'a-yordle')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('shrinks below forty centimeters and turns Speed into guaranteed evasions', () => {
    const action = race.combatActions!.find(({ id }) => id === 'race:yordle:polymorph-shrink')!;
    const state = advanceCombat(
      createCombatState(
        'yordle-polymorph-shrink',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            racialPreferences: { yordlePolymorph: 'mini' },
            heightMeters: 1.7,
            attributes: {
              vigor: 10,
              resistance: 0,
              speed: 3,
              dexterity: 10,
              precision: 10,
              strength: 10,
            },
            actions: [action, strike],
            actionPriority: [action.id, strike.id],
            effects: [{ id: 'core:charge', category: 'buff', potency: 4, counter: 99 }],
          }),
          actor('z-enemy', 'enemy', { actions: [], actionPriority: [] }),
        ],
        921,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );
    const yordle = state.actors.find(({ id }) => id === 'a-yordle')!;

    expect(yordle.heightMeters).toBe(0.39);
    expect(yordle.guarantees?.evasions).toBe(4);
    expect(yordle.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 4, counter: 2 }),
    );
    expect(state.log).toContainEqual(
      expect.objectContaining({ actorId: 'a-yordle', actionId: action.id, kind: 'heal' }),
    );
  });

  it('transmutes an enemy for a turn, applies Slow 99, and blocks attacks and energy', () => {
    const action = race.combatActions!.find(({ id }) => id === 'race:yordle:transmutation')!;
    const energyStrike: CombatAction = {
      ...strike,
      id: 'test:energy-strike',
      kind: 'magic',
      properties: ['energy'],
      damage: { ...strike.damage!, channel: 'magical', properties: ['energy'] },
    };
    const state = advanceCombat(
      createCombatState(
        'yordle-transmutation',
        [
          actor('a-yordle', 'party', {
            speciesId: 'yordle',
            actions: [action],
            actionPriority: [action.id],
            effects: [{ id: 'core:charge', category: 'buff', potency: 12, counter: 99 }],
          }),
          actor('z-enemy', 'enemy', {
            actions: [strike, energyStrike],
            actionPriority: [strike.id, energyStrike.id],
            nextEventAt: 1_000,
          }),
        ],
        923,
        {},
        [...content.enemyTags.values()],
        statuses,
      ),
      0,
    );
    const target = state.actors.find(({ id }) => id === 'z-enemy')!;

    expect(target.effects).toContainEqual(
      expect.objectContaining({ id: 'core:slowness', potency: 99, counter: 1 }),
    );
    expect(target.effects).toContainEqual(
      expect.objectContaining({ id: 'race:yordle:transmuted', counter: 1 }),
    );
    const resolved = advanceCombat(state, 1_000);
    expect(target.hp.current).toBe(100);
    expect(resolved.log).not.toContainEqual(
      expect.objectContaining({ actorId: 'z-enemy', kind: 'attack' }),
    );
  });

  it('extends Charm from deceptive sources while Capture Magic still doubles its potency', () => {
    const charm: CombatAction = {
      ...strike,
      id: 'race:kitsune:kage-charm',
      name: 'Encantamento Kage',
      kind: 'ranged',
      properties: ['ranged'],
      damage: { ...strike.damage!, properties: ['ranged'] },
      effects: [{ id: 'core:charm', category: 'control', potency: 1, counter: 2 }],
    };
    const kitsune = createCharacterCombatActor(
      createCharacter({
        id: 'kage-source',
        name: 'Kitsune',
        raceId: 'kitsune',
        classId: 'wanderer',
      }),
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('kitsune'),
    );
    expect(kitsune.tags).toContain('base:deceiver');
    const resolveCharm = (deceptive: boolean) => {
      const yordle = createCharacterCombatActor(
        createCharacter({
          id: `yordle-deception-${deceptive}`,
          name: 'Yordle',
          raceId: 'yordle',
          classId: 'wanderer',
        }),
        content.items,
        { accuracy: 1, intervalMs: 1_000 },
        [],
        race,
      );
      yordle.id = 'a-yordle';
      yordle.side = 'party';
      yordle.actions = [];
      yordle.actionPriority = [];
      yordle.effects = [{ id: 'core:charge', category: 'buff', potency: 5, counter: 2 }];
      const state = advanceCombat(
        createCombatState(
          `yordle-deception-${deceptive}`,
          [
            yordle,
            actor('z-kitsune', 'enemy', {
              tags: deceptive
                ? kitsune.tags
                : kitsune.tags.filter((tag) => tag !== 'base:deceiver'),
              actions: [charm],
              actionPriority: [charm.id],
            }),
          ],
          924,
          {},
          [...content.enemyTags.values()],
          statuses,
        ),
        0,
      );
      const effects = state.actors.find(({ id }) => id === 'a-yordle')?.effects ?? [];
      return {
        charm: effects.find(({ id }) => id === 'core:charm'),
        retainsCharge: effects.some(({ id }) => id === 'core:charge'),
      };
    };

    expect(resolveCharm(false)).toMatchObject({
      charm: { potency: 2, counter: 2 },
      retainsCharge: false,
    });
    expect(resolveCharm(true)).toMatchObject({
      charm: { potency: 2, counter: 4 },
      retainsCharge: false,
    });
  });

  it('runs declarative combat.kill effects for the killer after a lethal hit', () => {
    const content = loadOfficialContent();
    const killRules = reactionTag('race:test-kill-reactor', [
      reactionRule(
        'race:test-kill-reactor:refresh',
        'combat.kill',
        'status_duration_refresh',
        { statusId: 'test:kill-form', counter: 7 },
        [],
      ),
      reactionRule(
        'race:test-kill-reactor:fear',
        'combat.kill',
        'area_effect',
        {
          range: 3,
          scope: 'opposing_side',
          statuses: [{ id: 'core:terror', category: 'control', potency: 5, counter: 1 }],
        },
        [],
      ),
    ]);
    const killer = actor('a-killer', 'party', {
      tags: [killRules.id],
      actions: [
        {
          ...strike,
          id: 'test:kill',
          damage: {
            ...strike.damage!,
            amount: 100,
            origin: { kind: 'race', id: 'test:kill' },
          },
        },
      ],
      actionPriority: ['test:kill'],
      effects: [{ id: 'test:kill-form', category: 'transformation', potency: 1, counter: 1 }],
    });
    const prey = actor('z-prey', 'enemy', {
      hp: { current: 1, maximum: 100 },
      actions: [],
      nextEventAt: 1_000,
    });
    const nearbyEnemy = actor('zz-nearby', 'enemy', {
      hp: { current: 100, maximum: 100 },
      actions: [],
      position: { x: 2, y: 0 },
      nextEventAt: 1_000,
    });

    const result = advanceCombat(
      createCombatState(
        'combat-kill-reactor',
        [killer, prey, nearbyEnemy],
        828,
        {},
        [...content.enemyTags.values(), killRules],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.log.some(({ targetId, killed }) => targetId === prey.id && killed)).toBe(true);
    expect(result.actors.find(({ id }) => id === killer.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:kill-form', counter: 7 }),
    );
    expect(result.actors.find(({ id }) => id === nearbyEnemy.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:terror', potency: 5, counter: 1 }),
    );
  });

  it('skips invalid, absent, and persistent refresh targets while extending expiring statuses', () => {
    const content = loadOfficialContent();
    const refreshRules = reactionTag('race:test-kill-refresh-guards', [
      reactionRule(
        'test:kill-invalid-refresh',
        'combat.kill',
        'status_duration_refresh',
        { statusId: 42, counter: 0 },
        [],
      ),
      reactionRule(
        'test:kill-missing-refresh',
        'combat.kill',
        'status_duration_refresh',
        { statusId: 'test:missing-form', counter: 7 },
        [],
      ),
      reactionRule(
        'test:kill-persistent-refresh',
        'combat.kill',
        'status_duration_refresh',
        { statusId: 'test:persistent-form', counter: 7 },
        [],
      ),
      reactionRule(
        'test:kill-expiring-refresh',
        'combat.kill',
        'status_duration_refresh',
        { statusId: 'test:expiring-form', counter: 7 },
        [],
        1,
      ),
      reactionRule(
        'test:kill-empty-area',
        'combat.kill',
        'area_effect',
        {
          range: 0,
          scope: 'opposing_side',
          statuses: [{ id: 'core:terror', category: 'control', potency: 1, counter: 1 }],
        },
        [],
      ),
      reactionRule(
        'test:kill-limited-area',
        'combat.kill',
        'area_effect',
        {
          range: 3,
          scope: 'opposing_side',
          statuses: [{ id: 'core:terror', category: 'control', potency: 2, counter: 1 }],
        },
        [],
        1,
      ),
      reactionRule(
        'test:kill-unsupported-stack',
        'combat.kill',
        'status_stack',
        { statusId: 'core:blessing', potency: 1, counter: 1 },
        [],
      ),
    ]);
    const killer = actor('a-refresh-killer', 'party', {
      tags: [refreshRules.id],
      actions: [
        {
          ...strike,
          id: 'test:refresh-kill',
          damage: {
            ...strike.damage!,
            amount: 100,
            origin: { kind: 'race', id: 'test:refresh-kill' },
          },
        },
      ],
      actionPriority: ['test:refresh-kill'],
    });
    const victim = actor('z-refresh-victim', 'enemy', {
      hp: { current: 1, maximum: 100 },
      actions: [],
      nextEventAt: 1_000,
    });
    const nearbyEnemy = actor('zz-refresh-nearby', 'enemy', {
      actions: [],
      position: { x: 2, y: 0 },
      nextEventAt: 1_000,
    });
    const distantEnemy = actor('zzz-refresh-distant', 'enemy', {
      actions: [],
      position: { x: 20, y: 0 },
      nextEventAt: 1_000,
    });
    const state = createCombatState(
      'kill-refresh-guards',
      [killer, victim, nearbyEnemy, distantEnemy],
      830,
      {},
      [refreshRules],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const activeKiller = state.actors.find(({ id }) => id === killer.id)!;
    activeKiller.effects = [
      {
        id: 'test:persistent-form',
        category: 'transformation',
        potency: 1,
        counter: 1,
        persistent: true,
      },
      { id: 'test:expiring-form', category: 'transformation', potency: 1, expiresAt: 1_000 },
    ];
    state.statusRegistry = undefined as unknown as CombatStatusDefinition[];

    const result = advanceCombat(state, 0);
    const refreshed = result.actors.find(({ id }) => id === killer.id)!;

    expect(refreshed.effects).toContainEqual(
      expect.objectContaining({ id: 'test:persistent-form', counter: 1, persistent: true }),
    );
    expect(refreshed.effects).toContainEqual(
      expect.objectContaining({ id: 'test:expiring-form', counter: 7, expiresAt: 7_000 }),
    );
    expect(refreshed.tagUseCounts?.['test:kill-expiring-refresh']).toBe(1);
    expect(refreshed.tagUseCounts?.['test:kill-limited-area']).toBe(1);
    expect(result.actors.find(({ id }) => id === nearbyEnemy.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:terror', potency: 2, counter: 1 }),
    );
    expect(result.actors.find(({ id }) => id === distantEnemy.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:terror' }),
    );
    expect(refreshed.effects).not.toContainEqual(expect.objectContaining({ id: 'core:blessing' }));
  });

  it('extends the Darkin World Destroyer form and terrifies enemies on a kill', () => {
    const content = loadOfficialContent();
    const race = content.races.get('darkin')!;
    const darkin = createCharacterCombatActor(
      {
        ...createCharacter({
          id: 'darkin-world-destroyer',
          name: 'Darkin',
          raceId: 'darkin',
          classId: 'wanderer',
        }),
        racialForm: 'world-destroyer',
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    darkin.id = 'a-darkin';
    darkin.side = 'party';
    darkin.actions = [
      {
        ...strike,
        id: 'test:darkin-kill',
        damage: {
          ...strike.damage!,
          amount: 100,
          origin: { kind: 'race', id: 'test:darkin-kill' },
        },
      },
    ];
    darkin.actionPriority = ['test:darkin-kill'];
    darkin.effects = darkin.effects.map((effect) =>
      effect.id === 'core:darkin-world-destroyer-form' ? { ...effect, counter: 1 } : effect,
    );
    expect(darkin.racialForm).toBe('world-destroyer');
    expect(darkin.tags).toContain('race:darkin-world-destroyer');
    expect(content.enemyTags.has('race:darkin-world-destroyer')).toBe(true);
    expect(darkin.effects).toContainEqual(
      expect.objectContaining({ id: 'core:darkin-world-destroyer-form', counter: 1 }),
    );
    const prey = actor('z-prey', 'enemy', {
      hp: { current: 1, maximum: 100 },
      actions: [],
      nextEventAt: 1_000,
    });
    const nearbyEnemy = actor('zz-nearby', 'enemy', {
      hp: { current: 100, maximum: 100 },
      actions: [],
      position: { x: 2, y: 0 },
      nextEventAt: 1_000,
    });

    const initial = createCombatState(
      'darkin-world-destroyer-kill',
      [darkin, prey, nearbyEnemy],
      829,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    expect(initial.actors.find(({ id }) => id === darkin.id)?.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:darkin-world-destroyer-form',
        counter: 1,
        persistent: false,
      }),
    );
    const result = advanceCombat(initial, 0);

    expect(
      result.log.some(({ effectsApplied }) =>
        effectsApplied.includes('duration-refreshed:core:darkin-world-destroyer-form'),
      ),
    ).toBe(true);
    expect(result.actors.find(({ id }) => id === darkin.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:darkin-world-destroyer-form', counter: 7 }),
    );
    expect(result.actors.find(({ id }) => id === nearbyEnemy.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:terror', potency: 5, counter: 1 }),
    );
  });

  it('applies Warforged Silver and Gold material properties to combat', () => {
    const content = loadOfficialContent();
    const materialTag = content.enemyTags.get('race:warforged-material-dominant')!;
    const run = (material: string, channel: 'physical' | 'magical', cursed = false) => {
      const action: CombatAction = {
        ...strike,
        id: `test:warforged-${material}-${channel}`,
        intervalMs: 1_000,
        damage: {
          ...strike.damage!,
          amount: 20,
          channel,
          origin: { kind: 'race', id: `test:warforged-${material}-${channel}` },
        },
      };
      const attacker = actor('a-warforged', 'party', {
        tags: [materialTag.id],
        racialPreferences: { material },
        actions: [action],
        actionPriority: [action.id],
      });
      const target = actor('z-target', 'enemy', {
        tags: cursed ? ['base:cursed'] : [],
        hp: { current: 1_000, maximum: 1_000 },
        actions: [],
        nextEventAt: 1_000_000,
      });
      const state = advanceCombat(
        createCombatState(
          `warforged-${material}-${channel}`,
          [attacker, target],
          831,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      return {
        actor: state.actors.find(({ id }) => id === attacker.id)!,
        target: state.actors.find(({ id }) => id === target.id)!,
        attack: state.log.find(({ targetId }) => targetId === target.id)!,
      };
    };

    const silver = run('silver', 'physical', true);
    expect(silver.attack.damageFinal).toBe(30);
    expect(silver.target.effects).toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds', potency: 7, counter: 3 }),
    );

    const gold = run('gold', 'magical');
    const iron = run('iron', 'magical');
    expect(gold.attack.damageFinal).toBe(25);
    expect(iron.attack.damageFinal).toBe(20);
    expect(gold.actor.nextEventAt).toBeLessThan(iron.actor.nextEventAt);
  });
});
