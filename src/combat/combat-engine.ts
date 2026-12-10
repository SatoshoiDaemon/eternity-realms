import {
  evaluateTagEffects,
  matchesStatusModifier,
  type AreaEffectConfiguration,
  type EnemyTagDefinition,
  type TagEffect,
} from './tag-registry';
import { CombatSummonSpecSchema } from './schema';
import coreEffects from '../../content/core/effects.json';
import type {
  AppliedCombatEffect,
  CombatAction,
  CombatActor,
  CombatDamage,
  CombatEnvironment,
  CombatLogEntry,
  CombatPolicyCondition,
  CombatSide,
  CombatStatusDefinition,
  CombatStatusMechanics,
  CombatStatusModifier,
  CombatState,
  DamageModifier,
  StatusMechanicOperation,
} from './types';

const REFERENCE_SPEED = 10;
const DEFAULT_INTERVAL_MS = 1_000;
const ZERO_SEED_STATE = 0x6d2b79f5;
const WORLD_DAY_MS = 86_400_000;
const WORLD_HOUR_MS = 3_600_000;
// JS safe integers are the only generic ceiling; content may declare a lower canonical limit.
const MAX_STATUS_VALUE = Number.MAX_SAFE_INTEGER;
const CORE_STATUS_REGISTRY = (coreEffects as unknown as CombatStatusDefinition[]).filter(
  (effect) => effect.payload?.system === 'status-effect',
);
function resolveStatusMechanics(
  effect: AppliedCombatEffect,
  statusRegistry: CombatStatusDefinition[],
) {
  return (
    effect.mechanics ??
    (effect.tickDamage
      ? undefined
      : statusRegistry.find((definition) => definition.id === effect.id)?.payload?.mechanics)
  );
}

function statusSourcePriority(effect: AppliedCombatEffect): number {
  switch (effect.source?.kind) {
    case 'item':
      return 4;
    case 'ability':
    case 'node':
    case 'mod':
      return 3;
    case 'class':
      return 2;
    case 'race':
      return 1;
    default:
      return 3;
  }
}

function sourcedStatus(
  effect: AppliedCombatEffect,
  fallback: AppliedCombatEffect['source'],
): AppliedCombatEffect {
  return { ...effect, source: effect.source ?? fallback };
}
type DamagingCombatAction = CombatAction & { damage: CombatDamage };
const ORIGIN_ORDER: Record<DamageModifier['origin']['kind'], number> = {
  item: 0,
  ability: 1,
  weapon: 1,
  node: 1,
  class: 2,
  race: 3,
  effect: 4,
  mod: 5,
};

function cloneActor(actor: CombatActor): CombatActor {
  return {
    ...actor,
    tags: [...actor.tags],
    mount: actor.mount && {
      ...actor.mount,
      tags: [...actor.mount.tags],
      riderTags: [...actor.mount.riderTags],
    },
    attributes: { ...actor.attributes },
    racialFormResetState: actor.racialFormResetState && {
      ...actor.racialFormResetState,
      baseAttributes: { ...actor.racialFormResetState.baseAttributes },
      appliedAttributes: { ...actor.racialFormResetState.appliedAttributes },
    },
    hp: { ...actor.hp },
    tenacity: { ...actor.tenacity },
    energy: { ...actor.energy },
    energyCapacity: actor.energyCapacity && { ...actor.energyCapacity },
    mastery: actor.mastery && { ...actor.mastery },
    statusImmunities: actor.statusImmunities && [...actor.statusImmunities],
    combatStartEffects: actor.combatStartEffects?.map((effect) => ({
      ...effect,
      source: effect.source && { ...effect.source },
      mechanics: effect.mechanics && structuredClone(effect.mechanics),
      mechanicCounters: effect.mechanicCounters && { ...effect.mechanicCounters },
      sourcePotencies: effect.sourcePotencies && { ...effect.sourcePotencies },
      tickDamage: effect.tickDamage && {
        ...effect.tickDamage,
        properties: effect.tickDamage.properties && [...effect.tickDamage.properties],
      },
    })),
    statusPersistenceIds: actor.statusPersistenceIds && [...actor.statusPersistenceIds],
    statusImmunityCategories: actor.statusImmunityCategories && [...actor.statusImmunityCategories],
    statusImmunityExemptions: actor.statusImmunityExemptions && [...actor.statusImmunityExemptions],
    statusPotencyMultipliers: actor.statusPotencyMultipliers && {
      ...actor.statusPotencyMultipliers,
    },
    statusDurationMultipliers: actor.statusDurationMultipliers && {
      ...actor.statusDurationMultipliers,
    },
    statusCategoryPotencyMultipliers: actor.statusCategoryPotencyMultipliers && {
      ...actor.statusCategoryPotencyMultipliers,
    },
    statusCategoryDurationMultipliers: actor.statusCategoryDurationMultipliers && {
      ...actor.statusCategoryDurationMultipliers,
    },
    repeatStatusCategories: actor.repeatStatusCategories && [...actor.repeatStatusCategories],
    statusApplicationCounts: actor.statusApplicationCounts && { ...actor.statusApplicationCounts },
    statusBaseBars: actor.statusBaseBars && { ...actor.statusBaseBars },
    tagUseCounts: actor.tagUseCounts && { ...actor.tagUseCounts },
    tagUseAtActionCounts: actor.tagUseAtActionCounts && { ...actor.tagUseAtActionCounts },
    tagHitCounts: actor.tagHitCounts && { ...actor.tagHitCounts },
    nonlethalTargets: actor.nonlethalTargets && { ...actor.nonlethalTargets },
    hostileAggressorIds: actor.hostileAggressorIds && [...actor.hostileAggressorIds],
    rememberedActionIds: actor.rememberedActionIds && [...actor.rememberedActionIds],
    actionUseCounts: actor.actionUseCounts && { ...actor.actionUseCounts },
    actionCooldowns: actor.actionCooldowns && { ...actor.actionCooldowns },
    elementalCostMultipliers: actor.elementalCostMultipliers && {
      ...actor.elementalCostMultipliers,
    },
    equipment: actor.equipment.map((item) => ({
      ...item,
      properties: item.properties && [...item.properties],
    })),
    actions: actor.actions.map((action) => ({
      ...action,
      origin: action.origin && { ...action.origin },
      properties: action.properties && [...action.properties],
      requirements: action.requirements?.map((condition) => ({ ...condition })),
      requirementsAny: action.requirementsAny?.map((condition) => ({ ...condition })),
      damage: action.damage && {
        ...action.damage,
        properties: [...action.damage.properties],
        energyPathMultipliers: action.damage.energyPathMultipliers && {
          ...action.damage.energyPathMultipliers,
        },
        modifiers: action.damage.modifiers?.map((modifier) => ({
          ...modifier,
          origin: { ...modifier.origin },
        })),
        origin: { ...action.damage.origin },
      },
      summon: action.summon && structuredClone(action.summon),
      mount: action.mount && { ...action.mount, riderTags: [...action.mount.riderTags] },
      effects: action.effects?.map((effect) => ({
        ...effect,
        source: effect.source && { ...effect.source },
      })),
      removeEffects: action.removeEffects && [...action.removeEffects],
      movement: action.movement && { ...action.movement },
      cost: action.cost && { ...action.cost },
      statusCost: action.statusCost && { ...action.statusCost },
    })),
    effects: actor.effects.map((effect) => ({
      ...effect,
      source: effect.source && { ...effect.source },
      sourcePotencies: effect.sourcePotencies && { ...effect.sourcePotencies },
      mechanicCounters: effect.mechanicCounters && { ...effect.mechanicCounters },
      mechanics: effect.mechanics && structuredClone(effect.mechanics),
      tickDamage: effect.tickDamage && {
        ...effect.tickDamage,
        properties: effect.tickDamage.properties && [...effect.tickDamage.properties],
      },
    })),
    policy: {
      ...actor.policy,
      rules: actor.policy.rules.map((rule) => ({
        ...rule,
        conditions: rule.conditions?.map((condition) => ({ ...condition })),
      })),
    },
    actionPriority: [...actor.actionPriority],
    mitigation: { ...actor.mitigation },
    evasion: actor.evasion && { ...actor.evasion },
    guarantees: actor.guarantees && { ...actor.guarantees },
    position: { ...actor.position },
    affinityElements: actor.affinityElements && [...actor.affinityElements],
    provokedBy: actor.provokedBy && [...actor.provokedBy],
  };
}

function normalizeInitialStatusEffects(
  actor: CombatActor,
  statusRegistry: CombatStatusDefinition[],
  tagRegistry?: EnemyTagDefinition[],
): AppliedCombatEffect[] {
  const normalized = new Map<string, AppliedCombatEffect>();
  for (const effect of actor.effects) {
    const mechanics = resolveStatusMechanics(effect, statusRegistry);
    const maxPotency = Math.min(
      mechanics?.maxPotency ?? MAX_STATUS_VALUE,
      actor.statusPotencyCaps?.[effect.id] ?? MAX_STATUS_VALUE,
    );
    const potency = Math.min(
      maxPotency,
      effect.potency === undefined || effect.potency === 0 ? 1 : effect.potency,
    );
    const persistent =
      effect.persistent === true ||
      (actor.statusPersistenceIds ?? []).includes(effect.id) ||
      Boolean(
        tagRegistry?.length &&
        evaluateTagEffects(
          actor.tags,
          'status.incoming',
          { status: effect, actor, tagOwner: actor },
          tagRegistry,
        ).some((rule) => rule.type === 'status_persistence' && rule.value === effect.id),
      );
    const rawCounter = effect.counter ?? 1;
    const maxDuration = Math.min(
      mechanics?.maxDuration ?? MAX_STATUS_VALUE,
      actor.statusDurationCaps?.[effect.id] ?? MAX_STATUS_VALUE,
    );
    const counter = Math.min(maxDuration, rawCounter === 0 && !persistent ? 1 : rawCounter);
    const candidate: AppliedCombatEffect = {
      ...effect,
      potency,
      mechanics,
      shieldRemaining:
        effect.shieldRemaining ??
        (mechanics?.shieldPerPotency !== undefined
          ? Math.floor(mechanics.shieldPerPotency * potency)
          : undefined),
      persistent: Boolean(persistent),
      counter: persistent ? 0 : counter,
      expiresAt:
        persistent || mechanics?.durationUnit === 'turns'
          ? undefined
          : Math.min(effect.expiresAt ?? counter * 1_000, maxDuration * 1_000),
      nextTickAt:
        effect.tickDamage && effect.tickIntervalMs
          ? (effect.nextTickAt ?? effect.tickIntervalMs)
          : effect.nextTickAt,
    };
    reconcileStatusPotencySources(candidate);
    const current = normalized.get(effect.id);
    if (
      !current ||
      candidate.potency! > current.potency! ||
      (candidate.potency === current.potency &&
        statusSourcePriority(candidate) > statusSourcePriority(current))
    ) {
      normalized.set(effect.id, candidate);
    }
  }
  return [...normalized.values()];
}

function statusModifierUnits(
  effect: AppliedCombatEffect,
  modifier: CombatStatusModifier,
  sourceId?: string,
): number {
  const sourcePotency = modifier.onlyAgainstSource
    ? effect.sourcePotencies === undefined
      ? effect.potency!
      : effect.sourcePotencies[sourceId!]!
    : undefined;
  const potency =
    sourcePotency ?? (effect.potency === undefined || effect.potency === 0 ? 1 : effect.potency);
  return modifier.everyPotency ? Math.floor(potency / modifier.everyPotency) : potency;
}

function statusModifiedValue(
  actor: CombatActor,
  target: CombatStatusModifier['target'],
  initial: number,
  context: {
    attribute?: string;
    channel?: CombatDamage['channel'];
    opponent?: CombatActor;
    excludeStatusId?: string;
    actionProperties?: string[];
  } = {},
): number {
  return actor.effects.reduce((value, effect) => {
    if (effect.id === context.excludeStatusId) return value;
    let next = value;
    for (const modifier of effect.mechanics?.modifiers ?? []) {
      if (modifier.target !== target) continue;
      const modifierAttribute = modifier.attributePath
        ? pathValue(actor, modifier.attributePath)
        : modifier.attribute;
      if (target === 'attribute' && modifierAttribute !== context.attribute) continue;
      if (modifier.channel && modifier.channel !== context.channel) continue;
      if (
        modifier.onlyAgainstSource &&
        (context.opponent?.id === undefined ||
          (effect.sourcePotencies !== undefined
            ? effect.sourcePotencies[context.opponent.id] === undefined
            : context.opponent.id !== effect.sourceActorId))
      ) {
        continue;
      }
      if (
        modifier.requiredActionProperties?.some(
          (property) => !context.actionProperties?.includes(property),
        )
      ) {
        continue;
      }
      const valuePerPotency = modifier.valuePerPotencyPath
        ? pathValue(actor, modifier.valuePerPotencyPath)
        : modifier.valuePerPotency;
      if (modifier.valueByPotency?.length) {
        // Combat state creation and status application normalize omitted or zero potency to one.
        const potency = Math.max(1, Math.floor(effect.potency!));
        const valueAtPotency =
          modifier.valueByPotency[Math.min(potency - 1, modifier.valueByPotency.length - 1)];
        if (valueAtPotency === undefined) continue;
        next = modifier.mode === 'add' ? next + valueAtPotency : next * valueAtPotency;
        continue;
      }
      if (typeof valuePerPotency !== 'number' || !Number.isFinite(valuePerPotency)) continue;
      const delta = valuePerPotency * statusModifierUnits(effect, modifier, context.opponent?.id);
      next = modifier.mode === 'add' ? next + delta : next * (1 + delta);
    }
    return next;
  }, initial);
}

function effectiveAttribute(actor: CombatActor, attribute: string): number {
  const value =
    attribute === 'energyPower' ? (actor.energyPower ?? 0) : (actor.attributes[attribute] ?? 0);
  return Math.floor(statusModifiedValue(actor, 'attribute', value, { attribute }));
}

function reconcileStatusDerivedBars(actor: CombatActor): void {
  const hasDerivedAttributeEffect = actor.effects.some((effect) =>
    effect.mechanics?.modifiers?.some(
      (modifier) =>
        modifier.target === 'attribute' &&
        (modifier.attribute === 'vigor' || modifier.attribute === 'resistance'),
    ),
  );
  if (!actor.statusBaseBars && hasDerivedAttributeEffect) {
    actor.statusBaseBars = {
      hpMaximum: actor.hp.maximum,
      tenacityMaximum: actor.tenacity.maximum,
    };
  }
  if (!actor.statusBaseBars) return;
  const vigor = actor.attributes.vigor;
  const resistance = actor.attributes.resistance;
  const hpMaximum = Math.max(
    1,
    Math.floor(
      actor.statusBaseBars.hpMaximum * (vigor > 0 ? effectiveAttribute(actor, 'vigor') / vigor : 1),
    ),
  );
  const tenacityMaximum = Math.max(
    0,
    Math.floor(
      actor.statusBaseBars.tenacityMaximum *
        (resistance > 0 ? effectiveAttribute(actor, 'resistance') / resistance : 1),
    ),
  );
  if (hpMaximum !== actor.hp.maximum) {
    const ratio = actor.hp.current / actor.hp.maximum;
    actor.hp.maximum = hpMaximum;
    actor.hp.current = Math.min(hpMaximum, Math.floor(hpMaximum * ratio));
  }
  if (tenacityMaximum !== actor.tenacity.maximum) {
    const ratio = actor.tenacity.maximum > 0 ? actor.tenacity.current / actor.tenacity.maximum : 1;
    actor.tenacity.maximum = tenacityMaximum;
    actor.tenacity.current = Math.min(tenacityMaximum, Math.floor(tenacityMaximum * ratio));
  }
}

function statusActionRules(
  actor: CombatActor,
): NonNullable<CombatStatusMechanics['actionRules']>[] {
  return actor.effects.flatMap((effect) =>
    effect.mechanics?.actionRules ? [effect.mechanics.actionRules] : [],
  );
}

function actionBlockedByStatus(
  state: CombatState,
  actor: CombatActor,
  action: CombatAction,
): boolean {
  const properties = actionProperties(action);
  const energyRestrictions = actor.energyActionRestrictions;
  if (
    energyRestrictions &&
    !energyRestrictions.exemptProperties?.some((property) => properties.includes(property)) &&
    (properties.some((property) => energyRestrictions.forbiddenProperties?.includes(property)) ||
      (action.cost !== undefined &&
        energyRestrictions.forbiddenResources?.includes(action.cost.resource)) ||
      (action.statusCost !== undefined &&
        energyRestrictions.forbiddenResources?.includes(action.statusCost.statusId)))
  ) {
    return true;
  }
  if (
    properties.some((property) => property.startsWith('requires-')) &&
    properties.some(
      (property) =>
        property.startsWith('requires-') &&
        !actor.effects.some(
          (effect) => statusGrantCost(state, effect, property, action, actor) !== undefined,
        ),
    )
  ) {
    return true;
  }
  return statusActionRules(actor).some((rules) => {
    if (rules.noActions) return true;
    if (
      rules.blockEnergyActions &&
      (action.cost ||
        action.statusCost ||
        properties.some(
          (property) =>
            ['energy', 'mana', 'aura', 'chi', 'tribute', 'tribute-charge'].includes(property) ||
            property.startsWith('requires-charge') ||
            property.startsWith('tribute-'),
        ))
    )
      return true;
    if (rules.blockMovement && action.movement) return true;
    return Boolean(
      rules.blockedKinds?.includes(action.kind) &&
      !rules.exemptProperties?.some((property) => properties.includes(property)),
    );
  });
}

function tagEffectAvailable(actor: CombatActor, effect: TagEffect): boolean {
  const used = actor.tagUseCounts?.[effect.ruleId] ?? 0;
  if (effect.minUsesPerCombat !== undefined && used < effect.minUsesPerCombat) return false;
  if (effect.requiresUsedRule && (actor.tagUseCounts?.[effect.requiresUsedRule] ?? 0) < 1) {
    return false;
  }
  if (effect.maxUsesPerCombat !== undefined && used >= effect.maxUsesPerCombat) return false;
  const cooldownRuleId = effect.cooldownFromRule ?? effect.ruleId;
  const lastUsedAt = actor.tagUseAtActionCounts?.[cooldownRuleId];
  const turnsSinceUse =
    lastUsedAt === undefined ? undefined : (actor.actionsTaken ?? 0) - lastUsedAt;
  if (effect.onlyDuringCooldown) {
    return turnsSinceUse !== undefined && turnsSinceUse < effect.cooldownTurns!;
  }
  return (
    effect.cooldownTurns === undefined ||
    turnsSinceUse === undefined ||
    turnsSinceUse >= effect.cooldownTurns
  );
}

function onlyAvailableTagEffects(actor: CombatActor, effects: TagEffect[]): TagEffect[] {
  return effects.filter(
    (effect) => tagEffectAvailable(actor, effect) && tagEffectCostAvailable(actor, effect),
  );
}

function tagEffectCostAvailable(actor: CombatActor, effect: TagEffect): boolean {
  if (effect.type !== 'area_effect' || typeof effect.value !== 'object' || effect.value === null) {
    return true;
  }
  const cost = (effect.value as AreaEffectConfiguration).cost;
  if (!cost) return true;
  const status = actor.effects.find(({ id }) => id === cost.statusId);
  return Boolean(status && Math.max(1, status.potency ?? 1) >= cost.amount);
}

function recordTagEffectUse(actor: CombatActor, effect: TagEffect): void {
  actor.tagUseCounts = {
    ...(actor.tagUseCounts ?? {}),
    [effect.ruleId]: (actor.tagUseCounts?.[effect.ruleId] ?? 0) + 1,
  };
  actor.tagUseAtActionCounts = {
    ...(actor.tagUseAtActionCounts ?? {}),
    [effect.ruleId]: actor.actionsTaken ?? 0,
  };
}

function recordTagHit(actor: CombatActor, effect: TagEffect): boolean {
  if (effect.everyHits === undefined) return true;
  const count = (actor.tagHitCounts?.[effect.ruleId] ?? 0) + 1;
  actor.tagHitCounts = { ...(actor.tagHitCounts ?? {}), [effect.ruleId]: count };
  return count % effect.everyHits === 0;
}

function hasTagUsageConstraint(effect: TagEffect): boolean {
  return (
    effect.maxUsesPerCombat !== undefined ||
    effect.minUsesPerCombat !== undefined ||
    effect.requiresUsedRule !== undefined ||
    effect.cooldownTurns !== undefined ||
    effect.onlyDuringCooldown !== undefined
  );
}

function consumeGrantedStatusProperties(
  state: CombatState,
  actor: CombatActor,
  action: CombatAction,
): { consumed: string[]; applied: string[]; rules: TagEffect[] } {
  const consumed: string[] = [];
  const applied: string[] = [];
  const rules: TagEffect[] = [];
  const properties = actionProperties(action);
  for (const effect of [...actor.effects]) {
    const grants = effect.mechanics?.actionRules?.grantsForProperties ?? [];
    const property = grants
      .filter((candidate) => properties.includes(candidate))
      .sort(
        (left, right) =>
          (effect.mechanics?.actionRules?.consumePotencyForProperties?.[right] ?? 1) -
          (effect.mechanics?.actionRules?.consumePotencyForProperties?.[left] ?? 1),
      )[0];
    if (!property) continue;
    const amount = statusGrantCost(state, effect, property, action, actor);
    if (amount === undefined) continue;
    const remaining = reduceStatusPotency(effect, amount);
    consumed.push(effect.id);
    if (remaining <= 0) {
      const removed = removeActorEffects(actor, (candidate) => candidate.id === effect.id);
      const reactions = runStatusRemovedReactions(
        state,
        actor,
        actor,
        action,
        removed.map((status) => ({ ...status, potency: Math.max(1, amount) })),
        'action_granted_property',
        'consumed',
      );
      applied.push(...reactions.applied);
      rules.push(...reactions.rules);
    }
  }
  return { consumed, applied, rules };
}

function statusGrantCost(
  state: CombatState,
  effect: AppliedCombatEffect,
  property: string,
  action: CombatAction,
  actor: CombatActor,
): number | undefined {
  if (!effect.mechanics?.actionRules?.grantsForProperties?.includes(property)) return undefined;
  const declaredCost = effect.mechanics.actionRules.consumePotencyForProperties?.[property] ?? 1;
  const racialMultiplier = actionProperties(action).includes('gene-x')
    ? 1
    : (actor.resourceCostMultiplier ?? 1);
  const cost = Math.floor(
    declaredCost * racialMultiplier * environmentalResourceCostMultiplier(state, actor, action),
  );
  return (effect.potency ?? 1) >= cost ? cost : undefined;
}

function consumeAttackStatuses(
  state: CombatState,
  actor: CombatActor,
  action: CombatAction,
): { consumed: string[]; applied: string[]; rules: TagEffect[] } {
  const consumed: string[] = [];
  const applied: string[] = [];
  const rules: TagEffect[] = [];
  for (const effect of [...actor.effects]) {
    if (!effect.mechanics?.actionRules?.consumeOnAttack) continue;
    const removed = removeActorEffects(actor, (candidate) => candidate === effect);
    if (removed.length === 0) continue;
    consumed.push(...removed.map(({ id }) => id));
    const reactions = runStatusRemovedReactions(
      state,
      actor,
      actor,
      action,
      removed,
      'consumeOnAttack',
      'consumed',
    );
    applied.push(...reactions.applied);
    rules.push(...reactions.rules);
  }
  return { consumed, applied, rules };
}

function awardActionMastery(actor: CombatActor, action: CombatAction): void {
  const mastery = { ...(actor.mastery ?? {}) };
  let changed = false;
  for (const property of action.properties ?? []) {
    if (!property.startsWith('mastery:')) continue;
    const key = property.slice('mastery:'.length);
    if (!key) continue;
    const next = (mastery[key] ?? 0) + 1;
    if (!Number.isSafeInteger(next))
      throw new Error(`Mastery exceeds the safe integer range: ${key}.`);
    mastery[key] = next;
    changed = true;
  }
  if (
    action.masteryFromElementPath &&
    actor.energyPath === action.masteryFromElementPath &&
    action.damage?.element
  ) {
    const key = `${action.masteryFromElementPath}:${action.damage.element}`;
    const next = (mastery[key] ?? 0) + 1;
    if (!Number.isSafeInteger(next))
      throw new Error(`Mastery exceeds the safe integer range: ${key}.`);
    mastery[key] = next;
    changed = true;
  }
  if (changed) actor.mastery = mastery;
}

