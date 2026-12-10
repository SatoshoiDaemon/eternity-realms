import type {
  CharacterGenderIdentity,
  EnergyActionRestrictions,
  FeralSocialMode,
} from '../domain/types';

export type DamageChannel = 'physical' | 'magical' | 'true';
export type PhysicalDamageSubtype = 'cutting' | 'piercing' | 'crushing' | 'other';
export type CombatSide = 'party' | 'enemy' | string;

export interface CombatAttributes {
  vigor: number;
  resistance: number;
  speed: number;
  dexterity: number;
  precision: number;
  strength: number;
  [key: string]: number;
}

export interface CombatOrigin {
  kind: 'weapon' | 'ability' | 'item' | 'class' | 'race' | 'effect' | 'node' | 'mod';
  id: string;
}

export type StatusMechanicTrigger = 'turn_end' | 'action_start';

export type StatusMechanicOperation =
  | {
      trigger: StatusMechanicTrigger;
      operation: 'damage';
      formula:
        | 'potency'
        | 'potency_per_elapsed_turn'
        | 'max_hp_percent_per_potency'
        | 'max_hp_percent_per_potency_per_elapsed_turn'
        | 'max_hp_percent_per_nearby_status';
      actionKinds?: CombatActionKind[];
      percentage?: number;
      amountPerPotency?: number;
      channel: DamageChannel;
      nearbyStatusId?: string;
      maxNearby?: number;
      requiresResourceCost?: boolean;
    }
  | {
      trigger: 'turn_end';
      operation: 'resource_drain';
      resource: 'all';
      fractionPerPotency: number;
    }
  | {
      trigger: 'turn_end';
      operation: 'heal';
      maxHpPercentPerPotency: number;
    }
  | {
      trigger: StatusMechanicTrigger;
      operation: 'resource_restore';
      resource: string;
      amountPerPotency: number;
    }
  | {
      trigger: StatusMechanicTrigger;
      operation: 'resource_transfer';
      from: 'self' | 'source';
      to: 'self' | 'source';
      fromResource: string;
      toResource: string;
      amountPerPotency: number;
    }
  | {
      trigger: StatusMechanicTrigger;
      operation: 'status_consume';
      statusId: string;
      amount: number;
      removeSelfWhenInsufficient: boolean;
      removeStatusIds?: string[];
      removeSourceId?: string;
    }
  | {
      trigger: 'turn_end';
      operation: 'status_dependency';
      stateKey: string;
      requiredStatuses: Array<{
        statusId: string;
        minimumPotency: number;
        consume: number;
      }>;
      missingTurnsBeforePenalty: number;
      penaltyStatus: AppliedCombatEffect;
      recoveryCategories: string[];
      recoveryExcludedStatusIds?: string[];
    }
  | {
      trigger: 'turn_end';
      operation: 'form_idle_termination';
      stateKey: string;
      formId: string;
      missedTurnsBeforeEnd: number;
      fallbackForm: {
        attributeBonuses?: Record<string, number>;
        attributeMultipliers?: Record<string, number>;
        hpMultiplier?: number;
        tenacityMultiplier?: number;
      };
      penaltyStatus: AppliedCombatEffect;
    }
  | {
      trigger: 'turn_end';
      operation: 'source_idle_stack';
      stateKey: string;
      amountPerTrigger: number;
    }
  | {
      trigger: StatusMechanicTrigger;
      operation: 'status_remove';
      statusId: string;
    }
  | {
      trigger: StatusMechanicTrigger;
      operation: 'status_apply';
      target: 'self' | 'source';
      status: AppliedCombatEffect;
      potencyPerPotency?: number;
    }
  | {
      trigger: StatusMechanicTrigger;
      operation: 'decay';
      potency?: {
        mode: 'subtract' | 'multiply' | 'divide';
        amount: number;
        rounding?: 'floor' | 'ceil';
      };
      counter?: { mode: 'subtract' | 'half'; amount?: number };
    }
  | {
      trigger: 'on_apply';
      operation: 'transform_actor';
      speciesId?: string;
      side: 'source' | 'unchanged';
      tags?: string[];
      replaceTags?: boolean;
      heightMeters?: number;
      restoreOnExpire?: boolean;
    }
  | {
      trigger: 'on_apply';
      operation: 'grant_guarantees';
      target: 'self' | 'source';
      guarantee: 'hits' | 'semiHits' | 'evasions';
      attribute: string;
      amountPerAttribute: number;
    };

