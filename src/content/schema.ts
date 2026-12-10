import { z } from 'zod';
import { AudioCueSchema, VisualAssetSchema } from './visual-schema';
import { CombatMountSpecSchema, CombatSummonSpecSchema } from '../combat/schema';

const id = z
  .string()
  .trim()
  .min(1)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/);
const baseRecord = { id, name: z.string().trim().min(1), description: z.string() };

const originSchema = z.object({
  kind: z.enum(['weapon', 'ability', 'item', 'class', 'race', 'effect', 'node', 'mod']),
  id,
});
const damageModifierSchema = z.object({
  id,
  interactionId: id.optional(),
  operation: z.enum(['add', 'multiply']),
  value: z.number().finite(),
  potency: z.number().finite().nonnegative(),
  origin: originSchema,
});
const damageSchema = z.object({
  amount: z.number().int().nonnegative().safe(),
  channel: z.enum(['physical', 'magical', 'true']),
  subtype: z.enum(['cutting', 'piercing', 'crushing', 'other']).optional(),
  element: z.string().optional(),
  elements: z.array(z.string().trim().min(1)).optional(),
  includePrimaryAffinity: z.boolean().optional(),
  targetMaxHpFraction: z.number().finite().nonnegative().optional(),
  properties: z.array(z.string()),
  origin: originSchema,
  modifiers: z.array(damageModifierSchema).optional(),
  energyPathMultipliers: z
    .record(z.string().trim().min(1), z.number().finite().nonnegative())
    .optional(),
  attributeScaling: z
    .object({
      attribute: id,
      perPoint: z.number().finite(),
      baseValue: z.number().finite(),
    })
    .optional(),
});
const combatConditionSchema = z.object({
  path: z.string().trim().min(1),
  offset: z.number().finite().optional(),
  operator: z.enum([
    'eq',
    'eq_any',
    'neq',
    'eq_field',
    'includes',
    'includes_field',
    'includes_id',
    'includes_category',
    'not_includes_id',
    'not_includes',
    'includes_any',
    'not_includes_any',
    'truthy',
    'not_truthy',
    'lt',
    'lte',
    'gt',
    'gte',
    'lt_field',
    'lte_field',
    'gt_field',
    'gte_field',
  ]),
  value: z.union([z.number(), z.string(), z.boolean(), z.array(z.string())]),
});
const appliedEffectSchema = z
  .object({
    id,
    category: z.string(),
    potency: z.number().finite().nonnegative().default(1),
    counter: z.number().finite().nonnegative().default(1),
    source: originSchema.optional(),
    damageMultiplier: z.number().finite().optional(),
    damageChannel: z.enum(['physical', 'magical', 'true']).optional(),
    expiresAt: z.number().finite().optional(),
    expiresAtWorldTime: z.number().int().nonnegative().safe().optional(),
    tickDamage: z
      .object({
        amount: z.number().finite().nonnegative(),
        channel: z.enum(['physical', 'magical', 'true']),
        subtype: z.enum(['cutting', 'piercing', 'crushing', 'other']).optional(),
        element: z.string().optional(),
        properties: z.array(z.string()).optional(),
      })
      .optional(),
    tickIntervalMs: z.number().int().positive().safe().optional(),
    nextTickAt: z.number().finite().nonnegative().optional(),
    sourceActorId: id.optional(),
    mechanics: z.lazy(() => statusMechanicsSchema).optional(),
    persistent: z.boolean().optional(),
    combatOnly: z.boolean().optional(),
    actorRestore: z
      .object({
        side: z.string(),
        speciesId: z.string(),
        tags: z.array(z.string()),
        heightMeters: z.number().finite().positive().nullable().optional(),
      })
      .optional(),
  })
  .passthrough();
const combatActionAuthoringFieldSchema = z
  .object({
    property: z.enum(['name', 'description', 'damage.amount', 'damage.channel', 'damage.element']),
    input: z.enum(['text', 'textarea', 'number', 'select']),
    label: z.string().trim().min(1),
    defaultValue: z.union([z.string(), z.number().finite()]).optional(),
    required: z.boolean().default(false),
    options: z.array(z.object({ value: z.string(), label: z.string().trim().min(1) })).optional(),
  })
  .superRefine((field, context) => {
    const expectedInputs: Record<typeof field.property, string[]> = {
      name: ['text'],
      description: ['text', 'textarea'],
      'damage.amount': ['number'],
      'damage.channel': ['select'],
      'damage.element': ['select'],
    };
    if (!expectedInputs[field.property].includes(field.input)) {
      context.addIssue({
        code: 'custom',
        message: 'Authored action input does not match property.',
      });
    }
    if (field.input === 'select' && !field.options?.length) {
      context.addIssue({ code: 'custom', message: 'Authored action selects need options.' });
    }
    if (field.input !== 'select' && field.options) {
      context.addIssue({ code: 'custom', message: 'Only select fields can declare options.' });
    }
    if (
      field.input === 'select' &&
      typeof field.defaultValue === 'string' &&
      !field.options?.some(({ value }) => value === field.defaultValue)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Authored action default must match an option.',
      });
    }
  });
const combatActionAuthoringSchema = z
  .object({
    extensionKey: id,
    uniquePerCharacter: z.boolean().default(false),
    fields: z.array(combatActionAuthoringFieldSchema).min(1),
  })
  .superRefine((authoring, context) => {
    const properties = new Set<string>();
    authoring.fields.forEach((field, index) => {
      if (properties.has(field.property)) {
        context.addIssue({
          code: 'custom',
          path: ['fields', index, 'property'],
          message: 'Authored action properties must be unique.',
        });
      }
      properties.add(field.property);
    });
  });
