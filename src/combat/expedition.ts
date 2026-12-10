import {
  advanceCombat,
  createCombatState,
  prepareExpeditionTransitionState,
  removeStatusContributionsFromSource,
} from './combat-engine';
import { rollLoot, type LootContext, type LootDrop, type LootTable } from './loot';
import { evaluateTagEffects, type EnemyTagDefinition, type TagEffect } from './tag-registry';
import { loadControlledCombatants } from '../domain/controlled-entities';
import { normalizeTrueName } from '../domain/racial-true-names';
import type { CombatActor, CombatEnvironment, CombatState, CombatStatusDefinition } from './types';
import type { RacialCombatShutdownConfig } from '../domain/racial-combat-shutdown';
import type { RacialRestCombatConfiguration } from '../domain/racial-rest';
import type { RacialConsciousnessShutdownConfig } from '../domain/racial-consciousness';

export interface EnemyDefinition extends Omit<
  CombatActor,
  'id' | 'name' | 'speciesId' | 'tags' | 'side' | 'state' | 'nextEventAt'
> {
  id: string;
  name: string;
  tags: string[];
  lootTableId?: string;
  experience: number;
  variantId?: string;
  elite?: boolean;
  boss?: boolean;
}

export interface ExpeditionDefinition {
  id: string;
  activityKind: 'quest' | 'dungeon' | 'raid';
  spawnIntervalMs: number;
  deathRewardRetention: number;
  environment: CombatEnvironment;
  encounters: Array<{
    id: string;
    enemyId: string;
    weight: number;
    count?: number;
    variantId?: string;
  }>;
  nodeUnlocks?: string[];
}

export interface ExpeditionSimulationInput {
  sessionId: string;
  player: CombatActor;
  expedition: ExpeditionDefinition;
  enemies: EnemyDefinition[];
  lootTables: LootTable[];
  durationMs: number;
  seed: number;
  controlledEntities?: CombatActor[];
  tagRegistry?: EnemyTagDefinition[];
  statusRegistry?: CombatStatusDefinition[];
  /** Epoch timestamp at the start of the offline or online activity. */
  worldTimeStartMs?: number;
  /** Per-enemy world-clock banishment expiry persisted from earlier activities. */
  enemyBanishments?: Record<string, number>;
  /** Generic race-declared shutdown triggered by cumulative HP lost within one combat. */
  racialCombatShutdown?: Pick<
    RacialCombatShutdownConfig,
    'extensionKey' | 'damageLossRatio' | 'durationMs'
  >;
  /** Generic race-declared fatigue accumulated after its grace deadline, one stack per fight. */
  racialRestPenalty?: RacialRestCombatConfiguration;
  /** Race-declared shutdown that requires the player's explicit recovery activity. */
  consciousnessShutdown?: RacialConsciousnessShutdownConfig;
}

export interface ExpeditionSimulationResult {
  kills: number;
  deaths: number;
  experience: number;
  drops: LootDrop[];
  unlockedNodeIds: string[];
  combats: CombatState[];
  nextPlayer: CombatActor;
  controlledEntities: CombatActor[];
  virtualDurationMs: number;
  enemyBanishments: Record<string, number>;
  harvestedAttributes: Array<{
    attributeId: string;
    amount: number;
    sourceEnemyId: string;
  }>;
  satisfiedRacialNeeds: string[];
  racialRestCombats: number;
  racialCombatShutdown?: { extensionKey: string; untilMs: number };
  racialConsciousnessShutdown?: RacialConsciousnessShutdownConfig;
}

interface AttributeHarvestValue {
  attributes: string[];
  selection: 'highest';
  group: 'physical' | 'energetic';
  percentage: number;
  satisfyNeedId?: string;
}

function applyAttributeHarvest(
  effect: TagEffect,
  target: CombatActor,
  harvestedAttributes: ExpeditionSimulationResult['harvestedAttributes'],
  satisfiedRacialNeeds: Set<string>,
): void {
  if (effect.type !== 'attribute_harvest') return;
  const value = effect.value as AttributeHarvestValue;
  const selected = value.attributes
    .flatMap((attribute) => {
      const amount = target.attributes[attribute];
      return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
        ? [{ attribute, amount }]
        : [];
    })
    .sort(
      (left, right) => right.amount - left.amount || left.attribute.localeCompare(right.attribute),
    )[0];
  if (selected) {
    const amount = Math.floor((selected.amount * value.percentage) / 100);
    if (amount > 0) {
      harvestedAttributes.push({
        attributeId: `${value.group}:${selected.attribute}`,
        amount,
        sourceEnemyId: target.speciesId,
      });
    }
  }
  if (value.satisfyNeedId?.trim()) {
    satisfiedRacialNeeds.add(value.satisfyNeedId);
  }
}