export interface CombatStatusDefinition {
  id: string;
  payload?: {
    system?: string;
    mechanics?: CombatStatusMechanics;
    [key: string]: unknown;
  };
}

export interface CombatStatusModifier {
  target:
    | 'attribute'
    | 'evasion'
    | 'accuracy'
    | 'outgoing_damage'
    | 'incoming_damage'
    | 'healing_done'
    | 'healing_received'
    | 'action_interval'
    | 'resource_cost'
    | 'tenacity_damage'
    | 'critical_chance'
    | 'critical_damage'
    | 'resistance_penetration'
    | 'offensive_attribute'
    | 'shield_strength'
    | 'positive_status_potency'
    | 'negative_status_potency';
  attribute?: string;
  /** Resolve the attribute name or modifier magnitude from the actor at runtime. */
  attributePath?: string;
  valuePerPotencyPath?: string;
  /** Apply only when all listed action properties are present in the current context. */
  requiredActionProperties?: string[];
  channel?: DamageChannel;
  mode: 'add' | 'multiply';
  valuePerPotency?: number;
  /** Direct modifier value indexed by integer status potency (last entry repeats). */
  valueByPotency?: number[];
  everyPotency?: number;
  onlyAgainstSource?: boolean;
}

export interface CombatStatusActionRules {
  blockedKinds?: CombatActionKind[];
  exemptProperties?: string[];
  blockEnergyActions?: boolean;
  blockMovement?: boolean;
  noActions?: boolean;
  forceTargetSource?: boolean;
  forbidTargetSource?: boolean;
  failActions?: boolean;
  failActionKinds?: CombatActionKind[];
  consumePotencyOnFailure?: number;
  consumeOnAttack?: boolean;
  grantsForProperties?: string[];
  consumePotencyForProperties?: Record<string, number>;
  keepUntilConsumed?: boolean;
}

export interface CombatStatusMechanics {
  durationUnit?: 'seconds' | 'turns';
  tags?: string[];
  maxPotency?: number;
  maxDuration?: number;
  modifiers?: CombatStatusModifier[];
  actionRules?: CombatStatusActionRules;
  /** Remove this source-bound status and restore its transformation if its source dies. */
  releaseWhenSourceDead?: boolean;
  shieldPerPotency?: number;
  operations: StatusMechanicOperation[];
}

export interface DamageModifier {
  id: string;
  interactionId?: string;
  operation: 'add' | 'multiply';
  value: number;
  potency: number;
  origin: CombatOrigin;
}

export interface CombatDamage {
  amount: number;
  channel: DamageChannel;
  subtype?: PhysicalDamageSubtype;
  element?: string;
  /** Additional elements carried by a combined attack alongside the legacy primary element. */
  elements?: string[];
  /** Include the acting character's primary selected Mana affinity in the damage elements. */
  includePrimaryAffinity?: boolean;
  /** Use this fraction of the target's maximum HP as the pre-modifier damage amount. */
  targetMaxHpFraction?: number;
  properties: string[];
  origin: CombatOrigin;
  modifiers?: DamageModifier[];
  /** Select a damage multiplier by the actor's energy path, with `*` as the fallback. */
  energyPathMultipliers?: Record<string, number>;
  attributeScaling?: { attribute: string; perPoint: number; baseValue: number };
}

