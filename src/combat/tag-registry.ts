import { z } from 'zod';
import baseTagData from '../../content/core/enemy-tags.json';
import { statusMechanicsSchema } from '../content/schema';

const conditionOperator = z.enum([
  'eq',
  'eq_any',
  'neq',
  'eq_field',
  'neq_field',
  'includes',
  'includes_field',
  'includes_id',
  'has_equipment_property',
  'has_status_modifier',
  'not_includes',
  'not_includes_field',
  'includes_any',
  'has_non_nulo_energy',
  'not_includes_any',
  'not_includes_id',
  'truthy',
  'not_truthy',
  'lte',
  'gte',
  'gt',
  'lt',
  'lte_field',
  'gte_field',
  'gt_field',
  'gt_ratio_field',
  'lt_field',
]);
const NULO_RESOURCE_IDS = new Set(['nulo', 'null', 'energy:nulo', 'energy:null']);

const conditionSchema = z
  .object({
    path: z.string().trim().min(1),
    op: conditionOperator,
    value: z.unknown().optional(),
    offset: z.number().finite().optional(),
    ratio: z.number().finite().positive().optional(),
  })
  .superRefine((condition, context) => {
    if (
      condition.op === 'gt_ratio_field' &&
      (typeof condition.value !== 'string' || condition.ratio === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Relative comparisons need a context path and a positive ratio.',
      });
    }
    if (condition.op === 'not_includes_field' && typeof condition.value !== 'string') {
      context.addIssue({
        code: 'custom',
        message: 'Field-based array comparisons must name a context path.',
      });
    }
    if (condition.op === 'includes_field' && typeof condition.value !== 'string') {
      context.addIssue({
        code: 'custom',
        message: 'Field-based array comparisons must name a context path.',
      });
    }
    if (condition.op === 'has_equipment_property' && typeof condition.value !== 'string') {
      context.addIssue({
        code: 'custom',
        message: 'Equipment property comparisons must name a property.',
      });
    }
    if (
      condition.op === 'has_status_modifier' &&
      !z
        .object({
          target: z.string().trim().min(1),
          attribute: z.string().trim().min(1).optional(),
          direction: z.enum(['increase', 'decrease']),
        })
        .superRefine((value, refinement) => {
          if (value.target === 'attribute' && !value.attribute) {
            refinement.addIssue({
              code: 'custom',
              message: 'Attribute modifiers need an attribute.',
            });
          }
        })
        .safeParse(condition.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status modifier comparisons need a target and direction.',
      });
    }
  });

const effectType = z.enum([
  'damage_multiplier',
  'elemental_relation',
  'target_gate',
  'target_gate_bypass',
  'forced_critical',
  'revival_forbidden',
  'status_immunity',
  'status_modifier_immunity',
  'action_interval_multiplier',
  'regeneration',
  'max_hp_regeneration',
  'environment_status',
  'hazard_awareness',
  'reveal_target',
  'policy_bias',
  'targeting_modifier',
  'environment_modifier',
  'displacement_resistance',
  'chain_damage',
  'on_hit_effect',
  'on_self_effect',
  'on_self_effects',
  'on_target_effect',
  'corrode_armor',
  'action_forbidden',
  'action_property_forbidden',
  'intercept_ally',
  'preferred_range',
  'counterattack',
  'vampirism',
  'flat_vampirism',
  'death_burst',
  'adaptive_resistance',
  'status_duration_multiplier',
  'status_potency_multiplier',
  'status_persistence',
  'on_support_effect',
  'on_combat_start_effect',
  'resource_absorption',
  'forced_evasion',
  'memorize_action',
  'status_duration_refresh',
  'status_modify',
  'status_remove',
  'status_stack',
  'status_exchange',
  'attack_stat_modifier',
  'execute_target',
  'copy_status',
  'provoke_source',
  'banish_target',
  'attribute_harvest',
  'area_effect',
  'nonlethal_target',
  'nonlethal_attack',
  'despawn_on_hit',
]);

const statusCostSchema = z.object({
  statusId: z.string().trim().min(1),
  amount: z.number().finite().positive(),
});
const statusModifyValueSchema = z.object({
  statusId: z.string().trim().min(1),
  cost: statusCostSchema.optional(),
  changes: z
    .object({
      potency: z.number().finite().nonnegative().optional(),
      counter: z.number().finite().nonnegative().optional(),
      mechanics: statusMechanicsSchema.optional(),
    })
    .refine((changes) => Object.keys(changes).length > 0),
});
const statusRemoveValueSchema = z.object({
  target: z.enum(['owner', 'counterpart']),
  statusId: z.string().trim().min(1),
  source: z
    .object({
      kind: z.enum(['weapon', 'ability', 'item', 'class', 'race', 'effect', 'node', 'mod']),
      id: z.string().trim().min(1),
    })
    .optional(),
});
const supportStatusSchema = z
  .object({
    id: z.string().trim().min(1),
    category: z.string().trim().min(1),
    potency: z.number().finite().nonnegative().default(1),
    counter: z.number().finite().nonnegative().default(1),
    mechanics: statusMechanicsSchema.optional(),
  })
  .passthrough();