const combatActionSchema = z
  .object({
    id,
    powerId: id.optional(),
    name: z.string().trim().min(1),
    description: z.string().trim().min(1).optional(),
    authoring: combatActionAuthoringSchema.optional(),
    origin: originSchema.optional(),
    kind: z.enum([
      'attack',
      'magic',
      'ranged',
      'area',
      'heal',
      'guard',
      'move',
      'summon',
      'mount',
      'support',
      'intercept',
      'combo',
    ]),
    target: z.enum(['enemy', 'ally', 'self', 'lowest_enemy_hp', 'lowest_ally_hp']),
    intervalMs: z.number().int().positive().safe(),
    accuracy: z.number().finite().min(0).max(1),
    maxUsesPerCombat: z.number().int().positive().safe().optional(),
    maxUsesPerTarget: z.number().int().positive().safe().optional(),
    cooldownMs: z.number().int().nonnegative().safe().optional(),
    requiredLevel: z.number().int().positive().safe().optional(),
    requirements: z.array(combatConditionSchema).optional(),
    requirementsAny: z.array(combatConditionSchema).min(1).optional(),
    inheritBasicAttack: z.boolean().optional(),
    masteryFromElementPath: id.optional(),
    damage: damageSchema.optional(),
    healing: z.number().int().nonnegative().safe().optional(),
    cost: z.object({ resource: id, amount: z.number().int().nonnegative().safe() }).optional(),
    statusCost: z.object({ statusId: id, amount: z.number().int().positive().safe() }).optional(),
    effects: z.array(appliedEffectSchema).optional(),
    properties: z.array(z.string()).optional(),
    environmentChanges: z
      .array(
        z.object({
          property: z.enum(['actionIntervalMultiplier', 'movementDistanceMultiplier']),
          multiplier: z.number().finite(),
        }),
      )
      .optional(),
    removeEffects: z.array(id).optional(),
    removeEffectCategories: z.array(z.string().trim().min(1)).optional(),
    movement: z
      .object({
        kind: z.enum([
          'advance',
          'retreat',
          'push',
          'pull',
          'burrow',
          'emerge',
          'teleport',
          'swap',
        ]),
        distance: z.number().finite().nonnegative(),
      })
      .optional(),
    summon: CombatSummonSpecSchema.optional(),
    mount: CombatMountSpecSchema.optional(),
  })
  .superRefine((action, context) => {
    if (
      action.kind === 'mount' &&
      (!action.mount ||
        action.target !== 'self' ||
        action.damage !== undefined ||
        action.healing !== undefined ||
        action.summon !== undefined)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['mount'],
        message:
          'Mount actions require a mount on the self target and cannot damage or summon combatants.',
      });
    }
    if (action.kind !== 'mount' && action.mount !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['mount'],
        message: 'Mount data can only be used by mount actions.',
      });
    }
    if (
      action.authoring?.fields.some(({ property }) => property.startsWith('damage.')) &&
      !action.damage
    ) {
      context.addIssue({
        code: 'custom',
        path: ['authoring'],
        message: 'Damage authoring fields require a damage action.',
      });
    }
    if (
      action.environmentChanges?.length &&
      (action.kind !== 'support' ||
        action.target !== 'self' ||
        action.damage !== undefined ||
        action.healing !== undefined)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['environmentChanges'],
        message: 'Environmental rule actions must be non-damaging self-support actions.',
      });
    }
    action.environmentChanges?.forEach((change, index) => {
      const invalidMultiplier =
        change.property === 'actionIntervalMultiplier'
          ? change.multiplier <= 0
          : change.multiplier < 0;
      if (invalidMultiplier) {
        context.addIssue({
          code: 'custom',
          path: ['environmentChanges', index, 'multiplier'],
          message:
            change.property === 'actionIntervalMultiplier'
              ? 'Action interval multipliers must be positive.'
              : 'Movement distance multipliers cannot be negative.',
        });
      }
    });
  });
const barsSchema = z.object({
  current: z.number().int().nonnegative().safe(),
  maximum: z.number().int().nonnegative().safe(),
});
const policySchema = z.object({
  id,
  rules: z.array(
    z.object({
      actionId: id,
      priority: z.number().finite(),
      conditions: z
        .array(
          z.object({
            path: z.string(),
            offset: z.number().finite().optional(),
            operator: z.enum([
              'eq',
              'neq',
              'eq_field',
              'includes',
              'includes_id',
              'includes_category',
              'not_includes_id',
              'not_includes',
              'includes_any',
              'not_includes_any',
              'truthy',
              'not_truthy',
              'lt',
              'lte',
              'gt',
              'gte',
              'lt_field',
              'lte_field',
              'gt_field',
              'gte_field',
            ]),
            value: z.union([z.number(), z.string(), z.boolean(), z.array(z.string())]),
          }),
        )
        .optional(),
    }),
  ),
});

export const EnemyTagRecordSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('enemy_tag'),
    category: z.enum(['nature', 'anatomy', 'affinity', 'movement', 'behavior']),
    origin: z.string().trim().min(1),
    activationConditions: z.array(z.string()),
    eventsObserved: z.array(z.string()),
    modifiers: z.array(
      z.object({
        id,
        event: z.string(),
        conditions: z.array(
          z.object({
            path: z.string(),
            op: z.string(),
            value: z.unknown().optional(),
            offset: z.number().finite().optional(),
            ratio: z.number().finite().positive().optional(),
          }),
        ),
        anyConditions: z
          .array(
            z.object({
              path: z.string(),
              op: z.string(),
              value: z.unknown().optional(),
              offset: z.number().finite().optional(),
              ratio: z.number().finite().positive().optional(),
            }),
          )
          .min(1)
          .optional(),
        interactionId: id,
        potency: z.number().finite().nonnegative(),
        priority: z.number().finite(),
        maxUsesPerCombat: z.number().int().positive().safe().optional(),
        minUsesPerCombat: z.number().int().nonnegative().safe().optional(),
        everyHits: z.number().int().positive().safe().optional(),
        requiresUsedRule: id.optional(),
        cooldownTurns: z.number().int().positive().safe().optional(),
        cooldownFromRule: id.optional(),
        onlyDuringCooldown: z.boolean().optional(),
        effect: z.object({ type: z.string() }).passthrough(),
      }),
    ),
    interactions: z.array(z.object({ id: z.string(), counterplay: z.string() })),
    requirements: z.array(z.string()),
    properties: z.array(z.string()),
  })
  .passthrough();

const enemySchema = z
  .object({
    ...baseRecord,
    kind: z.literal('enemy'),
    tags: z.array(id),
    trueName: z.string().trim().min(1).optional(),
    lootTableId: id.optional(),
    experience: z.number().int().nonnegative().safe(),
    level: z.number().int().positive().safe().optional(),
    combatOrder: z.enum(['default', 'last']).optional(),
    massKg: z.number().finite().nonnegative().safe().optional(),
    attributes: z
      .object({
        vigor: z.number().finite(),
        resistance: z.number().finite(),
        speed: z.number().finite(),
        dexterity: z.number().finite(),
        precision: z.number().finite(),
        strength: z.number().finite(),
      })
      .catchall(z.number().finite()),
    hp: barsSchema,
    tenacity: barsSchema,
    energy: z.record(z.string(), z.number().finite()),
    equipment: z.array(z.object({ id, properties: z.array(z.string()).optional() })),
    actions: z.array(combatActionSchema),
    effects: z.array(appliedEffectSchema),
    policy: policySchema,
    actionPriority: z.array(id),
    mitigation: z.object({
      physical: z.number().finite().min(0).max(1),
      magical: z.number().finite().min(0).max(1),
    }),
    evasion: z
      .object({
        chance: z.number().finite().min(0).max(1),
        guaranteed: z.number().int().nonnegative().safe(),
      })
      .optional(),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }),
    affinityElement: z.string().optional(),
    movementState: z.string().optional(),
    variantId: id.optional(),
    elite: z.boolean().optional(),
    boss: z.boolean().optional(),
  })
  .passthrough();

const lootEntrySchema = z.object({
  itemId: id,
  quantity: z.number().int().positive().safe(),
  chance: z.number().finite().min(0).max(1).optional(),
  weight: z.number().int().positive().safe().optional(),
});
const lootConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tag'), value: id }),
  z.object({ kind: z.literal('enemy_id'), value: id }),
  z.object({ kind: z.literal('death_cause'), value: z.string() }),
  z.object({ kind: z.literal('activity_kind'), value: z.enum(['quest', 'dungeon', 'raid']) }),
  z.object({ kind: z.literal('environment'), key: z.string(), value: z.string() }),
]);
const lootTableSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('loot_table'),
    guaranteed: z.array(lootEntrySchema).optional(),
    independent: z.array(lootEntrySchema).optional(),
    exclusive: z
      .array(
        z.object({
          id,
          rolls: z.number().int().nonnegative().safe(),
          entries: z.array(lootEntrySchema).min(1),
        }),
      )
      .optional(),
    conditional: z
      .array(
        z.object({
          id,
          when: z.array(lootConditionSchema),
          drops: z.array(lootEntrySchema),
          unlockNodeIds: z.array(id).optional(),
        }),
      )
      .optional(),
    unlockNodeIds: z.array(id).optional(),
  })
  .passthrough();
const expeditionSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('expedition'),
    activityKind: z.enum(['quest', 'dungeon', 'raid']),
    spawnIntervalMs: z.number().int().positive().safe(),
    deathRewardRetention: z.number().finite().min(0).max(1),
    environment: z
      .object({
        type: z.string().optional(),
        condition: z.string().optional(),
        regionId: id.optional(),
        timeOfDay: z.string().optional(),
        daylightStartHour: z.number().int().min(0).max(23).optional(),
        nightfallHour: z.number().int().min(0).max(23).optional(),
        hazard: z.string().optional(),
        hazards: z.array(z.string().trim().min(1)).optional(),
        actionIntervalMultiplier: z.number().finite().positive().optional(),
        movementDistanceMultiplier: z.number().finite().nonnegative().optional(),
        elements: z.array(z.string().trim().min(1)).optional(),
        elementOpposites: z.record(z.string(), z.array(z.string())).optional(),
      })
      .passthrough()
      .superRefine((environment, context) => {
        if (
          environment.daylightStartHour !== undefined &&
          environment.nightfallHour !== undefined &&
          environment.daylightStartHour === environment.nightfallHour
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Daylight start and nightfall hours must be different.',
          });
        }
      }),
    encounters: z
      .array(
        z.object({
          id,
          enemyId: id,
          weight: z.number().int().positive().safe(),
          count: z.number().int().positive().safe().optional(),
          variantId: id.optional(),
        }),
      )
      .min(1),
    residentialAccess: z
      .object({
        residenceId: id,
        restrictedRaceTags: z.array(id).min(1),
        invitationItemId: id,
      })
      .optional(),
    nodeUnlocks: z.array(id).optional(),
  })
  .passthrough();
const recipeSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('recipe'),
    inputs: z.record(id, z.number().int().positive().safe()),
    resultItemId: id,
    resultQuantity: z.number().int().positive().safe().default(1),
    skillId: id.optional(),
    requiredSkillLevel: z.number().int().positive().safe().optional(),
    requiredLevel: z.number().int().positive().safe().optional(),
    experience: z.number().int().nonnegative().safe().optional(),
    station: z.string().trim().min(1).optional(),
  })
  .passthrough();

export const RegionSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('region'),
    terrain: z.array(z.string().trim().min(1)),
    climate: z.array(z.string().trim().min(1)),
    localities: z.array(z.string().trim().min(1)),
    materials: z.array(id),
    enemies: z.array(id),
    expeditionIds: z.array(id),
    activityIds: z.array(id),
    unlockRequirements: z
      .object({
        level: z.number().int().positive().safe().optional(),
        regionIds: z.array(id).optional(),
      })
      .optional(),
  })
  .passthrough();

const shopEntrySchema = z.object({
  itemId: id,
  currency: z.string().trim().min(1),
  price: z.number().int().nonnegative().safe(),
  sellPrice: z.number().int().nonnegative().safe().optional(),
  stock: z.number().int().min(-1).safe().optional(),
  requiredLevel: z.number().int().positive().safe().optional(),
  requiredSkill: id.optional(),
  requiredSkillLevel: z.number().int().positive().safe().optional(),
});
export const ShopSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('shop'),
    cadence: z.enum(['permanent', 'daily', 'weekly']),
    entries: z.array(shopEntrySchema),
    regionId: id.optional(),
    rotation: z
      .object({
        offersPerPeriod: z.number().int().positive().safe(),
      })
      .optional(),
  })
  .passthrough()
  .superRefine((shop, context) => {
    const seenItems = new Set<string>();
    shop.entries.forEach((entry, index) => {
      if (seenItems.has(entry.itemId)) {
        context.addIssue({
          code: 'custom',
          path: ['entries', index, 'itemId'],
          message: 'A shop can only contain one offer for each item.',
        });
      }
      seenItems.add(entry.itemId);
    });
    if (shop.rotation) {
      if (shop.cadence === 'permanent') {
        context.addIssue({
          code: 'custom',
          path: ['rotation'],
          message: 'Rotating offers require a daily or weekly cadence.',
        });
      }
      if (shop.rotation.offersPerPeriod > shop.entries.length) {
        context.addIssue({
          code: 'custom',
          path: ['rotation', 'offersPerPeriod'],
          message: 'Rotating offer count cannot exceed the configured offer pool.',
        });
      }
    }
  });

const energyTechniqueSchema = z
  .object({
    id,
    stage: z.enum(['basic', 'intermediate', 'advanced', 'awakened', 'realm', 'ego']),
    requiredAffinities: z.array(id).default([]),
    requiredAffinityCount: z.number().int().nonnegative().safe().optional(),
    requiredMastery: z.record(id, z.number().int().nonnegative().safe()).optional(),
    requiredRealm: id.optional(),
    requiredEgoStyle: z
      .enum(['emitter', 'defensive', 'offensive', 'controller', 'utility', 'pacifist'])
      .optional(),
    requiresSuperego: z.boolean().optional(),
    action: combatActionSchema,
  })
  .passthrough();

export const EnergySchema = z
  .object({
    ...baseRecord,
    kind: z.literal('energy'),
    origin: z.string().trim().min(1),
    resources: z.array(id),
    progression: z.array(
      z
        .object({
          traversalCapabilities: z.array(id).optional(),
          combatActionRules: z
            .object({
              forbiddenProperties: z.array(id).optional(),
              forbiddenResources: z.array(id).optional(),
              exemptProperties: z.array(id).optional(),
            })
            .optional(),
        })
        .passthrough(),
    ),
    affinities: z
      .array(
        z.object({
          id,
          name: z.string().trim().min(1),
          element: z.string().trim().min(1),
          nodeId: id.optional(),
          sourceStatus: z.enum(['documented', 'adapted']).default('documented'),
        }),
      )
      .optional(),
    combinations: z
      .array(
        z.object({
          id,
          ingredients: z.array(id).min(2),
          result: z.string().trim().min(1).optional(),
          candidates: z.array(z.string().trim().min(1)).optional(),
          stage: z.enum(['intermediate', 'advanced', 'awakened']).optional(),
          sourceStatus: z.enum(['documented', 'conflicting']).default('documented'),
        }),
      )
      .optional(),
    evolutions: z
      .array(
        z.object({
          affinity: id,
          stage: z.enum(['intermediate', 'advanced', 'awakened']),
          result: z.string().trim().min(1),
          sourceStatus: z.enum(['documented', 'conflicting', 'adapted']).default('documented'),
        }),
      )
      .optional(),
    techniques: z.array(energyTechniqueSchema).optional(),
    realms: z
      .array(
        z.object({
          id,
          name: z.string().trim().min(1),
          minimumChi: z.number().int().nonnegative().safe(),
          benefits: z.record(z.string(), z.unknown()).default({}),
        }),
      )
      .optional(),
    combatRewards: z
      .array(
        z.discriminatedUnion('formula', [
          z.object({
            formula: z.literal('fixed'),
            outcome: z.enum(['dead', 'banished']),
            opponentEnergyPath: z
              .discriminatedUnion('comparison', [
                z.object({ comparison: z.literal('equals'), value: z.string().trim().min(1) }),
                z.object({ comparison: z.literal('not_equals'), value: z.string().trim().min(1) }),
                z.object({ comparison: z.literal('exists') }),
                z.object({ comparison: z.literal('not_exists') }),
              ])
              .optional(),
            attributeId: id,
            amount: z.number().int().nonnegative().safe(),
          }),
          z.object({
            formula: z.literal('opponent_energy_power_fraction'),
            outcome: z.enum(['dead', 'banished']),
            opponentEnergyPath: z
              .discriminatedUnion('comparison', [
                z.object({ comparison: z.literal('equals'), value: z.string().trim().min(1) }),
                z.object({ comparison: z.literal('not_equals'), value: z.string().trim().min(1) }),
                z.object({ comparison: z.literal('exists') }),
                z.object({ comparison: z.literal('not_exists') }),
              ])
              .optional(),
            attributeId: id,
            fraction: z.number().finite().nonnegative(),
          }),
        ]),
      )
      .optional(),
  })
  .passthrough();