export interface CombatSummonSpec {
  id: string;
  name: string;
  speciesId: string;
  tags: string[];
  inheritActor?: {
    identity?: boolean;
    tags?: boolean;
    attributes?: { multiplier: number };
  };
  attributes: CombatAttributes;
  hp: { current: number; maximum: number };
  tenacity: { current: number; maximum: number };
  massKg?: number;
  energy: Record<string, number>;
  energyCapacity?: Record<string, number>;
  mastery?: Record<string, number>;
  energyPath?: string;
  energyPower?: number;
  damage: CombatDamage;
  intervalMs: number;
  accuracy: number;
  mitigation: { physical: number; magical: number };
  positionOffset: { x: number; y: number };
  heightMeters?: number;
}

export interface CombatMountSpec {
  id: string;
  name: string;
  speciesId: string;
  tags: string[];
  /** Tags granted to the rider for as long as this combat mount is active. */
  riderTags: string[];
  /** Multiplier applied to the rider's effective Speed while mounted. */
  speedMultiplier: number;
}

export interface CombatMountState extends CombatMountSpec {
  /** Effective Speed of the summoned mount, recomputed when the rider's Speed changes. */
  speed: number;
}

export interface AppliedCombatEffect {
  id: string;
  category: string;
  potency?: number;
  counter?: number;
  source?: CombatOrigin;
  damageMultiplier?: number;
  damageChannel?: DamageChannel;
  expiresAt?: number;
  /** Absolute world-clock expiry for effects that outlive a single combat. */
  expiresAtWorldTime?: number;
  tickDamage?: {
    amount: number;
    channel: DamageChannel;
    subtype?: PhysicalDamageSubtype;
    element?: string;
    properties?: string[];
  };
  tickIntervalMs?: number;
  nextTickAt?: number;
  sourceActorId?: string;
  mechanics?: CombatStatusMechanics;
  elapsedTurns?: number;
  persistent?: boolean;
  /** Per-operation runtime counters used by reusable stateful status mechanics. */
  mechanicCounters?: Record<string, number>;
  /** Removed automatically when the current combat resolves. */
  combatOnly?: boolean;
  /** Per-opponent portions of an explicitly stackable status. */
  sourcePotencies?: Record<string, number>;
  /** Potency from applications that do not belong to a tracked opponent. */
  untrackedPotency?: number;
  actorRestore?: {
    side: CombatSide;
    speciesId: string;
    tags: string[];
    heightMeters?: number | null;
  };
  shieldRemaining?: number;
  skipTurnAtActionCount?: number;
}

export interface ResourceCost {
  resource: string;
  amount: number;
}

export type CombatActionKind =
  | 'attack'
  | 'magic'
  | 'ranged'
  | 'area'
  | 'heal'
  | 'guard'
  | 'move'
  | 'summon'
  | 'mount'
  | 'support'
  | 'intercept'
  | 'combo';