const statusStackValueSchema = z.object({
  status: supportStatusSchema,
  potencyPerTrigger: z.number().finite().positive(),
  maximumPotency: z.number().finite().positive().optional(),
  maximumPotencyPerSource: z.number().finite().positive().optional(),
  sourcePath: z.string().trim().min(1),
  skipInitialTurnEnd: z.boolean().optional(),
});
const statusExchangeValueSchema = z.object({
  consumeStatusId: z.string().trim().min(1),
  consumeSource: z.enum(['attacker', 'any']).default('attacker'),
  consumeFrom: z.enum(['actor', 'target']).optional(),
  consumeAmount: z.number().finite().positive().optional(),
  rewardTo: z.enum(['actor', 'target']).optional(),
  rewards: z
    .array(
      z.object({
        status: supportStatusSchema,
        potencyPerConsumed: z.number().finite().nonnegative().optional(),
        stack: z.boolean().default(false),
      }),
    )
    .min(1),
});
const targetStatusPrioritySchema = z.object({
  statusId: z.string().trim().min(1),
  source: z.enum(['attacker', 'any']).default('any'),
});
const targetTagPrioritySchema = z.object({
  tags: z.array(z.string().trim().min(1)).min(1),
});
const nonlethalTargetValueSchema = z.object({
  statusId: z.string().trim().min(1),
  source: z.enum(['attacker', 'any']).default('attacker'),
  beforeActions: z.number().int().positive().safe(),
});
const nonlethalAttackValueSchema = z.object({
  allowLethalInDefense: z.boolean().default(false),
  minimumTargetHpRatio: z.number().finite().min(0).max(1).default(0),
});
const copyStatusOptionsSchema = z.object({
  range: z.number().int().nonnegative().safe().optional(),
  scope: z.enum(['all', 'same_side', 'opposing_side']).optional(),
  recursive: z.boolean().optional(),
});
const areaEffectValueSchema = z
  .object({
    range: z.number().finite().nonnegative(),
    scope: z.enum(['all', 'same_side', 'opposing_side']),
    statuses: z.array(supportStatusSchema).min(1),
    selfStatuses: z.array(supportStatusSchema).min(1).optional(),
    cost: statusCostSchema.optional(),
    excludeTargetTags: z.array(z.string().trim().min(1)).optional(),
    groundedTargetsOnly: z.boolean().optional(),
    sourcePotencyStatusId: z.string().trim().min(1).optional(),
    potencyPerStack: z.number().finite().nonnegative().optional(),
    movement: z
      .object({
        kind: z.enum(['pull', 'push', 'teleport']),
        baseDistance: z.number().finite().nonnegative().default(0),
        distancePerStack: z.number().finite().nonnegative().default(0),
      })
      .optional(),
  })
  .passthrough();
const targetStatusSchema = z.object({
  status: supportStatusSchema,
  potencyPerApplication: z.number().finite().nonnegative().optional(),
  cost: statusCostSchema.optional(),
});
const environmentStatusSchema = supportStatusSchema
  .extend({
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
  })
  .superRefine((status, context) => {
    if (status.tickDamage && status.tickIntervalMs === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'Environment damage statuses must define a tick interval',
      });
    }
  });
const combatStartEffectValueSchema = z.object({
  target: z.enum(['self', 'allies', 'enemies', 'all']).default('self'),
  targetTagsAny: z.array(z.string().trim().min(1)).min(1).optional(),
  status: supportStatusSchema,
});
const forcedEvasionValueSchema = z
  .object({
    statusId: z.string().trim().min(1).optional(),
    potencyCost: z.number().int().positive().safe().optional(),
    message: z.string().trim().min(1).optional(),
    effects: z
      .array(
        z.object({
          target: z.enum(['attacker', 'defender']),
          status: supportStatusSchema,
        }),
      )
      .optional(),
  })
  .refine((value) => (value.statusId === undefined) === (value.potencyCost === undefined));