export const SystemSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('system'),
    systemType: z.string().trim().min(1),
    entries: z.array(z.record(z.string(), z.unknown())),
    combatActions: z.array(combatActionSchema).optional(),
  })
  .passthrough();
export const LanguageSchema = z
  .object({ ...baseRecord, kind: z.literal('language') })
  .passthrough();

const racialCombatTagSchema = EnemyTagRecordSchema.omit({ kind: true });
const racialFormSchema = z.object({
  id,
  name: z.string().trim().min(1),
  description: z.string(),
  requiredLevel: z.number().int().positive().safe().default(1),
  attributeBonuses: z.record(z.string(), z.number().finite()).default({}),
  attributeMultipliers: z.record(z.string(), z.number().finite().nonnegative()).default({}),
  hpMultiplier: z.number().finite().positive().optional(),
  tenacityMultiplier: z.number().finite().positive().optional(),
  mitigation: z
    .object({
      physical: z.number().finite().min(0).lt(1).optional(),
      magical: z.number().finite().min(0).lt(1).optional(),
    })
    .optional(),
  damageReduction: z.number().finite().min(0).lt(1).optional(),
  regenerationPerAction: z.number().int().nonnegative().safe().optional(),
  guaranteedEvasions: z.number().int().nonnegative().safe().optional(),
  traversalCapabilities: z.array(id).default([]),
  effects: z.array(appliedEffectSchema).default([]),
});
const racialSummonSizeControlSchema = z.object({
  id,
  actionId: id,
  label: z.string().trim().min(1),
  defaultHeightMeters: z.number().finite().positive(),
});
const racialAttributeMilestoneSchema = z.object({
  id,
  everyLevels: z.number().int().positive().safe(),
  maxLevel: z.number().int().positive().safe().optional(),
  multiplierPerChoice: z.number().finite().positive(),
  attributes: z.array(id).min(1),
});
const racialStatusCapMilestoneSchema = z
  .object({
    id,
    requiredLevel: z.number().int().positive().safe(),
    statusId: id,
    maxPotency: z.number().int().positive().safe().optional(),
    maxDuration: z.number().int().positive().safe().optional(),
  })
  .refine((milestone) => milestone.maxPotency !== undefined || milestone.maxDuration !== undefined);
const racialCombatTagMilestoneSchema = z.object({
  id,
  requiredLevel: z.number().int().positive().safe(),
  tags: z.array(id).min(1),
});
const racialTalentSlotSchema = z.object({
  id,
  requiredLevel: z.number().int().positive().safe(),
});
const racialHeightScalingSchema = z
  .object({
    extensionKey: id,
    minimumMeters: z.number().finite().positive(),
    defaultMeters: z.number().finite().positive(),
    effects: z
      .array(
        z.object({
          statusId: id,
          name: z.string().trim().min(1),
          category: z.string().trim().min(1),
          basePotency: z.number().finite().nonnegative(),
          potencyPerStep: z.number().finite().positive(),
          metersPerStep: z.number().finite().positive(),
          counter: z.number().finite().nonnegative(),
          persistent: z.boolean().optional(),
        }),
      )
      .min(1),
  })
  .superRefine((scaling, context) => {
    if (scaling.defaultMeters < scaling.minimumMeters) {
      context.addIssue({
        code: 'custom',
        message: 'Default racial height cannot be below its minimum.',
      });
    }
  });
const racialHeightProfileSchema = z
  .object({
    extensionKey: id,
    label: z.string().trim().min(1),
    description: z.string(),
    defaultMeters: z.number().finite().positive(),
    minimumMeters: z.number().finite().positive().optional(),
    maximumMeters: z.number().finite().positive().optional(),
    formId: id.optional(),
  })
  .superRefine((profile, context) => {
    if (
      profile.minimumMeters !== undefined &&
      profile.maximumMeters !== undefined &&
      profile.minimumMeters > profile.maximumMeters
    ) {
      context.addIssue({ code: 'custom', message: 'Minimum racial height exceeds its maximum.' });
    }
    if (profile.minimumMeters !== undefined && profile.defaultMeters < profile.minimumMeters) {
      context.addIssue({ code: 'custom', message: 'Default racial height is below its minimum.' });
    }
    if (profile.maximumMeters !== undefined && profile.defaultMeters > profile.maximumMeters) {
      context.addIssue({ code: 'custom', message: 'Default racial height exceeds its maximum.' });
    }
  });
const racialCombatShutdownSchema = z.object({
  extensionKey: id,
  damageLossRatio: z.number().finite().positive().max(1),
  durationMs: z.number().int().positive().safe(),
  label: z.string().trim().min(1),
  description: z.string(),
});
const racialRestNeedSchema = z
  .object({
    id,
    activityId: id,
    graceDurationMs: z.number().int().nonnegative().safe(),
    recoveryDurationMs: z.number().int().positive().safe(),
    penaltyEffects: z.array(appliedEffectSchema).min(1),
  })
  .superRefine((need, context) => {
    const effectIds = need.penaltyEffects.map(({ id: effectId }) => effectId);
    if (new Set(effectIds).size !== effectIds.length) {
      context.addIssue({
        code: 'custom',
        message: 'Racial rest penalty effect ids must be unique.',
      });
    }
  });
const racialTransitionSchema = z
  .object({
    id,
    name: z.string().trim().min(1),
    description: z.string(),
    requiredLevel: z.number().int().positive().safe(),
    requiredItems: z
      .array(z.object({ itemId: id, quantity: z.number().int().positive().safe() }))
      .default([]),
    disabledInteractionIds: z.array(id).default([]),
    deactivatedFeatureIds: z.array(id).default([]),
    mechanicOverrides: z
      .object({
        statusImmunities: z.array(id).optional(),
        statusImmunityCategories: z.array(id).optional(),
        blockRegeneration: z.boolean().optional(),
        forbiddenTrainingAttributes: z.array(id).optional(),
      })
      .optional(),
  })
  .superRefine((transition, context) => {
    const requiredItems = transition.requiredItems.map(({ itemId }) => itemId);
    if (new Set(requiredItems).size !== requiredItems.length) {
      context.addIssue({ code: 'custom', message: 'Racial transition item costs must be unique.' });
    }
    for (const [name, values] of [
      ['disabled interactions', transition.disabledInteractionIds],
      ['deactivated features', transition.deactivatedFeatureIds],
    ] as const) {
      if (new Set(values).size !== values.length) {
        context.addIssue({ code: 'custom', message: `Racial transition ${name} must be unique.` });
      }
    }
  });