export interface CombatAction {
  id: string;
  /** Optional racial or system power group that can be suppressed as one capability. */
  powerId?: string;
  name: string;
  /** Player-facing explanation of an automatic/content-defined action. */
  description?: string;
  /** Declarative player-authored fields saved under Character.extensions. */
  authoring?: {
    extensionKey: string;
    uniquePerCharacter?: boolean;
    fields: Array<{
      property: 'name' | 'description' | 'damage.amount' | 'damage.channel' | 'damage.element';
      input: 'text' | 'textarea' | 'number' | 'select';
      label: string;
      defaultValue?: string | number;
      required?: boolean;
      options?: Array<{ value: string; label: string }>;
    }>;
  };
  origin?: CombatOrigin;
  kind: CombatActionKind;
  target: 'enemy' | 'ally' | 'self' | 'lowest_enemy_hp' | 'lowest_ally_hp';
  intervalMs: number;
  accuracy: number;
  /** Optional limit shared across all targets for the current combat. */
  maxUsesPerCombat?: number;
  maxUsesPerTarget?: number;
  /** Minimum world time between this action's uses; other actions remain available meanwhile. */
  cooldownMs?: number;
  /** Optional content unlock level, evaluated against the acting character. */
  requiredLevel?: number;
  requirements?: CombatPolicyCondition[];
  /** At least one condition must match when this target gate is declared. */
  requirementsAny?: CombatPolicyCondition[];
  /** Reuses the actor's primary/default attack profile while keeping this action's effects and costs. */
  inheritBasicAttack?: boolean;
  /** Adds `${path}:${damage.element}` mastery when the acting character follows that energy path. */
  masteryFromElementPath?: string;
  damage?: CombatDamage;
  summon?: CombatSummonSpec;
  mount?: CombatMountSpec;
  healing?: number;
  cost?: ResourceCost;
  /** Consumable status potency required and spent when this action activates. */
  statusCost?: { statusId: string; amount: number };
  effects?: AppliedCombatEffect[];
  removeEffects?: string[];
  removeEffectCategories?: string[];
  properties?: string[];
  /** Temporary combat-wide changes to environmental timing or movement rules. */
  environmentChanges?: Array<{
    property: 'actionIntervalMultiplier' | 'movementDistanceMultiplier';
    multiplier: number;
  }>;
  movement?: {
    kind: 'advance' | 'retreat' | 'push' | 'pull' | 'burrow' | 'emerge' | 'teleport' | 'swap';
    distance: number;
  };
}

export interface CombatPolicyCondition {
  path: string;
  /** Optional additive threshold for numeric comparisons against another field. */
  offset?: number;
  operator:
    | 'eq'
    | 'eq_any'
    | 'neq'
    | 'eq_field'
    | 'includes'
    | 'includes_field'
    | 'includes_id'
    | 'includes_category'
    | 'not_includes_id'
    | 'not_includes'
    | 'includes_any'
    | 'not_includes_any'
    | 'truthy'
    | 'not_truthy'
    | 'lt'
    | 'lte'
    | 'gt'
    | 'gte'
    | 'lt_field'
    | 'lte_field'
    | 'gt_field'
    | 'gte_field';
  value: number | string | boolean | string[];
}

export interface CombatPolicyRule {
  actionId: string;
  priority: number;
  conditions?: CombatPolicyCondition[];
}

export interface CombatPolicy {
  id: string;
  rules: CombatPolicyRule[];
}