const attributeHarvestValueSchema = z.object({
  attributes: z.array(z.string().trim().min(1)).min(1),
  selection: z.literal('highest'),
  group: z.enum(['physical', 'energetic']),
  percentage: z.number().finite().nonnegative(),
  satisfyNeedId: z.string().trim().min(1).optional(),
});
const attackStatModifierValueSchema = z
  .object({
    criticalDamageBonus: z.number().finite().optional(),
    resistancePenetration: z.number().finite().nonnegative().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);
const sharedTargetFocusSchema = z
  .object({
    allyTag: z.string().trim().min(1).optional(),
    allyGroupPath: z.string().trim().min(1).optional(),
    range: z.number().finite().nonnegative().optional(),
    leader: z.literal('highest_level'),
    minimumLevelDifference: z.number().int().nonnegative().optional(),
    preferenceId: z.string().trim().min(1).optional(),
    defyValue: z.string().trim().min(1).optional(),
    defianceEffects: z
      .array(
        z
          .object({ id: z.string().trim().min(1), category: z.string().trim().min(1) })
          .passthrough(),
      )
      .min(1)
      .optional(),
  })
  .superRefine((value, context) => {
    if (value.allyTag === undefined && value.allyGroupPath === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'Shared target focus needs an ally tag or group path.',
      });
    }
    const defianceSettings = [value.preferenceId, value.defyValue, value.defianceEffects];
    if (
      defianceSettings.some((setting) => setting !== undefined) &&
      defianceSettings.some((setting) => setting === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Defiance needs a preference ID, a defiant value, and at least one status effect.',
      });
    }
  });
const allyEmotionSensingSchema = z.object({
  allyTag: z.string().trim().min(1),
  range: z.number().finite().nonnegative(),
  effectIds: z.array(z.string().trim().min(1)).min(1),
  leader: z.literal('highest_level'),
});
const environmentModifierValueSchema = z
  .object({
    healingBlocked: z.boolean().optional(),
    actionIntervalMultiplier: z.number().finite().positive().optional(),
    movementDistanceMultiplier: z.number().finite().nonnegative().optional(),
    resourceCostMultiplier: z.number().finite().positive().optional(),
    ignoreActionIntervalMultiplier: z.boolean().optional(),
    ignoreMovementDistanceMultiplier: z.boolean().optional(),
  })
  .passthrough();
const statusModifierImmunityValueSchema = z
  .object({
    target: z.string().trim().min(1),
    attribute: z.string().trim().min(1).optional(),
    direction: z.enum(['increase', 'decrease']),
  })
  .superRefine((value, context) => {
    if (value.target === 'attribute' && !value.attribute) {
      context.addIssue({
        code: 'custom',
        message: 'Attribute modifier immunity needs an attribute.',
      });
    }
  });

