import { describe, expect, it } from 'vitest';
import { advanceCombat, createCombatState } from './combat-engine';
import { loadTagRegistry } from './tag-registry';
import { loadOfficialContent } from '../content/registry';
import type {
  AppliedCombatEffect,
  CombatAction,
  CombatActor,
  CombatState,
  CombatStatusMechanics,
} from './types';

const strike: CombatAction = {
  id: 'test:strike',
  name: 'Strike',
  kind: 'attack',
  target: 'enemy',
  intervalMs: 1_000,
  accuracy: 1,
  damage: {
    amount: 40,
    channel: 'physical',
    properties: [],
    origin: { kind: 'ability', id: 'test:strike' },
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
    speciesId: side + ':test',
    tags: [],
    side,
    attributes: {
      vigor: 10,
      resistance: 0,
      speed: 10,
      dexterity: 10,
      precision: 10,
      strength: 10,
    },
    hp: { current: 100, maximum: 100 },
    tenacity: { current: 0, maximum: 0 },
    energy: {},
    equipment: [],
    actions: [strike],
    effects: [],
    policy: { id: 'test:default', rules: [] },
    actionPriority: [strike.id],
    mitigation: { physical: 0, magical: 0 },
    position: { x: side === 'party' ? 0 : 1, y: 0 },
    nextEventAt: 0,
    state: 'ready',
    ...overrides,
  };
}

function action(id: string, overrides: Partial<CombatAction> = {}): CombatAction {
  return { ...strike, id, name: id, ...overrides };
}

interface Scenario {
  id: string;
  statusId: string;
  category: 'buff' | 'control' | 'debuff' | 'dot';
  potency?: number;
  counter?: number;
  holder?: 'attacker' | 'target';
  statusSourceId?: string;
  action?: CombatAction;
  attacker?: Partial<CombatActor>;
  target?: Partial<CombatActor>;
  extraActors?: CombatActor[];
  seed?: number;
}

function resolve({
  id,
  statusId,
  category,
  potency = 2,
  counter = 4,
  holder = 'attacker',
  statusSourceId,
  action: chosenAction = strike,
  attacker: attackerOverrides = {},
  target: targetOverrides = {},
  extraActors = [],
  seed = 5,
}: Scenario): CombatState {
  const status = {
    id: statusId,
    category,
    potency,
    counter,
    sourceActorId: statusSourceId ?? (holder === 'attacker' ? 'z-target' : 'a-attacker'),
  };
  const attacker = actor('a-attacker', 'party', {
    actions: [chosenAction],
    actionPriority: [chosenAction.id],
    effects: holder === 'attacker' ? [status] : [],
    ...attackerOverrides,
  });
  const target = actor('z-target', 'enemy', {
    actions: [],
    hp: { current: 200, maximum: 200 },
    nextEventAt: 10_000,
    effects: holder === 'target' ? [status] : [],
    ...targetOverrides,
  });
  return advanceCombat(createCombatState(id, [attacker, target, ...extraActors], seed), 0);
}