export interface CombatActor {
  id: string;
  combatOrder?: 'default' | 'last';
  level?: number;
  name: string;
  /** Player identity is available to generic declarative action conditions. */
  genderIdentity?: CharacterGenderIdentity;
  speciesId: string;
  /** A private identity used by declarative true-name mechanics. */
  trueName?: string;
  /** Names this actor can pronounce, normalized for comparison. */
  knownTrueNames?: string[];
  /** Selected declarative racial form, available to action and tag conditions. */
  racialForm?: string;
  /** Before/after values used to undo a selected form during an active combat. */
  racialFormResetState?: {
    baseAttributes: Record<string, number>;
    appliedAttributes: Record<string, number>;
    baseHpMaximum: number;
    baseTenacityMaximum: number;
    appliedHpMaximum: number;
    appliedTenacityMaximum: number;
  };
  /** Player-selected values for declarative racial combat preferences. */
  racialPreferences?: Record<string, string>;
  /** The racial preference that selected this actor as a persistent combat carrier. */
  racialCarrierPreferenceId?: string;
  /** Character-selected region used by declarative location-bound racial effects. */
  racialAnchorRegionId?: string;
  tags: string[];
  side: CombatSide;
  /** A summoned traversal entity currently carrying this actor. */
  mount?: CombatMountState;
  attributes: CombatAttributes;
  hp: { current: number; maximum: number };
  tenacity: { current: number; maximum: number };
  massKg?: number;
  /** Height used by declarative transformations, targeting conditions and activity rules. */
  heightMeters?: number;
  energy: Record<string, number>;
  energyCapacity?: Record<string, number>;
  mastery?: Record<string, number>;
  energyPath?: string;
  /** Content-declared restrictions inherited from the actor's selected energy stage. */
  energyActionRestrictions?: EnergyActionRestrictions;
  energyPower?: number;
  /** Optional observer-facing energy estimate; it never changes the actor's actual energy power. */
  perceivedEnergyPower?: number;
  /** Declarative racial interactions temporarily disabled by a persistent need. */
  disabledInteractionIds?: string[];
  /** Optional player-authored Feral animal group and companion behavior. */
  feralAnimalGroup?: string;
  feralSocialMode?: FeralSocialMode;
  feralIntimateCompanionIds?: string[];
  /** Actor-backed values used by universal status modifiers for Animal Side effects. */
  feralBodyAttribute?: string;
  feralBodyBonus?: number;
  /** Maximum attack speed ratio this actor can perceive; perception does not evade attacks. */
  perceptionSpeedMultiplier?: number;
  statusImmunities?: string[];
  /** One-shot statuses applied by universal combat.start rules (for example saved racial consequences). */
  combatStartEffects?: AppliedCombatEffect[];
  statusPersistenceIds?: string[];
  statusImmunityCategories?: string[];
  statusImmunityExemptions?: string[];
  statusPotencyMultipliers?: Record<string, number>;
  statusPotencyCaps?: Record<string, number>;
  statusDurationCaps?: Record<string, number>;
  statusDurationMultipliers?: Record<string, number>;
  statusCategoryPotencyMultipliers?: Record<string, number>;
  statusCategoryDurationMultipliers?: Record<string, number>;
  repeatStatusCategories?: string[];
  repeatStatusPotencyMultiplier?: number;
  repeatStatusDurationMultiplier?: number;
  statusApplicationCounts?: Record<string, number>;
  statusBaseBars?: { hpMaximum: number; tenacityMaximum: number };
  tagUseCounts?: Record<string, number>;
  tagUseAtActionCounts?: Record<string, number>;
  tagHitCounts?: Record<string, number>;
  actionUseCounts?: Record<string, number>;
  /** World-time deadlines for declarative action cooldowns. */
  actionCooldowns?: Record<string, number>;
  resourceCostMultiplier?: number;
  elementalCostMultipliers?: Record<string, number>;
  blockRegeneration?: boolean;
  equipment: Array<{ id: string; properties?: string[] }>;
  actions: CombatAction[];
  effects: AppliedCombatEffect[];
  policy: CombatPolicy;
  actionPriority: string[];
  mitigation: { physical: number; magical: number };
  /** Universal multiplicative mitigation, including true damage. */
  damageReduction?: number;
  /** Multiplier for directly applied Mana/Aura effects, such as Celestial Restriction. */
  directEnergyEffectMultiplier?: number;
  evasion?: { chance: number; guaranteed: number };
  guarantees?: { hits: number; semiHits: number; evasions: number };
  position: { x: number; y: number };
  affinityElement?: string;
  /** All selected elemental affinities; affinityElement remains the primary legacy field. */
  affinityElements?: string[];
  /** The racial element chosen by this entity, independent of Mana affinities. */
  racialElement?: string;
  movementState?: string;
  lastDamageChannel?: DamageChannel;
  /** Actors that have successfully provoked this actor during the current combat. */
  provokedBy?: string[];
  /** Actors that harmed any member on this side, granting defensive lethal permission. */
  hostileAggressorIds?: string[];
  /** Most recent selected target, used by declarative ally-focus coordination. */
  lastTargetId?: string;
  /** Targets retained by declarative nonlethal windows until their opening action expires. */
  nonlethalTargets?: Record<string, string>;
  actionsTaken?: number;
  /** Number of damaging action attempts made, including misses and blocked attacks. */
  attacksTaken?: number;
  /** Number of successful hits landed by damaging actions. */
  successfulHits?: number;
  /** Attack action IDs this actor has observed during the current combat. */
  rememberedActionIds?: string[];
  revealed?: boolean;
  summonCount?: number;
  summonedBy?: string;
  summonedByActionId?: string;
  /** Flat HP restored on each resolved actor turn by a persistent regeneration source. */
  regenerationPerAction?: number;
  /** The soul anchor can prevent one lethal event; its use permanently breaks it. */
  soulAnchorAvailable?: boolean;
  soulAnchorUsed?: boolean;
  /** Number of remaining automatic resurrections this actor has in this combat. */
  revivalCharges?: number;
  /** A lethal hit only spends a charge while HP is above this fraction. */
  revivalThresholdRatio?: number;
  /** Declarative statuses applied when a racial revival spends the final charge. */
  revivalExhaustionEffects?: AppliedCombatEffect[];
  /** World-clock expiry for a target removed from future encounters by banishment. */
  banishedAt?: number;
  banishedUntil?: number;
  banishmentDestination?: string;
  state: 'ready' | 'alive' | 'dead' | 'banished';
  nextEventAt: number;
  lootTableId?: string;
}