const racialMechanicsSchema = z.object({
  trueNameIdentity: z
    .object({
      extensionKey: id,
      label: z.string().trim().min(1),
      description: z.string(),
    })
    .optional(),
  moralConsequences: z
    .object({
      good: z.array(appliedEffectSchema).optional(),
      neutral: z.array(appliedEffectSchema).optional(),
      evil: z.array(appliedEffectSchema).optional(),
    })
    .optional(),
  languageCapabilities: z
    .object({
      understandsAll: z.boolean().default(false),
      understands: z.array(id).default([]),
      understandsExcept: z.array(id).optional(),
      speaksAll: z.boolean().optional(),
      speaks: z.array(id).default([]),
      speaksExcept: z.array(id).optional(),
      additionalLanguage: z
        .object({
          requiredLevel: z.number().int().positive().safe(),
          extensionKey: id,
        })
        .optional(),
    })
    .optional(),
  organicDigestion: z
    .object({
      itemProperty: z.string().trim().min(1),
      hpPerItem: z.number().int().positive().safe(),
    })
    .optional(),
  features: z
    .array(z.object({ id, name: z.string().trim().min(1), description: z.string() }))
    .default([]),
  autonomousActions: z.boolean().optional(),
  combatPreferences: z
    .array(
      z
        .object({
          id,
          name: z.string().trim().min(1),
          description: z.string(),
          statusTag: id.optional(),
          options: z.array(z.object({ id, name: z.string().trim().min(1) })).optional(),
          optionsSource: z.enum(['enemy-registry']).optional(),
          requiredTags: z.array(id).optional(),
          actorTags: z.array(id).optional(),
          defaultValue: id.optional(),
          lockedAfterSet: z.boolean().optional(),
        })
        .superRefine((preference, context) => {
          const sources = [
            preference.options !== undefined,
            preference.statusTag !== undefined,
            preference.optionsSource !== undefined,
          ].filter(Boolean).length;
          if (sources > 1) {
            context.addIssue({
              code: 'custom',
              message: 'A racial preference must use only one choice source.',
            });
          }
          if (
            preference.requiredTags !== undefined &&
            preference.optionsSource !== 'enemy-registry'
          ) {
            context.addIssue({
              code: 'custom',
              message: 'Required tags are valid only for enemy-registry choices.',
            });
          }
          if (
            preference.defaultValue &&
            !preference.options?.some(({ id }) => id === preference.defaultValue)
          ) {
            context.addIssue({
              code: 'custom',
              message: 'A racial preference default must match one of its declared choices.',
            });
          }
        }),
    )
    .default([]),
  summonSizeControls: z.array(racialSummonSizeControlSchema).default([]),
  globalTeleport: z
    .object({
      requiredLevel: z.number().int().positive().safe(),
      maskItemId: id,
      cooldownMs: z.number().int().positive().safe(),
    })
    .optional(),
  attributeBonuses: z.record(z.string(), z.number().finite()).default({}),
  attributeMultipliers: z.record(z.string(), z.number().finite().nonnegative()).default({}),
  mitigation: z
    .object({
      physical: z.number().finite().min(0).lt(1).optional(),
      magical: z.number().finite().min(0).lt(1).optional(),
    })
    .default({}),
  damageReduction: z.number().finite().min(0).lt(1).default(0),
  regenerationPerAction: z.number().int().nonnegative().safe().default(0),
  revivalCharges: z.number().int().nonnegative().safe().default(0),
  revivalThresholdRatio: z.number().finite().min(0).max(1).default(0),
  revivalExhaustionEffects: z.array(appliedEffectSchema).optional(),
  statusImmunities: z.array(id).default([]),
  statusPersistenceIds: z.array(id).default([]),
  statusImmunityCategories: z.array(id).default([]),
  biologicalAgeRateMultiplier: z.number().finite().nonnegative().optional(),
  statusImmunityExemptions: z.array(id).default([]),
  statusPotencyMultipliers: z.record(id, z.number().finite().positive()).default({}),
  statusDurationMultipliers: z.record(id, z.number().finite().positive()).default({}),
  statusCategoryPotencyMultipliers: z.record(id, z.number().finite().positive()).default({}),
  statusCategoryDurationMultipliers: z.record(id, z.number().finite().positive()).default({}),
  repeatStatusCategories: z.array(id).default([]),
  repeatStatusPotencyMultiplier: z.number().finite().positive().optional(),
  repeatStatusDurationMultiplier: z.number().finite().positive().optional(),
  resourceCostMultiplier: z.number().finite().positive().default(1),
  elementalCostMultipliers: z.record(z.string(), z.number().finite().positive()).default({}),
  outOfCombatHealingMultiplier: z.number().finite().positive().default(1),
  blockRegeneration: z.boolean().default(false),
  forbiddenTrainingAttributes: z.array(id).default([]),
  forbiddenEquipmentProperties: z.array(z.string().trim().min(1)).default([]),
  weaponProperties: z.array(z.string().trim().min(1)).default([]),
  basicAttackProperties: z.array(z.string().trim().min(1)).default([]),
  heightScaling: racialHeightScalingSchema.optional(),
  heightProfile: racialHeightProfileSchema.optional(),
  combatShutdown: racialCombatShutdownSchema.optional(),
  defaultHeightMeters: z.number().finite().positive().optional(),
  needs: z
    .array(
      z.object({
        id,
        itemId: id,
        intervalMs: z.number().int().positive().safe(),
        graceIntervals: z.number().int().nonnegative().safe().default(0),
        powerIds: z.array(id).default([]),
        attributeMultiplierAfterPowers: z.number().finite().positive().max(1).optional(),
        penaltyEffect: appliedEffectSchema.optional(),
      }),
    )
    .default([]),
  restNeed: racialRestNeedSchema.optional(),
  consciousnessShutdown: z
    .object({
      extensionKey: id,
      recoveryActivityId: id,
      recoveryDurationMs: z.number().int().positive().safe(),
    })
    .optional(),
  transitions: z.array(racialTransitionSchema).default([]),
  attributeMilestones: z.array(racialAttributeMilestoneSchema).default([]),
  talentSlots: z.array(racialTalentSlotSchema).default([]),
  prodigyTalentSlot: racialTalentSlotSchema.optional(),
  permanentEffectMilestones: z
    .array(
      z.object({
        id,
        everyLevels: z.number().int().positive().safe(),
        maxLevel: z.number().int().positive().safe().optional(),
        effect: appliedEffectSchema,
      }),
    )
    .default([]),
  statusCapMilestones: z.array(racialStatusCapMilestoneSchema).default([]),
  combatTagMilestones: z.array(racialCombatTagMilestoneSchema).default([]),
  forms: z.array(racialFormSchema).default([]),
  defaultFormId: id.optional(),
  innateCombatAffinities: z.array(id).default([]),
  elementChoices: z
    .array(z.object({ id, name: z.string().trim().min(1), description: z.string() }))
    .default([]),
  derivedTechniques: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1),
        sourceActionId: id,
        sourceActionName: z.string().trim().min(1),
        description: z.string(),
        nodeUnlocksByElement: z.record(id, z.array(id).min(1)),
      }),
    )
    .default([]),
  techniqueLibrary: z
    .object({
      id,
      name: z.string().trim().min(1),
      description: z.string(),
      energyPath: id,
      selectedElementPath: z.enum(['racialElement']).optional(),
      weeklyLimit: z.number().int().positive().safe(),
      bypassMasteryRequirements: z.boolean().default(false),
    })
    .optional(),
  elementChoiceRequiredLevel: z.number().int().positive().safe().optional(),
  elementChoiceRequiresEnergyPath: id.optional(),
  elementChoiceLocksAfterSet: z.boolean().optional(),
  elementChoiceInstruction: z.string().trim().min(1).optional(),
  sacrificialWishes: z
    .object({
      wingCount: z.number().int().positive().safe(),
      effectFamilies: z.array(id).min(1),
      itemValueCurrency: id,
      minimumItemValue: z.number().int().nonnegative().safe(),
      attributeDecayIntervalMs: z.number().int().positive().safe(),
      attributeDecayFraction: z.number().finite().positive().lt(1),
    })
    .optional(),
});
export const RaceSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('race'),
    lore: z.string().optional(),
    advantages: z.array(z.string()).optional(),
    disadvantages: z.array(z.string()).optional(),
    combatTags: z.array(id).optional(),
    combatOrder: z.enum(['default', 'last']).optional(),
    traversalCapabilities: z.array(id).optional(),
    combatTag: racialCombatTagSchema.optional(),
    combatActions: z.array(combatActionSchema).optional(),
    combatPolicy: policySchema.optional(),
    combatStartEffects: z.array(appliedEffectSchema).optional(),
    activityBonuses: z
      .array(
        z.object({
          skillId: id,
          yieldMultiplier: z.number().finite().positive(),
          skillExperienceMultiplier: z.number().finite().nonnegative().optional(),
        }),
      )
      .optional(),
    racialMechanics: racialMechanicsSchema.optional(),
  })
  .passthrough()
  .superRefine((race, context) => {
    const mechanics = race.racialMechanics;
    if (
      mechanics?.defaultFormId &&
      !mechanics.forms.some(({ id: formId }) => formId === mechanics.defaultFormId)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['racialMechanics', 'defaultFormId'],
        message: 'Default racial form must match a declared form.',
      });
    }
  });