const tagEffectSchema = z
  .object({ type: effectType })
  .passthrough()
  .superRefine((effect, context) => {
    if (
      effect.type === 'status_modifier_immunity' &&
      !statusModifierImmunityValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status modifier immunity needs a target and direction.',
      });
    }
    if (
      effect.type === 'targeting_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      'shareTargetFocus' in effect.value &&
      !sharedTargetFocusSchema.safeParse(
        (effect.value as { shareTargetFocus?: unknown }).shareTargetFocus,
      ).success
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Shared target focus needs an ally tag or group path and a leader rule; an omitted range is unrestricted.',
      });
    }
    if (
      effect.type === 'targeting_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      'targetTagPriority' in effect.value &&
      !targetTagPrioritySchema.safeParse(
        (effect.value as { targetTagPriority?: unknown }).targetTagPriority,
      ).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Target tag priorities must name at least one registered tag.',
      });
    }
    if (
      effect.type === 'targeting_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      'targetStatusPriority' in effect.value &&
      !targetStatusPrioritySchema.safeParse(
        (effect.value as { targetStatusPriority?: unknown }).targetStatusPriority,
      ).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Target status priorities must name a status and valid source policy.',
      });
    }
    if (
      effect.type === 'targeting_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      'estimateCombatStrength' in effect.value &&
      typeof effect.value.estimateCombatStrength !== 'boolean'
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Combat-strength estimation must be declared as a boolean.',
      });
    }
    if (
      effect.type === 'targeting_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      'senseAllyEmotions' in effect.value &&
      !allyEmotionSensingSchema.safeParse(
        (effect.value as { senseAllyEmotions?: unknown }).senseAllyEmotions,
      ).success
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Ally emotion sensing needs a tag, non-negative range, status IDs, and a leader rule.',
      });
    }
    if (
      effect.type === 'attack_stat_modifier' &&
      !attackStatModifierValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Attack stat modifiers need a critical damage bonus or non-negative resistance penetration.',
      });
    }
    if (
      effect.type === 'attribute_harvest' &&
      !attributeHarvestValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Attribute harvests need a selection, attribute group and non-negative percentage.',
      });
    }
    if (
      (effect.type === 'status_duration_multiplier' ||
        effect.type === 'status_potency_multiplier') &&
      (typeof effect.value !== 'number' || !Number.isFinite(effect.value) || effect.value <= 0)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status multipliers must be finite and positive',
      });
    }
    if (
      effect.type === 'max_hp_regeneration' &&
      (typeof effect.value !== 'number' || !Number.isFinite(effect.value) || effect.value <= 0)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Maximum HP regeneration must be a finite positive fraction',
      });
    }
    if (
      effect.type === 'environment_modifier' &&
      !environmentModifierValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Environment modifiers must use valid healing, time, or movement properties.',
      });
    }
    if (
      effect.type === 'target_gate_bypass' &&
      (typeof effect.value !== 'string' || effect.value.trim().length === 0)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Target-gate bypass must name the target interaction id.',
      });
    }
    if (
      effect.type === 'environment_status' &&
      !environmentStatusSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Environment status must contain a valid effect payload',
      });
    }
    if (
      effect.type === 'status_persistence' &&
      (typeof effect.value !== 'string' || effect.value.trim().length === 0)
    ) {
      context.addIssue({ code: 'custom', message: 'Persistent status effect must name a status' });
    }
    if (
      effect.type === 'action_forbidden' &&
      !(
        (typeof effect.value === 'string' && effect.value.trim().length > 0) ||
        (Array.isArray(effect.value) &&
          effect.value.length > 0 &&
          effect.value.every((value) => typeof value === 'string' && value.trim().length > 0))
      )
    ) {
      context.addIssue({ code: 'custom', message: 'Forbidden actions must name action kinds' });
    }
    if (
      effect.type === 'action_property_forbidden' &&
      !z.array(z.string().trim().min(1)).min(1).safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Forbidden action properties must name at least one property.',
      });
    }
    if (
      effect.type === 'on_support_effect' &&
      !supportStatusSchema.safeParse(effect.value).success
    ) {
      context.addIssue({ code: 'custom', message: 'Support effect must contain a valid status' });
    }
    if (effect.type === 'on_self_effect' && !supportStatusSchema.safeParse(effect.value).success) {
      context.addIssue({ code: 'custom', message: 'Self effect must contain a valid status' });
    }
    if (effect.type === 'on_self_effects' && !Array.isArray(effect.value)) {
      context.addIssue({ code: 'custom', message: 'Self effects must contain a status list' });
    }
    if (effect.type === 'on_target_effect' && !targetStatusSchema.safeParse(effect.value).success) {
      context.addIssue({ code: 'custom', message: 'Target effect must define a valid status.' });
    }
    if (
      effect.type === 'on_combat_start_effect' &&
      !(
        typeof effect.value === 'object' &&
        effect.value !== null &&
        combatStartEffectValueSchema.safeParse(effect.value).success
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Combat start effect must define a status target.',
      });
    }
    if (
      effect.type === 'resource_absorption' &&
      !(
        typeof effect.value === 'object' &&
        effect.value !== null &&
        z
          .object({
            resource: z.string().trim().min(1).optional(),
            amountPerDamage: z.number().finite().positive().default(1),
            status: supportStatusSchema.optional(),
          })
          .safeParse(effect.value).success
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Resource absorption may restore a resource and apply an optional status.',
      });
    }
    if (
      effect.type === 'forced_evasion' &&
      !(
        typeof effect.value === 'object' &&
        effect.value !== null &&
        forcedEvasionValueSchema.safeParse(effect.value).success
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Forced evasion must declare both status cost fields or neither.',
      });
    }
    if (effect.type === 'memorize_action' && effect.value !== true) {
      context.addIssue({
        code: 'custom',
        message: 'Action memory must be explicitly enabled.',
      });
    }
    if (
      effect.type === 'forced_critical' &&
      (typeof effect.value !== 'number' || !Number.isFinite(effect.value) || effect.value <= 1)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Forced criticals must declare a finite multiplier greater than one.',
      });
    }
    if (effect.type === 'revival_forbidden' && effect.value !== true) {
      context.addIssue({
        code: 'custom',
        message: 'Revival prevention must explicitly be enabled.',
      });
    }
    if (effect.type === 'despawn_on_hit' && effect.value !== true) {
      context.addIssue({
        code: 'custom',
        message: 'Despawn-on-hit reactions must explicitly be enabled.',
      });
    }
    if (
      effect.type === 'status_duration_refresh' &&
      !(
        typeof effect.value === 'object' &&
        effect.value !== null &&
        z
          .object({
            statusId: z.string().trim().min(1),
            counter: z.number().finite().positive(),
          })
          .safeParse(effect.value).success
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status duration refresh must name an active status and a positive duration.',
      });
    }
    if (
      effect.type === 'status_modify' &&
      !statusModifyValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status modification must name an active status and at least one valid change.',
      });
    }
    if (
      effect.type === 'status_remove' &&
      !statusRemoveValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status removal must name its owner or counterpart and a status ID.',
      });
    }
    if (effect.type === 'status_stack' && !statusStackValueSchema.safeParse(effect.value).success) {
      context.addIssue({
        code: 'custom',
        message: 'Status stacking must define a status, positive increment/cap, and source path.',
      });
    }
    if (
      effect.type === 'status_exchange' &&
      !statusExchangeValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status exchanges must consume a status and define at least one reward.',
      });
    }
    if (effect.type === 'execute_target' && effect.value !== true) {
      context.addIssue({
        code: 'custom',
        message: 'Target execution must be explicitly enabled.',
      });
    }
    if (
      effect.type === 'copy_status' &&
      effect.value !== true &&
      !copyStatusOptionsSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status copying must declare valid range, side scope, and recursion options.',
      });
    }
    if (effect.type === 'area_effect' && !areaEffectValueSchema.safeParse(effect.value).success) {
      context.addIssue({
        code: 'custom',
        message: 'Area effects need a range, target scope, and at least one status.',
      });
    }
    if (
      effect.type === 'nonlethal_target' &&
      !nonlethalTargetValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Nonlethal target rules must name a marked status and opening action count.',
      });
    }
    if (
      effect.type === 'nonlethal_attack' &&
      !nonlethalAttackValueSchema.safeParse(effect.value).success
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Nonlethal attack rules must declare whether lethal defense is allowed.',
      });
    }
    if (effect.type === 'provoke_source' && effect.value !== true) {
      context.addIssue({
        code: 'custom',
        message: 'Provocation reactions must explicitly record the successful attacker.',
      });
    }
    if (
      effect.type === 'banish_target' &&
      !(
        typeof effect.value === 'object' &&
        effect.value !== null &&
        z
          .object({
            destination: z.string().trim().min(1),
            durationMs: z.number().int().positive().safe(),
          })
          .safeParse(effect.value).success
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Target banishment must declare its destination and positive duration.',
      });
    }
  });

