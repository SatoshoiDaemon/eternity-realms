import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from './registry';
import { statusMechanicsSchema } from './schema';

describe('canonical status effect catalogue', () => {
  it('contains all 42 source effects with their original family counts and rules', () => {
    const content = loadOfficialContent();
    const effects = [...content.effects.values()].filter(
      (effect) =>
        effect.payload.system === 'status-effect' &&
        ['dot', 'control', 'debuff', 'buff'].includes(String(effect.payload.family)) &&
        !effect.id.startsWith('race:') &&
        effect.id !== 'core:bronze-skin' &&
        !String(effect.payload.source).includes('ficha de Vampiros') &&
        !String(effect.payload.source).includes('ficha de Fantasmas') &&
        !String(effect.payload.source).includes('Kitsune: Traiçoeira'),
    );
    const counts = effects.reduce<Record<string, number>>((result, effect) => {
      const family = String(effect.payload.family);
      result[family] = (result[family] ?? 0) + 1;
      return result;
    }, {});
    expect(effects).toHaveLength(42);
    expect({
      dot: counts.dot,
      control: counts.control,
      debuff: counts.debuff,
      buff: counts.buff,
    }).toEqual({ dot: 8, control: 11, debuff: 10, buff: 13 });
    expect(effects.every((effect) => effect.payload.mechanics !== undefined)).toBe(true);
    expect(content.effects.get('core:poison')?.payload.canonicalRule).toContain('HP máximo');
    const charm = content.effects.get('core:charm')?.payload;
    expect(charm?.engineSupport).toContain('executable status operations');
    expect(charm?.mechanics).toMatchObject({
      actionRules: { forbidTargetSource: true },
      modifiers: [{ target: 'outgoing_damage', onlyAgainstSource: true }],
    });
    expect(content.effects.get('core:potency')?.payload.mechanics).not.toHaveProperty('maxPotency');
    expect(content.effects.get('core:potency')?.payload.mechanics).not.toHaveProperty(
      'maxDuration',
    );
    expect(content.effects.get('core:mental-control')?.payload).toMatchObject({
      family: 'control',
      mechanics: { actionRules: { forceTargetSource: true } },
    });
  });

  it('classifies every canonical negative mental status for reusable racial rules', () => {
    const content = loadOfficialContent();
    const mentalStatuses = [
      'core:confusion',
      'core:illusion-dot',
      'core:taunt',
      'core:mental-control',
      'core:terror',
      'core:charm',
      'core:illusion-cc',
      'core:madness',
    ];
    const classified = [...content.effects.values()]
      .filter((effect) =>
        (effect.payload.mechanics as { tags?: string[] } | undefined)?.tags?.includes(
          'mental-negative',
        ),
      )
      .map(({ id }) => id)
      .sort();
    expect(classified).toEqual([...mentalStatuses].sort());
    expect(mentalStatuses.every((id) => content.effects.has(id))).toBe(true);
  });

  it('keeps Kitsune true-name servitude as an additional racial effect outside the 42-status catalogue', () => {
    const effect = loadOfficialContent().effects.get('core:true-name-servitude');
    expect(effect?.payload).toMatchObject({
      system: 'status-effect',
      family: 'control',
      mechanics: {
        releaseWhenSourceDead: true,
        actionRules: { forbidTargetSource: true },
        operations: [
          expect.objectContaining({
            trigger: 'on_apply',
            operation: 'transform_actor',
            side: 'source',
          }),
        ],
      },
    });
  });

  it('defines the Kong bronze-skin stance as a timed universal buff marker', () => {
    const effect = loadOfficialContent().effects.get('core:bronze-skin');

    expect(effect?.payload).toMatchObject({
      system: 'status-effect',
      family: 'buff',
      mechanics: {
        durationUnit: 'turns',
        operations: [
          {
            trigger: 'turn_end',
            operation: 'decay',
            counter: { mode: 'subtract', amount: 1 },
          },
        ],
      },
    });
  });

  it('executes the racial elf penalty without counting it among the 42 source catalogue effects', () => {
    const penalty = loadOfficialContent().effects.get('race:elf-profane-defeat-penalty');
    expect(penalty?.payload).toMatchObject({
      system: 'status-effect',
      family: 'debuff',
      mechanics: {
        maxPotency: 8,
        durationUnit: 'turns',
        modifiers: [{ target: 'outgoing_damage', mode: 'add', valuePerPotency: -10 }],
      },
    });
  });

  it('validates status modifiers resolved from actor paths and restricted to action properties', () => {
    expect(
      statusMechanicsSchema.safeParse({
        operations: [],
        modifiers: [{ target: 'attribute', mode: 'add', valuePerPotency: 1 }],
      }).success,
    ).toBe(false);
    expect(
      statusMechanicsSchema.safeParse({
        operations: [],
        modifiers: [{ target: 'outgoing_damage', mode: 'multiply' }],
      }).success,
    ).toBe(false);
    expect(
      statusMechanicsSchema.parse({
        operations: [],
        modifiers: [
          {
            target: 'attribute',
            attributePath: 'feralBodyAttribute',
            mode: 'add',
            valuePerPotencyPath: 'feralBodyBonus',
          },
          {
            target: 'outgoing_damage',
            mode: 'multiply',
            valuePerPotency: 1,
            requiredActionProperties: ['animal-side'],
          },
        ],
      }),
    ).toMatchObject({
      modifiers: [
        { attributePath: 'feralBodyAttribute', valuePerPotencyPath: 'feralBodyBonus' },
        { requiredActionProperties: ['animal-side'] },
      ],
    });
  });

  it('validates source-idle potency growth with a declared counter and positive amount', () => {
    expect(
      statusMechanicsSchema.parse({
        operations: [
          {
            trigger: 'turn_end',
            operation: 'source_idle_stack',
            stateKey: 'source-attacks',
            amountPerTrigger: 1,
          },
        ],
      }).operations,
    ).toEqual([
      {
        trigger: 'turn_end',
        operation: 'source_idle_stack',
        stateKey: 'source-attacks',
        amountPerTrigger: 1,
      },
    ]);
    for (const amountPerTrigger of [0, -1]) {
      expect(
        statusMechanicsSchema.safeParse({
          operations: [
            {
              trigger: 'turn_end',
              operation: 'source_idle_stack',
              stateKey: 'source-attacks',
              amountPerTrigger,
            },
          ],
        }).success,
      ).toBe(false);
    }
  });

  it('validates idle racial-form termination and its invertible fallback modifiers', () => {
    const operation = {
      trigger: 'turn_end',
      operation: 'form_idle_termination',
      stateKey: 'race:dragon:tyrant-form-idle',
      formId: 'complete',
      missedTurnsBeforeEnd: 3,
      fallbackForm: {
        attributeBonuses: { vigor: 1 },
        attributeMultipliers: { vigor: 2 },
        hpMultiplier: 2,
        tenacityMultiplier: 2,
      },
      penaltyStatus: { id: 'core:confusion', category: 'debuff', potency: 2, counter: 1 },
    };
    expect(statusMechanicsSchema.parse({ operations: [operation] }).operations).toEqual([
      operation,
    ]);
    for (const missedTurnsBeforeEnd of [0, -1, 1.5]) {
      expect(
        statusMechanicsSchema.safeParse({
          operations: [{ ...operation, missedTurnsBeforeEnd }],
        }).success,
      ).toBe(false);
    }
    expect(
      statusMechanicsSchema.safeParse({
        operations: [{ ...operation, fallbackForm: { attributeMultipliers: { vigor: 0 } } }],
      }).success,
    ).toBe(false);
    const withoutFallback: Record<string, unknown> = { ...operation };
    delete withoutFallback.fallbackForm;
    expect(statusMechanicsSchema.safeParse({ operations: [withoutFallback] }).success).toBe(false);
  });
});