export const ClassSchema = z.object({ ...baseRecord, kind: z.literal('class') }).passthrough();
export const ItemSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('item'),
    stackable: z.boolean(),
    slot: z
      .enum(['head', 'chest', 'legs', 'hands', 'feet', 'primary', 'secondary', 'accessory'])
      .optional(),
    properties: z.array(z.string()).optional(),
    equipmentProperties: z.array(z.string()).optional(),
    combat: z
      .object({
        damage: damageSchema.optional(),
        mitigation: z
          .object({ physical: z.number().finite(), magical: z.number().finite() })
          .optional(),
        modifiers: z.array(damageModifierSchema).optional(),
        speed: z.number().finite().optional(),
        cost: z.object({ resource: id, amount: z.number().int().nonnegative().safe() }).optional(),
        energyBonus: z.record(id, z.number().finite()).optional(),
      })
      .passthrough()
      .optional(),
    materialProfile: z
      .object({
        properties: z.array(z.string()),
        weaponProperties: z.array(z.string()),
        armorProperties: z.array(z.string()),
        combatEffects: z.array(z.record(z.string(), z.unknown())),
      })
      .passthrough()
      .optional(),
    consumable: z
      .discriminatedUnion('effect', [
        z.object({ effect: z.literal('heal'), amount: z.number().int().positive().safe() }),
        z.object({
          effect: z.literal('restore-resource'),
          resource: id,
          amount: z.number().int().positive().safe(),
        }),
        z.object({ effect: z.literal('satisfy-racial-need'), needId: id }),
        z.object({
          effect: z.literal('grant-status'),
          statusId: id,
          potency: z.number().int().nonnegative().safe().optional(),
          duration: z.literal('until-day-end'),
        }),
        z
          .object({ effect: z.literal('remove-statuses'), statusIds: z.array(id).min(1) })
          .refine(({ statusIds }) => new Set(statusIds).size === statusIds.length),
      ])
      .optional(),
  })
  .passthrough();
export const ActivitySchema = z
  .object({
    ...baseRecord,
    kind: z.literal('activity'),
    rewardId: id,
    category: z.string().trim().min(1),
    requiredRaceId: id.optional(),
    expeditionId: id.optional(),
    regionId: id.optional(),
    skillId: id.optional(),
    moralAlignment: z.enum(['good', 'neutral', 'evil']).optional(),
    languageRequirements: z
      .object({
        understands: z.array(id).min(1).optional(),
        speaks: z.array(id).min(1).optional(),
      })
      .superRefine((requirements, context) => {
        if (!requirements.understands?.length && !requirements.speaks?.length) {
          context.addIssue({
            code: 'custom',
            message:
              'Language requirements must specify at least one understanding or speaking requirement.',
          });
        }
      })
      .optional(),
    requiredLevel: z.number().int().positive().safe().optional(),
    requiredSkillLevel: z.number().int().positive().safe().optional(),
    traversalRequirements: z
      .object({
        anyOf: z.array(id).min(1).optional(),
        allOf: z.array(id).min(1).optional(),
      })
      .superRefine((requirements, context) => {
        if (!requirements.anyOf?.length && !requirements.allOf?.length) {
          context.addIssue({
            code: 'custom',
            message: 'Traversal requirements must configure anyOf, allOf, or both.',
          });
        }
      })
      .optional(),
    cycleDurationMs: z.number().int().positive().safe().optional(),
    outputItemId: id.optional(),
    outputQuantity: z.number().int().positive().safe().optional(),
    skillExperience: z.number().int().nonnegative().safe().optional(),
    activityExperience: z.number().int().nonnegative().safe().optional(),
    fragmentReward: z.number().int().nonnegative().safe().optional(),
    trainingEffect: z
      .object({
        attributeId: z.enum([
          'physical:vigor',
          'physical:resistance',
          'physical:speed',
          'physical:dexterity',
          'physical:precision',
          'physical:strength',
          'energy:chi',
          'energy:mana',
          'energy:spirit',
        ]),
        amount: z.number().int().positive().safe(),
      })
      .optional(),
  })
  .passthrough();
export const RewardSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('reward'),
    experience: z.number().int().nonnegative().safe(),
    items: z.array(z.object({ itemId: id, quantity: z.number().int().positive().safe() })),
  })
  .passthrough();
export const SkillSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('skill'),
    activityIds: z.array(id),
    category: z.string().trim().min(1).optional(),
    experiencePerLevel: z.number().int().positive().safe().optional(),
    milestones: z
      .array(
        z.object({
          level: z.number().int().positive().safe(),
          name: z.string(),
          description: z.string().optional(),
          effects: z.array(z.record(z.string(), z.unknown())),
        }),
      )
      .optional(),
  })
  .passthrough();