const tagRuleSchema = z
  .object({
    id: z.string().trim().min(1),
    event: z.string().trim().min(1),
    conditions: z.array(conditionSchema),
    anyConditions: z.array(conditionSchema).min(1).optional(),
    interactionId: z.string().trim().min(1),
    potency: z.number().finite().nonnegative(),
    priority: z.number().finite(),
    maxUsesPerCombat: z.number().int().positive().safe().optional(),
    minUsesPerCombat: z.number().int().nonnegative().safe().optional(),
    everyHits: z.number().int().positive().safe().optional(),
    requiresUsedRule: z.string().trim().min(1).optional(),
    cooldownTurns: z.number().int().positive().safe().optional(),
    onlyDuringCooldown: z.boolean().optional(),
    cooldownFromRule: z.string().trim().min(1).optional(),
    effect: tagEffectSchema,
  })
  .superRefine((rule, context) => {
    if (rule.effect.type === 'memorize_action' && rule.event !== 'attack.incoming') {
      context.addIssue({
        code: 'custom',
        message: 'Action memory must react to incoming attacks.',
      });
    }
    if (
      rule.event === 'attack.incoming' &&
      rule.effect.type !== 'memorize_action' &&
      rule.effect.type !== 'on_self_effect' &&
      rule.effect.type !== 'on_self_effects'
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Incoming-attack reactions must remember actions or apply self statuses.',
      });
    }
    if (
      rule.effect.type === 'status_remove' &&
      (rule.event === 'combat.start' || rule.event === 'environment.tick') &&
      (rule.effect.value as { target?: string }).target !== 'owner'
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Combat-start and environment status removal must target the event owner.',
      });
    }
    if (
      rule.onlyDuringCooldown &&
      (rule.cooldownTurns === undefined || rule.cooldownFromRule === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Cooldown-only rules must declare cooldownTurns and cooldownFromRule.',
      });
    }
    if (rule.everyHits !== undefined && rule.event !== 'damage.dealt') {
      context.addIssue({
        code: 'custom',
        message: 'Hit cadence can only be used for damage.dealt rules',
      });
    }
    if (
      (rule.event === 'action.used' || rule.event === 'turn.end') &&
      rule.effect.type !== 'on_self_effect' &&
      rule.effect.type !== 'on_self_effects' &&
      rule.effect.type !== 'on_target_effect' &&
      rule.effect.type !== 'status_stack' &&
      rule.effect.type !== 'status_exchange' &&
      rule.effect.type !== 'status_remove' &&
      rule.effect.type !== 'area_effect'
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Turn-end and action-used reactions must use a supported status or area operation.',
      });
    }
    if (rule.event === 'combat.loss' && rule.effect.type !== 'status_stack') {
      context.addIssue({
        code: 'custom',
        message: 'Combat-loss reactions must use a source-tracked status stack.',
      });
    }
    if (rule.event === 'combat.victory' && rule.effect.type !== 'status_stack') {
      context.addIssue({
        code: 'custom',
        message: 'Combat-victory reactions must use a persistent status stack.',
      });
    }
    if (
      rule.event === 'combat.kill' &&
      rule.effect.type !== 'status_duration_refresh' &&
      rule.effect.type !== 'area_effect'
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Combat-kill reactions must refresh a status or apply a reusable area effect.',
      });
    }
    if (
      rule.effect.type === 'area_effect' &&
      rule.event !== 'environment.tick' &&
      rule.event !== 'action.used' &&
      rule.event !== 'damage.received' &&
      rule.event !== 'combat.kill'
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Area effects must run on environment.tick, action.used, damage.received, or combat.kill.',
      });
    }
    if (rule.effect.type === 'nonlethal_target' && rule.event !== 'attack.outgoing') {
      context.addIssue({
        code: 'custom',
        message: 'Nonlethal target rules must run on attack.outgoing.',
      });
    }
    if (rule.effect.type === 'nonlethal_attack' && rule.event !== 'attack.outgoing') {
      context.addIssue({
        code: 'custom',
        message: 'Nonlethal attack rules must run on attack.outgoing.',
      });
    }
    if (
      rule.effect.type === 'status_exchange' &&
      ![
        'damage.dealt',
        'damage.received',
        'action.used',
        'attack.outgoing',
        'attack.missed',
        'attack.evaded',
        'attack.blocked',
        'attack.defended',
      ].includes(rule.event)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Status exchanges need a supported combat event.',
      });
    }
  });

const enemyTagSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]+:[a-zA-Z0-9._/-]+$/),
  category: z.enum(['nature', 'anatomy', 'affinity', 'movement', 'behavior']),
  name: z.string().trim().min(1),
  description: z.string(),
  origin: z.string().trim().min(1),
  activationConditions: z.array(z.string()),
  eventsObserved: z.array(z.string()),
  modifiers: z.array(tagRuleSchema),
  interactions: z.array(
    z.object({ id: z.string().trim().min(1), counterplay: z.string().trim().min(1) }),
  ),
  requirements: z.array(z.string()),
  properties: z.array(z.string()),
});

export type TagCondition = z.infer<typeof conditionSchema>;
export type TagRule = z.infer<typeof tagRuleSchema>;
export type EnemyTagDefinition = z.infer<typeof enemyTagSchema>;
export type TagEffect = TagRule['effect'] & {
  tagId: string;
  ruleId: string;
  event: string;
  interactionId: string;
  potency: number;
  priority: number;
  origin: string;
  maxUsesPerCombat?: number;
  minUsesPerCombat?: number;
  requiresUsedRule?: string;
  cooldownTurns?: number;
  onlyDuringCooldown?: boolean;
  cooldownFromRule?: string;
  everyHits?: number;
};
export type AreaEffectConfiguration = z.infer<typeof areaEffectValueSchema>;

export const BASE_ENEMY_TAGS: unknown[] = baseTagData;

