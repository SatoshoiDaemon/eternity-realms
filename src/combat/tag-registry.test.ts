import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import {
  BASE_ENEMY_TAGS,
  evaluateTagEffects,
  loadTagRegistry,
  matchesStatusModifier,
  type EnemyTagDefinition,
  type TagCondition,
} from './tag-registry';

function setPath(root: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split('.');
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    const child = current[segment];
    if (typeof child !== 'object' || child === null) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  const leaf = segments.at(-1);
  if (leaf) {
    current[leaf] = value;
  }
}

function matchingContext(conditions: TagCondition[]): Record<string, unknown> {
  const context: Record<string, unknown> = {};
  for (const condition of conditions) {
    if (condition.op === 'eq') {
      setPath(context, condition.path, condition.value);
    } else if (condition.op === 'eq_any') {
      setPath(
        context,
        condition.path,
        Array.isArray(condition.value) ? condition.value[0] : undefined,
      );
    } else if (condition.op === 'includes') {
      setPath(context, condition.path, [condition.value]);
    } else if (condition.op === 'includes_field') {
      setPath(context, condition.path, ['matched']);
      setPath(context, String(condition.value), 'matched');
    } else if (condition.op === 'includes_id') {
      setPath(context, condition.path, [{ id: condition.value }]);
    } else if (condition.op === 'has_equipment_property') {
      setPath(context, condition.path, [{ id: 'gear:test-armor', properties: [condition.value] }]);
    } else if (condition.op === 'includes_any') {
      setPath(context, condition.path, Array.isArray(condition.value) ? [condition.value[0]] : []);
    } else if (condition.op === 'has_non_nulo_energy') {
      setPath(context, condition.path, { energyPath: 'mana', energy: { mana: 1 } });
    } else if (
      condition.op === 'not_includes' ||
      condition.op === 'not_includes_any' ||
      condition.op === 'not_includes_id'
    ) {
      const existing = condition.path.split('.').reduce<unknown>((value, part) => {
        if (typeof value !== 'object' || value === null) return undefined;
        return (value as Record<string, unknown>)[part];
      }, context);
      if (!Array.isArray(existing)) setPath(context, condition.path, []);
    } else if (condition.op === 'truthy') {
      setPath(context, condition.path, true);
    } else if (condition.op === 'gt' && typeof condition.value === 'number') {
      setPath(context, condition.path, condition.value + 1);
    } else if (condition.op === 'lt' && typeof condition.value === 'number') {
      setPath(context, condition.path, condition.value - 1);
    } else if (condition.op === 'eq_field') {
      const field = String(condition.value);
      const value = 'matched';
      setPath(context, condition.path, value);
      setPath(context, field, value);
    } else if (condition.op === 'neq_field') {
      const field = String(condition.value);
      setPath(context, condition.path, 'actual');
      setPath(context, field, 'expected');
    } else if (condition.op === 'neq') {
      setPath(context, condition.path, '__different__');
    }
  }
  return context;
}

const registry = loadTagRegistry(BASE_ENEMY_TAGS);