const combatActionKindSchema = z.enum([
  'attack',
  'magic',
  'ranged',
  'area',
  'heal',
  'guard',
  'move',
  'summon',
  'support',
  'intercept',
  'combo',
]);
const statusDamageOperationSchema = z
  .object({
    trigger: z.enum(['turn_end', 'action_start']),
    operation: z.literal('damage'),
    formula: z.enum([
      'potency',
      'potency_per_elapsed_turn',
      'max_hp_percent_per_potency',
      'max_hp_percent_per_potency_per_elapsed_turn',
      'max_hp_percent_per_nearby_status',
    ]),
    actionKinds: z.array(combatActionKindSchema).optional(),
    percentage: z.number().finite().nonnegative().optional(),
    amountPerPotency: z.number().finite().nonnegative().optional(),
    channel: z.enum(['physical', 'magical', 'true']),
    nearbyStatusId: id.optional(),
    maxNearby: z.number().int().positive().safe().optional(),
    requiresResourceCost: z.boolean().optional(),
  })
  .passthrough();
const statusDrainOperationSchema = z
  .object({
    trigger: z.literal('turn_end'),
    operation: z.literal('resource_drain'),
    resource: z.literal('all'),
    fractionPerPotency: z.number().finite().nonnegative(),
  })
  .passthrough();
const statusHealOperationSchema = z
  .object({
    trigger: z.literal('turn_end'),
    operation: z.literal('heal'),
    maxHpPercentPerPotency: z.number().finite().nonnegative(),
  })
  .passthrough();
const statusResourceRestoreOperationSchema = z
  .object({
    trigger: z.enum(['turn_end', 'action_start']),
    operation: z.literal('resource_restore'),
    resource: id,
    amountPerPotency: z.number().finite().nonnegative(),
  })
  .passthrough();
const statusResourceTransferOperationSchema = z
  .object({
    trigger: z.enum(['turn_end', 'action_start']),
    operation: z.literal('resource_transfer'),
    from: z.enum(['self', 'source']),
    to: z.enum(['self', 'source']),
    fromResource: id,
    toResource: id,
    amountPerPotency: z.number().finite().nonnegative(),
  })
  .passthrough();
const statusConsumeOperationSchema = z
  .object({
    trigger: z.enum(['turn_end', 'action_start']),
    operation: z.literal('status_consume'),
    statusId: id,
    amount: z.number().finite().positive(),
    removeSelfWhenInsufficient: z.boolean().default(false),
    removeStatusIds: z.array(id).optional(),
    removeSourceId: id.optional(),
  })
  .passthrough()
  .superRefine((operation, context) => {
    if ((operation.removeStatusIds?.length ?? 0) > 0 && !operation.removeSourceId) {
      context.addIssue({
        code: 'custom',
        message: 'Status cleanup must be scoped to the effect source.',
        path: ['removeSourceId'],
      });
    }
  });
const statusDependencyOperationSchema = z
  .object({
    trigger: z.literal('turn_end'),
    operation: z.literal('status_dependency'),
    stateKey: id,
    requiredStatuses: z
      .array(
        z
          .object({
            statusId: id,
            minimumPotency: z.number().finite().positive(),
            consume: z.number().finite().positive(),
          })
          .refine((status) => status.minimumPotency >= status.consume),
      )
      .min(1),
    missingTurnsBeforePenalty: z.number().int().positive().safe(),
    penaltyStatus: z
      .object({
        id,
        category: z.string().trim().min(1),
        potency: z.number().finite().nonnegative().optional(),
        counter: z.number().finite().nonnegative().optional(),
      })
      .passthrough(),
    recoveryCategories: z.array(z.string().trim().min(1)).min(1),
    recoveryExcludedStatusIds: z.array(id).optional(),
  })
  .passthrough();
const statusIdleStackOperationSchema = z
  .object({
    trigger: z.literal('turn_end'),
    operation: z.literal('source_idle_stack'),
    stateKey: id,
    amountPerTrigger: z.number().finite().positive(),
  })
  .passthrough();
const statusFormIdleTerminationOperationSchema = z
  .object({
    trigger: z.literal('turn_end'),
    operation: z.literal('form_idle_termination'),
    stateKey: id,
    formId: id,
    missedTurnsBeforeEnd: z.number().int().positive().safe(),
    fallbackForm: z.object({
      attributeBonuses: z.record(z.string(), z.number().finite()).optional(),
      attributeMultipliers: z.record(z.string(), z.number().finite().positive()).optional(),
      hpMultiplier: z.number().finite().positive().optional(),
      tenacityMultiplier: z.number().finite().positive().optional(),
    }),
    penaltyStatus: z
      .object({
        id,
        category: z.string().trim().min(1),
        potency: z.number().finite().nonnegative().optional(),
        counter: z.number().finite().nonnegative().optional(),
      })
      .passthrough(),
  })
  .passthrough();
const statusRemoveOperationSchema = z
  .object({
    trigger: z.enum(['turn_end', 'action_start']),
    operation: z.literal('status_remove'),
    statusId: id,
  })
  .passthrough();
const statusApplyOperationSchema = z
  .object({
    trigger: z.enum(['turn_end', 'action_start']),
    operation: z.literal('status_apply'),
    target: z.enum(['self', 'source']),
    status: z
      .object({
        id,
        category: z.string().trim().min(1),
        potency: z.number().finite().nonnegative().optional(),
        counter: z.number().finite().nonnegative().optional(),
      })
      .passthrough(),
    potencyPerPotency: z.number().finite().nonnegative().optional(),
  })
  .passthrough();
const statusDecayOperationSchema = z
  .object({
    trigger: z.enum(['turn_end', 'action_start']),
    operation: z.literal('decay'),
    potency: z
      .object({
        mode: z.enum(['subtract', 'multiply', 'divide']),
        amount: z.number().finite().positive(),
        rounding: z.enum(['floor', 'ceil']).optional(),
      })
      .optional(),
    counter: z
      .object({
        mode: z.enum(['subtract', 'half']),
        amount: z.number().finite().positive().optional(),
      })
      .optional(),
  })
  .passthrough();
const statusTransformActorOperationSchema = z
  .object({
    trigger: z.literal('on_apply'),
    operation: z.literal('transform_actor'),
    speciesId: id.optional(),
    side: z.enum(['source', 'unchanged']),
    tags: z.array(id).optional(),
    replaceTags: z.boolean().optional(),
    heightMeters: z.number().finite().positive().optional(),
    restoreOnExpire: z.boolean().optional(),
  })
  .passthrough();
const statusGrantGuaranteesOperationSchema = z
  .object({
    trigger: z.literal('on_apply'),
    operation: z.literal('grant_guarantees'),
    target: z.enum(['self', 'source']),
    guarantee: z.enum(['hits', 'semiHits', 'evasions']),
    attribute: id,
    amountPerAttribute: z.number().finite().nonnegative(),
  })
  .passthrough();