export function loadTagRegistry(input: unknown[]): EnemyTagDefinition[] {
  const tags: EnemyTagDefinition[] = [];
  const ids = new Set<string>();
  for (const candidate of input) {
    const parsed = enemyTagSchema.safeParse(candidate);
    if (!parsed.success) {
      const id =
        typeof candidate === 'object' && candidate !== null && 'id' in candidate
          ? String(candidate.id)
          : '<unknown>';
      const hasNamespace = id.includes(':');
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'tag'}: ${issue.message}`)
        .join('; ');
      throw new Error(
        hasNamespace
          ? `Invalid enemy tag rule or definition: ${id} (${details})`
          : `Enemy tag id must include a namespace: ${id} (${details})`,
      );
    }
    const tag = parsed.data;
    if (ids.has(tag.id)) {
      throw new Error(`Duplicate enemy tag id: ${tag.id}`);
    }
    ids.add(tag.id);
    tags.push(tag);
  }
  for (const tag of tags) {
    for (const rule of tag.modifiers) {
      if (rule.effect.type !== 'targeting_modifier' || typeof rule.effect.value !== 'object') {
        continue;
      }
      const targetPriority = (rule.effect.value as { targetTagPriority?: { tags?: string[] } })
        .targetTagPriority;
      for (const targetTag of targetPriority?.tags ?? []) {
        if (!ids.has(targetTag)) {
          throw new Error(`Unknown target priority tag: ${targetTag} (${tag.id}/${rule.id})`);
        }
      }
    }
  }
  return tags.sort((left, right) => left.id.localeCompare(right.id));
}

const registry = loadTagRegistry(BASE_ENEMY_TAGS);
const definitionsById = new Map(registry.map((tag) => [tag.id, tag]));

function readPath(context: unknown, path: string): unknown {
  let current: unknown = context;
  for (const segment of path.split('.')) {
    if (Array.isArray(current)) {
      current = current.find(
        (entry) =>
          typeof entry === 'object' &&
          entry !== null &&
          'id' in entry &&
          (entry as { id: unknown }).id === segment,
      );
      continue;
    }
    if (typeof current !== 'object' || current === null || !(segment in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function hasNonNuloEnergy(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entity = value as Record<string, unknown>;
  const energyPath = entity.energyPath;
  if (typeof energyPath === 'string') {
    const normalizedPath = energyPath.toLowerCase();
    if (NULO_RESOURCE_IDS.has(normalizedPath)) return false;
    if (!['', 'unaffiliated', 'sem-afinidade'].includes(normalizedPath)) return true;
  }
  const energyPower = entity.energyPower;
  if (typeof energyPower === 'number' && Number.isFinite(energyPower) && energyPower > 0) {
    return true;
  }
  const reserves = entity.energy;
  if (typeof reserves !== 'object' || reserves === null || Array.isArray(reserves)) return false;
  return Object.entries(reserves).some(([resource, amount]) => {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return false;
    return !NULO_RESOURCE_IDS.has(resource.toLowerCase());
  });
}

export function matchesStatusModifier(
  modifiers: unknown,
  descriptor: unknown,
  context: unknown,
): boolean {
  if (!Array.isArray(modifiers) || typeof descriptor !== 'object' || descriptor === null) {
    return false;
  }
  const requested = descriptor as { target?: unknown; attribute?: unknown; direction?: unknown };
  if (
    typeof requested.target !== 'string' ||
    (requested.attribute !== undefined && typeof requested.attribute !== 'string') ||
    (requested.direction !== 'increase' && requested.direction !== 'decrease')
  ) {
    return false;
  }
  const actors = ['defender', 'target', 'actor', 'source'].map((path) => readPath(context, path));
  return modifiers.some((candidate) => {
    if (typeof candidate !== 'object' || candidate === null) return false;
    const modifier = candidate as Record<string, unknown>;
    if (modifier.target !== requested.target) return false;
    if (requested.attribute !== undefined) {
      const staticAttribute = modifier.attribute;
      const dynamicAttribute =
        typeof modifier.attributePath === 'string'
          ? actors
              .map((actor) => readPath(actor, modifier.attributePath as string))
              .find((value) => value !== undefined)
          : undefined;
      if (staticAttribute !== requested.attribute && dynamicAttribute !== requested.attribute) {
        return false;
      }
    }
    const dynamicValue =
      typeof modifier.valuePerPotencyPath === 'string'
        ? actors
            .map((actor) => readPath(actor, modifier.valuePerPotencyPath as string))
            .find((value) => typeof value === 'number')
        : undefined;
    const values = Array.isArray(modifier.valueByPotency)
      ? modifier.valueByPotency
      : [typeof modifier.valuePerPotency === 'number' ? modifier.valuePerPotency : dynamicValue];
    const directValues = Array.isArray(modifier.valueByPotency);
    const decreasesSpeed = modifier.target === 'action_interval';
    const direction = requested.direction === 'increase' ? 1 : -1;
    return values.some((value) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return false;
      const threshold = modifier.mode === 'multiply' && directValues ? 1 : 0;
      const changeSign = Math.sign(value - threshold) * (decreasesSpeed ? -1 : 1);
      const sign = changeSign;
      return sign === direction;
    });
  });
}

function matchesCondition(condition: TagCondition, context: unknown): boolean {
  const actual = readPath(context, condition.path);
  switch (condition.op) {
    case 'eq':
      return actual === condition.value;
    case 'eq_any':
      return Array.isArray(condition.value) && condition.value.includes(actual);
    case 'neq':
      return actual !== condition.value;
    case 'eq_field':
      return actual === readPath(context, String(condition.value ?? ''));
    case 'neq_field':
      return actual !== readPath(context, String(condition.value ?? ''));
    case 'includes':
      return Array.isArray(actual) && actual.includes(condition.value);
    case 'includes_field':
      return Array.isArray(actual) && actual.includes(readPath(context, String(condition.value)));
    case 'includes_id':
      return (
        Array.isArray(actual) &&
        actual.some(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            'id' in entry &&
            (entry as { id: unknown }).id === condition.value,
        )
      );
    case 'has_equipment_property':
      return (
        Array.isArray(actual) &&
        actual.some(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            'properties' in entry &&
            Array.isArray((entry as { properties?: unknown }).properties) &&
            (entry as { properties: unknown[] }).properties.includes(condition.value),
        )
      );
    case 'has_status_modifier':
      return matchesStatusModifier(actual, condition.value, context);
    case 'not_includes':
      return !Array.isArray(actual) || !actual.includes(condition.value);
    case 'not_includes_field':
      return !Array.isArray(actual) || !actual.includes(readPath(context, String(condition.value)));
    case 'includes_any':
      return (
        Array.isArray(actual) &&
        Array.isArray(condition.value) &&
        condition.value.some((value) => actual.includes(value))
      );
    case 'has_non_nulo_energy':
      return hasNonNuloEnergy(actual);
    case 'not_includes_any':
      return (
        !Array.isArray(actual) ||
        !Array.isArray(condition.value) ||
        !condition.value.some((value) => actual.includes(value))
      );
    case 'not_includes_id':
      return (
        !Array.isArray(actual) ||
        !actual.some(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            'id' in entry &&
            (entry as { id: unknown }).id === condition.value,
        )
      );
    case 'truthy':
      return Boolean(actual);
    case 'not_truthy':
      return !actual;
    case 'lte':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual <= condition.value
      );
    case 'gte':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual >= condition.value
      );
    case 'gt':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual > condition.value
      );
    case 'lt':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual < condition.value
      );
    case 'lte_field': {
      const expected = readPath(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual <= expected + (condition.offset ?? 0)
      );
    }
    case 'gte_field': {
      const expected = readPath(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual >= expected + (condition.offset ?? 0)
      );
    }
    case 'gt_field': {
      const expected = readPath(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual > expected + (condition.offset ?? 0)
      );
    }
    case 'gt_ratio_field': {
      const expected = readPath(context, condition.value as string);
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        condition.ratio !== undefined &&
        actual > expected * condition.ratio + (condition.offset ?? 0)
      );
    }
    case 'lt_field': {
      const expected = readPath(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual < expected + (condition.offset ?? 0)
      );
    }
  }
}

function isPreferred(candidate: TagEffect, current: TagEffect): boolean {
  if (candidate.potency !== current.potency) {
    return candidate.potency > current.potency;
  }
  if (candidate.priority !== current.priority) {
    return candidate.priority > current.priority;
  }
  return `${candidate.tagId}/${candidate.ruleId}` < `${current.tagId}/${current.ruleId}`;
}

export function evaluateTagEffects(
  tagIds: string[],
  event: string,
  context: unknown,
  tagRegistry: EnemyTagDefinition[] = registry,
): TagEffect[] {
  const available =
    tagRegistry === registry ? definitionsById : new Map(tagRegistry.map((tag) => [tag.id, tag]));
  const selected = new Map<string, TagEffect>();
  for (const tagId of [...new Set(tagIds)].sort()) {
    const tag = available.get(tagId);
    if (!tag) {
      throw new Error(`Unknown enemy tag: ${tagId}`);
    }
    for (const rule of tag.modifiers) {
      const disabledInteractions =
        readPath(context, 'tagOwner.disabledInteractionIds') ??
        readPath(context, 'actor.disabledInteractionIds');
      if (
        rule.event !== event ||
        (Array.isArray(disabledInteractions) &&
          disabledInteractions.includes(rule.interactionId)) ||
        !rule.conditions.every((condition) => matchesCondition(condition, context)) ||
        (rule.anyConditions !== undefined &&
          !rule.anyConditions.some((condition) => matchesCondition(condition, context)))
      ) {
        continue;
      }
      const effect: TagEffect = {
        ...rule.effect,
        tagId,
        ruleId: rule.id,
        event,
        interactionId: rule.interactionId,
        potency: rule.potency,
        priority: rule.priority,
        origin: tag.origin,
        maxUsesPerCombat: rule.maxUsesPerCombat,
        minUsesPerCombat: rule.minUsesPerCombat,
        requiresUsedRule: rule.requiresUsedRule,
        cooldownTurns: rule.cooldownTurns,
        onlyDuringCooldown: rule.onlyDuringCooldown,
        cooldownFromRule: rule.cooldownFromRule,
        everyHits: rule.everyHits,
      };
      const current = selected.get(rule.interactionId);
      if (!current || isPreferred(effect, current)) {
        selected.set(rule.interactionId, effect);
      }
    }
  }
  return [...selected.values()].sort(
    (left, right) =>
      left.priority - right.priority || left.interactionId.localeCompare(right.interactionId),
  );
}