function runActionRule(
  id: string,
  actionRules: NonNullable<AppliedCombatEffect['mechanics']>['actionRules'],
  chosenAction: CombatAction = strike,
): CombatState {
  const ruleStatus: AppliedCombatEffect = {
    id: 'core:test-action-rule',
    category: 'control',
    counter: 1,
    mechanics: { operations: [], actionRules },
  };
  return advanceCombat(
    createCombatState(
      id,
      [
        actor('a-rule-holder', 'party', {
          actions: [chosenAction],
          actionPriority: [chosenAction.id],
          effects: [ruleStatus],
        }),
        actor('z-rule-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
      ],
      19,
    ),
    0,
  );
}

function attackLog(state: CombatState, actorId = 'a-attacker') {
  return state.log.find((entry) => entry.actorId === actorId && entry.kind === 'attack');
}

describe('official status mechanics in combat', () => {
  it('uses neutral potency and duration defaults when a debuff is reapplied', () => {
    const repeated: AppliedCombatEffect = {
      id: 'test:repeat-debuff',
      category: 'debuff',
      potency: 1,
      counter: 3,
    };
    const repeatedAction = action('test:repeat-debuff-action', {
      effects: [repeated, { ...repeated }],
    });
    const state = advanceCombat(
      createCombatState(
        'repeat-status-neutral-defaults',
        [
          actor('a-repeater', 'party', { actions: [repeatedAction] }),
          actor('z-repeated-target', 'enemy', {
            actions: [],
            repeatStatusCategories: ['debuff'],
            nextEventAt: 10_000,
          }),
        ],
        3,
      ),
      0,
    );
    const target = state.actors.find(({ id }) => id === 'z-repeated-target')!;

    expect(target.statusApplicationCounts?.['test:repeat-debuff']).toBe(2);
    expect(target.effects).toEqual([
      expect.objectContaining({ id: 'test:repeat-debuff', potency: 1, counter: 3 }),
    ]);
  });

  it('scales Electrified damage with adjacent affected entities', () => {
    const effect = { id: 'core:electrified', category: 'dot' as const, potency: 2, counter: 4 };
    const state = advanceCombat(
      createCombatState(
        'electrified-neighbors',
        [
          actor('a-electrified', 'party', {
            hp: { current: 100, maximum: 100 },
            effects: [{ ...effect, sourceActorId: 'z-target' }],
          }),
          actor('b-nearby', 'party', {
            actions: [],
            effects: [{ ...effect, sourceActorId: 'z-target' }],
            nextEventAt: 10_000,
          }),
          actor('z-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        5,
      ),
      0,
    );

    expect(state.log).toContainEqual(
      expect.objectContaining({ actionId: 'status:core:electrified', damageFinal: 4 }),
    );
  });

  it('ticks Illusion DoT only when the chosen action pays an energy cost', () => {
    const costlyMagic = action('test:costly-magic', {
      kind: 'magic',
      cost: { resource: 'mana', amount: 1 },
      damage: { ...strike.damage!, channel: 'magical' },
    });
    const state = resolve({
      id: 'illusion-dot-cost',
      statusId: 'core:illusion-dot',
      category: 'dot',
      action: costlyMagic,
      attacker: { energy: { mana: 5 } },
    });

    expect(state.log).toContainEqual(
      expect.objectContaining({ actionId: 'status:core:illusion-dot', damageFinal: 2 }),
    );
    expect(state.actors.find(({ id }) => id === 'a-attacker')?.energy.mana).toBe(4);
  });

  it('keeps Disarm exemptions for special attacks declared on action or damage properties', () => {
    const specialAttack = action('test:special-attack', { properties: ['special_attack'] });
    const state = resolve({
      id: 'disarm-exempt-special-attack',
      statusId: 'core:disarm',
      category: 'control',
      action: specialAttack,
    });
    expect(attackLog(state)?.actionId).toBe(specialAttack.id);
    expect(attackLog(state)?.damageFinal).toBe(40);

    const damagePropertyAttack = action('test:damage-property-special-attack', {
      properties: [],
      damage: { ...strike.damage!, properties: ['special_attack'] },
    });
    const damagePropertyState = resolve({
      id: 'disarm-exempt-damage-property',
      statusId: 'core:disarm',
      category: 'control',
      action: damagePropertyAttack,
    });
    expect(attackLog(damagePropertyState)?.actionId).toBe(damagePropertyAttack.id);
  });

  it('blocks normal ranged weapon attacks under Disarm but preserves special techniques', () => {
    const rangedAttack = action('test:ranged-normal', {
      kind: 'ranged',
      properties: ['ranged'],
    });
    const specialRangedAttack = action('test:ranged-special', {
      kind: 'ranged',
      properties: ['ranged', 'special_attack'],
    });
    const blocked = resolve({
      id: 'disarm-ranged-normal',
      statusId: 'core:disarm',
      category: 'control',
      action: rangedAttack,
    });
    const allowed = resolve({
      id: 'disarm-ranged-special',
      statusId: 'core:disarm',
      category: 'control',
      action: specialRangedAttack,
    });

    expect(attackLog(blocked)).toBeUndefined();
    expect(
      blocked.log.some(
        (entry) => entry.actorId === 'a-attacker' && entry.kind === 'action_skipped',
      ),
    ).toBe(true);
    expect(attackLog(allowed)?.actionId).toBe(specialRangedAttack.id);
  });

  it('blocks charge tributes and tribute-marked actions under Silence without spending Charge', () => {
    const chargeSkill = action('test:charge-tribute', {
      properties: ['requires-charge-4'],
    });
    const genericTribute = action('test:generic-tribute', {
      properties: ['tribute'],
    });
    const namedTribute = action('test:named-tribute', {
      properties: ['tribute-offering'],
    });
    const run = (chosenAction: CombatAction, id: string) =>
      resolve({
        id,
        statusId: 'core:silence',
        category: 'control',
        action: chosenAction,
        attacker: {
          effects: [
            { id: 'core:silence', category: 'control', counter: 3 },
            { id: 'core:charge', category: 'buff', potency: 4, counter: 99 },
          ],
        },
      });
    const chargeBlocked = run(chargeSkill, 'silence-charge-tribute');
    const genericBlocked = run(genericTribute, 'silence-generic-tribute');
    const namedBlocked = run(namedTribute, 'silence-named-tribute');

    for (const state of [chargeBlocked, genericBlocked, namedBlocked]) {
      expect(attackLog(state)).toBeUndefined();
      expect(
        state.log.some(
          (entry) => entry.actorId === 'a-attacker' && entry.kind === 'action_skipped',
        ),
      ).toBe(true);
      expect(state.actors.find(({ id }) => id === 'a-attacker')?.effects).toContainEqual(
        expect.objectContaining({ id: 'core:charge', potency: 4 }),
      );
    }
  });

  it('lets Terror forbid its source while retaining another valid target', () => {
    const attacker = actor('a-attacker', 'party', {
      effects: [
        {
          id: 'core:terror',
          category: 'control',
          potency: 2,
          counter: 4,
          sourceActorId: 'b-source',
        },
      ],
    });
    const state = advanceCombat(
      createCombatState(
        'terror-alternate-target',
        [
          attacker,
          actor('b-source', 'enemy', { actions: [], nextEventAt: 10_000 }),
          actor('c-alternate', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        5,
      ),
      0,
    );

    expect(attackLog(state)?.targetId).toBe('c-alternate');
  });

  it('applies Charm damage only to its source during an area attack', () => {
    const area = action('test:area', { kind: 'area', properties: ['area'] });
    const attacker = actor('a-attacker', 'party', {
      actions: [area],
      actionPriority: [area.id],
      effects: [
        {
          id: 'core:charm',
          category: 'control',
          potency: 5,
          counter: 4,
          sourceActorId: 'b-source',
        },
      ],
    });
    const state = advanceCombat(
      createCombatState(
        'charm-area-source',
        [
          attacker,
          actor('b-source', 'enemy', { actions: [], nextEventAt: 10_000 }),
          actor('c-alternate', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        5,
      ),
      0,
    );

    expect(
      state.log.find((entry) => entry.actorId === 'a-attacker' && entry.targetId === 'b-source')
        ?.damageFinal,
    ).toBe(42);
    expect(
      state.log.find((entry) => entry.actorId === 'a-attacker' && entry.targetId === 'c-alternate')
        ?.damageFinal,
    ).toBe(40);
  });

  it('increases incoming damage with Freezing', () => {
    const state = resolve({
      id: 'freezing-runtime',
      statusId: 'core:freezing',
      category: 'debuff',
      holder: 'target',
      potency: 10,
    });

    expect(attackLog(state)?.damageFinal).toBe(44);
  });

  it.each([
    ['core:slowness', 2, 1_250],
    ['core:paralysis', 2, 1_250],
    ['core:speed-increase', 2, 333],
    ['core:haste', 2, 833],
    ['core:hypothermia', 20, 1_111],
  ] as const)(
    '%s changes the actor schedule from its Potency',
    (statusId, potency, nextEventAt) => {
      const state = resolve({
        id: 'schedule-' + statusId,
        statusId,
        category: 'debuff',
        potency,
      });

      expect(state.actors.find(({ id }) => id === 'a-attacker')?.nextEventAt).toBe(nextEventAt);
    },
  );

  it('applies Paralysis Dexterity to reactive evasion', () => {
    const attacker = actor('a-attacker', 'party');
    const target = actor('z-target', 'enemy', {
      actions: [],
      nextEventAt: 10_000,
      evasion: { chance: 0.5, guaranteed: 0 },
      effects: [
        {
          id: 'core:paralysis',
          category: 'debuff',
          potency: 2,
          counter: 4,
          sourceActorId: attacker.id,
        },
      ],
    });
    const state = advanceCombat(
      createCombatState('paralysis-dexterity', [attacker, target], 26),
      0,
    );

    expect(attackLog(state)?.evaded).toBe(false);
  });

  it.each([
    ['core:defense-reduction', 'debuff', 80],
    ['core:fragmentation', 'debuff', 98],
    ['core:defense-increase', 'buff', 120],
    ['core:colossus', 'buff', 102],
  ] as const)(
    '%s recalculates Tenacity from its resistance modifier',
    (statusId, category, expected) => {
      const state = resolve({
        id: 'resistance-' + statusId,
        statusId,
        category,
        holder: 'target',
        target: {
          attributes: {
            vigor: 10,
            resistance: 100,
            speed: 10,
            dexterity: 10,
            precision: 10,
            strength: 10,
          },
          tenacity: { current: 100, maximum: 100 },
        },
      });

      expect(state.actors.find(({ id }) => id === 'z-target')?.tenacity.maximum).toBe(expected);
    },
  );

  it('applies Attack Reduction to outgoing damage', () => {
    const state = resolve({
      id: 'attack-reduction-runtime',
      statusId: 'core:attack-reduction',
      category: 'debuff',
    });

    expect(attackLog(state)?.damageFinal).toBe(20);
  });

  it('increases Madness resource costs before spending them', () => {
    const costlyMagic = action('test:madness-cost', {
      kind: 'magic',
      cost: { resource: 'mana', amount: 51 },
      damage: { ...strike.damage!, channel: 'magical' },
    });
    const state = resolve({
      id: 'madness-cost-runtime',
      statusId: 'core:madness',
      category: 'debuff',
      action: costlyMagic,
      attacker: { energy: { mana: 100 } },
    });

    expect(state.actors.find(({ id }) => id === 'a-attacker')?.energy.mana).toBe(48);
  });

  it('increases Tenacity damage with Tremor', () => {
    const state = resolve({
      id: 'tremor-tenacity-runtime',
      statusId: 'core:tremor',
      category: 'debuff',
      potency: 50,
      target: { tenacity: { current: 100, maximum: 100 } },
    });

    expect(attackLog(state)?.tenacityChange).toEqual({ before: 100, after: 70 });
  });

  it('applies Cursed potency changes to positive and negative statuses', () => {
    const curse = {
      id: 'core:cursed',
      category: 'debuff' as const,
      potency: 10,
      counter: 4,
      sourceActorId: 'a-attacker',
    };
    const statusAction = action('test:cursed-target', {
      kind: 'support',
      damage: undefined,
      effects: [
        { id: 'core:burn', category: 'dot', potency: 20, counter: 4 },
        { id: 'core:blessing', category: 'buff', potency: 20, counter: 4 },
      ],
    });
    const state = resolve({
      id: 'cursed-status-potency',
      statusId: 'core:cursed',
      category: 'debuff',
      holder: 'target',
      action: statusAction,
      target: { effects: [curse] },
    });
    const effects = state.actors.find(({ id }) => id === 'z-target')?.effects;

    expect(effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:burn', potency: 22 }),
        expect.objectContaining({ id: 'core:blessing', potency: 18 }),
      ]),
    );
  });

  it('restores Aura and strengthens attacks during Aura Concentration', () => {
    const state = resolve({
      id: 'aura-concentration-runtime',
      statusId: 'core:aura-concentration',
      category: 'buff',
      attacker: { energy: { aura: 0 }, energyCapacity: { aura: 5_000 } },
    });

    expect(attackLog(state)?.damageFinal).toBe(44);
    expect(state.actors.find(({ id }) => id === 'a-attacker')?.energy.aura).toBe(2_000);
    expect(state.actors.find(({ id }) => id === 'a-attacker')?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:aura-concentration' })]),
    );
  });

  it('applies Stance critical chance and critical damage', () => {
    const state = resolve({
      id: 'stance-critical-runtime',
      statusId: 'core:stance',
      category: 'buff',
      potency: 20,
    });

    expect(attackLog(state)?.damageFinal).toBe(80);
    expect(attackLog(state)?.effectsApplied).toContain('critical:2');
  });

  it('uses Lethality to bypass physical mitigation', () => {
    const state = resolve({
      id: 'lethality-runtime',
      statusId: 'core:lethality',
      category: 'buff',
      target: { mitigation: { physical: 0.5, magical: 0 } },
    });

    expect(attackLog(state)?.damageFinal).toBe(40);
  });

  it('enforces action rules for energy, movement, blocked kinds, and exemptions', () => {
    const energyAction: CombatAction = {
      ...strike,
      id: 'test:energy-action',
      properties: ['energy'],
      damage: { ...strike.damage!, properties: ['energy'] },
    };
    const paidAction: CombatAction = {
      ...energyAction,
      id: 'test:paid-action',
      properties: [],
      cost: { resource: 'mana', amount: 1 },
    };
    const movementAction: CombatAction = {
      id: 'test:move-action',
      name: 'Move',
      kind: 'move',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      movement: { kind: 'advance', distance: 1 },
    };
    const spiritualAction: CombatAction = {
      ...strike,
      id: 'test:spiritual-action',
      properties: ['spiritual'],
    };

    const energyBlocked = runActionRule(
      'block-energy-property',
      { blockEnergyActions: true },
      energyAction,
    );
    const costBlocked = runActionRule(
      'block-energy-cost',
      { blockEnergyActions: true },
      paidAction,
    );
    const physicalAllowed = runActionRule(
      'block-energy-physical',
      { blockEnergyActions: true },
      strike,
    );
    const movementBlocked = runActionRule(
      'block-movement',
      { blockMovement: true },
      movementAction,
    );
    const kindBlocked = runActionRule('block-kind', { blockedKinds: ['attack'] }, strike);
    const allBlocked = runActionRule('block-all-actions', { noActions: true }, strike);
    const exempt = runActionRule(
      'blocked-kind-exempt',
      { blockedKinds: ['attack'], exemptProperties: ['spiritual'] },
      spiritualAction,
    );

    expect(
      energyBlocked.log.some(
        (entry) => entry.actorId === 'a-rule-holder' && entry.kind === 'action_skipped',
      ),
    ).toBe(true);
    expect(
      costBlocked.log.some(
        (entry) => entry.actorId === 'a-rule-holder' && entry.kind === 'action_skipped',
      ),
    ).toBe(true);
    expect(physicalAllowed.log.find((entry) => entry.actorId === 'a-rule-holder')?.actionId).toBe(
      strike.id,
    );
    expect(
      movementBlocked.log.some(
        (entry) => entry.actorId === 'a-rule-holder' && entry.kind === 'action_skipped',
      ),
    ).toBe(true);
    expect(
      kindBlocked.log.some(
        (entry) => entry.actorId === 'a-rule-holder' && entry.kind === 'action_skipped',
      ),
    ).toBe(true);
    expect(
      allBlocked.log.some(
        (entry) => entry.actorId === 'a-rule-holder' && entry.kind === 'action_skipped',
      ),
    ).toBe(true);
    expect(exempt.log.find((entry) => entry.actorId === 'a-rule-holder')?.actionId).toBe(
      spiritualAction.id,
    );
  });

  it('consumes granted attack properties and awards declared action mastery', () => {
    const trainedAttack: CombatAction = {
      ...strike,
      id: 'test:trained-attack',
      properties: ['racial-force', 'mastery:fire', 'mastery:'],
    };
    const charge: AppliedCombatEffect = {
      id: 'core:test-charge',
      category: 'buff',
      potency: 2,
      counter: 1,
      mechanics: {
        operations: [],
        actionRules: {
          grantsForProperties: ['racial-force'],
          consumePotencyForProperties: { 'racial-force': 2 },
        },
      },
    };
    const state = advanceCombat(
      createCombatState(
        'mastery-and-granted-charge',
        [
          actor('a-trained', 'party', {
            actions: [trainedAttack],
            actionPriority: [trainedAttack.id],
            effects: [charge],
          }),
          actor('z-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        23,
      ),
      0,
    );
    const trained = state.actors.find(({ id }) => id === 'a-trained')!;

    expect(trained.mastery?.fire).toBe(1);
    expect(trained.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: charge.id })]),
    );
    expect(
      state.log.find((entry) => entry.actorId === 'a-trained' && entry.kind === 'attack')
        ?.effectsApplied,
    ).toContain(`charge-consumed:${charge.id}`);
  });

  it('rejects action mastery values that would exceed safe integer precision', () => {
    const trainedAttack: CombatAction = {
      ...strike,
      id: 'test:mastery-overflow',
      properties: ['mastery:fire'],
    };
    const setup = createCombatState(
      'mastery-overflow',
      [
        actor('a-trained', 'party', {
          actions: [trainedAttack],
          actionPriority: [trainedAttack.id],
          mastery: { fire: Number.MAX_SAFE_INTEGER },
        }),
        actor('z-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
      ],
      29,
    );

    expect(() => advanceCombat(setup, 0)).toThrow('Mastery exceeds the safe integer range: fire.');
  });

  it('consumes a declared one-use attack status after the damaging action', () => {
    const oneUse: AppliedCombatEffect = {
      id: 'core:test-one-use',
      category: 'buff',
      counter: 1,
      mechanics: { operations: [], actionRules: { consumeOnAttack: true } },
    };
    const state = advanceCombat(
      createCombatState(
        'one-use-attack-status',
        [
          actor('a-one-use', 'party', { effects: [oneUse] }),
          actor('z-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        31,
      ),
      0,
    );
    const hero = state.actors.find(({ id }) => id === 'a-one-use')!;

    expect(hero.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: oneUse.id })]),
    );
    expect(
      state.log.find((entry) => entry.actorId === 'a-one-use' && entry.kind === 'attack')
        ?.effectsApplied,
    ).toContain(`consumed:${oneUse.id}`);
  });

  it.each(['mana', 'aura'] as const)(
    'lets Dragonborn devour a weaker marked energy attack and restore its %s energy path',
    (energyPath) => {
      const content = loadOfficialContent();
      const tagRegistry = [...content.enemyTags.values()];
      expect(content.enemyTags.get('race:dragonborn-fury')).toBeDefined();
      const energyStrike: CombatAction = {
        ...strike,
        id: 'test:energy-strike',
        kind: 'magic',
        properties: ['energy'],
        damage: {
          ...strike.damage!,
          amount: 6,
          channel: 'magical',
          properties: ['energy'],
        },
      };
      const defender = actor('z-devourer', 'enemy', {
        tags: ['race:dragonborn-fury'],
        energy: { [energyPath]: 2 },
        energyCapacity: { [energyPath]: 100 },
        energyPath,
        energyPower: 10,
        nextEventAt: 10_000,
        actions: [],
      });
      const state = advanceCombat(
        createCombatState(
          'dragonborn-devours-energy',
          [
            actor('a-caster', 'party', {
              actions: [energyStrike],
              actionPriority: [energyStrike.id],
            }),
            defender,
          ],
          7,
          {},
          tagRegistry,
        ),
        0,
      );
      const log = state.log.find(
        (entry) => entry.actorId === 'a-caster' && entry.kind === 'attack',
      );
      const savedDefender = state.actors.find(({ id }) => id === 'z-devourer')!;

      expect(log?.damageFinal).toBe(0);
      expect(log?.resourceChanges).toContainEqual({
        actorId: 'z-devourer',
        resource: energyPath,
        before: 2,
        after: 8,
      });
      expect(log?.effectsApplied).toContain('core:blessing');
      expect(savedDefender.hp.current).toBe(100);
      expect(savedDefender.effects).toContainEqual(
        expect.objectContaining({ id: 'core:blessing', potency: 7, counter: 1 }),
      );
      expect(savedDefender.tagUseCounts?.['dragonborn-devour-energy']).toBe(1);
    },
  );

  it('rearms Dragonborn absorption after three of its own action turns', () => {
    const content = loadOfficialContent();
    const energyStrike: CombatAction = {
      ...strike,
      id: 'test:repeated-energy-strike',
      kind: 'magic',
      properties: ['energy'],
      damage: {
        ...strike.damage!,
        amount: 6,
        channel: 'magical',
        properties: ['energy'],
      },
    };
    const state = advanceCombat(
      createCombatState(
        'dragonborn-devour-cooldown',
        [
          actor('a-caster', 'party', {
            actions: [energyStrike],
            actionPriority: [energyStrike.id],
          }),
          actor('z-devourer', 'enemy', {
            tags: ['race:dragonborn-fury'],
            energy: { mana: 2 },
            energyCapacity: { mana: 100 },
            energyPath: 'mana',
            energyPower: 10,
            actions: [],
            nextEventAt: 1,
          }),
        ],
        17,
        {},
        [...content.enemyTags.values()],
      ),
      3_000,
    );
    const hits = state.log.filter(
      (entry) => entry.actorId === 'a-caster' && entry.kind === 'attack',
    );
    const devourer = state.actors.find(({ id }) => id === 'z-devourer')!;

    expect(hits.map(({ damageFinal }) => damageFinal)).toEqual([0, 6, 6, 0]);
    expect(devourer.energy.mana).toBe(14);
    expect(devourer.tagUseCounts?.['dragonborn-devour-energy']).toBe(2);
  });

  it('lets Dragonborn devour weaker energy attacks of its own element without a cooldown', () => {
    const content = loadOfficialContent();
    const otherElementStrike: CombatAction = {
      ...strike,
      id: 'test:other-element-energy-strike',
      intervalMs: 1_000,
      maxUsesPerCombat: 1,
      kind: 'magic',
      properties: ['energy'],
      damage: {
        ...strike.damage!,
        amount: 6,
        channel: 'magical',
        element: 'water',
        properties: ['energy'],
      },
    };
    const ownElementStrike: CombatAction = {
      ...strike,
      id: 'test:own-element-energy-strike',
      intervalMs: 1_000,
      kind: 'magic',
      properties: ['energy'],
      damage: {
        ...strike.damage!,
        amount: 6,
        channel: 'magical',
        element: 'fire',
        properties: ['energy'],
      },
    };
    const state = advanceCombat(
      createCombatState(
        'dragonborn-own-element-devour',
        [
          actor('a-caster', 'party', {
            actions: [otherElementStrike, ownElementStrike],
            actionPriority: [otherElementStrike.id, ownElementStrike.id],
          }),
          actor('z-devourer', 'enemy', {
            tags: ['race:dragonborn-fury'],
            racialElement: 'fire',
            energy: { mana: 2 },
            energyCapacity: { mana: 100 },
            energyPath: 'mana',
            energyPower: 10,
            actions: [],
            nextEventAt: 1,
          }),
        ],
        23,
        {},
        [...content.enemyTags.values()],
      ),
      1_000,
    );
    const hits = state.log.filter(
      (entry) => entry.actorId === 'a-caster' && entry.kind === 'attack',
    );
    const devourer = state.actors.find(({ id }) => id === 'z-devourer')!;

    expect(hits.map(({ damageFinal }) => damageFinal)).toEqual([0, 0]);
    expect(devourer.energy.mana).toBe(14);
    expect(devourer.tagUseCounts?.['dragonborn-devour-energy']).toBe(1);
  });

  it.each([
    { channel: 'physical' as const, properties: ['energy'], amount: 6 },
    { channel: 'magical' as const, properties: [], amount: 6 },
    { channel: 'magical' as const, properties: ['energy'], amount: 10 },
    { channel: 'magical' as const, properties: ['energy'], amount: 11 },
  ])(
    'does not devour $channel attacks that are unmarked or not weaker',
    ({ channel, properties, amount }) => {
      const tag = loadTagRegistry([
        {
          id: 'race:test-devourer',
          category: 'behavior',
          name: 'Energy devourer',
          description: '',
          origin: 'test',
          activationConditions: [],
          eventsObserved: ['damage.incoming'],
          modifiers: [
            {
              id: 'test:devour-energy',
              event: 'damage.incoming',
              conditions: [
                { path: 'damage.channel', op: 'eq', value: 'magical' },
                { path: 'damage.properties', op: 'includes', value: 'energy' },
                { path: 'damage.modifiedAmount', op: 'lt_field', value: 'defender.energyPower' },
              ],
              interactionId: 'test:devour-energy',
              potency: 1,
              priority: 10,
              effect: { type: 'resource_absorption', value: { resource: 'mana' } },
            },
          ],
          interactions: [{ id: 'test:devour-energy', counterplay: 'Use stronger energy.' }],
          requirements: [],
          properties: ['racial'],
        },
      ]);
      const incoming: CombatAction = {
        ...strike,
        id: 'test:energy-strike',
        kind: channel === 'magical' ? 'magic' : 'attack',
        properties: properties.includes('energy') ? ['energy'] : [],
        damage: { ...strike.damage!, amount, channel, properties },
      };
      const state = advanceCombat(
        createCombatState(
          `not-devoured:${channel}:${amount}:${properties.join(',')}`,
          [
            actor('a-caster', 'party', { actions: [incoming], actionPriority: [incoming.id] }),
            actor('z-devourer', 'enemy', {
              tags: ['race:test-devourer'],
              energy: { mana: 2 },
              energyPower: 10,
              actions: [],
              nextEventAt: 10_000,
            }),
          ],
          11,
          {},
          tag,
        ),
        0,
      );
      const log = state.log.find(
        (entry) => entry.actorId === 'a-caster' && entry.kind === 'attack',
      );

      expect(log?.damageFinal).toBeGreaterThan(0);
      expect(log?.resourceChanges).toHaveLength(0);
    },
  );

  it('transfers a status source resource into the carrier path without exceeding capacity', () => {
    const transfer: AppliedCombatEffect = {
      id: 'core:test-resource-transfer',
      category: 'buff',
      potency: 2,
      counter: 1,
      sourceActorId: 'z-source',
      mechanics: {
        operations: [
          {
            trigger: 'action_start',
            operation: 'resource_transfer',
            from: 'source',
            to: 'self',
            fromResource: 'mana',
            toResource: 'aura',
            amountPerPotency: 3,
          },
        ],
      },
    };
    const state = advanceCombat(
      createCombatState(
        'status-resource-transfer',
        [
          actor('a-carrier', 'party', {
            effects: [transfer],
            energy: { aura: 2 },
            energyCapacity: { aura: 5 },
          }),
          actor('z-source', 'enemy', {
            actions: [],
            energy: { mana: 10 },
            nextEventAt: 10_000,
          }),
        ],
        13,
      ),
      0,
    );
    const carrier = state.actors.find(({ id }) => id === 'a-carrier')!;
    const source = state.actors.find(({ id }) => id === 'z-source')!;
    const transferLog = state.log.find((entry) => entry.effectsApplied.includes(transfer.id));

    expect(carrier.energy.aura).toBe(5);
    expect(source.energy.mana).toBe(7);
    expect(transferLog?.resourceChanges).toEqual([
      { actorId: 'z-source', resource: 'mana', before: 10, after: 7 },
      { actorId: 'a-carrier', resource: 'aura', before: 2, after: 5 },
    ]);
  });

  it('skips resource transfers with no counterparty, no balance, or no receiver capacity', () => {
    const transfer = (sourceActorId?: string): AppliedCombatEffect => ({
      id: 'core:test-resource-transfer',
      category: 'buff',
      potency: 2,
      counter: 1,
      sourceActorId,
      mechanics: {
        operations: [
          {
            trigger: 'action_start',
            operation: 'resource_transfer',
            from: 'self',
            to: 'source',
            fromResource: 'mana',
            toResource: 'aura',
            amountPerPotency: 3,
          },
        ],
      },
    });
    const resolveTransfer = (
      id: string,
      effect: AppliedCombatEffect,
      carrierEnergy: Record<string, number>,
      sourceEnergy?: Record<string, number>,
      sourceCapacity?: Record<string, number>,
    ) =>
      advanceCombat(
        createCombatState(
          id,
          [
            actor('a-carrier', 'party', { effects: [effect], energy: carrierEnergy }),
            ...(sourceEnergy
              ? [
                  actor('z-source', 'enemy', {
                    actions: [],
                    energy: sourceEnergy,
                    energyCapacity: sourceCapacity,
                    nextEventAt: 10_000,
                  }),
                ]
              : [actor('z-source', 'enemy', { actions: [], nextEventAt: 10_000 })]),
          ],
          37,
        ),
        0,
      );
    const selfTransfer = resolveTransfer('resource-transfer-self', transfer(), {
      mana: 10,
      aura: 1,
    });
    const emptyDonor = resolveTransfer(
      'resource-transfer-empty',
      transfer('z-source'),
      { mana: 0 },
      { aura: 0 },
      { aura: 10 },
    );
    const fullRecipient = resolveTransfer(
      'resource-transfer-full',
      transfer('z-source'),
      { mana: 10 },
      { aura: 5 },
      { aura: 5 },
    );

    expect(
      selfTransfer.log.some((entry) =>
        entry.effectsApplied.includes('core:test-resource-transfer'),
      ),
    ).toBe(false);
    expect(
      emptyDonor.log.some((entry) => entry.effectsApplied.includes('core:test-resource-transfer')),
    ).toBe(false);
    expect(
      fullRecipient.log.some((entry) =>
        entry.effectsApplied.includes('core:test-resource-transfer'),
      ),
    ).toBe(false);
    expect(selfTransfer.actors.find(({ id }) => id === 'a-carrier')?.energy).toEqual({
      mana: 10,
      aura: 1,
    });
    expect(emptyDonor.actors.find(({ id }) => id === 'a-carrier')?.energy.mana).toBe(0);
    expect(fullRecipient.actors.find(({ id }) => id === 'z-source')?.energy.aura).toBe(5);
  });

  it('consumes status costs and scopes cleanup when upkeep cannot be paid', () => {
    const maintainedForm = (
      id: string,
      removeSelfWhenInsufficient: boolean,
      amount = 2,
      cleanupStatuses = true,
    ): AppliedCombatEffect => ({
      id,
      category: 'buff',
      counter: 5,
      mechanics: {
        operations: [
          {
            trigger: 'turn_end',
            operation: 'status_consume',
            statusId: 'test:cost',
            amount,
            removeSelfWhenInsufficient,
            ...(removeSelfWhenInsufficient && cleanupStatuses
              ? { removeStatusIds: ['core:protection'], removeSourceId: id }
              : {}),
          },
        ],
      },
    });
    const resolveUpkeep = (
      id: string,
      effects: AppliedCombatEffect[],
      omitCostPotencyAfterNormalization = false,
    ) => {
      const state = createCombatState(
        id,
        [
          actor('a-carrier', 'party', { effects }),
          actor('z-target', 'enemy', { actions: [], nextEventAt: 10_000 }),
        ],
        31,
      );
      if (omitCostPotencyAfterNormalization) {
        const costStatus = state.actors
          .find(({ id: actorId }) => actorId === 'a-carrier')!
          .effects.find(({ id }) => id === 'test:cost')!;
        costStatus.potency = undefined;
      }
      return advanceCombat(state, 0);
    };

    const affordable = resolveUpkeep('status-consume-affordable', [
      { id: 'test:cost', category: 'buff', potency: 5, counter: 5 },
      maintainedForm('test:affordable-form', true),
    ]);
    expect(affordable.actors.find(({ id }) => id === 'a-carrier')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'test:cost', potency: 3 }),
        expect.objectContaining({ id: 'test:affordable-form' }),
      ]),
    );

    const defaultPotency = resolveUpkeep(
      'status-consume-default-potency',
      [
        { id: 'test:cost', category: 'buff', potency: 1, counter: 5 },
        maintainedForm('test:default-potency-form', true, 1),
      ],
      true,
    );
    expect(defaultPotency.actors.find(({ id }) => id === 'a-carrier')?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:default-potency-form' }),
    );
    expect(defaultPotency.actors.find(({ id }) => id === 'a-carrier')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:cost' }),
    );

    const preserveWhenUnpaid = resolveUpkeep('status-consume-preserve', [
      maintainedForm('test:preserved-form', false),
    ]);
    expect(preserveWhenUnpaid.actors.find(({ id }) => id === 'a-carrier')?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:preserved-form' }),
    );

    const discardSelfWithoutCleanupList = resolveUpkeep('status-consume-empty-cleanup', [
      maintainedForm('test:self-only-form', true, 2, false),
      {
        id: 'core:protection',
        category: 'buff',
        potency: 4,
        counter: 5,
        source: { kind: 'item', id: 'external:shield' },
      },
    ]);
    expect(
      discardSelfWithoutCleanupList.actors.find(({ id }) => id === 'a-carrier')?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'test:self-only-form' }));
    expect(
      discardSelfWithoutCleanupList.actors.find(({ id }) => id === 'a-carrier')?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:protection', potency: 4 }));

    const discardWhenUnpaid = resolveUpkeep('status-consume-discard', [
      maintainedForm('test:discarded-form', true),
      {
        id: 'core:protection',
        category: 'buff',
        potency: 4,
        counter: 5,
        source: { kind: 'item', id: 'external:shield' },
      },
    ]);
    expect(
      discardWhenUnpaid.actors.find(({ id }) => id === 'a-carrier')?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'test:discarded-form' }));
    expect(discardWhenUnpaid.actors.find(({ id }) => id === 'a-carrier')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 4 }),
    );
  });

  it('tracks declarative resource dependency and consumes recovery energy to cleanse debuffs', () => {
    const dependency = (id: string, recoveryExcludedStatusIds?: string[]): AppliedCombatEffect =>
      ({
        id,
        category: 'buff',
        potency: 1,
        counter: 1,
        persistent: true,
        source: { kind: 'race', id },
        mechanics: {
          operations: [
            {
              trigger: 'turn_end',
              operation: 'status_dependency',
              stateKey: 'test:energy-deprivation',
              requiredStatuses: [
                { statusId: 'race:dragonborn-fury', minimumPotency: 1, consume: 1 },
                { statusId: 'core:charge', minimumPotency: 4, consume: 4 },
              ],
              missingTurnsBeforePenalty: 3,
              penaltyStatus: {
                id: 'core:fragile',
                category: 'debuff',
                potency: 1,
                counter: 1,
              },
              recoveryCategories: ['debuff'],
              ...(recoveryExcludedStatusIds ? { recoveryExcludedStatusIds } : {}),
            },
          ] as unknown as CombatStatusMechanics['operations'],
        },
      }) as AppliedCombatEffect;
    const createDependencyState = (id: string, preserveBacklash = false) =>
      createCombatState(
        id,
        [
          actor('a-carrier', 'party', {
            actions: [],
            effects: [
              dependency(
                'race:dragonborn-dependency',
                preserveBacklash ? ['race:dragonborn-backlash'] : undefined,
              ),
              {
                id: 'test:unrelated-debuff',
                category: 'debuff',
                potency: 2,
                counter: 20,
                persistent: true,
              },
              {
                id: 'race:dragonborn-backlash',
                category: 'debuff',
                potency: 1,
                counter: 0,
                persistent: true,
                combatOnly: true,
              },
              {
                id: 'test:unrelated-buff',
                category: 'buff',
                potency: 2,
                counter: 20,
                persistent: true,
              },
            ],
          }),
          actor('z-target', 'enemy', { actions: [], nextEventAt: 100_000 }),
        ],
        37,
      );
    const carrier = (state: CombatState) => state.actors.find(({ id }) => id === 'a-carrier')!;
    type DependencyOperation = Extract<
      CombatStatusMechanics['operations'][number],
      { operation: 'status_dependency' }
    >;
    const getDependency = (state: CombatState) =>
      carrier(state).effects.find(({ id }) => id === 'race:dragonborn-dependency')!;
    const getDependencyOperation = (state: CombatState) =>
      getDependency(state).mechanics!.operations[0]! as DependencyOperation;
    const setDependencyOperation = (state: CombatState, operation: DependencyOperation) => {
      const effect = getDependency(state);
      effect.mechanics = { ...effect.mechanics!, operations: [operation] };
      return effect;
    };
    const addStatus = (state: CombatState, id: string, potency: number) => {
      carrier(state).effects.push({ id, category: 'buff', potency, counter: 20, persistent: true });
      return state;
    };

    const protectedBacklash = createDependencyState('dependency-backlash-protection', true);
    const backlashAfterPenalty = advanceCombat(
      advanceCombat(advanceCombat(protectedBacklash, 1_000), 2_000),
      3_000,
    );
    expect(carrier(backlashAfterPenalty).effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', category: 'debuff' }),
    );
    const backlashAfterRecovery = advanceCombat(
      addStatus(backlashAfterPenalty, 'core:charge', 4),
      4_000,
    );
    expect(carrier(backlashAfterRecovery).effects).toContainEqual(
      expect.objectContaining({
        id: 'race:dragonborn-backlash',
        persistent: true,
        combatOnly: true,
      }),
    );
    expect(carrier(backlashAfterRecovery).effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:unrelated-debuff' }),
    );
    expect(carrier(backlashAfterRecovery).effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );

    const twoEmptyTurns = advanceCombat(
      createDependencyState('dependency-before-threshold'),
      1_000,
    );
    expect(carrier(twoEmptyTurns).effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );
    const firstPenalty = advanceCombat(twoEmptyTurns, 2_000);
    expect(carrier(firstPenalty).effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 1 }),
    );
    const accumulatedPenalty = advanceCombat(firstPenalty, 3_000);
    expect(carrier(accumulatedPenalty).effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 2 }),
    );

    const chargeRecovery = advanceCombat(addStatus(accumulatedPenalty, 'core:charge', 4), 4_000);
    expect(carrier(chargeRecovery).effects).not.toContainEqual(
      expect.objectContaining({ category: 'debuff' }),
    );
    expect(carrier(chargeRecovery).effects).toContainEqual(
      expect.objectContaining({ id: 'test:unrelated-buff' }),
    );
    expect(carrier(chargeRecovery).effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(
      carrier(chargeRecovery).effects.find(({ id }) => id === 'race:dragonborn-dependency')
        ?.mechanicCounters,
    ).toEqual({ 'test:energy-deprivation': 0 });

    const furyState = advanceCombat(
      addStatus(
        advanceCombat(createDependencyState('dependency-fury-recovery'), 2_000),
        'race:dragonborn-fury',
        2,
      ),
      3_000,
    );
    expect(carrier(furyState).effects).not.toContainEqual(
      expect.objectContaining({ category: 'debuff' }),
    );
    expect(carrier(furyState).effects).toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-fury', potency: 1 }),
    );

    const insufficientCharge = advanceCombat(
      addStatus(createDependencyState('dependency-insufficient-charge'), 'core:charge', 3),
      2_000,
    );
    expect(carrier(insufficientCharge).effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 3 }),
    );
    expect(carrier(insufficientCharge).effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );

    const freeFury = createDependencyState('dependency-resource-before-penalty');
    carrier(freeFury).effects.push({
      id: 'race:dragonborn-fury',
      category: 'buff',
      potency: undefined,
      counter: 10,
      persistent: true,
    });
    carrier(freeFury).effects.push({
      id: 'core:charge',
      category: 'buff',
      potency: 0,
      counter: 10,
      persistent: true,
    });
    const freeFuryTurn = advanceCombat(freeFury, 1_000);
    expect(carrier(freeFuryTurn).effects).toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-fury', potency: undefined }),
    );
    expect(carrier(freeFuryTurn).effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 0 }),
    );
    expect(getDependency(freeFuryTurn).mechanicCounters).toEqual({
      'test:energy-deprivation': 0,
    });

    const immune = createDependencyState('dependency-immune-penalty');
    carrier(immune).statusImmunities = ['core:fragile'];
    const immuneTurn = advanceCombat(advanceCombat(advanceCombat(immune, 1_000), 2_000), 3_000);
    expect(carrier(immuneTurn).effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:fragile' }),
    );

    const fallback = createDependencyState('dependency-defaulted-penalty');
    const fallbackEffect = getDependency(fallback);
    delete fallbackEffect.source;
    fallbackEffect.mechanicCounters = { 'test:energy-deprivation': 2 };
    const fallbackOperation = getDependencyOperation(fallback);
    setDependencyOperation(fallback, {
      ...fallbackOperation,
      penaltyStatus: { id: 'test:unregistered-fragile', category: 'debuff' },
    });
    carrier(fallback).effects.push({
      id: 'test:unregistered-fragile',
      category: 'debuff',
      potency: undefined,
      counter: 1,
      persistent: true,
      source: { kind: 'race', id: fallbackEffect.id },
    });
    const fallbackWithoutRegistry = createCombatState(
      'dependency-default-registry',
      fallback.actors,
      37,
    );
    fallbackWithoutRegistry.statusRegistry = undefined;
    fallbackWithoutRegistry.actors
      .find(({ id }) => id === 'a-carrier')!
      .effects.find(({ id }) => id === 'test:unregistered-fragile')!.potency = undefined;
    const fallbackTurn = advanceCombat(fallbackWithoutRegistry, 1);
    expect(carrier(fallbackTurn).effects).toContainEqual(
      expect.objectContaining({
        id: 'test:unregistered-fragile',
        potency: 1,
        source: { kind: 'race', id: 'race:dragonborn-dependency' },
      }),
    );

    const competingPenalty = createDependencyState('dependency-competing-penalty');
    carrier(competingPenalty).effects.push({
      id: 'core:fragile',
      category: 'debuff',
      potency: 9,
      counter: 20,
      persistent: true,
      source: { kind: 'item', id: 'item:strong-fragile' },
    });
    const competingPenaltyTurn = advanceCombat(
      advanceCombat(advanceCombat(competingPenalty, 1_000), 2_000),
      3_000,
    );
    expect(carrier(competingPenaltyTurn).effects).toContainEqual(
      expect.objectContaining({
        id: 'core:fragile',
        potency: 9,
        source: { kind: 'item', id: 'item:strong-fragile' },
      }),
    );

    const cappedPenalty = createDependencyState('dependency-capped-penalty');
    carrier(cappedPenalty).statusPotencyCaps = { 'core:fragile': 1 };
    getDependency(cappedPenalty).mechanicCounters = { 'test:energy-deprivation': 2 };
    carrier(cappedPenalty).effects.push({
      id: 'core:fragile',
      category: 'debuff',
      potency: 1,
      counter: 1,
      persistent: true,
      source: { kind: 'race', id: 'race:dragonborn-dependency' },
    });
    const cappedPenaltyTurn = advanceCombat(cappedPenalty, 1_000);
    expect(carrier(cappedPenaltyTurn).effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 1 }),
    );
    expect(cappedPenaltyTurn.log).not.toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('acumula core:fragile') }),
    );
  });

  it('removes only the configured status through a reusable end-of-turn operation', () => {
    const removalEffect = {
      id: 'test:status-removal',
      category: 'buff',
      potency: 1,
      counter: 1,
      persistent: true,
      mechanics: {
        operations: [
          {
            trigger: 'turn_end',
            operation: 'status_remove',
            statusId: 'test:removed-status',
          },
          {
            trigger: 'turn_end',
            operation: 'status_remove',
            statusId: 'test:missing-status',
          },
        ] as unknown as CombatStatusMechanics['operations'],
      },
    } as AppliedCombatEffect;
    const state = createCombatState(
      'status-removal-operation',
      [
        actor('a-carrier', 'party', {
          actions: [],
          effects: [
            removalEffect,
            {
              id: 'test:removed-status',
              category: 'debuff',
              potency: 3,
              counter: 10,
              persistent: true,
            },
            {
              id: 'test:preserved-status',
              category: 'debuff',
              potency: 2,
              counter: 10,
              persistent: true,
            },
          ],
        }),
        actor('z-target', 'enemy', { actions: [], nextEventAt: 100_000 }),
      ],
      41,
    );

    const result = advanceCombat(state, 1);
    const carrier = result.actors.find(({ id }) => id === 'a-carrier')!;
    expect(carrier.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:removed-status' }),
    );
    expect(carrier.effects).toContainEqual(
      expect.objectContaining({ id: 'test:preserved-status' }),
    );
  });
});