export const statusMechanicsSchema = z
  .object({
    durationUnit: z.enum(['seconds', 'turns']).optional(),
    tags: z.array(id).optional(),
    maxPotency: z.number().finite().positive().optional(),
    maxDuration: z.number().finite().positive().optional(),
    modifiers: z
      .array(
        z
          .object({
            target: z.enum([
              'attribute',
              'evasion',
              'accuracy',
              'outgoing_damage',
              'incoming_damage',
              'healing_done',
              'healing_received',
              'action_interval',
              'resource_cost',
              'tenacity_damage',
              'critical_chance',
              'critical_damage',
              'resistance_penetration',
              'offensive_attribute',
              'shield_strength',
              'positive_status_potency',
              'negative_status_potency',
            ]),
            attribute: z.string().optional(),
            attributePath: z.string().trim().min(1).optional(),
            channel: z.enum(['physical', 'magical', 'true']).optional(),
            mode: z.enum(['add', 'multiply']),
            valuePerPotency: z.number().finite().optional(),
            valuePerPotencyPath: z.string().trim().min(1).optional(),
            valueByPotency: z.array(z.number().finite()).min(1).optional(),
            requiredActionProperties: z.array(z.string().trim().min(1)).optional(),
            everyPotency: z.number().finite().positive().optional(),
            onlyAgainstSource: z.boolean().optional(),
          })
          .passthrough()
          .refine(
            (modifier) =>
              modifier.attribute !== undefined ||
              modifier.attributePath !== undefined ||
              modifier.target !== 'attribute',
          )
          .refine(
            (modifier) =>
              modifier.valuePerPotency !== undefined ||
              modifier.valuePerPotencyPath !== undefined ||
              modifier.valueByPotency !== undefined,
          ),
      )
      .optional(),
    actionRules: z
      .object({
        blockedKinds: z.array(combatActionKindSchema).optional(),
        exemptProperties: z.array(z.string()).optional(),
        blockEnergyActions: z.boolean().optional(),
        blockMovement: z.boolean().optional(),
        noActions: z.boolean().optional(),
        forceTargetSource: z.boolean().optional(),
        forbidTargetSource: z.boolean().optional(),
        failActions: z.boolean().optional(),
        failActionKinds: z.array(combatActionKindSchema).optional(),
        consumePotencyOnFailure: z.number().finite().positive().optional(),
        consumeOnAttack: z.boolean().optional(),
        grantsForProperties: z.array(z.string()).optional(),
        consumePotencyForProperties: z
          .record(z.string(), z.number().finite().positive())
          .optional(),
        keepUntilConsumed: z.boolean().optional(),
      })
      .optional(),
    releaseWhenSourceDead: z.boolean().optional(),
    shieldPerPotency: z.number().finite().nonnegative().optional(),
    operations: z.array(
      z.union([
        statusDamageOperationSchema,
        statusDrainOperationSchema,
        statusHealOperationSchema,
        statusResourceRestoreOperationSchema,
        statusResourceTransferOperationSchema,
        statusConsumeOperationSchema,
        statusDependencyOperationSchema,
        statusIdleStackOperationSchema,
        statusFormIdleTerminationOperationSchema,
        statusRemoveOperationSchema,
        statusApplyOperationSchema,
        statusDecayOperationSchema,
        statusTransformActorOperationSchema,
        statusGrantGuaranteesOperationSchema,
      ]),
    ),
  })
  .passthrough();
export const EffectSchema = z
  .object({ ...baseRecord, kind: z.literal('effect'), payload: z.record(z.string(), z.unknown()) })
  .passthrough()
  .superRefine((effect, context) => {
    if (effect.payload.system !== 'status-effect' || effect.payload.mechanics === undefined) return;
    const parsed = statusMechanicsSchema.safeParse(effect.payload.mechanics);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        context.addIssue({ ...issue, path: ['payload', 'mechanics', ...issue.path] });
      }
    }
  });
export const MissionSchema = z
  .object({
    ...baseRecord,
    kind: z.literal('mission'),
    cadence: z.enum(['main', 'secondary', 'daily', 'weekly']),
    eventType: z.enum([
      'session.completed',
      'expedition.completed',
      'experience.gained',
      'item.acquired',
      'item.consumed',
      'activity.completed',
      'skill.level_increased',
      'attribute.increased',
      'attribute.points_awarded',
      'enemy.defeated',
      'quest.completed',
      'currency.earned',
      'item.crafted',
      'region.unlocked',
      'implant.installed',
    ]),
    target: z.number().int().positive().safe(),
    reward: z.object({
      experience: z.number().int().nonnegative().safe().default(0),
      items: z.record(id, z.number().int().positive().safe()).default({}),
      currencies: z.record(id, z.number().int().nonnegative().safe()).default({}),
    }),
    criteria: z.record(z.string(), z.unknown()).optional(),
    requiredLevel: z.number().int().positive().safe().optional(),
    regionId: id.optional(),
    prerequisites: z.array(id).optional(),
  })
  .passthrough();

export const ContentRecordSchema = z.discriminatedUnion('kind', [
  RaceSchema,
  LanguageSchema,
  ClassSchema,
  ItemSchema,
  ActivitySchema,
  RewardSchema,
  SkillSchema,
  EffectSchema,
  MissionSchema,
  EnemyTagRecordSchema,
  enemySchema,
  lootTableSchema,
  expeditionSchema,
  recipeSchema,
  RegionSchema,
  ShopSchema,
  EnergySchema,
  SystemSchema,
]);

export const ContentPackSchema = z.object({
  manifest: z
    .object({
      id,
      name: z.string().trim().min(1),
      version: z.string().trim().min(1),
      author: z.string().trim().min(1).optional(),
      dependencies: z.array(id).optional(),
      compatibleWith: z.string().trim().min(1).optional(),
    })
    .passthrough(),
  records: z.array(ContentRecordSchema),
  nodes: z.array(z.unknown()).optional(),
  glyphs: z.array(z.unknown()).optional(),
  sigils: z.array(z.unknown()).optional(),
  visuals: z.array(VisualAssetSchema).optional(),
  audioCues: z.array(AudioCueSchema).optional(),
  rules: z
    .object({
      experiencePerLevel: z.number().int().positive().safe(),
      maxLevel: z.number().int().positive().safe().optional(),
      attributePointsPerLevel: z.number().int().positive().safe().optional(),
      combat: z
        .object({
          accuracy: z.number().finite().min(0).max(1),
          intervalMs: z.number().int().positive().safe(),
        })
        .optional(),
    })
    .passthrough()
    .optional(),
});

export type ContentPack = z.infer<typeof ContentPackSchema>;
export type ContentRecord = z.infer<typeof ContentRecordSchema>;
export type RaceDefinition = z.infer<typeof RaceSchema>;
export type RegionDefinition = z.infer<typeof RegionSchema>;
export type ShopDefinition = z.infer<typeof ShopSchema>;
export type EnergyDefinition = z.infer<typeof EnergySchema>;
export type SystemDefinition = z.infer<typeof SystemSchema>;
export type LanguageDefinition = z.infer<typeof LanguageSchema>;
export type ClassDefinition = z.infer<typeof ClassSchema>;
export type ItemDefinition = z.infer<typeof ItemSchema>;
export type ActivityDefinition = z.infer<typeof ActivitySchema>;
export type RewardDefinition = z.infer<typeof RewardSchema>;
export type SkillDefinition = z.infer<typeof SkillSchema>;
export type EffectDefinition = z.infer<typeof EffectSchema>;
export type MissionDefinition = z.infer<typeof MissionSchema>;
export type EnemyTagRecord = z.infer<typeof EnemyTagRecordSchema>;
export type EnemyDefinition = z.infer<typeof enemySchema>;
export type LootTableDefinition = z.infer<typeof lootTableSchema>;
export type ExpeditionDefinition = z.infer<typeof expeditionSchema>;
export type RecipeDefinition = z.infer<typeof recipeSchema>;
export type CombatDefaults = { accuracy: number; intervalMs: number };