export interface CombatResourceChange {
  actorId: string;
  resource: string;
  before: number;
  after: number;
}

export interface CombatLogEntry {
  id: string;
  timeMs: number;
  kind: 'attack' | 'heal' | 'summon' | 'action_skipped' | 'death';
  actorId: string;
  targetId?: string;
  actionId?: string;
  hit: boolean;
  evaded: boolean;
  /** The target recognized an attack within its configured perception speed multiplier. */
  perceived?: boolean;
  /** True when attack properties or an active combat multiplier mark damage as effective. */
  effectiveDamage?: boolean;
  /** Combat strength estimated by an observer's declarative sensory mechanic. */
  sensedStrengthEstimate?: number;
  blocked: boolean;
  damageInitial: number;
  damageFinal: number;
  modifiers: Array<{ id: string; source: string; stage: string; value: number }>;
  tagInteractions: Array<{ tagId: string; ruleId: string; interactionId: string; reason: string }>;
  hpChange?: { before: number; after: number };
  actorHpChange?: { before: number; after: number };
  tenacityChange?: { before: number; after: number };
  resourceChanges: CombatResourceChange[];
  effectsApplied: string[];
  killed: boolean;
  message: string;
}

export interface CombatEnvironment {
  type?: string;
  condition?: string;
  /** Region where this combat takes place, inherited from its activity or expedition. */
  regionId?: string;
  timeOfDay?: string;
  /** UTC hour when natural daylight begins; defaults to 06:00. */
  daylightStartHour?: number;
  /** UTC hour when natural daylight ends; defaults to 18:00. */
  nightfallHour?: number;
  hazard?: string;
  hazards?: string[];
  /** Multiplies action scheduling for entities exposed to the temporal environment. */
  actionIntervalMultiplier?: number;
  /** Multiplies movement distance for entities exposed to gravity or spatial distortion. */
  movementDistanceMultiplier?: number;
  /** Elemental properties of this environment, such as fire or water. */
  elements?: string[];
  elementOpposites?: Record<string, string[]>;
}

export interface CombatState {
  id: string;
  seed: number;
  rngState: number;
  nowMs: number;
  /** Epoch origin for effects that must persist across offline encounters. */
  worldTimeStartMs?: number;
  /** True when time of day is derived from world time rather than fixed by content. */
  deriveTimeOfDayFromWorld?: boolean;
  actors: CombatActor[];
  /** Optional content snapshot keeps mod-defined tag behaviors executable during offline resumption. */
  tagRegistry?: import('./tag-registry').EnemyTagDefinition[];
  /** Executable status definitions from the content-pack snapshot used by this combat. */
  statusRegistry?: CombatStatusDefinition[];
  /** Internal deterministic combat event context used by status applications. */
  resolvingActorId?: string;
  log: CombatLogEntry[];
  nextEventNumber: number;
  environment: CombatEnvironment;
  winner?: CombatSide;
}