describe('data driven enemy tags', () => {
  it('loads the complete namespaced 83 tag core registry including declarative markers', () => {
    expect(registry).toHaveLength(83);
    expect(registry.every((tag) => tag.id.includes(':'))).toBe(true);
    expect(registry.find(({ id }) => id === 'base:malignant')?.modifiers).toEqual([]);
    expect(new Set(registry.map((tag) => tag.id)).size).toBe(83);
    expect(registry.find(({ id }) => id === 'base:monster')?.properties).toContain('monster');
    expect(registry.find(({ id }) => id === 'base:nature-threat')?.properties).toContain(
      'nature-threat',
    );
    expect(registry.find(({ id }) => id === 'base:divine')?.properties).toContain('divine-source');
    expect(registry.find(({ id }) => id === 'base:profane')?.properties).toContain(
      'profane-source',
    );
    expect(registry.find(({ id }) => id === 'energy:aura-sixth-sense')?.name).toBe(
      'Sexto Sentido — Igual aos Céus',
    );
  });

  it('validates declarative target status priorities and status exchanges', () => {
    const template = registry[0]!;
    const priorityTag: EnemyTagDefinition = {
      ...template,
      id: 'mod:target-status-priority',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'prefer-prey-mark',
          event: 'targeting.check',
          interactionId: 'mod:prefer-prey-mark',
          effect: {
            type: 'targeting_modifier',
            value: {
              targetStatusPriority: { statusId: 'race:beast-prey-mark', source: 'attacker' },
            },
          },
        },
      ],
    };
    expect(loadTagRegistry([priorityTag])).toHaveLength(1);
    expect(() =>
      loadTagRegistry([
        {
          ...priorityTag,
          modifiers: [
            {
              ...priorityTag.modifiers[0]!,
              effect: {
                type: 'targeting_modifier',
                value: { targetStatusPriority: { source: 'unknown' } },
              },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');

    const exchangeTag: EnemyTagDefinition = {
      ...template,
      id: 'mod:status-exchange',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'consume-prey-mark',
          event: 'damage.dealt',
          interactionId: 'mod:consume-prey-mark',
          effect: {
            type: 'status_exchange',
            value: {
              consumeStatusId: 'race:beast-prey-mark',
              rewards: [
                {
                  status: { id: 'core:charge', category: 'buff', potency: 1, counter: 1 },
                  stack: true,
                },
              ],
            },
          },
        },
      ],
    };
    expect(loadTagRegistry([exchangeTag])).toHaveLength(1);
    for (const event of ['action.used', 'attack.outgoing']) {
      expect(
        loadTagRegistry([
          {
            ...exchangeTag,
            modifiers: [
              {
                ...exchangeTag.modifiers[0]!,
                event,
                effect: {
                  type: 'status_exchange',
                  value: {
                    consumeStatusId: 'core:charge',
                    consumeFrom: 'actor',
                    consumeAmount: 2,
                    rewardTo: 'actor',
                    rewards: [
                      { status: { id: 'core:attack-increase', category: 'buff', potency: 2 } },
                    ],
                  },
                },
              },
            ],
          },
        ]),
      ).toHaveLength(1);
    }
    expect(() =>
      loadTagRegistry([
        {
          ...exchangeTag,
          modifiers: [
            {
              ...exchangeTag.modifiers[0]!,
              effect: {
                type: 'status_exchange',
                value: { consumeStatusId: 'race:beast-prey-mark', rewards: [] },
              },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...exchangeTag,
          modifiers: [{ ...exchangeTag.modifiers[0]!, event: 'combat.start' }],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('validates declarative target tag priorities', () => {
    const template = registry[0]!;
    const preference: EnemyTagDefinition = {
      ...template,
      id: 'mod:nature-target-priority',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'prioritize-nature-threats',
          event: 'targeting.check',
          interactionId: 'mod:prioritize-nature-threats',
          effect: {
            type: 'targeting_modifier',
            value: { targetTagPriority: { tags: ['base:nature-threat'] } },
          },
        },
      ],
    };

    const natureThreat = registry.find(({ id }) => id === 'base:nature-threat')!;
    expect(loadTagRegistry([preference, natureThreat])).toHaveLength(2);
    expect(() => loadTagRegistry([preference])).toThrow('Unknown target priority tag');
    expect(() =>
      loadTagRegistry([
        {
          ...preference,
          modifiers: [
            {
              ...preference.modifiers[0]!,
              effect: { type: 'targeting_modifier', value: { targetTagPriority: { tags: [] } } },
            },
          ],
        },
        natureThreat,
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('validates attack-memory reactions and field-aware array conditions', () => {
    const template = registry[0]!;
    const tagId = 'mod:attack-memory';
    const memoryTag: EnemyTagDefinition = {
      ...template,
      id: tagId,
      eventsObserved: ['attack.incoming'],
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: `${tagId}:remember`,
          event: 'attack.incoming',
          interactionId: `${tagId}:remember`,
          effect: { type: 'memorize_action', value: true },
        },
      ],
    };
    expect(loadTagRegistry([memoryTag])).toHaveLength(1);
    expect(() =>
      loadTagRegistry([
        {
          ...memoryTag,
          modifiers: [
            {
              ...memoryTag.modifiers[0]!,
              effect: { type: 'memorize_action', value: false },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...memoryTag,
          modifiers: [
            {
              ...memoryTag.modifiers[0]!,
              event: 'damage.received',
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...memoryTag,
          modifiers: [
            {
              ...memoryTag.modifiers[0]!,
              effect: { type: 'on_self_effects', value: 'core:haste' },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...memoryTag,
          modifiers: [
            {
              ...memoryTag.modifiers[0]!,
              effect: { type: 'damage_multiplier', value: 2 },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');

    const repeatedActionTag: EnemyTagDefinition = {
      ...memoryTag,
      modifiers: [
        {
          ...memoryTag.modifiers[0]!,
          id: `${tagId}:repeat`,
          conditions: [
            {
              path: 'defender.rememberedActionIds',
              op: 'includes_field',
              value: 'action.id',
            },
          ],
          effect: {
            type: 'on_self_effect',
            value: { id: 'core:haste', category: 'buff', potency: 4, counter: 1 },
          },
        },
      ],
    };
    const repeatedActionRegistry = loadTagRegistry([repeatedActionTag]);
    expect(
      evaluateTagEffects(
        [tagId],
        'attack.incoming',
        {
          defender: { rememberedActionIds: ['enemy:slash'] },
          action: { id: 'enemy:slash' },
        },
        repeatedActionRegistry,
      ),
    ).toHaveLength(1);
    expect(
      evaluateTagEffects(
        [tagId],
        'attack.incoming',
        {
          defender: { rememberedActionIds: ['enemy:slash'] },
          action: { id: 'enemy:other' },
        },
        repeatedActionRegistry,
      ),
    ).toHaveLength(0);
    expect(() =>
      loadTagRegistry([
        {
          ...repeatedActionTag,
          modifiers: [
            {
              ...repeatedActionTag.modifiers[0]!,
              conditions: [
                {
                  path: 'defender.rememberedActionIds',
                  op: 'includes_field',
                  value: 12,
                },
              ],
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('validates nonlethal marked-target windows and restricts them to outgoing attacks', () => {
    const template = registry[0]!;
    const nonlethalTag: EnemyTagDefinition = {
      ...template,
      id: 'mod:nonlethal-target-window',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'protect-marked-target',
          event: 'attack.outgoing',
          interactionId: 'mod:protect-marked-target',
          effect: {
            type: 'nonlethal_target',
            value: { statusId: 'mod:marked-prey', beforeActions: 4 },
          },
        },
      ],
    };
    expect(loadTagRegistry([nonlethalTag])).toHaveLength(1);
    expect(() =>
      loadTagRegistry([
        {
          ...nonlethalTag,
          modifiers: [
            {
              ...nonlethalTag.modifiers[0]!,
              effect: {
                type: 'nonlethal_target',
                value: { statusId: 'mod:marked-prey', beforeActions: 0 },
              },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...nonlethalTag,
          modifiers: [{ ...nonlethalTag.modifiers[0]!, event: 'damage.dealt' }],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('validates nonlethal attack rules and limits them to outgoing attacks', () => {
    const template = registry[0]!;
    const nonlethalTag: EnemyTagDefinition = {
      ...template,
      id: 'mod:nonlethal-attacks',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'prevent-lethal-attacks',
          event: 'attack.outgoing',
          interactionId: 'mod:prevent-lethal-attacks',
          effect: {
            type: 'nonlethal_attack',
            value: { allowLethalInDefense: true },
          },
        },
      ],
    };
    expect(loadTagRegistry([nonlethalTag])).toHaveLength(1);
    expect(() =>
      loadTagRegistry([
        {
          ...nonlethalTag,
          modifiers: [
            {
              ...nonlethalTag.modifiers[0]!,
              effect: {
                type: 'nonlethal_attack',
                value: { allowLethalInDefense: 'sometimes' },
              },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...nonlethalTag,
          modifiers: [
            {
              ...nonlethalTag.modifiers[0]!,
              effect: {
                type: 'nonlethal_attack',
                value: { minimumTargetHpRatio: 1.01 },
              },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...nonlethalTag,
          modifiers: [
            {
              ...nonlethalTag.modifiers[0]!,
              effect: {
                type: 'nonlethal_attack',
                value: { minimumTargetHpRatio: -0.01 },
              },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([
        {
          ...nonlethalTag,
          modifiers: [{ ...nonlethalTag.modifiers[0]!, event: 'damage.dealt' }],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('matches reusable equipment properties on any equipped item', () => {
    const template = registry[0]!;
    const armorRule: EnemyTagDefinition = {
      ...template,
      id: 'mod:equipped-armor-property',
      name: 'Equipped armor property',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'equipped-corporeal-armor',
          event: 'damage.incoming',
          interactionId: 'mod:equipped-corporeal-armor',
          conditions: [
            {
              path: 'defender.equipment',
              op: 'has_equipment_property',
              value: 'corporeal-armor',
            },
          ],
          effect: { type: 'damage_multiplier', value: 0.5 },
        },
      ],
    };
    const armorRegistry = loadTagRegistry([armorRule]);

    expect(
      evaluateTagEffects(
        [armorRule.id],
        'damage.incoming',
        { defender: { equipment: [{ id: 'gear:plate', properties: ['corporeal-armor'] }] } },
        armorRegistry,
      ),
    ).toEqual([expect.objectContaining({ type: 'damage_multiplier', value: 0.5 })]);
    expect(
      evaluateTagEffects(
        [armorRule.id],
        'damage.incoming',
        { defender: { equipment: [{ id: 'gear:staff', properties: ['corporeal-weapon'] }] } },
        armorRegistry,
      ),
    ).toEqual([]);
    for (const invalidValue of [undefined, 1, {}]) {
      expect(() =>
        loadTagRegistry([
          {
            ...armorRule,
            modifiers: [
              {
                ...armorRule.modifiers[0]!,
                conditions: [
                  {
                    path: 'defender.equipment',
                    op: 'has_equipment_property',
                    value: invalidValue,
                  },
                ],
              },
            ],
          },
        ]),
      ).toThrow('Invalid enemy tag rule');
    }
  });

  it('combines required conditions with any matching alternative condition', () => {
    const template = registry[0]!;
    const ruleTag = {
      ...template,
      id: 'mod:any-condition-group',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'mod:any-condition-group:rule',
          event: 'damage.received',
          conditions: [{ path: 'defender.affinityElement', op: 'eq', value: 'fire' }],
          anyConditions: [
            { path: 'defender.hpRatio', op: 'lte', value: 0.3 },
            { path: 'damageRatio', op: 'gte', value: 0.2 },
          ],
          interactionId: 'mod:any-condition-group',
          effect: {
            type: 'on_self_effect',
            value: { id: 'core:shield', category: 'buff', potency: 1, counter: 1 },
          },
        },
      ],
    };
    const alternativeRegistry = loadTagRegistry([ruleTag]);
    const evaluate = (hpRatio: number, damageRatio: number, affinityElement = 'fire') =>
      evaluateTagEffects(
        [ruleTag.id],
        'damage.received',
        { defender: { hpRatio, affinityElement }, damageRatio },
        alternativeRegistry,
      );

    expect(evaluate(0.25, 0)).toHaveLength(1);
    expect(evaluate(0.8, 0.25)).toHaveLength(1);
    expect(evaluate(0.8, 0.1)).toHaveLength(0);
    expect(evaluate(0.25, 0, 'water')).toHaveLength(0);
  });

  it('compares a numeric event value to a fraction of another field', () => {
    const template = registry[0]!;
    const fractionRule: EnemyTagDefinition = {
      ...template,
      id: 'mod:relative-damage-threshold',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'mod:relative-damage-threshold:rule',
          event: 'damage.dealt',
          interactionId: 'mod:relative-damage-threshold',
          conditions: [
            {
              path: 'hpLost',
              op: 'gt_ratio_field',
              value: 'defender.hp.maximum',
              ratio: 0.1,
            },
          ],
          effect: {
            type: 'on_self_effect',
            value: { id: 'core:blessing', category: 'buff', potency: 3, counter: 2 },
          },
        },
      ],
    };
    const fractionRegistry = loadTagRegistry([fractionRule]);
    const evaluate = (hpLost: number, maximum: number) =>
      evaluateTagEffects(
        [fractionRule.id],
        'damage.dealt',
        { hpLost, defender: { hp: { maximum } } },
        fractionRegistry,
      );

    expect(evaluate(10, 100)).toHaveLength(0);
    expect(evaluate(11, 100)).toContainEqual(expect.objectContaining({ type: 'on_self_effect' }));
    expect(evaluate(1, 5)).toContainEqual(expect.objectContaining({ type: 'on_self_effect' }));
    expect(evaluate(1, Number.NaN)).toHaveLength(0);
    for (const invalid of [
      { value: 100, ratio: 0.1 },
      { value: 'defender.hp.maximum', ratio: 0 },
      { value: 'defender.hp.maximum', ratio: -0.1 },
      { value: 'defender.hp.maximum', ratio: Number.NaN },
    ]) {
      expect(() =>
        loadTagRegistry([
          {
            ...fractionRule,
            modifiers: [
              {
                ...fractionRule.modifiers[0]!,
                conditions: [
                  {
                    path: 'hpLost',
                    op: 'gt_ratio_field',
                    ...invalid,
                  },
                ],
              },
            ],
          },
        ]),
      ).toThrow('Invalid enemy tag rule');
    }
  });

  it('matches status modifiers by affected attribute and direction', () => {
    const template = registry[0]!;
    const speedImmunity: EnemyTagDefinition = {
      ...template,
      id: 'mod:slow-body-status-immunity',
      modifiers: [
        {
          id: 'reject-speed-increases',
          event: 'status.incoming',
          conditions: [
            {
              path: 'status.mechanics.modifiers',
              op: 'has_status_modifier',
              value: { target: 'attribute', attribute: 'speed', direction: 'increase' },
            },
          ],
          interactionId: 'mod:slow-body-speed-immunity',
          potency: 100,
          priority: 100,
          effect: { type: 'status_immunity', value: 'buff' },
        },
      ],
    };
    const speedRegistry = loadTagRegistry([speedImmunity]);
    const speedBuff = {
      category: 'buff',
      mechanics: {
        modifiers: [{ target: 'attribute', attribute: 'speed', mode: 'add', valuePerPotency: 10 }],
      },
    };
    const speedDebuff = {
      category: 'debuff',
      mechanics: {
        modifiers: [
          { target: 'attribute', attribute: 'speed', mode: 'multiply', valuePerPotency: -0.1 },
        ],
      },
    };

    expect(
      evaluateTagEffects(
        [speedImmunity.id],
        'status.incoming',
        { status: speedBuff },
        speedRegistry,
      ),
    ).toEqual([expect.objectContaining({ type: 'status_immunity', value: 'buff' })]);
    expect(
      evaluateTagEffects(
        [speedImmunity.id],
        'status.incoming',
        { status: speedDebuff },
        speedRegistry,
      ),
    ).toEqual([]);
    expect(() =>
      loadTagRegistry([
        {
          ...speedImmunity,
          modifiers: [
            {
              ...speedImmunity.modifiers[0]!,
              conditions: [
                {
                  path: 'status.mechanics.modifiers',
                  op: 'has_status_modifier',
                  value: { target: 'attribute', attribute: 'speed' },
                },
              ],
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('requires attributes for speed modifier conditions and modifier immunities', () => {
    const template = registry[0]!;
    const conditionRule = (value: unknown) => ({
      ...template,
      id: 'test:status-modifier-condition',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:status-modifier-condition:rule',
          event: 'status.incoming',
          conditions: [{ path: 'status.mechanics.modifiers', op: 'has_status_modifier', value }],
        },
      ],
    });
    const immunityRule = (value: unknown) => ({
      ...template,
      id: 'test:status-modifier-immunity',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:status-modifier-immunity:rule',
          event: 'status.incoming',
          conditions: [],
          effect: { type: 'status_modifier_immunity', value },
        },
      ],
    });

    expect(() =>
      loadTagRegistry([conditionRule({ target: 'attribute', direction: 'increase' })]),
    ).toThrow('Invalid enemy tag rule');
    expect(() =>
      loadTagRegistry([immunityRule({ target: 'attribute', direction: 'increase' })]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('resolves dynamic status modifiers and action-interval speed changes', () => {
    const descriptor = { target: 'attribute', attribute: 'speed', direction: 'increase' };
    const dynamicSpeedModifier = {
      target: 'attribute',
      attributePath: 'feralBodyAttribute',
      mode: 'add',
      valuePerPotencyPath: 'feralBodyBonus',
    };
    expect(
      matchesStatusModifier([dynamicSpeedModifier], descriptor, {
        defender: { feralBodyAttribute: 'speed', feralBodyBonus: 5 },
      }),
    ).toBe(true);
    expect(
      matchesStatusModifier(
        [{ target: 'action_interval', mode: 'multiply', valuePerPotency: -0.2 }],
        { target: 'action_interval', direction: 'increase' },
        {},
      ),
    ).toBe(true);
    expect(
      matchesStatusModifier(
        [{ target: 'action_interval', mode: 'multiply', valueByPotency: [1.2] }],
        { target: 'action_interval', direction: 'decrease' },
        {},
      ),
    ).toBe(true);
    expect(
      matchesStatusModifier(
        [{ target: 'action_interval', mode: 'multiply', valueByPotency: [0.8] }],
        { target: 'action_interval', direction: 'decrease' },
        {},
      ),
    ).toBe(false);
  });

  it('returns false for malformed or unrelated status modifier descriptors', () => {
    const descriptor = { target: 'attribute', attribute: 'speed', direction: 'increase' };
    expect(matchesStatusModifier(undefined, descriptor, {})).toBe(false);
    expect(matchesStatusModifier([], undefined, {})).toBe(false);
    expect(matchesStatusModifier([], { ...descriptor, target: 1 }, {})).toBe(false);
    expect(matchesStatusModifier([null, { target: 'movement' }], descriptor, {})).toBe(false);
    expect(
      matchesStatusModifier(
        [{ target: 'attribute', attribute: 'strength', mode: 'add', valuePerPotency: 2 }],
        descriptor,
        {},
      ),
    ).toBe(false);
    expect(
      matchesStatusModifier(
        [{ target: 'attribute', attribute: 'speed', mode: 'add', valuePerPotency: 'fast' }],
        { ...descriptor, direction: 'sideways' },
        {},
      ),
    ).toBe(false);
    expect(
      matchesStatusModifier(
        [{ target: 'attribute', attribute: 'speed', mode: 'add', valuePerPotency: 'fast' }],
        descriptor,
        {},
      ),
    ).toBe(false);
    expect(
      matchesStatusModifier(
        [{ target: 'attribute', attribute: 'speed', mode: 'add', valueByPotency: [Number.NaN] }],
        descriptor,
        {},
      ),
    ).toBe(false);
    expect(
      matchesStatusModifier(
        [{ target: 'attribute', attributePath: 'attributeName', mode: 'add', valuePerPotency: 1 }],
        descriptor,
        { target: { attributeName: 'strength' } },
      ),
    ).toBe(false);
    expect(
      matchesStatusModifier(
        [
          {
            target: 'attribute',
            attribute: 'speed',
            mode: 'add',
            valuePerPotencyPath: 'speedBonus',
          },
        ],
        descriptor,
        { defender: { speedBonus: 'fast' } },
      ),
    ).toBe(false);
  });

  it('registers Celestial Premonition as a consumable reaction to surprise attacks', () => {
    const tagId = 'energy:unaffiliated-premonition';
    const combatStart = evaluateTagEffects([tagId], 'combat.start', { actor: {} }, registry);
    const surpriseAttack = evaluateTagEffects(
      [tagId],
      'attack.hit',
      { attack: { properties: ['surprise'] } },
      registry,
    );
    const ordinaryAttack = evaluateTagEffects(
      [tagId],
      'attack.hit',
      { attack: { properties: ['ordinary'] } },
      registry,
    );
    const inevitableAttack = evaluateTagEffects(
      [tagId],
      'attack.hit',
      { attack: { properties: ['surprise', 'inevitable'] } },
      registry,
    );

    expect(combatStart[0]).toMatchObject({
      type: 'on_combat_start_effect',
      value: {
        target: 'self',
        status: { id: 'energy:unaffiliated-premonition', potency: 1, counter: 99 },
      },
    });
    expect(surpriseAttack[0]).toMatchObject({
      type: 'forced_evasion',
      value: {
        statusId: 'energy:unaffiliated-premonition',
        potencyCost: 1,
        message: expect.stringContaining('Prenúncio Celestial'),
      },
    });
    expect(ordinaryAttack).toEqual([]);
    expect(inevitableAttack).toEqual([]);
  });

  it('registers Chosen by Death as a conditional time and movement field immunity', () => {
    const tagId = 'energy:unaffiliated-chosen-by-death';
    expect(registry.find(({ id }) => id === tagId)?.modifiers).toHaveLength(2);
    expect(
      evaluateTagEffects(
        [tagId],
        'environment.tick',
        { environment: { hazards: ['time-distortion'] } },
        registry,
      ),
    ).toContainEqual(
      expect.objectContaining({
        type: 'environment_modifier',
        value: { ignoreActionIntervalMultiplier: true },
      }),
    );
    expect(
      evaluateTagEffects(
        [tagId],
        'environment.tick',
        { environment: { hazards: ['gravity-distortion'] } },
        registry,
      ),
    ).toContainEqual(
      expect.objectContaining({
        type: 'environment_modifier',
        value: { ignoreMovementDistanceMultiplier: true },
      }),
    );
    expect(
      evaluateTagEffects(
        [tagId],
        'environment.tick',
        { environment: { hazards: ['spacetime-domain'] } },
        registry,
      ),
    ).toHaveLength(2);
    expect(
      evaluateTagEffects([tagId], 'environment.tick', { environment: { hazards: [] } }, registry),
    ).toEqual([]);
  });

  it('loads marker tags with no modifiers and they emit no tag effects', () => {
    const marker = {
      id: 'test:marker',
      category: 'nature',
      name: 'Marker',
      description: 'A tag used only as a declarative condition.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: [],
      modifiers: [],
      interactions: [],
      requirements: [],
      properties: ['marker'],
    };

    const [tag] = loadTagRegistry([marker]);
    expect(tag).toEqual(marker);
    expect(evaluateTagEffects([marker.id], 'damage.incoming', {}, [tag!])).toEqual([]);
  });

  it('validates data-driven attribute harvest selectors and percentages', () => {
    const harvestTag = (value: unknown) => ({
      id: 'test:harvest',
      category: 'behavior',
      name: 'Harvest',
      description: 'Harvest one attribute from a defeated target.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: ['entity.devoured'],
      modifiers: [
        {
          id: 'test-harvest',
          event: 'entity.devoured',
          conditions: [],
          interactionId: 'test:harvest',
          potency: 1,
          priority: 1,
          effect: { type: 'attribute_harvest', value },
        },
      ],
      interactions: [],
      requirements: [],
      properties: ['racial'],
    });
    const valid = {
      attributes: ['strength'],
      selection: 'highest',
      group: 'physical',
      percentage: 5,
      satisfyNeedId: 'human-flesh',
    };

    expect(loadTagRegistry([harvestTag(valid)])).toHaveLength(1);
    expect(() => loadTagRegistry([harvestTag({ ...valid, percentage: -1 })])).toThrow(
      'Invalid enemy tag rule or definition: test:harvest',
    );
    expect(() => loadTagRegistry([harvestTag({ ...valid, selection: 'random' })])).toThrow(
      'Invalid enemy tag rule or definition: test:harvest',
    );
  });

  it('does not multiply an equivalent shadow resistance from two tags twice', () => {
    const result = evaluateTagEffects(['base:undead', 'base:cursed'], 'damage.incoming', {
      damage: { element: 'shadow', channel: 'magical', properties: [] },
    });

    expect(result.filter((effect) => effect.interactionId === 'damage:shadow')).toHaveLength(1);
    expect(result.find((effect) => effect.interactionId === 'damage:shadow')?.type).toBe(
      'damage_multiplier',
    );
    expect(result.find((effect) => effect.interactionId === 'damage:shadow')?.value).toBe(0.5);
  });

  it('suppresses only disabled declarative racial interactions for a hungry actor', () => {
    const vampireTag = loadOfficialContent().enemyTags.get('race:vampire-blood-regeneration')!;
    const fed = evaluateTagEffects(
      [vampireTag.id],
      'environment.tick',
      { actor: { disabledInteractionIds: [] }, environment: { timeOfDay: 'day' } },
      [vampireTag],
    );
    const hungry = evaluateTagEffects(
      [vampireTag.id],
      'environment.tick',
      {
        actor: { disabledInteractionIds: ['race:vampire:base-regeneration'] },
        environment: { timeOfDay: 'day' },
      },
      [vampireTag],
    );
    const disabledTagOwner = evaluateTagEffects(
      [vampireTag.id],
      'environment.tick',
      {
        actor: { disabledInteractionIds: [] },
        tagOwner: { disabledInteractionIds: ['race:vampire:base-regeneration'] },
        environment: { timeOfDay: 'day' },
      },
      [vampireTag],
    );

    expect(
      fed.some(({ interactionId }) => interactionId === 'race:vampire:base-regeneration'),
    ).toBe(true);
    expect(
      hungry.some(({ interactionId }) => interactionId === 'race:vampire:base-regeneration'),
    ).toBe(false);
    expect(hungry.some(({ interactionId }) => interactionId === 'race:vampire:sunlight')).toBe(
      true,
    );
    expect(
      disabledTagOwner.some(
        ({ interactionId }) => interactionId === 'race:vampire:base-regeneration',
      ),
    ).toBe(false);
  });

  it('makes an unanchored ghost intangible to ordinary physical attacks', () => {
    const ordinary = evaluateTagEffects(['base:ghost', 'base:ethereal'], 'targeting.check', {
      attack: { channel: 'physical', properties: [] },
    });
    const anchored = evaluateTagEffects(['base:ghost', 'base:ethereal'], 'targeting.check', {
      attack: { channel: 'physical', properties: ['spiritual', 'anchoring'] },
    });
    const telekinetic = evaluateTagEffects(['base:ghost', 'base:ethereal'], 'targeting.check', {
      attack: { channel: 'physical', properties: ['telekinetic'] },
    });

    expect(ordinary.some((effect) => effect.type === 'target_gate')).toBe(true);
    expect(anchored.some((effect) => effect.type === 'target_gate')).toBe(false);
    expect(telekinetic.some((effect) => effect.type === 'target_gate')).toBe(false);
  });

  it('lets Angel contact Expurgo bypass only the ethereal phase gate', () => {
    const angelTag = loadOfficialContent().enemyTags.get('race:angel-halo-genesi')!;
    const context = (kind: string) => ({
      action: { kind },
      attack: { channel: 'physical', properties: [] },
      defender: { tags: ['base:ethereal'] },
    });
    const contact = evaluateTagEffects([angelTag.id], 'targeting.check', context('attack'), [
      angelTag,
    ]);
    const ranged = evaluateTagEffects([angelTag.id], 'targeting.check', context('ranged'), [
      angelTag,
    ]);
    const ordinary = evaluateTagEffects([angelTag.id], 'targeting.check', context('magic'), [
      angelTag,
    ]);

    expect(contact).toContainEqual(
      expect.objectContaining({ type: 'target_gate_bypass', value: 'targeting:phase' }),
    );
    expect(ranged).not.toContainEqual(expect.objectContaining({ type: 'target_gate_bypass' }));
    expect(ordinary).not.toContainEqual(expect.objectContaining({ type: 'target_gate_bypass' }));
  });

  it('validates paid on-target effects and execution operations', () => {
    const template = registry[0]!;
    const targetEffect = (value: unknown) => ({
      ...template,
      id: 'test:paid-target-effect',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:paid-target-effect:rule',
          event: 'damage.dealt',
          conditions: [],
          effect: { type: 'on_target_effect', value },
        },
      ],
    });
    const execution = (value: unknown) => ({
      ...template,
      id: 'test:execute-target',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:execute-target:rule',
          event: 'damage.dealt',
          conditions: [],
          effect: { type: 'execute_target', value },
        },
      ],
    });

    expect(
      loadTagRegistry([
        targetEffect({
          status: { id: 'core:rupture', category: 'debuff', potency: 1, counter: 1 },
          cost: { statusId: 'core:charge', amount: 8 },
        }),
        execution(true),
      ]),
    ).toHaveLength(2);
    for (const invalidCost of [
      { statusId: '', amount: 8 },
      { statusId: 'core:charge', amount: 0 },
    ]) {
      expect(() =>
        loadTagRegistry([
          targetEffect({
            status: { id: 'core:rupture', category: 'debuff' },
            cost: invalidCost,
          }),
        ]),
      ).toThrow('Invalid enemy tag rule');
    }
    expect(() => loadTagRegistry([execution(false)])).toThrow('Invalid enemy tag rule');
  });

  it('makes invisible targets unavailable without detection, revelation, or area attacks', () => {
    const hidden = evaluateTagEffects(['base:invisible'], 'targeting.check', {
      attack: { channel: 'physical', properties: [] },
      defender: { revealed: false },
    });
    const detected = evaluateTagEffects(['base:invisible'], 'targeting.check', {
      attack: { channel: 'physical', properties: ['tracking'] },
      defender: { revealed: false },
    });
    const revealed = evaluateTagEffects(['base:invisible'], 'targeting.check', {
      attack: { channel: 'physical', properties: [] },
      defender: { revealed: true },
    });

    expect(hidden.some((effect) => effect.type === 'target_gate')).toBe(true);
    expect(detected.some((effect) => effect.type === 'target_gate')).toBe(false);
    expect(revealed.some((effect) => effect.type === 'target_gate')).toBe(false);
  });

  it('keeps Sem Afinidade undetectable by tracking or revelation while area attacks can hit', () => {
    const tag = loadOfficialContent().enemyTags.get('energy:unaffiliated-invisible')!;
    const blocked = (properties: string[], revealed = false) =>
      evaluateTagEffects(
        [tag.id],
        'targeting.check',
        {
          attack: { channel: 'physical', properties },
          defender: { revealed },
        },
        [tag],
      ).some((effect) => effect.type === 'target_gate');

    expect(blocked([])).toBe(true);
    expect(blocked(['tracking'])).toBe(true);
    expect(blocked(['revealing'], true)).toBe(true);
    expect(blocked(['area'])).toBe(false);
  });

  it('makes spiritual attacks critical against ghosts and doubles holy damage', () => {
    const critical = evaluateTagEffects(['base:ghost'], 'attack.hit', {
      attack: { channel: 'magical', properties: ['spiritual'] },
    });
    const ordinary = evaluateTagEffects(['base:ghost'], 'attack.hit', {
      attack: { channel: 'physical', properties: [] },
    });
    const holy = evaluateTagEffects(['base:ghost'], 'damage.incoming', {
      damage: { channel: 'magical', element: 'holy', properties: [] },
    });

    expect(critical.find((effect) => effect.type === 'forced_critical')?.value).toBe(1.75);
    expect(ordinary.some((effect) => effect.type === 'forced_critical')).toBe(false);
    expect(holy.find((effect) => effect.type === 'damage_multiplier')?.value).toBe(2);
  });

  it('applies material weaknesses and environmental affinity from rules, not creature names', () => {
    const mineral = evaluateTagEffects(['base:mineral'], 'damage.incoming', {
      damage: { channel: 'physical', subtype: 'crushing', properties: [] },
    });
    const plant = evaluateTagEffects(['base:plant'], 'environment.tick', {
      environment: { element: 'nature', condition: 'fertile' },
    });

    expect(
      mineral.some(
        (effect) =>
          effect.type === 'damage_multiplier' &&
          typeof effect.value === 'number' &&
          effect.value > 1,
      ),
    ).toBe(true);
    expect(plant.some((effect) => effect.type === 'regeneration')).toBe(true);
  });

  it('validates duplicate IDs, unnamespaced IDs, invalid rules, and unknown lookups', () => {
    expect(() => loadTagRegistry([BASE_ENEMY_TAGS[0], BASE_ENEMY_TAGS[0]])).toThrow(
      'Duplicate enemy tag id',
    );
    const firstTag = BASE_ENEMY_TAGS[0] as Record<string, unknown>;
    expect(() => loadTagRegistry([{ ...firstTag, id: 'undead' }])).toThrow(
      'Enemy tag id must include a namespace',
    );
    expect(() =>
      loadTagRegistry([
        {
          ...firstTag,
          modifiers: [
            {
              id: '',
              event: '',
              conditions: [],
              interactionId: '',
              potency: -1,
              priority: 0,
              effect: { type: 'unknown' },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() => evaluateTagEffects(['missing:tag'], 'damage.incoming', {})).toThrow(
      'Unknown enemy tag',
    );
  });

  it('requires finite positive values for duration and potency multipliers', () => {
    const template = registry[0]!;
    const tagWithMultiplier = (type: string, value: unknown) => ({
      ...template,
      id: 'race:test-duration',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-duration:rule',
          event: 'status.incoming',
          interactionId: 'race:test-duration',
          conditions: [],
          effect: { type, value },
        },
      ],
    });

    for (const type of ['status_duration_multiplier', 'status_potency_multiplier']) {
      expect(loadTagRegistry([tagWithMultiplier(type, 0.5)])).toHaveLength(1);
      for (const invalidValue of [undefined, 0, Infinity]) {
        expect(() => loadTagRegistry([tagWithMultiplier(type, invalidValue)])).toThrow(
          'Invalid enemy tag rule',
        );
      }
    }
  });

  it('requires target-gate bypass effects to name one gate interaction', () => {
    const template = registry[0]!;
    const bypassRule = (value: unknown) => ({
      ...template,
      id: 'test:target-gate-bypass',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:target-gate-bypass:rule',
          event: 'targeting.check',
          conditions: [],
          effect: { type: 'target_gate_bypass', value },
        },
      ],
    });

    expect(loadTagRegistry([bypassRule('targeting:phase')])).toHaveLength(1);
    for (const invalidValue of [undefined, '', '   ']) {
      expect(() => loadTagRegistry([bypassRule(invalidValue)])).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates tag-based and actor-group target-focus configuration', () => {
    const template = registry[0]!;
    const hiveRule = (value: unknown) =>
      loadTagRegistry([
        {
          ...template,
          id: 'test:hive-focus',
          modifiers: [
            {
              ...template.modifiers[0]!,
              id: 'test:hive-focus:rule',
              event: 'targeting.check',
              conditions: [],
              effect: { type: 'targeting_modifier', value },
            },
          ],
        },
      ]);
    const valid = {
      shareTargetFocus: {
        allyTag: 'base:gelatinous',
        range: 1,
        leader: 'highest_level',
      },
    };

    expect(hiveRule(valid)).toHaveLength(1);
    expect(
      hiveRule({
        shareTargetFocus: {
          allyTag: 'base:demonic',
          leader: 'highest_level',
          minimumLevelDifference: 50,
          preferenceId: 'demonObedience',
          defyValue: 'defy',
          defianceEffects: [
            { id: 'core:stun', category: 'control', potency: 0, counter: 1 },
            { id: 'core:fragile', category: 'debuff', potency: 7, counter: 1 },
          ],
        },
      }),
    ).toHaveLength(1);
    expect(
      hiveRule({
        shareTargetFocus: {
          allyGroupPath: 'animalSideGroup',
          range: 1,
          leader: 'highest_level',
        },
      }),
    ).toHaveLength(1);
    for (const invalid of [
      { shareTargetFocus: { allyTag: '', range: 1, leader: 'highest_level' } },
      { shareTargetFocus: { allyTag: 'base:gelatinous', range: -1, leader: 'highest_level' } },
      { shareTargetFocus: { allyTag: 'base:gelatinous', range: 1, leader: 'first' } },
      { shareTargetFocus: { allyGroupPath: '', range: 1, leader: 'highest_level' } },
      { shareTargetFocus: { range: 1, leader: 'highest_level' } },
      {
        shareTargetFocus: {
          allyTag: 'base:demonic',
          leader: 'highest_level',
          preferenceId: 'demonObedience',
        },
      },
      {
        shareTargetFocus: {
          allyTag: 'base:demonic',
          leader: 'highest_level',
          minimumLevelDifference: -1,
        },
      },
      {
        shareTargetFocus: {
          allyTag: 'base:demonic',
          leader: 'highest_level',
          defianceEffects: [{ id: 'core:stun' }],
        },
      },
    ]) {
      expect(() => hiveRule(invalid)).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates declared emotion sensing among nearby allies', () => {
    const template = registry[0]!;
    const emotionSensing = (value: unknown) =>
      loadTagRegistry([
        {
          ...template,
          id: 'test:emotion-sensing',
          modifiers: [
            {
              ...template.modifiers[0]!,
              id: 'test:emotion-sensing:rule',
              event: 'targeting.check',
              conditions: [],
              effect: { type: 'targeting_modifier', value },
            },
          ],
        },
      ]);
    const valid = {
      senseAllyEmotions: {
        allyTag: 'base:gelatinous',
        range: 1,
        effectIds: ['core:terror', 'core:charm'],
        leader: 'highest_level',
      },
    };

    expect(emotionSensing(valid)).toHaveLength(1);
    for (const invalid of [
      {
        senseAllyEmotions: {
          allyTag: '',
          range: 1,
          effectIds: ['core:terror'],
          leader: 'highest_level',
        },
      },
      {
        senseAllyEmotions: {
          allyTag: 'base:gelatinous',
          range: -1,
          effectIds: ['core:terror'],
          leader: 'highest_level',
        },
      },
      {
        senseAllyEmotions: {
          allyTag: 'base:gelatinous',
          range: 1,
          effectIds: [],
          leader: 'highest_level',
        },
      },
      {
        senseAllyEmotions: {
          allyTag: 'base:gelatinous',
          range: 1,
          effectIds: ['core:terror'],
          leader: 'first',
        },
      },
    ]) {
      expect(() => emotionSensing(invalid)).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates declarative opponent strength estimation', () => {
    const template = registry[0]!;
    const estimate = (value: unknown) =>
      loadTagRegistry([
        {
          ...template,
          id: 'test:strength-estimate',
          modifiers: [
            {
              ...template.modifiers[0]!,
              id: 'test:strength-estimate:rule',
              event: 'targeting.check',
              conditions: [],
              effect: { type: 'targeting_modifier', value },
            },
          ],
        },
      ]);

    expect(estimate({ estimateCombatStrength: true })).toHaveLength(1);
    expect(() => estimate({ estimateCombatStrength: 'yes' })).toThrow(
      'Invalid enemy tag rule or definition: test:strength-estimate',
    );
  });

  it('requires forced critical effects to declare a finite multiplier greater than one', () => {
    const template = registry[0]!;
    const forcedCritical = (value: unknown) => ({
      ...template,
      id: 'test:forced-critical',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:forced-critical:rule',
          event: 'attack.hit',
          conditions: [],
          effect: { type: 'forced_critical', value },
        },
      ],
    });

    expect(loadTagRegistry([forcedCritical(1.75)])).toHaveLength(1);
    for (const invalidValue of [undefined, 1, Infinity]) {
      expect(() => loadTagRegistry([forcedCritical(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('requires revival prevention effects to be explicitly enabled', () => {
    const template = registry[0]!;
    const revivalRule = (value: unknown) => ({
      ...template,
      id: 'test:revival-prevention',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:revival-prevention:rule',
          event: 'revival.attempt',
          conditions: [],
          effect: { type: 'revival_forbidden', value },
        },
      ],
    });

    expect(loadTagRegistry([revivalRule(true)])).toHaveLength(1);
    expect(() => loadTagRegistry([revivalRule(false)])).toThrow('Invalid enemy tag rule');
  });

  it('requires hit-triggered despawning to be explicitly enabled', () => {
    const cloneRule = (value: unknown) => ({
      ...registry[0]!,
      id: 'test:one-hit-clone',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'test:one-hit-clone:rule',
          event: 'damage.received',
          conditions: [],
          effect: { type: 'despawn_on_hit', value },
        },
      ],
    });

    expect(loadTagRegistry([cloneRule(true)])).toHaveLength(1);
    for (const invalid of [false, undefined]) {
      expect(() => loadTagRegistry([cloneRule(invalid)])).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates declarative status modifications and their resource costs', () => {
    const statusModification = (value: unknown) => ({
      ...registry[0]!,
      id: 'test:status-modification',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'test:status-modification:rule',
          event: 'status.applied',
          interactionId: 'test:status-modification',
          effect: { type: 'status_modify', value },
        },
      ],
    });
    const valid = {
      statusId: 'core:bleeding',
      cost: { statusId: 'core:charge', amount: 4 },
      changes: {
        mechanics: {
          durationUnit: 'turns',
          operations: [
            {
              trigger: 'turn_end',
              operation: 'damage',
              formula: 'max_hp_percent_per_potency',
              percentage: 1,
              channel: 'physical',
            },
          ],
        },
      },
    };

    expect(loadTagRegistry([statusModification(valid)])).toHaveLength(1);
    for (const invalid of [
      undefined,
      { ...valid, statusId: '' },
      { ...valid, cost: { statusId: 'core:charge', amount: 0 } },
      { ...valid, changes: {} },
      { ...valid, changes: { mechanics: { durationUnit: 'days', operations: [] } } },
    ]) {
      expect(() => loadTagRegistry([statusModification(invalid)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates event-driven status removal targets and IDs', () => {
    const statusRemoval = (value: unknown, event = 'status.incoming') => ({
      ...registry[0]!,
      id: 'test:status-removal',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'test:status-removal:rule',
          event,
          interactionId: 'test:status-removal',
          effect: { type: 'status_remove', value },
        },
      ],
    });

    expect(
      loadTagRegistry([statusRemoval({ target: 'owner', statusId: 'core:charge' })]),
    ).toHaveLength(1);
    expect(
      loadTagRegistry([statusRemoval({ target: 'counterpart', statusId: 'core:charge' })]),
    ).toHaveLength(1);
    expect(
      loadTagRegistry([
        statusRemoval({
          target: 'owner',
          statusId: 'core:fragile',
          source: { kind: 'race', id: 'base:ghost' },
        }),
      ]),
    ).toHaveLength(1);
    for (const event of ['combat.start', 'environment.tick']) {
      expect(() =>
        loadTagRegistry([statusRemoval({ target: 'counterpart', statusId: 'core:charge' }, event)]),
      ).toThrow('event owner');
    }
    for (const invalid of [
      undefined,
      { target: 'both', statusId: 'core:charge' },
      { target: 'owner', statusId: '' },
    ]) {
      expect(() => loadTagRegistry([statusRemoval(invalid)])).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates source-tracked status stacking values', () => {
    const statusStack = (value: unknown, event = 'combat.loss') => ({
      ...registry[0]!,
      id: 'test:status-stack',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'test:status-stack:rule',
          event,
          interactionId: 'test:status-stack',
          effect: { type: 'status_stack', value },
        },
      ],
    });
    const valid = {
      status: {
        id: 'core:attack-reduction',
        category: 'debuff',
        potency: 2,
        counter: 0,
        persistent: true,
      },
      potencyPerTrigger: 2,
      maximumPotency: 8,
      maximumPotencyPerSource: 4,
      sourcePath: 'opponent.speciesId',
    };

    expect(loadTagRegistry([statusStack(valid)])).toHaveLength(1);
    expect(
      loadTagRegistry([statusStack({ ...valid, maximumPotency: undefined }, 'damage.received')]),
    ).toHaveLength(1);
    for (const invalid of [
      undefined,
      { ...valid, potencyPerTrigger: 0 },
      { ...valid, maximumPotency: Number.POSITIVE_INFINITY },
      { ...valid, maximumPotencyPerSource: 0 },
      { ...valid, maximumPotencyPerSource: Number.POSITIVE_INFINITY },
      {
        ...valid,
        status: {
          ...valid.status,
          mechanics: { operations: [{ trigger: 'damage.received', operation: 'invalid' }] },
        },
      },
      { ...valid, sourcePath: ' ' },
      { ...valid, status: undefined },
    ]) {
      expect(() => loadTagRegistry([statusStack(invalid)])).toThrow('Invalid enemy tag rule');
    }
    expect(() =>
      loadTagRegistry([
        {
          ...statusStack(valid),
          modifiers: [
            {
              ...statusStack(valid).modifiers[0]!,
              effect: { type: 'on_self_effect', value: valid.status },
            },
          ],
        },
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('allows unbounded source-tracked stacks on universal action events', () => {
    const tag = {
      ...registry[0]!,
      id: 'race:dwarf-fine-movement',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'race:dwarf-fine-movement:stages',
          event: 'action.used',
          interactionId: 'race:dwarf:fine-movement-stage',
          conditions: [{ path: 'action.properties', op: 'includes', value: 'fine-movement' }],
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
              sourcePath: 'source.id',
            },
          },
        },
      ],
    };

    expect(loadTagRegistry([tag])).toEqual([tag]);
  });

  it('validates reusable observed-status copy options', () => {
    const copyStatus = (value: unknown) => ({
      ...registry[0]!,
      id: 'test:copy-status',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'test:copy-status:rule',
          event: 'status.nearby_applied',
          interactionId: 'test:copy-status',
          effect: { type: 'copy_status', value },
        },
      ],
    });

    expect(loadTagRegistry([copyStatus(true)])).toHaveLength(1);
    expect(
      loadTagRegistry([copyStatus({ range: 2, scope: 'same_side', recursive: true })]),
    ).toHaveLength(1);
    for (const invalidValue of [
      undefined,
      false,
      'observed',
      { range: -1 },
      { scope: 'allies' },
      { recursive: 'yes' },
    ]) {
      expect(() => loadTagRegistry([copyStatus(invalidValue)])).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates reusable area effects for environment, action, and damage-received events', () => {
    const areaEffect = (value: unknown, event = 'environment.tick') => ({
      ...registry[0]!,
      id: 'test:area-effect',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'test:area-effect:rule',
          event,
          interactionId: 'test:area-effect',
          effect: { type: 'area_effect', value },
        },
      ],
    });
    const valid = {
      range: 3,
      scope: 'opposing_side',
      sourcePotencyStatusId: 'race:test-conviction',
      potencyPerStack: 1,
      groundedTargetsOnly: true,
      excludeTargetTags: ['base:colossal'],
      statuses: [
        { id: 'core:slowness', category: 'debuff', potency: 1, counter: 1 },
        { id: 'core:rooted', category: 'debuff', potency: 1, counter: 1 },
      ],
      selfStatuses: [{ id: 'core:shield', category: 'buff', potency: 10, counter: 4 }],
      cost: { statusId: 'core:charge', amount: 8 },
      movement: { kind: 'pull', baseDistance: 1, distancePerStack: 1 },
    };

    expect(loadTagRegistry([areaEffect(valid)])).toHaveLength(1);
    expect(loadTagRegistry([areaEffect(valid, 'damage.received')])).toHaveLength(1);
    expect(loadTagRegistry([areaEffect(valid, 'combat.kill')])).toHaveLength(1);
    for (const invalid of [
      undefined,
      { ...valid, range: -1 },
      { ...valid, scope: 'nearby' },
      { ...valid, statuses: [] },
      { ...valid, statuses: [{ id: '', category: 'debuff' }] },
      { ...valid, movement: { kind: 'orbit' } },
      { ...valid, cost: { statusId: 'core:charge', amount: 0 } },
      { ...valid, selfStatuses: [] },
      { ...valid, excludeTargetTags: [''] },
      { ...valid, groundedTargetsOnly: 'yes' },
    ]) {
      expect(() => loadTagRegistry([areaEffect(invalid)])).toThrow('Invalid enemy tag rule');
    }
    expect(loadTagRegistry([areaEffect(valid, 'action.used')])).toHaveLength(1);
    expect(() => loadTagRegistry([areaEffect(valid, 'damage.dealt')])).toThrow(
      'Invalid enemy tag rule',
    );
  });

  it('allows persistent source-tracked stacks on combat victory only', () => {
    const victoryStack = (event: string, effectType = 'status_stack') => ({
      ...registry[0]!,
      id: 'race:test-victory-conviction',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'race:test-victory-conviction:rule',
          event,
          interactionId: 'race:test-victory-conviction',
          effect: {
            type: effectType,
            value: {
              status: {
                id: 'race:test-conviction',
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
    });

    expect(loadTagRegistry([victoryStack('combat.victory')])).toHaveLength(1);
    expect(() => loadTagRegistry([victoryStack('combat.loss', 'on_self_effect')])).toThrow(
      'Invalid enemy tag rule',
    );
    expect(() => loadTagRegistry([victoryStack('combat.victory', 'on_self_effect')])).toThrow(
      'Invalid enemy tag rule',
    );
  });

  it('checks provocation against a dynamic actor id and validates the provoke-source operation', () => {
    const provocationRule = (conditionValue: unknown, operationValue: unknown) =>
      loadTagRegistry([
        {
          ...registry[0]!,
          id: 'test:provocation-gate',
          modifiers: [
            {
              ...registry[0]!.modifiers[0]!,
              id: 'test:provocation-gate:rule',
              event: 'targeting.check',
              interactionId: 'test:provocation-gate',
              conditions: [
                {
                  path: 'attacker.provokedBy',
                  op: 'not_includes_field',
                  value: conditionValue,
                },
              ],
              effect: { type: 'provoke_source', value: operationValue },
            },
          ],
        },
      ]);
    const tag = provocationRule('target.id', true)[0]!;
    const evaluate = (provokedBy: string[]) =>
      evaluateTagEffects(
        [tag.id],
        'targeting.check',
        { attacker: { provokedBy }, target: { id: 'a-fairy' } },
        [tag],
      );

    expect(evaluate(['b-other'])).toHaveLength(1);
    expect(evaluate(['a-fairy'])).toHaveLength(0);
    expect(() => provocationRule(undefined, true)).toThrow('Invalid enemy tag rule');
    for (const invalidValue of [undefined, false]) {
      expect(() => provocationRule('target.id', invalidValue)).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates hit cadence as a positive interval on damage dealt rules', () => {
    const template = registry[0]!;
    const cadenceTag = (everyHits: number, event = 'damage.dealt') => ({
      ...template,
      id: 'test:hit-cadence',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:every-fifth-hit',
          event,
          everyHits,
          effect: {
            type: 'on_hit_effect',
            value: { id: 'core:protection', category: 'buff', potency: 1, counter: 1 },
          },
        },
      ],
    });

    expect(loadTagRegistry([cadenceTag(5)])[0]?.modifiers[0]?.everyHits).toBe(5);
    expect(() => loadTagRegistry([cadenceTag(0)])).toThrow('Invalid enemy tag rule');
    expect(() => loadTagRegistry([cadenceTag(5, 'turn_end')])).toThrow('Invalid enemy tag rule');
  });

  it('allows cooldown-gated action area effects and rejects invalid action reactions', () => {
    const actionUsedTag = (
      effect: unknown,
      ruleOptions: Record<string, unknown> = {},
      event = 'action.used',
    ) => ({
      id: 'test:action-used',
      category: 'behavior',
      name: 'Action used',
      description: 'A status reaction to an activated action.',
      origin: 'test',
      activationConditions: [],
      eventsObserved: [event],
      modifiers: [
        {
          id: 'action-used-rule',
          event,
          conditions: [],
          interactionId: 'test:action-used',
          potency: 1,
          priority: 0,
          ...ruleOptions,
          effect,
        },
      ],
      interactions: [],
      requirements: [],
      properties: [],
    });

    expect(
      loadTagRegistry([
        actionUsedTag({
          type: 'on_self_effect',
          value: { id: 'core:charge', category: 'buff', potency: 4, counter: 2 },
        }),
      ]),
    ).toHaveLength(1);
    expect(
      loadTagRegistry([
        actionUsedTag(
          {
            type: 'area_effect',
            value: {
              range: 1,
              scope: 'opposing_side',
              statuses: [{ id: 'core:stun', category: 'control' }],
            },
          },
          { cooldownTurns: 5, onlyDuringCooldown: true, cooldownFromRule: 'test:stun-cycle' },
        ),
      ]),
    ).toHaveLength(1);
    expect(() =>
      loadTagRegistry([
        actionUsedTag(
          {
            type: 'area_effect',
            value: {
              range: 1,
              scope: 'opposing_side',
              statuses: [{ id: 'core:stun', category: 'control' }],
            },
          },
          { onlyDuringCooldown: true },
        ),
      ]),
    ).toThrow('Invalid enemy tag rule');
    expect(() => loadTagRegistry([actionUsedTag({ type: 'damage_multiplier', value: 2 })])).toThrow(
      'Invalid enemy tag rule',
    );
    expect(
      loadTagRegistry([
        actionUsedTag(
          {
            type: 'on_self_effects',
            value: [{ id: 'core:fragile', category: 'debuff', potency: 2, counter: 3 }],
          },
          {},
          'turn.end',
        ),
      ]),
    ).toHaveLength(1);
    expect(() =>
      loadTagRegistry([actionUsedTag({ type: 'damage_multiplier', value: 2 }, {}, 'turn.end')]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('limits combat-kill reactions to status refresh and area operations', () => {
    const killTag = (effect: unknown) => ({
      ...registry[0]!,
      id: 'test:combat-kill',
      modifiers: [
        {
          ...registry[0]!.modifiers[0]!,
          id: 'test:combat-kill:rule',
          event: 'combat.kill',
          interactionId: 'test:combat-kill',
          effect,
        },
      ],
    });

    expect(
      loadTagRegistry([
        killTag({
          type: 'status_duration_refresh',
          value: { statusId: 'core:haste', counter: 7 },
        }),
      ]),
    ).toHaveLength(1);
    expect(() =>
      loadTagRegistry([
        killTag({ type: 'on_self_effect', value: { id: 'core:haste', category: 'buff' } }),
      ]),
    ).toThrow('Invalid enemy tag rule');
  });

  it('requires maximum HP regeneration effects to use a finite positive fraction', () => {
    const template = registry[0]!;
    const tagWithRegeneration = (value: unknown) => ({
      ...template,
      id: 'race:test-max-hp-regeneration',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-max-hp-regeneration:rule',
          event: 'environment.tick',
          interactionId: 'race:test-max-hp-regeneration',
          conditions: [],
          effect: { type: 'max_hp_regeneration', value },
        },
      ],
    });

    expect(loadTagRegistry([tagWithRegeneration(0.01)])).toHaveLength(1);
    for (const invalidValue of [undefined, '0.01', Infinity, 0]) {
      expect(() => loadTagRegistry([tagWithRegeneration(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates environment healing suppression as a boolean property', () => {
    const template = registry[0]!;
    const tagWithHealingModifier = (value: unknown) => ({
      ...template,
      id: 'race:test-environment-healing-modifier',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-environment-healing-modifier:rule',
          event: 'environment.tick',
          interactionId: 'race:test-environment-healing-modifier',
          conditions: [],
          effect: { type: 'environment_modifier', value },
        },
      ],
    });

    expect(loadTagRegistry([tagWithHealingModifier({ healingBlocked: true })])).toHaveLength(1);
    expect(
      loadTagRegistry([tagWithHealingModifier({ actionIntervalMultiplier: 0.8 })]),
    ).toHaveLength(1);
    expect(
      loadTagRegistry([
        tagWithHealingModifier({
          ignoreActionIntervalMultiplier: true,
          ignoreMovementDistanceMultiplier: true,
        }),
      ]),
    ).toHaveLength(1);
    expect(
      loadTagRegistry([tagWithHealingModifier({ movementDistanceMultiplier: 0.5 })]),
    ).toHaveLength(1);
    expect(loadTagRegistry([tagWithHealingModifier({ resourceCostMultiplier: 2 })])).toHaveLength(
      1,
    );
    for (const invalidValue of [
      null,
      [],
      'true',
      { healingBlocked: 'yes' },
      { ignoreActionIntervalMultiplier: 'yes' },
      { actionIntervalMultiplier: 0 },
      { movementDistanceMultiplier: -1 },
      { resourceCostMultiplier: 0 },
      { resourceCostMultiplier: Number.NaN },
    ]) {
      expect(() => loadTagRegistry([tagWithHealingModifier(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates environment-applied status payloads and damage tick intervals', () => {
    const template = registry[0]!;
    const tagWithEnvironmentStatus = (value: unknown) => ({
      ...template,
      id: 'race:test-environment-status',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-environment-status:rule',
          event: 'environment.tick',
          interactionId: 'race:test-environment-status',
          conditions: [],
          effect: { type: 'environment_status', value },
        },
      ],
    });
    const status = { id: 'core:burn', category: 'dot', potency: 99, counter: 99 };

    expect(loadTagRegistry([tagWithEnvironmentStatus(status)])).toHaveLength(1);
    expect(
      loadTagRegistry([
        tagWithEnvironmentStatus({
          ...status,
          tickDamage: { amount: 1, channel: 'magical' },
          tickIntervalMs: 1_000,
        }),
      ]),
    ).toHaveLength(1);
    for (const invalidValue of [
      undefined,
      'core:burn',
      { ...status, tickDamage: { amount: 1, channel: 'fire' }, tickIntervalMs: 1_000 },
      { ...status, tickDamage: { amount: 1, channel: 'magical' } },
    ]) {
      expect(() => loadTagRegistry([tagWithEnvironmentStatus(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates optional forced-evasion costs for free or charged reactions', () => {
    const template = registry[0]!;
    const tagWithForcedEvasion = (value: unknown) => ({
      ...template,
      id: 'race:test-forced-evasion',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-forced-evasion:rule',
          event: 'attack.hit',
          interactionId: 'race:test-forced-evasion',
          conditions: [],
          effect: { type: 'forced_evasion', value },
        },
      ],
    });

    expect(
      loadTagRegistry([tagWithForcedEvasion({ statusId: 'core:charge', potencyCost: 8 })]),
    ).toHaveLength(1);
    expect(
      loadTagRegistry([tagWithForcedEvasion({ message: 'Reage sem consumir recurso.' })]),
    ).toHaveLength(1);
    expect(
      loadTagRegistry([
        tagWithForcedEvasion({
          effects: [
            {
              target: 'attacker',
              status: { id: 'core:terror', category: 'control', potency: 0, counter: 2 },
            },
          ],
        }),
      ]),
    ).toHaveLength(1);
    for (const invalidValue of [
      undefined,
      'core:charge',
      { statusId: '', potencyCost: 8 },
      { statusId: 'core:charge' },
      { potencyCost: 1 },
      { statusId: 'core:charge', potencyCost: 0 },
      { statusId: 'core:charge', potencyCost: 1.5 },
      { statusId: 'core:charge', potencyCost: 1, message: '  ' },
      {
        effects: [
          {
            target: 'source',
            status: { id: 'core:terror', category: 'control', potency: 0, counter: 2 },
          },
        ],
      },
      { effects: [{ target: 'attacker' }] },
    ]) {
      expect(() => loadTagRegistry([tagWithForcedEvasion(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates combat-start status target-tag filters', () => {
    const template = registry[0]!;
    const tagWithTargetTags = (targetTagsAny: unknown) => ({
      ...template,
      id: 'race:test-combat-start-target-tags',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-combat-start-target-tags:rule',
          event: 'combat.start',
          interactionId: 'race:test-combat-start-target-tags',
          conditions: [],
          effect: {
            type: 'on_combat_start_effect',
            value: {
              target: 'enemies',
              targetTagsAny,
              status: { id: 'core:attack-reduction', category: 'debuff', potency: 2, counter: 0 },
            },
          },
        },
      ],
    });

    expect(loadTagRegistry([tagWithTargetTags(['base:beast'])])).toHaveLength(1);
    for (const invalidTargetTags of [[], [''], 'base:beast']) {
      expect(() => loadTagRegistry([tagWithTargetTags(invalidTargetTags)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('requires temporal banishment reactions to declare a destination and positive duration', () => {
    const template = registry[0]!;
    const tagWithBanishment = (value: unknown) => ({
      ...template,
      id: 'race:test-banishment',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-banishment:rule',
          event: 'damage.dealt',
          interactionId: 'race:test-banishment',
          conditions: [],
          effect: { type: 'banish_target', value },
        },
      ],
    });

    expect(
      loadTagRegistry([tagWithBanishment({ destination: 'lost-form', durationMs: 86_400_000 })]),
    ).toHaveLength(1);
    for (const invalidValue of [
      undefined,
      'underworld',
      { destination: '', durationMs: 86_400_000 },
      { destination: 'underworld', durationMs: 0 },
      { destination: 'underworld', durationMs: 1.5 },
    ]) {
      expect(() => loadTagRegistry([tagWithBanishment(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('requires persistent-status rules to name a status id', () => {
    const template = registry[0]!;
    const tagWithPersistence = (value: unknown) => ({
      ...template,
      id: 'race:test-persistence',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-persistence:rule',
          event: 'status.incoming',
          interactionId: 'race:test-persistence',
          conditions: [],
          effect: { type: 'status_persistence', value },
        },
      ],
    });

    expect(loadTagRegistry([tagWithPersistence('core:burn')])).toHaveLength(1);
    for (const invalidValue of [undefined, '', 2]) {
      expect(() => loadTagRegistry([tagWithPersistence(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('requires persistent-status rules to name a status id', () => {
    const template = registry[0]!;
    const tagWithPersistence = (value: unknown) => ({
      ...template,
      id: 'race:test-persistence',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-persistence:rule',
          event: 'status.incoming',
          interactionId: 'race:test-persistence',
          conditions: [],
          effect: { type: 'status_persistence', value },
        },
      ],
    });

    expect(loadTagRegistry([tagWithPersistence('core:burn')])).toHaveLength(1);
    for (const invalidValue of [undefined, '', 2]) {
      expect(() => loadTagRegistry([tagWithPersistence(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates action-forbidden rules for one or many action kinds', () => {
    const template = registry[0]!;
    const tagWithForbiddenActions = (value: unknown) => ({
      ...template,
      id: 'race:test-action-ban',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-action-ban:rule',
          event: 'action.select',
          interactionId: 'race:test-action-ban',
          conditions: [],
          effect: { type: 'action_forbidden', value },
        },
      ],
    });

    expect(loadTagRegistry([tagWithForbiddenActions('attack')])).toHaveLength(1);
    expect(loadTagRegistry([tagWithForbiddenActions(['attack', 'ranged'])])).toHaveLength(1);
    for (const invalidValue of [undefined, '', [], ['attack', '']]) {
      expect(() => loadTagRegistry([tagWithForbiddenActions(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates support reaction status payloads', () => {
    const template = registry[0]!;
    const tagWithSupportEffect = (value: unknown) => ({
      ...template,
      id: 'race:test-support',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-support:rule',
          event: 'support.completed',
          interactionId: 'race:test-support',
          conditions: [],
          effect: { type: 'on_support_effect', value },
        },
      ],
    });

    expect(
      loadTagRegistry([
        tagWithSupportEffect({ id: 'core:blessing', category: 'buff', potency: 4, counter: 1 }),
      ]),
    ).toHaveLength(1);
    for (const invalidValue of [undefined, 'core:blessing']) {
      expect(() => loadTagRegistry([tagWithSupportEffect(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates resource absorption payloads and optional benefits', () => {
    const template = registry[0]!;
    const tagWithAbsorption = (value: unknown) => ({
      ...template,
      id: 'race:test-resource-absorption',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-resource-absorption:rule',
          event: 'damage.incoming',
          interactionId: 'race:test-resource-absorption',
          conditions: [],
          effect: { type: 'resource_absorption', value },
        },
      ],
    });

    expect(
      loadTagRegistry([
        tagWithAbsorption({
          resource: 'mana',
          amountPerDamage: 1,
          status: { id: 'core:blessing', category: 'buff' },
        }),
      ]),
    ).toHaveLength(1);
    expect(loadTagRegistry([tagWithAbsorption({ resource: 'aura' })])).toHaveLength(1);
    expect(loadTagRegistry([tagWithAbsorption({})])).toHaveLength(1);
    for (const invalidValue of [
      undefined,
      'mana',
      { resource: '' },
      { resource: 'mana', amountPerDamage: 0 },
    ]) {
      expect(() => loadTagRegistry([tagWithAbsorption(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates declarative status duration refresh rules', () => {
    const template = registry[0]!;
    const tagWithRefresh = (value: unknown) => ({
      ...template,
      id: 'race:test-duration-refresh',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-duration-refresh:rule',
          event: 'damage.dealt',
          interactionId: 'race:test-duration-refresh',
          conditions: [],
          effect: { type: 'status_duration_refresh', value },
        },
      ],
    });

    expect(loadTagRegistry([tagWithRefresh({ statusId: 'core:haste', counter: 1 })])).toHaveLength(
      1,
    );
    for (const invalidValue of [
      undefined,
      'core:haste',
      {},
      { statusId: '', counter: 1 },
      { statusId: 'core:haste', counter: 0 },
    ]) {
      expect(() => loadTagRegistry([tagWithRefresh(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('rejects invalid self, target, support, and combat-start status payloads', () => {
    const template = registry[0]!;
    const invalidEffects = [
      { type: 'on_support_effect', value: null },
      { type: 'on_self_effect', value: { id: '', category: 'buff' } },
      { type: 'on_target_effect', value: { status: { id: 'core:gift', category: '' } } },
      {
        type: 'on_combat_start_effect',
        value: { target: 'party', status: { id: 'core:gift', category: 'buff' } },
      },
    ];

    for (const [index, effect] of invalidEffects.entries()) {
      expect(() =>
        loadTagRegistry([
          {
            ...template,
            id: `mod:invalid-status-payload-${index}`,
            modifiers: [
              {
                ...template.modifiers[0]!,
                id: `invalid-status-payload-${index}`,
                event: 'status.applied',
                interactionId: `invalid-status-payload-${index}`,
                conditions: [],
                effect,
              },
            ],
          },
        ]),
      ).toThrow('Invalid enemy tag rule');
    }
  });

  it('validates attack stat modifiers used by action properties', () => {
    const template = registry[0]!;
    const tagWithModifier = (value: unknown) => ({
      ...template,
      id: 'race:test-attack-stat',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-attack-stat:rule',
          event: 'attack.outgoing',
          interactionId: 'race:test-attack-stat',
          conditions: [],
          effect: { type: 'attack_stat_modifier', value },
        },
      ],
    });

    expect(
      loadTagRegistry([tagWithModifier({ criticalDamageBonus: 0.2, resistancePenetration: 20 })]),
    ).toHaveLength(1);
    for (const invalidValue of [
      undefined,
      'fine-weapon',
      {},
      { criticalDamageBonus: Number.NaN },
      { resistancePenetration: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => loadTagRegistry([tagWithModifier(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });

  it('validates declarative action property restrictions', () => {
    const template = registry[0]!;
    const tagWithRestriction = (value: unknown) => ({
      ...template,
      id: 'race:test-action-property-restriction',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'race:test-action-property-restriction:rule',
          event: 'action.select',
          interactionId: 'race:test-action-property-restriction',
          conditions: [],
          effect: { type: 'action_property_forbidden', value },
        },
      ],
    });

    expect(loadTagRegistry([tagWithRestriction(['divine-vow'])])).toHaveLength(1);
    for (const invalidValue of [undefined, 'divine-vow', [], ['']]) {
      expect(() => loadTagRegistry([tagWithRestriction(invalidValue)])).toThrow(
        'Invalid enemy tag rule',
      );
    }
  });
});

describe('every base tag rule is executable', () => {
  for (const tag of registry as EnemyTagDefinition[]) {
    describe(tag.id, () => {
      if (tag.modifiers.length === 0) {
        it('serves as a marker without emitting runtime effects', () => {
          expect(evaluateTagEffects([tag.id], 'damage.incoming', {})).toEqual([]);
        });
      }
      for (const rule of tag.modifiers) {
        it(`executes ${rule.id} on ${rule.event}`, () => {
          const effects = evaluateTagEffects(
            [tag.id],
            rule.event,
            matchingContext(rule.conditions),
          );
          expect(effects.some((effect) => effect.ruleId === rule.id)).toBe(true);
        });
      }
    });
  }
});

describe('extensible tag condition and precedence contracts', () => {
  const template = registry[0]!;
  const matches = (condition: TagCondition, context: Record<string, unknown>): boolean => {
    const tag = {
      ...template,
      id: 'test:condition',
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: 'test:rule',
          event: 'test.evaluate',
          interactionId: 'test:condition',
          conditions: [condition],
        },
      ],
    } as EnemyTagDefinition;
    return evaluateTagEffects([tag.id], 'test.evaluate', context, [tag]).length === 1;
  };

  it('evaluates equality, collection, truthiness, and numeric conditions for matching and nonmatching inputs', () => {
    expect(matches({ path: 'a.b', op: 'eq', value: 3 }, { a: { b: 3 } })).toBe(true);
    expect(matches({ path: 'a.b', op: 'eq', value: 4 }, { a: { b: 3 } })).toBe(false);
    expect(
      matches(
        { path: 'status.id', op: 'eq_any', value: ['core:burn', 'core:confusion'] },
        {
          status: { id: 'core:confusion' },
        },
      ),
    ).toBe(true);
    expect(
      matches(
        { path: 'status.id', op: 'eq_any', value: ['core:burn'] },
        {
          status: { id: 'core:confusion' },
        },
      ),
    ).toBe(false);
    expect(
      matches(
        { path: 'status.id', op: 'eq_any', value: 'core:burn' },
        {
          status: { id: 'core:burn' },
        },
      ),
    ).toBe(false);
    expect(matches({ path: 'a.b', op: 'neq', value: 4 }, { a: { b: 3 } })).toBe(true);
    expect(matches({ path: 'a.b', op: 'neq', value: 3 }, { a: { b: 3 } })).toBe(false);
    expect(matches({ path: 'a.b', op: 'eq_field', value: 'a.c' }, { a: { b: 3, c: 3 } })).toBe(
      true,
    );
    expect(matches({ path: 'a.b', op: 'eq_field', value: 'a.c' }, { a: { b: 3, c: 4 } })).toBe(
      false,
    );
    expect(matches({ path: 'a.b', op: 'eq_field' }, { a: {} })).toBe(true);
    expect(matches({ path: 'a.b', op: 'neq_field', value: 'a.c' }, { a: { b: 3, c: 4 } })).toBe(
      true,
    );
    expect(matches({ path: 'a.b', op: 'neq_field', value: 'a.c' }, { a: { b: 3, c: 3 } })).toBe(
      false,
    );
    expect(matches({ path: 'a.b', op: 'neq_field' }, { a: {} })).toBe(false);
    for (const op of ['lte_field', 'gte_field', 'gt_field', 'lt_field'] as const) {
      expect(matches({ path: 'value', op }, { value: 1 })).toBe(false);
    }
    expect(matches({ path: 'items', op: 'includes', value: 'x' }, { items: ['x'] })).toBe(true);
    expect(matches({ path: 'items', op: 'includes', value: 'x' }, { items: 'x' })).toBe(false);
    expect(
      matches({ path: 'items', op: 'includes_id', value: 'x' }, { items: [{ id: 'x' }] }),
    ).toBe(true);
    expect(
      matches(
        { path: 'items', op: 'includes_id', value: 'x' },
        { items: [{ id: 'y' }, { label: 'x' }, null, 'x'] },
      ),
    ).toBe(false);
    expect(matches({ path: 'items', op: 'includes_id', value: 'x' }, { items: {} })).toBe(false);
    expect(matches({ path: 'items', op: 'not_includes', value: 'x' }, { items: ['x'] })).toBe(
      false,
    );
    expect(matches({ path: 'items', op: 'not_includes', value: 'x' }, { items: null })).toBe(true);
    expect(
      matches({ path: 'items', op: 'includes_any', value: ['x', 'y'] }, { items: ['y'] }),
    ).toBe(true);
    expect(matches({ path: 'items', op: 'includes_any', value: ['x'] }, { items: ['z'] })).toBe(
      false,
    );
    expect(matches({ path: 'items', op: 'includes_any', value: 'x' }, { items: ['x'] })).toBe(
      false,
    );
    expect(
      matches(
        { path: 'entity', op: 'has_non_nulo_energy' },
        { entity: { energy: { mana: 10, nulo: 100 } } },
      ),
    ).toBe(true);
    expect(
      matches(
        { path: 'entity', op: 'has_non_nulo_energy' },
        { entity: { energy: { astral: 1, 'energy:nulo': 10, 'energy:null': 10 } } },
      ),
    ).toBe(true);
    expect(
      matches(
        { path: 'entity', op: 'has_non_nulo_energy' },
        { entity: { energyPath: 'aura', energy: {}, energyPower: 0 } },
      ),
    ).toBe(true);
    expect(
      matches(
        { path: 'entity', op: 'has_non_nulo_energy' },
        { entity: { energy: {}, energyPower: 5 } },
      ),
    ).toBe(true);
    for (const energy of [
      { energyPath: 'nulo', energy: { mana: 10 }, energyPower: 10 },
      { energyPath: 'unaffiliated', energy: {}, energyPower: 0 },
      { energy: { nulo: 10, null: 2, 'energy:nulo': 1, 'energy:null': 1 } },
      { energy: { mana: 0 } },
      { energy: { mana: Number.NaN } },
      { energy: { mana: Number.POSITIVE_INFINITY } },
      { energy: { mana: '10' } },
      { energy: [] },
      null,
    ]) {
      expect(matches({ path: 'entity', op: 'has_non_nulo_energy' }, { entity: energy })).toBe(
        false,
      );
    }
    expect(matches({ path: 'items', op: 'not_includes_any', value: ['x'] }, { items: ['z'] })).toBe(
      true,
    );
    expect(matches({ path: 'items', op: 'not_includes_any', value: ['x'] }, { items: ['x'] })).toBe(
      false,
    );
    expect(matches({ path: 'items', op: 'not_includes_any', value: 'x' }, { items: ['x'] })).toBe(
      true,
    );
    expect(
      matches({ path: 'items', op: 'not_includes_id', value: 'x' }, { items: [{ id: 'x' }] }),
    ).toBe(false);
    expect(
      matches({ path: 'items', op: 'not_includes_id', value: 'x' }, { items: [{ id: 'y' }, null] }),
    ).toBe(true);
    expect(matches({ path: 'items', op: 'not_includes_id', value: 'x' }, { items: {} })).toBe(true);
    expect(matches({ path: 'flag', op: 'truthy' }, { flag: true })).toBe(true);
    expect(matches({ path: 'flag', op: 'truthy' }, {})).toBe(false);
    expect(matches({ path: 'flag', op: 'not_truthy' }, {})).toBe(true);
    expect(matches({ path: 'flag', op: 'not_truthy' }, { flag: true })).toBe(false);
    expect(matches({ path: 'n', op: 'lte', value: 2 }, { n: 2 })).toBe(true);
    expect(matches({ path: 'n', op: 'lte', value: 2 }, { n: 3 })).toBe(false);
    expect(matches({ path: 'n', op: 'lte', value: 2 }, { n: '2' })).toBe(false);
    expect(matches({ path: 'n', op: 'gte', value: 2 }, { n: 2 })).toBe(true);
    expect(matches({ path: 'n', op: 'gte', value: 2 }, { n: 1 })).toBe(false);
    expect(matches({ path: 'n', op: 'gte', value: 2 }, { n: null })).toBe(false);
    expect(matches({ path: 'n', op: 'gt', value: 2 }, { n: 3 })).toBe(true);
    expect(matches({ path: 'n', op: 'gt', value: 2 }, { n: 2 })).toBe(false);
    expect(matches({ path: 'n', op: 'gt', value: 2 }, { n: '3' })).toBe(false);
    expect(matches({ path: 'n', op: 'lt', value: 2 }, { n: 1 })).toBe(true);
    expect(matches({ path: 'n', op: 'lt', value: 2 }, { n: 2 })).toBe(false);
    expect(matches({ path: 'n', op: 'lt', value: 2 }, { n: null })).toBe(false);
    expect(matches({ path: 'n', op: 'lt_field', value: 'limit' }, { n: 1, limit: 2 })).toBe(true);
    expect(matches({ path: 'n', op: 'lt_field', value: 'limit' }, { n: 2, limit: 2 })).toBe(false);
    expect(matches({ path: 'n', op: 'lte_field', value: 'limit' }, { n: 2, limit: 2 })).toBe(true);
    expect(matches({ path: 'n', op: 'lte_field', value: 'limit' }, { n: 3, limit: 2 })).toBe(false);
    expect(matches({ path: 'n', op: 'gt_field', value: 'limit' }, { n: 3, limit: 2 })).toBe(true);
    expect(matches({ path: 'n', op: 'gt_field', value: 'limit' }, { n: 2, limit: 2 })).toBe(false);
    expect(matches({ path: 'n', op: 'gte_field', value: 'limit' }, { n: 2, limit: 2 })).toBe(true);
    expect(matches({ path: 'n', op: 'gte_field', value: 'limit' }, { n: 1, limit: 2 })).toBe(false);
    expect(
      matches(
        { path: 'attacker.level', op: 'gte_field', value: 'defender.level', offset: 50 },
        { attacker: { level: 51 }, defender: { level: 1 } },
      ),
    ).toBe(true);
    expect(
      matches(
        { path: 'attacker.level', op: 'gte_field', value: 'defender.level', offset: 50 },
        { attacker: { level: 50 }, defender: { level: 1 } },
      ),
    ).toBe(false);
    expect(
      matches(
        { path: 'attacker.level', op: 'gte_field', value: 'defender.level' },
        { attacker: { level: 1 }, defender: { level: 1 } },
      ),
    ).toBe(true);
    expect(matches({ path: 'n', op: 'gte_field', value: 'limit' }, { n: 2, limit: '2' })).toBe(
      false,
    );
    expect(matches({ path: 'a.b', op: 'eq', value: undefined }, { a: null })).toBe(true);
  });

  it('reads named status values from arrays by stable effect id', () => {
    const condition: TagCondition = {
      path: 'target.effects.race:doll-puppet-strings.potency',
      op: 'gte',
      value: 10,
    };
    expect(
      matches(condition, {
        target: { effects: [{ id: 'race:doll-puppet-strings', potency: 10 }] },
      }),
    ).toBe(true);
    expect(
      matches(condition, {
        target: { effects: [{ id: 'race:doll-puppet-strings', potency: 9 }] },
      }),
    ).toBe(false);
  });

  it('selects duplicate interactions by potency, then priority, then stable id order', () => {
    const competing = (
      id: string,
      ruleId: string,
      potency: number,
      priority: number,
    ): EnemyTagDefinition => ({
      ...template,
      id,
      modifiers: [
        {
          ...template.modifiers[0]!,
          id: ruleId,
          event: 'test.precedence',
          conditions: [],
          interactionId: 'shared',
          potency,
          priority,
          effect: { type: 'hazard_awareness', winner: ruleId },
        },
      ],
    });
    const weaker = competing('test:a', 'test:weaker', 1, 99);
    const stronger = competing('test:b', 'test:stronger', 2, 0);
    expect(
      evaluateTagEffects([weaker.id, stronger.id], 'test.precedence', {}, [weaker, stronger])[0]
        ?.ruleId,
    ).toBe('test:stronger');
    const lowerPriority = competing('test:a', 'test:lower-priority', 2, 1);
    const higherPriority = competing('test:b', 'test:higher-priority', 2, 2);
    expect(
      evaluateTagEffects([lowerPriority.id, higherPriority.id], 'test.precedence', {}, [
        lowerPriority,
        higherPriority,
      ])[0]?.ruleId,
    ).toBe('test:higher-priority');
    const lexicalA = competing('test:a', 'test:a-rule', 2, 2);
    const lexicalB = competing('test:b', 'test:b-rule', 2, 2);
    expect(
      evaluateTagEffects([lexicalB.id, lexicalA.id], 'test.precedence', {}, [lexicalB, lexicalA])[0]
        ?.ruleId,
    ).toBe('test:a-rule');
    const sortedA = competing('test:a', 'test:a-rule', 2, 2);
    const sortedB = {
      ...competing('test:b', 'test:b-rule', 2, 2),
      modifiers: [
        {
          ...competing('test:b', 'test:b-rule', 2, 2).modifiers[0]!,
          interactionId: 'other-interaction',
        },
      ],
    };
    expect(
      evaluateTagEffects([sortedA.id, sortedB.id], 'test.precedence', {}, [sortedA, sortedB]).map(
        (effect) => effect.interactionId,
      ),
    ).toEqual(['other-interaction', 'shared']);
    expect(() => loadTagRegistry([{}])).toThrow('Enemy tag id must include a namespace: <unknown>');
    expect(() => loadTagRegistry([null])).toThrow(
      'tag: Invalid input: expected object, received null',
    );
  });
});