function validateInput(input: ExpeditionSimulationInput): void {
  if (!input.sessionId.trim() || !input.expedition.id.trim()) {
    throw new Error('Expedition and session identifiers cannot be empty.');
  }
  if (!Number.isSafeInteger(input.durationMs) || input.durationMs <= 0) {
    throw new Error('Expedition duration must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(input.seed) || input.seed < 0) {
    throw new Error('Expedition seed must be a non-negative safe integer.');
  }
  if (
    input.worldTimeStartMs !== undefined &&
    (!Number.isSafeInteger(input.worldTimeStartMs) || input.worldTimeStartMs < 0)
  ) {
    throw new Error('Expedition world time must be a non-negative safe integer.');
  }
  if (input.enemyBanishments) {
    for (const [enemyId, expiresAt] of Object.entries(input.enemyBanishments)) {
      if (!enemyId.trim() || !Number.isSafeInteger(expiresAt) || expiresAt < 0) {
        throw new Error('Expedition banishments must contain enemy ids and valid timestamps.');
      }
    }
  }
  if (
    input.racialCombatShutdown &&
    (!input.racialCombatShutdown.extensionKey.trim() ||
      !Number.isFinite(input.racialCombatShutdown.damageLossRatio) ||
      input.racialCombatShutdown.damageLossRatio <= 0 ||
      input.racialCombatShutdown.damageLossRatio > 1 ||
      !Number.isSafeInteger(input.racialCombatShutdown.durationMs) ||
      input.racialCombatShutdown.durationMs <= 0)
  ) {
    throw new Error('Racial combat shutdown must contain a valid key, ratio, and duration.');
  }
  if (
    input.racialRestPenalty &&
    (!Number.isSafeInteger(input.racialRestPenalty.afterWorldTimeMs) ||
      input.racialRestPenalty.afterWorldTimeMs < 0 ||
      !Number.isSafeInteger(input.racialRestPenalty.previousCombats) ||
      input.racialRestPenalty.previousCombats < 0 ||
      input.racialRestPenalty.penaltyEffects.length === 0)
  ) {
    throw new Error('Racial rest penalty must contain a valid deadline, count, and effects.');
  }
  if (
    input.consciousnessShutdown &&
    (!input.consciousnessShutdown.extensionKey.trim() ||
      !input.consciousnessShutdown.recoveryActivityId.trim() ||
      !Number.isSafeInteger(input.consciousnessShutdown.recoveryDurationMs) ||
      input.consciousnessShutdown.recoveryDurationMs <= 0)
  ) {
    throw new Error('Consciousness shutdown must have an extension key, activity, and duration.');
  }
  if (
    !Number.isSafeInteger(input.expedition.spawnIntervalMs) ||
    input.expedition.spawnIntervalMs <= 0
  ) {
    throw new Error('Expedition spawn interval must be a positive safe integer.');
  }
  if (
    !Number.isFinite(input.expedition.deathRewardRetention) ||
    input.expedition.deathRewardRetention < 0 ||
    input.expedition.deathRewardRetention > 1
  ) {
    throw new Error('Expedition death reward retention must be between zero and one.');
  }
  if (input.expedition.encounters.length === 0) {
    throw new Error('Expedition needs at least one encounter entry.');
  }
  const enemyIds = new Set(input.enemies.map((enemy) => enemy.id));
  const lootIds = new Set(input.lootTables.map((table) => table.id));
  for (const encounter of input.expedition.encounters) {
    if (
      !encounter.id.trim() ||
      !enemyIds.has(encounter.enemyId) ||
      !Number.isSafeInteger(encounter.weight) ||
      encounter.weight <= 0
    ) {
      throw new Error(`Invalid expedition encounter: ${encounter.id}.`);
    }
    if (
      encounter.count !== undefined &&
      (!Number.isSafeInteger(encounter.count) || encounter.count <= 0)
    ) {
      throw new Error(`Invalid encounter count: ${encounter.id}.`);
    }
  }
  for (const enemy of input.enemies) {
    if (enemy.lootTableId && !lootIds.has(enemy.lootTableId)) {
      throw new Error(`Enemy ${enemy.id} references missing loot table ${enemy.lootTableId}.`);
    }
  }
}

function randomSource(seed: number): () => number {
  let state = seed >>> 0 || 0x6d2b79f5;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

export function chooseEncounter(
  expedition: ExpeditionDefinition,
  random: () => number,
): ExpeditionDefinition['encounters'][number] {
  const totalWeight = expedition.encounters.reduce(
    (total, encounter) => total + encounter.weight,
    0,
  );
  const draw = random() * totalWeight;
  let weight = 0;
  for (const encounter of expedition.encounters) {
    weight += encounter.weight;
    if (draw < weight) {
      return encounter;
    }
  }
  return expedition.encounters.at(-1)!;
}

function toEnemyActor(
  definition: EnemyDefinition,
  encounterId: string,
  index: number,
  variantId?: string,
): CombatActor {
  return {
    ...definition,
    ...(definition.trueName ? { trueName: normalizeTrueName(definition.trueName) } : {}),
    id: `${encounterId}:enemy:${index}`,
    level: definition.level ?? 1,
    name: variantId ? `${definition.name} · ${variantId}` : definition.name,
    speciesId: definition.id,
    tags: [...definition.tags],
    side: 'enemy',
    state: 'ready',
    nextEventAt: 0,
    position: { ...definition.position },
  };
}

export function fightToWinner(initial: CombatState): CombatState {
  let state = initial;
  while (!state.winner) {
    const nextEvent = state.actors
      .filter((actor) => actor.state === 'alive')
      .map((actor) => actor.nextEventAt)
      .sort((left, right) => left - right)[0];
    if (nextEvent === undefined || !Number.isSafeInteger(nextEvent) || nextEvent < state.nowMs) {
      throw new Error(`Combat ${state.id} has no valid next event.`);
    }
    state = advanceCombat(state, nextEvent);
  }
  return state;
}

function restoreAfterDeath(actor: CombatActor, template: CombatActor): CombatActor {
  return {
    ...actor,
    hp: { ...template.hp },
    tenacity: { ...template.tenacity },
    energy: { ...template.energy },
    effects: actor.effects.map((effect) => structuredClone(effect)),
    state: 'ready',
    nextEventAt: 0,
  };
}

function removeDefeatedSourceStacks(
  state: CombatState,
  player: CombatActor,
  defeated: CombatActor[],
): void {
  for (const dead of defeated) {
    const kill = [...state.log]
      .reverse()
      .find((entry) => entry.targetId === dead.id && entry.killed);
    const remover = state.actors.find((actor) => actor.id === kill?.actorId) ?? player;
    removeStatusContributionsFromSource(state, player, dead.speciesId, remover);
  }
}

export function simulateExpedition(input: ExpeditionSimulationInput): ExpeditionSimulationResult {
  validateInput(input);
  const enemies = new Map(input.enemies.map((enemy) => [enemy.id, enemy]));
  const lootTables = new Map(input.lootTables.map((table) => [table.id, table]));
  const random = randomSource(input.seed);
  const worldTimeStartMs = input.worldTimeStartMs ?? 0;
  const worldTimeEndMs = worldTimeStartMs + input.durationMs;
  if (!Number.isSafeInteger(worldTimeEndMs)) {
    throw new Error('Expedition world time exceeds the safe integer range.');
  }
  const enemyBanishments = Object.fromEntries(
    Object.entries(input.enemyBanishments ?? {}).filter(
      ([, expiresAt]) => expiresAt > worldTimeStartMs,
    ),
  );
  const racialRestEffectIds = new Set(
    input.racialRestPenalty?.penaltyEffects.map(({ id }) => id) ?? [],
  );
  const playerTemplate: CombatActor = {
    ...input.player,
    hp: { ...input.player.hp },
    tenacity: { ...input.player.tenacity },
    energy: { ...input.player.energy },
    effects: input.player.effects.filter((effect) => !racialRestEffectIds.has(effect.id)),
  };
  let controlledEntities = loadControlledCombatants(input.controlledEntities);
  let player: CombatActor = { ...playerTemplate, side: 'party', state: 'ready', nextEventAt: 0 };
  let elapsed = 0;
  let kills = 0;
  let deaths = 0;
  let experience = 0;
  let killNumber = 0;
  const drops: LootDrop[] = [];
  const harvestedAttributes: ExpeditionSimulationResult['harvestedAttributes'] = [];
  const satisfiedRacialNeeds = new Set<string>();
  const unlockedNodeIds = new Set(
    input.expedition.activityKind === 'dungeon' || input.expedition.activityKind === 'raid'
      ? (input.expedition.nodeUnlocks ?? [])
      : [],
  );
  const combats: CombatState[] = [];
  let racialCombatShutdown: ExpeditionSimulationResult['racialCombatShutdown'];
  let pendingRacialCombatShutdown: ExpeditionSimulationResult['racialCombatShutdown'];
  let racialConsciousnessShutdown: ExpeditionSimulationResult['racialConsciousnessShutdown'];
  let racialRestCombats = 0;

  while (elapsed < input.durationMs) {
    const worldTimeNow = worldTimeStartMs + elapsed;
    const availableEncounters = input.expedition.encounters.filter(
      ({ enemyId }) => (enemyBanishments[enemyId] ?? 0) <= worldTimeNow,
    );
    if (availableEncounters.length === 0) {
      const nextBanishmentExpiry = Math.min(
        ...Object.values(enemyBanishments).filter((expiresAt) => expiresAt > worldTimeNow),
      );
      if (nextBanishmentExpiry >= worldTimeEndMs) {
        elapsed = input.durationMs;
        break;
      }
      elapsed = nextBanishmentExpiry - worldTimeStartMs;
      continue;
    }
    const entry = chooseEncounter({ ...input.expedition, encounters: availableEncounters }, random);
    const enemy = enemies.get(entry.enemyId)!;
    const count = entry.count ?? 1;
    const encounterId = `${input.sessionId}:combat:${combats.length + 1}`;
    if (input.racialRestPenalty && worldTimeNow > input.racialRestPenalty.afterWorldTimeMs) {
      const potencyMultiplier = input.racialRestPenalty.previousCombats + racialRestCombats + 1;
      player = {
        ...player,
        effects: [
          ...player.effects.filter((effect) => !racialRestEffectIds.has(effect.id)),
          ...input.racialRestPenalty.penaltyEffects.map((effect) => ({
            ...effect,
            potency: (effect.potency || 1) * potencyMultiplier,
            counter: effect.counter || 1,
            source: effect.source ?? { kind: 'race', id: input.player.speciesId },
          })),
        ],
      };
      racialRestCombats += 1;
    }
    const actors = [
      player,
      ...controlledEntities.map((ally, index) => ({
        ...structuredClone(ally),
        side: 'party',
        state: 'ready' as const,
        nextEventAt: 0,
        position: { x: player.position.x - 1, y: player.position.y + index },
      })),
      ...Array.from({ length: count }, (_, index) =>
        toEnemyActor(enemy, encounterId, index + 1, entry.variantId ?? enemy.variantId),
      ),
    ];
    const combat = fightToWinner(
      createCombatState(
        encounterId,
        actors,
        Math.floor(random() * 0x1_0000_0000),
        input.expedition.environment,
        input.tagRegistry,
        input.statusRegistry,
        worldTimeStartMs + elapsed,
      ),
    );
    combats.push(combat);
    for (const banished of combat.actors.filter(
      (actor) => actor.side === 'enemy' && actor.state === 'banished' && actor.banishedUntil,
    )) {
      enemyBanishments[banished.speciesId] = banished.banishedUntil!;
    }
    const playerAfterFight = combat.actors.find((actor) => actor.id === player.id)!;
    const hpLostInFight = combat.log.reduce((total, entry) => {
      if (entry.targetId !== player.id || !entry.hpChange) return total;
      return total + Math.max(0, entry.hpChange.before - entry.hpChange.after);
    }, 0);
    if (
      input.racialCombatShutdown &&
      hpLostInFight > input.player.hp.maximum * input.racialCombatShutdown.damageLossRatio
    ) {
      const fightStartWorldTimeMs = combat.worldTimeStartMs!;
      const untilMs = fightStartWorldTimeMs + combat.nowMs + input.racialCombatShutdown.durationMs;
      if (!Number.isSafeInteger(untilMs)) {
        throw new Error('Racial combat shutdown expiry exceeds the safe integer range.');
      }
      racialCombatShutdown = {
        extensionKey: input.racialCombatShutdown.extensionKey,
        untilMs,
      };
      pendingRacialCombatShutdown = racialCombatShutdown;
    }
    const deadEnemies = combat.actors.filter(
      (actor) => actor.side === 'enemy' && actor.state === 'dead',
    );
    removeDefeatedSourceStacks(combat, playerAfterFight, deadEnemies);
    const transitionState = prepareExpeditionTransitionState(combat);
    combat.log.push(...transitionState.log.slice(combat.log.length));
    const transitionedPlayer = transitionState.actors.find((actor) => actor.id === player.id)!;
    const playerAfterCombatStart = {
      ...transitionedPlayer,
      combatStartEffects: [],
    };
    const controlledEntityIds = new Set(controlledEntities.map(({ id }) => id));
    controlledEntities = loadControlledCombatants(
      transitionState.actors.filter(
        (actor) =>
          actor.side === 'party' &&
          (controlledEntityIds.has(actor.id) ||
            actor.effects.some(
              (effect) =>
                effect.persistent &&
                effect.mechanics?.operations.some(
                  (operation) =>
                    operation.trigger === 'on_apply' && operation.operation === 'transform_actor',
                ),
            )),
      ),
    );
    if (transitionedPlayer.state === 'dead') {
      deaths += 1;
      if (input.consciousnessShutdown) {
        racialConsciousnessShutdown = input.consciousnessShutdown;
        player = { ...transitionedPlayer, nextEventAt: 0 };
      } else {
        player = restoreAfterDeath(playerAfterCombatStart, playerTemplate);
      }
    } else {
      player = {
        ...playerAfterCombatStart,
        state: 'ready',
        nextEventAt: 0,
      };
    }
    for (const dead of deadEnemies) {
      const definition = enemies.get(dead.speciesId)!;
      if (transitionedPlayer.state !== 'dead' && input.tagRegistry) {
        const devouringEffects = evaluateTagEffects(
          transitionedPlayer.tags,
          'entity.devoured',
          { actor: transitionedPlayer, target: dead },
          input.tagRegistry,
        );
        for (const effect of devouringEffects) {
          applyAttributeHarvest(effect, dead, harvestedAttributes, satisfiedRacialNeeds);
        }
      }
      kills += 1;
      experience += definition.experience;
      if (!Number.isSafeInteger(experience)) {
        throw new Error('Expedition experience exceeds the safe integer range.');
      }
      if (!definition.lootTableId) {
        continue;
      }
      const table = lootTables.get(definition.lootTableId)!;
      const context: LootContext = {
        enemyId: definition.id,
        tags: definition.tags,
        activityKind: input.expedition.activityKind,
        deathCause: dead.lastDamageChannel,
        environment: { ...input.expedition.environment },
      };
      const rolled = rollLoot(
        table,
        context,
        Math.floor(random() * 0x1_0000_0000),
        `${input.sessionId}:kill:${++killNumber}`,
      );
      drops.push(...rolled.drops);
      if (input.expedition.activityKind === 'dungeon' || input.expedition.activityKind === 'raid') {
        rolled.unlockedNodeIds.forEach((nodeId) => unlockedNodeIds.add(nodeId));
      }
    }
    const elapsedCombat = combat.nowMs;
    elapsed += Math.max(input.expedition.spawnIntervalMs, elapsedCombat);
    if (!Number.isSafeInteger(elapsed)) {
      throw new Error('Expedition virtual duration exceeds the safe integer range.');
    }
    if (pendingRacialCombatShutdown) {
      const resumesAtElapsed = pendingRacialCombatShutdown.untilMs - worldTimeStartMs;
      if (resumesAtElapsed >= input.durationMs) {
        elapsed = input.durationMs;
        break;
      }
      elapsed = Math.max(elapsed, resumesAtElapsed);
      pendingRacialCombatShutdown = undefined;
    }
    if (racialConsciousnessShutdown) break;
  }

  const retention = deaths > 0 ? input.expedition.deathRewardRetention : 1;
  const adjustedExperience = Math.floor(experience * retention);
  const adjustedDrops = drops
    .map((drop) => ({ ...drop, quantity: Math.floor(drop.quantity * retention) }))
    .filter((drop) => drop.quantity > 0);
  return {
    kills,
    deaths,
    experience: adjustedExperience,
    drops: adjustedDrops,
    unlockedNodeIds: [...unlockedNodeIds].sort(),
    combats,
    nextPlayer: player,
    controlledEntities,
    virtualDurationMs: elapsed,
    harvestedAttributes,
    satisfiedRacialNeeds: [...satisfiedRacialNeeds].sort(),
    racialRestCombats,
    ...(racialCombatShutdown ? { racialCombatShutdown } : {}),
    ...(racialConsciousnessShutdown ? { racialConsciousnessShutdown } : {}),
    enemyBanishments: Object.fromEntries(
      Object.entries(enemyBanishments).filter(([, expiresAt]) => expiresAt > worldTimeEndMs),
    ),
  };
}