function validateActor(actor: CombatActor): void {
  if (!actor.id.trim() || !actor.name.trim() || !actor.speciesId.trim()) {
    throw new Error('Combat actor identity fields cannot be empty.');
  }
  if (actor.racialAnchorRegionId !== undefined && !actor.racialAnchorRegionId.trim()) {
    throw new Error(`Combat actor ${actor.id} has an invalid racial anchor region.`);
  }
  if (
    !Number.isSafeInteger(actor.hp.current) ||
    !Number.isSafeInteger(actor.hp.maximum) ||
    actor.hp.maximum <= 0
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid HP.`);
  }
  if (
    !Number.isSafeInteger(actor.tenacity.current) ||
    !Number.isSafeInteger(actor.tenacity.maximum) ||
    actor.tenacity.maximum < 0
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid Tenacity.`);
  }
  if (
    actor.regenerationPerAction !== undefined &&
    (!Number.isSafeInteger(actor.regenerationPerAction) || actor.regenerationPerAction < 0)
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid regeneration.`);
  }
  if (
    (actor.soulAnchorAvailable !== undefined && typeof actor.soulAnchorAvailable !== 'boolean') ||
    (actor.soulAnchorUsed !== undefined && typeof actor.soulAnchorUsed !== 'boolean')
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid soul anchor state.`);
  }
  if (!Number.isSafeInteger(actor.attributes.speed) || actor.attributes.speed <= 0) {
    throw new Error(`Combat actor ${actor.id} needs positive Speed.`);
  }
  if (
    actor.mount &&
    (!actor.mount.id.trim() ||
      !actor.mount.name.trim() ||
      !actor.mount.speciesId.trim() ||
      !Array.isArray(actor.mount.tags) ||
      actor.mount.tags.some((tag) => !tag.trim()) ||
      !Array.isArray(actor.mount.riderTags) ||
      actor.mount.riderTags.some((tag) => !tag.trim()) ||
      !Number.isFinite(actor.mount.speedMultiplier) ||
      actor.mount.speedMultiplier <= 0 ||
      !Number.isSafeInteger(actor.mount.speed) ||
      actor.mount.speed <= 0)
  ) {
    throw new Error(`Combat actor ${actor.id} has an invalid mount.`);
  }
  if (
    actor.mitigation.physical < 0 ||
    actor.mitigation.physical >= 1 ||
    actor.mitigation.magical < 0 ||
    actor.mitigation.magical >= 1
  ) {
    throw new Error(
      `Combat actor ${actor.id} mitigation must be between zero and one, exclusive of one.`,
    );
  }
  if (
    actor.damageReduction !== undefined &&
    (!Number.isFinite(actor.damageReduction) ||
      actor.damageReduction < 0 ||
      actor.damageReduction >= 1)
  ) {
    throw new Error(`Combat actor ${actor.id} damage reduction must be between zero and one.`);
  }
  if (
    actor.evasion &&
    (actor.evasion.chance < 0 || actor.evasion.chance > 1 || actor.evasion.guaranteed < 0)
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid evasion.`);
  }
  if (actor.massKg !== undefined && (!Number.isFinite(actor.massKg) || actor.massKg < 0)) {
    throw new Error(`Combat actor ${actor.id} has invalid mass.`);
  }
  if (
    actor.heightMeters !== undefined &&
    (!Number.isFinite(actor.heightMeters) || actor.heightMeters <= 0)
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid height.`);
  }
  if (
    actor.actions.some(
      (action) =>
        !action.id.trim() ||
        action.intervalMs <= 0 ||
        !Number.isSafeInteger(action.intervalMs) ||
        action.accuracy < 0 ||
        action.accuracy > 1 ||
        (action.cooldownMs !== undefined &&
          (!Number.isSafeInteger(action.cooldownMs) || action.cooldownMs < 0)),
    )
  ) {
    throw new Error(`Combat actor ${actor.id} has an invalid action.`);
  }
  if (
    actor.actions.some((action) =>
      action.kind === 'summon'
        ? !CombatSummonSpecSchema.safeParse(action.summon).success
        : action.summon !== undefined,
    )
  ) {
    throw new Error(`Combat actor ${actor.id} has an invalid summon action.`);
  }
  if (
    actor.actions.some(
      (action) =>
        action.damage && (!Number.isSafeInteger(action.damage.amount) || action.damage.amount < 0),
    )
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid attack damage.`);
  }
  if (
    actor.actions.some(
      (action) =>
        action.movement &&
        (!Number.isFinite(action.movement.distance) || action.movement.distance < 0),
    )
  ) {
    throw new Error(`Combat actor ${actor.id} has an invalid movement action.`);
  }
  if (
    Object.values(actor.actionCooldowns ?? {}).some(
      (deadline) => !Number.isSafeInteger(deadline) || deadline < 0,
    )
  ) {
    throw new Error(`Combat actor ${actor.id} has invalid action cooldowns.`);
  }
}

function validateSeed(seed: number): void {
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new Error('Combat seed must be a non-negative safe integer.');
  }
}

function worldTimeOfDay(
  worldTimeStartMs: number,
  elapsedMs = 0,
  daylightStartHour = 6,
  nightfallHour = 18,
): 'day' | 'night' {
  const dayTime = ((worldTimeStartMs % WORLD_DAY_MS) + (elapsedMs % WORLD_DAY_MS)) % WORLD_DAY_MS;
  const hour = Math.floor(dayTime / WORLD_HOUR_MS);
  const isDaytime =
    daylightStartHour < nightfallHour
      ? hour >= daylightStartHour && hour < nightfallHour
      : hour >= daylightStartHour || hour < nightfallHour;
  return isDaytime ? 'day' : 'night';
}

function updateWorldTimeOfDay(state: CombatState, elapsedMs: number): void {
  if (!state.deriveTimeOfDayFromWorld || state.worldTimeStartMs === undefined) return;
  state.environment.timeOfDay = worldTimeOfDay(
    state.worldTimeStartMs,
    elapsedMs,
    state.environment.daylightStartHour ?? 6,
    state.environment.nightfallHour ?? 18,
  );
}

function validateCombatEnvironment(environment: CombatEnvironment): void {
  if (environment.regionId !== undefined && !environment.regionId.trim()) {
    throw new Error('Combat region id cannot be empty.');
  }
  const daylightStartHour = environment.daylightStartHour ?? 6;
  const nightfallHour = environment.nightfallHour ?? 18;
  if (
    !Number.isSafeInteger(daylightStartHour) ||
    daylightStartHour < 0 ||
    daylightStartHour > 23 ||
    !Number.isSafeInteger(nightfallHour) ||
    nightfallHour < 0 ||
    nightfallHour > 23 ||
    daylightStartHour === nightfallHour
  ) {
    throw new Error('Combat daylight hours must be distinct whole UTC hours between zero and 23.');
  }
  if (
    environment.actionIntervalMultiplier !== undefined &&
    (!Number.isFinite(environment.actionIntervalMultiplier) ||
      environment.actionIntervalMultiplier <= 0)
  ) {
    throw new Error('Combat action interval multiplier must be finite and positive.');
  }
  if (
    environment.movementDistanceMultiplier !== undefined &&
    (!Number.isFinite(environment.movementDistanceMultiplier) ||
      environment.movementDistanceMultiplier < 0)
  ) {
    throw new Error('Combat movement distance multiplier must be finite and non-negative.');
  }
}

function environmentHazards(environment: CombatEnvironment): Set<string> {
  return new Set([
    ...(environment.hazards ?? []),
    ...(environment.hazard ? [environment.hazard] : []),
  ]);
}

function environmentalActionIntervalMultiplier(environment: CombatEnvironment): number {
  if (environment.actionIntervalMultiplier !== undefined) {
    return environment.actionIntervalMultiplier;
  }
  const hazards = environmentHazards(environment);
  if (hazards.has('time-stop')) return 100;
  if (hazards.has('time-distortion') || hazards.has('spacetime-domain')) return 2;
  return 1;
}

function environmentalMovementDistanceMultiplier(environment: CombatEnvironment): number {
  if (environment.movementDistanceMultiplier !== undefined) {
    return environment.movementDistanceMultiplier;
  }
  const hazards = environmentHazards(environment);
  if (
    hazards.has('gravity-distortion') ||
    hazards.has('spatial-distortion') ||
    hazards.has('spacetime-domain')
  ) {
    return 0.5;
  }
  return 1;
}

export function createCombatState(
  id: string,
  actors: CombatActor[],
  seed: number,
  environment: CombatEnvironment = {},
  tagRegistry?: EnemyTagDefinition[],
  statusRegistry: CombatStatusDefinition[] = CORE_STATUS_REGISTRY,
  worldTimeStartMs = 0,
): CombatState {
  if (!id.trim()) {
    throw new Error('Combat id cannot be empty.');
  }
  validateSeed(seed);
  validateCombatEnvironment(environment);
  if (!Number.isSafeInteger(worldTimeStartMs) || worldTimeStartMs < 0) {
    throw new Error('Combat world time must be a non-negative safe integer.');
  }
  if (actors.length < 2) {
    throw new Error('Combat requires at least two actors.');
  }
  if (new Set(actors.map((actor) => actor.id)).size !== actors.length) {
    throw new Error('Combat actor ids must be unique.');
  }
  if (new Set(actors.map((actor) => actor.side)).size < 2) {
    throw new Error('Combat requires at least two opposing sides.');
  }
  actors.forEach(validateActor);
  const rngState = seed >>> 0 || ZERO_SEED_STATE;
  const deriveTimeOfDayFromWorld = environment.timeOfDay === undefined && worldTimeStartMs > 0;
  const clonedActors = actors.map(cloneActor).map((actor) => ({
    ...actor,
    massKg: actor.massKg ?? 70,
    effects: normalizeInitialStatusEffects(actor, statusRegistry, tagRegistry),
  }));
  const state: CombatState = {
    id,
    seed,
    rngState,
    nowMs: 0,
    worldTimeStartMs,
    ...(deriveTimeOfDayFromWorld ? { deriveTimeOfDayFromWorld: true } : {}),
    actors: clonedActors.map((actor) => ({
      ...actor,
      state: actor.hp.current <= 0 && actor.tenacity.current <= 0 ? 'dead' : 'alive',
    })),
    tagRegistry: tagRegistry && structuredClone(tagRegistry),
    statusRegistry: structuredClone(statusRegistry),
    log: [],
    nextEventNumber: 1,
    environment: {
      ...environment,
      ...(deriveTimeOfDayFromWorld
        ? {
            timeOfDay: worldTimeOfDay(
              worldTimeStartMs,
              0,
              environment.daylightStartHour ?? 6,
              environment.nightfallHour ?? 18,
            ),
          }
        : {}),
      hazards:
        environment.hazards || environment.hazard
          ? [...environmentHazards(environment)]
          : undefined,
      elements: environment.elements && [...environment.elements],
      elementOpposites: environment.elementOpposites && { ...environment.elementOpposites },
    },
    winner:
      new Set(
        actors
          .filter((actor) => actor.hp.current > 0 || actor.tenacity.current > 0)
          .map((actor) => actor.side),
      ).size === 1
        ? actors.find((actor) => actor.hp.current > 0 || actor.tenacity.current > 0)?.side
        : undefined,
  };
  for (const actor of state.actors) reconcileStatusDerivedBars(actor);
  for (const actor of state.actors) {
    const declared = [
      ...evaluateTagEffects(
        actor.tags,
        'combat.start',
        { actor: actorView(actor, state.actors), environment: state.environment },
        state.tagRegistry,
      ),
      ...(actor.combatStartEffects ?? []).map((status, index): TagEffect => ({
        type: 'on_combat_start_effect',
        value: { target: 'self', status },
        tagId: status.source?.id ?? `combat-start:${actor.speciesId}`,
        ruleId: `saved:${status.id}:${index}`,
        event: 'combat.start',
        interactionId: `saved:${actor.id}:${status.id}:${index}`,
        potency: status.potency ?? 1,
        priority: 0,
        origin: status.source?.id ?? 'system',
      })),
    ];
    for (const entry of declared) {
      if (
        entry.type === 'status_remove' &&
        typeof entry.value === 'object' &&
        entry.value !== null
      ) {
        const value = entry.value as {
          target?: 'owner' | 'counterpart';
          statusId: string;
          source?: AppliedCombatEffect['source'];
        };
        const startAction: CombatAction = {
          id: 'system:combat-start',
          name: 'Início do combate',
          kind: 'support',
          target: 'self',
          intervalMs: 0,
          accuracy: 100,
        };
        const removal = applyStatusRemoveReaction(state, actor, actor, entry, startAction);
        if (removal.applied.length) {
          createLog(state, {
            timeMs: 0,
            kind: 'action_skipped',
            actorId: actor.id,
            targetId: actor.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: removal.rules.map((rule) => ({
              tagId: rule.tagId,
              ruleId: rule.ruleId,
              interactionId: rule.interactionId,
              reason: 'status removido no início do combate',
            })),
            resourceChanges: [],
            effectsApplied: removal.applied,
            killed: false,
            message: `${value.statusId} foi removido de ${actor.name} no início do combate.`,
          });
        }
        continue;
      }
      if (
        entry.type !== 'on_combat_start_effect' ||
        typeof entry.value !== 'object' ||
        entry.value === null
      )
        continue;
      const value = entry.value as {
        target?: 'self' | 'allies' | 'enemies' | 'all';
        targetTagsAny?: string[];
        status?: AppliedCombatEffect;
      };
      if (!value.status) continue;
      const recipients = state.actors.filter((recipient) => {
        if (recipient.state !== 'alive') return false;
        switch (value.target ?? 'self') {
          case 'self':
            return recipient.id === actor.id;
          case 'allies':
            return recipient.side === actor.side;
          case 'enemies':
            return recipient.side !== actor.side;
          case 'all':
            return true;
        }
      });
      for (const recipient of recipients.filter(
        (candidate) =>
          !value.targetTagsAny?.length ||
          value.targetTagsAny.some((tag) => candidate.tags.includes(tag)),
      )) {
        const status = sourcedStatus(value.status, { kind: 'race', id: entry.tagId });
        if (
          statusIsImmune(recipient, status, state.tagRegistry, actor, state.statusRegistry) ||
          !applyStatus(
            recipient,
            status,
            0,
            actor,
            state.tagRegistry,
            statusRegistry,
            undefined,
            1,
            state,
          )
        )
          continue;
        createLog(state, {
          timeMs: 0,
          kind: 'action_skipped',
          actorId: actor.id,
          targetId: recipient.id,
          hit: true,
          evaded: false,
          blocked: false,
          damageInitial: 0,
          damageFinal: 0,
          modifiers: [],
          tagInteractions: [
            {
              tagId: entry.tagId,
              ruleId: entry.ruleId,
              interactionId: entry.interactionId,
              reason: 'status aplicado no início do combate',
            },
          ],
          resourceChanges: [],
          effectsApplied: [status.id],
          killed: false,
          message: `${status.id} foi aplicado no início do combate a ${recipient.name}.`,
        });
      }
    }
  }
  return state;
}

function pathValue(context: unknown, path: string): unknown {
  let current = context;
  for (const part of path.split('.')) {
    if (Array.isArray(current)) {
      current = current.find(
        (entry) =>
          typeof entry === 'object' &&
          entry !== null &&
          'id' in entry &&
          (entry as { id: unknown }).id === part,
      );
      continue;
    }
    if (typeof current !== 'object' || current === null || !(part in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function comparePolicyCondition(
  condition: CombatPolicyCondition,
  context: unknown,
): boolean {
  const actual = pathValue(context, condition.path);
  switch (condition.operator) {
    case 'eq':
      return actual === condition.value;
    case 'eq_any':
      return Array.isArray(condition.value) && condition.value.some((value) => value === actual);
    case 'neq':
      return actual !== condition.value;
    case 'eq_field':
      return actual === pathValue(context, String(condition.value ?? ''));
    case 'includes':
      return Array.isArray(actual) && actual.includes(condition.value);
    case 'includes_field': {
      const expected = pathValue(context, String(condition.value ?? ''));
      return Array.isArray(actual) && expected !== undefined && actual.includes(expected);
    }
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
    case 'includes_category': {
      const categories = Array.isArray(condition.value) ? condition.value : [condition.value];
      return (
        Array.isArray(actual) &&
        actual.some(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            'category' in entry &&
            categories.includes(String((entry as { category: unknown }).category)),
        )
      );
    }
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
    case 'not_includes':
      return !Array.isArray(actual) || !actual.includes(condition.value);
    case 'includes_any':
      return (
        Array.isArray(actual) &&
        Array.isArray(condition.value) &&
        condition.value.some((value) => actual.includes(value))
      );
    case 'not_includes_any':
      return (
        !Array.isArray(actual) ||
        !Array.isArray(condition.value) ||
        !condition.value.some((value) => actual.includes(value))
      );
    case 'truthy':
      return Boolean(actual);
    case 'not_truthy':
      return !actual;
    case 'lt':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual < condition.value
      );
    case 'lte':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual <= condition.value
      );
    case 'gt':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual > condition.value
      );
    case 'gte':
      return (
        typeof actual === 'number' &&
        typeof condition.value === 'number' &&
        actual >= condition.value
      );
    case 'lt_field': {
      const expected = pathValue(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual < expected + (condition.offset ?? 0)
      );
    }
    case 'lte_field': {
      const expected = pathValue(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual <= expected + (condition.offset ?? 0)
      );
    }
    case 'gt_field': {
      const expected = pathValue(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual > expected + (condition.offset ?? 0)
      );
    }
    case 'gte_field': {
      const expected = pathValue(context, String(condition.value ?? ''));
      return (
        typeof actual === 'number' &&
        typeof expected === 'number' &&
        actual >= expected + (condition.offset ?? 0)
      );
    }
  }
}

function actorView(actor: CombatActor, actors: CombatActor[]): Record<string, unknown> {
  const aliveCompanions = actors.filter(
    (candidate) =>
      candidate.side === actor.side && candidate.state === 'alive' && candidate.id !== actor.id,
  );
  const intimateCompanionIds = new Set(actor.feralIntimateCompanionIds ?? []);
  return {
    ...actor,
    statusPotencies: Object.fromEntries(
      actor.effects.map((effect) => [
        effect.id,
        effect.potency === undefined || effect.potency === 0 ? 1 : effect.potency,
      ]),
    ),
    attributes: Object.fromEntries(
      Object.keys(actor.attributes).map((attribute) => [
        attribute,
        effectiveAttribute(actor, attribute),
      ]),
    ),
    hpRatio: actor.hp.current / actor.hp.maximum,
    nearbyBleedingOpponent: actors.some(
      (candidate) =>
        candidate.side !== actor.side &&
        candidate.state === 'alive' &&
        Math.abs(candidate.position.x - actor.position.x) +
          Math.abs(candidate.position.y - actor.position.y) <=
          1 &&
        candidate.effects.some((effect) => effect.id === 'core:bleeding'),
    ),
    aliveAllies: actors.filter(
      (candidate) => candidate.side === actor.side && candidate.state === 'alive',
    ).length,
    aliveCompanions: aliveCompanions.length,
    aliveNonIntimateCompanions: aliveCompanions.filter(
      (candidate) => !intimateCompanionIds.has(candidate.id),
    ).length,
    summonCount: actors.filter(
      (candidate) => candidate.summonedBy === actor.id && candidate.state === 'alive',
    ).length,
    activeSummonActionIds: actors
      .filter((candidate) => candidate.summonedBy === actor.id && candidate.state === 'alive')
      .flatMap((candidate) => (candidate.summonedByActionId ? [candidate.summonedByActionId] : [])),
    actionsTaken: actor.actionsTaken ?? 0,
    revealed: actor.revealed ?? false,
    movementState: actor.movementState,
  };
}

function targetFor(
  action: CombatAction,
  actor: CombatActor,
  actors: CombatActor[],
  tagRegistry?: EnemyTagDefinition[],
  environment: CombatEnvironment = {},
): CombatActor | undefined {
  if (action.target === 'self') {
    return actor;
  }
  const allies = action.target === 'ally' || action.target === 'lowest_ally_hp';
  const forcedSourceId = actor.effects.find(
    (effect) => effect.mechanics?.actionRules?.forceTargetSource,
  )?.sourceActorId;
  const forbiddenSourceIds = new Set(
    actor.effects
      .filter((effect) => effect.mechanics?.actionRules?.forbidTargetSource)
      .flatMap((effect) => (effect.sourceActorId ? [effect.sourceActorId] : [])),
  );
  let eligible = actors
    .filter(
      (candidate) =>
        candidate.state === 'alive' &&
        (allies ? candidate.side === actor.side : candidate.side !== actor.side) &&
        (allies || !forbiddenSourceIds.has(candidate.id)) &&
        (allies || canTrackFleeingTarget(actor, candidate, actors, action, tagRegistry)) &&
        (action.requirements ?? []).every((condition) =>
          comparePolicyCondition(condition, conditionContext(actor, candidate, actors, action)),
        ) &&
        (action.requirementsAny === undefined ||
          action.requirementsAny.some((condition) =>
            comparePolicyCondition(condition, conditionContext(actor, candidate, actors, action)),
          )) &&
        (allies ||
          action.damage ||
          isTargetBlocked(candidate, action, actor, tagRegistry, environment).length === 0) &&
        (action.target !== 'ally' || candidate.id !== actor.id),
    )
    .sort((left, right) => left.id.localeCompare(right.id));
  if (!allies && forcedSourceId) {
    const forced = eligible.find((candidate) => candidate.id === forcedSourceId);
    if (forced) eligible = [forced];
  }
  const prioritizedTargets = new Set(
    eligible
      .filter((candidate) => {
        if (allies) return false;
        const context = {
          actor: actorView(actor, actors),
          attacker: actorView(actor, actors),
          target: actorView(candidate, actors),
          action,
        };
        const effects = [
          ...evaluateTagEffects(candidate.tags, 'targeting.check', context, tagRegistry),
          ...evaluateTagEffects(actor.tags, 'targeting.check', context, tagRegistry),
        ];
        return effects.some((effect) => {
          if (effect.type !== 'targeting_modifier') return false;
          if (effect.value === 'forced_target') return true;
          if (typeof effect.value !== 'object' || effect.value === null) return false;
          const targetingPriority = effect.value as {
            targetTagPriority?: { tags?: string[] };
            targetStatusPriority?: { statusId?: string; source?: string };
          };
          const statusPriority = targetingPriority.targetStatusPriority;
          if (
            statusPriority?.statusId &&
            candidate.effects.some(
              (status) =>
                status.id === statusPriority.statusId &&
                (statusPriority.source !== 'attacker' || status.sourceActorId === actor.id),
            )
          ) {
            return true;
          }
          return (
            targetingPriority.targetTagPriority?.tags?.some((tag) =>
              candidate.tags.includes(tag),
            ) ?? false
          );
        });
      })
      .map((candidate) => candidate.id),
  );
  const sharedFocusTargetId = !allies
    ? getSharedTargetFocusId(actor, actors, tagRegistry, new Set(eligible.map(({ id }) => id)))
    : undefined;
  const sensedEmotionTargetId = !allies
    ? getAllyEmotionSourceTargetId(
        actor,
        actors,
        tagRegistry,
        new Set(eligible.map(({ id }) => id)),
      )
    : undefined;
  eligible.sort((left, right) => {
    const priority =
      Number(prioritizedTargets.has(right.id)) - Number(prioritizedTargets.has(left.id));
    if (priority !== 0) return priority;
    const sharedFocusPriority =
      Number(right.id === sharedFocusTargetId) - Number(left.id === sharedFocusTargetId);
    if (sharedFocusPriority !== 0) return sharedFocusPriority;
    const sensedEmotionPriority =
      Number(right.id === sensedEmotionTargetId) - Number(left.id === sensedEmotionTargetId);
    if (sensedEmotionPriority !== 0) return sensedEmotionPriority;
    if (action.target === 'lowest_enemy_hp' || action.target === 'lowest_ally_hp') {
      const hpDifference = left.hp.current / left.hp.maximum - right.hp.current / right.hp.maximum;
      if (hpDifference !== 0) return hpDifference;
    }
    return left.id.localeCompare(right.id);
  });
  const selected = eligible[0];
  if (!selected || allies) return selected;
  const interceptor = actors
    .filter(
      (candidate) =>
        candidate.state === 'alive' &&
        candidate.side === selected.side &&
        candidate.id !== selected.id,
    )
    .sort((left, right) => left.id.localeCompare(right.id))
    .find((candidate) =>
      evaluateTagEffects(
        candidate.tags,
        'targeting.check',
        {
          attack: {
            channel: action.damage?.channel ?? 'physical',
            properties: actionProperties(action),
          },
          attacker: actorView(actor, actors),
          target: selected,
          ally: candidate,
          action,
        },
        tagRegistry,
      ).some((effect) => effect.type === 'intercept_ally' && effect.value === true),
    );
  return interceptor ?? selected;
}

interface SharedTargetFocusConfiguration {
  allyTag?: string;
  allyGroupPath?: string;
  range?: number;
  leader?: string;
  minimumLevelDifference?: number;
  preferenceId?: string;
  defyValue?: string;
  defianceEffects?: AppliedCombatEffect[];
}

function sharedTargetFocusRule(
  actor: CombatActor,
  actors: CombatActor[],
  tagRegistry: EnemyTagDefinition[] | undefined,
): TagEffect | undefined {
  return evaluateTagEffects(
    actor.tags,
    'targeting.check',
    { actor: actorView(actor, actors) },
    tagRegistry,
  ).find((effect) => {
    if (effect.type !== 'targeting_modifier' || typeof effect.value !== 'object') return false;
    return (
      effect.value !== null &&
      'shareTargetFocus' in effect.value &&
      typeof effect.value.shareTargetFocus === 'object' &&
      effect.value.shareTargetFocus !== null
    );
  });
}

function sharedTargetFocusConfiguration(rule: TagEffect): SharedTargetFocusConfiguration {
  return (rule.value as { shareTargetFocus: SharedTargetFocusConfiguration }).shareTargetFocus;
}

function getSharedTargetFocusLeader(
  actor: CombatActor,
  actors: CombatActor[],
  configuration: SharedTargetFocusConfiguration,
  eligibleTargetIds?: Set<string>,
): CombatActor | undefined {
  if (
    configuration.leader !== 'highest_level' ||
    (configuration.allyTag === undefined && configuration.allyGroupPath === undefined)
  ) {
    return undefined;
  }
  const sharedGroup = configuration.allyGroupPath
    ? pathValue(actorView(actor, actors), configuration.allyGroupPath)
    : undefined;
  if (
    configuration.allyGroupPath &&
    (typeof sharedGroup !== 'string' || sharedGroup.length === 0)
  ) {
    return undefined;
  }
  const shareRange = configuration.range ?? Number.POSITIVE_INFINITY;
  const requiredLevel = (actor.level ?? 0) + (configuration.minimumLevelDifference ?? 0);
  return actors
    .filter((candidate) => {
      const distance =
        Math.abs(candidate.position.x - actor.position.x) +
        Math.abs(candidate.position.y - actor.position.y);
      const sharesAllyGroup =
        configuration.allyTag !== undefined
          ? candidate.tags.includes(configuration.allyTag)
          : pathValue(actorView(candidate, actors), configuration.allyGroupPath!) === sharedGroup;
      return (
        candidate.id !== actor.id &&
        candidate.side === actor.side &&
        candidate.state === 'alive' &&
        sharesAllyGroup &&
        distance <= shareRange &&
        (candidate.level ?? 0) >= requiredLevel &&
        candidate.lastTargetId !== undefined &&
        (eligibleTargetIds === undefined || eligibleTargetIds.has(candidate.lastTargetId))
      );
    })
    .sort(
      (left, right) => (right.level ?? 0) - (left.level ?? 0) || left.id.localeCompare(right.id),
    )[0];
}

function getSharedTargetFocusId(
  actor: CombatActor,
  actors: CombatActor[],
  tagRegistry: EnemyTagDefinition[] | undefined,
  eligibleTargetIds: Set<string>,
): string | undefined {
  const rule = sharedTargetFocusRule(actor, actors, tagRegistry);
  if (!rule) return undefined;
  const configuration = sharedTargetFocusConfiguration(rule);
  if (
    configuration.preferenceId &&
    configuration.defyValue &&
    actor.racialPreferences?.[configuration.preferenceId] === configuration.defyValue
  ) {
    return undefined;
  }
  return getSharedTargetFocusLeader(actor, actors, configuration, eligibleTargetIds)?.lastTargetId;
}

function getAllyEmotionSourceTargetId(
  actor: CombatActor,
  actors: CombatActor[],
  tagRegistry: EnemyTagDefinition[] | undefined,
  eligibleTargetIds: Set<string>,
): string | undefined {
  const sensingRule = evaluateTagEffects(
    actor.tags,
    'targeting.check',
    { actor: actorView(actor, actors) },
    tagRegistry,
  ).find((effect) => {
    if (effect.type !== 'targeting_modifier' || typeof effect.value !== 'object') return false;
    return (
      effect.value !== null &&
      'senseAllyEmotions' in effect.value &&
      typeof effect.value.senseAllyEmotions === 'object' &&
      effect.value.senseAllyEmotions !== null
    );
  });
  if (!sensingRule || typeof sensingRule.value !== 'object' || sensingRule.value === null)
    return undefined;
  const configuration = (
    sensingRule.value as {
      senseAllyEmotions?: {
        allyTag?: unknown;
        range?: unknown;
        effectIds?: unknown;
        leader?: unknown;
      };
    }
  ).senseAllyEmotions;
  if (
    !configuration ||
    typeof configuration.allyTag !== 'string' ||
    typeof configuration.range !== 'number' ||
    !Array.isArray(configuration.effectIds) ||
    !configuration.effectIds.every((id) => typeof id === 'string') ||
    configuration.effectIds.length === 0 ||
    configuration.leader !== 'highest_level'
  ) {
    return undefined;
  }
  const sensedStatusIds = new Set(configuration.effectIds);
  const shareRange = configuration.range;
  const sharedAllyTag = configuration.allyTag;
  const leader = actors
    .filter((candidate) => {
      const distance =
        Math.abs(candidate.position.x - actor.position.x) +
        Math.abs(candidate.position.y - actor.position.y);
      return (
        candidate.id !== actor.id &&
        candidate.side === actor.side &&
        candidate.state === 'alive' &&
        candidate.tags.includes(sharedAllyTag) &&
        distance <= shareRange
      );
    })
    .sort(
      (left, right) => (right.level ?? 0) - (left.level ?? 0) || left.id.localeCompare(right.id),
    )
    .find((candidate) =>
      candidate.effects.some(
        (effect) =>
          sensedStatusIds.has(effect.id) &&
          effect.sourceActorId !== undefined &&
          eligibleTargetIds.has(effect.sourceActorId),
      ),
    );
  return leader?.effects
    .filter(
      (effect) =>
        sensedStatusIds.has(effect.id) &&
        effect.sourceActorId !== undefined &&
        eligibleTargetIds.has(effect.sourceActorId),
    )
    .sort((left, right) => (right.potency ?? 1) - (left.potency ?? 1))[0]?.sourceActorId;
}

function canTrackFleeingTarget(
  actor: CombatActor,
  target: CombatActor,
  actors: CombatActor[],
  action: CombatAction,
  tagRegistry?: EnemyTagDefinition[],
): boolean {
  if (target.movementState !== 'fleeing') return true;
  return evaluateTagEffects(
    actor.tags,
    'targeting.check',
    {
      actor: actorView(actor, actors),
      target: actorView(target, actors),
      action,
      environment: {},
    },
    tagRegistry,
  ).some(
    (effect) =>
      effect.type === 'targeting_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      (effect.value as { trackFleeing?: unknown }).trackFleeing === true,
  );
}

function isAreaAction(action: CombatAction): boolean {
  return action.kind === 'area' || actionProperties(action).includes('area');
}

function areaTargets(
  action: CombatAction,
  actor: CombatActor,
  actors: CombatActor[],
  tagRegistry?: EnemyTagDefinition[],
): CombatActor[] {
  if (action.target === 'self') return [actor];
  const allies = action.target === 'ally' || action.target === 'lowest_ally_hp';
  return actors
    .filter(
      (candidate) =>
        candidate.state === 'alive' &&
        (allies
          ? candidate.side === actor.side && candidate.id !== actor.id
          : candidate.side !== actor.side),
    )
    .filter(
      (candidate) => allies || canTrackFleeingTarget(actor, candidate, actors, action, tagRegistry),
    )
    .sort((left, right) => left.id.localeCompare(right.id));
}

function conditionContext(
  actor: CombatActor,
  target: CombatActor,
  actors: CombatActor[],
  action: CombatAction,
) {
  return {
    actor: actorView(actor, actors),
    target: { ...actorView(target, actors), affinityElement: target.affinityElement },
    distance:
      Math.abs(actor.position.x - target.position.x) +
      Math.abs(actor.position.y - target.position.y),
    action,
    environment: {},
  };
}

function getTagBonus(tagEffects: TagEffect[], action: CombatAction): number {
  return tagEffects.reduce((total, effect) => {
    if (
      effect.type !== 'policy_bias' ||
      typeof effect.value !== 'object' ||
      effect.value === null
    ) {
      return total;
    }
    const value = effect.value as { actionKinds?: unknown; bonus?: unknown };
    return Array.isArray(value.actionKinds) &&
      value.actionKinds.includes(action.kind) &&
      typeof value.bonus === 'number'
      ? total + value.bonus
      : total;
  }, 0);
}

function actionScore(
  actor: CombatActor,
  action: CombatAction,
  target: CombatActor,
  actors: CombatActor[],
  tagEffects: TagEffect[],
  tagRegistry?: EnemyTagDefinition[],
): number {
  const explicit = actor.policy.rules.filter(
    (rule) =>
      rule.actionId === action.id &&
      (rule.conditions ?? []).every((condition) =>
        comparePolicyCondition(condition, conditionContext(actor, target, actors, action)),
      ),
  );
  const policyScore = explicit.length ? Math.max(...explicit.map((rule) => rule.priority)) : 0;
  const preferredIndex = actor.actionPriority.indexOf(action.id);
  const declaredScore =
    preferredIndex < 0 ? -actor.actions.length : actor.actions.length - preferredIndex;
  const preferredRange = evaluateTagEffects(
    actor.tags,
    'targeting.check',
    conditionContext(actor, target, actors, action),
    tagRegistry,
  ).find((effect) => effect.type === 'preferred_range' && typeof effect.value === 'number');
  const distance =
    Math.abs(actor.position.x - target.position.x) + Math.abs(actor.position.y - target.position.y);
  let rangeScore = 0;
  if (preferredRange && typeof preferredRange.value === 'number' && action.movement) {
    const desired = preferredRange.value;
    if (action.movement.kind === 'retreat' && distance < desired) rangeScore = desired - distance;
    if (action.movement.kind === 'advance' && distance > desired) rangeScore = distance - desired;
  }
  return policyScore + declaredScore + getTagBonus(tagEffects, action) + rangeScore;
}

function environmentalResourceCostMultiplier(
  state: CombatState,
  actor: CombatActor,
  action?: CombatAction,
): number {
  return evaluateTagEffects(
    actor.tags,
    'environment.tick',
    { actor: actorView(actor, state.actors), action, environment: state.environment },
    state.tagRegistry,
  )
    .filter((effect) => {
      if (
        effect.type !== 'environment_modifier' ||
        typeof effect.value !== 'object' ||
        effect.value === null
      ) {
        return false;
      }
      return (
        typeof (effect.value as { resourceCostMultiplier?: unknown }).resourceCostMultiplier ===
        'number'
      );
    })
    .reduce(
      (multiplier, effect) =>
        multiplier *
        Number((effect.value as { resourceCostMultiplier: number }).resourceCostMultiplier),
      1,
    );
}

function effectiveStatusCost(
  state: CombatState,
  actor: CombatActor,
  action: CombatAction | undefined,
  amount: number,
): number {
  return Math.floor(amount * environmentalResourceCostMultiplier(state, actor, action));
}

function affordable(state: CombatState, actor: CombatActor, action: CombatAction): boolean {
  const cost = action.cost;
  const resourceAvailable =
    !cost ||
    (actor.energy[cost.resource] ?? 0) >= effectiveResourceCost(state, actor, action, cost);
  const statusCost = action.statusCost;
  const status = statusCost && actor.effects.find(({ id }) => id === statusCost.statusId);
  const effectiveCost = statusCost
    ? effectiveStatusCost(state, actor, action, statusCost.amount)
    : 0;
  const statusAvailable =
    !statusCost ||
    effectiveCost === 0 ||
    Boolean(status && Math.max(1, Math.floor(status.potency!)) >= effectiveCost);
  return resourceAvailable && statusAvailable;
}

function effectiveResourceCost(
  state: CombatState,
  actor: CombatActor,
  action: CombatAction,
  cost: NonNullable<CombatAction['cost']>,
): number {
  const racialMultiplier = action.properties?.includes('gene-x')
    ? 1
    : (actor.resourceCostMultiplier ?? 1);
  const elementMultiplier = action.damage?.element
    ? (actor.elementalCostMultipliers?.[action.damage.element] ??
      actor.elementalCostMultipliers?.['*'] ??
      1)
    : 1;
  return Math.floor(
    statusModifiedValue(actor, 'resource_cost', cost.amount) *
      racialMultiplier *
      elementMultiplier *
      environmentalResourceCostMultiplier(state, actor, action),
  );
}

function chooseAction(
  actor: CombatActor,
  state: CombatState,
  nowMs = 0,
): { action: CombatAction; target: CombatActor } | undefined {
  const { actors, tagRegistry, environment } = state;
  const candidates = actor.actions.flatMap((action) => {
    const target = targetFor(action, actor, actors, tagRegistry, environment);
    if (
      !target ||
      !actionAvailable(actor, target, action, actors, nowMs) ||
      !affordable(state, actor, action) ||
      actionBlockedByStatus(state, actor, action)
    ) {
      return [];
    }
    const effects = evaluateTagEffects(
      actor.tags,
      'action.select',
      conditionContext(actor, target, actors, action),
      tagRegistry,
    );
    if (
      effects.some(
        (effect) =>
          effect.type === 'action_forbidden' &&
          (Array.isArray(effect.value)
            ? effect.value.includes(action.kind)
            : effect.value === action.kind),
      ) ||
      effects.some(
        (effect) =>
          effect.type === 'action_property_forbidden' &&
          Array.isArray(effect.value) &&
          effect.value.some((property) => action.properties?.includes(String(property))),
      )
    ) {
      return [];
    }
    return [
      { action, target, score: actionScore(actor, action, target, actors, effects, tagRegistry) },
    ];
  });
  candidates.sort(
    (left, right) => right.score - left.score || left.action.id.localeCompare(right.action.id),
  );
  const selected = candidates[0];
  return selected ? { action: selected.action, target: selected.target } : undefined;
}

function actionUseKey(action: CombatAction, target: CombatActor): string {
  return `${action.id}:${target.id}`;
}

function actionCombatUseKey(action: CombatAction): string {
  return `combat:${action.id}`;
}

function actionWorldTime(state: CombatState): number {
  return (state.worldTimeStartMs ?? 0) + state.nowMs;
}

function actionAvailable(
  actor: CombatActor,
  target: CombatActor,
  action: CombatAction,
  actors: CombatActor[],
  nowMs: number,
): boolean {
  return (
    (action.requiredLevel === undefined || (actor.level ?? 1) >= action.requiredLevel) &&
    (action.cooldownMs === undefined || (actor.actionCooldowns?.[action.id] ?? 0) <= nowMs) &&
    (action.maxUsesPerCombat === undefined ||
      (actor.actionUseCounts?.[actionCombatUseKey(action)] ?? 0) < action.maxUsesPerCombat) &&
    (action.maxUsesPerTarget === undefined ||
      (actor.actionUseCounts?.[actionUseKey(action, target)] ?? 0) < action.maxUsesPerTarget) &&
    (action.kind !== 'mount' || actor.mount === undefined) &&
    (action.requirements ?? []).every((condition) =>
      comparePolicyCondition(condition, conditionContext(actor, target, actors, action)),
    ) &&
    (action.requirementsAny === undefined ||
      action.requirementsAny.some((condition) =>
        comparePolicyCondition(condition, conditionContext(actor, target, actors, action)),
      ))
  );
}

function recordActionUse(
  actor: CombatActor,
  target: CombatActor,
  action: CombatAction,
  nowMs: number,
): void {
  const key = actionUseKey(action, target);
  const combatKey = actionCombatUseKey(action);
  actor.actionUseCounts = {
    ...(actor.actionUseCounts ?? {}),
    [key]: (actor.actionUseCounts?.[key] ?? 0) + 1,
    [combatKey]: (actor.actionUseCounts?.[combatKey] ?? 0) + 1,
  };
  if (action.cooldownMs !== undefined && action.cooldownMs > 0) {
    actor.actionCooldowns = {
      ...(actor.actionCooldowns ?? {}),
      [action.id]: Math.min(Number.MAX_SAFE_INTEGER, nowMs + action.cooldownMs),
    };
  }
}

function nextRandom(state: CombatState): number {
  let value = state.rngState >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  state.rngState = value >>> 0;
  return state.rngState / 0x1_0000_0000;
}

function interactionLogs(effects: TagEffect[]): CombatLogEntry['tagInteractions'] {
  return effects.map((effect) => ({
    tagId: effect.tagId,
    ruleId: effect.ruleId,
    interactionId: effect.interactionId,
    reason: `${effect.type} (${String(effect.value)})`,
  }));
}

function combineTagMultipliers(
  effects: TagEffect[],
  damage: CombatDamage,
  defender: CombatActor,
  environment: CombatEnvironment,
): Array<{ effect: TagEffect; multiplier: number }> {
  const results: Array<{ effect: TagEffect; multiplier: number }> = [];
  const elements = [
    ...new Set([...(damage.elements ?? []), ...(damage.element ? [damage.element] : [])]),
  ];
  for (const effect of effects) {
    if (effect.type === 'damage_multiplier' && typeof effect.value === 'number') {
      results.push({ effect, multiplier: effect.value });
    } else if (effect.type === 'adaptive_resistance' && typeof effect.value === 'number') {
      if (defender.lastDamageChannel === damage.channel)
        results.push({ effect, multiplier: effect.value });
    } else if (effect.type === 'elemental_relation') {
      const value = effect as TagEffect & {
        sameElement?: number;
        oppositeElement?: number;
        affinityPath?: string;
        oppositesPath?: string;
      };
      const affinity = value.affinityPath
        ? pathValue({ defender }, value.affinityPath)
        : defender.affinityElement;
      const affinities =
        value.affinityPath === 'defender.affinityElement' && defender.affinityElements
          ? defender.affinityElements
          : Array.isArray(affinity)
            ? affinity.filter((entry): entry is string => typeof entry === 'string')
            : typeof affinity === 'string'
              ? [affinity]
              : [];
      const opposites = value.oppositesPath
        ? pathValue({ environment }, value.oppositesPath)
        : environment.elementOpposites;
      for (const element of elements) {
        if (affinities.includes(element) && typeof value.sameElement === 'number') {
          results.push({ effect, multiplier: value.sameElement });
        } else if (
          typeof opposites === 'object' &&
          opposites !== null &&
          affinities.some(
            (entry) =>
              Array.isArray((opposites as Record<string, unknown>)[entry]) &&
              ((opposites as Record<string, unknown>)[entry] as unknown[]).includes(element),
          ) &&
          typeof value.oppositeElement === 'number'
        ) {
          results.push({ effect, multiplier: value.oppositeElement });
        }
      }
    }
  }
  return results;
}

function resolvedModifiers(modifiers: DamageModifier[]): DamageModifier[] {
  const byIdentity = new Map<string, DamageModifier>();
  for (const modifier of [...modifiers].sort(
    (left, right) =>
      ORIGIN_ORDER[left.origin.kind] - ORIGIN_ORDER[right.origin.kind] ||
      left.id.localeCompare(right.id),
  )) {
    const key =
      modifier.interactionId ?? `${modifier.origin.kind}:${modifier.origin.id}:${modifier.id}`;
    const existing = byIdentity.get(key);
    if (!existing || modifier.potency > existing.potency) {
      byIdentity.set(key, modifier);
    }
  }
  return [...byIdentity.values()].sort(
    (left, right) =>
      ORIGIN_ORDER[left.origin.kind] - ORIGIN_ORDER[right.origin.kind] ||
      left.id.localeCompare(right.id),
  );
}

function rollAttack(
  state: CombatState,
  attacker: CombatActor,
  defender: CombatActor,
  action: DamagingCombatAction,
): { hit: boolean; evaded: boolean; perceived: boolean } {
  const properties = [...new Set([...(action.properties ?? []), ...action.damage.properties])];
  const inevitable = properties.includes('inevitable');
  const attackerSpeed = effectiveAttribute(attacker, 'speed');
  const defenderSpeed = Math.max(1, effectiveAttribute(defender, 'speed'));
  const perceived =
    attackerSpeed > defenderSpeed &&
    attackerSpeed <= defenderSpeed * (defender.perceptionSpeedMultiplier ?? 1);
  const guarantees = attacker.guarantees ?? { hits: 0, semiHits: 0, evasions: 0 };
  if (inevitable) {
    return { hit: true, evaded: false, perceived };
  }
  if (guarantees.hits > 0) {
    attacker.guarantees = { ...guarantees, hits: guarantees.hits - 1 };
    return { hit: true, evaded: false, perceived };
  }
  const precision = effectiveAttribute(attacker, 'precision');
  const basePrecision = attacker.attributes.precision;
  const precisionAdjustedAccuracy =
    action.accuracy * (basePrecision > 0 ? precision / basePrecision : 1);
  const accuracy = Math.min(
    1,
    Math.max(
      0,
      statusModifiedValue(attacker, 'accuracy', precisionAdjustedAccuracy, {
        opponent: defender,
        actionProperties: properties,
      }),
    ),
  );
  if (nextRandom(state) >= accuracy) {
    return { hit: false, evaded: false, perceived };
  }
  const defenderGuarantees = defender.guarantees ?? { hits: 0, semiHits: 0, evasions: 0 };
  if (defenderGuarantees.evasions > 0) {
    defender.guarantees = { ...defenderGuarantees, evasions: defenderGuarantees.evasions - 1 };
    return { hit: true, evaded: true, perceived };
  }
  if (guarantees.semiHits > 0) {
    attacker.guarantees = { ...guarantees, semiHits: guarantees.semiHits - 1 };
    return { hit: true, evaded: false, perceived };
  }
  const baseDexterity = defender.attributes.dexterity;
  const dexterity = effectiveAttribute(defender, 'dexterity');
  const statusEvasion = statusModifiedValue(defender, 'evasion', defender.evasion?.chance ?? 0);
  const evasionChance = Math.min(
    1,
    Math.max(0, statusEvasion * (baseDexterity > 0 ? dexterity / baseDexterity : 1)),
  );
  return {
    hit: true,
    evaded: evasionChance > 0 && nextRandom(state) < evasionChance,
    perceived,
  };
}

function applyStatus(
  target: CombatActor,
  incomingEffect: AppliedCombatEffect,
  nowMs: number,
  sourceActor: CombatActor,
  tagRegistry: EnemyTagDefinition[] | undefined,
  statusRegistry: CombatStatusDefinition[],
  resolvingActorId: string | undefined,
  directEnergyEffectMultiplier: number,
  state: CombatState,
  notifyNearby = true,
): boolean {
  let effect = incomingEffect;
  const originalMechanics = resolveStatusMechanics(effect, statusRegistry);
  const statusContext = {
    status: originalMechanics ? { ...effect, mechanics: originalMechanics } : effect,
    environment: state.environment,
    actor: sourceActor,
    source: sourceActor,
    attacker: sourceActor,
    defender: target,
    target,
  };
  const incomingEffects = evaluateTagEffects(
    target.tags,
    'status.incoming',
    { ...statusContext, tagOwner: target },
    tagRegistry,
  );
  if (originalMechanics?.modifiers?.length) {
    const immunities = incomingEffects.filter((rule) => rule.type === 'status_modifier_immunity');
    if (immunities.length) {
      const modifiers = originalMechanics.modifiers.filter(
        (modifier) =>
          !immunities.some((immunity) =>
            matchesStatusModifier([modifier], immunity.value, statusContext),
          ),
      );
      effect = { ...effect, mechanics: { ...originalMechanics, modifiers } };
    }
  }
  const appliedEffects = evaluateTagEffects(
    sourceActor.tags,
    'status.applied',
    { ...statusContext, tagOwner: sourceActor },
    tagRegistry,
  );
  const statusRules = [...incomingEffects, ...appliedEffects];
  const statusCount = target.statusApplicationCounts?.[effect.id] ?? 0;
  const repeatedStatus =
    statusCount > 0 && (target.repeatStatusCategories ?? []).includes(effect.category);
  const durationMultiplier =
    statusRules.reduce(
      (multiplier, rule) =>
        rule.type === 'status_duration_multiplier' && typeof rule.value === 'number'
          ? multiplier * rule.value
          : multiplier,
      1,
    ) *
    (target.statusDurationMultipliers?.[effect.id] ?? 1) *
    (target.statusCategoryDurationMultipliers?.[effect.category] ?? 1) *
    directEnergyEffectMultiplier *
    (repeatedStatus ? (target.repeatStatusDurationMultiplier ?? 1) : 1);
  const potencyMultiplier =
    statusRules.reduce(
      (multiplier, rule) =>
        rule.type === 'status_potency_multiplier' && typeof rule.value === 'number'
          ? multiplier * rule.value
          : multiplier,
      1,
    ) *
    (target.statusPotencyMultipliers?.[effect.id] ?? 1) *
    (target.statusCategoryPotencyMultipliers?.[effect.category] ?? 1) *
    directEnergyEffectMultiplier *
    (repeatedStatus ? (target.repeatStatusPotencyMultiplier ?? 1) : 1);
  const persistent =
    incomingEffects.some(
      (rule) => rule.type === 'status_persistence' && rule.value === effect.id,
    ) ||
    effect.persistent === true ||
    (target.statusPersistenceIds ?? []).includes(effect.id);
  const mechanics = resolveStatusMechanics(effect, statusRegistry);
  const maxPotency = Math.min(
    mechanics?.maxPotency ?? MAX_STATUS_VALUE,
    target.statusPotencyCaps?.[effect.id] ?? MAX_STATUS_VALUE,
  );
  const potency = Math.min(
    maxPotency,
    effect.potency === undefined || effect.potency === 0 ? 1 : effect.potency,
  );
  const rawCounter = effect.counter ?? 1;
  const counter = rawCounter === 0 && !persistent ? 1 : rawCounter;
  const maxDuration = Math.min(
    mechanics?.maxDuration ?? MAX_STATUS_VALUE,
    target.statusDurationCaps?.[effect.id] ?? MAX_STATUS_VALUE,
  );
  const statusPotencyTarget =
    effect.category === 'buff' ? 'positive_status_potency' : 'negative_status_potency';
  const adjustedPotencyMultiplier = statusModifiedValue(
    target,
    statusPotencyTarget,
    potencyMultiplier,
    { excludeStatusId: effect.id },
  );
  const originalDurationMs =
    effect.expiresAt === undefined ? counter * 1_000 : effect.expiresAt - nowMs;
  const adjustedDurationMs = originalDurationMs * durationMultiplier;
  const adjustedDurationSeconds = Math.min(
    maxDuration,
    Math.max(1, Math.floor(adjustedDurationMs / 1_000)),
  );
  const mechanicCounters = { ...(effect.mechanicCounters ?? {}) };
  for (const operation of mechanics?.operations ?? []) {
    if (
      operation.operation === 'source_idle_stack' &&
      mechanicCounters[operation.stateKey] === undefined
    ) {
      mechanicCounters[operation.stateKey] = sourceActor.attacksTaken ?? 0;
    }
  }
  const incoming = {
    ...effect,
    potency: Math.min(
      maxPotency,
      Math.max(1, Math.floor(potency * adjustedPotencyMultiplier) || 1),
    ),
    mechanics,
    shieldRemaining:
      mechanics?.shieldPerPotency !== undefined
        ? Math.floor(
            statusModifiedValue(
              target,
              'shield_strength',
              mechanics.shieldPerPotency *
                Math.min(
                  maxPotency,
                  Math.max(1, Math.floor(potency * adjustedPotencyMultiplier) || 1),
                ),
            ),
          )
        : effect.shieldRemaining,
    persistent,
    elapsedTurns: effect.elapsedTurns ?? 0,
    mechanicCounters,
    skipTurnAtActionCount:
      resolvingActorId === target.id
        ? (target.actionsTaken ?? 0) + 1
        : effect.skipTurnAtActionCount,
    counter: persistent ? 0 : Math.min(maxDuration, adjustedDurationSeconds),
    sourceActorId: effect.sourceActorId ?? sourceActor.id,
    nextTickAt:
      effect.tickDamage && effect.tickIntervalMs
        ? (effect.nextTickAt ?? nowMs + effect.tickIntervalMs)
        : undefined,
    expiresAt:
      persistent || mechanics?.durationUnit === 'turns'
        ? undefined
        : nowMs + adjustedDurationSeconds * 1_000,
  };
  const currentIndex = target.effects.findIndex((candidate) => candidate.id === incoming.id);
  target.statusApplicationCounts = {
    ...(target.statusApplicationCounts ?? {}),
    [incoming.id]: statusCount + 1,
  };
  if (currentIndex < 0) {
    target.effects.push(incoming);
    applyStatusTransformations(target, sourceActor, incoming, mechanics);
    reconcileStatusDerivedBars(target);
    if (notifyNearby) {
      shareNearbyStatus(state, sourceActor, target, incoming, nowMs);
    }
    return true;
  }
  const current = target.effects[currentIndex]!;
  if (
    incoming.potency > (current.potency ?? 1) ||
    (incoming.potency === (current.potency ?? 1) &&
      statusSourcePriority(incoming) > statusSourcePriority(current))
  ) {
    incoming.actorRestore ??= current.actorRestore;
    target.effects[currentIndex] = incoming;
    applyStatusTransformations(target, sourceActor, incoming, mechanics);
    reconcileStatusDerivedBars(target);
    const replacementAction: CombatAction = {
      id: 'system:status-replacement',
      name: 'Substituição de status',
      kind: 'support',
      target: 'self',
      intervalMs: 0,
      accuracy: 100,
    };
    const reactions = runStatusRemovedReactions(
      state,
      target,
      sourceActor,
      replacementAction,
      [current],
      'status_replacement',
      'replaced',
    );
    if (reactions.applied.length > 0 || reactions.rules.length > 0) {
      createLog(state, {
        timeMs: state.nowMs,
        kind: 'action_skipped',
        actorId: target.id,
        targetId: sourceActor.id,
        actionId: replacementAction.id,
        hit: true,
        evaded: false,
        blocked: false,
        damageInitial: 0,
        damageFinal: 0,
        modifiers: [],
        tagInteractions: interactionLogs(reactions.rules),
        resourceChanges: [],
        effectsApplied: [`status-replaced:${target.id}:${current.id}`, ...reactions.applied],
        killed: false,
        message: `${current.id} substituído por uma aplicação mais forte.`,
      });
    }
    if (notifyNearby) {
      shareNearbyStatus(state, sourceActor, target, incoming, nowMs);
    }
    return true;
  }
  return false;
}

function applyStatusTransformations(
  target: CombatActor,
  source: CombatActor,
  effect: AppliedCombatEffect,
  mechanics: CombatStatusMechanics | undefined,
): void {
  for (const operation of mechanics?.operations ?? []) {
    if (operation.trigger !== 'on_apply') continue;
    switch (operation.operation) {
      case 'transform_actor':
        if (operation.restoreOnExpire && !effect.actorRestore) {
          effect.actorRestore = {
            side: target.side,
            speciesId: target.speciesId,
            tags: [...target.tags],
            heightMeters: target.heightMeters ?? null,
          };
        }
        if (operation.speciesId) target.speciesId = operation.speciesId;
        if (operation.side === 'source') target.side = source.side;
        if (operation.tags) {
          target.tags = operation.replaceTags
            ? [...new Set(operation.tags)]
            : [...new Set([...target.tags, ...operation.tags])];
        }
        if (operation.heightMeters !== undefined) target.heightMeters = operation.heightMeters;
        break;
      case 'grant_guarantees': {
        const recipient = operation.target === 'self' ? target : source;
        // applyStatus normalizes potency before invoking on-apply operations.
        const granted = Math.max(
          0,
          Math.floor(
            effectiveAttribute(recipient, operation.attribute) *
              operation.amountPerAttribute *
              effect.potency!,
          ),
        );
        const current = recipient.guarantees ?? { hits: 0, semiHits: 0, evasions: 0 };
        recipient.guarantees = {
          ...current,
          [operation.guarantee]: current[operation.guarantee] + granted,
        };
        break;
      }
    }
  }
}

function restoreActorTransformation(actor: CombatActor, effect: AppliedCombatEffect): void {
  if (!effect.actorRestore) return;
  actor.side = effect.actorRestore.side;
  actor.speciesId = effect.actorRestore.speciesId;
  actor.tags = [...effect.actorRestore.tags];
  if (Object.hasOwn(effect.actorRestore, 'heightMeters')) {
    if (
      effect.actorRestore.heightMeters === null ||
      effect.actorRestore.heightMeters === undefined
    ) {
      delete actor.heightMeters;
    } else {
      actor.heightMeters = effect.actorRestore.heightMeters;
    }
  }
  delete effect.actorRestore;
}

function removeActorEffects(
  actor: CombatActor,
  predicate: (effect: AppliedCombatEffect) => boolean,
): AppliedCombatEffect[] {
  const removed = actor.effects.filter(predicate);
  if (removed.length === 0) return removed;
  for (const effect of removed) restoreActorTransformation(actor, effect);
  actor.effects = actor.effects.filter((effect) => !removed.includes(effect));
  return removed;
}

function reduceStatusPotency(
  status: AppliedCombatEffect,
  amount: number,
  preferredSourceId?: string,
): number {
  const current = Math.max(1, Math.floor(status.potency ?? 1));
  const consumed = Math.max(0, Math.floor(amount));
  const remaining = Math.max(0, current - consumed);
  status.potency = remaining;
  if (!status.sourcePotencies) return remaining;

  let amountToRemove = Math.min(current, consumed);
  const sourcePotencies = { ...status.sourcePotencies };
  const removeFromSource = (sourceId: string): void => {
    const sourcePotency = sourcePotencies[sourceId]!;
    const sourceRemoved = Math.min(sourcePotency, amountToRemove);
    const sourceRemaining = sourcePotency - sourceRemoved;
    if (sourceRemaining > 0) sourcePotencies[sourceId] = sourceRemaining;
    else delete sourcePotencies[sourceId];
    amountToRemove -= sourceRemoved;
  };

  if (preferredSourceId && sourcePotencies[preferredSourceId] !== undefined) {
    removeFromSource(preferredSourceId);
  }
  const untracked = status.untrackedPotency ?? 0;
  const untrackedRemoved = Math.min(untracked, amountToRemove);
  status.untrackedPotency = untracked - untrackedRemoved;
  amountToRemove -= untrackedRemoved;
  for (const sourceId of Object.keys(sourcePotencies).sort()) {
    if (amountToRemove <= 0) break;
    removeFromSource(sourceId);
  }
  status.sourcePotencies = sourcePotencies;
  return remaining;
}

function setStatusPotency(
  status: AppliedCombatEffect,
  potency: number,
  preferredSourceId?: string,
): void {
  const current = Math.max(1, Math.floor(status.potency ?? 1));
  const next = Math.max(1, Math.floor(potency));
  if (next < current) {
    reduceStatusPotency(status, current - next, preferredSourceId);
    return;
  }
  if (next > current && status.sourcePotencies) {
    const increase = next - current;
    if (preferredSourceId) {
      status.sourcePotencies = {
        ...status.sourcePotencies,
        [preferredSourceId]: (status.sourcePotencies[preferredSourceId] ?? 0) + increase,
      };
    } else {
      status.untrackedPotency = (status.untrackedPotency ?? 0) + increase;
    }
  }
  status.potency = next;
}

function reconcileStatusPotencySources(status: AppliedCombatEffect): void {
  if (!status.sourcePotencies) return;
  const potency = Math.max(1, Math.floor(status.potency ?? 1));
  let untracked = Math.max(0, Math.floor(status.untrackedPotency ?? 0));
  const sourcePotencies: Record<string, number> = {};
  for (const [sourceId, sourcePotency] of Object.entries(status.sourcePotencies)) {
    const normalized = Math.max(0, Math.floor(sourcePotency ?? 0));
    if (normalized > 0) sourcePotencies[sourceId] = normalized;
  }
  let amountToRemove = Math.max(
    0,
    untracked + Object.values(sourcePotencies).reduce((total, value) => total + value, 0) - potency,
  );
  const untrackedRemoved = Math.min(untracked, amountToRemove);
  untracked -= untrackedRemoved;
  amountToRemove -= untrackedRemoved;
  for (const sourceId of Object.keys(sourcePotencies).sort()) {
    if (amountToRemove <= 0) break;
    const sourcePotency = sourcePotencies[sourceId]!;
    const sourceRemoved = Math.min(sourcePotency, amountToRemove);
    const sourceRemaining = sourcePotency - sourceRemoved;
    if (sourceRemaining > 0) sourcePotencies[sourceId] = sourceRemaining;
    else delete sourcePotencies[sourceId];
    amountToRemove -= sourceRemoved;
  }
  const trackedPotency = Object.values(sourcePotencies).reduce((total, value) => total + value, 0);
  untracked += Math.max(0, potency - untracked - trackedPotency);
  status.potency = potency;
  if (untracked > 0 || status.untrackedPotency !== undefined) {
    status.untrackedPotency = untracked;
  } else {
    delete status.untrackedPotency;
  }
  status.sourcePotencies = sourcePotencies;
}

function statusIsImmune(
  target: CombatActor,
  effect: AppliedCombatEffect,
  tagRegistry: EnemyTagDefinition[] | undefined,
  sourceActor: CombatActor,
  statusRegistry: CombatStatusDefinition[] = CORE_STATUS_REGISTRY,
): boolean {
  if (
    !target.statusImmunityExemptions?.includes(effect.id) &&
    (target.statusImmunities?.includes(effect.id) ||
      target.statusImmunityCategories?.includes(effect.category))
  ) {
    return true;
  }
  const mechanics = resolveStatusMechanics(effect, statusRegistry);
  const rules = evaluateTagEffects(
    target.tags,
    'status.incoming',
    {
      status: mechanics ? { ...effect, mechanics } : effect,
      actor: sourceActor,
      tagOwner: target,
      source: sourceActor,
      attacker: sourceActor,
      defender: target,
      target,
    },
    tagRegistry,
  );
  return rules.some(
    (rule) =>
      rule.type === 'status_immunity' &&
      (rule.value === effect.id ||
        rule.value === effect.category ||
        (rule.value === 'energy' && effect.source?.kind === 'effect')),
  );
}

function shareNearbyStatus(
  state: CombatState,
  source: CombatActor,
  target: CombatActor,
  status: AppliedCombatEffect,
  nowMs: number,
): void {
  for (const observer of state.actors) {
    if (observer.id === target.id || observer.state !== 'alive') continue;
    const distance =
      Math.abs(observer.position.x - source.position.x) +
      Math.abs(observer.position.y - source.position.y);
    if (distance > 1) continue;
    const rules = onlyAvailableTagEffects(
      observer,
      evaluateTagEffects(
        observer.tags,
        'status.nearby_applied',
        {
          actor: observer,
          source,
          applier: source,
          target,
          status,
          distance,
          environment: state.environment,
        },
        state.tagRegistry,
      ),
    );
    for (const rule of rules) {
      let appliedStatusId: string | undefined;
      if (rule.type === 'copy_status' && rule.value === true) {
        // applyStatus has already assigned the original applier before this observer event.
        const copied = { ...status };
        if (statusIsImmune(observer, copied, state.tagRegistry, source, state.statusRegistry))
          continue;
        if (
          !applyStatus(
            observer,
            copied,
            nowMs,
            source,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
            false,
          )
        ) {
          continue;
        }
        appliedStatusId = copied.id;
      } else if (rule.type === 'status_stack') {
        const configuration = rule.value as StatusStackConfiguration;
        if (
          !applyStatusStackReaction(state, observer, observer, rule, { actor: observer, source })
        ) {
          continue;
        }
        appliedStatusId = configuration.status.id;
      } else if (
        rule.type === 'on_self_effect' &&
        typeof rule.value === 'object' &&
        rule.value !== null
      ) {
        const payload = sourcedStatus(rule.value as AppliedCombatEffect, {
          kind: 'race',
          id: rule.tagId,
        });
        if (
          statusIsImmune(observer, payload, state.tagRegistry, source, state.statusRegistry) ||
          !applyStatus(
            observer,
            payload,
            nowMs,
            observer,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
            false,
          )
        ) {
          continue;
        }
        appliedStatusId = payload.id;
      } else {
        continue;
      }
      if (hasTagUsageConstraint(rule)) recordTagEffectUse(observer, rule);
      createLog(state, {
        timeMs: nowMs,
        kind: 'action_skipped',
        actorId: source.id,
        targetId: observer.id,
        hit: true,
        evaded: false,
        blocked: false,
        damageInitial: 0,
        damageFinal: 0,
        modifiers: [],
        tagInteractions: interactionLogs([rule]),
        resourceChanges: [],
        effectsApplied: [
          rule.type === 'copy_status'
            ? `copied:${status.id}`
            : `${observer.id}:${appliedStatusId!}`,
        ],
        killed: false,
        message:
          rule.type === 'copy_status'
            ? `${observer.name} compartilha ${status.id} de ${source.name}.`
            : `${observer.name} reage a ${status.id} observado perto de ${source.name}.`,
      });
    }
  }
}

function damageToBars(
  target: CombatActor,
  damage: number,
  tenacityMultiplier = 1,
  resistancePenetration = 0,
  trueDamage = false,
  tagRegistry?: EnemyTagDefinition[],
  nonlethalHpFloor?: number,
): {
  hpLoss: number;
  tenacityLoss: number;
  killed: boolean;
  preventedLethal: boolean;
  resurrected: boolean;
  revivalKind?: 'racial' | 'soul-anchor';
  revivalRules: TagEffect[];
} {
  let hpLoss = damage;
  let tenacityLoss = 0;
  if (!trueDamage && target.tenacity.current > 0) {
    hpLoss = Math.floor(damage / 2);
    tenacityLoss = Math.floor((damage / 2) * tenacityMultiplier);
    const bypassedTenacity = Math.min(tenacityLoss, Math.floor(resistancePenetration * 10));
    hpLoss += bypassedTenacity;
    tenacityLoss -= bypassedTenacity;
  }
  const hpBefore = target.hp.current;
  const tenacityBefore = target.tenacity.current;
  target.hp.current = Math.max(0, target.hp.current - hpLoss);
  target.tenacity.current = Math.max(0, target.tenacity.current - tenacityLoss);
  const wouldBeKilled = target.hp.current <= 0 && (target.tenacity.current <= 0 || trueDamage);
  let preventedLethal = false;
  if (nonlethalHpFloor !== undefined && target.hp.current < nonlethalHpFloor) {
    target.hp.current = Math.min(hpBefore, nonlethalHpFloor);
    if (wouldBeKilled) target.tenacity.current = 0;
    preventedLethal = true;
  }
  let killed = target.hp.current <= 0 && (target.tenacity.current <= 0 || trueDamage);
  let resurrected = false;
  let revivalKind: 'racial' | 'soul-anchor' | undefined;
  const revivalRules = killed
    ? onlyAvailableTagEffects(
        target,
        evaluateTagEffects(
          target.tags,
          'revival.attempt',
          { actor: target, target, defender: target, damage: { amount: damage } },
          tagRegistry,
        ),
      ).filter((effect) => effect.type === 'revival_forbidden' && effect.value === true)
    : [];
  if (killed) {
    const revivalCharges = target.revivalCharges ?? 0;
    if (revivalRules.length > 0) {
      target.state = 'dead';
    } else if (
      revivalCharges > 0 &&
      hpBefore / target.hp.maximum > (target.revivalThresholdRatio ?? 0)
    ) {
      target.hp.current = 1;
      target.tenacity.current = 0;
      target.revivalCharges = revivalCharges - 1;
      resurrected = true;
      revivalKind = 'racial';
      killed = false;
    } else if (target.soulAnchorAvailable) {
      target.hp.current = 1;
      target.tenacity.current = 0;
      target.soulAnchorAvailable = false;
      target.soulAnchorUsed = true;
      resurrected = true;
      revivalKind = 'soul-anchor';
      killed = false;
    } else {
      target.state = 'dead';
    }
  }
  return {
    hpLoss: hpBefore - target.hp.current,
    tenacityLoss: tenacityBefore - target.tenacity.current,
    killed,
    preventedLethal,
    resurrected,
    revivalKind,
    revivalRules,
  };
}

function createLog(state: CombatState, entry: Omit<CombatLogEntry, 'id'>): CombatLogEntry {
  const event: CombatLogEntry = { ...entry, id: `${state.id}:event:${state.nextEventNumber}` };
  state.nextEventNumber += 1;
  state.log.push(event);
  return event;
}

function expireEffects(state: CombatState, atMs: number): void {
  for (const actor of state.actors) {
    const expired = removeActorEffects(
      actor,
      (effect) =>
        (effect.expiresAt !== undefined && effect.expiresAt <= atMs) ||
        (effect.expiresAtWorldTime !== undefined &&
          state.worldTimeStartMs !== undefined &&
          effect.expiresAtWorldTime <= state.worldTimeStartMs + atMs),
    );
    reconcileStatusDerivedBars(actor);
    for (const effect of expired) {
      const expirationAction: CombatAction = {
        id: `system:status-expiration:${effect.id}`,
        name: `Expiração de ${effect.id}`,
        kind: 'support',
        target: 'self',
        intervalMs: 0,
        accuracy: 100,
      };
      const reactions = runStatusAppliedReactions(
        state,
        actor,
        actor,
        expirationAction,
        effect,
        'status.removed',
        null,
        { cause: 'expired' },
      );
      createLog(state, {
        timeMs: atMs,
        kind: 'action_skipped',
        actorId: actor.id,
        hit: false,
        evaded: false,
        blocked: false,
        damageInitial: 0,
        damageFinal: 0,
        modifiers: [],
        tagInteractions: reactions.rules.map((rule) => ({
          tagId: rule.tagId,
          ruleId: rule.ruleId,
          interactionId: rule.interactionId,
          reason: 'reação ao status expirado',
        })),
        resourceChanges: [],
        effectsApplied: reactions.applied,
        killed: false,
        message: `Efeito expirado: ${effect.id}.`,
      });
    }
  }
}

function scheduleNext(
  state: CombatState,
  actor: CombatActor,
  action: CombatAction | undefined,
): void {
  const interval = action?.intervalMs ?? DEFAULT_INTERVAL_MS;
  const scheduleEffects = evaluateTagEffects(
    actor.tags,
    'action.schedule',
    { actor: actorView(actor, state.actors), action, environment: state.environment },
    state.tagRegistry,
  );
  const speedMultiplier = scheduleEffects
    .filter(
      (effect) => effect.type === 'action_interval_multiplier' && typeof effect.value === 'number',
    )
    .reduce((product, effect) => product * Number(effect.value), 1);
  const dayEffects = evaluateTagEffects(
    actor.tags,
    'environment.tick',
    { actor: actorView(actor, state.actors), environment: state.environment },
    state.tagRegistry,
  );
  const ignoresEnvironmentTime = dayEffects.some(
    (effect) =>
      effect.type === 'environment_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      (effect.value as { ignoreActionIntervalMultiplier?: unknown })
        .ignoreActionIntervalMultiplier === true,
  );
  const environmentMultiplier = dayEffects
    .filter(
      (effect) =>
        effect.type === 'environment_modifier' &&
        typeof effect.value === 'object' &&
        effect.value !== null &&
        typeof (effect.value as { actionIntervalMultiplier?: unknown }).actionIntervalMultiplier ===
          'number',
    )
    .reduce(
      (product, effect) =>
        product *
        Number((effect.value as { actionIntervalMultiplier: number }).actionIntervalMultiplier),
      1,
    );
  const temporalEnvironmentMultiplier = ignoresEnvironmentTime
    ? 1
    : environmentalActionIntervalMultiplier(state.environment);
  const speed = Math.max(
    1,
    effectiveAttribute(actor, 'speed') * (actor.mount?.speedMultiplier ?? 1),
  );
  if (actor.mount && !Number.isSafeInteger(Math.floor(speed))) {
    throw new Error(`Combat actor ${actor.id} has an unsafe mounted Speed.`);
  }
  if (actor.mount) actor.mount.speed = Math.max(1, Math.floor(speed));
  const statusIntervalMultiplier = statusModifiedValue(actor, 'action_interval', 1, {
    actionProperties: action?.properties ?? [],
  });
  actor.nextEventAt =
    state.nowMs +
    Math.max(
      1,
      Math.floor(
        interval *
          (REFERENCE_SPEED / speed) *
          speedMultiplier *
          environmentMultiplier *
          temporalEnvironmentMultiplier *
          statusIntervalMultiplier,
      ),
    );
}

function environmentEffectsBlockHealing(effects: TagEffect[]): boolean {
  return effects.some(
    (effect) =>
      effect.type === 'environment_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      (effect.value as { healingBlocked?: unknown }).healingBlocked === true,
  );
}

function environmentBlocksHealing(state: CombatState, actor: CombatActor): boolean {
  return environmentEffectsBlockHealing(
    evaluateTagEffects(
      actor.tags,
      'environment.tick',
      { actor: actorView(actor, state.actors), environment: state.environment },
      state.tagRegistry,
    ),
  );
}

function applyAreaEffect(
  state: CombatState,
  source: CombatActor,
  effect: TagEffect,
  action?: CombatAction,
): string[] {
  const configuration = effect.value as AreaEffectConfiguration;
  const costStatus = configuration.cost
    ? source.effects.find(({ id }) => id === configuration.cost!.statusId)
    : undefined;
  const availableCost = costStatus ? Math.max(1, costStatus.potency ?? 1) : 0;
  const effectiveCost = configuration.cost
    ? effectiveStatusCost(state, source, action, configuration.cost.amount)
    : 0;
  if (configuration.cost && effectiveCost > 0 && (!costStatus || availableCost < effectiveCost))
    return [];
  const sourceStatus = configuration.sourcePotencyStatusId
    ? source.effects.find(({ id }) => id === configuration.sourcePotencyStatusId)
    : undefined;
  const sourceStacks = sourceStatus ? Math.max(1, sourceStatus.potency ?? 1) : 0;
  const potencyPerStack = configuration.potencyPerStack ?? 0;
  const targets = state.actors
    .filter((target) => {
      if (target.state !== 'alive') return false;
      if (configuration.scope === 'same_side' && target.side !== source.side) return false;
      if (configuration.scope === 'opposing_side' && target.side === source.side) return false;
      if (configuration.excludeTargetTags?.some((tag) => target.tags.includes(tag))) return false;
      if (
        configuration.groundedTargetsOnly &&
        (target.tags.includes('base:flying') ||
          target.movementState === 'airborne' ||
          target.movementState === 'flying')
      ) {
        return false;
      }
      const distance =
        Math.abs(target.position.x - source.position.x) +
        Math.abs(target.position.y - source.position.y);
      return distance <= configuration.range;
    })
    .sort((left, right) => left.id.localeCompare(right.id));
  const applied: string[] = [];
  for (const target of targets) {
    if (target.id !== source.id && configuration.movement) {
      const distance = Math.floor(
        (configuration.movement.baseDistance ?? 0) +
          sourceStacks * (configuration.movement.distancePerStack ?? 0),
      );
      if (!Number.isSafeInteger(distance)) {
        throw new Error('Area movement distance exceeds the safe integer range.');
      }
      if (distance > 0) {
        const movement = applyMovement(state, source, target, {
          kind: configuration.movement.kind,
          distance,
        });
        applied.push(`${target.id}:${movement.effect}`);
      }
    }
    for (const definition of configuration.statuses) {
      const basePotency =
        definition.potency === undefined || definition.potency === 0 ? 1 : definition.potency;
      const potency = Math.floor(basePotency + sourceStacks * potencyPerStack);
      if (!Number.isSafeInteger(potency) || potency < 0) {
        throw new Error('Area status potency exceeds the safe integer range.');
      }
      const status = sourcedStatus(
        {
          ...definition,
          potency,
          counter: definition.counter === 0 ? 1 : (definition.counter ?? 1),
        },
        { kind: 'race', id: effect.tagId },
      );
      if (
        statusIsImmune(target, status, state.tagRegistry, source, state.statusRegistry) ||
        !applyStatus(
          target,
          status,
          state.nowMs,
          source,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        continue;
      }
      applied.push(`${target.id}:${status.id}`);
      if (action) {
        const reactions = runStatusAppliedReactions(state, source, target, action, status);
        applied.push(...reactions.applied);
      }
    }
  }
  for (const definition of configuration.selfStatuses ?? []) {
    const basePotency =
      definition.potency === undefined || definition.potency === 0 ? 1 : definition.potency;
    const potency = Math.floor(basePotency + sourceStacks * potencyPerStack);
    if (!Number.isSafeInteger(potency) || potency < 0) {
      throw new Error('Area status potency exceeds the safe integer range.');
    }
    const status = sourcedStatus(
      {
        ...definition,
        potency,
        counter: definition.counter === 0 ? 1 : (definition.counter ?? 1),
      },
      { kind: 'race', id: effect.tagId },
    );
    if (
      statusIsImmune(source, status, state.tagRegistry, source, state.statusRegistry) ||
      !applyStatus(
        source,
        status,
        state.nowMs,
        source,
        state.tagRegistry,
        state.statusRegistry ?? CORE_STATUS_REGISTRY,
        state.resolvingActorId,
        1,
        state,
      )
    ) {
      continue;
    }
    applied.push(`${source.id}:${status.id}`);
    if (action) {
      const reactions = runStatusAppliedReactions(state, source, source, action, status);
      applied.push(...reactions.applied);
    }
  }
  if (applied.length > 0 && configuration.cost && costStatus && effectiveCost > 0) {
    const remaining = Math.floor(availableCost - effectiveCost);
    if (remaining <= 0) {
      const removed = removeActorEffects(source, (candidate) => candidate === costStatus);
      const costAction =
        action ??
        ({
          id: `system:area-effect:${effect.id}`,
          name: `Área de efeito (${effect.id})`,
          kind: 'support',
          target: 'self',
          intervalMs: 0,
          accuracy: 100,
        } satisfies CombatAction);
      const reactions = runStatusRemovedReactions(
        state,
        source,
        source,
        costAction,
        removed,
        'area_effect',
        'consumed',
      );
      applied.push(...reactions.applied);
    } else {
      reduceStatusPotency(costStatus, effectiveCost);
    }
    applied.push(`status-consumed:${configuration.cost.statusId}`);
    if (configuration.cost.statusId === 'core:charge') {
      applied.push(`charge-consumed:${configuration.cost.statusId}`);
    }
  }
  return applied;
}

function applyEnvironmentalEffects(state: CombatState, actor: CombatActor): string[] {
  const effects = evaluateTagEffects(
    actor.tags,
    'environment.tick',
    { actor: actorView(actor, state.actors), environment: state.environment },
    state.tagRegistry,
  );
  const applied: string[] = [];
  const environmentAction: CombatAction = {
    id: 'system:environment-tick',
    name: 'Efeito ambiental',
    kind: 'support',
    target: 'self',
    intervalMs: 0,
    accuracy: 100,
  };
  const healingBlocked = environmentEffectsBlockHealing(effects);
  if (
    actor.regenerationPerAction &&
    !actor.blockRegeneration &&
    !healingBlocked &&
    !actor.effects.some((effect) => effect.id === 'base:regeneration-suppressed')
  ) {
    const before = actor.hp.current;
    actor.hp.current = Math.min(actor.hp.maximum, actor.hp.current + actor.regenerationPerAction);
    if (actor.hp.current > before) {
      applied.push(`regeneration:${actor.hp.current - before}`);
    }
  }
  for (const effect of effects) {
    if (effect.type === 'area_effect') {
      applied.push(...applyAreaEffect(state, actor, effect));
      continue;
    }
    if (effect.type === 'hazard_awareness' && state.environment.hazard) {
      applied.push(`hazard-awareness:${state.environment.hazard}`);
      continue;
    }
    if (
      effect.type === 'environment_status' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const status = sourcedStatus(effect.value as AppliedCombatEffect, {
        kind: 'race',
        id: effect.tagId,
      });
      if (
        !statusIsImmune(actor, status, state.tagRegistry, actor, state.statusRegistry) &&
        applyStatus(
          actor,
          status,
          state.nowMs,
          actor,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        applied.push(`${actor.id}:${status.id}`);
      }
      continue;
    }
    if (
      effect.type === 'status_remove' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const removal = applyStatusRemoveReaction(state, actor, actor, effect, environmentAction);
      applied.push(...removal.applied);
      continue;
    }
    if (
      effect.type === 'environment_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      applied.push(`environment:${effect.tagId}:${JSON.stringify(effect.value)}`);
      continue;
    }
    if (!healingBlocked && effect.type === 'regeneration' && typeof effect.value === 'number') {
      const before = actor.hp.current;
      actor.hp.current = Math.min(actor.hp.maximum, actor.hp.current + Math.floor(effect.value));
      if (actor.hp.current > before) {
        applied.push(`regeneration:${actor.hp.current - before}`);
      }
      continue;
    }
    if (
      !healingBlocked &&
      effect.type === 'max_hp_regeneration' &&
      typeof effect.value === 'number'
    ) {
      const before = actor.hp.current;
      actor.hp.current = Math.min(
        actor.hp.maximum,
        actor.hp.current + Math.floor(actor.hp.maximum * effect.value),
      );
      if (actor.hp.current > before) {
        applied.push(`max_hp_regeneration:${actor.hp.current - before}`);
      }
    }
  }
  return applied;
}

function actionProperties(action: CombatAction): string[] {
  return [
    ...new Set([
      ...(action.kind === 'area' ? ['area'] : []),
      ...(action.properties ?? []),
      ...(action.damage?.properties ?? []),
    ]),
  ];
}

function isTargetBlocked(
  target: CombatActor,
  action: CombatAction,
  attacker: CombatActor,
  tagRegistry?: EnemyTagDefinition[],
  environment: CombatEnvironment = {},
): TagEffect[] {
  const context = () => ({
    attack: {
      channel:
        action.damage?.channel ??
        (action.kind === 'magic'
          ? 'magical'
          : ['attack', 'ranged', 'area', 'combo'].includes(action.kind)
            ? 'physical'
            : undefined),
      properties: actionProperties(action),
    },
    attacker: actorView(attacker, [attacker, target]),
    defender: { ...actorView(target, [attacker, target]), side: target.side },
    target: { ...actorView(target, [attacker, target]), side: target.side },
    action,
    environment,
  });
  const tracking = evaluateTagEffects(attacker.tags, 'targeting.check', context(), tagRegistry);
  const bypassedTargetGates = new Set(
    tracking
      .filter((effect) => effect.type === 'target_gate_bypass' && typeof effect.value === 'string')
      .map((effect) => effect.value as string),
  );
  if (tracking.some((effect) => effect.type === 'reveal_target' && effect.value === true)) {
    target.revealed = true;
  }
  const environmentalTargetEffects = (): TagEffect[] => {
    const isDark =
      environment.hazard === 'darkness' || environment.hazards?.includes('darkness') === true;
    if (!isDark) return [];
    return [
      {
        type: 'target_gate',
        value: {
          requiredProperties: ['area', 'illuminated', 'revealing', 'tracking'],
        },
        tagId: 'environment:darkness',
        ruleId: 'darkness-visibility',
        event: 'targeting.check',
        interactionId: 'environment:darkness',
        potency: 1,
        priority: 100,
        origin: 'core:environment',
      },
    ];
  };
  const evaluateTargetEffects = () => [
    ...evaluateTagEffects(target.tags, 'targeting.check', context(), tagRegistry),
    ...environmentalTargetEffects(),
  ];
  let effects = evaluateTargetEffects();
  if (effects.some((effect) => effect.type === 'reveal_target' && effect.value === true)) {
    target.revealed = true;
    effects = evaluateTargetEffects();
  }
  return effects.filter((effect) => {
    if (effect.type === 'reveal_target' && effect.value === true) {
      target.revealed = true;
      return false;
    }
    if (effect.type !== 'target_gate') {
      return false;
    }
    if (bypassedTargetGates.has(effect.interactionId)) return false;
    const required =
      (effect as TagEffect & { requiredProperties?: unknown }).requiredProperties ??
      (typeof effect.value === 'object' && effect.value !== null
        ? (effect.value as { requiredProperties?: unknown }).requiredProperties
        : undefined);
    return (
      Array.isArray(required) &&
      !required.some((property) => actionProperties(action).includes(String(property)))
    );
  });
}

function applyModifiers(
  initial: number,
  modifiers: DamageModifier[],
): { amount: number; records: CombatLogEntry['modifiers'] } {
  let amount = initial;
  const records: CombatLogEntry['modifiers'] = [];
  for (const modifier of resolvedModifiers(modifiers)) {
    amount = modifier.operation === 'add' ? amount + modifier.value : amount * modifier.value;
    records.push({
      id: modifier.id,
      source: `${modifier.origin.kind}:${modifier.origin.id}`,
      stage: 'damage',
      value: modifier.value,
    });
  }
  return { amount: Math.max(0, amount), records };
}

function matchingNonlethalTargetEffects(
  attacker: CombatActor,
  defender: CombatActor,
  effects: TagEffect[],
): TagEffect[] {
  const matches: TagEffect[] = [];
  for (const effect of effects) {
    if (effect.type !== 'nonlethal_target') continue;
    const value = effect.value as {
      statusId: string;
      source: 'attacker' | 'any';
      beforeActions: number;
    };
    const actionCount = attacker.actionsTaken ?? 0;
    if (actionCount >= value.beforeActions) {
      if (attacker.nonlethalTargets) delete attacker.nonlethalTargets[effect.ruleId];
      continue;
    }
    const markedBySource = defender.effects.some(
      (status) =>
        status.id === value.statusId &&
        (value.source === 'any' || status.sourceActorId === attacker.id),
    );
    if (markedBySource) {
      attacker.nonlethalTargets ??= {};
      attacker.nonlethalTargets[effect.ruleId] = defender.id;
    }
    if (markedBySource || attacker.nonlethalTargets?.[effect.ruleId] === defender.id) {
      matches.push(effect);
    }
  }
  return matches;
}

function preventLethalAttack(
  attacker: CombatActor,
  defender: CombatActor,
  action: CombatAction,
  effects: TagEffect[],
): number | undefined {
  const nonlethalRules = effects.filter((effect) => effect.type === 'nonlethal_attack');
  if (nonlethalRules.length === 0) return undefined;
  const racialAction =
    (action.origin ?? action.damage?.origin)?.kind === 'race' ||
    actionProperties(action).includes('racial');
  const lethalDefense =
    !racialAction &&
    nonlethalRules.every(
      (effect) =>
        typeof effect.value === 'object' &&
        effect.value !== null &&
        (effect.value as { allowLethalInDefense?: unknown }).allowLethalInDefense === true,
    ) &&
    (attacker.hostileAggressorIds ?? []).includes(defender.id);
  if (lethalDefense) return undefined;
  const hpRatio = nonlethalRules.reduce((maximum, effect) => {
    const value = effect.value as { minimumTargetHpRatio?: number };
    return Math.max(maximum, value.minimumTargetHpRatio ?? 0);
  }, 0);
  return Math.min(defender.hp.current, Math.max(1, Math.floor(defender.hp.maximum * hpRatio)));
}

function applyDamage(
  state: CombatState,
  attacker: CombatActor,
  defender: CombatActor,
  action: CombatAction,
): Omit<CombatLogEntry, 'id' | 'timeMs' | 'actorId' | 'targetId' | 'actionId' | 'kind'> {
  const baseDamage = action.damage!;
  const scaling = baseDamage.attributeScaling;
  const attackAttribute = scaling
    ? statusModifiedValue(
        attacker,
        'offensive_attribute',
        effectiveAttribute(attacker, scaling.attribute),
        { attribute: scaling.attribute, actionProperties: actionProperties(action) },
      )
    : 0;
  const dynamicAttributeBonus = scaling
    ? Math.floor(attackAttribute * scaling.perPoint) -
      Math.floor(scaling.baseValue * scaling.perPoint)
    : 0;
  const preModifierDamage =
    baseDamage.targetMaxHpFraction === undefined
      ? baseDamage.amount + dynamicAttributeBonus
      : Math.floor(defender.hp.maximum * baseDamage.targetMaxHpFraction);
  const damage = {
    ...baseDamage,
    amount: Math.max(0, preModifierDamage),
    properties: actionProperties(action),
  };
  const interactions: TagEffect[] = [];
  const initial = damage.amount;
  const energyPath = attacker.energyPath ?? '';
  const energyPathMultiplier =
    damage.energyPathMultipliers?.[energyPath] ?? damage.energyPathMultipliers?.['*'];
  const damageModifiers =
    energyPathMultiplier === undefined
      ? (damage.modifiers ?? [])
      : [
          ...(damage.modifiers ?? []),
          {
            id: `energy-path:${energyPath || 'unspecified'}`,
            operation: 'multiply' as const,
            value: energyPathMultiplier,
            potency: 1,
            origin: damage.origin,
          },
        ];
  const attackResult = applyModifiers(initial, damageModifiers);
  let modified = attackResult.amount;
  const modifierLogs = [...attackResult.records];
  const beforeStatusOutgoing = modified;
  modified = statusModifiedValue(attacker, 'outgoing_damage', modified, {
    channel: damage.channel,
    opponent: defender,
    actionProperties: damage.properties,
  });
  if (modified !== beforeStatusOutgoing) {
    modifierLogs.push({
      id: 'status-outgoing-damage',
      source: 'status',
      stage: 'damage-modifier',
      value: modified - beforeStatusOutgoing,
    });
  }
  const attackerEffects = evaluateTagEffects(
    attacker.tags,
    'attack.outgoing',
    { damage, attacker, defender, action },
    state.tagRegistry,
  );
  const nonlethalTargetEffects = matchingNonlethalTargetEffects(
    attacker,
    defender,
    attackerEffects,
  );
  const nonlethalTarget = nonlethalTargetEffects.length > 0;
  interactions.push(...nonlethalTargetEffects);
  const nonlethalAttackEffects = onlyAvailableTagEffects(attacker, attackerEffects).filter(
    (effect) => effect.type === 'nonlethal_attack',
  );
  const nonlethalAttackHpFloor = preventLethalAttack(
    attacker,
    defender,
    action,
    nonlethalAttackEffects,
  );
  interactions.push(...nonlethalAttackEffects);
  const attackStatModifiers = onlyAvailableTagEffects(attacker, attackerEffects).filter(
    (effect) => effect.type === 'attack_stat_modifier',
  );
  const declaredPenetration = attackStatModifiers.reduce((total, effect) => {
    const value = effect.value as { resistancePenetration?: number };
    return total + (value.resistancePenetration ?? 0);
  }, 0);
  for (const effect of attackStatModifiers) {
    if (hasTagUsageConstraint(effect)) recordTagEffectUse(attacker, effect);
    interactions.push(effect);
    const value = effect.value as { resistancePenetration?: number };
    const resistancePenetration = value.resistancePenetration ?? 0;
    if (resistancePenetration > 0) {
      modifierLogs.push({
        id: effect.ruleId,
        source: effect.tagId,
        stage: 'defense',
        value: resistancePenetration,
      });
    }
  }
  const outgoing = combineTagMultipliers(attackerEffects, damage, defender, state.environment);
  for (const { effect, multiplier } of outgoing) {
    modified *= multiplier;
    interactions.push(effect);
    modifierLogs.push({
      id: effect.ruleId,
      source: effect.tagId,
      stage: 'damage-modifier',
      value: multiplier,
    });
  }
  const incomingEffects =
    damage.channel === 'true'
      ? []
      : onlyAvailableTagEffects(
          defender,
          evaluateTagEffects(
            defender.tags,
            'damage.incoming',
            {
              damage: { ...damage, modifiedAmount: modified },
              attacker,
              defender: {
                ...defender,
                affinityElement: defender.affinityElement,
                lastDamageChannel: defender.lastDamageChannel,
              },
              target: defender,
              action,
              environment: state.environment,
            },
            state.tagRegistry,
          ),
        );
  const tagMultipliers = combineTagMultipliers(
    incomingEffects,
    damage,
    defender,
    state.environment,
  );
  for (const { effect, multiplier } of tagMultipliers) {
    modified *= multiplier;
    interactions.push(effect);
    if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
    modifierLogs.push({
      id: effect.ruleId,
      source: effect.tagId,
      stage: 'state-modifier',
      value: multiplier,
    });
  }
  const matchingStateEffects = new Map<string, AppliedCombatEffect>();
  for (const effect of damage.channel === 'true' ? [] : defender.effects) {
    if (
      effect.damageMultiplier &&
      (!effect.damageChannel || effect.damageChannel === damage.channel)
    ) {
      const existing = matchingStateEffects.get(effect.id);
      if (!existing || (effect.potency ?? 1) > (existing.potency ?? 1)) {
        matchingStateEffects.set(effect.id, effect);
      } else {
        continue;
      }
    } else {
      continue;
    }
  }
  const effectiveDamage =
    actionProperties(action).some((property) =>
      ['effective', 'super-effective'].includes(property),
    ) ||
    [...outgoing, ...tagMultipliers].some(({ multiplier }) => multiplier > 1) ||
    [...matchingStateEffects.values()].some((effect) => effect.damageMultiplier! > 1);
  for (const effect of matchingStateEffects.values()) {
    modified *= effect.damageMultiplier!;
    modifierLogs.push({
      id: effect.id,
      source: effect.source ? `${effect.source.kind}:${effect.source.id}` : 'status',
      stage: 'state-modifier',
      value: effect.damageMultiplier!,
    });
  }
  if (damage.channel !== 'true') {
    const beforeStatusIncoming = modified;
    modified = statusModifiedValue(defender, 'incoming_damage', modified, {
      channel: damage.channel,
      opponent: attacker,
      actionProperties: damage.properties,
    });
    if (modified !== beforeStatusIncoming) {
      modifierLogs.push({
        id: 'status-incoming-damage',
        source: 'status',
        stage: 'state-modifier',
        value: modified - beforeStatusIncoming,
      });
    }
  }
  const absorption =
    damage.channel === 'true'
      ? undefined
      : incomingEffects.find(
          (effect) =>
            effect.type === 'resource_absorption' &&
            typeof effect.value === 'object' &&
            effect.value !== null &&
            tagEffectAvailable(defender, effect),
        );
  const absorbedAmount = absorption && modified > 0 ? modified : 0;
  if (absorbedAmount > 0 && absorption) {
    modified = 0;
    if (hasTagUsageConstraint(absorption)) recordTagEffectUse(defender, absorption);
    modifierLogs.push({
      id: absorption.ruleId,
      source: absorption.tagId,
      stage: 'state-modifier',
      value: -absorbedAmount,
    });
  }
  let final = Math.max(0, modified);
  const penetration =
    damage.channel === 'true'
      ? 0
      : statusModifiedValue(attacker, 'resistance_penetration', 0, {
          channel: damage.channel,
          opponent: defender,
        }) + declaredPenetration;
  if (damage.channel === 'physical') {
    const mitigation = Math.max(0, defender.mitigation.physical - penetration);
    final *= 1 - mitigation;
    modifierLogs.push({
      id: 'physical-mitigation',
      source: 'defense',
      stage: 'defense',
      value: mitigation,
    });
  } else if (damage.channel === 'magical') {
    const mitigation = Math.max(0, defender.mitigation.magical - penetration);
    final *= 1 - mitigation;
    modifierLogs.push({
      id: 'magical-mitigation',
      source: 'defense',
      stage: 'defense',
      value: mitigation,
    });
  }
  if (
    damage.channel !== 'true' &&
    defender.damageReduction !== undefined &&
    defender.damageReduction > 0
  ) {
    final *= 1 - defender.damageReduction;
    modifierLogs.push({
      id: 'universal-damage-reduction',
      source: 'energy:unaffiliated',
      stage: 'defense',
      value: defender.damageReduction,
    });
  }
  final = Math.floor(Math.max(0, final));
  const hpBefore = defender.hp.current;
  const tenacityBefore = defender.tenacity.current;
  let hpDamage = final;
  if (damage.channel !== 'true') {
    for (const shield of defender.effects) {
      const remaining = shield.shieldRemaining;
      if (!shield.mechanics?.shieldPerPotency || remaining === undefined || remaining <= 0)
        continue;
      const absorbed = Math.min(hpDamage, remaining);
      shield.shieldRemaining = remaining - absorbed;
      hpDamage -= absorbed;
      if (hpDamage <= 0) break;
    }
  }
  const shieldAbsorbed = final - hpDamage;
  const tenacityMultiplier =
    damage.channel !== 'true' && defender.tenacity.current > 0
      ? statusModifiedValue(attacker, 'tenacity_damage', 1, {
          channel: damage.channel,
          opponent: defender,
        })
      : 1;
  const barDamage = damageToBars(
    defender,
    hpDamage,
    tenacityMultiplier,
    penetration,
    damage.channel === 'true',
    state.tagRegistry,
    Math.max(nonlethalTarget ? 1 : 0, nonlethalAttackHpFloor ?? 0) || undefined,
  );
  for (const effect of nonlethalAttackEffects) {
    if (hasTagUsageConstraint(effect)) recordTagEffectUse(attacker, effect);
  }
  if (barDamage.hpLoss > 0 || barDamage.tenacityLoss > 0) {
    for (const ally of state.actors) {
      if (ally.side !== defender.side) continue;
      ally.hostileAggressorIds = [...new Set([...(ally.hostileAggressorIds ?? []), attacker.id])];
    }
  }
  const resourceChanges: CombatLogEntry['resourceChanges'] = [];
  const absorptionEffects: string[] = [];
  if (absorbedAmount > 0 && absorption) {
    const payload = absorption.value as {
      resource?: unknown;
      amountPerDamage?: unknown;
      status?: AppliedCombatEffect;
    };
    if (typeof payload.resource === 'string') {
      const resource =
        payload.resource === 'energyPath' ? (defender.energyPath ?? 'mana') : payload.resource;
      const before = defender.energy[resource] ?? 0;
      const capacity = defender.energyCapacity?.[resource] ?? Number.MAX_SAFE_INTEGER;
      const amountPerDamage =
        typeof payload.amountPerDamage === 'number' ? payload.amountPerDamage : 1;
      const after = Math.min(capacity, before + Math.floor(absorbedAmount * amountPerDamage));
      defender.energy[resource] = after;
      if (after > before) {
        resourceChanges.push({ actorId: defender.id, resource, before, after });
      }
    }
    if (payload.status) {
      const status = sourcedStatus(payload.status, { kind: 'race', id: absorption.tagId });
      if (
        !statusIsImmune(defender, status, state.tagRegistry, defender, state.statusRegistry) &&
        applyStatus(
          defender,
          status,
          state.nowMs,
          defender,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        absorptionEffects.push(status.id);
      }
    }
  }
  const racialRevivalEffects: string[] = [];
  if (barDamage.revivalKind === 'racial') {
    for (const effect of [
      { id: 'core:shield', category: 'buff', potency: 10, counter: 1 },
      { id: 'core:protection', category: 'buff', potency: 4, counter: 1 },
    ]) {
      if (
        applyStatus(
          defender,
          { ...effect, source: { kind: 'race', id: defender.speciesId } },
          state.nowMs,
          defender,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        racialRevivalEffects.push(effect.id);
      }
    }
    if (defender.revivalCharges === 0) {
      for (const effect of defender.revivalExhaustionEffects ?? []) {
        const status = sourcedStatus(effect, { kind: 'race', id: defender.speciesId });
        if (
          statusIsImmune(
            defender,
            status,
            state.tagRegistry,
            attacker,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
          )
        ) {
          continue;
        }
        if (
          applyStatus(
            defender,
            status,
            state.nowMs,
            attacker,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          )
        ) {
          racialRevivalEffects.push(effect.id);
        }
      }
    }
  }
  defender.lastDamageChannel = damage.channel;
  return {
    hit: true,
    evaded: false,
    blocked: false,
    effectiveDamage,
    damageInitial: initial,
    damageFinal: final,
    modifiers: modifierLogs,
    tagInteractions: interactionLogs(
      interactions.concat(
        barDamage.revivalRules,
        incomingEffects.filter(
          (effect) => !tagMultipliers.some((entry) => entry.effect === effect),
        ),
      ),
    ),
    hpChange: { before: hpBefore, after: defender.hp.current },
    tenacityChange: { before: tenacityBefore, after: defender.tenacity.current },
    resourceChanges,
    effectsApplied: [
      ...(barDamage.preventedLethal ? [`nonlethal:${defender.id}`] : []),
      ...(absorbedAmount > 0 ? [`absorbed:${Math.floor(absorbedAmount)}`] : []),
      ...absorptionEffects,
      ...(barDamage.revivalKind === 'racial' ? ['racial-revival:charge-consumed'] : []),
      ...racialRevivalEffects,
      ...(barDamage.revivalKind === 'soul-anchor' ? ['soul-anchor:resurrected-and-broken'] : []),
      ...(shieldAbsorbed > 0 ? [`shield-absorbed:${shieldAbsorbed}`] : []),
    ],
    killed: barDamage.killed,
    message: barDamage.resurrected
      ? `${attacker.name} atinge ${defender.name} por ${final} de dano; uma reserva de ressurreição o traz de volta com 1 HP.`
      : `${attacker.name} atinge ${defender.name} por ${final} de dano.`,
  };
}

function runEffects(
  state: CombatState,
  attacker: CombatActor,
  defender: CombatActor,
  action: CombatAction,
  entry: Omit<CombatLogEntry, 'id' | 'timeMs' | 'actorId' | 'targetId' | 'actionId' | 'kind'>,
): void {
  const applied: string[] = [];
  const explicitRemovals: AppliedCombatEffect[] = [];
  for (const effectId of action.removeEffects ?? []) {
    const removed = removeActorEffects(defender, (effect) => effect.id === effectId);
    if (removed.length > 0) {
      applied.push(`removed:${effectId}`);
      explicitRemovals.push(...removed);
    }
  }
  if ((action.removeEffects?.length ?? 0) > 0) reconcileStatusDerivedBars(defender);
  for (const status of explicitRemovals) {
    const reactions = runStatusRemovedReactions(
      state,
      defender,
      attacker,
      action,
      [status],
      'action.removeEffects',
    );
    applied.push(...reactions.applied);
    entry.tagInteractions.push(...interactionLogs(reactions.rules));
  }
  const effectCategories = new Set(action.removeEffectCategories ?? []);
  if (effectCategories.size > 0) {
    const removed = removeActorEffects(defender, (effect) => effectCategories.has(effect.category));
    applied.push(...removed.map((effect) => `removed:${effect.id}`));
    reconcileStatusDerivedBars(defender);
    const reactions = runStatusRemovedReactions(
      state,
      defender,
      attacker,
      action,
      removed,
      'action.removeEffectCategories',
    );
    applied.push(...reactions.applied);
    entry.tagInteractions.push(...interactionLogs(reactions.rules));
  }
  const actionOrigin =
    action.origin ?? action.damage?.origin ?? ({ kind: 'ability', id: action.id } as const);
  const appliesDirectEnergyEffect = actionProperties(action).some((property) =>
    ['energy', 'mana', 'aura'].includes(property),
  );
  const directEnergyEffectMultiplier = appliesDirectEnergyEffect
    ? (defender.directEnergyEffectMultiplier ?? 1)
    : 1;
  for (const effect of action.effects ?? []) {
    const incoming = sourcedStatus(effect, actionOrigin);
    if (statusIsImmune(defender, incoming, state.tagRegistry, attacker, state.statusRegistry)) {
      continue;
    }
    if (
      applyStatus(
        defender,
        incoming,
        state.nowMs,
        attacker,
        state.tagRegistry,
        state.statusRegistry ?? CORE_STATUS_REGISTRY,
        state.resolvingActorId,
        directEnergyEffectMultiplier,
        state,
      )
    ) {
      applied.push(effect.id);
      const triggered = runStatusAppliedReactions(state, attacker, defender, action, incoming);
      applied.push(...triggered.applied);
      entry.tagInteractions.push(...interactionLogs(triggered.rules));
    }
  }
  const reactiveContext = {
    damage: action.damage,
    damageRatio: entry.damageFinal / Math.max(1, defender.hp.maximum),
    effectiveDamage: entry.effectiveDamage === true,
    attacker,
    defender: { ...defender, hpRatio: defender.hp.current / defender.hp.maximum },
    action,
  };
  const reactiveEffects =
    action.damage && entry.hit && !entry.evaded && !entry.blocked
      ? onlyAvailableTagEffects(
          defender,
          evaluateTagEffects(defender.tags, 'damage.received', reactiveContext, state.tagRegistry),
        )
      : [];
  for (const effect of reactiveEffects) {
    if (effect.type === 'despawn_on_hit' && effect.value === true) {
      defender.state = 'dead';
      defender.hp.current = 0;
      defender.tenacity.current = 0;
      entry.killed = true;
      entry.hpChange!.after = 0;
      entry.tenacityChange!.after = 0;
      applied.push(`despawned:${defender.id}`);
      entry.message = `${defender.name} se dissipa ao ser atingido.`;
      entry.tagInteractions.push(...interactionLogs([effect]));
      continue;
    }
    if (effect.type === 'status_stack') {
      const configuration = effect.value as StatusStackConfiguration;
      if (applyStatusStackReaction(state, defender, defender, effect, reactiveContext)) {
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
        applied.push(`${defender.id}:${configuration.status.id}`);
        const status = defender.effects.find(({ id }) => id === configuration.status.id)!;
        const reactions = runStatusAppliedReactions(state, defender, defender, action, status);
        applied.push(...reactions.applied);
        entry.tagInteractions.push(...interactionLogs(reactions.rules));
      }
      continue;
    }
    if (effect.type === 'status_exchange') {
      const exchange = applyStatusExchangeReaction(
        state,
        defender,
        attacker,
        effect,
        reactiveContext,
        action,
      );
      if (exchange.applied.length > 0) {
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
        applied.push(...exchange.applied);
        entry.tagInteractions.push(...interactionLogs(exchange.rules));
      }
      continue;
    }
    if (effect.type === 'status_remove') {
      const removal = applyStatusRemoveReaction(state, defender, attacker, effect, action);
      if (removal.applied.length > 0) {
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
        applied.push(...removal.applied);
        entry.tagInteractions.push(...interactionLogs(removal.rules));
      }
      continue;
    }
    if (effect.type === 'area_effect') {
      const appliedArea = applyAreaEffect(state, defender, effect, action);
      if (appliedArea.length > 0) {
        applied.push(...appliedArea);
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
      }
      continue;
    }
    if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
    if (
      effect.type === 'on_self_effect' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const statuses = [effect.value as AppliedCombatEffect];
      for (const status of statuses) {
        const payload = sourcedStatus(status, { kind: 'race', id: effect.tagId });
        if (
          typeof payload.id === 'string' &&
          !statusIsImmune(defender, payload, state.tagRegistry, attacker, state.statusRegistry) &&
          applyStatus(
            defender,
            payload,
            state.nowMs,
            attacker,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          )
        ) {
          applied.push(payload.id);
        }
      }
    } else if (effect.type === 'on_self_effects' && Array.isArray(effect.value)) {
      for (const status of effect.value) {
        if (typeof status !== 'object' || status === null || !('id' in status)) continue;
        const payload = sourcedStatus(status as AppliedCombatEffect, {
          kind: 'race',
          id: effect.tagId,
        });
        if (
          typeof payload.id === 'string' &&
          !statusIsImmune(defender, payload, state.tagRegistry, attacker, state.statusRegistry) &&
          applyStatus(
            defender,
            payload,
            state.nowMs,
            attacker,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          )
        ) {
          applied.push(payload.id);
        }
      }
    } else if (
      effect.type === 'on_hit_effect' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const payload = sourcedStatus(effect.value as AppliedCombatEffect, {
        kind: 'race',
        id: effect.tagId,
      });
      if (
        applyStatus(
          attacker,
          payload,
          state.nowMs,
          defender,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        applied.push(`${attacker.id}:${payload.id}`);
      }
    } else if (effect.type === 'provoke_source' && effect.value === true) {
      defender.provokedBy = [...new Set([...(defender.provokedBy ?? []), attacker.id])].sort();
      entry.effectsApplied.push(`provoked-by:${attacker.id}`);
    } else if (
      effect.type === 'corrode_armor' &&
      typeof effect.value === 'number' &&
      effect.value >= 0
    ) {
      attacker.mitigation = {
        physical: attacker.mitigation.physical * Math.max(0, 1 - effect.value),
        magical: attacker.mitigation.magical * Math.max(0, 1 - effect.value),
      };
      applied.push(`${attacker.id}:armor-corroded`);
    }
  }
  const healed = entry.hpChange !== undefined && entry.hpChange.after > entry.hpChange.before;
  const appliedBuff = (action.effects ?? []).some(
    (effect) => effect.category === 'buff' && applied.includes(effect.id),
  );
  const supportEffects =
    healed || appliedBuff
      ? onlyAvailableTagEffects(
          attacker,
          evaluateTagEffects(
            attacker.tags,
            'support.completed',
            {
              actor: attacker,
              attacker,
              target: defender,
              defender,
              action: {
                ...action,
                hasHealing: healed,
                hasAppliedBuff: appliedBuff,
              },
            },
            state.tagRegistry,
          ),
        )
      : [];
  for (const effect of supportEffects) {
    if (effect.type !== 'on_support_effect') continue;
    if (hasTagUsageConstraint(effect)) recordTagEffectUse(attacker, effect);
    const payload = sourcedStatus(effect.value as AppliedCombatEffect, {
      kind: 'race',
      id: effect.tagId,
    });
    const recipients = [
      ...new Map(
        [attacker, defender].map((recipient) => [recipient.id, recipient] as const),
      ).values(),
    ];
    for (const recipient of recipients) {
      if (statusIsImmune(recipient, payload, state.tagRegistry, attacker, state.statusRegistry))
        continue;
      if (
        applyStatus(
          recipient,
          payload,
          state.nowMs,
          attacker,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        applied.push(`${recipient.id}:${payload.id}`);
        entry.tagInteractions.push(...interactionLogs([effect]));
      }
    }
  }
  entry.effectsApplied.push(...applied);
  entry.tagInteractions.push(...interactionLogs(reactiveEffects));
}

function runStatusAppliedReactions(
  state: CombatState,
  source: CombatActor,
  target: CombatActor,
  action: CombatAction,
  status: AppliedCombatEffect,
  event: 'status.applied' | 'status.removed' = 'status.applied',
  remover: CombatActor | null = target,
  eventDetails: Record<string, unknown> = {},
): { applied: string[]; rules: TagEffect[] } {
  const mechanics = resolveStatusMechanics(status, state.statusRegistry ?? CORE_STATUS_REGISTRY);
  const observedStatus = mechanics ? { ...status, mechanics } : status;
  const removalSource = remover ?? undefined;
  const context =
    event === 'status.removed'
      ? {
          actor: source,
          source: removalSource,
          attacker: removalSource,
          target: source,
          defender: source,
          statusHolder: source,
          remover: removalSource,
          action,
          status: observedStatus,
          ...eventDetails,
        }
      : {
          actor: source,
          source,
          attacker: source,
          target,
          defender: target,
          action,
          status: observedStatus,
        };
  const rules =
    event === 'status.removed'
      ? onlyAvailableTagEffects(
          source,
          evaluateTagEffects(source.tags, event, context, state.tagRegistry),
        ).map((rule) => ({ rule, owner: source, counterpart: target, statusHolder: source }))
      : [
          ...onlyAvailableTagEffects(
            source,
            evaluateTagEffects(source.tags, 'status.applied', context, state.tagRegistry),
          ).map((rule) => ({ rule, owner: source, counterpart: target, statusHolder: target })),
          ...onlyAvailableTagEffects(
            target,
            evaluateTagEffects(
              target.tags,
              'status.incoming',
              { ...context, actor: target, source, attacker: source },
              state.tagRegistry,
            ),
          ).map((rule) => ({ rule, owner: target, counterpart: source, statusHolder: target })),
        ];
  const applied: string[] = [];
  const used: TagEffect[] = [];
  for (const { rule, owner, counterpart, statusHolder } of rules) {
    if (rule.type === 'provoke_source' && rule.value === true) {
      owner.provokedBy = [...new Set([...(owner.provokedBy ?? []), counterpart.id])].sort();
      applied.push(`provoked-by:${counterpart.id}`);
      used.push(rule);
      continue;
    }
    if (rule.type === 'on_self_effects' && Array.isArray(rule.value)) {
      let appliedAny = false;
      for (const value of rule.value) {
        if (typeof value !== 'object' || value === null || !('id' in value)) continue;
        const payload = sourcedStatus(value as AppliedCombatEffect, {
          kind: 'race',
          id: rule.tagId,
        });
        if (
          typeof payload.id !== 'string' ||
          statusIsImmune(owner, payload, state.tagRegistry, owner, state.statusRegistry) ||
          !applyStatus(
            owner,
            payload,
            state.nowMs,
            owner,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          )
        ) {
          continue;
        }
        applied.push(`${owner.id}:${payload.id}`);
        appliedAny = true;
      }
      if (!appliedAny) continue;
      if (hasTagUsageConstraint(rule)) recordTagEffectUse(owner, rule);
      used.push(rule);
      continue;
    }
    if (rule.type === 'status_stack') {
      const configuration = rule.value as StatusStackConfiguration;
      if (!applyStatusStackReaction(state, owner, owner, rule, context)) continue;
      applied.push(`${owner.id}:${configuration.status.id}`);
      if (hasTagUsageConstraint(rule)) recordTagEffectUse(owner, rule);
      used.push(rule);
      const stackedStatus = owner.effects.find(({ id }) => id === configuration.status.id)!;
      const chained = runStatusAppliedReactions(state, owner, owner, action, stackedStatus);
      applied.push(...chained.applied);
      used.push(...chained.rules);
      continue;
    }
    if (rule.type === 'status_remove') {
      const removal = applyStatusRemoveReaction(state, owner, counterpart, rule, action);
      if (!removal.applied.length) continue;
      applied.push(...removal.applied);
      if (hasTagUsageConstraint(rule)) recordTagEffectUse(owner, rule);
      used.push(...removal.rules);
      continue;
    }
    if (rule.type === 'copy_status') {
      const options =
        rule.value === true
          ? { range: 1, scope: 'all' as const, recursive: false }
          : {
              range: (rule.value as { range?: number }).range ?? 1,
              scope:
                (rule.value as { scope?: 'all' | 'same_side' | 'opposing_side' }).scope ?? 'all',
              recursive: (rule.value as { recursive?: boolean }).recursive ?? false,
            };
      const activeStatus = statusHolder.effects.find(({ id }) => id === status.id)!;
      let copied = false;
      for (const recipient of state.actors) {
        if (recipient.id === statusHolder.id || recipient.state !== 'alive') continue;
        if (options.scope === 'same_side' && recipient.side !== statusHolder.side) {
          continue;
        }
        if (options.scope === 'opposing_side' && recipient.side === statusHolder.side) {
          continue;
        }
        const distance =
          Math.abs(recipient.position.x - statusHolder.position.x) +
          Math.abs(recipient.position.y - statusHolder.position.y);
        if (distance > options.range) continue;
        if (
          statusIsImmune(recipient, activeStatus, state.tagRegistry, source, state.statusRegistry)
        )
          continue;
        if (
          !applyStatus(
            recipient,
            { ...activeStatus },
            state.nowMs,
            source,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
            false,
          )
        ) {
          continue;
        }
        applied.push(`${recipient.id}:${activeStatus.id}`);
        copied = true;
        if (options.recursive) {
          const copiedStatus = recipient.effects.find(({ id }) => id === activeStatus.id)!;
          const chained = runStatusAppliedReactions(state, source, recipient, action, copiedStatus);
          applied.push(...chained.applied);
          used.push(...chained.rules);
        }
      }
      if (!copied) continue;
      if (hasTagUsageConstraint(rule)) recordTagEffectUse(owner, rule);
      used.push(rule);
      continue;
    }
    if (rule.type === 'status_modify' && typeof rule.value === 'object' && rule.value !== null) {
      const value = rule.value as {
        statusId: string;
        cost?: { statusId: string; amount: number };
        changes: {
          potency?: number;
          counter?: number;
          mechanics?: CombatStatusMechanics;
        };
      };
      const activeStatus = statusHolder.effects.find((effect) => effect.id === value.statusId);
      if (!activeStatus) continue;
      const costStatus = value.cost
        ? owner.effects.find((effect) => effect.id === value.cost!.statusId)
        : undefined;
      const availableCost = costStatus ? Math.max(1, costStatus.potency ?? 1) : 0;
      const effectiveCost = value.cost
        ? effectiveStatusCost(state, owner, action, value.cost.amount)
        : 0;
      if (value.cost && effectiveCost > 0 && (!costStatus || availableCost < effectiveCost))
        continue;
      if (value.cost && costStatus && effectiveCost > 0) {
        const remaining = Math.floor(availableCost - effectiveCost);
        if (remaining <= 0) {
          removeActorEffects(owner, (effect) => effect === costStatus);
          const reactions = runStatusAppliedReactions(
            state,
            owner,
            owner,
            action,
            costStatus,
            'status.removed',
            owner,
            { cause: 'consumed', removalOperation: 'status_modify' },
          );
          applied.push(...reactions.applied);
          used.push(...reactions.rules);
        } else {
          reduceStatusPotency(costStatus, effectiveCost);
        }
        applied.push(`status-consumed:${value.cost.statusId}`);
        if (value.cost.statusId === 'core:charge') {
          applied.push(`charge-consumed:${value.cost.statusId}`);
        }
      }
      if (value.changes.mechanics) {
        activeStatus.mechanics = structuredClone(value.changes.mechanics);
      }
      const maxPotency = activeStatus.mechanics?.maxPotency ?? Number.MAX_SAFE_INTEGER;
      const maxDuration = activeStatus.mechanics?.maxDuration ?? Number.MAX_SAFE_INTEGER;
      if (value.changes.potency !== undefined) {
        const potency = Math.floor(Math.min(value.changes.potency, maxPotency));
        setStatusPotency(activeStatus, potency === 0 ? 1 : potency);
      }
      if (value.changes.counter !== undefined) {
        const counter = Math.floor(Math.min(value.changes.counter, maxDuration));
        activeStatus.counter = counter === 0 ? 1 : counter;
      }
      if (activeStatus.potency !== undefined && activeStatus.potency > maxPotency) {
        setStatusPotency(activeStatus, maxPotency);
      }
      if (activeStatus.counter !== undefined && activeStatus.counter > maxDuration) {
        activeStatus.counter = maxDuration;
      }
      if (value.changes.mechanics || value.changes.counter !== undefined) {
        if (activeStatus.mechanics?.durationUnit === 'turns') {
          delete activeStatus.expiresAt;
        } else if (!activeStatus.persistent) {
          activeStatus.expiresAt =
            state.nowMs + Math.max(1, Math.floor(activeStatus.counter!)) * 1_000;
        }
      }
      applied.push(`status-modified:${statusHolder.id}:${activeStatus.id}`);
      if (hasTagUsageConstraint(rule)) recordTagEffectUse(owner, rule);
      used.push(rule);
      continue;
    }
    if (hasTagUsageConstraint(rule)) recordTagEffectUse(owner, rule);
    const sourceEffect = rule.type === 'on_self_effect' || rule.type === 'on_hit_effect';
    const targetEffect = rule.type === 'on_target_effect';
    if ((!sourceEffect && !targetEffect) || typeof rule.value !== 'object' || rule.value === null) {
      continue;
    }
    const value = rule.value as AppliedCombatEffect & {
      status?: AppliedCombatEffect;
      potencyPerApplication?: number;
    };
    const configured = targetEffect ? value.status : value;
    if (!configured || typeof configured.id !== 'string') continue;
    const recipient = targetEffect ? counterpart : owner;
    const stacks = recipient.effects.find((effect) => effect.id === configured.id)?.potency ?? 0;
    const payload = sourcedStatus(
      {
        ...configured,
        potency: (configured.potency ?? 1) + stacks * (value.potencyPerApplication ?? 0),
      },
      { kind: 'race', id: rule.tagId },
    );
    if (
      statusIsImmune(recipient, payload, state.tagRegistry, owner, state.statusRegistry) ||
      !applyStatus(
        recipient,
        payload,
        state.nowMs,
        owner,
        state.tagRegistry,
        state.statusRegistry ?? CORE_STATUS_REGISTRY,
        state.resolvingActorId,
        1,
        state,
      )
    ) {
      continue;
    }
    applied.push(`${recipient.id}:${payload.id}`);
    used.push(rule);
  }
  return { applied, rules: used };
}

function processDamageReactions(
  state: CombatState,
  attacker: CombatActor,
  defender: CombatActor,
  action: CombatAction & { damage: CombatDamage },
  entry: Omit<CombatLogEntry, 'id' | 'timeMs' | 'actorId' | 'targetId' | 'actionId' | 'kind'> & {
    hpChange: NonNullable<CombatLogEntry['hpChange']>;
  },
  currentLog: CombatLogEntry,
): void {
  const attackerContext = {
    ...attacker,
    hpRatio: attacker.hp.current / attacker.hp.maximum,
  };
  const effects = onlyAvailableTagEffects(
    attacker,
    evaluateTagEffects(
      attacker.tags,
      'damage.dealt',
      {
        damage: action.damage,
        environment: state.environment,
        attacker: attackerContext,
        defender: actorView(defender, state.actors),
        action,
        damageFinal: entry.damageFinal,
        hpLost: Math.max(0, entry.hpChange.before - entry.hpChange.after),
      },
      state.tagRegistry,
    ),
  );
  const outgoingEffects = evaluateTagEffects(
    attacker.tags,
    'attack.outgoing',
    { damage: action.damage, attacker: attackerContext, defender, action },
    state.tagRegistry,
  );
  const protectsMarkedTarget =
    matchingNonlethalTargetEffects(attacker, defender, outgoingEffects).length > 0;
  for (const effect of effects) {
    if (!recordTagHit(attacker, effect)) continue;
    if (hasTagUsageConstraint(effect)) recordTagEffectUse(attacker, effect);
    if (effect.type === 'status_stack') {
      const configuration = effect.value as StatusStackConfiguration;
      if (
        applyStatusStackReaction(state, attacker, attacker, effect, {
          actor: attackerContext,
          source: attackerContext,
          attacker: attackerContext,
        })
      ) {
        entry.effectsApplied.push(`${attacker.id}:${configuration.status.id}`);
        const stackedStatus = attacker.effects.find(({ id }) => id === configuration.status.id)!;
        const reactions = runStatusAppliedReactions(
          state,
          attacker,
          attacker,
          action,
          stackedStatus,
        );
        entry.effectsApplied.push(...reactions.applied);
        entry.tagInteractions.push(...interactionLogs(reactions.rules));
        entry.tagInteractions.push(...interactionLogs([effect]));
      }
    } else if (
      effect.type === 'status_exchange' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const exchange = applyStatusExchangeReaction(
        state,
        attacker,
        defender,
        effect,
        {
          attacker: attackerContext,
          defender: actorView(defender, state.actors),
          action,
        },
        action,
      );
      if (exchange.applied.length > 0) {
        entry.effectsApplied.push(...exchange.applied);
        entry.tagInteractions.push(...interactionLogs(exchange.rules));
      }
    } else if (effect.type === 'on_self_effects' && Array.isArray(effect.value)) {
      let appliedAny = false;
      for (const value of effect.value) {
        if (typeof value !== 'object' || value === null || !('id' in value)) continue;
        const payload = sourcedStatus(value as AppliedCombatEffect, {
          kind: 'race',
          id: effect.tagId,
        });
        if (
          typeof payload.id !== 'string' ||
          statusIsImmune(attacker, payload, state.tagRegistry, attacker, state.statusRegistry) ||
          !applyStatus(
            attacker,
            payload,
            state.nowMs,
            attacker,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          )
        ) {
          continue;
        }
        entry.effectsApplied.push(`${attacker.id}:${payload.id}`);
        const reactions = runStatusAppliedReactions(state, attacker, attacker, action, payload);
        entry.effectsApplied.push(...reactions.applied);
        entry.tagInteractions.push(...interactionLogs(reactions.rules));
        appliedAny = true;
      }
      if (appliedAny) entry.tagInteractions.push(...interactionLogs([effect]));
    } else if (
      (effect.type === 'vampirism' || effect.type === 'flat_vampirism') &&
      typeof effect.value === 'number' &&
      effect.value > 0 &&
      !environmentBlocksHealing(state, attacker)
    ) {
      const before = attacker.hp.current;
      const healing =
        effect.type === 'flat_vampirism'
          ? Math.floor(effect.value)
          : Math.floor(entry.damageFinal * effect.value);
      attacker.hp.current = Math.min(attacker.hp.maximum, attacker.hp.current + healing);
      entry.actorHpChange = { before, after: attacker.hp.current };
      currentLog.actorHpChange = entry.actorHpChange;
      entry.effectsApplied.push(`${effect.type}:${attacker.hp.current - before}`);
      entry.tagInteractions.push(...interactionLogs([effect]));
    } else if (
      effect.type === 'on_hit_effect' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const configured = effect.value as AppliedCombatEffect & { potencyPerApplication?: number };
      const applications =
        attacker.effects.find((active) => active.id === configured.id)?.potency ?? 0;
      const payload = sourcedStatus(
        {
          ...configured,
          potency:
            (configured.potency ?? 1) + applications * (configured.potencyPerApplication ?? 0),
        },
        {
          kind: 'race',
          id: effect.tagId,
        },
      );
      if (!statusIsImmune(attacker, payload, state.tagRegistry, attacker, state.statusRegistry)) {
        if (
          applyStatus(
            attacker,
            payload,
            state.nowMs,
            attacker,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          )
        ) {
          entry.effectsApplied.push(`${attacker.id}:${payload.id}`);
          entry.tagInteractions.push(...interactionLogs([effect]));
        }
      }
    } else if (
      effect.type === 'on_target_effect' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const payload = effect.value as {
        status?: AppliedCombatEffect;
        potencyPerApplication?: number;
        cost?: { statusId: string; amount: number };
      };
      if (!payload.status) continue;
      const costStatus = payload.cost
        ? attacker.effects.find((candidate) => candidate.id === payload.cost!.statusId)
        : undefined;
      const availableCost = costStatus ? Math.max(1, costStatus.potency ?? 1) : 0;
      const effectiveCost = payload.cost
        ? effectiveStatusCost(state, attacker, action, payload.cost.amount)
        : 0;
      if (payload.cost && effectiveCost > 0 && (!costStatus || availableCost < effectiveCost))
        continue;
      const applications =
        defender.effects.find((active) => active.id === payload.status!.id)?.potency ?? 0;
      const status = sourcedStatus(
        {
          ...payload.status,
          potency:
            (payload.status.potency ?? 1) + applications * (payload.potencyPerApplication ?? 0),
        },
        { kind: 'race', id: effect.tagId },
      );
      if (statusIsImmune(defender, status, state.tagRegistry, attacker, state.statusRegistry))
        continue;
      if (
        applyStatus(
          defender,
          status,
          state.nowMs,
          attacker,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        if (payload.cost && costStatus && effectiveCost > 0) {
          const remaining = Math.floor(availableCost - effectiveCost);
          if (remaining <= 0) {
            const removed = removeActorEffects(attacker, (candidate) => candidate === costStatus);
            const reactions = runStatusRemovedReactions(
              state,
              attacker,
              attacker,
              action,
              removed,
              'on_target_effect',
              'consumed',
            );
            entry.effectsApplied.push(...reactions.applied);
            entry.tagInteractions.push(...interactionLogs(reactions.rules));
          } else {
            reduceStatusPotency(costStatus, effectiveCost);
          }
          entry.effectsApplied.push(`status-consumed:${payload.cost.statusId}`);
          if (payload.cost.statusId === 'core:charge') {
            entry.effectsApplied.push('charge-consumed:core:charge');
          }
        }
        entry.effectsApplied.push(`${defender.id}:${status.id}`);
        entry.tagInteractions.push(...interactionLogs([effect]));
      }
    } else if (
      effect.type === 'status_duration_refresh' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      const refresh = effect.value as { statusId: string; counter: number };
      const active = attacker.effects.find((candidate) => candidate.id === refresh.statusId);
      if (!active || active.persistent) continue;
      const mechanics = resolveStatusMechanics(
        active,
        state.statusRegistry ?? CORE_STATUS_REGISTRY,
      );
      const counter = Math.min(
        mechanics?.maxDuration ?? MAX_STATUS_VALUE,
        Math.max(1, Math.floor(refresh.counter)),
      );
      active.counter = Math.max(active.counter ?? 1, counter);
      if (mechanics?.durationUnit !== 'turns' && active.expiresAt !== undefined) {
        active.expiresAt = Math.max(active.expiresAt, state.nowMs + counter * 1_000);
      }
      active.skipTurnAtActionCount = (attacker.actionsTaken ?? 0) + 1;
      entry.effectsApplied.push(`duration-refreshed:${active.id}`);
      entry.tagInteractions.push(...interactionLogs([effect]));
    } else if (
      effect.type === 'banish_target' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      defender.state === 'alive'
    ) {
      const value = effect.value as { destination: string; durationMs: number };
      const banishedUntil = (state.worldTimeStartMs ?? 0) + state.nowMs + value.durationMs;
      if (!Number.isSafeInteger(banishedUntil)) continue;
      defender.state = 'banished';
      defender.banishedAt = (state.worldTimeStartMs ?? 0) + state.nowMs;
      defender.banishedUntil = banishedUntil;
      defender.banishmentDestination = value.destination;
      const marker = `banished:${value.durationMs}`;
      entry.effectsApplied.push(marker);
      currentLog.message = `${defender.name} foi banido para ${value.destination}.`;
      currentLog.tagInteractions.push(...interactionLogs([effect]));
    } else if (
      effect.type === 'execute_target' &&
      protectsMarkedTarget &&
      defender.state === 'alive'
    ) {
      if (!entry.effectsApplied.includes(`nonlethal:${defender.id}`)) {
        entry.effectsApplied.push(`nonlethal:${defender.id}`);
      }
      entry.tagInteractions.push(...interactionLogs([effect]));
    } else if (
      effect.type === 'execute_target' &&
      effect.value === true &&
      defender.state === 'alive'
    ) {
      defender.state = 'dead';
      defender.hp.current = 0;
      defender.tenacity.current = 0;
      entry.killed = true;
      currentLog.killed = true;
      entry.effectsApplied.push(`executed:${defender.id}`);
      currentLog.message = `${defender.name} foi executado por Expurgo.`;
      entry.tagInteractions.push(...interactionLogs([effect]));
      currentLog.tagInteractions.push(...interactionLogs([effect]));
    }
  }
  const incoming = onlyAvailableTagEffects(
    defender,
    evaluateTagEffects(
      defender.tags,
      'damage.incoming',
      {
        damage: action.damage,
        attacker,
        defender,
        target: defender,
        action,
        environment: state.environment,
      },
      state.tagRegistry,
    ),
  );
  for (const effect of incoming) {
    if (effect.type !== 'chain_damage' || typeof effect.value !== 'number' || effect.value <= 0)
      continue;
    const radius = Number((effect as TagEffect & { radius?: unknown }).radius ?? 1);
    const linked = state.actors
      .filter(
        (candidate) =>
          candidate.state === 'alive' &&
          candidate.side === defender.side &&
          candidate.id !== defender.id,
      )
      .filter(
        (candidate) =>
          Math.abs(candidate.position.x - defender.position.x) +
            Math.abs(candidate.position.y - defender.position.y) <=
          radius,
      )
      .sort((left, right) => left.id.localeCompare(right.id));
    for (const target of linked) {
      const chainedAction: CombatAction = {
        ...action,
        id: `chain:${action.id}`,
        damage: {
          ...action.damage,
          amount: Math.floor(entry.damageFinal * effect.value),
          properties: [...action.damage.properties, 'chain'],
          origin: { kind: 'effect', id: effect.tagId },
        },
      };
      const chained = applyDamage(state, attacker, target, chainedAction);
      chained.tagInteractions.push(...interactionLogs([effect]));
      chained.message = `Condução de ${defender.name} atinge ${target.name} por ${chained.damageFinal} de dano.`;
      createLog(state, {
        ...chained,
        timeMs: state.nowMs,
        kind: 'attack',
        actorId: attacker.id,
        targetId: target.id,
        actionId: chainedAction.id,
      });
      if (chained.killed) triggerDeathBurst(state, target, attacker, chainedAction);
    }
    recordTagEffectUse(defender, effect);
  }
}

function triggerCombatKillReactions(
  state: CombatState,
  killer: CombatActor,
  dead: CombatActor,
  action?: CombatAction,
): void {
  if (killer.state !== 'alive') return;
  const context = {
    actor: actorView(killer, state.actors),
    source: actorView(killer, state.actors),
    target: actorView(dead, state.actors),
    defeated: dead,
    action,
    environment: state.environment,
  };
  const effects = onlyAvailableTagEffects(
    killer,
    evaluateTagEffects(killer.tags, 'combat.kill', context, state.tagRegistry),
  );
  for (const effect of effects) {
    if (effect.type === 'status_duration_refresh' && typeof effect.value === 'object') {
      const refresh = effect.value as { statusId?: unknown; counter?: unknown };
      if (typeof refresh.statusId !== 'string' || typeof refresh.counter !== 'number') continue;
      const active = killer.effects.find(({ id }) => id === refresh.statusId);
      if (!active || active.persistent) continue;
      const mechanics = resolveStatusMechanics(
        active,
        state.statusRegistry ?? CORE_STATUS_REGISTRY,
      );
      const duration = Math.min(
        mechanics?.maxDuration ?? MAX_STATUS_VALUE,
        Math.max(1, Math.floor(refresh.counter)),
      );
      active.counter = Math.max(active.counter ?? 1, duration);
      if (mechanics?.durationUnit !== 'turns' && active.expiresAt !== undefined) {
        active.expiresAt = Math.max(active.expiresAt, state.nowMs + duration * 1_000);
      }
      active.skipTurnAtActionCount = (killer.actionsTaken ?? 0) + 1;
      state.log.at(-1)?.effectsApplied.push(`duration-refreshed:${active.id}`);
      state.log.at(-1)?.tagInteractions.push(...interactionLogs([effect]));
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(killer, effect);
    } else if (effect.type === 'area_effect') {
      const applied = applyAreaEffect(state, killer, effect, action);
      if (applied.length === 0) continue;
      state.log.at(-1)?.effectsApplied.push(...applied);
      state.log.at(-1)?.tagInteractions.push(...interactionLogs([effect]));
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(killer, effect);
    }
  }
}

function triggerDeathBurst(
  state: CombatState,
  dead: CombatActor,
  killer: CombatActor,
  action: CombatAction,
): void {
  triggerCombatKillReactions(state, killer, dead, action);
  for (const actor of state.actors) {
    const released = removeActorEffects(
      actor,
      (effect) =>
        effect.sourceActorId === dead.id && effect.mechanics?.releaseWhenSourceDead === true,
    );
    if (released.length === 0) continue;
    const reactions = runStatusRemovedReactions(
      state,
      actor,
      killer,
      action,
      released,
      'releaseWhenSourceDead',
      'source_dead',
    );
    reconcileStatusDerivedBars(actor);
    state.log
      .at(-1)
      ?.effectsApplied.push(
        ...released.map((effect) => `status-removed:${actor.id}:${effect.id}`),
        ...released.map((effect) => `source-death-released:${actor.id}:${effect.id}`),
        ...reactions.applied,
      );
    state.log.at(-1)?.tagInteractions.push(...interactionLogs(reactions.rules));
  }
  const effects = evaluateTagEffects(
    dead.tags,
    'combat.death',
    { actor: dead, environment: state.environment },
    state.tagRegistry,
  );
  for (const effect of effects) {
    if (effect.type !== 'death_burst' || typeof effect.value !== 'object' || effect.value === null)
      continue;
    const payload = effect.value as {
      amount?: unknown;
      channel?: unknown;
      element?: unknown;
      radius?: unknown;
    };
    if (
      typeof payload.amount !== 'number' ||
      !['physical', 'magical', 'true'].includes(String(payload.channel))
    )
      continue;
    const radius = typeof payload.radius === 'number' ? payload.radius : 1;
    for (const target of state.actors
      .filter((candidate) => candidate.state === 'alive' && candidate.id !== dead.id)
      .sort((left, right) => left.id.localeCompare(right.id))) {
      const distance =
        Math.abs(target.position.x - dead.position.x) +
        Math.abs(target.position.y - dead.position.y);
      if (distance > radius) continue;
      const action: CombatAction = {
        id: `death-burst:${dead.id}`,
        name: `${dead.name} explode`,
        kind: 'area',
        target: 'enemy',
        intervalMs: 1,
        accuracy: 1,
        properties: ['area'],
        damage: {
          amount: Math.floor(payload.amount),
          channel: payload.channel as CombatDamage['channel'],
          element: typeof payload.element === 'string' ? payload.element : undefined,
          properties: ['area'],
          origin: { kind: 'effect', id: effect.tagId },
        },
      };
      const result = applyDamage(state, dead, target, action);
      result.tagInteractions.push(...interactionLogs([effect]));
      result.message = `${dead.name} explode e causa ${result.damageFinal} de dano a ${target.name}.`;
      createLog(state, {
        ...result,
        timeMs: state.nowMs,
        kind: 'attack',
        actorId: dead.id,
        targetId: target.id,
        actionId: action.id,
      });
      if (result.killed) triggerDeathBurst(state, target, dead, action);
    }
  }
}

function runCounterattack(
  state: CombatState,
  defender: CombatActor,
  attacker: CombatActor,
  event: 'attack.evaded' | 'attack.blocked',
): void {
  const triggers = evaluateTagEffects(
    defender.tags,
    event,
    { actor: defender, attacker, target: attacker, environment: state.environment },
    state.tagRegistry,
  ).filter((effect) => effect.type === 'counterattack' && tagEffectAvailable(defender, effect));
  if (!triggers.length) return;
  const action = defender.actions
    .filter(
      (candidate): candidate is DamagingCombatAction =>
        Boolean(candidate.damage) &&
        affordable(state, defender, candidate) &&
        !actionBlockedByStatus(state, defender, candidate),
    )
    .sort(
      (left, right) =>
        defender.actionPriority.indexOf(left.id) - defender.actionPriority.indexOf(right.id) ||
        left.id.localeCompare(right.id),
    )[0];
  if (!action) return;
  for (const effect of triggers) recordTagEffectUse(defender, effect);
  if (action.cost) {
    const cost = action.cost;
    defender.energy[cost.resource] =
      (defender.energy[cost.resource] ?? 0) - effectiveResourceCost(state, defender, action, cost);
  }
  awardActionMastery(defender, action);
  const statusCost = consumeActionStatusCost(state, defender, action);
  const grantedPropertyCosts = consumeGrantedStatusProperties(state, defender, action);
  processStatusMechanics(state, defender, 'action_start', action);
  if (defender.state !== 'alive') return;
  const forcedFailure = defender.effects.find((effect) => {
    const rules = effect.mechanics?.actionRules;
    return (
      rules?.failActions && (!rules.failActionKinds || rules.failActionKinds.includes(action.kind))
    );
  });
  if (forcedFailure) {
    const failureReactions: { applied: string[]; rules: TagEffect[] } = {
      applied: [],
      rules: [],
    };
    const remaining = reduceStatusPotency(
      forcedFailure,
      forcedFailure.mechanics?.actionRules?.consumePotencyOnFailure ?? 1,
    );
    if (remaining <= 0) {
      const removed = removeActorEffects(defender, (effect) => effect === forcedFailure);
      const reactions = runStatusRemovedReactions(
        state,
        defender,
        defender,
        action,
        removed,
        'action_failure',
        'consumed',
      );
      failureReactions.applied.push(...reactions.applied);
      failureReactions.rules.push(...reactions.rules);
    }
    createLog(state, {
      timeMs: state.nowMs,
      kind: 'action_skipped',
      actorId: defender.id,
      targetId: attacker.id,
      actionId: action.id,
      hit: false,
      evaded: false,
      blocked: false,
      damageInitial: action.damage.amount,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: interactionLogs([
        ...triggers,
        ...grantedPropertyCosts.rules,
        ...statusCost.rules,
        ...failureReactions.rules,
      ]),
      resourceChanges: [],
      effectsApplied: [
        ...grantedPropertyCosts.consumed.map((id) => `charge-consumed:${id}`),
        ...grantedPropertyCosts.applied,
        ...statusCost.applied,
        ...failureReactions.applied,
        `failed:${forcedFailure.id}`,
      ],
      killed: false,
      message: `${defender.name} falha no contra-ataque contra ${attacker.name}.`,
    });
    return;
  }
  const result = rollAttack(state, defender, attacker, action);
  const entry =
    result.hit && !result.evaded
      ? applyDamage(state, defender, attacker, action)
      : {
          hit: result.hit,
          evaded: result.evaded,
          blocked: false,
          damageInitial: action.damage!.amount,
          damageFinal: 0,
          modifiers: [],
          tagInteractions: [],
          resourceChanges: [],
          effectsApplied: [],
          killed: false,
          message: `${defender.name} contra-ataca, mas não acerta.`,
        };
  entry.tagInteractions.push(...interactionLogs(triggers));
  entry.tagInteractions.push(...interactionLogs(grantedPropertyCosts.rules));
  entry.effectsApplied.push(
    ...grantedPropertyCosts.consumed.map((id) => `charge-consumed:${id}`),
    ...grantedPropertyCosts.applied,
    ...statusCost.applied,
  );
  entry.tagInteractions.push(...interactionLogs(statusCost.rules));
  entry.message = `${defender.name} contra-ataca ${attacker.name}: ${entry.message}`;
  createLog(state, {
    ...entry,
    timeMs: state.nowMs,
    kind: 'attack',
    actorId: defender.id,
    targetId: attacker.id,
    actionId: action.id,
  });
  if (entry.killed) triggerDeathBurst(state, attacker, defender, action);
}

function applyAttackOutcomeStatusReactions(
  state: CombatState,
  owner: CombatActor,
  counterpart: CombatActor,
  event: string,
  context: Record<string, unknown>,
  action: CombatAction,
): { applied: string[]; rules: TagEffect[] } {
  const effects = onlyAvailableTagEffects(
    owner,
    evaluateTagEffects(owner.tags, event, context, state.tagRegistry),
  );
  const applied: string[] = [];
  const rules: TagEffect[] = [];
  for (const effect of effects) {
    if (effect.type === 'status_stack') {
      const configuration = effect.value as StatusStackConfiguration;
      if (!applyStatusStackReaction(state, owner, owner, effect, context)) continue;
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(owner, effect);
      applied.push(`${owner.id}:${configuration.status.id}`);
      const status = owner.effects.find(({ id }) => id === configuration.status.id)!;
      const chained = runStatusAppliedReactions(state, owner, owner, action, status);
      applied.push(...chained.applied);
      rules.push(...chained.rules);
      rules.push(effect);
    } else if (effect.type === 'status_exchange') {
      const exchange = applyStatusExchangeReaction(
        state,
        owner,
        counterpart,
        effect,
        {
          ...context,
          action,
        },
        action,
      );
      if (exchange.applied.length === 0) continue;
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(owner, effect);
      applied.push(...exchange.applied);
      rules.push(...exchange.rules);
    } else if (effect.type === 'status_remove') {
      const removal = applyStatusRemoveReaction(state, owner, counterpart, effect, action);
      if (removal.applied.length === 0) continue;
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(owner, effect);
      applied.push(...removal.applied);
      rules.push(...removal.rules);
    }
  }
  return { applied, rules };
}

function moveBetween(
  mover: CombatActor,
  anchor: CombatActor,
  distance: number,
  away: boolean,
): void {
  const dx = anchor.position.x - mover.position.x;
  const dy = anchor.position.y - mover.position.y;
  const manhattan = Math.abs(dx) + Math.abs(dy);
  if (manhattan === 0 || distance === 0) return;
  const direction = away ? -1 : 1;
  mover.position = {
    x: mover.position.x + direction * (dx / manhattan) * distance,
    y: mover.position.y + direction * (dy / manhattan) * distance,
  };
}

function applyMovement(
  state: CombatState,
  actor: CombatActor,
  target: CombatActor,
  movement: NonNullable<CombatAction['movement']>,
): { message: string; effect: string; tagInteractions: CombatLogEntry['tagInteractions'] } {
  const forced = movement.kind === 'push' || movement.kind === 'pull';
  const mover = forced ? target : actor;
  const anchor = forced ? actor : target;
  if (movement.kind === 'swap') {
    const actorPosition = { ...actor.position };
    actor.position = { ...target.position };
    target.position = actorPosition;
    actor.movementState = 'swapped';
    target.movementState = 'swapped';
    return {
      message: `${actor.name} troca de posição com ${target.name}.`,
      effect: 'movement:swap:0',
      tagInteractions: [],
    };
  }
  const effects = forced
    ? evaluateTagEffects(
        mover.tags,
        'movement.forced',
        { actor: mover, target: actor, movement, environment: state.environment },
        state.tagRegistry,
      )
    : [];
  const environmentEffects = evaluateTagEffects(
    mover.tags,
    'environment.tick',
    {
      actor: actorView(mover, state.actors),
      target: actorView(anchor, state.actors),
      movement,
      environment: state.environment,
    },
    state.tagRegistry,
  );
  const ignoresEnvironmentMovement = environmentEffects.some(
    (effect) =>
      effect.type === 'environment_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      (effect.value as { ignoreMovementDistanceMultiplier?: unknown })
        .ignoreMovementDistanceMultiplier === true,
  );
  const tagMovementMultiplier = environmentEffects
    .filter(
      (effect) =>
        effect.type === 'environment_modifier' &&
        typeof effect.value === 'object' &&
        effect.value !== null &&
        !Array.isArray(effect.value) &&
        typeof (effect.value as { movementDistanceMultiplier?: unknown })
          .movementDistanceMultiplier === 'number',
    )
    .reduce(
      (product, effect) =>
        product *
        Number((effect.value as { movementDistanceMultiplier: number }).movementDistanceMultiplier),
      1,
    );
  const worldMovementMultiplier = ignoresEnvironmentMovement
    ? 1
    : environmentalMovementDistanceMultiplier(state.environment);
  const blocked = effects.some(
    (effect) => effect.type === 'displacement_resistance' && effect.value === true,
  );
  const resistance = effects
    .filter(
      (effect) => effect.type === 'displacement_resistance' && typeof effect.value === 'number',
    )
    .reduce((highest, effect) => Math.max(highest, Number(effect.value)), 0);
  const distance = blocked
    ? 0
    : Math.max(
        0,
        movement.distance * worldMovementMultiplier * tagMovementMultiplier * (1 - resistance),
      );
  const away = movement.kind === 'retreat' || movement.kind === 'push';
  const before = { ...mover.position };
  if (movement.kind === 'teleport') {
    const dx = mover.position.x - anchor.position.x;
    const dy = mover.position.y - anchor.position.y;
    const currentDistance = Math.abs(dx) + Math.abs(dy);
    if (currentDistance > 0) {
      mover.position = {
        x: anchor.position.x + (dx / currentDistance) * distance,
        y: anchor.position.y + (dy / currentDistance) * distance,
      };
    }
  } else {
    moveBetween(mover, anchor, distance, away);
  }
  mover.movementState =
    movement.kind === 'burrow'
      ? 'burrowed'
      : movement.kind === 'teleport'
        ? 'teleported'
        : movement.kind === 'emerge' || movement.kind === 'advance'
          ? 'pursuing'
          : movement.kind === 'retreat'
            ? 'fleeing'
            : 'displaced';
  const interactions = interactionLogs(effects);
  const result = `${mover.name} se move de (${before.x},${before.y}) para (${mover.position.x},${mover.position.y}).`;
  return {
    message: result,
    effect: `movement:${movement.kind}:${distance}`,
    tagInteractions: interactions,
  };
}

function nextStatusTickAt(state: CombatState): number | undefined {
  return state.actors
    .flatMap((actor) =>
      actor.state === 'alive'
        ? actor.effects.flatMap((effect) =>
            effect.tickDamage &&
            effect.nextTickAt !== undefined &&
            (effect.expiresAt === undefined || effect.nextTickAt <= effect.expiresAt)
              ? [effect.nextTickAt]
              : [],
          )
        : [],
    )
    .sort((left, right) => left - right)[0];
}

function processStatusTicks(state: CombatState, atMs: number): void {
  for (const target of state.actors) {
    if (target.state !== 'alive') continue;
    for (const effect of [...target.effects]) {
      if (
        !effect.tickDamage ||
        !effect.tickIntervalMs ||
        effect.nextTickAt === undefined ||
        effect.nextTickAt > atMs ||
        (effect.expiresAt !== undefined && effect.nextTickAt > effect.expiresAt)
      )
        continue;
      const source = state.actors.find((actor) => actor.id === effect.sourceActorId) ?? target;
      const amount = Math.floor(effect.tickDamage.amount * (effect.potency ?? 1));
      const action: CombatAction = {
        id: `status:${effect.id}`,
        name: effect.id,
        kind: 'magic',
        target: 'enemy',
        intervalMs: effect.tickIntervalMs,
        accuracy: 1,
        damage: {
          amount,
          channel: effect.tickDamage.channel,
          subtype: effect.tickDamage.subtype,
          element: effect.tickDamage.element,
          properties: [...(effect.tickDamage.properties ?? [])],
          origin: effect.source ?? { kind: 'effect', id: effect.id },
        },
      };
      const result = applyDamage(state, source, target, action);
      createLog(state, {
        ...result,
        timeMs: atMs,
        kind: 'attack',
        actorId: source.id,
        targetId: target.id,
        actionId: action.id,
        message: `${effect.id} causa ${result.damageFinal} de dano a ${target.name}.`,
      });
      if (result.killed) triggerDeathBurst(state, target, source, action);
      const current = target.effects.find((candidate) => candidate.id === effect.id)!;
      current.nextTickAt = effect.nextTickAt! + effect.tickIntervalMs;
      if (result.killed) break;
    }
  }
}

function restoreCombatBar(bar: { current: number; maximum: number }, maximum: number): void {
  const ratio = bar.current / Math.max(1, bar.maximum);
  bar.maximum = Math.max(0, Math.floor(maximum));
  bar.current = Math.min(bar.maximum, Math.max(0, Math.floor(bar.maximum * ratio)));
}

function endRacialForm(
  actor: CombatActor,
  fallbackForm: Extract<
    StatusMechanicOperation,
    { operation: 'form_idle_termination' }
  >['fallbackForm'],
): void {
  const resetState = actor.racialFormResetState;
  if (resetState) {
    for (const attribute of Object.keys(resetState.appliedAttributes)) {
      const base = resetState.baseAttributes[attribute];
      const applied = resetState.appliedAttributes[attribute];
      actor.attributes[attribute] = actor.attributes[attribute]! - (applied! - base!);
    }
    const hpDelta = resetState.baseHpMaximum - resetState.appliedHpMaximum;
    const tenacityDelta = resetState.baseTenacityMaximum - resetState.appliedTenacityMaximum;
    restoreCombatBar(actor.hp, actor.hp.maximum + hpDelta);
    restoreCombatBar(actor.tenacity, actor.tenacity.maximum + tenacityDelta);
    if (actor.statusBaseBars) {
      actor.statusBaseBars.hpMaximum = Math.max(0, actor.statusBaseBars.hpMaximum + hpDelta);
      actor.statusBaseBars.tenacityMaximum = Math.max(
        0,
        actor.statusBaseBars.tenacityMaximum + tenacityDelta,
      );
    }
  } else {
    const attributeBonuses = fallbackForm.attributeBonuses ?? {};
    const attributeMultipliers = fallbackForm.attributeMultipliers ?? {};
    const attributes = new Set([
      ...Object.keys(attributeBonuses),
      ...Object.keys(attributeMultipliers),
    ]);
    for (const attribute of attributes) {
      if (!Object.hasOwn(actor.attributes, attribute)) continue;
      const multiplier = attributeMultipliers[attribute] ?? 1;
      actor.attributes[attribute] = Math.floor(
        (actor.attributes[attribute]! - (attributeBonuses[attribute] ?? 0)) / multiplier,
      );
    }
    const hpMultiplier = (attributeMultipliers.vigor ?? 1) * (fallbackForm.hpMultiplier ?? 1);
    const tenacityMultiplier =
      (attributeMultipliers.resistance ?? 1) * (fallbackForm.tenacityMultiplier ?? 1);
    restoreCombatBar(actor.hp, actor.hp.maximum / hpMultiplier);
    restoreCombatBar(actor.tenacity, actor.tenacity.maximum / tenacityMultiplier);
    if (actor.statusBaseBars) {
      actor.statusBaseBars.hpMaximum = Math.max(
        0,
        Math.floor(actor.statusBaseBars.hpMaximum / hpMultiplier),
      );
      actor.statusBaseBars.tenacityMaximum = Math.max(
        0,
        Math.floor(actor.statusBaseBars.tenacityMaximum / tenacityMultiplier),
      );
    }
  }
  delete actor.racialForm;
  delete actor.racialFormResetState;
  reconcileStatusDerivedBars(actor);
}

function processStatusMechanics(
  state: CombatState,
  target: CombatActor,
  trigger: 'turn_end' | 'action_start',
  action?: CombatAction,
): void {
  if (target.state !== 'alive') return;
  const reactionAction: CombatAction = action ?? {
    id: `system:status-mechanic:${trigger}`,
    name: `Mecânica de status (${trigger})`,
    kind: 'support',
    target: 'self',
    intervalMs: 0,
    accuracy: 100,
  };
  const reactToRemovedStatuses = (
    removed: AppliedCombatEffect[],
    removalOperation: string,
    cause = 'status_mechanic',
  ): { applied: string[]; rules: TagEffect[] } => {
    const applied: string[] = [];
    const rules: TagEffect[] = [];
    for (const status of removed) {
      const reactions = runStatusAppliedReactions(
        state,
        target,
        target,
        reactionAction,
        status,
        'status.removed',
        target,
        { cause, removalOperation, trigger },
      );
      applied.push(...reactions.applied);
      rules.push(...reactions.rules);
    }
    return { applied, rules };
  };
  for (const activeEffect of [...target.effects]) {
    const effect = target.effects.find((candidate) => candidate.id === activeEffect.id);
    if (!effect?.mechanics || target.state !== 'alive') continue;
    if (trigger === 'turn_end' && effect.skipTurnAtActionCount === target.actionsTaken) continue;
    const operations = effect.mechanics.operations.filter(
      (operation) => operation.trigger === trigger,
    );
    for (const operation of operations) {
      if (target.state !== 'alive') break;
      if (operation.operation === 'source_idle_stack') {
        const source = state.actors.find((candidate) => candidate.id === effect.sourceActorId);
        if (!source) continue;
        effect.mechanicCounters ??= {};
        const previousAttacks =
          effect.mechanicCounters[operation.stateKey] ?? source.attacksTaken ?? 0;
        const currentAttacks = source.attacksTaken ?? 0;
        if (currentAttacks === previousAttacks) {
          const mechanics = resolveStatusMechanics(
            effect,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
          );
          const maximum = Math.min(
            mechanics?.maxPotency ?? MAX_STATUS_VALUE,
            target.statusPotencyCaps?.[effect.id] ?? MAX_STATUS_VALUE,
          );
          setStatusPotency(
            effect,
            Math.min(
              maximum,
              Math.max(1, Math.floor((effect.potency ?? 1) + operation.amountPerTrigger)),
            ),
            effect.sourceActorId,
          );
        }
        effect.mechanicCounters[operation.stateKey] = currentAttacks;
        continue;
      }
      if (operation.operation === 'form_idle_termination') {
        if (target.racialForm !== operation.formId) continue;
        effect.mechanicCounters ??= {};
        const hitCountKey = `${operation.stateKey}:successful-hits`;
        const missedTurnsKey = `${operation.stateKey}:missed-turns`;
        const successfulHits = target.successfulHits ?? 0;
        const previousSuccessfulHits = effect.mechanicCounters[hitCountKey] ?? 0;
        const missedTurns =
          successfulHits > previousSuccessfulHits
            ? 0
            : (effect.mechanicCounters[missedTurnsKey] ?? 0) + 1;
        effect.mechanicCounters[hitCountKey] = successfulHits;
        effect.mechanicCounters[missedTurnsKey] = missedTurns;
        if (missedTurns < operation.missedTurnsBeforeEnd) continue;
        endRacialForm(target, operation.fallbackForm);
        const removed = removeActorEffects(target, (candidate) => candidate === effect);
        const removedReactions = reactToRemovedStatuses(removed, operation.operation);
        const penaltyStatus = sourcedStatus(
          operation.penaltyStatus,
          effect.source ?? { kind: 'race', id: target.speciesId },
        );
        const penaltyApplied =
          !statusIsImmune(
            target,
            penaltyStatus,
            state.tagRegistry,
            target,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
          ) &&
          applyStatus(
            target,
            penaltyStatus,
            state.nowMs,
            target,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          );
        const penaltyReactions = penaltyApplied
          ? runStatusAppliedReactions(state, target, target, reactionAction, penaltyStatus)
          : { applied: [], rules: [] };
        createLog(state, {
          timeMs: state.nowMs,
          kind: 'action_skipped',
          actorId: target.id,
          targetId: target.id,
          hit: true,
          evaded: false,
          blocked: false,
          damageInitial: 0,
          damageFinal: 0,
          modifiers: [],
          tagInteractions: interactionLogs([...removedReactions.rules, ...penaltyReactions.rules]),
          resourceChanges: [],
          effectsApplied: [
            `racial-form-ended:${operation.formId}`,
            ...removed.map((status) => `status-removed:${target.id}:${status.id}`),
            ...removedReactions.applied,
            ...(penaltyApplied ? [`${target.id}:${penaltyStatus.id}`] : []),
            ...penaltyReactions.applied,
          ],
          killed: false,
          message: `${target.name} termina a forma racial ${operation.formId} após ${missedTurns} turnos sem acertar.`,
        });
        break;
      }
      if (operation.operation === 'status_consume') {
        const effectiveCost = effectiveStatusCost(state, target, reactionAction, operation.amount);
        if (effectiveCost <= 0) continue;
        const costStatus = target.effects.find((candidate) => candidate.id === operation.statusId);
        const availableCost = costStatus ? Math.max(1, costStatus.potency ?? 1) : 0;
        if (costStatus && availableCost >= effectiveCost) {
          const remaining = Math.floor(availableCost - effectiveCost);
          if (remaining <= 0) {
            const removed = removeActorEffects(target, (candidate) => candidate === costStatus);
            const reactions = reactToRemovedStatuses(removed, operation.operation);
            createLog(state, {
              timeMs: state.nowMs,
              kind: 'action_skipped',
              actorId: target.id,
              targetId: target.id,
              hit: true,
              evaded: false,
              blocked: false,
              damageInitial: 0,
              damageFinal: 0,
              modifiers: [],
              tagInteractions: interactionLogs(reactions.rules),
              resourceChanges: [],
              effectsApplied: [
                ...removed.map(({ id }) => `status-consumed:${id}`),
                ...reactions.applied,
              ],
              killed: false,
              message: `${target.name} consome ${operation.statusId}.`,
            });
          } else {
            reduceStatusPotency(costStatus, effectiveCost);
          }
        } else if (operation.removeSelfWhenInsufficient) {
          const removableStatusIds = new Set(operation.removeStatusIds ?? []);
          const removed = removeActorEffects(
            target,
            (candidate) =>
              candidate === effect ||
              (removableStatusIds.has(candidate.id) &&
                candidate.source?.id === operation.removeSourceId),
          );
          const reactions = reactToRemovedStatuses(removed, operation.operation);
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'action_skipped',
            actorId: target.id,
            targetId: target.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: interactionLogs(reactions.rules),
            resourceChanges: [],
            effectsApplied: [
              ...removed.map(({ id }) => `status-removed:${id}`),
              ...reactions.applied,
            ],
            killed: false,
            message: `${target.name} remove efeitos após não conseguir consumir ${operation.statusId}.`,
          });
        }
        if (!target.effects.includes(effect)) break;
        continue;
      }
      if (operation.operation === 'status_remove') {
        const removed = removeActorEffects(
          target,
          (candidate) => candidate.id === operation.statusId,
        );
        const reactions = reactToRemovedStatuses(removed, operation.operation);
        if (removed.length > 0) {
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'action_skipped',
            actorId: target.id,
            targetId: target.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: interactionLogs(reactions.rules),
            resourceChanges: [],
            effectsApplied: [
              ...removed.map(({ id }) => `status-removed:${id}`),
              ...reactions.applied,
            ],
            killed: false,
            message: `${target.name} remove ${operation.statusId}.`,
          });
        }
        continue;
      }
      if (operation.operation === 'status_dependency') {
        effect.mechanicCounters ??= {};
        const deprivationTurns = effect.mechanicCounters[operation.stateKey] ?? 0;
        const availableStatus = operation.requiredStatuses
          .map((requirement) => {
            const status = target.effects.find(
              (candidate) => candidate.id === requirement.statusId,
            );
            return {
              requirement,
              status,
              potency: status ? Math.max(1, status.potency ?? 1) : 0,
            };
          })
          .find(({ requirement, status, potency }) =>
            Boolean(status && potency >= requirement.minimumPotency),
          );
        const penaltySourceId = effect.source?.id ?? effect.id;
        const activePenalty = target.effects.find(
          (candidate) =>
            candidate.id === operation.penaltyStatus.id && candidate.source?.id === penaltySourceId,
        );
        if (availableStatus) {
          effect.mechanicCounters[operation.stateKey] = 0;
          if (!activePenalty) continue;
          const remaining = Math.floor(
            availableStatus.potency - availableStatus.requirement.consume,
          );
          let consumedStatuses: AppliedCombatEffect[] = [];
          if (remaining <= 0) {
            consumedStatuses = removeActorEffects(
              target,
              (candidate) => candidate === availableStatus.status,
            );
          } else {
            reduceStatusPotency(availableStatus.status!, availableStatus.requirement.consume);
          }
          const removedDebuffs = removeActorEffects(
            target,
            (candidate) =>
              operation.recoveryCategories.includes(candidate.category) &&
              !operation.recoveryExcludedStatusIds?.includes(candidate.id),
          );
          const reactions = reactToRemovedStatuses(
            [...consumedStatuses, ...removedDebuffs],
            operation.operation,
          );
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'action_skipped',
            actorId: target.id,
            targetId: target.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: interactionLogs(reactions.rules),
            resourceChanges: [],
            effectsApplied: [
              `status-consumed:${availableStatus.requirement.statusId}`,
              ...removedDebuffs.map(({ id }) => `status-removed:${id}`),
              ...reactions.applied,
            ],
            killed: false,
            message: `${target.name} consome ${availableStatus.requirement.statusId} e remove os efeitos elegíveis de ${operation.recoveryCategories.join(', ')}.`,
          });
          continue;
        }

        const nextDeprivationTurns = deprivationTurns + 1;
        effect.mechanicCounters[operation.stateKey] = nextDeprivationTurns;
        if (nextDeprivationTurns < operation.missingTurnsBeforePenalty) continue;
        const statusRegistry = state.statusRegistry ?? CORE_STATUS_REGISTRY;
        const statusMechanics = resolveStatusMechanics(operation.penaltyStatus, statusRegistry);
        const maximumPotency = Math.min(
          statusMechanics?.maxPotency ?? MAX_STATUS_VALUE,
          target.statusPotencyCaps?.[operation.penaltyStatus.id] ?? MAX_STATUS_VALUE,
        );
        const requestedPotency = Math.min(
          maximumPotency,
          nextDeprivationTurns - operation.missingTurnsBeforePenalty + 1,
        );
        const statusSource = effect.source ?? { kind: 'race' as const, id: effect.id };
        const penaltyStatus = sourcedStatus(
          {
            ...operation.penaltyStatus,
            potency: requestedPotency,
            counter: Math.max(1, Math.floor(operation.penaltyStatus.counter ?? 1)),
          },
          statusSource,
        );
        if (statusIsImmune(target, penaltyStatus, state.tagRegistry, target, state.statusRegistry))
          continue;
        const beforePotency = activePenalty?.potency ?? 0;
        applyStatus(
          target,
          penaltyStatus,
          state.nowMs,
          target,
          state.tagRegistry,
          statusRegistry,
          state.resolvingActorId,
          1,
          state,
        );
        const updatedPenalty = target.effects.find(
          (candidate) =>
            candidate.id === operation.penaltyStatus.id && candidate.source?.id === penaltySourceId,
        );
        if (!updatedPenalty) continue;
        updatedPenalty.potency = Math.max(
          Math.min(maximumPotency, updatedPenalty.potency ?? 1),
          requestedPotency,
        );
        updatedPenalty.counter = Math.max(1, Math.floor(operation.penaltyStatus.counter ?? 1));
        updatedPenalty.skipTurnAtActionCount = target.actionsTaken;
        if (statusMechanics?.durationUnit === 'turns') delete updatedPenalty.expiresAt;
        if (updatedPenalty.potency > beforePotency) {
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'action_skipped',
            actorId: target.id,
            targetId: target.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: [],
            resourceChanges: [],
            effectsApplied: [operation.penaltyStatus.id],
            killed: false,
            message: `${target.name} acumula ${operation.penaltyStatus.id} ${updatedPenalty.potency}/${updatedPenalty.counter}.`,
          });
        }
        continue;
      }
      if (operation.operation === 'damage') {
        if (operation.requiresResourceCost && !action?.cost) continue;
        if (operation.actionKinds && (!action || !operation.actionKinds.includes(action.kind))) {
          continue;
        }
        const potency = effect.potency ?? 1;
        let amount: number;
        if (operation.formula === 'potency' || operation.formula === 'potency_per_elapsed_turn') {
          const elapsed =
            operation.formula === 'potency_per_elapsed_turn' ? (effect.elapsedTurns ?? 0) + 1 : 1;
          amount = (operation.amountPerPotency ?? 1) * potency * elapsed;
        } else if (operation.formula === 'max_hp_percent_per_nearby_status') {
          const nearby = state.actors.filter((candidate) => {
            const distance =
              Math.abs(candidate.position.x - target.position.x) +
              Math.abs(candidate.position.y - target.position.y);
            return (
              candidate.state === 'alive' &&
              distance <= 1 &&
              candidate.effects.some(
                (candidateEffect) => candidateEffect.id === operation.nearbyStatusId,
              )
            );
          }).length;
          const count = Math.min(nearby, operation.maxNearby ?? Number.MAX_SAFE_INTEGER);
          amount = target.hp.maximum * ((operation.percentage ?? 0) / 100) * count * potency;
        } else {
          const elapsed =
            operation.formula === 'max_hp_percent_per_potency_per_elapsed_turn'
              ? (effect.elapsedTurns ?? 0) + 1
              : 1;
          amount = target.hp.maximum * ((operation.percentage ?? 0) / 100) * potency * elapsed;
        }
        amount = Math.floor(Math.max(0, amount));
        if (amount === 0) continue;
        const source =
          state.actors.find((candidate) => candidate.id === effect.sourceActorId) ?? target;
        const statusAction: CombatAction = {
          id: `status:${effect.id}`,
          name: effect.id,
          kind: operation.channel === 'magical' ? 'magic' : 'attack',
          target: 'enemy',
          intervalMs: 1,
          accuracy: 1,
          damage: {
            amount,
            channel: operation.channel,
            properties: [],
            origin: effect.source ?? { kind: 'effect', id: effect.id },
          },
        };
        const result = applyDamage(state, source, target, statusAction);
        createLog(state, {
          ...result,
          timeMs: state.nowMs,
          kind: 'attack',
          actorId: source.id,
          targetId: target.id,
          actionId: statusAction.id,
          message: `${effect.id} causa ${result.damageFinal} de dano a ${target.name}.`,
        });
        if (result.killed) triggerDeathBurst(state, target, source, statusAction);
      } else if (operation.operation === 'resource_drain') {
        const changes: CombatLogEntry['resourceChanges'] = [];
        for (const [resource, before] of Object.entries(target.energy)) {
          if (before <= 0) continue;
          const after = Math.max(
            0,
            before - Math.floor(before * operation.fractionPerPotency * (effect.potency ?? 1)),
          );
          target.energy[resource] = after;
          changes.push({ actorId: target.id, resource, before, after });
        }
        if (changes.length) {
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'action_skipped',
            actorId: target.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: [],
            resourceChanges: changes,
            effectsApplied: [effect.id],
            killed: false,
            message: `${effect.id} consome energia de ${target.name}.`,
          });
        }
      } else if (operation.operation === 'heal') {
        const before = target.hp.current;
        const restored = environmentBlocksHealing(state, target)
          ? 0
          : Math.floor(
              statusModifiedValue(
                target,
                'healing_received',
                target.hp.maximum *
                  (operation.maxHpPercentPerPotency / 100) *
                  (effect.potency ?? 1),
              ),
            );
        target.hp.current = Math.min(target.hp.maximum, target.hp.current + restored);
        if (target.hp.current > before) {
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'heal',
            actorId: target.id,
            targetId: target.id,
            actionId: `status:${effect.id}`,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: [],
            hpChange: { before, after: target.hp.current },
            resourceChanges: [],
            effectsApplied: [effect.id],
            killed: false,
            message: `${effect.id} restaura ${target.hp.current - before} HP de ${target.name}.`,
          });
        }
      } else if (operation.operation === 'resource_restore') {
        const before = target.energy[operation.resource] ?? 0;
        const capacity = target.energyCapacity?.[operation.resource] ?? Number.MAX_SAFE_INTEGER;
        const after = Math.min(
          capacity,
          before + Math.floor(operation.amountPerPotency * (effect.potency ?? 1)),
        );
        target.energy[operation.resource] = after;
        if (after > before) {
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'action_skipped',
            actorId: target.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: [],
            resourceChanges: [{ actorId: target.id, resource: operation.resource, before, after }],
            effectsApplied: [effect.id],
            killed: false,
            message: `${effect.id} restaura ${after - before} de ${operation.resource} para ${target.name}.`,
          });
        }
      } else if (operation.operation === 'resource_transfer') {
        const source =
          state.actors.find((candidate) => candidate.id === effect.sourceActorId) ?? target;
        const donor = operation.from === 'self' ? target : source;
        const recipient = operation.to === 'self' ? target : source;
        if (donor.id === recipient.id || donor.state !== 'alive' || recipient.state !== 'alive') {
          continue;
        }
        const donorBefore = Math.max(0, donor.energy[operation.fromResource] ?? 0);
        const recipientBefore = Math.max(0, recipient.energy[operation.toResource] ?? 0);
        const recipientCapacity =
          recipient.energyCapacity?.[operation.toResource] ?? Number.MAX_SAFE_INTEGER;
        const amount = Math.min(
          Math.floor(operation.amountPerPotency * (effect.potency ?? 1)),
          donorBefore,
          Math.max(0, recipientCapacity - recipientBefore),
        );
        if (amount <= 0) continue;
        const donorAfter = donorBefore - amount;
        const recipientAfter = recipientBefore + amount;
        donor.energy[operation.fromResource] = donorAfter;
        recipient.energy[operation.toResource] = recipientAfter;
        createLog(state, {
          timeMs: state.nowMs,
          kind: 'action_skipped',
          actorId: target.id,
          targetId: source.id,
          hit: true,
          evaded: false,
          blocked: false,
          damageInitial: 0,
          damageFinal: 0,
          modifiers: [],
          tagInteractions: [],
          resourceChanges: [
            {
              actorId: donor.id,
              resource: operation.fromResource,
              before: donorBefore,
              after: donorAfter,
            },
            {
              actorId: recipient.id,
              resource: operation.toResource,
              before: recipientBefore,
              after: recipientAfter,
            },
          ],
          effectsApplied: [effect.id],
          killed: false,
          message: `${effect.id} transfere ${amount} de ${operation.fromResource} para ${operation.toResource}.`,
        });
      } else if (operation.operation === 'status_apply') {
        const source =
          state.actors.find((candidate) => candidate.id === effect.sourceActorId) ?? target;
        const recipient = operation.target === 'self' ? target : source;
        if (recipient.state !== 'alive') continue;
        const status = sourcedStatus(
          {
            ...operation.status,
            potency:
              (operation.status.potency ?? 1) +
              Math.max(0, (effect.potency ?? 1) - 1) * (operation.potencyPerPotency ?? 0),
          },
          effect.source ?? { kind: 'effect', id: effect.id },
        );
        if (
          !statusIsImmune(recipient, status, state.tagRegistry, source, state.statusRegistry) &&
          applyStatus(
            recipient,
            status,
            state.nowMs,
            source,
            state.tagRegistry,
            state.statusRegistry ?? CORE_STATUS_REGISTRY,
            state.resolvingActorId,
            1,
            state,
          )
        ) {
          createLog(state, {
            timeMs: state.nowMs,
            kind: 'action_skipped',
            actorId: source.id,
            targetId: recipient.id,
            hit: true,
            evaded: false,
            blocked: false,
            damageInitial: 0,
            damageFinal: 0,
            modifiers: [],
            tagInteractions: [],
            resourceChanges: [],
            effectsApplied: [status.id],
            killed: false,
            message: `${effect.id} aplica ${status.id} a ${recipient.name}.`,
          });
        }
      } else {
        const decayOperation = operation as Extract<
          StatusMechanicOperation,
          { operation: 'decay' }
        >;
        if (effect.persistent) continue;
        if (!effect.persistent && decayOperation.counter) {
          effect.counter =
            decayOperation.counter.mode === 'half'
              ? Math.floor((effect.counter ?? 1) / 2)
              : (effect.counter ?? 1) - (decayOperation.counter.amount ?? 1);
        }
        if (decayOperation.potency) {
          const potency = effect.potency ?? 1;
          const raw =
            decayOperation.potency.mode === 'subtract'
              ? potency - decayOperation.potency.amount
              : decayOperation.potency.mode === 'multiply'
                ? potency * decayOperation.potency.amount
                : potency / decayOperation.potency.amount;
          const decayedPotency =
            decayOperation.potency.rounding === 'ceil' ? Math.ceil(raw) : Math.floor(raw);
          if (decayedPotency <= 0) {
            reduceStatusPotency(effect, Math.max(1, Math.floor(effect.potency ?? 1)));
          } else {
            setStatusPotency(effect, decayedPotency);
          }
        }
      }
    }
    if (
      effect.mechanics.durationUnit === 'turns' &&
      !effect.persistent &&
      !effect.mechanics.actionRules?.keepUntilConsumed
    ) {
      const hasCounterDecay = effect.mechanics.operations.some(
        (operation) => operation.operation === 'decay' && operation.counter,
      );
      if (!hasCounterDecay && trigger === 'turn_end') effect.counter = (effect.counter ?? 1) - 1;
    }
    if (trigger === 'turn_end') effect.elapsedTurns = (effect.elapsedTurns ?? 0) + 1;
    if (effect.potency !== undefined && effect.potency <= 0) effect.counter = 0;
    if (!effect.persistent && (effect.counter ?? 1) <= 0) {
      const removed = removeActorEffects(target, (candidate) => candidate === effect);
      const reactions = reactToRemovedStatuses(removed, 'duration_expired', 'expired');
      createLog(state, {
        timeMs: state.nowMs,
        kind: 'action_skipped',
        actorId: target.id,
        hit: false,
        evaded: false,
        blocked: false,
        damageInitial: 0,
        damageFinal: 0,
        modifiers: [],
        tagInteractions: interactionLogs(reactions.rules),
        resourceChanges: [],
        effectsApplied: [
          ...removed.map(({ id }) => `status-removed:${target.id}:${id}`),
          ...reactions.applied,
        ],
        killed: false,
        message: `Efeito expirado: ${effect.id}.`,
      });
    }
  }
  reconcileStatusDerivedBars(target);
}

function sensedCombatStrength(
  observer: CombatActor,
  target: CombatActor,
  action: CombatAction,
  state: CombatState,
): number | undefined {
  const observerView = actorView(observer, state.actors);
  const targetView = actorView(target, state.actors);
  const estimatesStrength = evaluateTagEffects(
    observer.tags,
    'targeting.check',
    {
      actor: observerView,
      attacker: observerView,
      defender: targetView,
      target: targetView,
      action,
      environment: state.environment,
    },
    state.tagRegistry,
  ).some(
    (effect) =>
      effect.type === 'targeting_modifier' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      !Array.isArray(effect.value) &&
      'estimateCombatStrength' in effect.value &&
      effect.value.estimateCombatStrength === true,
  );
  if (!estimatesStrength) return undefined;

  const physicalStrength = ['vigor', 'resistance', 'speed', 'dexterity', 'precision', 'strength']
    .map((attribute) => effectiveAttribute(target, attribute))
    .reduce((total, value) => total + value, 0);
  const energyPower =
    typeof target.perceivedEnergyPower === 'number' && Number.isFinite(target.perceivedEnergyPower)
      ? target.perceivedEnergyPower
      : typeof target.energyPower === 'number' && Number.isFinite(target.energyPower)
        ? target.energyPower
        : Object.entries(target.energy).reduce((total, [resource, amount]) => {
            if (
              ['nulo', 'null', 'energy:nulo', 'energy:null'].includes(resource.toLowerCase()) ||
              !Number.isFinite(amount)
            ) {
              return total;
            }
            return total + amount;
          }, 0);
  return Math.floor(physicalStrength + energyPower);
}

function reactToIncomingAttack(
  state: CombatState,
  attacker: CombatActor,
  defender: CombatActor,
  action: DamagingCombatAction,
): { applied: string[]; rules: TagEffect[] } {
  const defenderView = actorView(defender, state.actors);
  const effects = onlyAvailableTagEffects(
    defender,
    evaluateTagEffects(
      defender.tags,
      'attack.incoming',
      {
        actor: defenderView,
        source: actorView(attacker, state.actors),
        attacker: actorView(attacker, state.actors),
        defender: defenderView,
        target: defenderView,
        action,
        attack: { channel: action.damage.channel, properties: actionProperties(action) },
      },
      state.tagRegistry,
    ),
  );
  const applied: string[] = [];
  const usedRules: TagEffect[] = [];
  for (const effect of effects) {
    if (effect.type === 'memorize_action') {
      const remembered = defender.rememberedActionIds ?? [];
      if (remembered.includes(action.id)) continue;
      defender.rememberedActionIds = [...remembered, action.id];
      applied.push(`memorized-action:${action.id}`);
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
      usedRules.push(effect);
      continue;
    }
    const payloads =
      effect.type === 'on_self_effect'
        ? [effect.value as AppliedCombatEffect]
        : (effect.value as AppliedCombatEffect[]);
    let effectApplied = false;
    for (const status of payloads) {
      if (typeof status !== 'object' || status === null || !('id' in status)) continue;
      const payload = sourcedStatus(status, { kind: 'race', id: effect.tagId });
      if (
        typeof payload.id !== 'string' ||
        statusIsImmune(
          defender,
          payload,
          state.tagRegistry,
          attacker,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
        ) ||
        !applyStatus(
          defender,
          payload,
          state.nowMs,
          defender,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        continue;
      }
      effectApplied = true;
      applied.push(`${defender.id}:${payload.id}`);
      const reactions = runStatusAppliedReactions(state, defender, defender, action, payload);
      applied.push(...reactions.applied);
      usedRules.push(...reactions.rules);
    }
    if (effectApplied) {
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(defender, effect);
      usedRules.push(effect);
    }
  }
  return { applied, rules: usedRules };
}

function resolveDamageAction(
  state: CombatState,
  actor: CombatActor,
  target: CombatActor,
  action: DamagingCombatAction,
  resourceChanges: CombatLogEntry['resourceChanges'],
  environmentalTags: string[],
): Omit<CombatLogEntry, 'id' | 'timeMs' | 'actorId' | 'targetId' | 'actionId' | 'kind'> {
  const sensedStrengthEstimate = sensedCombatStrength(actor, target, action, state);
  const withStrengthEstimate = (
    entry: Omit<CombatLogEntry, 'id' | 'timeMs' | 'actorId' | 'targetId' | 'actionId' | 'kind'>,
  ) => {
    if (sensedStrengthEstimate !== undefined) {
      entry.sensedStrengthEstimate = sensedStrengthEstimate;
    }
    return entry;
  };
  const blocked = isTargetBlocked(target, action, actor, state.tagRegistry, state.environment);
  if (blocked.length > 0) {
    return withStrengthEstimate({
      hit: false,
      evaded: false,
      blocked: true,
      damageInitial: action.damage.amount,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: interactionLogs(blocked),
      resourceChanges,
      effectsApplied: environmentalTags,
      killed: false,
      message: `${target.name} não pode ser alcançado por esta ação.`,
    });
  }
  const incomingReactions = reactToIncomingAttack(state, actor, target, action);
  const result = rollAttack(state, actor, target, action);
  if (!result.hit || result.evaded) {
    if (result.evaded) processStatusMechanics(state, target, 'action_start', action);
    const outcomeMessage = result.evaded
      ? `${target.name} desvia de ${action.name}.`
      : `${action.name} erra ${target.name}.`;
    return withStrengthEstimate({
      hit: result.hit,
      evaded: result.evaded,
      ...(result.perceived ? { perceived: true } : {}),
      blocked: false,
      damageInitial: action.damage.amount,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: interactionLogs(incomingReactions.rules),
      resourceChanges,
      effectsApplied: [...environmentalTags, ...incomingReactions.applied],
      killed: false,
      message: result.perceived
        ? `${outcomeMessage} ${target.name} percebe o ataque acelerado.`
        : outcomeMessage,
    });
  }
  const reactiveEvasion = reactToIncomingHit(state, actor, target, action);
  if (reactiveEvasion.evaded) {
    processStatusMechanics(state, target, 'action_start', action);
    return withStrengthEstimate({
      hit: true,
      evaded: true,
      blocked: false,
      damageInitial: action.damage.amount,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: interactionLogs([...incomingReactions.rules, ...reactiveEvasion.rules]),
      resourceChanges,
      effectsApplied: [
        ...environmentalTags,
        ...incomingReactions.applied,
        ...reactiveEvasion.applied,
      ],
      killed: false,
      message: reactiveEvasion.message
        ? `${target.name}: ${reactiveEvasion.message}`
        : `${target.name} evita ${action.name} por uma reação defensiva.`,
    });
  }
  const outgoingStatusReactions = runOutgoingStatusReactions(state, actor, target, action);
  const forcedCriticalRules = reactiveEvasion.rules.filter(
    (rule) => rule.type === 'forced_critical',
  );
  const forcedCriticalMultiplier = Math.max(
    1,
    ...forcedCriticalRules.map((rule) => rule.value as number),
  );
  let resolvingAction = action;
  let criticalMultiplier = 1;
  const attackStatModifiers = onlyAvailableTagEffects(
    actor,
    evaluateTagEffects(
      actor.tags,
      'attack.outgoing',
      { damage: action.damage, attacker: actor, defender: target, action },
      state.tagRegistry,
    ),
  ).filter((effect) => effect.type === 'attack_stat_modifier');
  const criticalDamageBonus = attackStatModifiers.reduce((total, effect) => {
    const value = effect.value as { criticalDamageBonus?: number };
    return total + (value.criticalDamageBonus ?? 0);
  }, 0);
  const criticalChance = statusModifiedValue(actor, 'critical_chance', 0, {
    channel: action.damage.channel,
    opponent: target,
  });
  if (
    forcedCriticalRules.length > 0 ||
    (criticalChance > 0 && nextRandom(state) < criticalChance)
  ) {
    const statusCriticalDamageBonus = statusModifiedValue(actor, 'critical_damage', 0, {
      channel: action.damage.channel,
      opponent: target,
    });
    const totalCriticalDamageBonus = statusCriticalDamageBonus + criticalDamageBonus;
    criticalMultiplier =
      forcedCriticalRules.length > 0
        ? Math.max(forcedCriticalMultiplier, 1 + totalCriticalDamageBonus)
        : 1 + totalCriticalDamageBonus;
    resolvingAction = {
      ...action,
      damage: { ...action.damage, amount: Math.floor(action.damage.amount * criticalMultiplier) },
    };
  }
  const entry = applyDamage(state, actor, target, resolvingAction);
  entry.effectsApplied.push(...incomingReactions.applied);
  entry.tagInteractions.push(...interactionLogs(incomingReactions.rules));
  entry.effectsApplied.push(...outgoingStatusReactions.applied);
  entry.tagInteractions.push(...interactionLogs(outgoingStatusReactions.rules));
  if (result.perceived) {
    entry.perceived = true;
    entry.message = `${entry.message} ${target.name} percebe o ataque acelerado.`;
  }
  if (criticalMultiplier > 1) {
    entry.modifiers.push({
      id: 'status-critical',
      source: 'status',
      stage: 'damage',
      value: criticalMultiplier,
    });
    entry.effectsApplied.push(`critical:${criticalMultiplier}`);
  }
  entry.tagInteractions.push(...interactionLogs(forcedCriticalRules));
  entry.resourceChanges.push(...resourceChanges);
  entry.effectsApplied.push(...environmentalTags);
  runEffects(state, actor, target, action, entry);
  const landedReactions = runTagStatusReactions(
    state,
    actor,
    target,
    resolvingAction,
    'attack.landed',
  );
  entry.effectsApplied.push(...landedReactions.applied);
  entry.tagInteractions.push(...interactionLogs(landedReactions.rules));
  if (action.movement) {
    const movement = applyMovement(state, actor, target, action.movement);
    entry.message += ` ${movement.message}`;
    entry.effectsApplied.push(movement.effect);
    entry.tagInteractions.push(...movement.tagInteractions);
  }
  return withStrengthEstimate(entry);
}

function reactToIncomingHit(
  state: CombatState,
  attacker: CombatActor,
  defender: CombatActor,
  action: DamagingCombatAction,
): { evaded: boolean; applied: string[]; rules: TagEffect[]; message?: string } {
  const rules = onlyAvailableTagEffects(
    defender,
    evaluateTagEffects(
      defender.tags,
      'attack.hit',
      {
        actor: actorView(defender, state.actors),
        defender: actorView(defender, state.actors),
        attacker: actorView(attacker, state.actors),
        target: actorView(defender, state.actors),
        action,
        attack: { channel: action.damage.channel, properties: actionProperties(action) },
      },
      state.tagRegistry,
    ),
  );
  for (const rule of rules) {
    if (rule.type !== 'forced_evasion' || typeof rule.value !== 'object' || rule.value === null) {
      continue;
    }
    const value = rule.value as {
      statusId?: string;
      potencyCost?: number;
      message?: string;
      effects?: Array<{
        target: 'attacker' | 'defender';
        status: AppliedCombatEffect;
      }>;
    };
    if ((value.statusId === undefined) !== (value.potencyCost === undefined)) continue;
    const status = value.statusId
      ? defender.effects.find((effect) => effect.id === value.statusId)
      : undefined;
    const potency = status?.potency === undefined || status.potency === 0 ? 1 : status.potency;
    if (value.statusId && (!status || potency < value.potencyCost!)) continue;
    if (hasTagUsageConstraint(rule)) recordTagEffectUse(defender, rule);
    let removalReactions: { applied: string[]; rules: TagEffect[] } = {
      applied: [],
      rules: [],
    };
    if (status && value.potencyCost !== undefined) {
      const remaining = potency - value.potencyCost;
      if (remaining === 0) {
        const removed = removeActorEffects(defender, (effect) => effect === status);
        removalReactions = runStatusRemovedReactions(
          state,
          defender,
          defender,
          action,
          removed,
          'forced_evasion',
          'consumed',
        );
      } else {
        reduceStatusPotency(status, value.potencyCost);
      }
    }
    const effectReactions: { applied: string[]; rules: TagEffect[] } = {
      applied: [],
      rules: [],
    };
    for (const configuredEffect of value.effects ?? []) {
      const recipient = configuredEffect.target === 'attacker' ? attacker : defender;
      const payload = sourcedStatus(configuredEffect.status, { kind: 'race', id: rule.tagId });
      if (
        statusIsImmune(
          recipient,
          payload,
          state.tagRegistry,
          defender,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
        ) ||
        !applyStatus(
          recipient,
          payload,
          state.nowMs,
          defender,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        continue;
      }
      effectReactions.applied.push(`${recipient.id}:${payload.id}`);
      const reactions = runStatusAppliedReactions(state, defender, recipient, action, payload);
      effectReactions.applied.push(...reactions.applied);
      effectReactions.rules.push(...reactions.rules);
    }
    return {
      evaded: true,
      applied: [
        ...(value.statusId ? [`charge-consumed:${value.statusId}`] : []),
        `forced-evasion:${rule.interactionId}`,
        ...removalReactions.applied,
        ...effectReactions.applied,
      ],
      rules: [rule, ...removalReactions.rules, ...effectReactions.rules],
      ...(value.message ? { message: value.message } : {}),
    };
  }
  return { evaded: false, applied: [], rules };
}

function runTagStatusReactions(
  state: CombatState,
  actor: CombatActor,
  target: CombatActor,
  action: CombatAction,
  event = 'action.used',
): { applied: string[]; rules: TagEffect[] } {
  const context = {
    actor: actorView(actor, state.actors),
    source: actorView(actor, state.actors),
    attacker: actorView(actor, state.actors),
    target: actorView(target, state.actors),
    defender: actorView(target, state.actors),
    action,
    environment: state.environment,
  };
  const effects = onlyAvailableTagEffects(
    actor,
    evaluateTagEffects(actor.tags, event, context, state.tagRegistry),
  );
  const applied: string[] = [];
  const usedRules: TagEffect[] = [];
  for (const effect of effects) {
    if (effect.type === 'status_exchange') {
      const exchange = applyStatusExchangeReaction(state, actor, target, effect, context, action);
      if (exchange.applied.length > 0) {
        applied.push(...exchange.applied);
        usedRules.push(...exchange.rules);
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(actor, effect);
      }
      continue;
    }
    if (effect.type === 'status_remove') {
      const removal = applyStatusRemoveReaction(state, actor, target, effect, action);
      if (removal.applied.length > 0) {
        applied.push(...removal.applied);
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(actor, effect);
        usedRules.push(...removal.rules);
      }
      continue;
    }
    if (effect.type === 'area_effect') {
      applied.push(...applyAreaEffect(state, actor, effect, action));
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(actor, effect);
      usedRules.push(effect);
      continue;
    }
    if (effect.type === 'status_stack') {
      const configuration = effect.value as StatusStackConfiguration;
      if (applyStatusStackReaction(state, actor, actor, effect, context)) {
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(actor, effect);
        applied.push(`${actor.id}:${configuration.status.id}`);
        usedRules.push(effect);
        const status = actor.effects.find(({ id }) => id === configuration.status.id)!;
        const reactions = runStatusAppliedReactions(state, actor, actor, action, status);
        applied.push(...reactions.applied);
        usedRules.push(...reactions.rules);
      }
      continue;
    }
    let statusOwner: CombatActor;
    let payloads: AppliedCombatEffect[];
    let cost: { statusId: string; amount: number } | undefined;
    let effectiveCost = 0;
    if (
      effect.type === 'on_self_effect' &&
      typeof effect.value === 'object' &&
      effect.value !== null
    ) {
      statusOwner = actor;
      payloads = [
        sourcedStatus(effect.value as AppliedCombatEffect, {
          kind: 'race',
          id: effect.tagId,
        }),
      ];
    } else if (effect.type === 'on_self_effects' && Array.isArray(effect.value)) {
      statusOwner = actor;
      payloads = effect.value
        .filter(
          (status) =>
            typeof status === 'object' &&
            status !== null &&
            'id' in status &&
            typeof status.id === 'string',
        )
        .map((status) =>
          sourcedStatus(status as AppliedCombatEffect, {
            kind: 'race',
            id: effect.tagId,
          }),
        );
      if (payloads.length === 0) continue;
    } else if (
      effect.type === 'on_target_effect' &&
      typeof effect.value === 'object' &&
      effect.value !== null &&
      'status' in effect.value &&
      typeof effect.value.status === 'object' &&
      effect.value.status !== null
    ) {
      const value = effect.value as {
        status: AppliedCombatEffect;
        potencyPerApplication?: number;
        cost?: { statusId: string; amount: number };
      };
      statusOwner = target;
      cost = value.cost;
      const costStatus = cost ? actor.effects.find((status) => status.id === cost!.statusId) : null;
      const availableCost = costStatus ? Math.max(1, costStatus.potency ?? 1) : 0;
      effectiveCost = cost ? effectiveStatusCost(state, actor, action, cost.amount) : 0;
      if (cost && effectiveCost > 0 && (!costStatus || availableCost < effectiveCost)) continue;
      const applications =
        target.effects.find((status) => status.id === value.status.id)?.potency ?? 0;
      payloads = [
        sourcedStatus(
          {
            ...value.status,
            potency:
              (value.status.potency ?? 1) + applications * (value.potencyPerApplication ?? 0),
          },
          { kind: 'race', id: effect.tagId },
        ),
      ];
    } else {
      continue;
    }
    const directEnergyEffect = actionProperties(action).some((property) =>
      ['energy', 'mana', 'aura'].includes(property),
    );
    let appliedAny = false;
    for (const payload of payloads) {
      if (statusIsImmune(statusOwner, payload, state.tagRegistry, actor, state.statusRegistry))
        continue;
      if (
        !applyStatus(
          statusOwner,
          payload,
          state.nowMs,
          actor,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          directEnergyEffect ? (statusOwner.directEnergyEffectMultiplier ?? 1) : 1,
          state,
        )
      ) {
        continue;
      }
      appliedAny = true;
      applied.push(`${statusOwner.id}:${payload.id}`);
      const reactions = runStatusAppliedReactions(state, actor, statusOwner, action, payload);
      applied.push(...reactions.applied);
      usedRules.push(...reactions.rules);
    }
    if (!appliedAny) continue;
    if (hasTagUsageConstraint(effect)) recordTagEffectUse(actor, effect);
    if (cost && effectiveCost > 0) {
      // The preflight above proves the cost exists, and applying a status can only add or
      // replace effects. Resolve again by ID in case the granted status replaced this one.
      const costStatus = actor.effects.find((status) => status.id === cost.statusId)!;
      const remaining = Math.floor(Math.max(1, costStatus.potency ?? 1) - effectiveCost);
      if (remaining <= 0) {
        removeActorEffects(actor, (status) => status === costStatus);
        const reactions = runStatusAppliedReactions(
          state,
          actor,
          actor,
          action,
          costStatus,
          'status.removed',
          actor,
          { cause: 'consumed', removalOperation: 'on_target_effect' },
        );
        applied.push(...reactions.applied);
        usedRules.push(...reactions.rules);
      } else {
        reduceStatusPotency(costStatus, effectiveCost);
      }
      if (cost.statusId === 'core:charge') applied.push('charge-consumed:core:charge');
    }
    usedRules.push(effect);
  }
  return { applied, rules: usedRules };
}

function applyStatusExchangeReaction(
  state: CombatState,
  actor: CombatActor,
  target: CombatActor,
  effect: TagEffect,
  context: Record<string, unknown>,
  action: CombatAction,
): { applied: string[]; rules: TagEffect[] } {
  const exchange = effect.value as {
    consumeStatusId: string;
    consumeSource?: 'attacker' | 'any';
    consumeFrom?: 'actor' | 'target';
    consumeAmount?: number;
    rewardTo?: 'actor' | 'target';
    rewards: Array<{
      status: AppliedCombatEffect & { potency: number };
      potencyPerConsumed?: number;
      stack?: boolean;
    }>;
  };
  const statusOwner = exchange.consumeFrom === 'actor' ? actor : target;
  const rewardOwner = exchange.rewardTo === 'target' ? target : actor;
  const consumed = statusOwner.effects.find(({ id }) => id === exchange.consumeStatusId);
  if (!consumed || (exchange.consumeSource !== 'any' && consumed.sourceActorId !== actor.id)) {
    return { applied: [], rules: [] };
  }
  const availablePotency = Math.max(1, Math.floor(consumed.potency ?? 1));
  const consumedPotency =
    exchange.consumeAmount === undefined ? availablePotency : Math.floor(exchange.consumeAmount);
  if (consumedPotency <= 0 || consumedPotency > availablePotency) {
    return { applied: [], rules: [] };
  }
  const remainingPotency = availablePotency - consumedPotency;
  let removalReactions: { applied: string[]; rules: TagEffect[] } = { applied: [], rules: [] };
  if (remainingPotency <= 0) {
    removeActorEffects(statusOwner, (candidate) => candidate === consumed);
    removalReactions = runStatusAppliedReactions(
      state,
      statusOwner,
      actor,
      action,
      consumed,
      'status.removed',
      actor,
      { cause: 'consumed', removalOperation: 'status_exchange' },
    );
  } else {
    reduceStatusPotency(consumed, consumedPotency, actor.id);
  }
  const applied = [`status-consumed:${consumed.id}`, ...removalReactions.applied];
  if (consumed.id === 'core:charge') applied.push('charge-consumed:core:charge');
  const rules: TagEffect[] = [...removalReactions.rules];
  for (const reward of exchange.rewards) {
    const rewardPotency =
      reward.potencyPerConsumed === undefined
        ? reward.status.potency
        : Math.max(
            1,
            Math.floor((reward.status.potency ?? 1) + consumedPotency * reward.potencyPerConsumed),
          );
    const status = sourcedStatus(
      { ...reward.status, potency: rewardPotency },
      { kind: 'race', id: effect.tagId },
    );
    if (reward.stack) {
      const stackEffect: TagEffect = {
        ...effect,
        value: {
          status,
          potencyPerTrigger: rewardPotency,
          sourcePath: 'actor.id',
        },
      };
      if (
        applyStatusStackReaction(state, rewardOwner, actor, stackEffect, {
          ...context,
          actor: actorView(actor, state.actors),
        })
      ) {
        applied.push(`${rewardOwner.id}:${status.id}`);
        rules.push(effect);
      }
      continue;
    }
    if (
      statusIsImmune(rewardOwner, status, state.tagRegistry, actor, state.statusRegistry) ||
      !applyStatus(
        rewardOwner,
        status,
        state.nowMs,
        actor,
        state.tagRegistry,
        state.statusRegistry ?? CORE_STATUS_REGISTRY,
        state.resolvingActorId,
        1,
        state,
      )
    ) {
      continue;
    }
    applied.push(`${rewardOwner.id}:${status.id}`);
    const reactions = runStatusAppliedReactions(state, actor, rewardOwner, action, status);
    applied.push(...reactions.applied);
    rules.push(...reactions.rules);
    rules.push(effect);
  }
  return { applied, rules };
}

function applyStatusRemoveReaction(
  state: CombatState,
  owner: CombatActor,
  counterpart: CombatActor,
  effect: TagEffect,
  action: CombatAction,
): { applied: string[]; rules: TagEffect[] } {
  const value = effect.value as {
    target: 'owner' | 'counterpart';
    statusId: string;
    source?: { kind: string; id: string };
  };
  const statusOwner = value.target === 'owner' ? owner : counterpart;
  const removed = removeActorEffects(
    statusOwner,
    (candidate) =>
      candidate.id === value.statusId &&
      (!value.source ||
        (candidate.source?.kind === value.source.kind && candidate.source.id === value.source.id)),
  );
  const reactions = runStatusRemovedReactions(
    state,
    statusOwner,
    owner,
    action,
    removed,
    'status_remove',
  );
  return {
    applied: [
      ...removed.map(({ id }) => `status-removed:${statusOwner.id}:${id}`),
      ...reactions.applied,
    ],
    rules: removed.length > 0 ? [effect, ...reactions.rules] : [],
  };
}

function runStatusRemovedReactions(
  state: CombatState,
  statusOwner: CombatActor,
  remover: CombatActor,
  action: CombatAction,
  removed: AppliedCombatEffect[],
  removalOperation: string,
  cause: 'removed' | 'consumed' | 'source_dead' | 'replaced' = 'removed',
): { applied: string[]; rules: TagEffect[] } {
  const reactions = removed.map((status) =>
    runStatusAppliedReactions(
      state,
      statusOwner,
      remover,
      action,
      status,
      'status.removed',
      remover,
      {
        cause,
        removalOperation,
      },
    ),
  );
  return {
    applied: reactions.flatMap(({ applied }) => applied),
    rules: reactions.flatMap(({ rules }) => rules),
  };
}

function consumeActionStatusCost(
  state: CombatState,
  actor: CombatActor,
  action: CombatAction,
): { applied: string[]; rules: TagEffect[] } {
  const cost = action.statusCost;
  if (!cost) return { applied: [], rules: [] };
  const effectiveCost = effectiveStatusCost(state, actor, action, cost.amount);
  if (effectiveCost <= 0) return { applied: [], rules: [] };
  const status = actor.effects.find(({ id }) => id === cost.statusId)!;
  const available = Math.max(1, Math.floor(status.potency!));
  const applied = [`status-consumed:${status.id}`];
  if (status.id === 'core:charge') applied.push('charge-consumed:core:charge');
  const remaining = available - effectiveCost;
  if (remaining <= 0) {
    const removed = removeActorEffects(actor, (candidate) => candidate === status);
    const reactions = runStatusRemovedReactions(
      state,
      actor,
      actor,
      action,
      removed,
      'action_status_cost',
      'consumed',
    );
    return { applied: [...applied, ...reactions.applied], rules: reactions.rules };
  }
  reduceStatusPotency(status, effectiveCost);
  return { applied, rules: [] };
}

function runOutgoingStatusReactions(
  state: CombatState,
  actor: CombatActor,
  target: CombatActor,
  action: CombatAction,
): { applied: string[]; rules: TagEffect[] } {
  const context = {
    actor: actorView(actor, state.actors),
    source: actorView(actor, state.actors),
    attacker: actorView(actor, state.actors),
    defender: actorView(target, state.actors),
    target: actorView(target, state.actors),
    action,
    damage: action.damage,
    environment: state.environment,
  };
  const effects = onlyAvailableTagEffects(
    actor,
    evaluateTagEffects(actor.tags, 'attack.outgoing', context, state.tagRegistry),
  ).filter((effect) => effect.type === 'status_exchange' || effect.type === 'status_remove');
  const applied: string[] = [];
  const rules: TagEffect[] = [];
  for (const effect of effects) {
    if (effect.type === 'status_exchange') {
      const exchange = applyStatusExchangeReaction(state, actor, target, effect, context, action);
      if (exchange.applied.length > 0) {
        applied.push(...exchange.applied);
        rules.push(...exchange.rules);
        if (hasTagUsageConstraint(effect)) recordTagEffectUse(actor, effect);
      }
      continue;
    }
    const removal = applyStatusRemoveReaction(state, actor, target, effect, action);
    if (removal.applied.length > 0) {
      applied.push(...removal.applied);
      if (hasTagUsageConstraint(effect)) recordTagEffectUse(actor, effect);
      rules.push(...removal.rules);
    }
  }
  return { applied, rules };
}

function applyCombatEnvironmentChanges(state: CombatState, action: CombatAction): string[] {
  const applied: string[] = [];
  for (const change of action.environmentChanges ?? []) {
    const current = state.environment[change.property] ?? 1;
    const next = current * change.multiplier;
    if (
      !Number.isFinite(next) ||
      (change.property === 'actionIntervalMultiplier' && next <= 0) ||
      (change.property === 'movementDistanceMultiplier' && next < 0)
    ) {
      continue;
    }
    state.environment[change.property] = next;
    applied.push(`environment:${change.property}×${change.multiplier}`);
  }
  return applied;
}

function runSuperiorDefianceReactions(
  state: CombatState,
  superior: CombatActor,
  target: CombatActor,
  action: CombatAction,
): { applied: string[]; rules: TagEffect[] } {
  if (target.side === superior.side) return { applied: [], rules: [] };
  const rule = sharedTargetFocusRule(superior, state.actors, state.tagRegistry);
  if (!rule) return { applied: [], rules: [] };
  const configuration = sharedTargetFocusConfiguration(rule);
  if (
    !configuration?.allyTag ||
    !configuration.preferenceId ||
    !configuration.defyValue ||
    !configuration.defianceEffects?.length
  ) {
    return { applied: [], rules: [] };
  }
  const eligibleTargetIds = new Set(
    state.actors
      .filter((candidate) => candidate.state === 'alive' && candidate.side !== superior.side)
      .map(({ id }) => id),
  );
  const followers = state.actors.filter(
    (candidate) =>
      candidate.id !== superior.id &&
      candidate.side === superior.side &&
      candidate.state === 'alive' &&
      candidate.tags.includes(configuration.allyTag!) &&
      candidate.racialPreferences?.[configuration.preferenceId!] === configuration.defyValue &&
      (superior.level ?? 0) >=
        (candidate.level ?? 0) + (configuration.minimumLevelDifference ?? 0) &&
      getSharedTargetFocusLeader(candidate, state.actors, configuration, eligibleTargetIds)?.id ===
        superior.id,
  );
  const applied: string[] = [];
  const rules: TagEffect[] = [];
  for (const follower of followers) {
    let appliedAny = false;
    for (const configuredEffect of configuration.defianceEffects) {
      const payload = sourcedStatus(configuredEffect, { kind: 'race', id: rule.tagId });
      if (
        statusIsImmune(
          follower,
          payload,
          state.tagRegistry,
          superior,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
        ) ||
        !applyStatus(
          follower,
          payload,
          state.nowMs,
          superior,
          state.tagRegistry,
          state.statusRegistry ?? CORE_STATUS_REGISTRY,
          state.resolvingActorId,
          1,
          state,
        )
      ) {
        continue;
      }
      appliedAny = true;
      applied.push(`${follower.id}:${payload.id}`);
      const reactions = runStatusAppliedReactions(state, superior, follower, action, payload);
      applied.push(...reactions.applied);
      rules.push(...reactions.rules);
    }
    if (appliedAny) rules.push(rule);
  }
  return { applied, rules };
}

function processAction(state: CombatState, actor: CombatActor): CombatAction | undefined {
  const environmentalTags = applyEnvironmentalEffects(state, actor);
  const selected = chooseAction(actor, state, actionWorldTime(state));
  if (!selected) {
    createLog(state, {
      timeMs: state.nowMs,
      kind: 'action_skipped',
      actorId: actor.id,
      hit: false,
      evaded: false,
      blocked: false,
      damageInitial: 0,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: [],
      resourceChanges: [],
      effectsApplied: environmentalTags,
      killed: false,
      message: `${actor.name} não possui ação válida ou recurso suficiente.`,
    });
    actor.actionsTaken = (actor.actionsTaken ?? 0) + 1;
    scheduleNext(state, actor, undefined);
    return undefined;
  }
  const { action, target } = selected;
  actor.lastTargetId = target.id;
  const superiorDefiance = runSuperiorDefianceReactions(state, actor, target, action);
  environmentalTags.push(...superiorDefiance.applied);
  if (!affordable(state, actor, action) || actionBlockedByStatus(state, actor, action)) {
    createLog(state, {
      timeMs: state.nowMs,
      kind: 'action_skipped',
      actorId: actor.id,
      targetId: target.id,
      actionId: action.id,
      hit: false,
      evaded: false,
      blocked: false,
      damageInitial: action.damage?.amount ?? 0,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: interactionLogs(superiorDefiance.rules),
      resourceChanges: [],
      effectsApplied: environmentalTags,
      killed: false,
      message: `${actor.name} perde a condição necessária para executar ${action.name}.`,
    });
    actor.actionsTaken = (actor.actionsTaken ?? 0) + 1;
    scheduleNext(state, actor, action);
    return action;
  }
  recordActionUse(actor, target, action, actionWorldTime(state));
  const resourceChanges: CombatLogEntry['resourceChanges'] = [];
  if (action.cost) {
    const cost = action.cost;
    const before = actor.energy[cost.resource] ?? 0;
    const after = before - effectiveResourceCost(state, actor, action, cost);
    actor.energy[cost.resource] = after;
    resourceChanges.push({ actorId: actor.id, resource: cost.resource, before, after });
  }
  awardActionMastery(actor, action);
  const statusCost = consumeActionStatusCost(state, actor, action);
  const grantedPropertyCosts = consumeGrantedStatusProperties(state, actor, action);
  environmentalTags.push(
    ...grantedPropertyCosts.consumed.map((effectId) => `charge-consumed:${effectId}`),
    ...grantedPropertyCosts.applied,
    ...statusCost.applied,
  );
  processStatusMechanics(state, actor, 'action_start', action);
  if (actor.state !== 'alive') {
    actor.actionsTaken = (actor.actionsTaken ?? 0) + 1;
    scheduleNext(state, actor, action);
    return action;
  }
  const forcedFailures = actor.effects.filter((effect) => {
    const rules = effect.mechanics?.actionRules;
    return (
      rules?.failActions && (!rules.failActionKinds || rules.failActionKinds.includes(action.kind))
    );
  });
  if (forcedFailures.length) {
    const failedStatusIds: string[] = [];
    const failureReactions: { applied: string[]; rules: TagEffect[] } = {
      applied: [],
      rules: [],
    };
    for (const effect of forcedFailures) {
      if (!actor.effects.includes(effect)) continue;
      failedStatusIds.push(effect.id);
      const remaining = reduceStatusPotency(
        effect,
        effect.mechanics?.actionRules?.consumePotencyOnFailure ?? 1,
      );
      if (remaining <= 0) {
        const removed = removeActorEffects(actor, (candidate) => candidate === effect);
        const reactions = runStatusRemovedReactions(
          state,
          actor,
          actor,
          action,
          removed,
          'action_failure',
          'consumed',
        );
        failureReactions.applied.push(...reactions.applied);
        failureReactions.rules.push(...reactions.rules);
      }
    }
    createLog(state, {
      timeMs: state.nowMs,
      kind: 'action_skipped',
      actorId: actor.id,
      targetId: target.id,
      actionId: action.id,
      hit: false,
      evaded: false,
      blocked: false,
      damageInitial: action.damage?.amount ?? 0,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: interactionLogs([
        ...grantedPropertyCosts.rules,
        ...statusCost.rules,
        ...failureReactions.rules,
      ]),
      resourceChanges,
      effectsApplied: [
        ...environmentalTags,
        ...failedStatusIds.map((id) => `failed:${id}`),
        ...failureReactions.applied,
      ],
      killed: false,
      message: `${actor.name} falha em executar ${action.name}.`,
    });
    actor.actionsTaken = (actor.actionsTaken ?? 0) + 1;
    scheduleNext(state, actor, action);
    return action;
  }
  const actionUsed = runTagStatusReactions(state, actor, target, action);
  actionUsed.rules.push(...superiorDefiance.rules);
  actionUsed.rules.push(...grantedPropertyCosts.rules);
  actionUsed.rules.push(...statusCost.rules);
  environmentalTags.push(...actionUsed.applied);
  if (action.damage) {
    actor.attacksTaken = (actor.attacksTaken ?? 0) + 1;
    const damagingAction: DamagingCombatAction = { ...action, damage: action.damage };
    const targets = isAreaAction(action)
      ? areaTargets(action, actor, state.actors, state.tagRegistry)
      : [target];
    let firstEntry:
      | Omit<CombatLogEntry, 'id' | 'timeMs' | 'actorId' | 'targetId' | 'actionId' | 'kind'>
      | undefined;
    for (const targetActor of targets) {
      if (targetActor.state !== 'alive') continue;
      const includeCastState = firstEntry === undefined;
      const targetEntry = resolveDamageAction(
        state,
        actor,
        targetActor,
        damagingAction,
        includeCastState ? resourceChanges : [],
        includeCastState ? environmentalTags : [],
      );
      const actionLog = createLog(state, {
        ...targetEntry,
        timeMs: state.nowMs,
        kind: 'attack',
        actorId: actor.id,
        targetId: targetActor.id,
        actionId: action.id,
      });
      if (includeCastState) {
        actionLog.tagInteractions.push(...interactionLogs(actionUsed.rules));
      }
      if (targetEntry.hit && !targetEntry.evaded && !targetEntry.blocked) {
        actor.successfulHits = (actor.successfulHits ?? 0) + 1;
        processDamageReactions(
          state,
          actor,
          targetActor,
          damagingAction,
          { ...targetEntry, hpChange: targetEntry.hpChange! },
          actionLog,
        );
      }
      if (targetEntry.killed) triggerDeathBurst(state, targetActor, actor, action);
      if (targetEntry.evaded || targetEntry.blocked) {
        const outcomeEvent = targetEntry.blocked ? 'attack.blocked' : 'attack.evaded';
        const outcomeOwner = targetEntry.blocked ? targetActor : actor;
        const outcomeOwnerView = actorView(outcomeOwner, state.actors);
        const outcomeReactions = applyAttackOutcomeStatusReactions(
          state,
          outcomeOwner,
          targetEntry.blocked ? actor : targetActor,
          outcomeEvent,
          {
            actor: outcomeOwnerView,
            source: outcomeOwnerView,
            attacker: actorView(actor, state.actors),
            defender: actorView(targetActor, state.actors),
            target: targetEntry.blocked
              ? actorView(actor, state.actors)
              : actorView(targetActor, state.actors),
            action: damagingAction,
            attack: {
              channel: damagingAction.damage.channel,
              properties: actionProperties(damagingAction),
            },
          },
          damagingAction,
        );
        actionLog.effectsApplied.push(...outcomeReactions.applied);
        actionLog.tagInteractions.push(...interactionLogs(outcomeReactions.rules));
        if (targetEntry.blocked) {
          const defendedReactions = applyAttackOutcomeStatusReactions(
            state,
            actor,
            targetActor,
            'attack.defended',
            {
              actor: actorView(actor, state.actors),
              source: actorView(actor, state.actors),
              attacker: actorView(actor, state.actors),
              defender: actorView(targetActor, state.actors),
              target: actorView(targetActor, state.actors),
              action: damagingAction,
              attack: {
                channel: damagingAction.damage.channel,
                properties: actionProperties(damagingAction),
              },
            },
            damagingAction,
          );
          actionLog.effectsApplied.push(...defendedReactions.applied);
          actionLog.tagInteractions.push(...interactionLogs(defendedReactions.rules));
        }
        runCounterattack(state, targetActor, actor, outcomeEvent);
      } else if (!targetEntry.hit) {
        const missedReactions = applyAttackOutcomeStatusReactions(
          state,
          actor,
          targetActor,
          'attack.missed',
          {
            actor: actorView(actor, state.actors),
            source: actorView(actor, state.actors),
            attacker: actorView(actor, state.actors),
            defender: actorView(targetActor, state.actors),
            target: actorView(targetActor, state.actors),
            action: damagingAction,
            attack: {
              channel: damagingAction.damage.channel,
              properties: actionProperties(damagingAction),
            },
          },
          damagingAction,
        );
        actionLog.effectsApplied.push(...missedReactions.applied);
        actionLog.tagInteractions.push(...interactionLogs(missedReactions.rules));
      }
      firstEntry ??= targetEntry;
    }
    const consumedStatuses = consumeAttackStatuses(state, actor, action);
    if (consumedStatuses.consumed.length || consumedStatuses.applied.length) {
      const actionLog = [...state.log]
        .reverse()
        .find((entry) => entry.actorId === actor.id && entry.actionId === action.id);
      actionLog?.effectsApplied.push(
        ...consumedStatuses.consumed.map((effectId) => `consumed:${effectId}`),
        ...consumedStatuses.applied,
      );
      actionLog?.tagInteractions.push(...interactionLogs(consumedStatuses.rules));
    }
    actor.actionsTaken = (actor.actionsTaken ?? 0) + 1;
    scheduleNext(state, actor, action);
    return action;
  }
  let entry: Omit<CombatLogEntry, 'id' | 'timeMs' | 'actorId' | 'targetId' | 'actionId' | 'kind'>;
  if (action.kind === 'mount' && action.mount) {
    const speed = Math.floor(effectiveAttribute(actor, 'speed') * action.mount.speedMultiplier);
    if (!Number.isSafeInteger(speed)) {
      throw new Error(`Combat mount ${action.mount.id} has an unsafe Speed.`);
    }
    actor.mount = {
      ...action.mount,
      tags: [...action.mount.tags],
      riderTags: [...action.mount.riderTags],
      speed: Math.max(1, speed),
    };
    actor.tags = [...new Set([...actor.tags, ...action.mount.riderTags])];
    entry = {
      hit: true,
      evaded: false,
      blocked: false,
      damageInitial: 0,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: [],
      resourceChanges,
      effectsApplied: [...environmentalTags, `summoned:${action.mount.id}`],
      killed: false,
      message: `${actor.name} convoca ${action.mount.name} e a monta.`,
    };
  } else if (action.kind === 'heal' || action.kind === 'support') {
    const before = target.hp.current;
    const healingAmount = environmentBlocksHealing(state, target)
      ? 0
      : statusModifiedValue(
          target,
          'healing_received',
          statusModifiedValue(actor, 'healing_done', action.healing ?? 0),
        );
    target.hp.current = Math.min(
      target.hp.maximum,
      target.hp.current + Math.max(0, Math.floor(healingAmount)),
    );
    entry = {
      hit: true,
      evaded: false,
      blocked: false,
      damageInitial: 0,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: [],
      hpChange: { before, after: target.hp.current },
      resourceChanges,
      effectsApplied: environmentalTags,
      killed: false,
      message: `${actor.name} recupera ${target.hp.current - before} HP de ${target.name}.`,
    };
    runEffects(state, actor, target, action, entry);
    const environmentChanges = applyCombatEnvironmentChanges(state, action);
    if (environmentChanges.length) {
      entry.effectsApplied.push(...environmentChanges);
      entry.message = `${actor.name} altera a regra ambiental; ela vale até o fim do combate.`;
      const reactions = runTagStatusReactions(state, actor, target, action, 'environment.changed');
      entry.effectsApplied.push(...reactions.applied);
      actionUsed.rules.push(...reactions.rules);
    }
  } else if (action.kind === 'summon' && action.summon) {
    const spec = action.summon;
    const inheritActor = spec.inheritActor;
    const inheritsIdentity = inheritActor?.identity === true;
    const inheritedAttributes = { ...spec.attributes };
    if (inheritActor?.attributes) {
      for (const attribute of Object.keys(actor.attributes)) {
        const scaled = Math.floor(
          effectiveAttribute(actor, attribute) * inheritActor.attributes.multiplier,
        );
        inheritedAttributes[attribute] = attribute === 'speed' ? Math.max(1, scaled) : scaled;
      }
    }
    const summonedId = `${actor.id}:summon:${spec.id}:${(actor.actionsTaken ?? 0) + 1}`;
    const summonAttackId = `${spec.id}:attack`;
    const summoned: CombatActor = {
      id: summonedId,
      name: inheritsIdentity ? actor.name : spec.name,
      speciesId: inheritsIdentity ? actor.speciesId : spec.speciesId,
      tags: [...new Set([...spec.tags, ...(inheritActor?.tags === true ? actor.tags : [])])],
      side: actor.side,
      ...(inheritsIdentity && actor.heightMeters !== undefined
        ? { heightMeters: actor.heightMeters }
        : spec.heightMeters !== undefined
          ? { heightMeters: spec.heightMeters }
          : {}),
      attributes: inheritedAttributes,
      hp: { ...spec.hp },
      tenacity: { ...spec.tenacity },
      massKg: inheritsIdentity && actor.massKg !== undefined ? actor.massKg : (spec.massKg ?? 70),
      energy: { ...spec.energy },
      equipment: [],
      actions: [
        {
          id: summonAttackId,
          name: spec.name,
          kind: spec.damage.channel === 'magical' ? 'magic' : 'attack',
          target: 'enemy',
          intervalMs: spec.intervalMs,
          accuracy: spec.accuracy,
          damage: structuredClone(spec.damage),
        },
      ],
      effects: [],
      policy: { id: `${spec.id}:policy`, rules: [] },
      actionPriority: [summonAttackId],
      mitigation: { ...spec.mitigation },
      position: {
        x: actor.position.x + spec.positionOffset.x,
        y: actor.position.y + spec.positionOffset.y,
      },
      state: 'alive',
      nextEventAt: state.nowMs,
      summonedBy: actor.id,
      summonedByActionId: action.id,
    };
    state.actors.push(summoned);
    entry = {
      hit: true,
      evaded: false,
      blocked: false,
      damageInitial: 0,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: [],
      resourceChanges,
      effectsApplied: [...environmentalTags, `summoned:${summoned.id}`],
      killed: false,
      message: `${actor.name} invoca ${summoned.name}.`,
    };
  } else {
    entry = {
      hit: true,
      evaded: false,
      blocked: false,
      damageInitial: 0,
      damageFinal: 0,
      modifiers: [],
      tagInteractions: [],
      resourceChanges,
      effectsApplied: environmentalTags,
      killed: false,
      message: `${actor.name} executa ${action.name}.`,
    };
    if (action.movement) {
      const movement = applyMovement(state, actor, target, action.movement);
      entry.message = `${actor.name} executa ${action.name}. ${movement.message}`;
      entry.effectsApplied.push(movement.effect);
      entry.tagInteractions.push(...movement.tagInteractions);
    }
    runEffects(state, actor, target, action, entry);
  }
  if (action.kind === 'summon' || action.kind === 'mount') {
    const summonedReactions = runTagStatusReactions(state, actor, target, action, 'summon');
    entry.effectsApplied.push(...summonedReactions.applied);
    actionUsed.rules.push(...summonedReactions.rules);
  }
  const actionLog = createLog(state, {
    ...entry,
    timeMs: state.nowMs,
    kind:
      action.kind === 'summon' || action.kind === 'mount'
        ? 'summon'
        : action.kind === 'heal' || action.kind === 'support'
          ? 'heal'
          : 'attack',
    actorId: actor.id,
    targetId: target.id,
    actionId: action.id,
  });
  actionLog.tagInteractions.push(...interactionLogs(actionUsed.rules));
  actor.actionsTaken = (actor.actionsTaken ?? 0) + 1;
  scheduleNext(state, actor, action);
  return action;
}

function activeSides(state: CombatState): Set<string> {
  return new Set(
    state.actors.filter((actor) => actor.state === 'alive').map((actor) => actor.side),
  );
}

interface StatusStackConfiguration {
  status: AppliedCombatEffect;
  potencyPerTrigger: number;
  maximumPotency?: number;
  maximumPotencyPerSource?: number;
  sourcePath: string;
  skipInitialTurnEnd?: boolean;
}

function applyStatusStackReaction(
  state: CombatState,
  target: CombatActor,
  sourceActor: CombatActor,
  effect: TagEffect,
  context: Record<string, unknown>,
): boolean {
  const configuration = effect.value as StatusStackConfiguration;
  const sourceId = pathValue(context, configuration.sourcePath);
  if (typeof sourceId !== 'string' || !sourceId.trim()) return false;
  const active = target.effects.find(({ id }) => id === configuration.status.id);
  const sourcePotencies = { ...(active?.sourcePotencies ?? {}) };
  const untrackedPotency =
    active?.untrackedPotency ??
    (active && active.sourcePotencies === undefined ? (active.potency ?? 1) : 0);
  const trackedPotency = Object.values(sourcePotencies).reduce((total, value) => total + value, 0);
  const currentPotency = untrackedPotency + trackedPotency;
  const sourcePotency = sourcePotencies[sourceId] ?? 0;
  const increment = Math.min(
    configuration.potencyPerTrigger,
    (configuration.maximumPotency ?? Number.POSITIVE_INFINITY) - currentPotency,
    (configuration.maximumPotencyPerSource ?? Number.POSITIVE_INFINITY) - sourcePotency,
  );
  if (increment <= 0) return false;
  const status = sourcedStatus(
    {
      ...configuration.status,
      potency: currentPotency + increment,
      counter: configuration.status.counter ?? 0,
      persistent: configuration.status.persistent ?? (configuration.status.counter ?? 0) === 0,
      sourceActorId: sourceId,
      sourcePotencies: {
        ...sourcePotencies,
        [sourceId]: (sourcePotencies[sourceId] ?? 0) + increment,
      },
      untrackedPotency,
    },
    { kind: 'race', id: effect.tagId },
  );
  if (statusIsImmune(target, status, state.tagRegistry, sourceActor, state.statusRegistry))
    return false;
  const previousPotency = active?.potency ?? untrackedPotency;
  const applied = applyStatus(
    target,
    status,
    state.nowMs,
    sourceActor,
    state.tagRegistry,
    state.statusRegistry ?? CORE_STATUS_REGISTRY,
    state.resolvingActorId,
    1,
    state,
    false,
  );
  if (!applied) return false;
  const updated = target.effects.find(({ id }) => id === configuration.status.id)!;
  const appliedPotency = Math.min(
    configuration.maximumPotency ?? Number.POSITIVE_INFINITY,
    Math.max(1, updated.potency!),
  );
  const actualIncrement = Math.max(0, appliedPotency - previousPotency);
  updated.potency = appliedPotency;
  updated.sourcePotencies = {
    ...sourcePotencies,
    [sourceId]: (sourcePotencies[sourceId] ?? 0) + actualIncrement,
  };
  updated.untrackedPotency = untrackedPotency;
  if (configuration.skipInitialTurnEnd && !active) {
    updated.skipTurnAtActionCount = (target.actionsTaken ?? 0) + 1;
  }
  return true;
}

function triggerCombatLossReactions(state: CombatState & { winner: CombatSide }): void {
  const opponents = state.actors
    .filter((actor) => actor.side === state.winner && actor.state === 'alive')
    .sort((left, right) => left.id.localeCompare(right.id));
  const defeated = state.actors
    .filter((actor) => actor.side !== state.winner && actor.state !== 'alive')
    .sort((left, right) => left.id.localeCompare(right.id));
  for (const actor of defeated) {
    for (const opponent of opponents) {
      const context = {
        actor,
        target: actor,
        source: opponent,
        opponent,
        winner: state.winner,
        environment: state.environment,
      };
      const effects = onlyAvailableTagEffects(
        actor,
        evaluateTagEffects(actor.tags, 'combat.loss', context, state.tagRegistry),
      );
      for (const effect of effects) {
        if (applyStatusStackReaction(state, actor, opponent, effect, context)) {
          recordTagEffectUse(actor, effect);
        }
      }
    }
  }
}

function triggerCombatVictoryReactions(state: CombatState & { winner: CombatSide }): void {
  const winners = state.actors
    .filter((actor) => actor.side === state.winner && actor.state === 'alive')
    .sort((left, right) => left.id.localeCompare(right.id));
  const defeated = state.actors
    .filter((actor) => actor.side !== state.winner && actor.state !== 'alive')
    .sort((left, right) => left.id.localeCompare(right.id));
  for (const actor of winners) {
    const context = {
      actor,
      source: actor,
      target: defeated[0],
      defeated,
      winner: state.winner,
      environment: state.environment,
    };
    const effects = onlyAvailableTagEffects(
      actor,
      evaluateTagEffects(actor.tags, 'combat.victory', context, state.tagRegistry),
    );
    for (const effect of effects) {
      if (
        effect.type === 'status_stack' &&
        applyStatusStackReaction(state, actor, actor, effect, context)
      ) {
        recordTagEffectUse(actor, effect);
      }
    }
  }
}

export function removeStatusContributionsFromSource(
  state: CombatState,
  owner: CombatActor,
  sourceId: string,
  remover: CombatActor,
): void {
  const action: CombatAction = {
    id: 'system:defeated-source-stack',
    name: 'Remoção de contribuições de fonte derrotada',
    kind: 'support',
    target: 'self',
    intervalMs: 0,
    accuracy: 100,
  };
  for (const effect of [...owner.effects]) {
    if (!owner.effects.includes(effect) || !effect.sourcePotencies) continue;
    if (!(sourceId in effect.sourcePotencies)) continue;
    const sourcePotencies = { ...effect.sourcePotencies };
    delete sourcePotencies[sourceId];
    const remainingPotency =
      (effect.untrackedPotency ?? 0) +
      Object.values(sourcePotencies).reduce((total, value) => total + value, 0);
    if (remainingPotency <= 0) {
      const removed = removeActorEffects(owner, (candidate) => candidate === effect);
      reconcileStatusDerivedBars(owner);
      const reactions = runStatusRemovedReactions(
        state,
        owner,
        remover,
        action,
        removed,
        'defeated_source_stack',
        'source_dead',
      );
      createLog(state, {
        timeMs: state.nowMs,
        kind: 'action_skipped',
        actorId: owner.id,
        targetId: remover.id,
        actionId: action.id,
        hit: true,
        evaded: false,
        blocked: false,
        damageInitial: 0,
        damageFinal: 0,
        modifiers: [],
        tagInteractions: interactionLogs(reactions.rules),
        resourceChanges: [],
        effectsApplied: [
          `status-removed:${owner.id}:${effect.id}`,
          `source-stack-removed:${owner.id}:${effect.id}`,
          ...reactions.applied,
        ],
        killed: false,
        message: `${effect.id} foi removido após a derrota de sua última fonte.`,
      });
      continue;
    }
    effect.potency = remainingPotency;
    effect.sourcePotencies = sourcePotencies;
    reconcileStatusDerivedBars(owner);
  }
}

export function prepareExpeditionTransitionState(state: CombatState): CombatState {
  const transitioned = structuredClone(state);
  const action: CombatAction = {
    id: 'system:expedition-status-cleanup',
    name: 'Preparação para a próxima atividade',
    kind: 'support',
    target: 'self',
    intervalMs: 0,
    accuracy: 100,
  };
  for (const actor of transitioned.actors) {
    while (true) {
      const removed = removeActorEffects(
        actor,
        (effect) => effect.combatOnly === true || effect.persistent !== true,
      );
      if (removed.length === 0) break;
      reconcileStatusDerivedBars(actor);
      const reactions = runStatusRemovedReactions(
        transitioned,
        actor,
        actor,
        action,
        removed,
        'combat_end',
      );
      createLog(transitioned, {
        timeMs: transitioned.nowMs,
        kind: 'action_skipped',
        actorId: actor.id,
        targetId: actor.id,
        actionId: action.id,
        hit: true,
        evaded: false,
        blocked: false,
        damageInitial: 0,
        damageFinal: 0,
        modifiers: [],
        tagInteractions: interactionLogs(reactions.rules),
        resourceChanges: [],
        effectsApplied: [
          ...removed.map((effect) => `status-removed:${actor.id}:${effect.id}`),
          ...removed.map((effect) => `combat-end-removed:${actor.id}:${effect.id}`),
          ...reactions.applied,
        ],
        killed: false,
        message: `${removed.map(({ id }) => id).join(', ')} foi removido na transição da expedição.`,
      });
    }
  }
  return transitioned;
}

function clearCombatOnlyEffects(state: CombatState): void {
  const finalEntry = state.log.at(-1);
  const combatEndAction: CombatAction = {
    id: 'system:combat-end',
    name: 'Fim de combate',
    kind: 'support',
    target: 'self',
    intervalMs: 0,
    accuracy: 100,
  };
  for (const actor of state.actors) {
    const removed = removeActorEffects(actor, (effect) => effect.combatOnly === true);
    if (removed.length === 0) continue;
    const reactions = runStatusRemovedReactions(
      state,
      actor,
      actor,
      combatEndAction,
      removed,
      'combat_end',
    );
    reconcileStatusDerivedBars(actor);
    finalEntry?.effectsApplied.push(
      ...removed.map((effect) => `status-removed:${actor.id}:${effect.id}`),
      ...removed.map((effect) => `combat-end-removed:${actor.id}:${effect.id}`),
      ...reactions.applied,
    );
    finalEntry?.tagInteractions.push(...interactionLogs(reactions.rules));
  }
}

export function advanceCombat(state: CombatState, untilMs: number): CombatState {
  if (!Number.isSafeInteger(untilMs) || untilMs < state.nowMs) {
    throw new Error('Combat time cannot move backwards.');
  }
  const next: CombatState = {
    ...state,
    actors: state.actors.map(cloneActor),
    tagRegistry: state.tagRegistry && structuredClone(state.tagRegistry),
    statusRegistry: state.statusRegistry && structuredClone(state.statusRegistry),
    log: state.log.map((entry) => ({
      ...entry,
      modifiers: entry.modifiers.map((modifier) => ({ ...modifier })),
      tagInteractions: entry.tagInteractions.map((interaction) => ({ ...interaction })),
      resourceChanges: entry.resourceChanges.map((change) => ({ ...change })),
      effectsApplied: [...entry.effectsApplied],
    })),
    environment: {
      ...state.environment,
      hazards: state.environment.hazards && [...state.environment.hazards],
      elements: state.environment.elements && [...state.environment.elements],
      elementOpposites: state.environment.elementOpposites && {
        ...state.environment.elementOpposites,
      },
    },
  };
  for (const actor of next.actors) {
    for (const effect of actor.effects) reconcileStatusPotencySources(effect);
  }
  if (next.winner) {
    clearCombatOnlyEffects(next);
    return next;
  }
  while (activeSides(next).size > 1) {
    const actor = next.actors
      .filter((candidate) => candidate.state === 'alive' && candidate.nextEventAt <= untilMs)
      .sort(
        (left, right) =>
          left.nextEventAt - right.nextEventAt ||
          Number(left.combatOrder === 'last') - Number(right.combatOrder === 'last') ||
          left.id.localeCompare(right.id),
      )[0];
    const statusAt = nextStatusTickAt(next);
    if (
      statusAt !== undefined &&
      statusAt <= untilMs &&
      (!actor || statusAt <= actor.nextEventAt)
    ) {
      next.nowMs = statusAt;
      updateWorldTimeOfDay(next, statusAt);
      processStatusTicks(next, statusAt);
      expireEffects(next, statusAt);
      const remainingSides = activeSides(next);
      if (remainingSides.size === 1) next.winner = [...remainingSides][0];
      continue;
    }
    if (!actor) {
      next.nowMs = untilMs;
      updateWorldTimeOfDay(next, untilMs);
      break;
    }
    next.nowMs = actor.nextEventAt;
    updateWorldTimeOfDay(next, next.nowMs);
    expireEffects(next, next.nowMs);
    next.resolvingActorId = actor.id;
    const action = processAction(next, actor);
    processStatusMechanics(next, actor, 'turn_end');
    if (actor.state === 'alive') {
      const reactionAction: CombatAction = action ?? {
        id: 'system:turn-end',
        name: 'Fim do turno',
        kind: 'support',
        target: 'self',
        intervalMs: 0,
        accuracy: 100,
      };
      const reactions = runTagStatusReactions(next, actor, actor, reactionAction, 'turn.end');
      const log = [...next.log].reverse().find((entry) => entry.actorId === actor.id)!;
      log.effectsApplied.push(...reactions.applied);
      log.tagInteractions.push(...interactionLogs(reactions.rules));
    }
    next.resolvingActorId = undefined;
    const sides = activeSides(next);
    if (sides.size === 1) {
      next.winner = [...sides][0];
      break;
    }
  }
  if (next.winner && !state.winner) {
    triggerCombatLossReactions({ ...next, winner: next.winner });
    triggerCombatVictoryReactions({ ...next, winner: next.winner });
  }
  if (next.winner) clearCombatOnlyEffects(next);
  return next;
}
